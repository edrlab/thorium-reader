FROM node:24-bookworm-slim
WORKDIR /app
COPY registry.mjs server.mjs ./
USER node
CMD ["node", "server.mjs"]
