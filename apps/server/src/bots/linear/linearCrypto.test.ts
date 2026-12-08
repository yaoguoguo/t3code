import { describe, expect, it } from "vite-plus/test";
import {
  hashToken,
  isFreshWebhookTimestamp,
  matchesToken,
  verifyLinearSignature,
} from "./linearCrypto.ts";

describe("Linear webhook crypto", () => {
  it("verifies the exact bytes with a hexadecimal HMAC-SHA256 signature", () => {
    const bytes = new TextEncoder().encode("The quick brown fox jumps over the lazy dog");
    const signature = "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8";
    expect(verifyLinearSignature({ "linear-signature": signature }, "key", bytes)).toBe(true);
    expect(verifyLinearSignature({ "linear-signature": signature }, "key", bytes.slice(1))).toBe(
      false,
    );
    expect(verifyLinearSignature({ "linear-signature": "zz".repeat(32) }, "key", bytes)).toBe(
      false,
    );
  });

  it("bounds signed timestamps in both directions and rejects an absent timestamp", () => {
    expect(isFreshWebhookTimestamp(600_000, 900_000)).toBe(true);
    expect(isFreshWebhookTimestamp(599_999, 900_000)).toBe(false);
    expect(isFreshWebhookTimestamp(1_200_001, 900_000)).toBe(false);
    expect(isFreshWebhookTimestamp(undefined, 900_000)).toBe(false);
  });

  it("matches only the current bearer token", () => {
    expect(matchesToken("current", hashToken("current"))).toBe(true);
    expect(matchesToken("old", hashToken("current"))).toBe(false);
    expect(matchesToken("current", "malformed")).toBe(false);
  });
});
