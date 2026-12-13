FROM node:22.18.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-fund --no-audit
COPY src src
COPY sandbox sandbox
COPY knowledge knowledge
COPY apps apps
COPY scripts scripts
COPY tests/helpers.ts tests/helpers.ts
COPY evaluations evaluations
RUN mkdir data && chown -R node:node /app
USER node
RUN npm run seed
ENV HOST=0.0.0.0 PORT=4310 RESOLVEOS_RUNNER=wasm
EXPOSE 4310
CMD ["node","apps/backend/server.ts"]
