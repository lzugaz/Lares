import { createHash } from "node:crypto";
import type { BotTeam, BotTeamIndex } from "@lares/contracts";
import { BotTeamIndexSchema, BotTeamSchema } from "@lares/contracts";
import { ClientError, readResponseWithin } from "@lares/core";
import { getLogger } from "@lares/logging";

/** The only place team files come from; there is no setting that points anywhere else. */
export const MARKETPLACE_URL = "https://www.uselares.dev/marketplace/";

const INDEX_MAX_BYTES = 64 * 1024;
const TEAM_MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 6_000;

export class MarketplaceUnavailableError extends ClientError {
  constructor(options?: ErrorOptions) {
    super("SERVICE_UNAVAILABLE", "Teams could not be loaded. Try again later.", undefined, options);
    this.name = "MarketplaceUnavailableError";
  }
}

export type MarketplaceSource = ReturnType<typeof createMarketplaceSource>;

/**
 * Downloads team files when asked and keeps none of them. A request carries no cookie, account,
 * referrer or identifier; a redirect is refused rather than followed; size and time are capped.
 */
export function createMarketplaceSource(
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
) {
  const request = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

  async function read(file: string, maxBytes: number): Promise<unknown> {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await request(new URL(file, MARKETPLACE_URL), {
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Marketplace answered ${response.status}`);
      }
      const bytes = await readResponseWithin(response, {
        maxBytes,
        tooLargeMessage: "Marketplace file is too large",
        signal,
      });
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch (error) {
      // Offline and blocked servers are expected; the reason is for whoever runs this one.
      getLogger().warn("marketplace file could not be downloaded", { "marketplace.file": file });
      throw new MarketplaceUnavailableError({ cause: error });
    }
  }

  return {
    async index(): Promise<BotTeamIndex> {
      const parsed = BotTeamIndexSchema.safeParse(await read("index.json", INDEX_MAX_BYTES));
      if (!parsed.success) throw new MarketplaceUnavailableError({ cause: parsed.error });
      return parsed.data;
    },
    /** `teamId` is a schema slug, so it cannot name another path. */
    async team(teamId: string): Promise<BotTeam> {
      const parsed = BotTeamSchema.safeParse(await read(`${teamId}.json`, TEAM_MAX_BYTES));
      if (!parsed.success || parsed.data.id !== teamId) {
        throw new MarketplaceUnavailableError({ cause: parsed.error });
      }
      return parsed.data;
    },
  };
}

/** Of everything a preview shows: a file changed without a new version is still caught. */
export function botTeamDigest(team: BotTeam): string {
  return createHash("sha256").update(JSON.stringify(team)).digest("hex");
}
