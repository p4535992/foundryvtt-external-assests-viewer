/**
 * Persist GM source settings and coordinate authorized media transfers across Foundry clients.
 * @module
 */

import { cachedMedia, clearWorldCache, retainedBlob } from "./asset-cache.js";
import { MODULE_ID } from "./constants.js";
import { mediaChunk, receiveMedia } from "./media-chunks.js";
import { responseType } from "./providers/media-formats.js";
import { getProvider, matchOrigin, normalizeProject, PROVIDERS, resolveSource } from "./providers/registry.js";
import { moduleSocket } from "./socket/module-socket.js";

export { normalizeProject, PROVIDERS, resolveSource };

/** Scope credentials to the GM, world and selected source in this tab. */
function tokenKey({ provider, project }) {
  return JSON.stringify([MODULE_ID, game.world.id, game.user.id, provider, project]);
}

/** Return source metadata for the settings window without exposing credentials. */
export function listOrigins() {
  if (!game.user?.isGM) return [];
  return game.settings.get(MODULE_ID, "origins").map(({ provider, project, owner }) => ({
    provider,
    project,
    name: PROVIDERS[provider],
    connected: owner === game.user.id && Boolean(sessionStorage.getItem(tokenKey({ provider, project }))),
  }));
}

/**
 * Add, replace or remove a source. Only routing metadata is stored in the world.
 * @param {string} provider
 * @param {string} project
 * @param {string | null} token A null token removes the source.
 * @param {{accessKeyId?: string, region?: string, sessionToken?: string}} [options] S3 credentials.
 * @returns {Promise<number | null>} Number of unconfirmed cache resets, or null if delivery failed.
 */
export async function saveOrigin(provider, project, token, options = {}) {
  if (!game.user?.isGM || !project || normalizeProject(provider, project) !== project)
    throw new Error("Invalid source.");
  const origin = { provider, project, owner: game.user.id };
  const key = tokenKey(origin);
  const saved = game.settings.get(MODULE_ID, "origins");
  const origins = saved.filter((item) => item.provider !== provider || item.project !== project);
  let credential;
  if (token !== null) {
    const adapter = getProvider(provider);
    if (
      adapter.scope === "host" &&
      origins.some((item) => getProvider(item.provider)?.scope === "host" && item.project === project)
    )
      throw new Error("Duplicate host.");
    credential = adapter.credential(token, options);
    origins.push(origin);
  }
  const previous = sessionStorage.getItem(key);
  const next = token === null ? null : JSON.stringify(credential);
  if (token === null) sessionStorage.removeItem(key);
  else sessionStorage.setItem(key, next);
  try {
    await game.settings.set(MODULE_ID, "origins", origins);
  } catch (error) {
    if (previous === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, previous);
    throw error;
  }
  // Replacing a tab-only credential can leave the world setting identical, skipping its onChange.
  if (next && previous !== next && saved.some((item) => item.provider === provider && item.project === project))
    return clearWorldCache().catch(() => null);
  return 0;
}

/** Resolve the original URL again on the receiving GM, including for every continuation. */
function ownedSource(src) {
  if (!game.user?.isGM) throw new Error("GM only.");
  const source = matchOrigin(src);
  if (!source || source.owner !== game.user.id) throw new Error("Unknown source.");
  const key = tokenKey(source);
  const data = sessionStorage.getItem(key);
  if (!data) throw new Error("The GM must reconnect this source.");
  const verify = () => {
    const current = matchOrigin(src);
    if (
      !game.user?.isGM ||
      current?.owner !== game.user.id ||
      tokenKey(current) !== key ||
      sessionStorage.getItem(key) !== data
    )
      throw new Error("Source changed during download.");
  };
  const provider = getProvider(source.provider);
  return { source: provider.validate(source), provider, credential: JSON.parse(data), verify };
}

/**
 * The GM resolves the source for every request. Only validated grants or
 * bounded media chunks can cross the socket, including during fallback.
 */
export async function requestAsset({ src, relay = false, offset = 0, id }) {
  const { source, provider, credential, verify } = ownedSource(src);
  if (offset === 0 && (provider.delivery === "signed" || (provider.delivery === "temporary" && !relay))) {
    const grant = await provider.grant(source, credential);
    verify();
    if (grant) return grant;
  }
  const blob =
    offset === 0
      ? await cachedMedia("blob", src, () => provider.download(source, credential, true))
      : retainedBlob(src);
  const chunk = await mediaChunk(blob, { offset, id });
  verify();
  return chunk;
}

/** Request a new grant for each uncached download and retry failed temporary links once via the GM. */
async function downloadAsPlayer(src, source) {
  const provider = getProvider(source.provider);
  const media = provider.validate(source);
  const query = (params = {}) =>
    moduleSocket.executeAsUser("requestAsset", source.owner, { src, ...params }, { timeout: 60_000 });
  let reply = await query();
  if (reply?.kind !== "chunk") {
    try {
      return await provider.downloadGrant(media, reply);
    } catch (error) {
      if (provider.delivery !== "temporary" || reply?.kind !== "temporary") throw error;
      reply = await query({ relay: true });
    }
  }
  if (!responseType(reply?.type, media.mediaType, media.rawType)) throw new Error("Unsupported media response.");
  return receiveMedia(reply, query);
}

/**
 * Return a deferred download for an exact match, leaving all other URLs to Foundry.
 * @param {string} src
 * @returns {(() => Promise<Blob>) | null}
 */
export function assetDownload(src) {
  const source = matchOrigin(src);
  if (!source) return null;
  return async () => {
    const owner = game.users.get(source.owner);
    if (!owner?.active || !owner.isGM) throw new Error("The GM who configured the source must be online.");
    if (owner.id !== game.user.id) return downloadAsPlayer(src, source);
    const local = ownedSource(src);
    return local.provider.download(local.source, local.credential);
  };
}
