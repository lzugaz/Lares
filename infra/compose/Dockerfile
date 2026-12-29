FROM node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496 AS toolchain
# pnpm lives in the image so containers start without downloading it.
ENV COREPACK_HOME=/usr/local/share/corepack
RUN corepack enable
WORKDIR /app
COPY --chmod=755 package.json ./
# The first run fetches pnpm's native binary into COREPACK_HOME; the runtime, which may have no
# network, copies it from here.
RUN corepack install && pnpm --version >/dev/null && chmod -R a+rX "${COREPACK_HOME}"

# Every release raises the version in some workspace manifests, which would reinstall every
# dependency and change the runtime's largest layer. The install does not read versions, so
# they are blanked here; the build stage copies the real manifests back with the source.
FROM toolchain AS versionless
COPY --chmod=755 pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY --chmod=755 patches patches
COPY --chmod=755 apps/api/package.json apps/api/
COPY --chmod=755 apps/cli/package.json apps/cli/
COPY --chmod=755 apps/desktop/package.json apps/desktop/
COPY --chmod=755 apps/mobile/package.json apps/mobile/
COPY --chmod=755 apps/web/package.json apps/web/
COPY --chmod=755 apps/worker/package.json apps/worker/
COPY --chmod=755 packages/adapter-kit/package.json packages/adapter-kit/
COPY --chmod=755 packages/adapters/package.json packages/adapters/
COPY --chmod=755 packages/auth/package.json packages/auth/
COPY --chmod=755 packages/chat-ui/package.json packages/chat-ui/
COPY --chmod=755 packages/contracts/package.json packages/contracts/
COPY --chmod=755 packages/core/package.json packages/core/
COPY --chmod=755 packages/db/package.json packages/db/
COPY --chmod=755 packages/i18n/package.json packages/i18n/
COPY --chmod=755 packages/logging/package.json packages/logging/
COPY --chmod=755 packages/memory/package.json packages/memory/
COPY --chmod=755 packages/page-kit/package.json packages/page-kit/
COPY --chmod=755 packages/testkit/package.json packages/testkit/
COPY --chmod=755 packages/ui-tokens/package.json packages/ui-tokens/
COPY --chmod=755 packages/ui-web/package.json packages/ui-web/
COPY --chmod=755 infra/sandboxes/supervisor/package.json infra/sandboxes/supervisor/
COPY --chmod=755 infra/updater/package.json infra/updater/
RUN node -e 'const fs = require("node:fs"); \
  for (const file of fs.globSync(["apps/*/package.json", "packages/*/package.json", "infra/*/package.json", "infra/sandboxes/*/package.json"])) { \
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), version: "0.0.0" }, null, 2)); \
  }'

# Manifests land before the source tree so editing a source file does not re-run the
# install. pnpm gets a partial workspace: every package listed in pnpm-workspace.yaml
# needs its manifest above, or --frozen-lockfile fails. The store is a cache mount, so
# a lockfile change reuses whatever was already downloaded.
FROM toolchain AS manifests
COPY --from=versionless /app /app

# Production dependencies get their own stage, built from the manifests alone, so the runtime's
# largest layer stays byte-identical until the lockfile changes and a deploy downloads only the
# app's own files.
FROM manifests AS deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --prod \
  --store-dir=/pnpm/store --cpu=current --os=current \
  --filter="@lares/api..." --filter="@lares/worker..." \
  --filter="@lares/web..." --filter="@lares/sandbox-supervisor..."
COPY infra/compose/prune-server-deps.sh /tmp/prune-server-deps.sh
RUN bash /tmp/prune-server-deps.sh /app

FROM manifests AS build
# Only what the image runs (api, worker, web, supervisor) and the root build tools, with
# native binaries for this image's platform alone. Mobile, desktop and the marketing site
# never run here.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile \
  --store-dir=/pnpm/store --cpu=current --os=current \
  --filter=. --filter="@lares/api..." --filter="@lares/worker..." \
  --filter="@lares/web..." --filter="@lares/sandbox-supervisor..."
