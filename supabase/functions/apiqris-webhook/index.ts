import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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

async function verifySignature(rawBody: string, header: string, secret: string) {
  const parts = Object.fromEntries(header.split(",").map((part) => {
    const i = part.indexOf("=");
    return i < 0 ? [part, ""] : [part.slice(0, i).trim(), part.slice(i + 1).trim()];
  }));
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = new TextEncoder().encode(timestamp + "." + rawBody);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, signed));
  const expected = Array.from(digest).map((b) => b.toString(16).padStart(2, "0")).join("");
  return safeEqual(expected.toLowerCase(), signature.toLowerCase());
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
        to: [to],
        subject: `Pembayaran Berhasil #${orderId} — EbookHub`,
        html,
      }),
    });
  } catch {
    // Email failure must not block the payment acknowledgement.
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const webhookSecret = Deno.env.get("APIQRIS_WEBHOOK_SECRET") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!webhookSecret || !supabaseUrl || !serviceKey) {
      console.error("Missing APIQRIS_WEBHOOK_SECRET or Supabase service configuration");
      return json({ error: "Webhook belum dikonfigurasi." }, 500);
    }

    const rawBody = await req.text();
    const signatureHeader = req.headers.get("X-APIQris-Signature") ?? "";
    if (!await verifySignature(rawBody, signatureHeader, webhookSecret)) {
      return json({ error: "Invalid webhook signature." }, 401);
    }

    const payload = JSON.parse(rawBody);
    const headerEvent = String(req.headers.get("X-APIQris-Event") ?? "").trim();
    const bodyEvent = String(payload.event ?? "").trim();
    if (headerEvent && bodyEvent && headerEvent !== bodyEvent) {
      return json({ error: "Webhook event header does not match payload." }, 400);
    }
    const event = bodyEvent || headerEvent;
    if (event === "ping") return json({ ok: true, event: "ping" });

    if (!["invoice.paid", "invoice.expired", "invoice.cancelled"].includes(event)) {
      return json({ ok: true, ignored: event || "unknown" });
    }

    const suppliedOrderId = String(payload.order_id ?? "").trim();
    const invoiceId = String(payload.id ?? "").trim();
    if (!suppliedOrderId || suppliedOrderId.length > 64) {
      return json({ error: "Missing or invalid merchant order_id." }, 400);
    }
    if (!invoiceId) return json({ error: "Missing APIQris invoice ID." }, 400);

    const admin = createClient(supabaseUrl, serviceKey);
    const orderSelect = "id,status,total,items,coupon_code,user_email,user_name,apiqris_invoice_id,apiqris_total_amount";
    const { data: order, error: orderError } = await admin
      .from("orders")
      .select(orderSelect)
      .eq("id", suppliedOrderId)
      .maybeSingle();

    if (orderError) throw orderError;
    if (!order) return json({ error: "Merchant order_id not found." }, 404);
    if (String(order.id) !== suppliedOrderId) {
      return json({ error: "Merchant order_id does not match order record." }, 400);
    }
    if (invoiceId !== String(order.apiqris_invoice_id ?? "")) {
      return json({ error: "Invoice ID does not belong to this merchant order_id." }, 400);
    }

    const orderId = String(order.id);
    if (order.status === "paid") return json({ ok: true, status: "paid", order_id: orderId, idempotent: true });

    if (event === "invoice.paid") {
      const paidBaseAmount = Number(payload.amount);
      const totalAmount = Number(payload.total_amount);
      if (!Number.isSafeInteger(paidBaseAmount) || paidBaseAmount !== Number(order.total)) {
        return json({ error: "Payment amount does not match order total." }, 400);
      }
      const uniqueCode = Number(payload.unique_code);
      if (!Number.isSafeInteger(uniqueCode) || uniqueCode < 0 ||
          !Number.isSafeInteger(totalAmount) ||
          totalAmount !== Number(order.apiqris_total_amount) ||
          totalAmount !== paidBaseAmount + uniqueCode) {
        return json({ error: "Payment total or unique code does not match stored APIQris invoice." }, 400);
      }
      if (String(payload.status ?? "").toLowerCase() !== "paid") {
        return json({ error: "Invoice status is not paid." }, 400);
      }

      const { data: changed, error: updateError } = await admin
        .from("orders")
        .update({
          status: "paid",
          paid_at: payload.paid_at ?? new Date().toISOString(),
          apiqris_invoice_id: invoiceId,
          apiqris_total_amount: totalAmount,
        })
        .eq("id", orderId)
        .in("status", ["pending", "expired"])
        .select("id");

      if (updateError) throw updateError;
      if (!changed?.length) return json({ ok: true, status: "paid", idempotent: true });

      const items = Array.isArray(order.items) ? order.items : [];
      for (const item of items) {
        if (!item?.id) continue;
        const { data: product } = await admin
          .from("products")
          .select("sales")
          .eq("id", item.id)
          .maybeSingle();
        if (product) {
          await admin.from("products")
            .update({ sales: Number(product.sales ?? 0) + 1 })
            .eq("id", item.id);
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

    if (event === "invoice.expired" || event === "invoice.cancelled") {
      const nextStatus = event === "invoice.expired" ? "expired" : "cancelled";
      const { error: updateError } = await admin.from("orders")
        .update({
          status: nextStatus,
        })
        .eq("id", orderId)
        .eq("status", "pending");
      if (updateError) throw updateError;
      return json({ ok: true, order_id: orderId, status: nextStatus });
    }

    return json({ ok: true, ignored: event || "unknown" });
  } catch (error) {
    console.error("APIQris webhook error:", error);
    return json({ error: "Webhook processing failed." }, 500);
  }
});
