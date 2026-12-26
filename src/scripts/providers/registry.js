/**
 * Single registry for source matching, the GM editor and download strategies.
 * @module
 */

import { MODULE_ID } from "../constants.js";
import { GitHubProvider } from "./github.js";
import { GitLabProvider } from "./gitlab.js";
import { GoogleDriveProvider } from "./drive.js";
import { DropboxProvider } from "./dropbox.js";
import { AmazonS3Provider } from "./s3.js";
import { MinIOProvider } from "./minio.js";
import { CloudflareR2Provider } from "./r2.js";
import { BearerProvider, ApiKeyProvider } from "./https.js";

const providers = [
  new GitHubProvider(),
  new GitLabProvider(),
  new GoogleDriveProvider(),
  new DropboxProvider(),
  new AmazonS3Provider(),
  new MinIOProvider(),
  new CloudflareR2Provider(),
  new BearerProvider(),
  new ApiKeyProvider(),
].map((provider) => Object.freeze(provider));
const byId = new Map(providers.map((provider) => [provider.id, provider]));
const specific = providers.filter((provider) => provider.scope !== "host");

/** The settings form uses the same IDs and labels as the router. */
export const PROVIDERS = Object.freeze(Object.fromEntries(providers.map((provider) => [provider.id, provider.name])));

/** Look up a provider without treating an unknown key as a generic host. */
export function getProvider(id) {
  return byId.get(id);
}

/** Normalize a GM setting using the selected provider. */
export function normalizeProject(id, input) {
  if (typeof input !== "string") return null;
  const value = input.trim();
  const url = URL.parse(value);
  if (url && (url.username || url.password)) return null;
  return getProvider(id)?.normalize(value) ?? null;
}

/** Never forward credentials to a URL containing user information or a non-HTTPS host. */
function parseLink(src) {
  if (typeof src !== "string" || !/^https:\/\//i.test(src)) return null;
  const url = URL.parse(src);
  if (!url || url.username || url.password || url.pathname === "/" || url.searchParams.has("X-Amz-Signature"))
    return null;
  return url;
}

/** Resolve supported project and file URLs without loading credentials or settings. */
export function resolveSource(src) {
  const url = parseLink(src);
  return url ? resolveFile(url) : null;
}

/** Check the specialized resolvers before consulting an exact host mapping. */
function resolveFile(url) {
  for (const provider of specific) {
    const source = provider.resolve(url);
    if (source) return source;
  }
  return null;
}

/** Match a project or file first, then an explicitly registered HTTPS host. */
export function matchOrigin(src) {
  const url = parseLink(src);
  if (!url) return null;
  const origins = game.settings.get(MODULE_ID, "origins");
  if (!origins.length) return null;
  const file = resolveFile(url);
  const match = file && origins.find((item) => item.provider === file.provider && item.project === file.project);
  if (match) return { ...file, owner: match.owner };
  const host = origins.find((item) => getProvider(item.provider)?.scope === "host" && item.project === url.host);
  if (!host) return null;
  const source = getProvider(host.provider).resolve(url);
  return source ? { ...source, owner: host.owner } : null;
}
