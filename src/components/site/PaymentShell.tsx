import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { siteConfig } from "@/lib/site-config";

// Shared frame for the checkout and payment status pages.
export function PaymentShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-muted">
      <header className="border-b border-border bg-background px-5 py-5 md:px-8">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <Link to="/" className="display text-xl tracking-[0.18em] text-plum sm:text-2xl">AURALIQUE</Link>
          <Link to="/" className="eyebrow text-muted-foreground hover:text-primary">Back to site</Link>
        </div>
      </header>
      <main className="flex-1 px-5 py-10 md:px-8 md:py-16">
        <div className="mx-auto max-w-3xl">{children}</div>
      </main>
      <footer className="px-5 pb-8 text-center text-xs text-muted-foreground">
        Questions about a payment? Email <a href={`mailto:${siteConfig.email}`} className="text-primary hover:underline">{siteConfig.email}</a>
      </footer>
    </div>
  );
}

export function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 py-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right text-foreground">{children}</dd>
    </div>
  );
}
