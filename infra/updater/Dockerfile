# The updater is the only service that gets the Docker CLI and the Docker socket, so it is built
# separately from the application image rather than adding root-equivalent tooling to api, worker,
# and web. It is also the only service the update never recreates, so its own image moves on the
# operator's schedule: `docker compose pull updater && docker compose up -d updater`.
FROM docker:29-cli@sha256:5a7af0dcb0e46c803efe9b45371dd21cb500e5b4453250394ac6f06d49b6e6f1 AS dockercli

# What the Debian layer below is keyed on: the month, and the versions of what talks to the
# network. See the app's Dockerfile.
FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS os-state
COPY infra/sandboxes/computer/apt-security.sh /tmp/apt-security.sh
ARG OS_REFRESH
ARG OS_CHECK
RUN : "${OS_CHECK}" && { echo "refresh ${OS_REFRESH}" \
  && /tmp/apt-security.sh --versions openssl git; } > /os-state

# Dependencies are installed from the manifests alone, so a release that only changes source
# leaves their layer as it was. pnpm and its download cache stay in this stage.
FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS deps
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .pnpmfile.cjs ./
COPY patches patches
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/ui-tokens/package.json packages/ui-tokens/
COPY packages/logging/package.json packages/logging/
COPY infra/updater/package.json infra/updater/
# Without --cpu=current the workspace settings also fetch the other architecture's binaries.
RUN corepack enable && pnpm install --frozen-lockfile --prod --cpu=current --os=current \
  --filter "@lares/updater..."
COPY infra/compose/prune-server-deps.sh /tmp/prune-server-deps.sh
RUN bash /tmp/prune-server-deps.sh /app

FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/docker-compose \
  /usr/local/libexec/docker/cli-plugins/docker-compose
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/docker-buildx \
  /usr/local/libexec/docker/cli-plugins/docker-buildx
RUN npm install --global --ignore-scripts npm@11.21.2 && npm cache clean --force && rm -rf /root/.npm
COPY infra/sandboxes/computer/apt-security.sh /tmp/apt-security.sh
COPY --from=os-state /os-state /etc/lares-os-state
RUN /tmp/apt-security.sh \
  && apt-get update && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --link --from=deps /app /app
COPY packages/contracts packages/contracts
COPY packages/core packages/core
COPY packages/ui-tokens packages/ui-tokens
COPY packages/logging packages/logging
COPY infra/updater infra/updater
RUN /tmp/apt-security.sh --check && rm -f /tmp/apt-security.sh
WORKDIR /app/infra/updater
ARG GIT_SHA
ENV GIT_SHA=$GIT_SHA
# Keep Node as the container process so SIGTERM reaches the graceful shutdown handler.
CMD ["node", "--import", "tsx", "src/index.ts"]
