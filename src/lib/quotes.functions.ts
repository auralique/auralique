import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { quoteAmountSchema, type QuoteRequestView } from "./payments";
import { confirmQuote, listCustomOrders } from "./payments.server";

// The owner role is checked as the signed-in caller, before any privileged read or write.
async function isOwner(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error) throw new Error(`Role check failed: ${error.message}`);
  return data === true;
}

export type QuoteRequestsResult = { owner: false } | { owner: true; requests: QuoteRequestView[] };

export const listQuoteRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<QuoteRequestsResult> => {
    if (!(await isOwner(context.supabase, context.userId))) return { owner: false };
    return { owner: true, requests: await listCustomOrders() };
  });

export const confirmQuotePrice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ orderId: z.string().uuid(), amount: quoteAmountSchema }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; message: string | null }> => {
    if (!(await isOwner(context.supabase, context.userId))) throw new Error("Forbidden");
    const result = await confirmQuote(data.orderId, data.amount);
    return "error" in result ? { ok: false, message: result.error } : { ok: true, message: null };
  });
