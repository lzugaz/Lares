import type { MenuAction } from "@expo/ui/community/menu";
import {
  attachmentMaxBytes,
  attachmentMaxCount,
  VIDEO_MAX_SECONDS,
  videoMaxBytes,
} from "@lares/contracts";
import { attachmentsForThread } from "@lares/core";
import { ph, t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { registerSessionDiskCache } from "../../api/session";
import { errorText } from "../../api/user-error";
import type { ComposerDraftScope } from "../../composer/composer-draft";
import type { PickedAttachment } from "../../composer/pick-attachments";
import {
  pickDocuments,
  pickFromLibrary,
  readDroppedFiles,
  recordVideo,
  takePhoto,
} from "../../composer/pick-attachments";
import {
  attachmentCountSkipReason,
  VIDEO_TOO_LONG_REASON,
} from "../../composer/pick-attachments-filter";
import { useFileDrop } from "../../composer/use-file-drop";

export type PendingAttachment = PickedAttachment & { threadKey: string };

/** Retained drafts for inactive chats stay within this many full messages' worth of bytes;
 * past that the least recently saved chat's draft is dropped. */
const RETAINED_DRAFT_BUDGET_MESSAGES = 2;

function retainedScopeKey(scope: ComposerDraftScope): string {
  return `${scope.apiBase}\n${scope.userId}\n${scope.threadKey}`;
}

/** A chat's unsent attachments, kept while its screen is away so leaving without sending does
 * not lose them. The text draft persists on disk; attachment bytes do not fit that file. */
const retainedDraftAttachments = new Map<string, PendingAttachment[]>();

function retainedDraftBytes(list: readonly PendingAttachment[]): number {
  let total = 0;
  for (const item of list) total += Math.floor((item.contentBase64.length * 3) / 4);
  return total;
}

// Every session change (sign-in, sign-out, server switch) deletes retained drafts, so another
// account inherits none of them.
registerSessionDiskCache(() => retainedDraftAttachments.clear());

function formatAttachmentSkip(item: { name: string; reason: string }): string {
  const name = item.name === "camera" ? t`Camera` : item.name;
  if (item.reason === "permission denied") return t`${name} (permission denied)`;
  if (item.reason.startsWith("over "))
    return t`${name} (over ${ph({ limit: item.reason.slice(5) })})`;
  if (item.reason === "unsupported type") return t`${name} (unsupported type)`;
  const maxMatch = /^max (\d+) attachments$/.exec(item.reason);
  if (maxMatch) {
    return t`${name} (max ${ph({ count: maxMatch[1] ?? "" })} attachments)`;
  }
  if (item.reason === VIDEO_TOO_LONG_REASON) {
    return t`${name} (longer than ${ph({ minutes: VIDEO_MAX_SECONDS / 60 })} minutes)`;
  }
  if (item.reason === "could not read") return t`${name} (could not read)`;
  return `${name} (${item.reason})`;
}

/** The composer's draft attachments, kept per chat, from the picker menu or a file drop. */
export function useThreadAttachments({
  botId,
  groupId,
  readOnly,
  uploadConfig,
  draftScope,
}: {
  botId?: string;
  groupId?: string;
  readOnly: boolean;
  uploadConfig?: {
    maxUploadSizeBytes?: number;
    maxVideoUploadSizeBytes?: number;
    maxAttachmentsPerMessage?: number;
  };
  /** The chat's draft key; unsent attachments stay under it between visits to the chat. */
  draftScope?: ComposerDraftScope;
}) {
  const { t } = useLingui();
  const threadKey = groupId ?? botId;
  // The chat an attachment belongs to: its draft scope, which tells a bot's shared and private
  // chats apart, so a file picked in one never lands or sends in the other.
  const attachmentKey = draftScope?.threadKey ?? threadKey;
  // The committed chat's key, read after an await: set at commit, so a render that React
  // discards never moves it.
  const attachmentKeyRef = useRef(attachmentKey);
  useLayoutEffect(() => {
    attachmentKeyRef.current = attachmentKey;
  }, [attachmentKey]);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>(() =>
    draftScope ? (retainedDraftAttachments.get(retainedScopeKey(draftScope)) ?? []) : [],
  );
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const activePendingAttachments = attachmentsForThread(pendingAttachments, attachmentKey);
  // Read by a second drop that starts before the first one commits.
  const pendingAttachmentsRef = useRef(pendingAttachments);
  pendingAttachmentsRef.current = pendingAttachments;
  // The chat whose draft this state holds; a warm link to another chat reuses the screen, so
  // the state swaps to that chat's draft instead of writing this chat's over it.
  const liveScopeKey = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const key = draftScope ? retainedScopeKey(draftScope) : null;
    if (liveScopeKey.current !== key) {
      liveScopeKey.current = key;
      if (key !== null) setPendingAttachments(retainedDraftAttachments.get(key) ?? []);
      return;
    }
    if (key !== null) {
      // Re-save at the end, so the bound below drops the oldest chats' drafts first.
      retainedDraftAttachments.delete(key);
      if (pendingAttachments.length) retainedDraftAttachments.set(key, pendingAttachments);
      const budget =
        RETAINED_DRAFT_BUDGET_MESSAGES *
        attachmentMaxBytes(uploadConfig) *
        attachmentMaxCount(uploadConfig);
      let total = 0;
      for (const list of retainedDraftAttachments.values()) total += retainedDraftBytes(list);
      for (const [oldest, list] of retainedDraftAttachments) {
        // This chat's own draft never goes; only the inactive chats' do.
        if (total <= budget || oldest === key) break;
        retainedDraftAttachments.delete(oldest);
        total -= retainedDraftBytes(list);
      }
    }
  }, [pendingAttachments, draftScope, uploadConfig]);

  const attachActions: MenuAction[] = [
    { id: "library", title: t`Photo library`, image: "photo.on.rectangle" },
    { id: "camera", title: t`Camera`, image: "camera" },
    { id: "video", title: t`Record video`, image: "video" },
    { id: "file", title: t`File`, image: "doc" },
  ];

  function attachFrom(source: string) {
    if (source === "library") void addAttachments(pickFromLibrary);
    else if (source === "camera") void addAttachments(takePhoto);
    else if (source === "video") void addAttachments(recordVideo);
    else if (source === "file") void addAttachments(pickDocuments);
  }

  async function addAttachments(
    picker: (
      existingCount: number,
      maxBytes: number,
      maxCount: number,
      videoBytes: number,
    ) => Promise<{
      attachments: PickedAttachment[];
      skipped: Array<{ name: string; reason: string }>;
    }>,
  ) {
    const targetKey = attachmentKey;
    if (!targetKey) return;
    let result: Awaited<ReturnType<typeof picker>>;
    try {
      result = await picker(
        activePendingAttachments.length,
        attachmentMaxBytes(uploadConfig),
        attachmentMaxCount(uploadConfig),
        videoMaxBytes(uploadConfig),
      );
    } catch (error) {
      // A picker that fails to open reports it instead of rejecting unhandled.
      setAttachmentNotice(errorText(error, t`Could not attach files`));
      return;
    }
    if (attachmentKeyRef.current !== targetKey) return;
    // Two drops can overlap, so the room left is settled against the draft as it
    // is now, not as it was when this read began.
    const room = Math.max(
      0,
      attachmentMaxCount(uploadConfig) -
        attachmentsForThread(pendingAttachmentsRef.current, targetKey).length,
    );
    const accepted = result.attachments
      .slice(0, room)
      .map((attachment) => ({ ...attachment, threadKey: targetKey }));
    if (accepted.length) {
      // The ref moves now, not only at the next render, so another read that settles
      // before that render sees the room this one has already taken.
      pendingAttachmentsRef.current = [...pendingAttachmentsRef.current, ...accepted];
      setPendingAttachments((current) => [...current, ...accepted]);
    }
    const skipped = [
      ...result.skipped,
      ...result.attachments.slice(room).map((attachment) => ({
        name: attachment.name,
        reason: attachmentCountSkipReason(attachmentMaxCount(uploadConfig)),
      })),
    ];
    setAttachmentNotice(
      skipped.length
        ? t`Skipped ${ph({ items: skipped.map((item) => formatAttachmentSkip(item)).join(", ") })}`
        : null,
    );
  }

  useFileDrop(
    threadKey ?? null,
    ({ files, skipped }) => {
      void addAttachments((count, maxBytes, maxCount, videoBytes) =>
        readDroppedFiles(files, count, maxBytes, skipped, maxCount, videoBytes),
      );
    },
    {
      enabled: !readOnly && Boolean(groupId ?? botId),
      // The native copy has one limit; the reader holds other files to theirs.
      maxBytes: Math.max(attachmentMaxBytes(uploadConfig), videoMaxBytes(uploadConfig)),
      maxFiles: attachmentMaxCount(uploadConfig),
    },
  );

  return {
    attachmentKey,
    attachmentKeyRef,
    pendingAttachments,
    pendingAttachmentsRef,
    setPendingAttachments,
    activePendingAttachments,
    attachmentNotice,
    setAttachmentNotice,
    attachActions,
    attachFrom,
  };
}
