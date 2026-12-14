import { escapePromptData, redactSecrets } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { runAsTenant } from "@lares/db";
import { profileSubject } from "../memory/user-profile.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import { markReadOutsideContent } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { argsError } from "../runs/turn/tool-args.js";
import { knowledgeFoldersEnabled } from "./knowledge-files.js";
import { searchKnowledge } from "./knowledge-index.js";
import { SEARCH_FILES_NO_MATCH_NOTE } from "./knowledge-search.prompt.js";
import { searchFilesArgs } from "./knowledge-search.tool-definition.js";

const EXCERPT_CHARS = 1_000;

/**
 * The folders this run may search: the person's own, only in a chat that is theirs alone, since
 * everyone in a shared chat reads what the bot says. Empty when the deployment has this off.
 */
export async function userKnowledgeRoots(
  prisma: Pick<PrismaClient, "spaceMember" | "userKnowledgeFolder">,
  run: { spaceId: string; userId: string },
  chat: { privateMemberUserId: string | null; ownerStartedRun: boolean },
): Promise<string[]> {
  if (!knowledgeFoldersEnabled()) return [];
  const userId = await profileSubject(prisma, run, chat);
  if (!userId) return [];
  const rows = await runAsTenant({ spaceId: run.spaceId, userId }, () =>
    prisma.userKnowledgeFolder.findMany({ where: { userId }, select: { path: true } }),
  );
  return rows.map(({ path }) => path);
}

export async function searchFiles(ctx: RunContext, call: ToolCall) {
  const input = searchFilesArgs.safeParse(call.args);
  if (!input.success) return call.finish({ error: argsError(input.error) });
  const roots = await userKnowledgeRoots(ctx.deps.prisma, ctx.run, {
    privateMemberUserId: ctx.privateMemberUserId,
    ownerStartedRun: ctx.source.ownerStartedRun,
  });
  const found = await searchKnowledge({
    roots,
    query: input.data.query,
    meaning: ctx.memory.meaning,
    signal: ctx.context.signal,
  });
  const results = found.map((chunk) => ({
    file: chunk.file,
    line: chunk.line,
    excerpt: escapePromptData(redactSecrets(chunk.text.slice(0, EXCERPT_CHARS), ctx.secrets)),
  }));
  if (results.length)
    await markReadOutsideContent(
      ctx,
      results.map((result) => result.excerpt),
    );
  return call.finish(results.length ? { results } : { results, note: SEARCH_FILES_NO_MATCH_NOTE });
}
