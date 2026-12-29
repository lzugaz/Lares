import {
  ATTACHMENT_IMAGE_MAX_EDGE,
  ATTACHMENT_IMAGE_QUALITY,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_COUNT,
  isAttachmentVideoMimeType,
  VIDEO_MAX_SECONDS,
} from "@lares/contracts";
import {
  attachmentExtensionForMimeType,
  inferAttachmentMimeType,
  isStaticPng,
  PNG_ANIMATION_HEADER_BYTES,
} from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import * as DocumentPicker from "expo-document-picker";
import { File, FileMode } from "expo-file-system";
import type * as ImageManipulatorModule from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { DroppedFile } from "./file-drop";
import { releaseDroppedFile } from "./file-drop";
import type { PickedAttachment, PickSkip } from "./pick-attachments-filter.js";
import {
  attachmentCountSkipReason,
  attachmentSizeSkipReason,
  attachmentSkipReason,
  filterPickedAttachments,
  pickedAttachment,
  VIDEO_TOO_LONG_REASON,
} from "./pick-attachments-filter.js";
import { shrinkVideo } from "./video-shrink";

export type { PickedAttachment, PickSkip } from "./pick-attachments-filter.js";

let imageManipulator: typeof ImageManipulatorModule | null | undefined;

function loadImageManipulator() {
  if (imageManipulator !== undefined) return imageManipulator;
  imageManipulator = null;
  try {
    if (requireOptionalNativeModule("ExpoImageManipulator")) {
      imageManipulator = require("expo-image-manipulator") as typeof ImageManipulatorModule;
    }
  } catch {
    // Older binaries may not be able to load the package.
  }
  return imageManipulator;
}

function photoName(asset: ImagePicker.ImagePickerAsset, id: string | number): string {
  const mimeType = asset.mimeType;
  const extension = mimeType?.startsWith("image/") ? attachmentExtensionForMimeType(mimeType) : "";
  return asset.fileName ?? `photo-${id}${extension || ".jpg"}`;
}

function compressedImageName(name: string, format: ImageManipulatorModule.SaveFormat): string {
  const extension = format === "png" ? ".png" : ".jpg";
  return `${name.replace(/\.[^./\\]+$/, "") || "photo"}${extension}`;
}

async function prepareImage(
  uri: string,
  name: string,
  sourceMimeType: string | null | undefined,
  width: number | undefined,
  height: number | undefined,
) {
  const mimeType = inferAttachmentMimeType(name, sourceMimeType ?? undefined);
  // HEIC and HEIF are accepted as files, but a photo still converts to JPEG; if it cannot,
  // report it as unsupported instead of sending a format that most viewers cannot open.
  const needsConversion = mimeType === "image/heic" || mimeType === "image/heif";
  const unconverted = needsConversion ? null : mimeType;
  // Preserve animation and transparency in GIF and WebP images.
  if (mimeType === "image/gif" || mimeType === "image/webp") return { uri, name, mimeType };
  const needsResize = width && height && Math.max(width, height) > ATTACHMENT_IMAGE_MAX_EDGE;
  // Photo formats that viewers cannot open (such as HEIC) convert even when already small.
  if (!needsResize && mimeType && !needsConversion) {
    return { uri, name, mimeType };
  }
  if (mimeType === "image/png") {
    try {
      const handle = new File(uri).open(FileMode.ReadOnly);
      try {
        if (!isStaticPng(await handle.readBytes(PNG_ANIMATION_HEADER_BYTES))) {
          return { uri, name, mimeType };
        }
      } finally {
        handle.close();
      }
    } catch {
      // Never flatten a PNG when its animation metadata cannot be inspected.
      return { uri, name, mimeType };
    }
  }
  const manipulator = loadImageManipulator();
  if (!manipulator) return { uri, name, mimeType: unconverted };
  const format =
    mimeType === "image/png" ? manipulator.SaveFormat.PNG : manipulator.SaveFormat.JPEG;
  try {
    const context = manipulator.ImageManipulator.manipulate(uri);
    if (needsResize) {
      context.resize(
        width >= height
          ? { width: ATTACHMENT_IMAGE_MAX_EDGE }
          : { height: ATTACHMENT_IMAGE_MAX_EDGE },
      );
    }
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ compress: ATTACHMENT_IMAGE_QUALITY, format });
    return {
      uri: saved.uri,
      name: compressedImageName(name, format),
      mimeType: format === "png" ? "image/png" : "image/jpeg",
    };
  } catch {
    // An unreadable or unsupported image should not block the whole picker.
    return { uri, name, mimeType: unconverted };
  }
}

