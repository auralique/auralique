import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Tables } from "@/integrations/supabase/types";
import { siteOrigin } from "@/lib/site-origin";
import { checkoutServices, corridorsFor, payableStatuses, quotableStatuses, type Currency, type OrderInput, type OrderStatus, type OrderView, type QuoteRequestView } from "./payments";

export type OrderRow = Tables<"orders">;
type Failure = { error: string };

const notConfigured = "Online payment isn't switched on yet. Your order is saved — we'll email you a payment link shortly.";

// The key prefix picks the environment (docs: sandbox-api for sk_sandbox_, api for sk_live_).
// Live keys stay refused until BACHS_ALLOW_LIVE is set, after sandbox testing passes.
function bachsConfig(): { baseUrl: string; key: string } | Failure {
  const key = process.env["BACHS_API_KEY"] ?? process.env["BACH_API_KEY"];
  if (!key) return { error: notConfigured };
  if (key.startsWith("sk_sandbox_")) return { baseUrl: "https://sandbox-api.bachs.io", key };
  if (key.startsWith("sk_live_") && process.env["BACHS_ALLOW_LIVE"] === "true") return { baseUrl: "https://api.bachs.io", key };
  console.error("[bachs] API key is not a sandbox key and live payments are not enabled");
  return { error: notConfigured };
}

// Return URLs must be public https addresses on this site, never a caller-chosen host.
export function requestOrigin(): string {
  const request = getRequest();
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
  const name = host.split(":")[0] ?? "";
  const allowed = name === "auralique.agency" || name === "www.auralique.agency" || name.endsWith(".lovable.app");
  return allowed ? `https://${name}` : siteOrigin;
}

export function toOrderView(o: OrderRow): OrderView {
  return {
    reference: o.reference,
    kind: o.kind === "fixed" ? "fixed" : "custom",
    serviceTitle: o.service_title,
    packageName: o.package_name,
    currency: o.currency as Currency,
    amount: o.amount,
    requestedAmount: o.requested_amount,
    status: o.status as OrderStatus,
    statusDetail: o.status_detail,
    paidAt: o.paid_at,
  };
}

function newReference(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const code = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `AUR-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${code}`;
}

export async function createOrder(input: OrderInput): Promise<OrderRow | Failure> {
  const service = checkoutServices.find((s) => s.slug === input.serviceSlug);
  if (!service) return { error: "Please select a service." };

  let amount: number | null = null;
  let packageName: string | null = null;
  if (input.mode === "fixed") {
    const { data: pkg, error } = await supabaseAdmin.from("service_packages")
      .select("id, name, price_ngn, price_usd")
      .eq("id", input.packageId ?? "").eq("service_slug", input.serviceSlug).eq("active", true).maybeSingle();
    if (error) throw new Error(`Package lookup failed: ${error.message}`);
    // The price always comes from the price list, never from the browser.
    amount = pkg ? (({ NGN: pkg.price_ngn, USD: pkg.price_usd } satisfies Record<Currency, number | null>)[input.currency]) : null;
    if (!pkg || amount === null) return { error: "That package isn't available in the selected currency." };
    packageName = pkg.name;
  }

  const { data, error } = await supabaseAdmin.from("orders").insert({
    reference: newReference(),
    kind: input.mode,
    customer_name: input.name,
    customer_email: input.email,
    customer_phone: input.phone,
    service_slug: input.serviceSlug,
    service_title: service.title,
    package_id: input.mode === "fixed" ? (input.packageId ?? null) : null,
    package_name: packageName,
    project_description: input.description,
    currency: input.currency,
    amount,
    requested_amount: input.mode === "custom" && input.requestedAmount ? Number(input.requestedAmount) : null,
    status: input.mode === "fixed" ? "awaiting_payment" : "quote_requested",
  }).select().single();
  if (error) throw new Error(`Order could not be saved: ${error.message}`);
  return data;
}

export async function findOrderByToken(token: string): Promise<OrderRow | null> {
  const { data, error } = await supabaseAdmin.from("orders").select().eq("access_token", token).maybeSingle();
  if (error) throw new Error(`Order lookup failed: ${error.message}`);
  return data;
}

const sessionSchema = z.object({ checkout_id: z.string().min(1), checkout_url: z.string().url(), expires_at: z.string().nullish() });

