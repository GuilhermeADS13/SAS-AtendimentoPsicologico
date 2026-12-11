import { WebSocketServer, WebSocket } from "ws";
import { verifySupabaseToken } from "./supabaseAuth";
import { getDb, getUserByOpenId } from "./db";
import { aparelhoLiberado } from "./aparelhos";
import { resolverAcessoSala } from "./roomAccess";

/**
 * Presença em tempo real das salas de videochamada.
 *
 * Cada lado fica sabendo do outro: a psicóloga (role "therapist") recebe
 * patient-joined/patient-left e o paciente (role "patient") recebe
 * therapist-joined/therapist-left. O cronômetro da sessão só anda com os dois
 * na sala. É independente do backend de vídeo — só sinaliza presença.
 *
 * Autenticação igual à da sinalização (ver signaling.ts): a primeira mensagem
 * precisa ser `{ type: "auth", token }`, o servidor confere no banco que a pessoa
 * tem acesso àquela consulta e DERIVA o papel — o cliente não escolhe se é
 * "therapist" nem inventa o nome exibido. Sem isso, saber o nome da sala não abria
 * a presença de uma consulta alheia.
 */

type Role = "therapist" | "patient";

interface Client {
  ws: WebSocket;
  role: Role;
  name: string;
}

// room -> conjunto de clientes conectados naquela sala.
const rooms = new Map<string, Set<Client>>();

const AUTH_TIMEOUT_MS = 5000;

function broadcastToRole(room: string, role: Role, payload: unknown) {
  const set = rooms.get(room);
  if (!set) return;
  const data = JSON.stringify(payload);
  set.forEach((client) => {
    if (client.role === role && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(data);
    }
  });
}

export const PRESENCE_PATH = "/api/ws/presence";

// `noServer`: o upgrade é despachado por um roteador único em _core/index.ts.
// Dois WebSocketServer com `{ server, path }` no mesmo HTTP faziam o primeiro
// abortar (400) o upgrade do path do outro — quebrava a sinalização do vídeo.
export function createPresenceWss(): WebSocketServer {
  // Teto por mensagem (padrao da biblioteca: 100 MB). A presenca so recebe o
  // token de login (~2 KB).
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url || "", "http://localhost");
    const room = (url.searchParams.get("room") || "").trim();

    if (!room) {
      ws.close();
      return;
    }

    let client: Client | null = null;
    const authTimer = setTimeout(() => {
      if (!client) ws.close(4001, "auth timeout");
    }, AUTH_TIMEOUT_MS);

    const entrar = (role: Role, name: string) => {
      const c: Client = { ws, role, name };
      client = c;
      let existing = rooms.get(room);
      if (!existing) {
        existing = new Set();
        rooms.set(room, existing);
      }
      existing.add(c);

      // Avisa o outro lado que alguém entrou.
      const outroPapel: Role = role === "patient" ? "therapist" : "patient";
      broadcastToRole(room, outroPapel, { type: role === "patient" ? "patient-joined" : "therapist-joined", name });
      // Quem entra (ou recarrega a página) com o outro lado já na sala: sem isto,
      // a tela dizia "Aguardando… entrar" e ficava sem cronômetro, com a chamada
      // rolando (teste de 10/12/2026).
      existing.forEach((outro) => {
        if (outro.role === outroPapel && ws.readyState === WebSocket.OPEN) {
          const type = outroPapel === "patient" ? "patient-joined" : "therapist-joined";
          ws.send(JSON.stringify({ type, name: outro.name, jaNaSala: true }));
        }
      });
    };

    ws.on("message", async (raw) => {
      let msg: { type?: string; token?: unknown };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (client) return; // presença não recebe mais nada do cliente após entrar.

      if (msg.type !== "auth" || typeof msg.token !== "string") return;
      clearTimeout(authTimer);
      const sb = await verifySupabaseToken(msg.token);
      if (!sb) {
        ws.close(4001, "unauthorized");
        return;
      }
      const db = await getDb();
      if (!db) {
        ws.close(1011, "db indisponível");
        return;
      }
      const user = await getUserByOpenId(`sb:${sb.sub}`);
      if (!user) {
        ws.close(4003, "forbidden");
        return;
      }
      const acesso = (await aparelhoLiberado(user, req.headers.cookie)) ? await resolverAcessoSala(db, user, room) : null;
      if (!acesso) {
        ws.close(4003, "forbidden");
        return;
      }
      // Nome exibido vem do servidor, não do cliente.
      const nome =
        user.name?.trim() || (acesso.role === "patient" ? "Paciente" : "Psicóloga");
      entrar(acesso.role, nome);
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      if (!client) return;
      const clients = rooms.get(room);
      if (!clients) return;
      clients.delete(client);
      if (clients.size === 0) rooms.delete(room);
      // Com alguém do mesmo papel ainda na sala (chamada em grupo, ou a mesma
      // pessoa em duas abas), aquele lado não saiu: o aviso pararia o cronômetro.
      const papel = client.role;
      if (Array.from(clients).some((c) => c.role === papel)) return;
      const outroPapel: Role = papel === "patient" ? "therapist" : "patient";
      broadcastToRole(room, outroPapel, { type: papel === "patient" ? "patient-left" : "therapist-left", name: client.name });
    });

    // Ignora erros de socket individuais; o "close" cuida da limpeza.
    ws.on("error", () => {});
  });

  return wss;
}
