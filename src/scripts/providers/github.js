/**
 * GitHub repository contents and temporary raw download URLs.
 * @module
 */

import { request } from "../provider-requests.js";
import { TemporaryLinkProvider } from "./asset-provider.js";
import { repositoryFile, repositoryName } from "./repository.js";

/** A private repository on github.com. */
export class GitHubProvider extends TemporaryLinkProvider {
  constructor() {
    super("github", "GitHub", "repository", "temporary");
  }

  /** Match one account and one repository, case-insensitively. */
  normalize(input) {
    const name = repositoryName(input, "https://github.com");
    return name?.split("/").length === 2 ? name.toLowerCase() : null;
  }

  /** Translate GitHub web, raw and Contents URLs to one Contents API request. */
  resolve(url) {
    const path = url.pathname;
    let match;
    if (url.origin === "https://github.com")
      match = path.match(/^\/([^/]+\/[^/]+)\/(?:blob|raw)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/);
    if (url.origin === "https://raw.githubusercontent.com")
      match = path.match(/^\/([^/]+\/[^/]+)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/);
    if (url.origin === "https://api.github.com") {
      const contents = path.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
      if (contents) match = [path, contents[1], encodeURIComponent(url.searchParams.get("ref") ?? ""), contents[2]];
    }
    const file = repositoryFile(match);
    if (!file) return null;
    const project = file.project.toLowerCase();
    if (this.normalize(project) !== project) return null;
    const rawType = "application/vnd.github.raw+json";
    return {
      provider: this.id,
      project,
      filename: file.filename,
      rawType,
      path: file.parts.join("/"),
      ref: file.ref,
      endpoint:
        "https://api.github.com/repos/" +
        project +
        "/contents/" +
        file.parts.map(encodeURIComponent).join("/") +
        file.query,
      headers: { Accept: rawType },
    };
  }

  /** Obtain a fresh raw link for a single file. */
  async temporaryLink(source, token) {
    const response = await request(
      source.endpoint,
      {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github.object+json" },
      },
      5000,
    );
    const file = await response.json();
    return file.type === "file" ? file.download_url : null;
  }

  /** The returned raw URL must match this repository, reference and file. */
  acceptsLink(source, url) {
    const prefix = "/" + source.project + "/";
    if (url.hostname !== "raw.githubusercontent.com" || !url.pathname.toLowerCase().startsWith(prefix)) return false;
    const file = decodeURIComponent(url.pathname.slice(prefix.length));
    const { path, ref } = source;
    if (!ref) return file.endsWith("/" + path);
    return file === ref + "/" + path || file === "refs/heads/" + ref + "/" + path;
  }
}
