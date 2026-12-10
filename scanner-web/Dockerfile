FROM node:22-bookworm-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends bubblewrap git ca-certificates python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.js ./
RUN mkdir -p /app/scans /work

EXPOSE 8080
CMD ["node", "server.js"]