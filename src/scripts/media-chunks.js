/**
 * Transfer a cached file using bounded, JSON-compatible Foundry user queries.
 * @module
 */

import { MAX_CACHE_BYTES } from "./asset-cache.js";

// Each reply carries at most 128 KiB of base64. Never keep a second copy of the GM's file.
const CHUNK_BYTES = 96 * 1024;
const transfers = new WeakMap();

/** Encode bytes on browsers with and without the typed-array base64 API. */
function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

/** Bind each continuation to the original immutable Blob, even if the same URL is reloaded. */
export async function mediaChunk(blob, { offset = 0, id }) {
  if (!blob || !blob.size || blob.size > MAX_CACHE_BYTES) throw new Error("File unavailable for GM transfer.");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= blob.size || offset % CHUNK_BYTES !== 0)
    throw new Error("Invalid media offset.");
  let transfer = transfers.get(blob);
  if (offset > 0) {
    if (!transfer || id !== transfer) throw new Error("Media transfer expired.");
  } else if (!transfer) {
    transfer = crypto.getRandomValues(new Uint32Array(4)).join("-");
    transfers.set(blob, transfer);
  }
  const bytes = await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer();
  return { kind: "chunk", id: transfer, offset, size: blob.size, type: blob.type, data: encode(new Uint8Array(bytes)) };
}

/** Verify the range and transfer identity before accepting each reply. */
function decode(chunk, first, offset) {
  const length = Math.min(CHUNK_BYTES, first.size - offset);
  if (
    chunk?.kind !== "chunk" ||
    chunk.id !== first.id ||
    chunk.size !== first.size ||
    chunk.type !== first.type ||
    chunk.offset !== offset ||
    typeof chunk.data !== "string" ||
    chunk.data.length !== 4 * Math.ceil(length / 3)
  )
    throw new Error("Invalid media chunk.");
  const bytes = Uint8Array.fromBase64
    ? Uint8Array.fromBase64(chunk.data)
    : Uint8Array.from(atob(chunk.data), (char) => char.charCodeAt(0));
  if (bytes.length !== length) throw new Error("Truncated media chunk.");
  return bytes;
}

/** Fetch small batches in parallel and preserve file order regardless of reply order. */
export async function receiveMedia(first, query) {
  if (
    typeof first?.id !== "string" ||
    !first.id ||
    typeof first.type !== "string" ||
    !Number.isSafeInteger(first.size) ||
    first.size <= 0 ||
    first.size > MAX_CACHE_BYTES
  )
    throw new Error("Invalid media transfer.");
  const parts = [decode(first, first, 0)];
  let next = CHUNK_BYTES;
  while (next < first.size) {
    const batch = [];
    for (let i = 0; i < 3 && next < first.size; i++, next += CHUNK_BYTES) {
      const offset = next;
      batch.push(query({ id: first.id, offset }).then((chunk) => decode(chunk, first, offset)));
    }
    parts.push(...(await Promise.all(batch)));
  }
  return new Blob(parts, { type: first.type });
}
