import { createFileRoute } from "@tanstack/react-router";
import { CheckoutForm } from "@/components/site/CheckoutForm";
import { PaymentShell } from "@/components/site/PaymentShell";
import { siteOrigin } from "@/lib/site-origin";

const title = "Pay for a Service | AURALIQUE";
const description = "Pay securely for an AURALIQUE service package in NGN or USD, or request a quotation for a custom project.";

export const Route = createFileRoute("/checkout")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: `${siteOrigin}/checkout` },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: `${siteOrigin}/checkout` }],
  }),
  component: () => <PaymentShell><CheckoutForm /></PaymentShell>,
});
