import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyBachsSignature } from "@/lib/bachs-signature.server";
import { applyPaymentEvent, canConfirmQuote, corridorsFor, orderInputSchema, quoteAmountSchema, type OrderSnapshot, type OrderStatus } from "@/lib/payments";

const secret = "whsec_test";
const body = '{"id":"evt_1","type":"collection.succeeded"}';
const sign = (t: number, b = body, s = secret) => createHmac("sha256", s).update(`${t}.${b}`).digest("hex");
const base = { rawBody: body, secret, signature: null, timestamp: null, signatureV2: null, nowSeconds: 1000 };

describe("Bachs webhook signature", () => {
  it("accepts a correctly signed delivery", () => {
    expect(verifyBachsSignature({ ...base, signatureV2: `t=1000,v1=${sign(1000)}` })).toBe(true);
    expect(verifyBachsSignature({ ...base, signature: sign(1000), timestamp: "1000" })).toBe(true);
  });
  it("accepts any valid signature during a secret rotation", () => {
    expect(verifyBachsSignature({ ...base, signatureV2: `t=1000,v1=${sign(1000, body, "old")},v1=${sign(1000)}` })).toBe(true);
  });
  it("rejects a changed body, a wrong secret, a stale timestamp and a missing signature", () => {
    expect(verifyBachsSignature({ ...base, rawBody: body + " ", signatureV2: `t=1000,v1=${sign(1000)}` })).toBe(false);
    expect(verifyBachsSignature({ ...base, signatureV2: `t=1000,v1=${sign(1000, body, "other")}` })).toBe(false);
    expect(verifyBachsSignature({ ...base, nowSeconds: 2000, signatureV2: `t=1000,v1=${sign(1000)}` })).toBe(false);
    expect(verifyBachsSignature(base)).toBe(false);
  });
});

describe("order payment status", () => {
  const order: OrderSnapshot = { status: "pending", currency: "NGN", amount: 75000, lastEventAt: null };
  const ev = { createdAt: "2026-12-12T10:00:00Z", currentCheckout: true };

  it("marks an order paid only on a success for the exact amount and currency", () => {
    expect(applyPaymentEvent(order, { ...ev, type: "collection.succeeded", amount: "75000.00", currency: "NGN" })?.status).toBe("paid");
    expect(applyPaymentEvent(order, { ...ev, type: "collection.succeeded", amount: "50000.00", currency: "NGN" })?.status).toBe("review");
    expect(applyPaymentEvent(order, { ...ev, type: "collection.succeeded", amount: "75000.00", currency: "USD" })?.status).toBe("review");
    expect(applyPaymentEvent(order, { ...ev, type: "checkout.completed" })).toBeNull();
  });
  it("never changes a paid order", () => {
    const paid: OrderSnapshot = { ...order, status: "paid" };
    for (const type of ["collection.failed", "checkout.expired", "collection.underpaid", "collection.succeeded"]) {
      expect(applyPaymentEvent(paid, { ...ev, type, amount: "1.00", currency: "NGN" })).toBeNull();
    }
  });
  it("records failed, underpaid and expired checkouts", () => {
    expect(applyPaymentEvent(order, { ...ev, type: "collection.failed", reason: "Declined" })).toEqual({ status: "failed", detail: "Declined" });
    expect(applyPaymentEvent(order, { ...ev, type: "collection.underpaid" })?.status).toBe("underpaid");
    expect(applyPaymentEvent(order, { ...ev, type: "checkout.expired" })?.status).toBe("expired");
  });
  it("ignores events that are older than the order's last one or from an earlier checkout", () => {
    expect(applyPaymentEvent({ ...order, lastEventAt: "2026-12-12T11:00:00Z" }, { ...ev, type: "checkout.expired" })).toBeNull();
    expect(applyPaymentEvent(order, { ...ev, type: "checkout.expired", currentCheckout: false })).toBeNull();
  });
  it("still accepts a late payment after a checkout expired", () => {
    expect(applyPaymentEvent({ ...order, status: "expired" }, { ...ev, type: "collection.succeeded", amount: "75000", currency: "NGN" })?.status).toBe("paid");
  });
});

describe("checkout input", () => {
  const valid = { mode: "custom", name: "Ada Obi", email: "ada@example.com", phone: "+234 801 234 5678", serviceSlug: "performance-marketing", currency: "USD", description: "Launch campaign for a new serum." };
  it("offers NGN card and bank transfer, and USD card", () => {
    expect(corridorsFor("NGN")).toEqual(["NGN_CARD", "NGN_BANK_TRANSFER"]);
    expect(corridorsFor("USD")).toEqual(["USD_CARD"]);
  });
  it("requires a package for fixed-price orders and accepts USD only", () => {
    expect(orderInputSchema.safeParse(valid).success).toBe(true);
    expect(orderInputSchema.safeParse({ ...valid, mode: "fixed" }).success).toBe(false);
    expect(orderInputSchema.safeParse({ ...valid, currency: "GHS" }).success).toBe(false);
    expect(orderInputSchema.safeParse({ ...valid, currency: "NGN" }).success).toBe(false);
  });
});

describe("custom project quotes", () => {
  it("lets the owner price a custom project only before the customer starts paying", () => {
    expect(canConfirmQuote({ kind: "custom", status: "quote_requested" })).toBe(true);
    expect(canConfirmQuote({ kind: "custom", status: "awaiting_payment" })).toBe(true);
    for (const status of ["pending", "paid", "failed", "expired", "underpaid", "review"] satisfies OrderStatus[]) {
      expect(canConfirmQuote({ kind: "custom", status })).toBe(false);
    }
    expect(canConfirmQuote({ kind: "fixed", status: "awaiting_payment" })).toBe(false);
  });
  it("accepts only a positive price with at most two decimals", () => {
    expect(quoteAmountSchema.safeParse("1500").success).toBe(true);
    expect(quoteAmountSchema.safeParse("1500.50").success).toBe(true);
    for (const bad of ["0", "0.00", "-5", "12.345", "abc", "", "$100"]) expect(quoteAmountSchema.safeParse(bad).success).toBe(false);
  });
});
