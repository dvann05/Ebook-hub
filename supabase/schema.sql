-- ============================================================================
-- EbookHub Marketplace — Hardened Supabase Schema, RLS & Storage Security
-- Aman dijalankan ulang (idempotent) di Supabase Dashboard -> SQL Editor
-- ============================================================================

-- ============================================================================
-- 0. Helper Function: Cek apakah user saat ini adalah Admin
-- ============================================================================
alter table if exists public.profiles add column if not exists role text not null default 'user';

create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
    select exists (
        select 1 from public.profiles
        where id = auth.uid() and role = 'admin'
    );
$$;

-- 1. Tabel Profil Pengguna & Verifikasi Penjual (Tanpa KTP)
create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    name text not null default '',
    email text not null default '',
    role text not null default 'user'
        check (role in ('user', 'admin')),
    seller_status text not null default 'unverified'
        check (seller_status in ('unverified', 'pending', 'verified', 'rejected')),
    store_name text,
    whatsapp text,
    store_category text,
    portfolio text,
    avatar_url text,
    bank_name text,
    bank_account text,
    bank_holder text,
    verification_submitted_at timestamptz,
    verified_at timestamptz,
    created_at timestamptz not null default now()
);

alter table public.profiles add column if not exists role text not null default 'user';
alter table public.profiles drop constraint if exists profiles_role_chk;
alter table public.profiles add constraint profiles_role_chk
    check (role in ('user', 'admin'));

alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles drop constraint if exists profiles_avatar_url_chk;
alter table public.profiles add constraint profiles_avatar_url_chk
    check (avatar_url is null or avatar_url = '' or avatar_url ~* '^(https?://|preset:[a-z0-9-]+$)');

alter table public.profiles drop constraint if exists profiles_portfolio_url_chk;
alter table public.profiles add constraint profiles_portfolio_url_chk
    check (portfolio is null or portfolio = '' or portfolio ~* '^https?://');

alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
    on public.profiles for select
    using ((select auth.uid()) = id or public.is_admin());

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
    on public.profiles for insert
    with check (
        (select auth.uid()) = id
        and role = 'user'
        and seller_status in ('unverified', 'pending')
        and verified_at is null
    );

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
    on public.profiles for update
    using ((select auth.uid()) = id or public.is_admin())
    with check ((select auth.uid()) = id or public.is_admin());

-- Trigger Anti Privilege-Escalation:
-- User biasa (authenticated) TIDAK BISA mengubah seller_status menjadi 'verified' atau mengubah role sendiri!
-- Admin (role = 'admin') boleh menyetujui/menolak seller_status lewat Dashboard Admin.
-- Perubahan role menjadi 'admin' HANYA bisa dilakukan lewat Supabase SQL Editor / service_role.
create or replace function public.protect_profile_verification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if coalesce(auth.role(), '') = 'authenticated' or (coalesce(auth.role(), '') <> 'service_role' and auth.uid() is not null) then
        if new.role is distinct from old.role then
            raise exception 'Perubahan role hanya diizinkan melalui Supabase SQL Editor.';
        end if;
        if not public.is_admin() then
            if new.seller_status is distinct from old.seller_status then
                if new.seller_status not in ('unverified', 'pending') then
                    raise exception 'Hanya admin yang berwenang menyetujui status penjual terverifikasi.';
                end if;
            end if;
            if new.verified_at is distinct from old.verified_at then
                new.verified_at := old.verified_at;
            end if;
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
    preview_url text,
    description text not null,
    published date not null default current_date,
    created_at timestamptz not null default now()
);

alter table public.products add column if not exists images jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists preview_url text;

alter table public.products drop constraint if exists products_preview_url_chk;
alter table public.products add constraint products_preview_url_chk
    check (preview_url is null or preview_url = '' or preview_url ~* '^https?://');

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
    if coalesce(auth.role(), '') = 'authenticated' or (coalesce(auth.role(), '') <> 'service_role' and auth.uid() is not null) then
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
        (select auth.uid()) = seller_id
        and exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.seller_status = 'verified'
        )
    );

