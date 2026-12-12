import { createServerFn } from "@tanstack/react-start";
import { notFound } from "@tanstack/react-router";
import { z } from "zod";
import { orderInputSchema, type OrderView } from "./payments";
import { checkoutUrlForOrder, createOrder, findOrderByToken, requestOrigin, toOrderView } from "./payments.server";

const tokenInput = z.object({ token: z.string().uuid() });

export type SubmitOrderResult =
  | { ok: true; token: string; checkoutUrl: string | null; message: string | null }
  | { ok: false; message: string };

// Saves the order, then (fixed-price only) opens a Bachs hosted checkout for it.
export const submitOrder = createServerFn({ method: "POST" })
  .inputValidator((d) => orderInputSchema.parse(d))
  .handler(async ({ data }): Promise<SubmitOrderResult> => {
    const order = await createOrder(data);
    if ("error" in order) return { ok: false, message: order.error };
    if (order.status !== "awaiting_payment") return { ok: true, token: order.access_token, checkoutUrl: null, message: null };
    const checkout = await checkoutUrlForOrder(order, requestOrigin());
    return "url" in checkout
      ? { ok: true, token: order.access_token, checkoutUrl: checkout.url, message: null }
      : { ok: true, token: order.access_token, checkoutUrl: null, message: checkout.error };
  });

export const startCheckout = createServerFn({ method: "POST" })
  .inputValidator((d) => tokenInput.parse(d))
  .handler(async ({ data }): Promise<{ checkoutUrl: string | null; message: string | null }> => {
    const order = await findOrderByToken(data.token);
    if (!order) return { checkoutUrl: null, message: "We couldn't find this order." };
    const checkout = await checkoutUrlForOrder(order, requestOrigin());
    return "url" in checkout ? { checkoutUrl: checkout.url, message: null } : { checkoutUrl: null, message: checkout.error };
  });

// The private link token is the only way to read an order; contact details are never returned.
export const getOrder = createServerFn({ method: "GET" })
  .inputValidator((d) => tokenInput.parse(d))
  .handler(async ({ data }): Promise<OrderView> => {
    const order = await findOrderByToken(data.token);
    if (!order) throw notFound();
    return toOrderView(order);
  });
