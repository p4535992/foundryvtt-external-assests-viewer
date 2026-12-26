/**
 * GitLab repository files.
 * @module
 */

import { AssetProvider } from "./asset-provider.js";
import { repositoryFile, repositoryName } from "./repository.js";

/** A project on gitlab.com including projects nested in subgroups. */
export class GitLabProvider extends AssetProvider {
  constructor() {
    super("gitlab", "GitLab", "repository");
  }

  /** Preserve GitLab project path casing and subgroup names. */
  normalize(input) {
    return repositoryName(input, "https://gitlab.com");
  }

  /** Resolve a web or raw URL without forwarding arbitrary query parameters. */
  resolve(url) {
    if (url.origin !== "https://gitlab.com") return null;
    const file = repositoryFile(url.pathname.match(/^\/(.+?)\/-\/(?:blob|raw)\/([^/]+)\/(.+)$/));
    if (!file || this.normalize(file.project) !== file.project) return null;
    return {
      provider: this.id,
      project: file.project,
      filename: file.filename,
      endpoint:
        "https://gitlab.com/api/v4/projects/" +
        encodeURIComponent(file.project) +
        "/repository/files/" +
        encodeURIComponent(file.parts.join("/")) +
        "/raw" +
        file.query,
    };
  }
}