# Normalize modes: a restrictive host umask (e.g. 077 on hardened hosts) would otherwise
# leave the copied tree unreadable to USER node at runtime.
COPY --chmod=755 . .
RUN pnpm --filter @lares/db generate
RUN pnpm --filter @lares/api --filter @lares/worker build
RUN LARES_ALLOW_DEV_SECRETS=1 pnpm --filter @lares/web build
# Build and test tooling stays here; the runtime takes its dependencies from the deps stage.
RUN find . -name node_modules -type d -prune -exec rm -rf {} + \
  && rm -rf apps/desktop apps/mobile docs examples

# What the Debian layer below is keyed on. A release build passes a new OS_CHECK every time, so
# this stage always asks Debian again, and an OS_REFRESH that changes monthly. The layer is
# rebuilt when either the month or one of these versions changes, and reused otherwise, so fixes
# to what reads untrusted input ship with the next release (docs/self-host-upgrading.md).
FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS os-state
COPY infra/sandboxes/computer/apt-security.sh /tmp/apt-security.sh
ARG OS_REFRESH
ARG OS_CHECK
RUN : "${OS_CHECK}" && { echo "refresh ${OS_REFRESH}" \
  && /tmp/apt-security.sh --versions ffmpeg openssl openssh-client; } > /os-state

FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
# The layers that rarely change come first, so a Debian refresh does not download them again.
ENV COREPACK_HOME=/usr/local/share/corepack
COPY --from=toolchain /usr/local/share/corepack /usr/local/share/corepack
RUN corepack enable
# Managed stdio package installs need npm; the Node image bundles an older copy.
RUN npm install --global --ignore-scripts npm@11.21.2 && npm cache clean --force && rm -rf /root/.npm
COPY infra/sandboxes/computer/apt-security.sh /tmp/apt-security.sh
COPY --from=os-state /os-state /etc/lares-os-state
# Prisma's migration engine detects and links against OpenSSL. A stdio MCP server that runs on
# another machine is launched over ssh, which the slim base image does not ship.
# The server rasterizes plot labels with Fontconfig and needs an installed font.
# Node bundles its own CA roots, but agent CLIs the server starts (such as `agy`) verify TLS
# against the system store, which the slim base image leaves empty.
# ffmpeg reads voice notes and phone recordings for the built-in transcriber. It depends on
# Mesa's GPU drivers and the LLVM they are built on, which are only ever loaded to draw with
# OpenGL; nothing here draws. dpkg leaves those files out and still records the packages, so
# apt stays consistent. The check after it fails the build if ffmpeg needed one of them.
RUN /tmp/apt-security.sh \
  && apt-get update && apt-get upgrade -y --no-install-recommends \
  && printf 'path-exclude=/usr/lib/*/%s\n' 'libLLVM*' 'libz3.so*' 'dri/*' > /etc/dpkg/dpkg.cfg.d/lares-headless \
  && apt-get install -y --no-install-recommends ca-certificates openssl openssh-client fontconfig fonts-dejavu-core ffmpeg \
  && rm /etc/dpkg/dpkg.cfg.d/lares-headless \
  && rm -rf /var/lib/apt/lists/* \
  && if find /usr/lib -type f -name 'libLLVM*' | grep .; then \
       echo "Mesa's drivers were meant to be left out of this image, but LLVM is in it." >&2; exit 1; \
     fi \
  && ffmpeg -hide_banner -version \
  && ! ldd /usr/bin/ffmpeg | grep "not found" \
  && du -sm /usr
WORKDIR /app
# --link keeps each layer independent of the ones below, so an unchanged one is reused as is.
COPY --link --from=deps /app /app
COPY --link --from=build /app /app
RUN install -d -m 750 -o node -g node /data /app/apps/web/node_modules/.vite-temp /app/apps/web/asset-archive /run/ingress /previous-speech-cache
# Last root step, so a cached earlier layer cannot be the filesystem that ships.
RUN /tmp/apt-security.sh --check && rm -f /tmp/apt-security.sh
ARG GIT_SHA
ENV NODE_ENV=production
ENV EMAIL_COPY_DIR=/app/email-copy
ENV GIT_SHA=$GIT_SHA
EXPOSE 3100 5173 7091
# The signal on which a replaced API lets its chat turns end before it exits (apps/api/src/http/drain.ts).
# deploy-main.sh sends it only to an API whose image names one.
LABEL org.lares.run-drain-signal=SIGUSR2
USER node
CMD ["pnpm", "--filter", "@lares/api", "start"]
