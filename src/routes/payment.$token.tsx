import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Loader2, Lock } from "lucide-react";
import { PaymentShell, SummaryRow } from "@/components/site/PaymentShell";
import { formatMoney, payableStatuses, type OrderView } from "@/lib/payments";
import { getOrder, startCheckout } from "@/lib/payments.functions";
import { siteConfig } from "@/lib/site-config";

const head = () => ({ meta: [{ title: "Payment Status | AURALIQUE" }, { name: "robots", content: "noindex, nofollow" }] });

export const Route = createFileRoute("/payment/$token")({
  staticData: { sitemap: false },
  validateSearch: (s: Record<string, unknown>): { cancelled?: string } => (s["cancelled"] ? { cancelled: "1" } : {}),
  loader: ({ params }) => getOrder({ data: { token: params.token } }),
  head,
  component: PaymentStatusPage,
  notFoundComponent: Unavailable,
  errorComponent: Unavailable,
});

function Unavailable() {
  return (
    <PaymentShell>
      <section className="rounded-2xl border border-border bg-background p-6 text-center sm:p-10">
        <h1 className="display text-3xl text-plum">We couldn't find this order</h1>
        <p className="mt-3 text-muted-foreground">Please check the link in your email, or contact us at {siteConfig.email}.</p>
        <Link to="/checkout" className="btn-primary mt-8">Go to checkout</Link>
      </section>
    </PaymentShell>
  );
}

function copyFor(order: OrderView, cancelled: boolean): { title: string; text: string; tone: "good" | "wait" | "warn" } {
  switch (order.status) {
    case "paid": return { tone: "good", title: "Payment confirmed", text: "Thank you — your payment has been received and verified. We'll be in touch shortly to begin your project." };
    case "quote_requested": return { tone: "wait", title: "Quote request received", text: "Thank you. We'll review your project and confirm the price in US dollars. Keep this page's link: once the price is confirmed, the secure payment button appears here. Nothing has been charged." };
    case "awaiting_payment": return { tone: "wait", title: "Your order is ready for payment", text: "Review the details below, then continue to the secure payment page." };
    case "pending": return cancelled
      ? { tone: "warn", title: "Checkout cancelled", text: "No payment was taken. You can continue the payment whenever you're ready." }
      : { tone: "wait", title: "Waiting for payment confirmation", text: "We haven't received confirmation of your payment yet. Bank transfers can take a few minutes — this page updates automatically. If you haven't paid, you can continue below." };
    case "failed": return { tone: "warn", title: "Payment didn't go through", text: "The payment attempt failed and you have not been charged for this order. Please try again or use another payment method." };
    case "expired": return { tone: "warn", title: "Checkout expired", text: "The payment page timed out before a payment was completed. You can start a new one below." };
    case "underpaid": return { tone: "warn", title: "Payment incomplete", text: `We received less than the amount due. Please contact us at ${siteConfig.email} with your order reference so we can help you complete it.` };
    case "review": return { tone: "warn", title: "Payment under review", text: `We received a payment that doesn't match this order's amount. Please contact us at ${siteConfig.email} with your order reference.` };
  }
}

function PaymentStatusPage() {
  const order = Route.useLoaderData();
  const { token } = Route.useParams();
  const { cancelled } = Route.useSearch();
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const waiting = order.status === "pending" && !cancelled;

  // The browser returning from checkout proves nothing: keep re-reading the verified status.
  useEffect(() => {
    if (!waiting) return;
    let checks = 0;
    const timer = window.setInterval(() => {
      checks += 1;
      if (checks > 36) window.clearInterval(timer);
      else void router.invalidate();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [waiting, router]);

  const start = useServerFn(startCheckout);
  const pay = useMutation({
    mutationFn: () => start({ data: { token } }),
    onSuccess: (result) => {
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else setMessage(result.message);
    },
    onError: () => setMessage("Something went wrong. Please try again in a moment."),
  });

  const copy = copyFor(order, !!cancelled);
  const Icon = copy.tone === "good" ? CheckCircle2 : copy.tone === "wait" ? Clock : AlertCircle;
  const canPay = order.amount !== null && payableStatuses.includes(order.status);
  const amount = order.amount ?? order.requestedAmount;

  return (
    <PaymentShell>
      <section aria-labelledby="status-title" className="rounded-2xl border border-border bg-background p-6 sm:p-10">
        <Icon size={36} strokeWidth={1.4} className="text-primary" aria-hidden />
        <p className="eyebrow mt-6 text-primary">Order {order.reference}</p>
        <h1 id="status-title" role="status" className="display mt-3 text-3xl text-plum sm:text-4xl">{copy.title}</h1>
        <p className="mt-4 text-muted-foreground">{copy.text}</p>
        {order.statusDetail && order.status !== "paid" && <p className="mt-3 text-sm text-muted-foreground">Details: {order.statusDetail}</p>}

        <dl className="mt-8 divide-y divide-border border-y border-border">
          <SummaryRow label="Order reference">{order.reference}</SummaryRow>
          <SummaryRow label="Service">{order.serviceTitle}</SummaryRow>
          {order.packageName && <SummaryRow label="Package">{order.packageName}</SummaryRow>}
          <SummaryRow label="Currency">{order.currency}</SummaryRow>
          {amount !== null && (
            <SummaryRow label={order.amount === null ? "Amount (to be confirmed)" : order.status === "paid" ? "Amount paid" : "Amount due"}>
              <span className="font-semibold">{formatMoney(amount, order.currency)}</span>
            </SummaryRow>
          )}
          {order.paidAt && <SummaryRow label="Payment confirmed">{new Date(order.paidAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</SummaryRow>}
        </dl>

        {canPay && (
          <button type="button" onClick={() => { setMessage(null); pay.mutate(); }} disabled={pay.isPending} className="btn-primary mt-8 w-full disabled:opacity-60 sm:w-auto">
            {pay.isPending ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />}
            {order.status === "awaiting_payment" ? "Proceed to secure payment" : order.status === "pending" ? "Continue payment" : "Try payment again"}
          </button>
        )}
        {message && <p role="alert" className="mt-6 flex gap-2 rounded-lg border border-border bg-secondary/50 p-4 text-sm text-plum"><AlertCircle size={18} className="shrink-0" />{message}</p>}
        {order.status === "paid" && <Link to="/" className="btn-primary mt-8">Back to AURALIQUE</Link>}
      </section>
    </PaymentShell>
  );
}
