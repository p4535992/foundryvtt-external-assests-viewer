/**
 * Keep downloaded media in this client only for the lifetime of the world session.
 * @module
 */

import { moduleSocket } from "./socket/module-socket.js";

/** A relayed file must fit in the same bounded cache used by the local media loaders. */
export const MAX_CACHE_BYTES = 128 * 1024 * 1024;

/** Bounded, least-recently-used storage for blobs and decoded audio. */
export class AssetCache {
  #entries = new Map();
  #pending = new Map();
  #bytes = 0;
  #maxBytes;
  #maxEntries;

  /** Limit retained media and the number of small files independently. */
  constructor(maxBytes = MAX_CACHE_BYTES, maxEntries = 256) {
    this.#maxBytes = maxBytes;
    this.#maxEntries = maxEntries;
  }

  /** Read an existing entry without starting a download if it has expired. */
  lookup(key) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  /**
   * Share simultaneous loads and retain only successful results.
   * @template {Blob | AudioBuffer} T
   * @param {string} key
   * @param {() => Promise<T>} load
   * @returns {Promise<T>}
   */
  async get(key, load) {
    const value = this.lookup(key);
    if (value) return value;
    const pending = this.#pending.get(key);
    if (pending) return pending;

    const request = Promise.resolve().then(load);
    this.#pending.set(key, request);
    try {
      const value = await request;
      // Clearing during a download must not repopulate the cache or cancel playback.
      if (this.#pending.get(key) !== request) return value;
      const bytes = value.size ?? value.length * value.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
      if (!(bytes > 0 && bytes <= this.#maxBytes)) return value;
      this.#entries.set(key, { value, bytes });
      this.#bytes += bytes;
      while (this.#entries.size > this.#maxEntries || this.#bytes > this.#maxBytes) {
        const oldest = this.#entries.keys().next().value;
        this.#bytes -= this.#entries.get(oldest).bytes;
        this.#entries.delete(oldest);
      }
      return value;
    } finally {
      if (this.#pending.get(key) === request) this.#pending.delete(key);
    }
  }

  /** Drop retained and in-flight references without destroying resources in use. */
  clear() {
    this.#entries.clear();
    this.#pending.clear();
    this.#bytes = 0;
  }
}

const cache = new AssetCache();

/** Scope entries to this world and user, including in tests with multiple clients. */
function mediaKey(kind, src) {
  return JSON.stringify([game.world.id, game.user.id, kind, src]);
}

/** Reuse the same bytes across a transfer, without reloading an evicted file. */
export function retainedBlob(src) {
  return cache.lookup(mediaKey("blob", src));
}

/** Cache only media, never request headers or provider credentials. */
export function cachedMedia(kind, src, load) {
  return cache.get(mediaKey(kind, src), load);
}

/** Forget this client's media and acknowledge the request. */
export function clearAssetCache() {
  cache.clear();
  return true;
}

/** Release cached media on navigation, logout and disconnection from the world. */
export function registerCacheCleanup() {
  globalThis.addEventListener?.("pagehide", clearAssetCache);
  game.socket?.on("disconnect", clearAssetCache);
}

/** Clear locally first and report any connected clients that did not acknowledge the GM. */
export async function clearWorldCache() {
  if (!game.user?.isGM) throw new Error("GM only.");
  clearAssetCache();
  const others = game.users.filter((user) => user.active && user.id !== game.user.id);
  if (!others.length) return 0;
  const results = await moduleSocket.executeForUsers(
    "clearAssetCache",
    others.map((user) => user.id),
  );
  const confirmed = [...results.values()].filter((result) => result.status === "fulfilled" && result.value === true);
  return others.length - confirmed.length;
}