drop policy if exists "Sellers can update own products" on public.products;
create policy "Sellers can update own products"
    on public.products for update
    using ((select auth.uid()) = seller_id)
    with check ((select auth.uid()) = seller_id);

drop policy if exists "Sellers can delete own products" on public.products;
create policy "Sellers can delete own products"
    on public.products for delete
    using ((select auth.uid()) = seller_id or public.is_admin());

-- Sembunyikan kolom sensitif (seller_email, drive) dari pembacaan publik REST API
revoke select on public.products from anon, authenticated;
grant select (
    id, slug, title, short_title, category, type, format,
    price, original_price, seller_id, seller, seller_verified,
    pages, size, rating, sales, image, images, preview_url,
    description, published, created_at
) on public.products to anon, authenticated;

-- 3. Tabel Pesanan / Pembelian (Siap Midtrans Snap & Webhook)
create table if not exists public.orders (
    id text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    user_email text not null,
    user_name text not null,
    payment_method text not null,
    status text not null default 'pending'
        check (status in ('pending', 'paid', 'expired', 'failed', 'cancelled')),
    subtotal integer not null default 0,
    discount_amount integer not null default 0,
    service_fee integer not null default 0,
    coupon_code text,
    total integer not null check (total >= 0),
    snap_token text,
    midtrans_order_id text,
    paid_at timestamptz,
    items jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

-- Migrasi kolom baru pada tabel orders yang sudah ada (order lama dianggap 'paid')
alter table public.orders add column if not exists status text not null default 'paid';
alter table public.orders alter column status set default 'pending';
alter table public.orders drop constraint if exists orders_status_chk;
alter table public.orders add constraint orders_status_chk
    check (status in ('pending', 'paid', 'expired', 'failed', 'cancelled'));

alter table public.orders add column if not exists subtotal integer not null default 0;
alter table public.orders add column if not exists discount_amount integer not null default 0;
alter table public.orders add column if not exists service_fee integer not null default 0;
alter table public.orders add column if not exists coupon_code text;
alter table public.orders add column if not exists snap_token text;
alter table public.orders add column if not exists midtrans_order_id text;
alter table public.orders add column if not exists paid_at timestamptz;
alter table public.orders drop constraint if exists orders_total_check;
alter table public.orders add constraint orders_total_check check (total >= 0);

alter table public.orders drop constraint if exists orders_items_chk;
alter table public.orders add constraint orders_items_chk
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) >= 1 and jsonb_array_length(items) <= 50);

-- Trigger Anti-Bypass Pembayaran:
-- User biasa (authenticated) TIDAK BOLEH langsung membuat atau mengubah order menjadi 'paid'!
-- Status 'paid' hanya boleh ditetapkan oleh Midtrans Webhook (service_role) atau Admin.
create or replace function public.protect_order_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if current_setting('app.bypass_order_status', true) = 'on' then
        return new;
    end if;
    if (coalesce(auth.role(), '') = 'authenticated' or (coalesce(auth.role(), '') <> 'service_role' and auth.uid() is not null)) and not public.is_admin() then
        if tg_op = 'INSERT' and new.status <> 'pending' then
            raise exception 'Status pembayaran hanya dapat diverifikasi oleh server Midtrans.';
        elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
            raise exception 'Anda tidak berwenang mengubah status pembayaran pesanan.';
        end if;
    end if;
    return new;
end;
$$;

