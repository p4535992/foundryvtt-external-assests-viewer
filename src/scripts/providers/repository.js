/**
 * Shared parsing for repository settings and file paths.
 * @module
 */

import { decodeSegment } from "./asset-provider.js";

/** Accept only canonical project paths or web URLs at the expected host. */
export function repositoryName(input, origin) {
  const url = URL.parse(input);
  if (url && (url.origin !== origin || url.username || url.password || url.search || url.hash)) return null;
  const project = (url ? url.pathname.slice(1) : input).replace(/\/$/, "").replace(/\.git$/i, "");
  const parts = project.split("/");
  if (parts.length < 2 || parts.some((part) => !/^[\w.-]+$/.test(part) || [".", "..", "-"].includes(part))) return null;
  return project;
}

/** Decode paths once and keep the original filename independent of API path suffixes. */
export function repositoryFile(match) {
  if (!match) return null;
  const [, project, encodedRef, file] = match;
  const parts = file.split("/").map(decodeSegment);
  if (parts.some((part) => !part)) return null;
  try {
    const ref = decodeURIComponent(encodedRef);
    const query = ref ? "?ref=" + encodeURIComponent(ref) : "";
    return { project, ref, parts, query, filename: parts.at(-1) };
  } catch {
    return null;
  }
}
