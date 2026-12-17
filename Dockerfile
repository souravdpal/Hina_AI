FROM node:22-bookworm-slim

ENV NEXT_TELEMETRY_DISABLED=1
ENV PATH="/app/.venv/bin:${PATH}"

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 python3-venv python3-pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY requirements.txt ./
RUN python3 -m venv /app/.venv \
    && /app/.venv/bin/python -m pip install --no-cache-dir --upgrade pip \
    && /app/.venv/bin/python -m pip install --no-cache-dir -r requirements.txt

COPY . .
RUN mkdir -p /app/data /app/.next/cache /host-project/app /host-project/components \
      /host-project/interface /host-project/lib /host-project/skills /host-project/public \
      /host-project/prisma /host-project /app/.hina-run/tunnel-state \
    && touch /host-project/package.json /host-project/README.md /host-project/project.md \
      /host-project/requirements.txt /host-project/next.config.ts /host-project/tsconfig.json \
    && ./node_modules/.bin/prisma generate --schema prisma/schema.prisma \
    && npm run build \
    && chown -R node:node /app/data /app/.next/cache /app/.venv

COPY docker-entrypoint.sh /usr/local/bin/hina-entrypoint
RUN chmod 0755 /usr/local/bin/hina-entrypoint

USER node
ENV NODE_ENV=production
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/hina-entrypoint"]
