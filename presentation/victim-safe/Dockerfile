FROM node:22-bookworm-slim

# Wie victim-a/b, aber mit bubblewrap. Hier laeuft safe-install.
RUN apt-get update && \
    apt-get install -y --no-install-recommends bubblewrap ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /work
CMD ["tail", "-f", "/dev/null"]
