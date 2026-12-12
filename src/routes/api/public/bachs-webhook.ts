import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { verifyBachsSignature } from "@/lib/bachs-signature.server";
import { applyPaymentEvent, type OrderStatus } from "@/lib/payments";

// Parsed leniently: Bachs may add fields at any time.
const eventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  created_at: z.string().min(1),
  data: z.object({
    checkout_id: z.string().nullish(),
    reference: z.string().nullish(),
    amount: z.string().nullish(),
    currency: z.string().nullish(),
    reason: z.string().nullish(),
    amount_paid: z.string().nullish(),
    amount_expected: z.string().nullish(),
    metadata: z.record(z.unknown()).nullish(),
  }).passthrough(),
}).passthrough();

export const Route = createFileRoute("/api/public/bachs-webhook")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["BACHS_WEBHOOK_SECRET"];
        if (!secret) return new Response("Webhook not configured", { status: 503 });

        // Verify against the raw body before any parsing.
        const rawBody = await request.text();
        const verified = verifyBachsSignature({
          rawBody, secret,
          signatureV2: request.headers.get("x-bachs-signature-v2"),
          signature: request.headers.get("x-bachs-signature"),
          timestamp: request.headers.get("x-bachs-timestamp"),
          nowSeconds: Date.now() / 1000,
        });
        if (!verified) return new Response("Invalid signature", { status: 400 });

        let event: z.infer<typeof eventSchema>;
        try {
          event = eventSchema.parse(JSON.parse(rawBody));
        } catch {
          return new Response("Unrecognised event", { status: 400 });
        }
        const eventTime = Date.parse(event.created_at);
        if (Number.isNaN(eventTime)) return new Response("Unrecognised event", { status: 400 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const fail = (message: string) => {
          console.error(`[bachs-webhook] ${event.id}: ${message}`);
          return new Response("Temporary failure", { status: 500 }); // 5xx so Bachs retries
        };

        // Duplicate protection: an event already handled is acknowledged and skipped.
        const seen = await supabaseAdmin.from("payment_events").select("outcome").eq("event_id", event.id).maybeSingle();
        if (seen.error) return fail(seen.error.message);
        if (seen.data && seen.data.outcome !== "received") return new Response("ok");
        const logged = await supabaseAdmin.from("payment_events")
          .upsert({ event_id: event.id, event_type: event.type, outcome: "received" }, { onConflict: "event_id" });
        if (logged.error) return fail(logged.error.message);
        const finish = async (outcome: string, orderId: string | null) => {
          const done = await supabaseAdmin.from("payment_events").update({ outcome, order_id: orderId }).eq("event_id", event.id);
          return done.error ? fail(done.error.message) : new Response("ok");
        };

        const data = event.data;
        const metaRef = data.metadata?.["order_reference"];
        const orderReference = typeof metaRef === "string" ? metaRef : data.reference?.replace(/-\d+$/, "");
        let found = data.checkout_id
          ? await supabaseAdmin.from("orders").select().eq("bachs_checkout_id", data.checkout_id).maybeSingle()
          : null;
        if (found?.error) return fail(found.error.message);
        if (!found?.data && orderReference) {
          found = await supabaseAdmin.from("orders").select().eq("reference", orderReference).maybeSingle();
          if (found.error) return fail(found.error.message);
        }
        const order = found?.data;
        if (!order) return finish("unmatched", null);

        const underpaid = event.type === "collection.underpaid" && data.amount_paid && data.amount_expected
          ? `Received ${data.amount_paid} of ${data.amount_expected} ${data.currency ?? ""}.`.trim() : null;
        const change = applyPaymentEvent(
          { status: order.status as OrderStatus, currency: order.currency, amount: order.amount, lastEventAt: order.last_event_at },
          {
            type: event.type, createdAt: event.created_at,
            amount: data.amount ?? undefined, currency: data.currency ?? undefined,
            reason: underpaid ?? data.reason,
            currentCheckout: !!data.checkout_id && data.checkout_id === order.bachs_checkout_id,
          },
        );
        if (!change) return finish("ignored", order.id);

        const at = new Date(eventTime).toISOString();
        // Idempotent: a paid order is never touched again, whatever arrives.
        const updated = await supabaseAdmin.from("orders").update({
          status: change.status, status_detail: change.detail, last_event_at: at, updated_at: new Date().toISOString(),
          ...(change.status === "paid" ? { paid_at: at } : {}),
        }).eq("id", order.id).neq("status", "paid");
        if (updated.error) return fail(updated.error.message);
        return finish(`order_${change.status}`, order.id);
      },
    },
  },
});
