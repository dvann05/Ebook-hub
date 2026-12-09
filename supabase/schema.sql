-- ============================================================================
-- EbookHub Marketplace — Hardened Supabase Schema, RLS & Storage Security
-- Aman dijalankan ulang (idempotent) di Supabase Dashboard -> SQL Editor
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

alter table public.profiles drop constraint if exists profiles_portfolio_url_chk;
alter table public.profiles add constraint profiles_portfolio_url_chk
    check (portfolio is null or portfolio = '' or portfolio ~* '^https?://');

alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
    on public.profiles for select
    using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
    on public.profiles for insert
    with check (
        auth.uid() = id
        and seller_status in ('unverified', 'pending')
        and verified_at is null
    );

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
    on public.profiles for update
    using (auth.uid() = id)
    with check (auth.uid() = id);

-- Trigger Anti Privilege-Escalation:
-- User biasa (authenticated) TIDAK BISA mengubah seller_status menjadi 'verified' sendiri!
-- Hanya Admin (Supabase Table Editor / SQL Editor / service_role) yang bisa menyetujui 'verified'.
create or replace function public.protect_profile_verification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if current_setting('request.jwt.claim.role', true) = 'authenticated' then
        if new.seller_status is distinct from old.seller_status then
            if new.seller_status not in ('unverified', 'pending') then
                raise exception 'Hanya admin yang berwenang menyetujui status penjual terverifikasi.';
            end if;
        end if;
        if new.verified_at is distinct from old.verified_at then
            new.verified_at := old.verified_at;
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_protect_profile_verification on public.profiles;
create trigger trg_protect_profile_verification
    before update on public.profiles
    for each row execute function public.protect_profile_verification();

-- Trigger otomatis membuat baris profile saat user baru mendaftar
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, name, email, seller_status)
    values (
        new.id,
        coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
        coalesce(new.email, ''),
        'unverified'
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- Backfill: pastikan semua user yang sudah terlanjur daftar sebelumnya juga punya baris di public.profiles
insert into public.profiles (id, name, email, seller_status)
select
    u.id,
    coalesce(u.raw_user_meta_data->>'name', u.raw_user_meta_data->>'full_name', split_part(u.email, '@', 1)),
    coalesce(u.email, ''),
    'unverified'
from auth.users u
on conflict (id) do nothing;

-- 2. Tabel Produk Digital (dengan validasi ketat anti XSS / spoofing)
create table if not exists public.products (
    id uuid primary key default gen_random_uuid(),
    slug text not null,
    title text not null,
    short_title text,
    category text not null,
    type text not null,
    format text,
    price integer not null check (price >= 5000 and price <= 100000000),
    original_price integer not null default 0 check (original_price >= 0 and original_price <= 200000000),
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
    drive text,
    description text not null,
    published date not null default current_date,
    created_at timestamptz not null default now()
);

alter table public.products add column if not exists images jsonb not null default '[]'::jsonb;

-- Kolom drive pada tabel products tidak lagi menyimpan tautan rahasia (dipindahkan ke public.product_files)
alter table public.products alter column drive drop not null;
alter table public.products drop constraint if exists products_drive_url_chk;

alter table public.products drop constraint if exists products_image_url_chk;
alter table public.products add constraint products_image_url_chk
    check (image ~* '^(https?://|assets/)');

alter table public.products drop constraint if exists products_images_len_chk;
alter table public.products add constraint products_images_len_chk
    check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 3);

alter table public.products drop constraint if exists products_title_len_chk;
alter table public.products add constraint products_title_len_chk
    check (char_length(trim(title)) >= 5 and char_length(title) <= 150);

alter table public.products drop constraint if exists products_desc_len_chk;
alter table public.products add constraint products_desc_len_chk
    check (char_length(trim(description)) >= 10 and char_length(description) <= 4000);

-- Trigger Anti-Spoofing pada products: penjual tidak bisa memalsukan sales/rating/seller_id
create or replace function public.protect_product_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if current_setting('app.bypass_product_integrity', true) = 'on' then
        return new;
    end if;
    if current_setting('request.jwt.claim.role', true) = 'authenticated' then
        if tg_op = 'INSERT' then
            new.sales := 0;
            new.rating := 5.0;
            new.seller_verified := true;
        elsif tg_op = 'UPDATE' then
            new.seller_id := old.seller_id;
            new.seller_email := old.seller_email;
            new.seller_verified := old.seller_verified;
            new.sales := old.sales;
            new.rating := old.rating;
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_protect_product_integrity on public.products;
create trigger trg_protect_product_integrity
    before insert or update on public.products
    for each row execute function public.protect_product_integrity();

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
    total integer not null check (total >= 5000),
    items jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

alter table public.orders drop constraint if exists orders_items_chk;
alter table public.orders add constraint orders_items_chk
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) >= 1 and jsonb_array_length(items) <= 50);

alter table public.orders enable row level security;

drop policy if exists "Users can view own orders" on public.orders;
create policy "Users can view own orders"
    on public.orders for select
    using (auth.uid() = user_id);

drop policy if exists "Users can create own orders" on public.orders;
create policy "Users can create own orders"
    on public.orders for insert
    with check (auth.uid() = user_id);

-- 3B. Tabel Tautan File Produk Privat (Anti Bocor Sebelum Bayar — Terlindungi RLS)
-- Hanya pemilik produk (penjual) dan pembeli yang sudah memiliki pesanan (orders) yang dapat membaca file_url.
create table if not exists public.product_files (
    product_id uuid primary key references public.products(id) on delete cascade,
    seller_id uuid not null references auth.users(id) on delete cascade,
    file_url text not null,
    updated_at timestamptz not null default now()
);

