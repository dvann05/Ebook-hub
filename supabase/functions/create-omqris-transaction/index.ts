import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROJECT_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
const ALLOWED_ORIGINS = new Set([
  "https://ebookhub.my.id", "https://www.ebookhub.my.id",
  "http://localhost:3000", "http://localhost:5500", "http://127.0.0.1:5500",
]);
function cors(req: Request) {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://ebookhub.my.id",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}
function reply(req: Request, data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors(req) });
}
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
Deno.serve(async (req: Request) => {
  if (req.method === "GET") {
    return reply(req, {
      ok: true,
      provider: "OmQris",
      api_key_configured: Boolean(Deno.env.get("OMQRIS_API_KEY")),
      api_secret_configured: Boolean(Deno.env.get("OMQRIS_API_SECRET")),
      service_role_configured: Boolean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")),
    });
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed." }, 405);
  try {
    const apiKey = Deno.env.get("OMQRIS_API_KEY") || "";
    const apiSecret = Deno.env.get("OMQRIS_API_SECRET") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!apiKey || !apiSecret) return reply(req, { error: "Kredensial OmQris belum dikonfigurasi di Supabase Secrets." }, 500);
    if (!anonKey || !serviceKey) return reply(req, { error: "Konfigurasi Supabase belum lengkap." }, 500);

    const auth = req.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ")) return reply(req, { error: "Autentikasi diperlukan." }, 401);
    const userClient = createClient(PROJECT_URL, anonKey, { global: { headers: { Authorization: auth } } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return reply(req, { error: "Sesi tidak valid. Silakan login ulang." }, 401);
    const user = authData.user;

    const body = await req.json();
    const ids: string[] = Array.isArray(body.product_ids)
      ? [...new Set(body.product_ids.map((v: unknown) => String(v)).filter(Boolean))]
      : [];
    if (!ids.length || ids.length > 50) return reply(req, { error: "Keranjang kosong atau melebihi batas 50 item." }, 400);

    const admin = createClient(PROJECT_URL, serviceKey);
    const { data: products, error: productError } = await admin.from("products")
      .select("id,title,price,image,type,format,seller_id,sales")
      .in("id", ids);
    if (productError || !products || products.length !== ids.length) {
      return reply(req, { error: "Produk tidak ditemukan di katalog." }, 404);
    }
    const own = products.find((p: any) => p.seller_id === user.id);
    if (own) return reply(req, { error: `Anda tidak dapat membeli produk toko sendiri (${own.title}).` }, 400);

    const subtotal = products.reduce((sum: number, p: any) => sum + Number(p.price || 0), 0);
    if (!Number.isSafeInteger(subtotal) || subtotal < 100) return reply(req, { error: "Total pembayaran minimum OmQris adalah Rp100." }, 400);
    const couponCode = String(body.coupon_code || "").trim().toUpperCase();
    let discount = 0;
    let appliedCoupon: string | null = null;
    if (couponCode) {
      const { data: coupon, error } = await admin.rpc("validate_coupon", { p_code: couponCode, p_subtotal: subtotal });
      if (error || !coupon?.valid) return reply(req, { error: coupon?.message || "Kode promo tidak valid." }, 400);
      discount = Number(coupon.discount_amount || 0);
      appliedCoupon = String(coupon.code || couponCode);
    }
    const amount = Math.max(0, subtotal - discount);
    if (!Number.isSafeInteger(amount) || amount < 100) return reply(req, { error: "Total setelah diskon harus minimal Rp100 untuk pembayaran QRIS." }, 400);

    const orderId = `EH-${Date.now()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const name = user.user_metadata?.name || user.user_metadata?.full_name || (user.email || "Pembeli").split("@")[0];
    const items = products.map((p: any) => ({
      id: p.id, title: p.title, price: Number(p.price || 0), image: p.image,
      type: p.type || p.format || "Produk Digital", seller_id: p.seller_id,
    }));
    const { error: insertError } = await admin.from("orders").insert({
      id: orderId, user_id: user.id, user_email: user.email || "", user_name: name,
      payment_method: "QRIS OmQris", status: "pending", subtotal,
      discount_amount: discount, service_fee: 0, coupon_code: appliedCoupon,
      total: amount, items,
    });
    if (insertError) throw new Error(insertError.message);

    const webhookUrl = `${PROJECT_URL}/functions/v1/omqris-webhook`;
    const signature = await sha256Hex(apiKey + apiSecret);
    const response = await fetch("https://omqris.id/api/v1/transactions", {
      method: "POST",
      headers: {
        "X-Api-Key": apiKey,
        "X-Signature": signature,
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify({
        amount,
        item: items.map((item: any) => item.title).join(", ").slice(0, 255),
        merchant_ref: orderId,
        webhook_url: webhookUrl,
        expire_minutes: 30,
      }),
      signal: AbortSignal.timeout(20000),
    });
    const raw = await response.json().catch(() => ({}));
    const invoice = raw?.data && typeof raw.data === "object" ? raw.data : raw;
    if (!response.ok || raw?.ok === false) {
      await admin.from("orders").update({ status: "cancelled" }).eq("id", orderId).eq("status", "pending");
      return reply(req, {
        error: invoice?.message || raw?.message || `OmQris menolak pembuatan invoice (HTTP ${response.status}).`,
        provider_code: raw?.code || null,
      }, 502);
    }

    const invoiceNo = String(invoice?.invoice_no || "").trim();
    const invoiceUrl = String(invoice?.invoice_url || "").trim();
    const returnedRef = String(invoice?.merchant_ref || orderId).trim();
    const baseAmount = Number(invoice?.base_amount ?? amount);
    const totalAmount = Number(invoice?.total_amount);
    if (!invoiceNo || !invoiceUrl || returnedRef !== orderId ||
        !Number.isSafeInteger(baseAmount) || baseAmount !== amount ||
        !Number.isSafeInteger(totalAmount) || totalAmount < baseAmount ||
        !/^https:\/\/omqris\.id\//i.test(invoiceUrl)) {
      await admin.from("orders").update({ status: "cancelled" }).eq("id", orderId).eq("status", "pending");
      return reply(req, { error: "Respons invoice OmQris tidak valid atau tidak cocok dengan pesanan." }, 502);
    }

    const { error: updateError } = await admin.from("orders").update({
      omqris_invoice_no: invoiceNo,
      omqris_total_amount: totalAmount,
      omqris_expires_at: invoice?.expired_at || null,
      omqris_payment_url: invoiceUrl,
      service_fee: totalAmount - baseAmount,
    }).eq("id", orderId).eq("status", "pending");
    if (updateError) throw new Error(updateError.message);

    return reply(req, {
      order_id: orderId,
      invoice_no: invoiceNo,
      status: "pending",
      amount: baseAmount,
      total_amount: totalAmount,
      expires_at: invoice?.expired_at || null,
      payment_url: invoiceUrl,
      qr_image_url: invoice?.qr_image_url || null,
      qr_framed_url: invoice?.qr_framed_url || null,
    });
  } catch (error) {
    console.error("OmQris create transaction error:", error);
    return reply(req, { error: error instanceof Error ? error.message : "Terjadi kesalahan server." }, 500);
  }
});