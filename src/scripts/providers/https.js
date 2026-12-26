/**
 * Exact HTTPS host matching and the two generic HTTP authentication schemes.
 * @module
 */

import { AssetProvider, decodeSegment } from "./asset-provider.js";

/** Only hosts explicitly configured by the GM may receive a credential. */
export class HostProvider extends AssetProvider {
  constructor(id, name, delivery = "relay") {
    super(id, name, "host", delivery);
  }

  /** Accept a single HTTPS host with optional port and no path or wildcard. */
  normalize(input) {
    const url = URL.parse(input.includes("://") ? input : "https://" + input);
    if (
      !url ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      !/^[a-z0-9.-]+$/.test(url.hostname)
    )
      return null;
    return url.host;
  }

  /** Extensionless API paths are valid only when the GM can check the response before sharing. */
  resolve(url) {
    const endpoint = new URL(url.href);
    endpoint.hash = "";
    if (this.delivery === "signed") endpoint.search = "";
    const name = decodeSegment(endpoint.pathname.split("/").at(-1));
    if (!name) return null;
    const filename = this.delivery === "relay" && !name.includes(".") ? null : name;
    return { provider: this.id, project: endpoint.host, endpoint: endpoint.href, filename };
  }
}

/** Generic HTTPS GET with a Bearer token kept in the GM tab. */
export class BearerProvider extends HostProvider {
  constructor() {
    super("bearer", "HTTPS · Bearer");
  }
}

/** Generic HTTPS GET with a dedicated API key header. */
export class ApiKeyProvider extends HostProvider {
  constructor() {
    super("apiKey", "HTTPS · X-API-Key");
  }

  /** Send this API key only to the configured endpoint. */
  async headers(_source, credential) {
    return { "X-API-Key": credential.token };
  }
}
