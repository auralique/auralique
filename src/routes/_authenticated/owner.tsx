import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { Check, Copy, Loader2, Mail } from "lucide-react";
import { PaymentShell, SummaryRow } from "@/components/site/PaymentShell";
import { supabase } from "@/integrations/supabase/client";
import { canConfirmQuote, formatMoney, quoteAmountSchema, type OrderStatus, type QuoteRequestView } from "@/lib/payments";
import { confirmQuotePrice, listQuoteRequests } from "@/lib/quotes.functions";
import { siteOrigin } from "@/lib/site-origin";

export const Route = createFileRoute("/_authenticated/owner")({
  staticData: { sitemap: false },
  head: () => ({ meta: [{ title: "Custom Project Quotes | AURALIQUE" }, { name: "robots", content: "noindex, nofollow" }] }),
  component: OwnerPage,
});

const statusLabels: Record<OrderStatus, string> = {
  quote_requested: "Needs a price",
  awaiting_payment: "Price confirmed — waiting for payment",
  pending: "Customer is paying",
  paid: "Paid",
  failed: "Payment failed — customer can retry",
  expired: "Payment page expired — customer can retry",
  underpaid: "Underpaid",
  review: "Payment needs review",
};
const field = "w-full rounded-lg border border-border bg-background px-4 py-3 text-foreground outline-none transition focus:border-primary";

function OwnerPage() {
  const { userEmail } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const list = useServerFn(listQuoteRequests);
  const requests = useQuery({ queryKey: ["quote-requests"], queryFn: () => list() });

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    void navigate({ to: "/auth", replace: true });
  }

  return (
    <PaymentShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow text-primary">Owner area</p>
          <h1 className="display mt-2 text-3xl text-plum sm:text-4xl">Custom project quotes</h1>
          <p className="mt-2 break-words text-sm text-muted-foreground">Signed in as {userEmail}</p>
        </div>
        <button type="button" onClick={() => void signOut()} className="rounded-full border border-border bg-background px-5 py-2.5 text-sm text-foreground hover:border-primary">Sign out</button>
      </div>

      <div className="mt-8 grid gap-6">
        {requests.isPending && <p className="text-muted-foreground">Loading requests…</p>}
        {requests.isError && <p role="alert" className="text-destructive">The requests couldn't be loaded. Please refresh the page.</p>}
        {requests.data && !requests.data.owner && (
          <p role="alert" className="rounded-2xl border border-border bg-background p-6 text-plum">
            This account doesn't have owner access. Sign out and sign in with the owner email address.
          </p>
        )}
        {requests.data?.owner && requests.data.requests.length === 0 && (
          <p className="rounded-2xl border border-border bg-background p-6 text-muted-foreground">No custom project requests yet.</p>
        )}
        {requests.data?.owner && requests.data.requests.map((r) => <RequestCard key={r.id} request={r} />)}
      </div>
    </PaymentShell>
  );
}

function RequestCard({ request: r }: { request: QuoteRequestView }) {
  const queryClient = useQueryClient();
  const [price, setPrice] = useState(r.amount !== null ? String(r.amount) : r.requestedAmount !== null ? String(r.requestedAmount) : "");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const confirm = useServerFn(confirmQuotePrice);
  const save = useMutation({
    mutationFn: (amount: string) => confirm({ data: { orderId: r.id, amount } }),
    onSuccess: (result) => {
      if (!result.ok) setError(result.message);
      void queryClient.invalidateQueries({ queryKey: ["quote-requests"] });
    },
    onError: () => setError("The price couldn't be saved. Please try again."),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = quoteAmountSchema.safeParse(price);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Enter a valid price"); return; }
    setError(null);
    save.mutate(parsed.data);
  }

  const link = `${siteOrigin}/payment/${r.token}`;
  const mail = r.amount === null ? "" : `mailto:${r.email}?subject=${encodeURIComponent(`Your AURALIQUE quotation — ${r.reference}`)}&body=${encodeURIComponent(
    `Hello ${r.name},\n\nThank you for your enquiry. Your quotation for ${r.serviceTitle} (order ${r.reference}) is ${formatMoney(r.amount, r.currency)}.\n\nYou can pay securely here:\n${link}\n\nAURALIQUE`)}`;
  const editable = canConfirmQuote({ kind: "custom", status: r.status });

  return (
    <article aria-label={`Request ${r.reference}`} className="rounded-2xl border border-border bg-background p-6 sm:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p role="heading" aria-level={2} className="font-semibold text-plum">{r.reference}</p>
        <span className="eyebrow text-primary">{statusLabels[r.status]}</span>
      </div>
      <dl className="mt-4 divide-y divide-border border-y border-border">
        <SummaryRow label="Received">{new Date(r.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</SummaryRow>
        <SummaryRow label="Customer">{r.name}</SummaryRow>
        <SummaryRow label="Email"><a href={`mailto:${r.email}`} className="text-primary hover:underline">{r.email}</a></SummaryRow>
        <SummaryRow label="Phone">{r.phone}</SummaryRow>
        <SummaryRow label="Service">{r.serviceTitle}</SummaryRow>
        <SummaryRow label="Project details"><span className="whitespace-pre-line">{r.description}</span></SummaryRow>
        {r.requestedAmount !== null && <SummaryRow label="Amount the customer entered">{formatMoney(r.requestedAmount, r.currency)}</SummaryRow>}
        {r.amount !== null && <SummaryRow label="Confirmed price"><span className="font-semibold">{formatMoney(r.amount, r.currency)}</span></SummaryRow>}
      </dl>

      {editable && (
        <form onSubmit={onSubmit} noValidate className="mt-6 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div>
            <label htmlFor={`price-${r.id}`} className="eyebrow mb-2 block text-muted-foreground">Price in {r.currency}</label>
            <input id={`price-${r.id}`} inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setError(null); }} placeholder="e.g. 1500" className={field} />
          </div>
          <button type="submit" disabled={save.isPending} className="btn-primary disabled:opacity-60">
            {save.isPending && <Loader2 size={14} className="animate-spin" />}
            {r.amount === null ? "Confirm price" : "Update price"}
          </button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}

      {r.amount !== null && r.status !== "paid" && (
        <div className="mt-6 rounded-xl bg-muted p-4">
          <p className="text-sm text-muted-foreground">Send this payment link to the customer:</p>
          <p className="mt-1 break-all text-sm text-foreground">{link}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopied(true)); }}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm hover:border-primary">
              {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Link copied" : "Copy link"}
            </button>
            <a href={mail} className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm hover:border-primary"><Mail size={14} />Email customer</a>
          </div>
        </div>
      )}
    </article>
  );
}
