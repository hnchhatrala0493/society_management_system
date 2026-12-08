# MyEgate Admin API. It compiles code shared with the Resident API, so the build context is the repository root:
#   docker build -f web/backend/Dockerfile -t myegate-admin-api .
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY backend/package*.json ./backend/
COPY web/backend/package*.json ./web/backend/
# backend/node_modules is needed only to compile the shared code.
RUN npm ci --no-audit --no-fund --prefix backend && npm ci --no-audit --no-fund --prefix web/backend
COPY backend/src ./backend/src
COPY backend/tsconfig.json ./backend/
COPY web/backend/src ./web/backend/src
COPY web/backend/scripts ./web/backend/scripts
COPY web/backend/tsconfig.json ./web/backend/
RUN cd web/backend && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
# Configuration comes only from the runtime environment (never baked into the image).
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5001
WORKDIR /app
COPY --from=build --chown=node:node /app/web/backend/package.json ./package.json
COPY --from=build --chown=node:node /app/web/backend/node_modules ./node_modules
COPY --from=build --chown=node:node /app/web/backend/dist ./dist
USER node
EXPOSE 5001
HEALTHCHECK --interval=15s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||5001)+'/api/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "dist/web/backend/src/server.js"]
