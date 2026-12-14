import { accountPreferencesChangesScope } from "@lares/db";
import { knowledgeFoldersService } from "../account/knowledge-folders.js";
import type { RouterContext } from "./context.js";

/** The signed-in user's own document folders: only they read or change them. */
export function knowledgeFolderRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const folders = knowledgeFoldersService(deps);
  const changed = (userId: string) =>
    deps.events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "preferences");
  return {
    knowledgeFolders: {
      list: authed.knowledgeFolders.list.handler(({ context }) => folders.list(context.actor)),
      add: authed.knowledgeFolders.add.handler(async ({ context, input }) => {
        await folders.add(context.actor, input.path);
        await changed(context.actor.userId);
        return { ok: true as const };
      }),
      remove: authed.knowledgeFolders.remove.handler(async ({ context, input }) => {
        await folders.remove(context.actor, input.id);
        await changed(context.actor.userId);
        return { ok: true as const };
      }),
    },
  };
}
