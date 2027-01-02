FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_COMMIT_SHA
RUN npm run build

FROM nginx:alpine
ENV PORTAL_API_UPSTREAM=http://portal-api:8000
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
RUN test -s /usr/share/nginx/html/index.html && \
    PORTAL_API_UPSTREAM=http://127.0.0.1:8000 envsubst '$PORTAL_API_UPSTREAM' \
    < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf && \
    nginx -t && rm /etc/nginx/conf.d/default.conf
