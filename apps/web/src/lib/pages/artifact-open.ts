import { bestEffort } from "@lares/logging/best-effort";
import { recheckSessionOnUnauthorized, withSpaceHeaders } from "../query/rpc";

export type ArtifactTarget = { botId: string } | { groupId: string };

export function decodeArtifactBase64(contentBase64: string): Uint8Array {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** The picture in a base64 `data:` URL. The page's security policy blocks fetching one. */
export function dataUrlBlob(dataUrl: string): Blob {
  const [head = "", body = ""] = dataUrl.split(",", 2);
  const type = /^data:([^;,]+);base64$/.exec(head)?.[1];
  if (!type) throw new Error("That is not a base64 data URL.");
  return new Blob([decodeArtifactBase64(body) as Uint8Array<ArrayBuffer>], { type });
}

/** Sends the file's bytes as the request body, so a large file is never held as base64. */
export async function uploadArtifactFile(
  target: ArtifactTarget,
  file: Blob,
  meta: { name: string; mimeType: string; clientNonce: string; expectedThreadId?: string },
  spaceId: string | null,
  /** Told how much has gone, from 0 to 1, for a file large enough to wait for. */
  onProgress?: (sent: number) => void,
): Promise<{ id: string }> {
  const { name, ...rest } = meta;
  const params = new URLSearchParams({ ...target, ...rest });
  const url = `/api/artifacts?${params}`;
  const headers = withSpaceHeaders(
    {
      "content-type": "application/octet-stream",
      "x-lares-file-name": encodeURIComponent(name),
    },
    spaceId,
  );
  const response = onProgress
    ? await postWithProgress(url, headers, file, onProgress)
    : await fetch(url, { method: "POST", headers, body: file });
  return (await readArtifactResponse(response)).json();
}

/** `fetch` reports no upload progress, so this one request goes by XMLHttpRequest. */
function postWithProgress(
  url: string,
  headers: Headers,
  body: Blob,
  onProgress: (sent: number) => void,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    for (const [key, value] of headers) request.setRequestHeader(key, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () =>
      resolve(new Response(request.responseText || null, { status: request.status }));
    request.onerror = () => reject(new TypeError("Failed to fetch"));
    request.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    request.send(body);
  });
}

export async function fetchArtifactBlob(target: ArtifactTarget, artifactId: string): Promise<Blob> {
  const params = new URLSearchParams(target);
  const response = await fetch(`/api/artifacts/${encodeURIComponent(artifactId)}?${params}`, {
    headers: withSpaceHeaders(),
  });
  return (await readArtifactResponse(response)).blob();
}

async function readArtifactResponse(response: Response): Promise<Response> {
  if (response.ok) return response;
  recheckSessionOnUnauthorized(response.status);
  const body = await bestEffort("read artifact error", response.json());
  throw new Error(
    typeof body?.error === "string" ? body.error : `Request failed (${response.status})`,
  );
}

export async function fetchArtifactBytes(
  target: ArtifactTarget,
  artifactId: string,
): Promise<Uint8Array> {
  const blob = await fetchArtifactBlob(target, artifactId);
  return new Uint8Array(await blob.arrayBuffer());
}

export function downloadArtifactBytes(name: string, mimeType: string, bytes: Uint8Array): void {
  downloadBlob(name, new Blob([new Uint8Array(bytes)], { type: mimeType }));
}

function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  downloadArtifactUrl(name, url);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadArtifactUrl(name: string, url: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}

export async function downloadArtifact(
  target: ArtifactTarget,
  artifactId: string,
  name: string,
): Promise<void> {
  downloadBlob(name, await fetchArtifactBlob(target, artifactId));
}
