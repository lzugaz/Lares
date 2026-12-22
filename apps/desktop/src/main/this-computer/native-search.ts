// Bot web search on a Mac: SearXNG in its own VM of the computer runtime, published on loopback only.
// The same image, digest and settings as the Compose stack (infra/searxng/settings.yml, which
// native-stack.test.ts keeps identical). The server asks DuckDuckGo directly while it is not up.
import type { HelperVm } from "./native-vm.js";

export const SEARXNG_CONTAINER = "lares-searxng";
export const SEARXNG_IMAGE =
  "searxng/searxng:2026.12.11-810901eb5@sha256:67af0a37a3c4e391971a4926940070a1716b28100922ca4275e759d650391c9e";

export const SEARXNG_SETTINGS = `# Bundled web search for bots: SearXNG (AGPL-3.0, no account or key) asked from the api and worker
# only, over a network no other service joins. docker-compose.yml mounts this file; the images
# compose file carries a copy that infra/updater/src/compose-images.test.ts keeps identical.
# The secret key comes from SEARXNG_SECRET, which the service generates at each start.
use_default_settings:
  engines:
    keep_only:
      - google
      - bing
      - duckduckgo
      - brave
      - wikipedia
      - openstreetmap
      - mojeek
      - yahoo
      - startpage

search:
  # The API (WEB_SEARCH_URL) asks for json.
  formats:
    - html
    - json

server:
  # Internal only, so there is no public traffic to rate limit.
  limiter: false
  public_instance: false

outgoing:
  request_timeout: 5.0
  max_request_timeout: 10.0

general:
  # Wikipedia and OpenStreetMap refuse to load without a contact address for the software asking.
  contact_url: https://github.com/lzugaz/lares

engines:
  # Answers "near me" questions: place names and addresses.
  - name: openstreetmap
    categories:
      - general
      - map
  # Off by default upstream; they keep answering when the big engines challenge automated searches.
  - name: mojeek
    disabled: false
  - name: yahoo
    disabled: false
  - name: startpage
    disabled: false
`;

/** Unless `.env` names a search provider or server of its own, the stack runs SearXNG for it. */
export const managesSearch = (stackEnv: Map<string, string>) =>
  !stackEnv.get("WEB_PROVIDER") && !stackEnv.get("WEB_SEARCH_URL");

export const SEARXNG_VM: HelperVm = {
  name: "searxng",
  container: SEARXNG_CONTAINER,
  image: SEARXNG_IMAGE,
  containerPort: 8080,
  memory: "512m",
  entrypoint: "/bin/sh",
  command: [
    "-c",
    'printf "%s" "$LARES_SEARXNG_SETTINGS" > /etc/searxng/settings.yml; export SEARXNG_SECRET="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d " \\n")"; exec /usr/local/searxng/entrypoint.sh',
  ],
  env: { GRANIAN_HOST: "0.0.0.0", LARES_SEARXNG_SETTINGS: SEARXNG_SETTINGS },
  download: null,
  failure: null,
};