/**
 * A video ready to send. iPhone already exports a smaller copy while picking or recording; Android
 * hands over the camera's own file, which is re-encoded here when it is large.
 */
async function prepareVideo(uri: string, name: string, mimeType: string | null, maxBytes: number) {
  const shrunk = await shrinkVideo(uri);
  const sent = shrunk ?? uri;
  try {
    const { contentBase64, size } = await readUriAsBase64(sent, maxBytes);
    return {
      name: shrunk ? `${name.replace(/\.[^./\\]+$/, "") || "video"}.mp4` : name,
      mimeType: shrunk ? "video/mp4" : mimeType,
      size,
      contentBase64,
    };
  } finally {
    if (shrunk)
      void bestEffort(
        "delete the smaller video",
        Promise.resolve().then(() => new File(shrunk).delete()),
      );
  }
}

const videoType = (name: string, reported: string | null | undefined) => {
  const mimeType = inferAttachmentMimeType(name, reported ?? undefined);
  return mimeType && isAttachmentVideoMimeType(mimeType) ? mimeType : null;
};

function videoName(asset: ImagePicker.ImagePickerAsset): string {
  const mimeType = asset.mimeType;
  const extension = mimeType?.startsWith("video/") ? attachmentExtensionForMimeType(mimeType) : "";
  return asset.fileName ?? `video-${Date.now()}${extension || ".mp4"}`;
}

/** The picker reports a video's length in milliseconds. */
const tooLong = (asset: ImagePicker.ImagePickerAsset) =>
  (asset.duration ?? 0) > (VIDEO_MAX_SECONDS + 1) * 1000;

/** Small enough to send from a phone, and plenty for a chat. iPhone only; Android ignores it. */
const iosVideoOptions = () => ({
  videoExportPreset: ImagePicker.VideoExportPreset?.MediumQuality,
  videoQuality: ImagePicker.UIImagePickerControllerQualityType?.Medium,
  videoMaxDuration: VIDEO_MAX_SECONDS,
});

async function readUriAsBase64(
  uri: string,
  maxBytes: number,
): Promise<{ contentBase64: string; size: number }> {
  const file = new File(uri);
  const knownSize = file.info().size;
  if (typeof knownSize === "number" && knownSize > maxBytes) {
    return { contentBase64: "", size: knownSize };
  }
  const contentBase64 = await file.base64();
  const size = knownSize ?? Math.floor((contentBase64.length * 3) / 4);
  return { contentBase64, size };
}

