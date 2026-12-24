import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c] ?? c);
}

async function sendBuyerEmail(apiKey: string, to: string, name: string, orderId: string) {
  if (!apiKey || !to) return;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;color:#222">
    <h2>Pembayaran EbookHub berhasil</h2>
    <p>Halo ${escapeHtml(name)}, pembayaran pesanan <b>#${escapeHtml(orderId)}</b> sudah diterima.</p>
    <p>Produk digital dapat diakses melalui halaman akun kamu.</p>
    <p><a href="https://ebookhub.my.id/" style="display:inline-block;padding:12px 18px;background:#14532d;color:#fff;text-decoration:none;border-radius:8px">Buka EbookHub</a></p>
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
  } catch (e) { console.error("Buyer email failed", e); }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const suppliedKey = req.headers.get("x-internal-key") ?? "";
  if (!serviceKey || suppliedKey.length !== serviceKey.length ||
      !crypto.subtle || !constantTimeEqual(suppliedKey, serviceKey)) {
    return json({ error: "Unauthorized" }, 401);
  }

  const apiKey = Deno.env.get("APIQRIS_API_KEY") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "https://ktjzruzychqraqttcsbv.supabase.co";
  if (!apiKey) return json({ error: "APIQRIS_API_KEY belum tersedia di Edge Function secrets" }, 500);

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: orders, error } = await admin.from("orders")
    .select("id,status,total,items,coupon_code,user_email,user_name,apiqris_invoice_id,apiqris_total_amount")
    .in("status", ["pending", "expired"])
    .eq("payment_method", "QRIS APIQris")
    .not("apiqris_invoice_id", "is", null)
    .gte("created_at", new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString())
    .order("created_at", { ascending: true })
    .limit(50);

  if (error) return json({ error: error.message }, 500);

  const result = { checked: 0, paid: [] as string[], expired: [] as string[], cancelled: [] as string[], errors: [] as string[] };

  for (const order of orders ?? []) {
    result.checked++;
    try {
      const response = await fetch(`https://app.apiqris.com/v1/invoices/${encodeURIComponent(order.apiqris_invoice_id)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(12000),
      });
      const raw = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`APIQris HTTP ${response.status}: ${raw?.error?.message ?? raw?.message ?? "unknown error"}`);
      // APIQris documents both id (provider invoice ID) and order_id (merchant order ID).
      // Some invoice-detail responses may omit order_id; the stored provider invoice ID
      // remains the mandatory association key in that case.
      const invoice = raw?.data?.invoice ?? raw?.data ?? raw?.invoice ?? raw;
      const providerInvoiceId = String(invoice?.id ?? "").trim();
      const storedInvoiceId = String(order.apiqris_invoice_id ?? "").trim();
      if (!providerInvoiceId || providerInvoiceId !== storedInvoiceId) {
        console.error("APIQris invoice identity mismatch", {
          order_id: String(order.id),
          stored_invoice_id: storedInvoiceId,
          returned_invoice_id: providerInvoiceId || null,
          response_keys: raw && typeof raw === "object" ? Object.keys(raw) : [],
          data_keys: raw?.data && typeof raw.data === "object" ? Object.keys(raw.data) : [],
        });
        throw new Error("ID invoice APIQris tidak cocok dengan invoice pesanan");
      }

      const providerOrderId = String(invoice?.order_id ?? "").trim();
      if (providerOrderId && providerOrderId !== String(order.id)) {
        console.error("APIQris merchant order_id mismatch", {
          order_id: String(order.id),
          returned_order_id: providerOrderId,
          invoice_id: providerInvoiceId,
        });
        throw new Error("order_id invoice berbeda dari pesanan merchant");
      }
      if (!providerOrderId) {
        console.warn("APIQris detail response omitted order_id; association verified by exact invoice ID", {
          order_id: String(order.id),
          invoice_id: providerInvoiceId,
        });
      }

      const status = String(invoice?.status ?? "").toLowerCase();

      if (status === "paid") {
        const amount = Number(invoice.amount);
        const totalAmount = Number(invoice.total_amount);
        if (!Number.isSafeInteger(amount) || amount !== Number(order.total)) throw new Error("Nominal dasar invoice tidak cocok dengan total pesanan");
        const uniqueCode = Number(invoice.unique_code);
        if (!Number.isSafeInteger(uniqueCode) || uniqueCode < 0 ||
            !Number.isSafeInteger(totalAmount) ||
            totalAmount !== Number(order.apiqris_total_amount) ||
            totalAmount !== amount + uniqueCode) {
          throw new Error("Total atau kode unik invoice tidak cocok dengan data pesanan");
        }

        const { data: changed, error: updateError } = await admin.from("orders")
          .update({
            status: "paid",
            paid_at: invoice.paid_at ?? new Date().toISOString(),
            apiqris_invoice_id: String(invoice.id),
            apiqris_total_amount: totalAmount,
          })
          .eq("id", order.id).in("status", ["pending", "expired"]).select("id");
        if (updateError) throw updateError;
        if (!changed?.length) continue;

        const items = Array.isArray(order.items) ? order.items : [];
        for (const item of items) {
          if (!item?.id) continue;
          const { data: product } = await admin.from("products").select("sales").eq("id", item.id).maybeSingle();
          if (product) {
            const { error: salesError } = await admin.from("products")
              .update({ sales: Number(product.sales ?? 0) + 1 }).eq("id", item.id);
            if (salesError) console.error("Product sales update failed", item.id, salesError.message);
          }
        }
        if (order.coupon_code) {
          const { error: couponError } = await admin.rpc("consume_coupon", { p_code: order.coupon_code });
          if (couponError) console.error("Coupon usage update failed", couponError.message);
        }
        await sendBuyerEmail(Deno.env.get("RESEND_API_KEY") ?? "", String(order.user_email ?? ""), String(order.user_name ?? "Pembeli"), String(order.id));
        result.paid.push(String(order.id));
      } else if (status === "expired" || status === "cancelled") {
        const { error: statusError } = await admin.from("orders")
          .update({ status }).eq("id", order.id).eq("status", "pending");
        if (statusError) throw statusError;
        (status === "expired" ? result.expired : result.cancelled).push(String(order.id));
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("APIQris poll failed", order.id, message);
      result.errors.push(`${order.id}: ${message}`);
    }
  }

  return json({ ok: true, ...result });
});

function constantTimeEqual(a: string, b: string) {
  let diff = 0;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0 && a.length === b.length;
}
