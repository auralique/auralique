import { createHmac, timingSafeEqual } from "node:crypto";

// Bachs signs "{timestamp}.{raw_body}" with HMAC-SHA256 (hex). X-Bachs-Signature-V2 carries
// "t=...,v1=..." and may repeat v1 once per valid secret during a rotation; the legacy pair
// X-Bachs-Signature + X-Bachs-Timestamp carries the same digest.
export function verifyBachsSignature(input: {
  rawBody: string;
  secret: string;
  signatureV2: string | null;
  signature: string | null;
  timestamp: string | null;
  nowSeconds: number;
  toleranceSeconds?: number;
}): boolean {
  let timestamp: string | undefined;
  let candidates: string[] = [];
  if (input.signatureV2) {
    for (const part of input.signatureV2.split(",")) {
      const at = part.indexOf("=");
      if (at < 0) continue;
      const key = part.slice(0, at).trim();
      const value = part.slice(at + 1).trim();
      if (key === "t") timestamp = value;
      if (key === "v1") candidates.push(value);
    }
  } else if (input.signature && input.timestamp) {
    timestamp = input.timestamp;
    candidates = [input.signature];
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || candidates.length === 0 || !input.secret) return false;
  if (Math.abs(input.nowSeconds - Number(timestamp)) > (input.toleranceSeconds ?? 300)) return false;
  const expected = Buffer.from(createHmac("sha256", input.secret).update(`${timestamp}.${input.rawBody}`, "utf8").digest("hex"));
  return candidates.some((c) => {
    const given = Buffer.from(c);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
