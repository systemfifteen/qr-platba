# syntax=docker/dockerfile:1
# ---------- 1) build: testy + esbuild (lockfile, bez install skriptov) ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY build.mjs ./
COPY src/ src/
COPY public/ public/
COPY test/formats.test.mjs test/
RUN npm test && npm run build

# ---------- 2) runtime: nginx bez root práv (vzor Didaktik M) ----------
FROM nginx:stable-alpine
RUN apk upgrade --no-cache \
 && rm -f /etc/nginx/conf.d/default.conf \
 && sed -i '/^user /d' /etc/nginx/nginx.conf \
 && sed -i 's,/run/nginx.pid,/tmp/nginx.pid,; s,/var/run/nginx.pid,/tmp/nginx.pid,' /etc/nginx/nginx.conf \
 && sed -i '/^http {/a \    proxy_temp_path /tmp/proxy_temp;\n    client_body_temp_path /tmp/client_temp;\n    fastcgi_temp_path /tmp/fastcgi_temp;\n    uwsgi_temp_path /tmp/uwsgi_temp;\n    scgi_temp_path /tmp/scgi_temp;' /etc/nginx/nginx.conf \
 && chown -R 101:0 /var/cache/nginx && chmod -R g+w /var/cache/nginx
USER 101
RUN grep -q 'application/wasm' /etc/nginx/mime.types
COPY --chown=0:0 deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build --chown=0:0 /app/dist/ /usr/share/nginx/html/
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
