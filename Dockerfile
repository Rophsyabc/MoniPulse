# Stage 1: Build React + Vite frontend
FROM node:22-slim AS frontend-builder

WORKDIR /frontend

COPY frontend/package*.json ./
RUN npm ci

COPY frontend/ .
RUN npm run build

# Stage 2: Build Node.js backend and serve built frontend from ./public
FROM node:22-slim

WORKDIR /app

# Install build tools needed if argon2 compiles native bindings from source
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY backend/package*.json ./
RUN npm ci --omit=dev

COPY backend/ .
COPY --from=frontend-builder /frontend/dist ./public

EXPOSE 4000

CMD ["node", "src/server.js"]
