FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# The app calls /api on its own origin; nginx proxies it to the gateway.
RUN npm run build

# Runs as the image's nginx user (uid 101), so it listens on unprivileged
# ports; compose maps 80 and 443 to them.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03

COPY --from=build /app/dist /usr/share/nginx/html

COPY nginx.conf.template /etc/nginx/templates/default.conf.template

# The base image's user already; stated so a base change cannot make it root.
USER nginx

EXPOSE 8080 8443

# 127.0.0.1, not localhost: the base image's IPv6 entrypoint script runs before
# the template is rendered, so its `listen [::]:8080` is overwritten and nginx
# ends up IPv4-only. localhost resolves to ::1 first and the probe would fail
# against a perfectly healthy container.
HEALTHCHECK --interval=5s --timeout=3s --retries=5 CMD ["wget", "-qO-", "http://127.0.0.1:8080/nginx-health"]

CMD ["nginx", "-g", "daemon off;"]