alter table public.product_files drop constraint if exists product_files_url_chk;
alter table public.product_files add constraint product_files_url_chk
    check (file_url ~* '^https?://');

-- Migrasi otomatis: pindahkan tautan drive lama dari public.products ke public.product_files, lalu bersihkan public.products.drive
insert into public.product_files (product_id, seller_id, file_url)
select p.id, p.seller_id, p.drive
from public.products p
where p.drive is not null and p.drive ~* '^https?://'
on conflict (product_id) do nothing;

do $$
begin
    perform set_config('app.bypass_product_integrity', 'on', true);
    update public.products
    set drive = null
    where drive is not null;
end;
$$;

alter table public.product_files enable row level security;

drop policy if exists "Seller or buyer can view product file" on public.product_files;
create policy "Seller or buyer can view product file"
    on public.product_files for select
    using (
        auth.uid() = seller_id
        or exists (
            select 1
            from public.orders o
            where o.user_id = auth.uid()
              and exists (
                  select 1
                  from jsonb_array_elements(o.items) elem
                  where elem->>'id' = product_files.product_id::text
              )
        )
    );

drop policy if exists "Verified sellers can insert own product file" on public.product_files;
create policy "Verified sellers can insert own product file"
    on public.product_files for insert
    with check (
        auth.uid() = seller_id
        and exists (
            select 1 from public.products p
            where p.id = product_files.product_id and p.seller_id = auth.uid()
        )
        and exists (
            select 1 from public.profiles pr
            where pr.id = auth.uid() and pr.seller_status = 'verified'
        )
    );

drop policy if exists "Sellers can update own product file" on public.product_files;
create policy "Sellers can update own product file"
    on public.product_files for update
    using (auth.uid() = seller_id)
    with check (auth.uid() = seller_id);

drop policy if exists "Sellers can delete own product file" on public.product_files;
create policy "Sellers can delete own product file"
    on public.product_files for delete
    using (auth.uid() = seller_id);

-- 3C. Tabel Rating & Ulasan Pembeli Terverifikasi (Hanya Pembeli yang Sudah Membeli)
create table if not exists public.product_reviews (
    id uuid primary key default gen_random_uuid(),
    product_id uuid not null references public.products(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    user_name text not null,
    rating integer not null check (rating >= 1 and rating <= 5),
    comment text not null default '' check (char_length(comment) <= 1000),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (product_id, user_id)
);

create index if not exists idx_product_reviews_product_id on public.product_reviews(product_id);

-- Trigger otomatis memperbarui rata-rata rating di tabel public.products setiap ada ulasan baru/ubah/hapus
create or replace function public.sync_product_rating()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    target_product_id uuid;
    avg_rating numeric(2,1);
begin
    target_product_id := coalesce(new.product_id, old.product_id);
    select coalesce(round(avg(rating)::numeric, 1), 5.0)
      into avg_rating
      from public.product_reviews
     where product_id = target_product_id;

    perform set_config('app.bypass_product_integrity', 'on', true);
    update public.products
       set rating = avg_rating
     where id = target_product_id;

    return coalesce(new, old);
end;
$$;

drop trigger if exists trg_sync_product_rating on public.product_reviews;
create trigger trg_sync_product_rating
    after insert or update or delete on public.product_reviews
    for each row execute function public.sync_product_rating();

alter table public.product_reviews enable row level security;

drop policy if exists "Anyone can view product reviews" on public.product_reviews;
create policy "Anyone can view product reviews"
    on public.product_reviews for select
    using (true);

drop policy if exists "Verified buyers can insert product reviews" on public.product_reviews;
create policy "Verified buyers can insert product reviews"
    on public.product_reviews for insert
    with check (
        auth.uid() = user_id
        and not exists (
            select 1 from public.products p
            where p.id = product_reviews.product_id and p.seller_id = auth.uid()
        )
        and exists (
            select 1
            from public.orders o
            where o.user_id = auth.uid()
              and exists (
                  select 1
                  from jsonb_array_elements(o.items) elem
                  where elem->>'id' = product_reviews.product_id::text
              )
        )
    );

drop policy if exists "Buyers can update own reviews" on public.product_reviews;
create policy "Buyers can update own reviews"
    on public.product_reviews for update
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "Buyers can delete own reviews" on public.product_reviews;
create policy "Buyers can delete own reviews"
    on public.product_reviews for delete
    using (auth.uid() = user_id);

-- 4. Fungsi RPC untuk menambah jumlah terjual saat checkout berhasil
create or replace function public.increment_product_sales(product_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is null then
        raise exception 'Unauthorized';
    end if;
    perform set_config('app.bypass_product_integrity', 'on', true);
    update public.products
    set sales = coalesce(sales, 0) + 1
    where id = any(product_ids);
end;
$$;

revoke all on function public.increment_product_sales(uuid[]) from public;
grant execute on function public.increment_product_sales(uuid[]) to authenticated;

-- 5. Storage Bucket Publik dengan Batasan MIME & Folder Isolation per User
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'product-covers',
    'product-covers',
    true,
    2097152,
    array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
    public = true,
    file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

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
        and (storage.foldername(name))[1] = auth.uid()::text
    );

drop policy if exists "Users can update own product covers" on storage.objects;
create policy "Users can update own product covers"
    on storage.objects for update
    using (
        bucket_id = 'product-covers'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

drop policy if exists "Users can delete own product covers" on storage.objects;
create policy "Users can delete own product covers"
    on storage.objects for delete
    using (
        bucket_id = 'product-covers'
        and (storage.foldername(name))[1] = auth.uid()::text
    );
