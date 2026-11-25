FROM ghcr.io/lavalink-devs/lavalink:4.2.2-alpine

USER root
RUN apk add --no-cache python3 py3-pip \
  && pip install --break-system-packages --no-cache-dir yt-dlp
COPY lavalink-plugins/lavasrc-plugin-4.8.3.jar /opt/Lavalink/plugins/
COPY lavalink/application.yml /opt/Lavalink/application.yml
USER lavalink
