-- ============================================================================
-- EbookHub Marketplace — Supabase Database Schema & Row Level Security (RLS)
-- Jalankan seluruh script ini di Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Tabel Profil Pengguna & Verifikasi Penjual (Tanpa KTP)
create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    name text not null default '',
    email text not null default '',
    seller_status text not null default 'unverified'
        check (seller_status in ('unverified', 'pending', 'verified', 'rejected')),
    store_name text,
    whatsapp text,
    store_category text,
    portfolio text,
    bank_name text,
    bank_account text,
    bank_holder text,
    verification_submitted_at timestamptz,
    verified_at timestamptz,
    created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
    on public.profiles for select
    using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
    on public.profiles for insert
    with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
    on public.profiles for update
    using (auth.uid() = id)
    with check (auth.uid() = id);

-- Trigger otomatis membuat baris profile saat user baru mendaftar
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, name, email)
    values (
        new.id,
        coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
        coalesce(new.email, '')
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- 2. Tabel Produk Digital
create table if not exists public.products (
    id uuid primary key default gen_random_uuid(),
    slug text not null,
    title text not null,
    short_title text,
    category text not null,
    type text not null,
    format text,
    price integer not null check (price >= 5000),
    original_price integer not null default 0,
    seller_id uuid not null references auth.users(id) on delete cascade,
    seller text not null,
    seller_email text not null,
    seller_verified boolean not null default true,
    pages text default 'File Digital',
    size text default 'Instan',
    rating numeric(2,1) not null default 5.0,
    sales integer not null default 0,
    image text not null,
    images jsonb not null default '[]'::jsonb,
    drive text not null,
    description text not null,
    published date not null default current_date,
    created_at timestamptz not null default now()
);

alter table public.products enable row level security;

drop policy if exists "Anyone can view products" on public.products;
create policy "Anyone can view products"
    on public.products for select
    using (true);

drop policy if exists "Verified sellers can insert products" on public.products;
create policy "Verified sellers can insert products"
    on public.products for insert
    with check (
        auth.uid() = seller_id
        and exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.seller_status = 'verified'
        )
    );

drop policy if exists "Sellers can update own products" on public.products;
create policy "Sellers can update own products"
    on public.products for update
    using (auth.uid() = seller_id)
    with check (auth.uid() = seller_id);

drop policy if exists "Sellers can delete own products" on public.products;
create policy "Sellers can delete own products"
    on public.products for delete
    using (auth.uid() = seller_id);

-- 3. Tabel Pesanan / Pembelian
create table if not exists public.orders (
    id text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    user_email text not null,
    user_name text not null,
    payment_method text not null,
    total integer not null check (total >= 0),
    items jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

alter table public.orders enable row level security;

drop policy if exists "Users can view own orders" on public.orders;
create policy "Users can view own orders"
    on public.orders for select
    using (auth.uid() = user_id);

drop policy if exists "Users can create own orders" on public.orders;
create policy "Users can create own orders"
    on public.orders for insert
    with check (auth.uid() = user_id);

-- 4. Fungsi RPC untuk menambah jumlah terjual saat checkout berhasil
create or replace function public.increment_product_sales(product_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.products
    set sales = coalesce(sales, 0) + 1
    where id = any(product_ids);
end;
$$;

grant execute on function public.increment_product_sales(uuid[]) to authenticated;

-- 5. Storage Bucket Publik untuk Cover Produk
insert into storage.buckets (id, name, public)
values ('product-covers', 'product-covers', true)
on conflict (id) do nothing;

drop policy if exists "Public can view product covers" on storage.objects;
create policy "Public can view product covers"
    on storage.objects for select
    using (bucket_id = 'product-covers');

drop policy if exists "Authenticated users can upload product covers" on storage.objects;
create policy "Authenticated users can upload product covers"
    on storage.objects for insert
    with check (
        bucket_id = 'product-covers'
        and auth.role() = 'authenticated'
    );

drop policy if exists "Users can update own product covers" on storage.objects;
create policy "Users can update own product covers"
    on storage.objects for update
    using (bucket_id = 'product-covers' and auth.uid() = owner);

drop policy if exists "Users can delete own product covers" on storage.objects;
create policy "Users can delete own product covers"
    on storage.objects for delete
    using (bucket_id = 'product-covers' and auth.uid() = owner);
