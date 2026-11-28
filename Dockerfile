# Quire local sandbox: anvil (with the canonical EntryPoint v0.7 bytecode) + all contracts + seed data + the app.
# No secrets: every role uses anvil's public development keys.
#   docker compose up --build   ->  app http://localhost:8080 , chain RPC http://localhost:8545
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl git ca-certificates lsof && rm -rf /var/lib/apt/lists/*
ENV FOUNDRY_DIR=/opt/foundry PATH=/opt/foundry/bin:$PATH
RUN curl -L https://foundry.paradigm.xyz | bash && /opt/foundry/bin/foundryup -i v1.5.1
WORKDIR /quire
COPY app/package.json app/package-lock.json app/
RUN cd app && npm ci --ignore-scripts
COPY . .
RUN cd contracts && forge build
EXPOSE 8080 8545
CMD ["bash", "scripts/docker-start.sh"]
