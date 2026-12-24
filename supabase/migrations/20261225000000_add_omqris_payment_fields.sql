alter table public.orders
  add column if not exists omqris_invoice_no text,
  add column if not exists omqris_total_amount integer,
  add column if not exists omqris_expires_at timestamptz,
  add column if not exists omqris_payment_url text;

create unique index if not exists orders_omqris_invoice_no_uidx
  on public.orders (omqris_invoice_no)
  where omqris_invoice_no is not null;
