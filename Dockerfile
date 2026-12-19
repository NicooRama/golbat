# ---- build: compila TypeScript ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- runtime: solo dist + deps de producción ----
FROM node:22-alpine
# Fuente para el "© OpenStreetMap" de la imagen del mapa de las pushes
RUN apk add --no-cache fontconfig font-dejavu
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    BASE_PATH=/golbat
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}${BASE_PATH%/}/health" >/dev/null || exit 1
CMD ["node", "dist/index.js"]
