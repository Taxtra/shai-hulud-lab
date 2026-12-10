FROM node:22-alpine

# Dev-Container, der ein "Opfer" darstellt. Er zeigt auf die lokale Registry,
# nie auf das echte npm. Er bleibt am Leben, damit ihr euch reinhaengen koennt:
#   docker compose exec victim-a sh

WORKDIR /work
COPY npmrc /root/.npmrc

# Registry zur Laufzeit aus NPM_REGISTRY setzen (Standard: verdaccio im Lab-Netz)
CMD ["sh", "-c", "npm config set registry ${NPM_REGISTRY:-http://verdaccio:4873} && echo 'victim bereit. registry='$(npm config get registry) && tail -f /dev/null"]
