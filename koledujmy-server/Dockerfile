ARG BUILD_FROM
FROM $BUILD_FROM
RUN apk add --no-cache nodejs npm
WORKDIR /app
COPY package.json server.mjs ./
RUN npm install --omit=dev --no-audit --no-fund
COPY web ./web
ENV PORT=8090 WEB_DIR=/app/web
CMD [ "node", "/app/server.mjs" ]
