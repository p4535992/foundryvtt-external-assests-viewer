/**
 * MinIO object storage.
 * @module
 */

import { S3CompatibleProvider } from "./s3.js";

/** The operator can override the default region for this MinIO deployment. */
export class MinIOProvider extends S3CompatibleProvider {
  constructor() {
    super("minio", "MinIO", "us-east-1");
  }
}
