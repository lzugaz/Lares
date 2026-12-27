import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface ComposeService {
  image?: string;
  profiles?: string[];
  pull_policy?: string;
  build?: unknown;
  command?: unknown;
  env_file?: unknown;
  /** YAML may parse unquoted scalars as null/number/boolean. */
  environment?: Record<string, unknown>;
  volumes?: string[];
  ports?: unknown[];
  user?: string;
  restart?: string;
  network_mode?: string;
  networks?: string[];
}

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const composeFile = path.resolve(repoRoot, "infra/compose/docker-compose.images.yml");
const publishWorkflowFile = path.resolve(repoRoot, ".github/workflows/publish-server-image.yml");
const compose = parse(readFileSync(composeFile, "utf8"), { merge: true }) as {
  services: Record<string, ComposeService>;
  configs: Record<string, { content?: string }>;
};
const macReleaseWorkflow = readFileSync(
  path.resolve(repoRoot, ".github/workflows/release-lares-mac.yml"),
  "utf8",
);
const publishWorkflow = parse(readFileSync(publishWorkflowFile, "utf8")) as {
  jobs?: {
    publish?: {
      strategy?: {
        matrix?: {
          include?: Array<{ name?: string }>;
        };
      };
    };
  };
};

const interpolated = (name: string, fallback = "") => `\${${name}:-${fallback}}`;

const appServices = ["api", "worker", "web", "supervisor", "migrate"] as const;
const FIRST_PARTY_IMAGE = /ghcr\.io\/lzugaz\/lares\/([a-z0-9][a-z0-9._-]*)/g;

function firstPartyImageNames(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return [...value.matchAll(FIRST_PARTY_IMAGE)].map((match) => match[1] ?? "");
}

/**
 * The images compose file is the no-checkout happy path. It must stay pull-only and self-contained
 * so operators can drop it next to a .env outside any git worktree. Local Docker computers run via
 * an in-stack supervisor (app image + docker.sock) that stays unpublished on the host.
 */
