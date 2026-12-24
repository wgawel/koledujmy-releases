# Obraz bazowy z Node.js (działa na amd64, aarch64 i armv7) – bez zależności od BUILD_FROM.
FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs proposals.mjs songs.mjs devices.mjs ./
RUN npm install --omit=dev --no-audit --no-fund
COPY web ./web
ENV PORT=8090 WEB_DIR=/app/web
EXPOSE 8090
CMD [ "node", "/app/server.mjs" ]
