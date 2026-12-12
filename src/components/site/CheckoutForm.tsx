import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, ArrowRight, Loader2, Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SummaryRow } from "@/components/site/PaymentShell";
import { checkoutServices, offeredCurrencies, formatMoney, orderInputSchema, paymentMethodsLabel, type Currency, type OrderInput } from "@/lib/payments";
import { submitOrder } from "@/lib/payments.functions";
import { cn } from "@/lib/utils";

type Mode = "fixed" | "custom";
type Fields = { name: string; email: string; phone: string; serviceSlug: string; packageId: string; description: string; requestedAmount: string };
type Errors = Partial<Record<keyof Fields, string>>;

const empty: Fields = { name: "", email: "", phone: "", serviceSlug: "", packageId: "", description: "", requestedAmount: "" };
const field = "w-full rounded-lg border border-border bg-background px-4 py-3 text-foreground placeholder:text-muted-foreground/70 outline-none transition focus:border-primary";
const label = "eyebrow mb-2 block text-muted-foreground";

export function CheckoutForm() {
  const [mode, setMode] = useState<Mode>("fixed");
  const [currency, setCurrency] = useState<Currency>(offeredCurrencies[0]);
  const [f, setF] = useState<Fields>(empty);
  const [errors, setErrors] = useState<Errors>({});
  const [review, setReview] = useState<OrderInput | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const navigate = useNavigate();
  const clear = (...keys: (keyof Fields)[]) => setErrors((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k as keyof Fields))));
  const set = (k: keyof Fields) => (e: { target: { value: string } }) => { setF((p) => ({ ...p, [k]: e.target.value })); clear(k); };

  const packages = useQuery({
    queryKey: ["service-packages"],
    queryFn: async () => {
      const { data, error } = await supabase.from("service_packages")
        .select("id, service_slug, name, description, price_ngn, price_usd").eq("active", true).order("sort_order");
      if (error) throw error;
      return data;
    },
  });
  const all = packages.data ?? [];
  const hasPackages = all.length > 0;
  const activeMode: Mode = hasPackages ? mode : "custom";
  const priceOf = (p: (typeof all)[number]) => (currency === "NGN" ? p.price_ngn : p.price_usd);
  const serviceOptions = useMemo(
    () => checkoutServices.filter((s) => activeMode === "custom" || all.some((p) => p.service_slug === s.slug)),
    [activeMode, all],
  );
  const servicePackages = all.filter((p) => p.service_slug === f.serviceSlug);
  const selectedPackage = servicePackages.find((p) => p.id === f.packageId);
  const serviceTitle = serviceOptions.find((s) => s.slug === f.serviceSlug)?.title ?? "";

  const send = useServerFn(submitOrder);
  const submit = useMutation({
    mutationFn: (data: OrderInput) => send({ data }),
    onSuccess: (result) => {
      if (!result.ok) { setMessage(result.message); return; }
      // Payment happens on Bachs' secure hosted page.
      if (result.checkoutUrl) { window.location.assign(result.checkoutUrl); return; }
      void navigate({ to: "/payment/$token", params: { token: result.token } });
    },
    onError: () => setMessage("Something went wrong. Please try again in a moment."),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const parsed = orderInputSchema.safeParse({
      mode: activeMode, name: f.name, email: f.email, phone: f.phone, serviceSlug: f.serviceSlug, currency, description: f.description,
      ...(activeMode === "fixed" && f.packageId ? { packageId: f.packageId } : {}),
      ...(activeMode === "custom" && f.requestedAmount.trim() ? { requestedAmount: f.requestedAmount.trim() } : {}),
    });
    const errs: Errors = {};
    if (!parsed.success) for (const i of parsed.error.issues) errs[i.path[0] as keyof Fields] ??= i.message;
    if (activeMode === "fixed" && selectedPackage && priceOf(selectedPackage) === null) errs.packageId = `This package isn't priced in ${currency} yet.`;
    setErrors(errs);
    if (parsed.success && Object.keys(errs).length === 0) { setReview(parsed.data); window.scrollTo({ top: 0 }); }
  }

  const err = (k: keyof Fields) => errors[k] && <p role="alert" className="mt-1.5 text-sm text-destructive">{errors[k]}</p>;
  const notice = message && (
    <p role="alert" className="flex gap-2 rounded-lg border border-border bg-secondary/50 p-4 text-sm text-plum"><AlertCircle size={18} className="shrink-0" />{message}</p>
  );

  if (review) {
    const fixed = review.mode === "fixed";
    const price = fixed && selectedPackage ? priceOf(selectedPackage) : null;
    return (
      <section aria-labelledby="summary-title" className="rounded-2xl border border-border bg-background p-6 sm:p-10">
        <p className="eyebrow text-primary">Step 2 of 2</p>
        <h1 id="summary-title" className="display mt-3 text-3xl text-plum sm:text-4xl">{fixed ? "Order summary" : "Review your quote request"}</h1>
        <dl className="mt-8 divide-y divide-border border-y border-border">
          <SummaryRow label="Name">{review.name}</SummaryRow>
          <SummaryRow label="Email">{review.email}</SummaryRow>
          <SummaryRow label="Phone">{review.phone}</SummaryRow>
          <SummaryRow label="Service">{serviceTitle}</SummaryRow>
          {fixed && selectedPackage && <SummaryRow label="Package">{selectedPackage.name}</SummaryRow>}
          {review.description && <SummaryRow label="Project details"><span className="whitespace-pre-line">{review.description}</span></SummaryRow>}
          <SummaryRow label="Currency">{review.currency}</SummaryRow>
          {fixed
            ? <SummaryRow label="Payment method">{paymentMethodsLabel(review.currency)}</SummaryRow>
            : review.requestedAmount && <SummaryRow label="Agreed amount (to be confirmed)">{formatMoney(review.requestedAmount, review.currency)}</SummaryRow>}
        </dl>
        {price !== null && (
          <div className="mt-6 flex items-baseline justify-between gap-4">
            <span className="eyebrow text-muted-foreground">Total to pay</span>
            <span className="display text-3xl text-plum" data-testid="order-total">{formatMoney(price, review.currency)}</span>
          </div>
        )}
        <p className="mt-6 text-sm text-muted-foreground">
          {fixed
            ? "You'll be taken to our payment partner's secure page to pay. Your order is confirmed once the payment is verified."
            : "We'll review your project and email you a confirmed quotation with a secure payment link. Nothing is charged now."}
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={() => submit.mutate(review)} disabled={submit.isPending} className="btn-primary disabled:opacity-60">
            {submit.isPending ? <Loader2 size={14} className="animate-spin" /> : fixed ? <Lock size={14} /> : <ArrowRight size={14} />}
            {fixed ? "Proceed to secure payment" : "Submit quote request"}
          </button>
          <button type="button" onClick={() => { setReview(null); setMessage(null); }} disabled={submit.isPending} className="rounded-full border border-border px-6 py-3 text-sm text-foreground hover:border-primary">Edit details</button>
        </div>
        {notice && <div className="mt-6">{notice}</div>}
      </section>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="rounded-2xl border border-border bg-background p-6 sm:p-10">
      <p className="eyebrow text-primary">Step 1 of 2</p>
      <h1 className="display mt-3 text-3xl text-plum sm:text-4xl">Pay for a service</h1>
      <p className="mt-3 text-muted-foreground">Choose a package, or tell us about a custom project and we'll send a confirmed quotation before you pay.</p>

      <div className="mt-8 grid gap-3 sm:grid-cols-2" role="group" aria-label="Payment type">
        {([["fixed", "Fixed-price package", "Pay the listed price for a service package."], ["custom", "Custom project", "Send your project details and receive a quotation."]] as const).map(([m, title, text]) => {
          const disabled = m === "fixed" && !hasPackages;
          return (
            <button key={m} type="button" aria-pressed={activeMode === m} disabled={disabled}
              onClick={() => { setMode(m); setF((p) => ({ ...p, serviceSlug: "", packageId: "" })); setErrors({}); }}
              className={cn("rounded-xl border p-4 text-left transition-colors", activeMode === m ? "border-primary bg-secondary/40" : "border-border hover:border-primary", disabled && "cursor-not-allowed opacity-60 hover:border-border")}>
              <span className="block font-semibold text-plum">{title}</span>
              <span className="mt-1 block text-sm text-muted-foreground">{disabled ? (packages.isPending ? "Checking available packages…" : "Packages aren't available online yet — please request a quote.") : text}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        <div><label htmlFor="co-name" className={label}>Full name *</label><input id="co-name" value={f.name} onChange={set("name")} autoComplete="name" className={field} />{err("name")}</div>
        <div><label htmlFor="co-email" className={label}>Email address *</label><input id="co-email" type="email" value={f.email} onChange={set("email")} autoComplete="email" className={field} />{err("email")}</div>
        <div><label htmlFor="co-phone" className={label}>Phone number *</label><input id="co-phone" type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" placeholder="+234 801 234 5678" className={field} />{err("phone")}</div>
        <div>
          <span id="co-currency-label" className={label}>{offeredCurrencies.length > 1 ? "Preferred currency *" : "Currency"}</span>
          <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby="co-currency-label">
            {offeredCurrencies.map((c) => (
              <button key={c} type="button" aria-pressed={currency === c} onClick={() => { setCurrency(c); clear("packageId"); }}
                className={cn("rounded-lg border px-4 py-3 text-sm font-semibold transition-colors", currency === c ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:border-primary")}>
                {({ NGN: "NGN — Naira", USD: "USD — US Dollar" } satisfies Record<Currency, string>)[c]}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">Pay by {paymentMethodsLabel(currency).toLowerCase()} on the secure payment page.</p>
        </div>
        <div className={activeMode === "custom" ? "sm:col-span-2" : undefined}>
          <label htmlFor="co-service" className={label}>Service *</label>
          <select id="co-service" value={f.serviceSlug} onChange={(e) => { const only = all.filter((p) => p.service_slug === e.target.value); setF((p) => ({ ...p, serviceSlug: e.target.value, packageId: only.length === 1 ? (only[0]?.id ?? "") : "" })); clear("serviceSlug", "packageId"); }} className={field}>
            <option value="" disabled>Select a service</option>
            {serviceOptions.map((s) => <option key={s.slug} value={s.slug}>{s.title}</option>)}
          </select>{err("serviceSlug")}
        </div>
        {activeMode === "fixed" && (
          <div>
            <label htmlFor="co-package" className={label}>Package *</label>
            <select id="co-package" value={f.packageId} onChange={set("packageId")} disabled={!f.serviceSlug} className={cn(field, "disabled:opacity-60")}>
              <option value="" disabled>{f.serviceSlug ? "Select a package" : "Select a service first"}</option>
              {servicePackages.map((p) => {
                const price = priceOf(p);
                return <option key={p.id} value={p.id}>{p.name} — {price === null ? `not available in ${currency}` : formatMoney(price, currency)}</option>;
              })}
            </select>{err("packageId")}
            {selectedPackage?.description && <p className="mt-1.5 text-sm text-muted-foreground">{selectedPackage.description}</p>}
          </div>
        )}
        <div className="sm:col-span-2">
          <label htmlFor="co-description" className={label}>Project description or requirements{activeMode === "custom" ? " *" : " (optional)"}</label>
          <textarea id="co-description" rows={5} value={f.description} onChange={set("description")} className={field} />{err("description")}
        </div>
        {activeMode === "custom" && (
          <div className="sm:col-span-2">
            <label htmlFor="co-amount" className={label}>Agreed payment amount in {currency} (optional)</label>
            <input id="co-amount" inputMode="decimal" value={f.requestedAmount} onChange={set("requestedAmount")} placeholder="Leave blank if you need a quotation" className={field} />{err("requestedAmount")}
            <p className="mt-1.5 text-sm text-muted-foreground">If we've already agreed an amount with you, enter it here. We confirm it before you pay.</p>
          </div>
        )}
      </div>

      {activeMode === "fixed" && selectedPackage && priceOf(selectedPackage) !== null && (
        <div className="mt-8 flex items-baseline justify-between gap-4 border-t border-border pt-6">
          <span className="eyebrow text-muted-foreground">Price</span>
          <span className="display text-3xl text-plum">{formatMoney(priceOf(selectedPackage) ?? 0, currency)}</span>
        </div>
      )}
      <button type="submit" className="btn-primary mt-8 w-full sm:w-auto">Review {activeMode === "fixed" ? "order" : "request"} <ArrowRight size={14} /></button>
    </form>
  );
}
