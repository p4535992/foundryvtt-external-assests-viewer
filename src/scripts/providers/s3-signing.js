/**
 * Load the AWS signer only in the GM tab and only for S3-compatible reads.
 * @module
 */

import { clearCredentialCache } from "@smithy/signature-v4";
import { signRequest } from "aws-sigv4-sign";

/** Sign one GET with explicit credentials and discard the SDK's derived keys after use. */
export async function signObjectRead(endpoint, { region, ...credentials }) {
  try {
    return await signRequest(endpoint, { method: "GET" }, { service: "s3", region, credentials });
  } finally {
    clearCredentialCache();
  }
}