-- RPC Pembeli Membatalkan Pesanan yang Masih Pending
create or replace function public.cancel_pending_order(p_order_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_updated integer := 0;
begin
    if auth.uid() is null then
        raise exception 'Unauthorized';
    end if;

    perform set_config('app.bypass_order_status', 'on', true);
    update public.orders
       set status = 'cancelled'
     where id = p_order_id
       and user_id = auth.uid()
       and status = 'pending';

    get diagnostics v_updated = row_count;
    if v_updated = 0 then
        raise exception 'Pesanan tidak ditemukan atau sudah tidak dapat dibatalkan.';
    end if;

    return true;
end;
$$;

revoke all on function public.cancel_pending_order(text) from public;
grant execute on function public.cancel_pending_order(text) to authenticated;

drop trigger if exists trg_protect_order_status on public.orders;
create trigger trg_protect_order_status
    before insert or update on public.orders
    for each row execute function public.protect_order_status();

alter table public.orders enable row level security;

drop policy if exists "Users can view own orders" on public.orders;
create policy "Users can view own orders"
    on public.orders for select
    using ((select auth.uid()) = user_id or public.is_admin());

drop policy if exists "Users can create own orders" on public.orders;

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
        (select auth.uid()) = seller_id
        or public.is_admin()
        or exists (
            select 1
            from public.orders o
            where o.user_id = (select auth.uid())
              and o.status = 'paid'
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
        (select auth.uid()) = seller_id
        and exists (
            select 1 from public.products p
            where p.id = product_files.product_id and p.seller_id = (select auth.uid())
        )
        and exists (
            select 1 from public.profiles pr
            where pr.id = (select auth.uid()) and pr.seller_status = 'verified'
        )
    );

drop policy if exists "Sellers can update own product file" on public.product_files;
create policy "Sellers can update own product file"
    on public.product_files for update
    using ((select auth.uid()) = seller_id)
    with check ((select auth.uid()) = seller_id);

drop policy if exists "Sellers can delete own product file" on public.product_files;
create policy "Sellers can delete own product file"
    on public.product_files for delete
    using ((select auth.uid()) = seller_id);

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
        (select auth.uid()) = user_id
        and not exists (
            select 1 from public.products p
            where p.id = product_reviews.product_id and p.seller_id = (select auth.uid())
        )
        and exists (
            select 1
            from public.orders o
            where o.user_id = (select auth.uid())
              and o.status = 'paid'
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
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

drop policy if exists "Buyers can delete own reviews" on public.product_reviews;
create policy "Buyers can delete own reviews"
    on public.product_reviews for delete
    using ((select auth.uid()) = user_id);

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

revoke all on function public.increment_product_sales(uuid[]) from public, anon, authenticated;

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
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

drop policy if exists "Users can update own product covers" on storage.objects;
create policy "Users can update own product covers"
    on storage.objects for update
    using (
        bucket_id = 'product-covers'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

drop policy if exists "Users can delete own product covers" on storage.objects;
create policy "Users can delete own product covers"
    on storage.objects for delete
    using (
        bucket_id = 'product-covers'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );


-- ============================================================================
-- 6. Tabel Wishlist / Simpan Produk
-- ============================================================================
create table if not exists public.wishlists (
    user_id uuid not null references auth.users(id) on delete cascade,
    product_id uuid not null references public.products(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (user_id, product_id)
);

create index if not exists idx_wishlists_user_id on public.wishlists(user_id);

alter table public.wishlists enable row level security;

drop policy if exists "Users can view own wishlists" on public.wishlists;
create policy "Users can view own wishlists"
    on public.wishlists for select
    using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own wishlists" on public.wishlists;
create policy "Users can insert own wishlists"
    on public.wishlists for insert
    with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own wishlists" on public.wishlists;
create policy "Users can delete own wishlists"
    on public.wishlists for delete
    using ((select auth.uid()) = user_id);

-- ============================================================================
-- 7. Tabel Kode Promo / Kupon Diskon & RPC Validasi
-- ============================================================================
create table if not exists public.coupons (
    id uuid primary key default gen_random_uuid(),
    code text not null unique,
    discount_type text not null check (discount_type in ('percent', 'fixed')),
    discount_value integer not null check (discount_value > 0),
    min_purchase integer not null default 0 check (min_purchase >= 0),
    max_discount integer not null default 0 check (max_discount >= 0),
    usage_limit integer not null default 0 check (usage_limit >= 0),
    used_count integer not null default 0 check (used_count >= 0),
    expires_at timestamptz,
    is_active boolean not null default true,
    created_at timestamptz not null default now()
);

alter table public.coupons enable row level security;

drop policy if exists "Admins can manage coupons" on public.coupons;
create policy "Admins can manage coupons"
    on public.coupons for all
    using (public.is_admin())
    with check (public.is_admin());

-- RPC Validasi Kupon (aman dipanggil pembeli tanpa membuka daftar seluruh kupon)
create or replace function public.validate_coupon(p_code text, p_subtotal integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_coupon public.coupons%rowtype;
    v_clean_code text;
    v_discount integer := 0;
begin
    v_clean_code := upper(trim(coalesce(p_code, '')));
    if v_clean_code = '' then
        return jsonb_build_object('valid', false, 'message', 'Masukkan kode promo terlebih dahulu.');
    end if;

    select * into v_coupon
    from public.coupons
    where upper(code) = v_clean_code
    limit 1;

    if not found or not v_coupon.is_active then
        return jsonb_build_object('valid', false, 'message', 'Kode promo tidak ditemukan atau sudah tidak aktif.');
    end if;

    if v_coupon.expires_at is not null and v_coupon.expires_at < now() then
        return jsonb_build_object('valid', false, 'message', 'Kode promo sudah kadaluarsa.');
    end if;

    if v_coupon.usage_limit > 0 and v_coupon.used_count >= v_coupon.usage_limit then
        return jsonb_build_object('valid', false, 'message', 'Kuota penggunaan kode promo sudah habis.');
    end if;

    if p_subtotal < v_coupon.min_purchase then
        return jsonb_build_object(
            'valid', false,
            'message', 'Minimal belanja untuk kode promo ini adalah Rp ' || to_char(v_coupon.min_purchase, 'FM999,999,999')
        );
    end if;

    if v_coupon.discount_type = 'percent' then
        v_discount := floor((p_subtotal::numeric * least(100, v_coupon.discount_value)) / 100);
        if v_coupon.max_discount > 0 then
            v_discount := least(v_discount, v_coupon.max_discount);
        end if;
    else
        v_discount := least(p_subtotal, v_coupon.discount_value);
    end if;

    return jsonb_build_object(
        'valid', true,
        'code', v_coupon.code,
        'discount_type', v_coupon.discount_type,
        'discount_value', v_coupon.discount_value,
        'discount_amount', greatest(0, v_discount),
        'final_subtotal', greatest(0, p_subtotal - v_discount),
        'message', 'Kode promo berhasil diterapkan!'
    );
end;
$$;

revoke all on function public.validate_coupon(text, integer) from public;
grant execute on function public.validate_coupon(text, integer) to anon, authenticated;

-- RPC Konsumsi Kupon Secara Atomik (Anti Race Condition Kuota — Khusus service_role / Edge Functions)
create or replace function public.consume_coupon(p_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_updated integer := 0;
begin
    update public.coupons
       set used_count = used_count + 1
     where upper(code) = upper(trim(coalesce(p_code, '')))
       and is_active = true
       and (expires_at is null or expires_at >= now())
       and (usage_limit = 0 or used_count < usage_limit);

    get diagnostics v_updated = row_count;
    return v_updated > 0;
end;
$$;

revoke all on function public.consume_coupon(text) from public, anon, authenticated;

-- ============================================================================
-- 8. Tabel Penarikan Dana Penjual (Payouts) & RPC Saldo Penjual
-- ============================================================================
create table if not exists public.payout_requests (
    id uuid primary key default gen_random_uuid(),
    seller_id uuid not null references auth.users(id) on delete cascade,
    seller_name text not null default '',
    amount integer not null check (amount >= 25000),
    bank_name text not null,
    bank_account text not null,
    bank_holder text not null,
    status text not null default 'pending'
        check (status in ('pending', 'paid', 'rejected', 'cancelled')),
    admin_note text,
    created_at timestamptz not null default now(),
    processed_at timestamptz
);

create index if not exists idx_payout_requests_seller_id on public.payout_requests(seller_id);

alter table public.payout_requests drop constraint if exists payout_requests_amount_check;
alter table public.payout_requests add constraint payout_requests_amount_check
    check (amount >= 25000);

alter table public.payout_requests drop constraint if exists payout_requests_status_check;
alter table public.payout_requests add constraint payout_requests_status_check
    check (status in ('pending', 'paid', 'rejected', 'cancelled'));

alter table public.payout_requests enable row level security;

drop policy if exists "Sellers can view own payouts" on public.payout_requests;
create policy "Sellers can view own payouts"
    on public.payout_requests for select
    using ((select auth.uid()) = seller_id or public.is_admin());

drop policy if exists "Admins can update payouts" on public.payout_requests;
create policy "Admins can update payouts"
    on public.payout_requests for update
    using (public.is_admin())
    with check (public.is_admin());

-- RPC Hitung Saldo Penjual (berdasarkan pesanan status = 'paid', potongan platform 5%)
create or replace function public.get_seller_balance()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_gross bigint := 0;
    v_fee_percent integer := 5;
    v_platform_fee bigint := 0;
    v_net bigint := 0;
    v_paid_out bigint := 0;
    v_pending bigint := 0;
    v_available bigint := 0;
    v_paid_orders integer := 0;
begin
    if v_uid is null then
        raise exception 'Unauthorized';
    end if;

    select
        coalesce(sum(greatest(0, coalesce((elem->>'price')::bigint, 0))), 0),
        count(*)
    into v_gross, v_paid_orders
    from public.orders o
    cross join lateral jsonb_array_elements(o.items) elem
    left join public.products p on p.id::text = elem->>'id'
    where o.status = 'paid'
      and coalesce(nullif(elem->>'seller_id', ''), p.seller_id::text) = v_uid::text;

    v_platform_fee := round((v_gross::numeric * v_fee_percent) / 100);
    v_net := greatest(0, v_gross - v_platform_fee);

    select
        coalesce(sum(case when status = 'paid' then amount else 0 end), 0),
        coalesce(sum(case when status = 'pending' then amount else 0 end), 0)
    into v_paid_out, v_pending
    from public.payout_requests
    where seller_id = v_uid;

    v_available := greatest(0, v_net - v_paid_out - v_pending);

    return jsonb_build_object(
        'gross_sales', v_gross,
        'platform_fee_percent', v_fee_percent,
        'platform_fee', v_platform_fee,
        'net_earnings', v_net,
        'total_paid_out', v_paid_out,
        'pending_payout', v_pending,
        'available_balance', v_available,
        'paid_items_count', v_paid_orders
    );
end;
$$;

revoke all on function public.get_seller_balance() from public;
grant execute on function public.get_seller_balance() to authenticated;

-- RPC Ajukan Penarikan Dana (Validasi Atomik Saldo & Rekening)
create or replace function public.request_seller_payout(p_amount integer)
returns public.payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_profile public.profiles%rowtype;
    v_balance jsonb;
    v_available bigint;
    v_req public.payout_requests%rowtype;
begin
    if v_uid is null then
        raise exception 'Unauthorized';
    end if;

    if p_amount is null or p_amount < 25000 then
        raise exception 'Minimal penarikan dana adalah Rp 25.000.';
    end if;

    -- Lock baris profil penjual agar pengecekan saldo & insert payout bersifat atomik (anti double-withdrawal)
    select * into v_profile from public.profiles where id = v_uid for update;
    if not found or v_profile.seller_status <> 'verified' then
        raise exception 'Hanya penjual terverifikasi yang dapat mengajukan penarikan dana.';
    end if;

    if coalesce(trim(v_profile.bank_name), '') = ''
        or coalesce(trim(v_profile.bank_account), '') = ''
        or coalesce(trim(v_profile.bank_holder), '') = '' then
        raise exception 'Lengkapi informasi rekening bank di profil toko Anda terlebih dahulu.';
    end if;

    v_balance := public.get_seller_balance();
    v_available := coalesce((v_balance->>'available_balance')::bigint, 0);

    if p_amount > v_available then
        raise exception 'Saldo tersedia tidak mencukupi (tersedia: Rp %).', to_char(v_available, 'FM999,999,999');
    end if;

    insert into public.payout_requests (
        seller_id,
        seller_name,
        amount,
        bank_name,
        bank_account,
        bank_holder,
        status
    ) values (
        v_uid,
        coalesce(nullif(trim(v_profile.store_name), ''), v_profile.name, v_profile.email),
        p_amount,
        v_profile.bank_name,
        v_profile.bank_account,
        v_profile.bank_holder,
        'pending'
    )
    returning * into v_req;

    return v_req;
end;
$$;

revoke all on function public.request_seller_payout(integer) from public;
grant execute on function public.request_seller_payout(integer) to authenticated;

-- RPC Batalkan Penarikan Dana yang Masih Pending oleh Penjual
create or replace function public.cancel_seller_payout(p_payout_id uuid)
returns public.payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_req public.payout_requests%rowtype;
begin
    if v_uid is null then
        raise exception 'Unauthorized';
    end if;

    update public.payout_requests
       set status = 'cancelled',
           admin_note = coalesce(nullif(trim(admin_note), ''), 'Dibatalkan oleh penjual'),
           processed_at = now()
     where id = p_payout_id
       and seller_id = v_uid
       and status = 'pending'
    returning * into v_req;

    if not found then
        raise exception 'Permintaan penarikan tidak ditemukan atau sudah diproses admin.';
    end if;

    return v_req;
end;
$$;

revoke all on function public.cancel_seller_payout(uuid) from public;
grant execute on function public.cancel_seller_payout(uuid) to authenticated;

-- RPC Riwayat Penjualan Lunas / Mutasi Saldo Penjual
create or replace function public.get_seller_sales_history(p_limit integer default 15)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_limit integer := greatest(1, least(coalesce(p_limit, 15), 50));
    v_result jsonb;
begin
    if v_uid is null then
        raise exception 'Unauthorized';
    end if;

    select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    into v_result
    from (
        select
            o.id as order_id,
            coalesce(o.paid_at, o.created_at) as paid_at,
            coalesce(elem->>'title', p.title, 'Produk Digital') as product_title,
            greatest(0, coalesce((elem->>'price')::bigint, 0)) as gross_amount,
            round((greatest(0, coalesce((elem->>'price')::bigint, 0))::numeric * 5) / 100)::bigint as platform_fee,
            greatest(
                0,
                greatest(0, coalesce((elem->>'price')::bigint, 0)) -
                round((greatest(0, coalesce((elem->>'price')::bigint, 0))::numeric * 5) / 100)::bigint
            ) as net_amount,
            coalesce(nullif(trim(o.user_name), ''), 'Pembeli') as buyer_name
        from public.orders o
        cross join lateral jsonb_array_elements(o.items) elem
        left join public.products p on p.id::text = elem->>'id'
        where o.status = 'paid'
          and coalesce(nullif(elem->>'seller_id', ''), p.seller_id::text) = v_uid::text
        order by coalesce(o.paid_at, o.created_at) desc
        limit v_limit
    ) t;

    return v_result;
end;
$$;

revoke all on function public.get_seller_sales_history(integer) from public;
grant execute on function public.get_seller_sales_history(integer) to authenticated;

-- ============================================================================
-- 9. RPC Profil Toko Publik Penjual (Hanya kolom aman, tanpa rekening/email/WA)
-- ============================================================================
create or replace function public.get_public_seller_profile(p_seller_id uuid)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
    v_profile record;
begin
    select
        id,
        name,
        store_name,
        store_category,
        portfolio,
        avatar_url,
        seller_status,
        verified_at,
        created_at
    into v_profile
    from public.profiles
    where id = p_seller_id
    limit 1;

    if not found then
        return null;
    end if;

    return jsonb_build_object(
        'id', v_profile.id,
        'name', v_profile.name,
        'store_name', coalesce(nullif(trim(v_profile.store_name), ''), v_profile.name),
        'store_category', coalesce(v_profile.store_category, 'Semua Kategori'),
        'portfolio', coalesce(v_profile.portfolio, ''),
        'avatar_url', coalesce(v_profile.avatar_url, ''),
        'seller_status', v_profile.seller_status,
        'verified_at', v_profile.verified_at,
        'created_at', v_profile.created_at
    );
end;
$$;

revoke all on function public.get_public_seller_profile(uuid) from public;
grant execute on function public.get_public_seller_profile(uuid) to anon, authenticated;

-- ============================================================================
-- 10. Tabel OTP Email Verifikasi Penjual (Hanya diakses Edge Function service_role)
-- ============================================================================
create table if not exists public.seller_otps (
    user_id uuid primary key references auth.users(id) on delete cascade,
    email text not null,
    code_hash text not null,
    attempts integer not null default 0,
    expires_at timestamptz not null,
    last_sent_at timestamptz not null default now(),
    verified_at timestamptz
);

alter table public.seller_otps enable row level security;

-- ============================================================================
-- 11. Tabel Notifikasi Pengumuman Admin untuk Semua Pengguna
-- ============================================================================
create table if not exists public.notifications (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    message text not null,
    type text not null default 'info'
        check (type in ('info', 'promo', 'update', 'warning')),
    target_audience text not null default 'all'
        check (target_audience in ('all', 'buyers', 'sellers')),
    link_url text,
    link_label text,
    is_active boolean not null default true,
    expires_at timestamptz,
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
);

alter table public.notifications drop constraint if exists notifications_title_len_chk;
alter table public.notifications add constraint notifications_title_len_chk
    check (char_length(trim(title)) between 1 and 140);

alter table public.notifications drop constraint if exists notifications_message_len_chk;
alter table public.notifications add constraint notifications_message_len_chk
    check (char_length(trim(message)) between 1 and 1000);

alter table public.notifications drop constraint if exists notifications_link_url_chk;
alter table public.notifications add constraint notifications_link_url_chk
    check (link_url is null or trim(link_url) = '' or trim(link_url) ~* '^(https?://|/|[a-z0-9_-]+\.html(#.*)?|#)');

create index if not exists idx_notifications_active_created
    on public.notifications (is_active, created_at desc);

alter table public.notifications enable row level security;

drop policy if exists "Public can view active notifications" on public.notifications;
create policy "Public can view active notifications"
    on public.notifications for select
    using (
        public.is_admin()
        or (
            is_active = true
            and (expires_at is null or expires_at > now())
        )
    );

drop policy if exists "Admin can insert notifications" on public.notifications;
create policy "Admin can insert notifications"
    on public.notifications for insert
    with check (public.is_admin());

drop policy if exists "Admin can update notifications" on public.notifications;
create policy "Admin can update notifications"
    on public.notifications for update
    using (public.is_admin())
    with check (public.is_admin());

drop policy if exists "Admin can delete notifications" on public.notifications;
create policy "Admin can delete notifications"
    on public.notifications for delete
    using (public.is_admin());

grant select on public.notifications to anon, authenticated;
grant insert, update, delete on public.notifications to authenticated;

-- ============================================================================
-- 12. Tabel Rate Limiting Form Hubungi Kami (Hanya diakses Edge Function service_role)
-- ============================================================================
create table if not exists public.contact_rate_limits (
    ip_hash text primary key,
    request_count integer not null default 1,
    window_start timestamptz not null default now()
);

alter table public.contact_rate_limits enable row level security;

-- ==========================================================================
-- 13. INDEX PERFORMA QUERY (CATALOG, TOKO, PESANAN, PAYOUT)
-- ==========================================================================
create index if not exists idx_products_created_at_desc on public.products (created_at desc);
create index if not exists idx_products_seller_id on public.products (seller_id);
create index if not exists idx_products_category_created on public.products (category, created_at desc);
create index if not exists idx_orders_user_created on public.orders (user_id, created_at desc);
create index if not exists idx_orders_status_created on public.orders (status, created_at desc);
create index if not exists idx_payout_requests_status_created on public.payout_requests (status, created_at desc);
