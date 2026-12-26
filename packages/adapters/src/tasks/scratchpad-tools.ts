import type { ScratchpadStep } from "@lares/contracts";
import {
  MAX_SCRATCHPAD_STEPS,
  SCRATCHPAD_STEP_MAX_LENGTH,
  ScratchpadStepsSchema,
} from "@lares/contracts";
import type { PrismaClient } from "@lares/db";

export const SCRATCHPAD_STATUSES = ["open", "parked", "done"] as const;
export type ScratchpadStatus = (typeof SCRATCHPAD_STATUSES)[number];

export const OPEN_SCRATCHPAD_STATUSES: ScratchpadStatus[] = ["open", "parked"];

export const SCRATCHPAD_TITLE_MAX_LENGTH = 200;
export const SCRATCHPAD_NOTES_MAX_LENGTH = 4_000;

export type ScratchpadToolDeps = {
  prisma: PrismaClient;
};

export type ScratchpadRow = {
  id: string;
  botId: string;
  title: string;
  status: string;
  notes: string;
  steps?: unknown;
  createdAt: Date;
  updatedAt: Date;
};

export function mapScratchpadItem(row: ScratchpadRow) {
  return {
    id: row.id,
    botId: row.botId,
    title: row.title,
    status: coerceScratchpadStatus(row.status),
    notes: row.notes,
    steps: ScratchpadStepsSchema.catch([]).parse(row.steps ?? []),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** A goal's steps from a tool call: titles, or `{ title, done }` once some are finished. */
function parseSteps(value: unknown): { steps: ScratchpadStep[] } | { error: string } {
  const parsed = ScratchpadStepsSchema.safeParse(
    Array.isArray(value)
      ? value.map((step) => (typeof step === "string" ? { title: step } : step))
      : value,
  );
  return parsed.success
    ? { steps: parsed.data }
    : {
        error: `steps must be a list of at most ${MAX_SCRATCHPAD_STEPS} steps, each { title, done } with a title of at most ${SCRATCHPAD_STEP_MAX_LENGTH} characters.`,
      };
}

export function isScratchpadStatus(value: unknown): value is ScratchpadStatus {
  return typeof value === "string" && (SCRATCHPAD_STATUSES as readonly string[]).includes(value);
}

export function coerceScratchpadStatus(value: unknown): ScratchpadStatus {
  return isScratchpadStatus(value) ? value : "open";
}

export async function listScratchpadItems(
  deps: ScratchpadToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** A member's private chat keeps its own notes; null is the bot's shared scratchpad. */
    memberUserId?: string | null;
    status?: ScratchpadStatus;
    includeDone?: boolean;
  },
) {
  const statusFilter = input.status
    ? { status: input.status }
    : input.includeDone
      ? {}
      : { status: { in: OPEN_SCRATCHPAD_STATUSES } };
  const rows = await deps.prisma.scratchpadItem.findMany({
    where: {
      spaceId: input.spaceId,
      botId: input.botId,
      memberUserId: input.memberUserId ?? null,
      ...statusFilter,
    },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(mapScratchpadItem);
}

export async function addScratchpadItemFromTool(
  deps: ScratchpadToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** A member's private chat keeps its own notes; null is the bot's shared scratchpad. */
    memberUserId?: string | null;
    userId: string;
    title: string;
    status?: string;
    notes?: string;
    steps?: unknown;
  },
) {
  const title = input.title.trim();
  if (!title) return { error: "title is required." };
  if (title.length > SCRATCHPAD_TITLE_MAX_LENGTH)
    return { error: `title must be at most ${SCRATCHPAD_TITLE_MAX_LENGTH} characters.` };
  const notes = (input.notes ?? "").trim();
  if (notes.length > SCRATCHPAD_NOTES_MAX_LENGTH)
    return { error: `notes must be at most ${SCRATCHPAD_NOTES_MAX_LENGTH} characters.` };

  const plan = parseSteps(input.steps ?? []);
  if ("error" in plan) return plan;

  let status: ScratchpadStatus = "open";
  if (input.status !== undefined) {
    if (!isScratchpadStatus(input.status)) {
      return { error: "status must be open, parked, or done." };
    }
    status = input.status;
  }

  const row = await deps.prisma.scratchpadItem.create({
    data: {
      spaceId: input.spaceId,
      botId: input.botId,
      userId: input.userId,
      memberUserId: input.memberUserId ?? null,
      title,
      status,
      notes,
      steps: plan.steps,
    },
  });
  return { item: mapScratchpadItem(row) };
}

/** Items are the bot's, shared by every member of its space, except a private chat's own. */
function scratchpadItemScope(
  input: { spaceId: string; botId: string; memberUserId?: string | null },
  id: string,
) {
  return {
    id,
    spaceId: input.spaceId,
    botId: input.botId,
    memberUserId: input.memberUserId ?? null,
  };
}

export async function updateScratchpadItemFromTool(
  deps: ScratchpadToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** A member's private chat keeps its own notes; null is the bot's shared scratchpad. */
    memberUserId?: string | null;
    userId: string;
    itemId: string;
    title?: string;
    status?: string;
    notes?: string;
    steps?: unknown;
  },
) {
  const itemId = input.itemId.trim();
  if (!itemId) return { error: "itemId is required." };

  const existing = await deps.prisma.scratchpadItem.findFirst({
    where: scratchpadItemScope(input, itemId),
  });
  if (!existing) return { error: "Scratchpad item not found." };

  const data: { title?: string; status?: string; notes?: string; steps?: ScratchpadStep[] } = {};
  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) return { error: "title cannot be empty." };
    if (title.length > SCRATCHPAD_TITLE_MAX_LENGTH)
      return { error: `title must be at most ${SCRATCHPAD_TITLE_MAX_LENGTH} characters.` };
    data.title = title;
  }
  if (input.status !== undefined) {
    if (!isScratchpadStatus(input.status)) {
      return { error: "status must be open, parked, or done." };
    }
    data.status = input.status;
  }
  if (input.notes !== undefined) {
    const notes = input.notes.trim();
    if (notes.length > SCRATCHPAD_NOTES_MAX_LENGTH)
      return { error: `notes must be at most ${SCRATCHPAD_NOTES_MAX_LENGTH} characters.` };
    data.notes = notes;
  }
  if (input.steps !== undefined && input.steps !== null) {
    const plan = parseSteps(input.steps);
    if ("error" in plan) return plan;
    data.steps = plan.steps;
  }
  if (Object.keys(data).length === 0) {
    return { error: "Provide title, status, notes, and/or steps to update." };
  }

  // The scope is part of the write, so the item cannot change hands between the read and it.
  const [row] = await deps.prisma.scratchpadItem.updateManyAndReturn({
    where: scratchpadItemScope(input, existing.id),
    data,
  });
  if (!row) return { error: "Scratchpad item not found." };
  return { item: mapScratchpadItem(row) };
}

