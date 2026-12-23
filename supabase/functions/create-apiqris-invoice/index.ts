import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROJECT_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
const ALLOWED_ORIGINS = new Set(["https://ebookhub.my.id","https://www.ebookhub.my.id","http://localhost:3000","http://localhost:5500","http://127.0.0.1:5500"]);
function cors(req: Request) {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://ebookhub.my.id",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json"
  };
}
function reply(req: Request, data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors(req) });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed." }, 405);
  try {
    const apiKey = Deno.env.get("APIQRIS_API_KEY") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!apiKey) return reply(req, { error: "APIQRIS_API_KEY belum disetel di Supabase." }, 500);
    const auth = req.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ")) return reply(req, { error: "Autentikasi diperlukan." }, 401);
    const userClient = createClient(PROJECT_URL, anonKey, { global: { headers: { Authorization: auth } } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return reply(req, { error: "Sesi tidak valid. Silakan login ulang." }, 401);
    const user = authData.user;
    const body = await req.json();
    const ids: string[] = Array.isArray(body.product_ids) ? [...new Set(body.product_ids.map((v: unknown) => String(v)).filter(Boolean))] : [];
    if (!ids.length || ids.length > 50) return reply(req, { error: "Keranjang kosong atau melebihi batas 50 item." }, 400);
    const redirectCandidate = String(body.redirect_url || "https://ebookhub.my.id/");
    let redirectUrl: URL;
    try { redirectUrl = new URL(redirectCandidate); } catch { return reply(req, { error: "redirect_url tidak valid." }, 400); }
    if (redirectUrl.protocol !== "https:" || !["ebookhub.my.id","www.ebookhub.my.id"].includes(redirectUrl.hostname)) {
      return reply(req, { error: "redirect_url harus menggunakan domain resmi EbookHub." }, 400);
    }
    const admin = createClient(PROJECT_URL, serviceKey);
    const { data: products, error: productError } = await admin.from("products")
      .select("id,title,price,image,type,format,seller_id,sales").in("id", ids);
    if (productError || !products || products.length !== ids.length) return reply(req, { error: "Produk tidak ditemukan di katalog." }, 404);
    const own = products.find((p: any) => p.seller_id === user.id);
    if (own) return reply(req, { error: `Anda tidak dapat membeli produk toko sendiri (${own.title}).` }, 400);
    const subtotal = products.reduce((sum: number, p: any) => sum + Number(p.price || 0), 0);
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
    if (amount === 0) return reply(req, { error: "Total Rp0 harus diproses melalui checkout kupon 100%, bukan APIQris." }, 400);
    if (!Number.isSafeInteger(amount) || amount < 1000) return reply(req, { error: "Total pembayaran minimum APIQris adalah Rp1.000." }, 400);
    const orderId = `EH-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const name = user.user_metadata?.name || user.user_metadata?.full_name || (user.email || "Pembeli").split("@")[0];
    const items = products.map((p: any) => ({
      id: p.id, title: p.title, price: Number(p.price || 0), image: p.image,
      type: p.type || p.format || "Produk Digital", seller_id: p.seller_id
    }));
    const { error: insertError } = await admin.from("orders").insert({
      id: orderId, user_id: user.id, user_email: user.email || "", user_name: name,
      payment_method: "QRIS APIQris", status: "pending", subtotal,
      discount_amount: discount, service_fee: 0, coupon_code: appliedCoupon,
      total: amount, items
    });
    if (insertError) throw new Error(insertError.message);
    const callbackUrl = `${PROJECT_URL}/functions/v1/apiqris-webhook`;
    const invoiceResponse = await fetch("https://app.apiqris.com/v1/invoices", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        amount, order_id: orderId, callback_url: callbackUrl,
        redirect_url: redirectUrl.toString(),
        description: `Pembelian EbookHub ${orderId}`,
        expired_minutes: 30
      })
    });
    const invoiceBody = await invoiceResponse.json().catch(() => ({}));
    if (!invoiceResponse.ok) {
      await admin.from("orders").delete().eq("id", orderId).eq("status", "pending");
      return reply(req, { error: invoiceBody.message || invoiceBody.error || "APIQris gagal membuat invoice.", provider_status: invoiceResponse.status }, 502);
    }
    const invoice = invoiceBody.data || invoiceBody.invoice || invoiceBody;
    const invoiceId = String(invoice.id || invoice.qris?.id || "");
    if (!invoiceId) {
      await admin.from("orders").delete().eq("id", orderId).eq("status", "pending");
      return reply(req, { error: "Respons APIQris tidak memuat ID invoice.", provider_response: invoiceBody }, 502);
    }
    const totalAmount = Number(invoice.total_amount ?? invoice.amount ?? amount);
    const expiresAt = invoice.expires_at || null;
    const { error: updateError } = await admin.from("orders").update({
      apiqris_invoice_id: invoiceId,
      apiqris_total_amount: totalAmount,
      apiqris_expires_at: expiresAt
    }).eq("id", orderId);
    if (updateError) throw new Error(updateError.message);
    return reply(req, {
      order_id: orderId, invoice_id: invoiceId, status: "pending",
      amount, total_amount: totalAmount, expires_at: expiresAt,
      payment_url: `https://app.apiqris.com/pay/${encodeURIComponent(invoiceId)}`
    });
  } catch (error) {
    return reply(req, { error: error instanceof Error ? error.message : "Terjadi kesalahan server." }, 500);
  }
});
