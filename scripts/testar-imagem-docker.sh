#!/usr/bin/env bash
# Camada de teste antes de subir para produção: monta a MESMA imagem que o Render
# monta (o Dockerfile), liga o container sem nenhum segredo (não toca no banco
# real) e confere que ele sobe e responde. Um push na main vira deploy na hora,
# então isto roda ANTES do push.
#
# Uso: pnpm test:docker   (precisa do Docker Desktop ligado)
set -Euo pipefail
# Git Bash no Windows: não converter "/app" em "C:/Program Files/Git/app".
export MSYS_NO_PATHCONV=1

IMAGEM=vozinterior-teste:local
NOME=vozinterior-teste
PORTA=${PORTA:-3990}
BASE="http://127.0.0.1:$PORTA"
falhas=0

ok() { echo "  ok    $*"; }
erro() { echo "  ERRO  $*"; falhas=$((falhas + 1)); }

docker info >/dev/null 2>&1 || { echo "O Docker não está ligado. Abra o Docker Desktop e rode de novo." >&2; exit 1; }

echo "1/6 Montando a imagem (o mesmo Dockerfile do Render)..."
if ! docker build -q -t "$IMAGEM" \
  --build-arg VITE_APP_ID=teste \
  --build-arg VITE_SUPABASE_URL=http://127.0.0.1:54321 \
  --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=teste . >/dev/null; then
  echo "A imagem não montou: o deploy no Render falharia igual." >&2
  exit 1
fi
ok "imagem montada"

docker rm -f "$NOME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NOME" >/dev/null 2>&1 || true' EXIT

echo "2/6 Ligando o container sem segredos..."
docker run -d --name "$NOME" -p "$PORTA:3000" "$IMAGEM" >/dev/null
for _ in $(seq 1 60); do
  docker logs "$NOME" 2>&1 | grep -q "Server running" && break
  [ "$(docker inspect -f '{{.State.Running}}' "$NOME")" = true ] || break
  sleep 1
done
if ! docker logs "$NOME" 2>&1 | grep -q "Server running"; then
  echo "O servidor não subiu. Fim do log:" >&2
  docker logs "$NOME" 2>&1 | tail -30 >&2
  exit 1
fi
ok "servidor subiu"

echo "3/6 Páginas e API..."
confere() { # caminho, status esperado
  local status
  status=$(curl -s -o /dev/null -w '%{http_code}' "$BASE$1")
  if [ "$status" = "$2" ]; then ok "$1 -> $status"; else erro "$1 -> $status (esperado $2)"; fi
}
confere / 200
confere /encontrar-psicologa 200
confere /robots.txt 200
confere /sitemap.xml 200
confere /pagina-que-nao-existe 404
confere /api/trpc/auth.me 200
bundle=$(curl -s "$BASE/" | grep -o '/assets/index-[^"]*\.js' | head -1)
if [ -n "$bundle" ]; then confere "$bundle" 200; else erro "o index.html não aponta para /assets/index-*.js"; fi

echo "4/6 Dentro da imagem..."
usuario=$(docker exec "$NOME" whoami)
if [ "$usuario" != root ]; then ok "roda como $usuario (não root)"; else erro "roda como root"; fi
devs=$(node -e "console.log(Object.keys(require('./package.json').devDependencies).join(' '))")
presentes=$(docker exec "$NOME" sh -c "cd /app/node_modules && for p in $devs; do [ -e \"\$p\" ] && echo \"\$p\"; done; true")
if [ -z "$presentes" ]; then ok "nenhuma devDependency na imagem"; else erro "devDependencies na imagem: $(echo $presentes)"; fi
if docker exec "$NOME" sh -c 'touch /app/.teste-escrita && rm /app/.teste-escrita'; then
  ok "grava em /app (o OCR guarda o idioma ali)"
else
  erro "não grava em /app"
fi
if docker exec -w /app "$NOME" node -e "import('tesseract.js').then(async (t) => { const w = await t.createWorker('por'); await w.terminate(); })" >/dev/null 2>&1; then
  ok "OCR em português"
else
  erro "OCR em português falhou"
fi

echo "5/6 Videochamada: a sinalização recusa quem não está logado (Playwright)..."
saida=$(E2E_BASE_URL="$BASE" node_modules/.bin/playwright test e2e/videochamada-webrtc.spec.ts --reporter=line 2>&1)
if [ $? -eq 0 ]; then ok "testes da videochamada passaram"; else erro "testes da videochamada falharam"; echo "$saida" | tail -20; fi

echo "6/6 Healthcheck do Docker (o Render usa o mesmo)..."
saude=""
for _ in $(seq 1 60); do
  saude=$(docker inspect -f '{{.State.Health.Status}}' "$NOME")
  [ "$saude" = starting ] || break
  sleep 1
done
if [ "$saude" = healthy ]; then ok "healthcheck: healthy"; else erro "healthcheck: $saude"; fi

echo
if [ "$falhas" -eq 0 ]; then
  echo "Tudo certo na imagem de produção: pode subir."
else
  echo "$falhas problema(s) na imagem de produção: NÃO suba antes de corrigir." >&2
  exit 1
fi