// Creates (or reuses) a Bachs hosted checkout session for an order and returns its URL.
export async function checkoutUrlForOrder(order: OrderRow, origin: string): Promise<{ url: string } | Failure> {
  if (order.amount === null || !payableStatuses.includes(order.status as OrderStatus)) {
    return { error: "This order isn't ready for payment." };
  }
  if (order.status === "pending" && order.bachs_checkout_url && order.checkout_expires_at
    && Date.parse(order.checkout_expires_at) > Date.now() + 60_000) {
    return { url: order.bachs_checkout_url };
  }
  const config = bachsConfig();
  if ("error" in config) return config;

  const attempt = order.checkout_attempts + 1;
  const phone = order.customer_phone.replace(/[\s()-]/g, "");
  const currency = order.currency as Currency;
  const response = await fetch(`${config.baseUrl}/v1/checkout-sessions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      pricing: { currency, amount: Number(order.amount).toFixed(2) },
      customer: { email: order.customer_email, name: order.customer_name, ...(/^\+\d{7,15}$/.test(phone) ? { phone_number: phone } : {}) },
      billing_currency: currency,
      payment_method_types: corridorsFor(currency),
      // Bachs references are unique for good, so each attempt gets its own.
      reference: `${order.reference}-${attempt}`,
      metadata: { order_reference: order.reference },
      success_url: `${origin}/payment/${order.access_token}`,
      cancel_url: `${origin}/payment/${order.access_token}?cancelled=1`,
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`[bachs] checkout session failed (${response.status}) for ${order.reference}: ${text.slice(0, 500)}`);
    return {
      error: /NO_PAYMENT_METHOD|ACCOUNT_NOT_ACTIVATED|PAYMENT_METHODS_RESTRICTED/.test(text)
        ? `Payment in ${currency} isn't available right now. Please contact us and we'll arrange it.`
        : "We couldn't start the payment. Please try again in a moment.",
    };
  }
  let session: z.infer<typeof sessionSchema>;
  try {
    session = sessionSchema.parse(JSON.parse(text));
  } catch {
    console.error(`[bachs] unexpected checkout session response for ${order.reference}`);
    return { error: "We couldn't start the payment. Please try again in a moment." };
  }
  const { error } = await supabaseAdmin.from("orders").update({
    status: "pending",
    status_detail: null,
    bachs_checkout_id: session.checkout_id,
    bachs_checkout_url: session.checkout_url,
    checkout_expires_at: session.expires_at ?? null,
    checkout_attempts: attempt,
    updated_at: new Date().toISOString(),
  }).eq("id", order.id).neq("status", "paid");
  if (error) throw new Error(`Order could not be linked to its checkout: ${error.message}`);
  return { url: session.checkout_url };
}

// Owner-only: callers must have verified the owner role before using these.
export async function listCustomOrders(): Promise<QuoteRequestView[]> {
  const { data, error } = await supabaseAdmin.from("orders").select()
    .eq("kind", "custom").order("created_at", { ascending: false }).order("id").limit(200);
  if (error) throw new Error(`Quote requests could not be loaded: ${error.message}`);
  return data.map((o) => ({
    id: o.id,
    reference: o.reference,
    token: o.access_token,
    createdAt: o.created_at,
    name: o.customer_name,
    email: o.customer_email,
    phone: o.customer_phone,
    serviceTitle: o.service_title,
    description: o.project_description,
    currency: o.currency as Currency,
    requestedAmount: o.requested_amount,
    amount: o.amount,
    status: o.status as OrderStatus,
  }));
}

// Sets the confirmed price on a custom project and opens it for payment.
export async function confirmQuote(orderId: string, amount: string): Promise<{ ok: true } | Failure> {
  const { data, error } = await supabaseAdmin.from("orders")
    .update({ amount: Number(amount), status: "awaiting_payment", status_detail: null, updated_at: new Date().toISOString() })
    .eq("id", orderId).eq("kind", "custom").in("status", quotableStatuses).select("id");
  if (error) throw new Error(`Quote could not be saved: ${error.message}`);
  return data.length > 0 ? { ok: true } : { error: "This request can no longer be priced — the customer has already started paying." };
}
