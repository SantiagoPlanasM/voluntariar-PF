# Imagen de la API: Node, las librerías y el código, en versiones fijas. La misma se prueba en el CI y se publica.
FROM node:22-bookworm-slim
LABEL org.opencontainers.image.source=https://github.com/SantiagoPlanasM/voluntariar-PF

ENV NODE_ENV=production
WORKDIR /app

# Las librerías van antes que el código: si no cambiaron, Docker reutiliza esta parte y no las baja de nuevo.
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY scripts ./scripts

# El commit con el que se armó: /health lo muestra. Render usa este mismo nombre cuando compila él.
ARG COMMIT=
ENV RENDER_GIT_COMMIT=$COMMIT

USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3001}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Lo mismo que arranca Render: primero las migraciones, después la API.
CMD ["sh", "-c", "node scripts/migrate.js && exec node src/index.js"]
