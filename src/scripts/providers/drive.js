/**
 * Google Drive file downloads.
 * @module
 */

import { AssetProvider } from "./asset-provider.js";

/** Get the ID of an individual file without treating its viewer path as a filename. */
function driveId(url) {
  if (url.origin === "https://drive.google.com") {
    if (["/open", "/uc"].includes(url.pathname)) return url.searchParams.get("id");
    return url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1];
  }
  if (url.origin === "https://www.googleapis.com") return url.pathname.match(/^\/drive\/v3\/files\/([\w-]+)$/)?.[1];
}

/** One file scoped to a Google Drive ID. */
export class GoogleDriveProvider extends AssetProvider {
  constructor() {
    super("drive", "Google Drive", "file");
  }

  /** Accept a Drive link or bare file ID. */
  normalize(input) {
    const url = URL.parse(input);
    const id = url ? driveId(url) : input;
    return id && /^[\w-]+$/.test(id) ? id : null;
  }

  /** Require a supported MIME type when the GM receives the bytes for this ID. */
  resolve(url) {
    const project = driveId(url);
    if (!project || !/^[\w-]+$/.test(project)) return null;
    return {
      provider: this.id,
      project,
      filename: null,
      endpoint: "https://www.googleapis.com/drive/v3/files/" + project + "?alt=media",
    };
  }
}