export async function pickFromLibrary(
  existingCount = 0,
  maxBytes = ATTACHMENT_MAX_BYTES,
  maxCount = ATTACHMENT_MAX_COUNT,
  videoBytes = maxBytes,
): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    quality: 1,
    ...iosVideoOptions(),
  });
  if (result.canceled) return { attachments: [], skipped: [] };
  const attachments: PickedAttachment[] = [];
  const skipped: PickSkip[] = [];
  for (const asset of result.assets) {
    const isVideo = asset.type === "video";
    const originalName = isVideo ? videoName(asset) : photoName(asset, asset.assetId ?? Date.now());
    if (isVideo && tooLong(asset)) {
      skipped.push({ name: originalName, reason: VIDEO_TOO_LONG_REASON });
      continue;
    }
    // Once full, let the filter report the skip without processing the file.
    let candidate: Parameters<typeof filterPickedAttachments>[1][number] = {
      name: originalName,
      mimeType: inferAttachmentMimeType(originalName, asset.mimeType ?? undefined),
      size: 0,
      contentBase64: "",
      previewUri: isVideo ? undefined : asset.uri,
    };
    if (existingCount + attachments.length < maxCount && isVideo) {
      try {
        const type = videoType(originalName, asset.mimeType);
        candidate = await prepareVideo(asset.uri, originalName, type, videoBytes);
      } catch {
        skipped.push({ name: originalName, reason: "could not read" });
        continue;
      }
    } else if (existingCount + attachments.length < maxCount) {
      try {
        const prepared = await prepareImage(
          asset.uri,
          originalName,
          asset.mimeType,
          asset.width,
          asset.height,
        );
        const { contentBase64, size } = await readUriAsBase64(prepared.uri, maxBytes);
        candidate = {
          name: prepared.name,
          mimeType: prepared.mimeType,
          size,
          contentBase64,
          previewUri: prepared.uri,
        };
      } catch {
        // One unreadable photo must not discard the rest of the selection.
        skipped.push({ name: originalName, reason: "could not read" });
        continue;
      }
    }
    const filtered = filterPickedAttachments(
      existingCount + attachments.length,
      [candidate],
      maxBytes,
      maxCount,
      videoBytes,
    );
    attachments.push(...filtered.attachments);
    skipped.push(...filtered.skipped);
  }
  return { attachments, skipped };
}

/** Records in the system camera, which asks for the microphone itself; nothing runs after it. */
export async function recordVideo(
  existingCount = 0,
  maxBytes = ATTACHMENT_MAX_BYTES,
  maxCount = ATTACHMENT_MAX_COUNT,
  videoBytes = maxBytes,
): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    return { attachments: [], skipped: [{ name: "camera", reason: "permission denied" }] };
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["videos"],
    ...iosVideoOptions(),
  });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { attachments: [], skipped: [] };
  const name = videoName(asset);
  if (tooLong(asset)) {
    return { attachments: [], skipped: [{ name, reason: VIDEO_TOO_LONG_REASON }] };
  }
  try {
    const video = await prepareVideo(asset.uri, name, videoType(name, asset.mimeType), videoBytes);
    return filterPickedAttachments(existingCount, [video], maxBytes, maxCount, videoBytes);
  } catch {
    return { attachments: [], skipped: [{ name, reason: "could not read" }] };
  }
}

export async function takePhoto(
  existingCount = 0,
  maxBytes = ATTACHMENT_MAX_BYTES,
  maxCount = ATTACHMENT_MAX_COUNT,
): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    return { attachments: [], skipped: [{ name: "camera", reason: "permission denied" }] };
  }
  const result = await ImagePicker.launchCameraAsync({ quality: 1 });
  if (result.canceled) return { attachments: [], skipped: [] };
  const asset = result.assets[0];
  if (!asset) return { attachments: [], skipped: [] };
  const originalName = photoName(asset, Date.now());
  const prepared = await prepareImage(
    asset.uri,
    originalName,
    asset.mimeType,
    asset.width,
    asset.height,
  );
  try {
    const { contentBase64, size } = await readUriAsBase64(prepared.uri, maxBytes);
    return filterPickedAttachments(
      existingCount,
      [
        {
          name: prepared.name,
          mimeType: prepared.mimeType,
          size,
          contentBase64,
          previewUri: prepared.uri,
        },
      ],
      maxBytes,
      maxCount,
    );
  } catch {
    // The camera delivered a photo this build cannot read; report it instead of throwing.
    return { attachments: [], skipped: [{ name: prepared.name, reason: "could not read" }] };
  }
}

