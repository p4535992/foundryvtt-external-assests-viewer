/**
 * Shared Signature Version 4 implementation for S3-compatible services.
 * @module
 */

import { downloadFile } from "../provider-requests.js";
import { decodeSegment } from "./asset-provider.js";
import { HostProvider } from "./https.js";

const signedHeaders = ["authorization", "x-amz-date", "x-amz-content-sha256"];

/** Sign one object GET without exposing a secret key or an optional session credential. */
export class S3CompatibleProvider extends HostProvider {
  constructor(id, name, defaultRegion = "", fixedRegion = false) {
    super(id, name, "signed");
    this.defaultRegion = defaultRegion;
    this.fixedRegion = fixedRegion;
  }

  /** S3 signs the exact object path. Escape each segment once and preserve repeated slashes. */
  resolve(url) {
    const endpoint = new URL(url.href);
    const parts = endpoint.pathname.split("/").map((part) => (part ? decodeSegment(part) : ""));
    if (parts.includes(null)) return null;
    endpoint.pathname = parts
      .map((part) =>
        encodeURIComponent(part).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()),
      )
      .join("/");
    return super.resolve(endpoint);
  }

  /** Use the provider's signing region and validate all local credentials. */
  credential(token, options = {}) {
    super.credential(token);
    const { accessKeyId, sessionToken } = options;
    const region = this.fixedRegion ? this.defaultRegion : options.region || this.defaultRegion;
    if (
      !/^[\w-]+$/.test(accessKeyId ?? "") ||
      !/^[a-z0-9-]+$/.test(region) ||
      (sessionToken && !/^[!-~]+$/.test(sessionToken))
    )
      throw new Error("Invalid S3 credentials.");
    return { accessKeyId, secretAccessKey: token, region, sessionToken: sessionToken || undefined };
  }

  /** Only the GM signs a read for the resolved endpoint. */
  async headers(source, credential) {
    const { signObjectRead } = await import("./s3-signing.js");
    const request = await signObjectRead(source.endpoint, credential);
    // The browser sets Host from the URL. Only forward the headers needed for this GET.
    const names = credential.sessionToken ? [...signedHeaders, "x-amz-security-token"] : signedHeaders;
    const headers = {};
    for (const name of names) {
      const value = request.headers.get(name);
      if (!value) throw new Error("Incomplete S3 signature.");
      headers[name] = value;
    }
    return headers;
  }

  /**
   * A session token would be part of the signed headers, so transfer those files via the GM.
   * @returns {Promise<import("./asset-provider.js").AssetGrant | null>}
   */
  async grant(source, credential) {
    if (credential.sessionToken) return null;
    return { kind: "signed", headers: await this.headers(source, credential) };
  }

  /** Consume only the scoped headers at the locally matched host. */
  async downloadGrant(source, grant) {
    if (
      grant.kind !== "signed" ||
      !grant.headers?.authorization?.startsWith("AWS4-HMAC-SHA256 ") ||
      Object.keys(grant.headers).some((key) => !signedHeaders.includes(key))
    )
      throw new Error("Invalid signed request.");
    return downloadFile(source, { headers: grant.headers });
  }
}

/** Amazon S3 and legacy S3 configurations retain their original settings ID. */
export class AmazonS3Provider extends S3CompatibleProvider {
  constructor() {
    super("s3", "Amazon S3");
  }
}
