import { describe, expect, it } from "vite-plus/test";
import { decrypt, hashToken, verifySignature } from "./feishuCrypto.ts";

describe("Feishu webhook crypto", () => {
  it("decrypts the Feishu AES-CBC reference vector", () => {
    expect(decrypt("P37w+VZImNgPEO1RBhJ6RtKl7n6zymIbEG1pReEzghk=", "test key")).toBe("hello world");
  });

  it("authenticates the exact bytes and rejects missing signature headers", () => {
    const body = new TextEncoder().encode('{"encrypt": "body"}');
    const headers = {
      "x-lark-request-timestamp": "123",
      "x-lark-request-nonce": "nonce",
      "x-lark-signature": hashToken('123noncekey{"encrypt": "body"}'),
    };
    expect(verifySignature(headers, "key", body)).toBe(true);
    expect(verifySignature(headers, "key", body.slice(0, -1))).toBe(false);
    expect(verifySignature({}, "key", body)).toBe(false);
  });
});
