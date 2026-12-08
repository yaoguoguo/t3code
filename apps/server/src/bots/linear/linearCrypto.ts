// @effect-diagnostics-next-line nodeBuiltinImport:off -- Linear signs the raw bytes with HMAC-SHA256.
import * as NodeCrypto from "node:crypto";

export const hashToken = (token: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(token).digest("hex");

function matchesDigest(actual: Buffer, expected: string | undefined) {
  return (
    expected !== undefined &&
    /^[0-9a-f]{64}$/i.test(expected) &&
    NodeCrypto.timingSafeEqual(actual, Buffer.from(expected, "hex"))
  );
}

export function matchesToken(token: string, expectedHash: string) {
  return matchesDigest(NodeCrypto.createHash("sha256").update(token).digest(), expectedHash);
}

export function verifyLinearSignature(
  headers: Readonly<Record<string, string>>,
  signingSecret: string,
  rawBody: Uint8Array,
) {
  return matchesDigest(
    NodeCrypto.createHmac("sha256", signingSecret).update(rawBody).digest(),
    headers["linear-signature"],
  );
}

export function isFreshWebhookTimestamp(timestamp: number | undefined, nowMs: number) {
  return (
    timestamp !== undefined &&
    Number.isSafeInteger(timestamp) &&
    Math.abs(nowMs - timestamp) <= 5 * 60_000
  );
}
