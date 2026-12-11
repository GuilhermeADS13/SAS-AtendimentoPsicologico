import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

/**
 * Presença da sala com sockets de verdade. Só o login e o banco são simulados:
 * o token "tok-<id>" é o usuário <id>; o 1 é a psicóloga, os outros são pacientes.
 *
 * Teste de 10/12/2026 (chamada real): a psicóloga recarregou a página com o paciente
 * já na sala e a tela voltou a dizer "Aguardando o paciente entrar…", sem cronômetro,
 * porque o servidor só avisava quando o paciente ENTRAVA.
 */
vi.mock("./supabaseAuth", () => ({
  verifySupabaseToken: async (t: string) => (t.startsWith("tok-") ? { sub: t.slice(4) } : null),
}));
vi.mock("./db", () => ({
  getDb: async () => ({}),
  getUserByOpenId: async (openId: string) => {
    const id = Number(openId.replace("sb:", ""));
    return { id, name: `Pessoa ${id}` };
  },
}));
vi.mock("./aparelhos", () => ({ aparelhoLiberado: async () => true }));
vi.mock("./roomAccess", () => ({
  resolverAcessoSala: async (_db: unknown, user: { id: number }) => ({ role: user.id === 1 ? "therapist" : "patient" }),
}));

const { createPresenceWss } = await import("./presence");

let servidor: Server;
let porta = 0;
beforeAll(async () => {
  const wss = createPresenceWss();
  servidor = createServer();
  servidor.on("upgrade", (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req)));
  await new Promise<void>((r) => servidor.listen(0, r));
  porta = (servidor.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => servidor.close(() => r())));

type Msg = { type: string; name: string; jaNaSala?: boolean };
function conectar(sala: string, usuario: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${porta}/api/ws/presence?room=${sala}`);
  const recebidas: Msg[] = [];
  ws.on("message", (d) => recebidas.push(JSON.parse(d.toString())));
  ws.on("open", () => ws.send(JSON.stringify({ type: "auth", token: `tok-${usuario}` })));
  return { ws, recebidas };
}
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("presença na sala", () => {
  it("avisa a psicóloga quando o paciente entra", async () => {
    const psi = conectar("p1", 1);
    await pausa(100);
    const pac = conectar("p1", 2);
    await pausa(150);
    expect(psi.recebidas).toEqual([{ type: "patient-joined", name: "Pessoa 2" }]);
    psi.ws.close();
    pac.ws.close();
  });

  it("psicóloga que entra (ou recarrega) depois do paciente sabe que ele já está na sala", async () => {
    const pac = conectar("p2", 2);
    await pausa(100);
    const psi = conectar("p2", 1);
    await pausa(150);
    expect(psi.recebidas).toEqual([{ type: "patient-joined", name: "Pessoa 2", jaNaSala: true }]);
    psi.ws.close();
    pac.ws.close();
  });

  it("só diz que o paciente saiu quando não sobra nenhum na sala", async () => {
    const psi = conectar("p3", 1);
    const a = conectar("p3", 2);
    const b = conectar("p3", 3);
    await pausa(150);
    a.ws.close();
    await pausa(150);
    expect(psi.recebidas.some((m) => m.type === "patient-left")).toBe(false);
    b.ws.close();
    await pausa(150);
    expect(psi.recebidas.filter((m) => m.type === "patient-left")).toEqual([{ type: "patient-left", name: "Pessoa 3" }]);
    psi.ws.close();
  });

  // O relógio do paciente começava quando ELE entrava, com a sala vazia: o
  // servidor nunca contava ao paciente se quem atende estava lá (10/12/2026).
  it("paciente sozinho não recebe nada; quando a psicóloga entra, fica sabendo", async () => {
    const pac = conectar("p4", 2);
    await pausa(150);
    expect(pac.recebidas).toEqual([]);
    const psi = conectar("p4", 1);
    await pausa(150);
    expect(pac.recebidas).toEqual([{ type: "therapist-joined", name: "Pessoa 1" }]);
    psi.ws.close();
    pac.ws.close();
  });

  it("paciente que entra depois da psicóloga sabe que ela já está na sala", async () => {
    const psi = conectar("p5", 1);
    await pausa(100);
    const pac = conectar("p5", 2);
    await pausa(150);
    expect(pac.recebidas).toEqual([{ type: "therapist-joined", name: "Pessoa 1", jaNaSala: true }]);
    psi.ws.close();
    pac.ws.close();
  });

  it("paciente fica sabendo quando a psicóloga sai", async () => {
    const psi = conectar("p6", 1);
    await pausa(100);
    const pac = conectar("p6", 2);
    await pausa(150);
    psi.ws.close();
    await pausa(150);
    expect(pac.recebidas.filter((m) => m.type === "therapist-left")).toEqual([{ type: "therapist-left", name: "Pessoa 1" }]);
    pac.ws.close();
  });
});
