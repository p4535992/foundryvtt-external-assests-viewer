/**
 * Apply the current Foundry installation's media formats to every private source.
 * @module
 */

/** Read core's tables at load time, after Foundry has initialized CONST. */
function formats() {
  return [CONST.IMAGE_FILE_EXTENSIONS, CONST.VIDEO_FILE_EXTENSIONS, CONST.AUDIO_FILE_EXTENSIONS];
}

/** A null filename is an explicit request to validate an opaque identifier by response MIME alone. */
export function filenameType(filename, scope) {
  if (filename === null) return null;
  const extension = filename?.match(/^.+\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  if (extension) {
    for (const group of formats()) if (Object.hasOwn(group, extension)) return group[extension];
  }
  throw new Error("Unsupported " + scope + " media type.");
}

/** Common aliases for formats that Foundry names differently. */
const aliases = new Map([
  ["audio/x-wav", "audio/wav"],
  ["audio/wave", "audio/wav"],
  ["audio/x-flac", "audio/flac"],
  ["audio/mp3", "audio/mpeg"],
  ["image/jpg", "image/jpeg"],
  ["application/ogg", "audio/ogg"],
  ["application/mp4", "video/mp4"],
]);

/** Explicit MIME types must be recognized. Opaque bytes need an already validated filename. */
export function responseType(contentType, expected, rawType) {
  if (contentType != null && typeof contentType !== "string") return null;
  const type = contentType?.split(";")[0].trim().toLowerCase();
  if (!type || type === "application/octet-stream" || type === rawType) return expected;
  const normalized = aliases.get(type) ?? type;
  return formats().some((group) => Object.values(group).includes(normalized)) ? normalized : null;
}
