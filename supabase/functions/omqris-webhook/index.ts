import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c] ?? c);
}
async function verifySignature(rawBody: string, header: string, secret: string): Promise<boolean> {
  if (!header.startsWith("sha256=")) return false;
  const received = header.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(received)) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const expected = Array.from(digest).map((b) => b.toString(16).padStart(2, "0")).join("");
  return safeEqual(expected, received);
}
async function sendBuyerEmail(apiKey: string, to: string, name: string, orderId: string) {
  if (!apiKey || !to) return;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;color:#222">
    <h2>Pembayaran EbookHub berhasil</h2>
    <p>Halo ${escapeHtml(name)}, pembayaran pesanan <b>#${escapeHtml(orderId)}</b> sudah diterima.</p>
    <p>Produk digital dapat diakses melalui halaman akun kamu.</p>
    <p><a href="https://ebookhub.my.id/" style="display:inline-block;padding:12px 18px;background:#14532d;color:#fff;text-decoration:none;border-radius:8px">Buka EbookHub</a></p>
    <p>Jika produk belum terlihat, buka menu Akun Saya dan periksa riwayat pesanan.</p>
  </div>`;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: Deno.env.get("OTP_FROM_EMAIL") ?? "EbookHub <noreply@ebookhub.my.id>",
        to: [to], subject: `Pembayaran Berhasil #${orderId} — EbookHub`, html,
      }),
    });
  } catch (error) {
    console.error("Buyer email failed:", error);
  }
}
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const apiSecret = Deno.env.get("OMQRIS_API_SECRET") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!apiSecret || !supabaseUrl || !serviceKey) return json({ error: "Webhook belum dikonfigurasi." }, 500);

    const rawBody = await req.text();
    const signature = req.headers.get("X-OmQris-Signature") ?? "";
    if (!await verifySignature(rawBody, signature, apiSecret)) return json({ error: "Invalid webhook signature." }, 401);

    const payload = JSON.parse(rawBody);
    const headerEvent = String(req.headers.get("X-OmQris-Event") ?? "").trim();
    const bodyEvent = String(payload.event ?? "").trim();
    if (headerEvent && bodyEvent && headerEvent !== bodyEvent) return json({ error: "Event header does not match payload." }, 400);
    const event = bodyEvent || headerEvent;
    if (!["payment.sukses", "payment.failed", "payment.expired"].includes(event)) {
      return json({ ok: true, ignored: event || "unknown" });
    }

    const orderId = String(payload.merchant_ref ?? "").trim();
    const invoiceNo = String(payload.invoice_no ?? "").trim();
    if (!orderId || !invoiceNo) return json({ error: "merchant_ref atau invoice_no tidak ada." }, 400);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: order, error: orderError } = await admin.from("orders")
      .select("id,status,total,items,coupon_code,user_email,user_name,omqris_invoice_no,omqris_total_amount")
      .eq("id", orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order) return json({ error: "Pesanan tidak ditemukan." }, 404);
    if (String(order.omqris_invoice_no ?? "") !== invoiceNo) return json({ error: "Invoice tidak cocok dengan pesanan." }, 400);

    if (order.status === "paid") return json({ ok: true, status: "paid", order_id: orderId, idempotent: true });

    if (event === "payment.sukses") {
      const baseAmount = Number(payload.base_amount);
      const totalAmount = Number(payload.total_amount);
      if (String(payload.status ?? "").toLowerCase() !== "sukses") return json({ error: "Status transaksi bukan sukses." }, 400);
      if (!Number.isSafeInteger(baseAmount) || baseAmount !== Number(order.total)) return json({ error: "Nominal dasar tidak cocok." }, 400);
      if (!Number.isSafeInteger(totalAmount) || totalAmount !== Number(order.omqris_total_amount)) {
        return json({ error: "Total invoice tidak cocok dengan catatan pesanan." }, 400);
      }
      const fee = Number(payload.fee ?? 0);
      const mdr = Number(payload.mdr_amount ?? 0);
      const expectedTotal = baseAmount + fee + (String(payload.mdr_bearer ?? "merchant") === "customer" ? mdr : 0);
      if (!Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(mdr) || mdr < 0 || totalAmount !== expectedTotal) {
        return json({ error: "Rincian fee invoice tidak valid." }, 400);
      }

      const { data: changed, error: updateError } = await admin.from("orders").update({
        status: "paid",
        paid_at: payload.paid_at || new Date().toISOString(),
      }).eq("id", orderId).in("status", ["pending", "expired"]).select("id");
      if (updateError) throw updateError;
      if (!changed?.length) return json({ ok: true, status: order.status, idempotent: true });

      for (const item of Array.isArray(order.items) ? order.items : []) {
        if (!item?.id) continue;
        const { data: product } = await admin.from("products").select("sales").eq("id", item.id).maybeSingle();
        if (product) {
          const { error: salesError } = await admin.from("products")
            .update({ sales: Number(product.sales ?? 0) + 1 }).eq("id", item.id);
          if (salesError) console.error("Product sales update failed:", item.id, salesError.message);
        }
      }
      if (order.coupon_code) {
        const { error: couponError } = await admin.rpc("consume_coupon", { p_code: order.coupon_code });
        if (couponError) console.error("Coupon usage update failed:", couponError.message);
      }
      await sendBuyerEmail(
        Deno.env.get("RESEND_API_KEY") ?? "",
        String(order.user_email ?? ""),
        String(order.user_name ?? "Pembeli"),
        orderId,
      );
      return json({ ok: true, order_id: orderId, status: "paid" });
    }

    const nextStatus = event === "payment.expired" ? "expired" : "cancelled";
    const { error: statusError } = await admin.from("orders").update({ status: nextStatus })
      .eq("id", orderId).eq("status", "pending");
    if (statusError) throw statusError;
    return json({ ok: true, order_id: orderId, status: nextStatus });
  } catch (error) {
    console.error("OmQris webhook error:", error);
    return json({ error: "Webhook processing failed." }, 500);
  }
});