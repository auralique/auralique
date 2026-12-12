CREATE TABLE public.service_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_slug text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_ngn numeric(14,2) CHECK (price_ngn IS NULL OR price_ngn > 0),
  price_usd numeric(14,2) CHECK (price_usd IS NULL OR price_usd > 0),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_packages_service_slug_idx ON public.service_packages (service_slug, sort_order);
GRANT SELECT ON public.service_packages TO anon, authenticated;
GRANT ALL ON public.service_packages TO service_role;
ALTER TABLE public.service_packages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read active packages" ON public.service_packages
  FOR SELECT TO anon, authenticated USING (active);

CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  access_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('fixed', 'custom')),
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_phone text NOT NULL,
  service_slug text NOT NULL,
  service_title text NOT NULL,
  package_id uuid REFERENCES public.service_packages(id) ON DELETE SET NULL,
  package_name text,
  project_description text NOT NULL DEFAULT '',
  currency text NOT NULL CHECK (currency IN ('NGN', 'USD')),
  amount numeric(14,2) CHECK (amount IS NULL OR amount > 0),
  requested_amount numeric(14,2) CHECK (requested_amount IS NULL OR requested_amount > 0),
  status text NOT NULL CHECK (status IN ('quote_requested', 'awaiting_payment', 'pending', 'paid', 'failed', 'underpaid', 'expired', 'review')),
  status_detail text,
  bachs_checkout_id text UNIQUE,
  bachs_checkout_url text,
  checkout_expires_at timestamptz,
  checkout_attempts integer NOT NULL DEFAULT 0,
  last_event_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE INDEX orders_package_id_idx ON public.orders (package_id);
CREATE INDEX orders_created_at_idx ON public.orders (created_at DESC);
GRANT ALL ON public.orders TO service_role;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.payment_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  outcome text NOT NULL DEFAULT 'received',
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_events_order_id_idx ON public.payment_events (order_id);
GRANT ALL ON public.payment_events TO service_role;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;