export async function pickDocuments(
  existingCount = 0,
  maxBytes = ATTACHMENT_MAX_BYTES,
  maxCount = ATTACHMENT_MAX_COUNT,
  videoBytes = maxBytes,
): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return { attachments: [], skipped: [] };
  const attachments: PickedAttachment[] = [];
  const skipped: PickSkip[] = [];
  for (const asset of result.assets ?? []) {
    const name = asset.name ?? "file";
    if (existingCount + attachments.length >= maxCount) {
      skipped.push({ name, reason: attachmentCountSkipReason(maxCount) });
      continue;
    }
    const mimeType = inferAttachmentMimeType(name, asset.mimeType ?? undefined);
    let candidate: Parameters<typeof filterPickedAttachments>[1][number];
    try {
      const video = videoType(name, asset.mimeType);
      candidate = video
        ? await prepareVideo(asset.uri, name, video, videoBytes)
        : { name, mimeType, ...(await readUriAsBase64(asset.uri, maxBytes)) };
    } catch {
      // One unreadable document must not discard the rest of the selection.
      skipped.push({ name, reason: "could not read" });
      continue;
    }
    const filtered = filterPickedAttachments(
      existingCount + attachments.length,
      [candidate],
      maxBytes,
      maxCount,
      videoBytes,
    );
    attachments.push(...filtered.attachments);
    skipped.push(...filtered.skipped);
  }
  return { attachments, skipped };
}

export async function readDroppedFiles(
  files: DroppedFile[],
  existingCount = 0,
  maxBytes = ATTACHMENT_MAX_BYTES,
  notCopied: readonly string[] = [],
  maxCount = ATTACHMENT_MAX_COUNT,
  videoBytes = maxBytes,
): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const skipped: PickSkip[] = notCopied.map((name) => ({
    name,
    reason: attachmentCountSkipReason(maxCount),
  }));
  const attachments: PickedAttachment[] = [];
  // Resized copies live outside the dropped-file cache, so they are deleted here.
  const resized: string[] = [];
  try {
    for (const file of files) {
      let { uri, name, size } = file;
      let mimeType = inferAttachmentMimeType(name, file.mimeType || undefined);
      const full = existingCount + attachments.length >= maxCount;
      if (!full && uri && file.width && file.height && mimeType?.startsWith("image/")) {
        const prepared = await prepareImage(uri, name, mimeType, file.width, file.height);
        if (prepared.uri !== uri) {
          resized.push(prepared.uri);
          let resizedSize: number | undefined;
          try {
            resizedSize = new File(prepared.uri).info().size;
          } catch {
            // Keeps the original when the resized copy cannot be measured.
          }
          if (resizedSize !== undefined) {
            ({ uri, name } = prepared);
            mimeType = inferAttachmentMimeType(name, prepared.mimeType ?? undefined);
            size = resizedSize;
          }
        }
      }
      const reason = attachmentSkipReason(
        { name, size: size ?? 0, mimeType },
        existingCount,
        attachments.length,
        maxBytes,
        maxCount,
        videoBytes,
      );
      if (reason) {
        skipped.push({ name, reason });
        continue;
      }
      if (!uri) {
        // A file the native side could not copy is reported like one that cannot be read.
        skipped.push({ name, reason: "permission denied" });
        continue;
      }
      const limit = videoType(name, mimeType) ? videoBytes : maxBytes;
      const read = await readUriAsBase64(uri, limit).catch(() => null);
      if (!read) {
        // A copy that vanished or cannot be read costs that file only.
        skipped.push({ name, reason: "permission denied" });
        continue;
      }
      const { contentBase64 } = read;
      size = read.size;
      if (size > limit) {
        skipped.push({ name, reason: attachmentSizeSkipReason(limit) });
        continue;
      }
      const previewUri = mimeType?.startsWith("image/")
        ? `data:${mimeType};base64,${contentBase64}`
        : undefined;
      attachments.push(pickedAttachment({ name, mimeType, size, contentBase64, previewUri }));
    }
  } finally {
    await Promise.allSettled([
      ...files.flatMap((file) => (file.uri ? [releaseDroppedFile(file.uri)] : [])),
      ...resized.map(async (uri) => new File(uri).delete()),
    ]);
  }
  return { attachments, skipped };
}
