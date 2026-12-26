/**
 * Cloudflare R2 object storage.
 * @module
 */

import { S3CompatibleProvider } from "./s3.js";

/** R2 always uses auto as the SigV4 signing region. */
export class CloudflareR2Provider extends S3CompatibleProvider {
  constructor() {
    super("r2", "Cloudflare R2", "auto", true);
  }
}
