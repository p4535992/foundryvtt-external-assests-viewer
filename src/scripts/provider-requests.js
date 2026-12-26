/**
 * Shared HTTP transport for provider metadata and validated media downloads.
 * @module
 */

import { MAX_CACHE_BYTES } from "./asset-cache.js";
import { responseType } from "./providers/media-formats.js";

/** Issue an isolated request. A redirect must never carry credentials to another host. */
export async function request(url, options, timeout) {
  const response = await fetch(url, {
    ...options,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
  }).catch(() => {
    throw new Error("Unable to reach the media provider.");
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Provider request failed (HTTP " + response.status + ").");
  }
  return response;
}

/** Enforce the transfer limit even when a server omits Content-Length or sends compressed data. */
async function boundedBlob(response) {
  if (!response.body || Number(response.headers.get("content-length")) > MAX_CACHE_BYTES) {
    await response.body?.cancel();
    throw new Error("File unavailable for GM transfer.");
  }
  let size = 0;
  const limit = new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > MAX_CACHE_BYTES) throw new Error("File exceeds the GM transfer limit.");
      controller.enqueue(chunk);
    },
  });
  return new Response(response.body.pipeThrough(limit), { headers: response.headers }).blob();
}

/** Validate responses on direct loads, temporary links, signed GETs and GM transfers. */
export async function downloadFile(source, { endpoint = source.endpoint, headers, method = "GET", relay = false }) {
  const response = await request(endpoint, { method, headers }, relay ? 45_000 : 60_000);
  const type = responseType(response.headers.get("content-type"), source.mediaType, source.rawType);
  if (!type) {
    await response.body?.cancel();
    throw new Error("Unsupported media response.");
  }
  const blob = await (relay ? boundedBlob(response) : response.blob());
  if (!blob.size) throw new Error("Empty media response.");
  return blob.type === type ? blob : blob.slice(0, blob.size, type);
}
