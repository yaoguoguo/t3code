// @effect-diagnostics nodeBuiltinImport:off - Feishu prescribes AES-CBC and constant-time comparison of raw digests.
import * as NodeCrypto from "node:crypto";

export const hashToken = (value: string) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex");

export function constantTimeEqual(left: string, right: string): boolean {
  const digest = (value: string) => NodeCrypto.createHash("sha256").update(value).digest();
  return NodeCrypto.timingSafeEqual(digest(left), digest(right));
}

export function decrypt(encrypted: string, key: string): string {
  const raw = Buffer.from(encrypted, "base64");
  const decipher = NodeCrypto.createDecipheriv(
    "aes-256-cbc",
    NodeCrypto.createHash("sha256").update(key).digest(),
    raw.subarray(0, 16),
  );
  return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString("utf8");
}

export function verifySignature(
  headers: Readonly<Record<string, string>>,
  key: string,
  body: Uint8Array,
): boolean {
  const timestamp = headers["x-lark-request-timestamp"];
  const nonce = headers["x-lark-request-nonce"];
  const signature = headers["x-lark-signature"];
  if (!timestamp || !nonce || !signature) return false;
  const expected = NodeCrypto.createHash("sha256")
    .update(timestamp + nonce + key)
    .update(body);
  return constantTimeEqual(signature, expected.digest("hex"));
}
