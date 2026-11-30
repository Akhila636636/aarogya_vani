FROM node:24-slim
WORKDIR /app

COPY server/package*.json server/
RUN npm --prefix server ci --omit=dev
COPY client/package*.json client/
RUN npm --prefix client ci

COPY . .
RUN npm --prefix client run build

# Demo mode: auto-seeds demo accounts and enables one-click login. Runs without any API key.
ENV PORT=8080 DEMO_MODE=true DB_PATH=/app/server/data/aarogya.db
WORKDIR /app/server
EXPOSE 8080
CMD ["node", "src/index.js"]
