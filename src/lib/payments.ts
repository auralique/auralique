import { z } from "zod";
import { services } from "./content";
import { serviceSlugs } from "./content-urls";

// Client-safe payment rules shared by the checkout form, server functions and webhook.
export const currencies = ["NGN", "USD"] as const;
export type Currency = (typeof currencies)[number];
// Currencies customers can choose at checkout. The wider list above stays for formatting.
export const offeredCurrencies = ["USD"] as const satisfies readonly Currency[];

// Everything that can be ordered: the website's services plus checkout-only ones.
export const checkoutServices: { slug: string; title: string }[] = [
  ...services.map((s, i) => ({ slug: serviceSlugs[i] ?? "", title: s.title })),
  { slug: "consultation-audit", title: "Consultation / Audit of Existing Account" },
];

export type OrderStatus =
  | "quote_requested" | "awaiting_payment" | "pending" | "paid"
  | "failed" | "underpaid" | "expired" | "review";

// Bachs payment-method corridors per currency (docs: Supported payment methods).
// Listing them only narrows: Bachs never offers one the account is not enabled for.
export const corridorsFor = (currency: Currency): string[] =>
  currency === "NGN" ? ["NGN_CARD", "NGN_BANK_TRANSFER"] : ["USD_CARD"];

export const paymentMethodsLabel = (currency: Currency) =>
  currency === "NGN" ? "Card or bank transfer" : "Card";

const symbols: Record<Currency, string> = { NGN: "₦", USD: "$" };
export function formatMoney(amount: number | string, currency: Currency): string {
  const [whole = "0", cents = "00"] = Number(amount).toFixed(2).split(".");
  return `${symbols[currency]}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}`;
}

export const orderInputSchema = z
  .object({
    mode: z.enum(["fixed", "custom"]),
    name: z.string().trim().min(2, "Please enter your full name").max(100),
    email: z.string().trim().email("Please enter a valid email address").max(255),
    phone: z.string().trim().regex(/^\+?[0-9][0-9 ()-]{6,19}$/, "Please enter a valid phone number, with country code"),
    serviceSlug: z.string().min(1, "Please select a service").max(100),
    packageId: z.string().uuid().optional(),
    currency: z.enum(offeredCurrencies),
    description: z.string().trim().max(2000, "Please keep this under 2,000 characters"),
    requestedAmount: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount such as 1500 or 1500.00").optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === "fixed" && !v.packageId) ctx.addIssue({ code: "custom", path: ["packageId"], message: "Please select a package" });
    if (v.mode === "custom" && v.description.length < 10) ctx.addIssue({ code: "custom", path: ["description"], message: "Tell us a little about your project" });
    if (v.requestedAmount !== undefined && Number(v.requestedAmount) <= 0) ctx.addIssue({ code: "custom", path: ["requestedAmount"], message: "Enter an amount above zero" });
  });
export type OrderInput = z.infer<typeof orderInputSchema>;

export type OrderView = {
  reference: string;
  kind: "fixed" | "custom";
  serviceTitle: string;
  packageName: string | null;
  currency: Currency;
  amount: number | null;
  requestedAmount: number | null;
  status: OrderStatus;
  statusDetail: string | null;
  paidAt: string | null;
};

// Custom projects: the owner confirms the price before the customer can pay. The price can be
// set or corrected only until a payment page has been opened for the order.
export const quotableStatuses: OrderStatus[] = ["quote_requested", "awaiting_payment"];
export const canConfirmQuote = (o: { kind: string; status: OrderStatus }) => o.kind === "custom" && quotableStatuses.includes(o.status);
export const quoteAmountSchema = z.string().trim()
  .regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter a price such as 1500 or 1500.00")
  .refine((v) => Number(v) > 0, "Enter a price above zero");

export type QuoteRequestView = {
  id: string;
  reference: string;
  token: string;
  createdAt: string;
  name: string;
  email: string;
  phone: string;
  serviceTitle: string;
  description: string;
  currency: Currency;
  requestedAmount: number | null;
  amount: number | null;
  status: OrderStatus;
};

export const payableStatuses: OrderStatus[] = ["awaiting_payment", "pending", "failed", "expired"];

export type PaymentEvent = {
  type: string;
  createdAt: string;
  amount?: string | undefined;
  currency?: string | undefined;
  reason?: string | null | undefined;
  // True when the event belongs to the order's most recent checkout session.
  currentCheckout: boolean;
};
export type OrderSnapshot = { status: OrderStatus; currency: string; amount: number | null; lastEventAt: string | null };
export type StatusChange = { status: OrderStatus; detail: string | null };

// Decides what a verified Bachs event does to an order. Returns null for "no change".
// Only collection.succeeded with the exact order amount and currency marks an order paid,
// and a paid order never changes again.
export function applyPaymentEvent(order: OrderSnapshot, event: PaymentEvent): StatusChange | null {
  if (order.status === "paid") return null;
  if (event.type === "collection.succeeded") {
    const matches = order.amount !== null && event.amount !== undefined && event.currency === order.currency
      && Number(event.amount).toFixed(2) === Number(order.amount).toFixed(2);
    return matches
      ? { status: "paid", detail: null }
      : { status: "review", detail: `Received ${event.amount ?? "?"} ${event.currency ?? "?"}, which differs from the order amount.` };
  }
  if (order.status === "review" || !event.currentCheckout) return null;
  if (order.lastEventAt && Date.parse(event.createdAt) < Date.parse(order.lastEventAt)) return null;
  if (event.type === "collection.failed") return { status: "failed", detail: event.reason ?? null };
  if (event.type === "collection.underpaid") return { status: "underpaid", detail: event.reason ?? null };
  if (event.type === "checkout.expired") return { status: "expired", detail: null };
  return null;
}
