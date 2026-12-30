# No build step: Node runs the TypeScript as it is.
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile --prod
COPY src ./src
COPY static ./static
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "src/server.ts"]