export async function completeScratchpadItemFromTool(
  deps: ScratchpadToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** A member's private chat keeps its own notes; null is the bot's shared scratchpad. */
    memberUserId?: string | null;
    userId: string;
    itemId: string;
  },
) {
  return updateScratchpadItemFromTool(deps, {
    ...input,
    status: "done",
  });
}

export async function removeScratchpadItemFromTool(
  deps: ScratchpadToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** A member's private chat keeps its own notes; null is the bot's shared scratchpad. */
    memberUserId?: string | null;
    userId: string;
    itemId: string;
  },
) {
  const itemId = input.itemId.trim();
  if (!itemId) return { error: "itemId is required." };

  const existing = await deps.prisma.scratchpadItem.findFirst({
    where: scratchpadItemScope(input, itemId),
  });
  if (!existing) return { error: "Scratchpad item not found." };

  const { count } = await deps.prisma.scratchpadItem.deleteMany({
    where: scratchpadItemScope(input, existing.id),
  });
  if (count === 0) return { error: "Scratchpad item not found." };
  return { ok: true as const, itemId: existing.id, title: existing.title };
}

export async function listScratchpadItemsFromTool(
  deps: ScratchpadToolDeps,
  input: {
    spaceId: string;
    botId: string;
    /** A member's private chat keeps its own notes; null is the bot's shared scratchpad. */
    memberUserId?: string | null;
    includeDone?: boolean;
  },
) {
  const items = await listScratchpadItems(deps, {
    spaceId: input.spaceId,
    botId: input.botId,
    memberUserId: input.memberUserId,
    includeDone: input.includeDone,
  });
  return { items };
}