describe("the images compose file", () => {
  it("runs postgres, app roles, supervisor, and a published computer image", () => {
    expect(Object.keys(compose.services).sort()).toEqual([
      "api",
      "computer",
      "data-init",
      "kokoro",
      "laya",
      "migrate",
      "postgres",
      "searxng",
      "supervisor",
      "tailscale",
      "tailscale-ingress",
      "updater",
      "web",
      "whisper",
      "worker",
    ]);
    for (const service of appServices) {
      expect(compose.services[service]?.image).toContain("ghcr.io/lzugaz/lares/app");
      expect(compose.services[service]?.image).toContain("LARES_IMAGE_TAG");
    }
    expect(compose.services.computer?.image).toContain("ghcr.io/lzugaz/lares/computer");
    expect(compose.services.computer?.pull_policy).toBe("missing");
    expect(compose.services.computer?.image).toContain("LARES_COMPUTER_IMAGE_TAG");
    expect(compose.services.postgres?.image).toMatch(
      /^\$\{POSTGRES_IMAGE:-postgres:16@sha256:[0-9a-f]{64}\}$/,
    );
    expect(compose.services["data-init"]?.image).toMatch(/^\$\{BUSYBOX_IMAGE:-busybox:1\}$/);
  });

  it("skips non-string Compose environment scalars when collecting image names", () => {
    expect(firstPartyImageNames(null)).toEqual([]);
    expect(firstPartyImageNames(true)).toEqual([]);
    expect(firstPartyImageNames(7091)).toEqual([]);
    expect(firstPartyImageNames("ghcr.io/lzugaz/lares/computer:edge")).toEqual(["computer"]);
  });

  it("defaults application and computer images to stable releases", () => {
    for (const name of appServices) {
      expect(compose.services[name]?.image).toContain("LARES_IMAGE_TAG:-latest");
    }
    expect(compose.services.computer?.image).toContain("LARES_COMPUTER_IMAGE_TAG:-latest");
    const template = readFileSync(path.join(repoRoot, "infra/compose/.env.images.example"), "utf8");
    expect(template).toContain("LARES_IMAGE_TAG=latest\n");
    expect(template).toContain("LARES_COMPUTER_IMAGE_TAG=latest\n");
  });

  it("keeps the optional scheduled updater private and disabled by default", () => {
    const updater = compose.services.updater;
    expect(updater?.profiles).toEqual(["updater"]);
    expect(updater?.environment?.LARES_COMPUTER_IMAGE).toBe(
      interpolated("LARES_COMPUTER_IMAGE", "ghcr.io/lzugaz/lares/computer"),
    );
    expect(updater?.ports).toBeUndefined();
    expect(updater?.env_file).toBeUndefined();
    expect(updater?.build).toBeUndefined();
    expect(updater?.networks).toEqual(["control"]);
    expect(updater?.environment?.LARES_AUTO_UPDATE_INTERVAL_HOURS).toBe(
      interpolated("LARES_AUTO_UPDATE_INTERVAL_HOURS", "0"),
    );
    expect(updater?.environment?.LARES_COMPOSE_FILE).toBe(
      interpolated("LARES_COMPOSE_FILE", "docker-compose.images.yml"),
    );
    expect(updater?.environment?.LARES_UPDATE_SERVICES).toBe(
      interpolated("LARES_UPDATE_SERVICES", "supervisor,computer"),
    );
    expect(updater?.volumes).toContain(
      `${interpolated("LARES_DEPLOY_DIR", "/srv/lares")}:${interpolated("LARES_DEPLOY_DIR", "/srv/lares")}`,
    );
    expect(compose.services.api?.environment?.LARES_UPDATER_TOKEN).toBeUndefined();
    expect(compose.services.worker?.environment?.LARES_UPDATER_TOKEN).toBeUndefined();
  });

  it("only references first-party images that the publish matrix publishes", () => {
    const published = new Set(
      (publishWorkflow.jobs?.publish?.strategy?.matrix?.include ?? [])
        .map((entry) => entry.name)
        .filter((name): name is string => typeof name === "string" && name.length > 0),
    );
    // The decision engine image is published beside the Mac app, from the same release tag.
    if (macReleaseWorkflow.includes("infra/laya/Dockerfile")) published.add("laya");
    const referenced = new Set<string>();
    for (const service of Object.values(compose.services)) {
      for (const name of firstPartyImageNames(service.image)) {
        referenced.add(name);
      }
      for (const value of Object.values(service.environment ?? {})) {
        for (const name of firstPartyImageNames(value)) {
          referenced.add(name);
        }
      }
    }
    expect(published.size).toBeGreaterThan(0);
    expect(referenced.has("computer")).toBe(true);
    for (const name of referenced) {
      expect(
        published.has(name),
        `${name} referenced by images compose but omitted from publish matrix`,
      ).toBe(true);
    }
  });

  it("passes optional HTTP(S)_PROXY / NO_PROXY into api and worker", () => {
    for (const name of ["api", "worker"] as const) {
      const env = compose.services[name]?.environment ?? {};
      expect(env.HTTP_PROXY).toBe("${HTTP_PROXY:-${http_proxy:-}}");
      expect(env.HTTPS_PROXY).toBe("${HTTPS_PROXY:-${https_proxy:-}}");
      expect(env.NO_PROXY).toBe("${NO_PROXY:-${no_proxy:-}}");
      expect(env.http_proxy).toBe("${http_proxy:-${HTTP_PROXY:-}}");
      expect(env.https_proxy).toBe("${https_proxy:-${HTTPS_PROXY:-}}");
      expect(env.no_proxy).toBe("${no_proxy:-${NO_PROXY:-}}");
    }
  });

  it("does not allocate a default network for offline init services", () => {
    for (const name of ["computer", "data-init"]) {
      expect(compose.services[name]?.network_mode).toBe("none");
      expect(compose.services[name]?.networks).toBeUndefined();
    }
    for (const name of ["postgres", ...appServices]) {
      expect(compose.services[name]?.networks?.length).toBeGreaterThan(0);
    }
    // Migrations only reach the database, never the internet.
    expect(compose.services.migrate?.networks).toEqual(["data"]);
  });

  it("runs Kokoro on a pinned image, on a network with no route out and no published port", () => {
    const kokoro = compose.services.kokoro;
    expect(kokoro?.image).toMatch(/kokoro-fastapi-cpu:v[\d.]+@sha256:[0-9a-f]{64}/);
    expect(kokoro?.networks).toEqual(["speech"]);
    expect(kokoro?.ports).toBeUndefined();
    expect(compose.services.api?.environment?.LARES_LOCAL_SPEECH_URL).toContain(
      "http://kokoro:8880/v1",
    );
  });

  // compat-shim(after v0.23.0): answers transcription until the api has its own models.
  it("keeps the previous transcriber on a pinned image, reached only over the speech network", () => {
    const whisper = compose.services.whisper;
    expect(whisper?.image).toMatch(/speaches:[\d.]+-cpu@sha256:[0-9a-f]{64}/);
    expect(whisper?.ports).toBeUndefined();
    // The speech network has no route out; `models` is joined by Whisper alone, to fetch its model.
    expect(whisper?.networks).toEqual(["speech", "models"]);
    const sharing = Object.entries(compose.services)
      .filter(([, service]) => service.networks?.includes("models"))
      .map(([name]) => name);
    expect(sharing).toEqual(["whisper"]);
    expect(compose.services.api?.environment?.LARES_PREVIOUS_TRANSCRIPTION_URL).toBe(
      "http://whisper:8000/v1",
    );
    expect(compose.services.api?.environment?.LARES_SPEECH_MODELS_DIR).toBe("/data/speech-models");
    // Kept loaded between requests, on the Mac too.
    expect(whisper?.environment?.WHISPER__TTL).toBe("-1");
    const mac = readFileSync(
      path.join(repoRoot, "apps/desktop/src/main/this-computer/native-speech.ts"),
      "utf8",
    );
    expect(mac).toContain(String(whisper?.image).replace(/^\$\{WHISPER_IMAGE:-|\}$/g, ""));
    expect(mac).toContain('WHISPER__TTL: "-1"');
  });

  it("runs SearXNG on a pinned image that only the api and worker share a network with", () => {
    const searxng = compose.services.searxng;
    expect(searxng?.image).toMatch(/searxng\/searxng:[\d.]+-[0-9a-f]+@sha256:[0-9a-f]{64}/);
    expect(searxng?.ports).toBeUndefined();
    expect(searxng?.networks).toEqual(["search"]);
    const sharing = Object.entries(compose.services)
      .filter(([, service]) => service.networks?.includes("search"))
      .map(([name]) => name);
    expect(sharing.sort()).toEqual(["api", "searxng", "worker"]);
    expect(compose.services.api?.environment?.WEB_SEARCH_URL).toContain(
      "http://searxng:8080/search",
    );
    // The file is carried inline so the images file works with no checkout.
    expect(compose.configs.searxng_settings?.content).toBe(
      readFileSync(path.join(repoRoot, "infra/searxng/settings.yml"), "utf8"),
    );
  });

  it("never builds from a checkout", () => {
    for (const service of Object.values(compose.services)) {
      expect(service.build).toBeUndefined();
    }
  });

  it("passes secrets from the --env-file by name instead of loading the whole file", () => {
    for (const service of ["api", "worker"]) {
      expect(compose.services[service]?.env_file).toBeUndefined();
      // A key with no value is filled from the --env-file when set and left unset otherwise.
      expect(compose.services[service]?.environment).toHaveProperty("ENCRYPTION_KEY", null);
      expect(compose.services[service]?.environment).toHaveProperty("OPENROUTER_API_KEY", null);
    }
  });

  it("defaults API and worker to Docker computers via the supervisor", () => {
    expect(compose.services.api?.environment?.SANDBOX_PROVIDER).toContain("docker");
    expect(compose.services.worker?.environment?.SANDBOX_PROVIDER).toContain("docker");
    expect(compose.services.api?.environment?.SANDBOX_SUPERVISOR_URL).toBe(
      "http://supervisor:7091",
    );
    expect(compose.services.worker?.environment?.SANDBOX_SUPERVISOR_URL).toBe(
      "http://supervisor:7091",
    );
  });

  it("keeps Docker access on the supervisor and opt-in updater only", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      const hasSocket = (service.volumes ?? []).some((volume) => volume.includes("docker.sock"));
      if (name === "supervisor") {
        expect(hasSocket).toBe(true);
        expect(service.ports).toBeUndefined();
        expect(service.user).toBe("root");
        expect(String(service.command)).toContain("sandbox-supervisor");
      } else if (name === "updater") {
        expect(hasSocket).toBe(true);
        expect(service.profiles).toEqual(["updater"]);
        expect(service.ports).toBeUndefined();
      } else {
        expect(hasSocket).toBe(false);
      }
    }
  });

  it("defaults the configurable web bind to loopback and keeps the API private", () => {
    expect(compose.services.web?.ports).toEqual([
      "${LARES_WEB_BIND:-127.0.0.1}:${LARES_WEB_PORT:-5173}:5173",
    ]);
    expect(compose.services.api?.ports).toEqual(["127.0.0.1:${LARES_API_PORT:-3100}:3100"]);
    for (const key of ["BETTER_AUTH_URL", "WEB_ORIGIN", "API_URL"]) {
      expect(compose.services.api?.environment?.[key]).toBe(`\${${key}:-http://127.0.0.1:5173}`);
    }
    expect(compose.services.postgres?.ports).toBeUndefined();
    expect(compose.services.supervisor?.ports).toBeUndefined();
  });

  it("passes logging variables to the supervisor without putting them on computer containers", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the literal Compose expression
    expect(compose.services.supervisor?.environment?.AXIOM_TOKEN).toBe("${AXIOM_TOKEN:-}");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the literal Compose expression
    expect(compose.services.supervisor?.environment?.AXIOM_DATASET).toBe("${AXIOM_DATASET:-}");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the literal Compose expression
    expect(compose.services.supervisor?.environment?.SENTRY_DSN).toBe("${SENTRY_DSN:-}");
    expect(compose.services.computer?.environment?.AXIOM_TOKEN).toBeUndefined();
    expect(compose.services.computer?.environment?.SENTRY_DSN).toBeUndefined();
    expect(compose.services.computer?.environment?.LOG_LEVEL).toBeUndefined();
  });
});
