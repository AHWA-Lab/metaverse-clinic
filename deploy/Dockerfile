# 컨테이너로 돌릴 때: 레포 맨 위에서
#   docker build -f deploy/Dockerfile -t metaverse-clinic .
#   docker run -d --restart unless-stopped -p 8080:8080 metaverse-clinic
FROM node:22-alpine
WORKDIR /srv/metaverse-clinic
COPY app ./app
COPY server ./server
COPY preview/kit ./preview/kit
USER node
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server/server.mjs"]
