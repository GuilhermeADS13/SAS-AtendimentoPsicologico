# Imagem base fixada pela versão e pelo digest: a tag "22-slim" sozinha pode passar
# a apontar para outra imagem sem aviso. Para atualizar: `docker pull node:22-slim`,
# ler a versão (NODE_VERSION) e o digest (`docker image inspect node:22-slim
# --format '{{index .RepoDigests 0}}'`) e trocar a linha abaixo.
FROM node:22.24.0-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base
WORKDIR /app
RUN corepack enable

# ── Build ─────────────────────────────────────────────────────────────────────
FROM base AS builder

# Instala dependências (cacheável enquanto os manifests não mudam).
COPY package.json pnpm-lock.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile

# Variáveis VITE_* são embutidas no bundle do frontend em build time.
ARG VITE_APP_ID
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ENV VITE_APP_ID=$VITE_APP_ID
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY

COPY . .
RUN pnpm build

# ── Dependências de produção ────────────────────────────────────────────────────
# O server é bundlado com --packages=external e resolve os pacotes em runtime, mas
# só os de "dependencies": as devDependencies (vite, vitest, playwright, drizzle-kit…)
# ficam fora da imagem final.
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml ./
COPY patches ./patches
RUN pnpm install --prod --frozen-lockfile

# ── Runtime ─────────────────────────────────────────────────────────────────────
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000

# Usuário não-root (reduz superfície de ataque). Criado antes das cópias para os
# arquivos já entrarem como dele (COPY --chown): um `chown -R` depois regravava o
# node_modules inteiro numa camada nova e dobrava o tamanho da imagem. A pasta
# /app também é dele porque o OCR (tesseract.js) guarda ali o arquivo do idioma.
RUN useradd -m appuser && chown appuser /app
COPY --from=prod-deps --chown=appuser /app/node_modules ./node_modules
COPY --from=builder --chown=appuser /app/dist ./dist
COPY --from=builder --chown=appuser /app/drizzle ./drizzle
COPY --from=builder --chown=appuser /app/package.json ./package.json

EXPOSE 3000
USER appuser

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "dist/index.js"]
