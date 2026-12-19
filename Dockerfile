FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev --no-audit --no-fund && npm run build
COPY server ./server
COPY scripts ./scripts
ENV NODE_ENV=production PORT=4317
USER node
EXPOSE 4317
CMD ["node","server/index.js"]
