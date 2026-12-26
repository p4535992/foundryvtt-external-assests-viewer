/**
 * Load authorized media locally while preserving the original Foundry document URLs.
 * @module
 */

import { MODULE_ID } from "./constants.js";
import { assetDownload } from "./origins.js";
import { cachedMedia } from "./asset-cache.js";

/** Give Pixi's built-in parsers the authenticated bytes, retaining the original asset cache key. */
async function loadTexture(src, asset, loader) {
  const download = assetDownload(src);
  if (!download) throw new Error("Missing source credentials.");
  const blob = await cachedMedia("blob", src, download);
  const video = blob.type.startsWith("video/") || /\.(webm|mp4|ogv|m4v)$/i.test(new URL(src).pathname);
  const parser = loader.parsers.find((entry) => entry.name === (video ? "loadVideo" : "loadTextures"));
  if (!parser) throw new Error("Media loader unavailable.");
  const url = URL.createObjectURL(blob);
  try {
    return await parser.load(url, asset, loader);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Keep private audio in the module cache so clearing it never touches unrelated Foundry sounds. */
export async function loadSound(wrapped, ...args) {
  const download = assetDownload(this.src);
  if (!download) return wrapped(...args);
  this.buffer = await cachedMedia("audio", this.src, async () => {
    const blob = await download();
    return this.context.decodeAudioData(await blob.arrayBuffer());
  });
  this.element = null;
}

/** Supply a local image candidate without replacing editable source fields. */
async function loadImage(image, src, download) {
  const blob = await cachedMedia("blob", src, download);
  if (!image.isConnected || image.src !== src || image.srcset) return;
  const local = URL.createObjectURL(blob);
  try {
    image.srcset = local;
    await image.decode();
  } finally {
    URL.revokeObjectURL(local);
  }
}

/** Match configured sources on every client. Ordinary assets use the native loaders. */
export function registerMediaLoaders() {
  const pixi = globalThis.PIXI;
  if (pixi?.ExtensionType?.LoadParser) {
    pixi.extensions.add({
      name: MODULE_ID,
      extension: { type: pixi.ExtensionType.LoadParser, priority: 100 },
      test: (src) => Boolean(assetDownload(src)),
      load: loadTexture,
      unload: (texture) => texture.destroy(true),
    });
  }
  Hooks.on("renderApplicationV2", (_app, element) => {
    for (const image of element.querySelectorAll("img[src]:not([srcset])")) {
      const src = image.src;
      const download = assetDownload(src);
      if (download)
        void loadImage(image, src, download).catch(() => {
          console.warn(MODULE_ID + " | Unable to load a private image.");
        });
    }
  });
}
