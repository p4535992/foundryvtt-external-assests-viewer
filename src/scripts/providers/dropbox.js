/**
 * Shared Dropbox files and optional temporary links.
 * @module
 */

import { request } from "../provider-requests.js";
import { decodeSegment, TemporaryLinkProvider } from "./asset-provider.js";

/** Resolve a single Dropbox file link without accepting shared folders. */
function sharedFile(url) {
  if (!["https://www.dropbox.com", "https://dropbox.com"].includes(url.origin)) return null;
  return url.pathname.match(/^\/(?:scl\/fi|s)\/([\w-]+)\/([^/]+)$/);
}

/** One shared file, with authenticated GM transfer for incompatible temporary links. */
export class DropboxProvider extends TemporaryLinkProvider {
  constructor() {
    super("dropbox", "Dropbox", "file", "temporary");
  }

  /** Scope the source to the shared file ID. */
  normalize(input) {
    const url = URL.parse(input);
    const id = url ? sharedFile(url)?.[1] : input;
    return id && /^[\w-]+$/.test(id) ? id : null;
  }

  /** Keep only the file link and the Dropbox sharing parameter. */
  resolve(url) {
    const match = sharedFile(url);
    if (!match) return null;
    const filename = decodeSegment(match[2]);
    if (!filename) return null;
    const link = new URL(url.pathname, "https://www.dropbox.com");
    if (url.searchParams.has("rlkey")) link.searchParams.set("rlkey", url.searchParams.get("rlkey"));
    return {
      provider: this.id,
      project: match[1],
      filename,
      endpoint: "https://content.dropboxapi.com/2/sharing/get_shared_link_file",
      method: "POST",
      headers: { "Dropbox-API-Arg": JSON.stringify({ url: link.href }) },
    };
  }

  /** Resolve a shared link to the same account file before requesting its temporary URL. */
  async temporaryLink(source, token) {
    const call = async (action, payload) => {
      const response = await request(
        "https://api.dropboxapi.com/2/" + action,
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        5000,
      );
      return response.json();
    };
    const file = await call("sharing/get_shared_link_metadata", JSON.parse(source.headers["Dropbox-API-Arg"]));
    if (file[".tag"] !== "file" || !(file.id || file.path_lower)) return null;
    if (file.name && file.name !== source.filename) return null;
    const result = await call("files/get_temporary_link", { path: file.id || file.path_lower });
    if (file.id && result.metadata?.id !== file.id) return null;
    if (result.metadata?.name && result.metadata.name !== source.filename) return null;
    return result.link;
  }

  /** Allow only the Dropbox download origin. */
  acceptsLink(_source, url) {
    return url.hostname === "dl.dropboxusercontent.com" && url.pathname.length > 1;
  }
}
