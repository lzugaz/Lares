import { bestEffort } from "@lares/logging/best-effort";
import { requireOptionalNativeModule } from "expo-modules-core";

type ShrinkModule = {
  /** A smaller H.264 copy's URI, or null when the file is already small enough. */
  shrink(uri: string): Promise<string | null>;
};

/**
 * A smaller copy of a large video, or null to send the original: on iPhone, which exports a smaller
 * one while picking, on a build without the module, and when the phone cannot re-encode it.
 */
export async function shrinkVideo(uri: string): Promise<string | null> {
  const native = requireOptionalNativeModule<ShrinkModule>("LaresVideoShrink");
  if (!native) return null;
  return (await bestEffort("make the video smaller", native.shrink(uri))) ?? null;
}
