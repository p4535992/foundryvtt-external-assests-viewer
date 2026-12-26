/**
 * Contract for stateless private asset providers. Instances never hold a GM credential.
 * @module
 */

import { downloadFile } from "../provider-requests.js";
import { filenameType } from "./media-formats.js";

/**
 * Resolved request without credentials. A null filename requires an explicit media MIME type.
 * @typedef {{provider: string, project: string, endpoint: string, filename: string | null, method?: string, headers?: Record<string, string>, rawType?: string}} AssetSource
 */

/**
 * Provider secrets are kept in the configuring GM's tab.
 * @typedef {{token: string} | {accessKeyId: string, secretAccessKey: string, region: string, sessionToken?: string}} LocalCredential
 */

/**
 * A direct player grant is always limited to a single file.
 * @typedef {{kind: "temporary", url: string} | {kind: "signed", headers: Record<string, string>}} AssetGrant
 */

/** A provider maps direct URLs to safe requests and optionally issues file-specific grants. */
export class AssetProvider {
  /**
   * Identify a provider in world settings and describe its editor and delivery method.
   * @param {string} id
   * @param {string} name
   * @param {"host"|"repository"|"file"} scope
   * @param {"relay"|"temporary"|"signed"} [delivery]
   */
  constructor(id, name, scope, delivery = "relay") {
    this.id = id;
    this.name = name;
    this.scope = scope;
    this.delivery = delivery;
  }

  /**
   * Convert a settings field into the canonical project, file ID or host.
   * @param {string} _input
   * @returns {string | null}
   */
  normalize(_input) {
    throw new Error("Missing source normalizer.");
  }

  /**
   * Resolve a parsed HTTPS link into a credential-free request, or return null.
   * @param {URL} _url
   * @returns {AssetSource | null}
   */
  resolve(_url) {
    throw new Error("Missing source resolver.");
  }

  /**
   * Build a local credential only after validating the settings fields.
   * @param {string} token
   * @param {{accessKeyId?:string, region?:string, sessionToken?:string}} [_options]
   * @returns {LocalCredential}
   */
  credential(token, _options) {
    if (typeof token !== "string" || !/^[!-~]+$/.test(token)) throw new Error("Invalid token.");
    return { token };
  }

  /**
   * Apply the same format check before any authenticated operation, including grants.
   * @param {AssetSource} source
   */
  validate(source) {
    const mediaType = filenameType(source.filename, this.scope);
    if (!mediaType && this.delivery !== "relay") throw new Error("Unsupported media type for direct access.");
    return { ...source, mediaType };
  }

  /**
   * Produce headers for a GM-local request.
   * @returns {Promise<Record<string, string>>}
   */
  async headers(_source, credential) {
    return { Authorization: "Bearer " + credential.token };
  }

  /** Download in the GM tab without sharing any authentication headers. */
  async download(source, credential, relay = false) {
    const headers = await this.headers(source, credential);
    return downloadFile(source, { method: source.method, headers: { ...source.headers, ...headers }, relay });
  }

  /**
   * Default to GM transfer. A direct provider may return a scoped grant instead.
   * @param {AssetSource} _source
   * @param {LocalCredential} _credential
   * @returns {Promise<AssetGrant | null>}
   */
  async grant(_source, _credential) {
    return null;
  }

  /**
   * Only providers offering direct downloads can consume a grant on the player.
   * @param {AssetSource} _source
   * @param {AssetGrant} _grant
   * @returns {Promise<Blob>}
   */
  async downloadGrant(_source, _grant) {
    throw new Error("Unexpected provider grant.");
  }
}

/** Common validation and failure handling for expiring provider-issued links. */
export class TemporaryLinkProvider extends AssetProvider {
  /**
   * Request a fresh link from the provider's metadata API.
   * @returns {Promise<string | null>}
   */
  async temporaryLink(_source, _token) {
    throw new Error("Missing temporary link implementation.");
  }

  /** Check the provider-specific origin and path before using a download link. */
  acceptsLink(_source, _url) {
    return false;
  }

  /** Reject malformed links, credentials, fragments and non-standard HTTPS ports on both clients. */
  isDownloadLink(source, link) {
    if (typeof link !== "string") return false;
    const url = URL.parse(link);
    if (!url || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return false;
    return this.acceptsLink(source, url);
  }

  /**
   * Suppress provider errors and fall back to GM transfer when a link is unavailable.
   * @returns {Promise<AssetGrant | null>}
   */
  async grant(source, { token }) {
    try {
      const url = await this.temporaryLink(source, token);
      if (this.isDownloadLink(source, url) && !decodeURIComponent(url).includes(token))
        return { kind: "temporary", url };
    } catch {
      // Never send provider errors or raw metadata through the socket.
    }
    return null;
  }

  /** Fetch the temporary URL without provider credentials. */
  async downloadGrant(source, grant) {
    if (grant.kind !== "temporary" || !this.isDownloadLink(source, grant.url))
      throw new Error("Invalid temporary grant.");
    return downloadFile(source, { endpoint: grant.url, headers: {} });
  }
}

/** Decode one path segment, rejecting separators and malformed escapes. */
export function decodeSegment(segment) {
  try {
    const name = decodeURIComponent(segment);
    return name &&
      name !== "." &&
      name !== ".." &&
      !/[\\/]/.test(name) &&
      !Array.from(name).some((char) => char.charCodeAt(0) < 32)
      ? name
      : null;
  } catch {
    return null;
  }
}
