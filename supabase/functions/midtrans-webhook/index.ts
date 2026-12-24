import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

async function sha512Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-512", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatRupiah(amount: number): string {
  return "Rp " + Math.round(Number(amount || 0)).toLocaleString("id-ID");
}

async function sendResendEmail(
  resendApiKey: string,
  fromEmail: string,
  to: string,
  subject: string,
  html: string
) {
  if (!resendApiKey || !to) return;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [to],
        subject,
        html,
      }),
    });
  } catch {
    // Email notification failure must never break payment webhook
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const midtransServerKey = Deno.env.get("MIDTRANS_SERVER_KEY") ?? "";
    const midtransSignatureKey = Deno.env.get("MIDTRANS_SIGNATURE_KEY") ?? "";
    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const fromEmail = Deno.env.get("OTP_FROM_EMAIL") ?? "EbookHub <noreply@ebookhub.my.id>";

    if (!midtransServerKey) {
      return new Response(JSON.stringify({ error: "MIDTRANS_SERVER_KEY belum diatur." }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (!midtransSignatureKey) {
      return new Response(JSON.stringify({ error: "MIDTRANS_SIGNATURE_KEY belum diatur. Isi dengan Signature Secret Key dari dashboard Midtrans." }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const payload = await req.json();
    const orderId = String(payload.order_id || "");
    const statusCode = String(payload.status_code || "");
    const grossAmount = String(payload.gross_amount || "");
    const signatureKey = String(payload.signature_key || "");
    const transactionStatus = String(payload.transaction_status || "");
    const fraudStatus = String(payload.fraud_status || "");

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
      return new Response(JSON.stringify({ error: "Payload notifikasi tidak lengkap." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const expectedSig = await sha512Hex(`${orderId}${statusCode}${grossAmount}${midtransSignatureKey}`);
    if (!timingSafeEqual(expectedSig.toLowerCase(), signatureKey.toLowerCase())) {
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    let newStatus: "pending" | "paid" | "expired" | "failed" = "pending";
    if (transactionStatus === "capture") {
      newStatus = fraudStatus === "challenge" ? "pending" : "paid";
    } else if (transactionStatus === "settlement") {
      newStatus = "paid";
    } else if (transactionStatus === "pending") {
      newStatus = "pending";
    } else if (transactionStatus === "expire") {
      newStatus = "expired";
    } else if (
      transactionStatus === "deny" ||
      transactionStatus === "cancel" ||
      transactionStatus === "failure"
    ) {
      newStatus = "failed";
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const { data: order, error: fetchErr } = await adminClient
      .from("orders")
      .select("id, status, total, items, coupon_code, user_email, user_name")
      .eq("id", orderId)
      .maybeSingle();

    if (fetchErr || !order) {
      return new Response(JSON.stringify({ ok: true, note: "Order tidak ditemukan" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (newStatus === "paid" && Math.round(Number(grossAmount)) !== Math.round(Number(order.total || 0))) {
      return new Response(JSON.stringify({ error: "Nominal pembayaran tidak sesuai dengan total pesanan." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (order.status === "paid") {
      return new Response(JSON.stringify({ ok: true, status: "paid", idempotent: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const updateFields: Record<string, unknown> = {
      status: newStatus,
    };
    if (newStatus === "paid") {
      updateFields.paid_at = new Date().toISOString();
    }

    const updateQuery = adminClient
      .from("orders")
      .update(updateFields)
      .eq("id", orderId);

    const { data: updatedRows, error: updateErr } = newStatus === "paid"
      ? await updateQuery.neq("status", "paid").select("id")
      : await updateQuery.select("id");

    if (updateErr) {
      throw new Error(updateErr.message);
    }

    if (newStatus === "paid" && (!updatedRows || updatedRows.length === 0)) {
      return new Response(JSON.stringify({ ok: true, status: "paid", idempotent: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (newStatus === "paid") {
      const items = Array.isArray(order.items) ? order.items : [];
      const sellerMap = new Map<string, Array<{ title: string; price: number }>>();

      for (const item of items) {
        if (!item?.id) continue;
        const { data: prod } = await adminClient
          .from("products")
          .select("sales, seller_id, title, price")
          .eq("id", item.id)
          .maybeSingle();
        if (prod) {
          await adminClient
            .from("products")
            .update({ sales: Number(prod.sales || 0) + 1 })
            .eq("id", item.id);
        }

        const sellerId = String(item.seller_id || prod?.seller_id || "").trim();
        if (sellerId) {
          const list = sellerMap.get(sellerId) ?? [];
          list.push({
            title: String(item.title || prod?.title || "Produk Digital"),
            price: Number(item.price ?? prod?.price ?? 0),
          });
          sellerMap.set(sellerId, list);
        }
      }

      if (order.coupon_code) {
        const { error: consumeErr } = await adminClient.rpc("consume_coupon", {
          p_code: order.coupon_code,
        });
        if (consumeErr) {
          const { data: coupon } = await adminClient
            .from("coupons")
            .select("used_count")
            .eq("code", order.coupon_code)
            .maybeSingle();
          if (coupon) {
            await adminClient
              .from("coupons")
              .update({ used_count: Number(coupon.used_count || 0) + 1 })
              .eq("code", order.coupon_code);
          }
        }
      }

      // Kirim email notifikasi ke pembeli & penjual (non-blocking)
      if (resendApiKey) {
        try {
          const buyerEmail = String(order.user_email || "").trim();
          const buyerName = escapeHtml(String(order.user_name || buyerEmail.split("@")[0] || "Pembeli"));

          if (buyerEmail) {
            const itemsRows = items
              .map(
                (it: { title?: string; price?: number }) => `
                  <tr>
                    <td style="padding:10px 12px;color:#1c1917;border-bottom:1px solid #e5e0d5;">${escapeHtml(it.title || "Produk Digital")}</td>
                    <td style="padding:10px 12px;color:#1c1917;font-weight:600;text-align:right;border-bottom:1px solid #e5e0d5;white-space:nowrap;">${formatRupiah(Number(it.price || 0))}</td>
                  </tr>
                `
              )
              .join("");

            const buyerHtml = `
              <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:28px 20px;background:#faf8f5;color:#1c1917;">
                <div style="background:#ffffff;border:1px solid #e5e0d5;border-radius:14px;padding:28px 24px;">
                  <div style="display:inline-block;padding:5px 12px;border-radius:999px;background:#e7f6ef;color:#0f6b4a;font-size:12px;font-weight:700;margin-bottom:12px;">Pembayaran Berhasil</div>
                  <h1 style="font-size:20px;margin:0 0 8px;color:#1c1917;">Terima kasih atas pembelian Anda!</h1>
                  <p style="font-size:14px;line-height:1.65;color:#44403c;margin:0 0 18px;">
                    Halo <strong>${buyerName}</strong>, pesanan <strong>#${escapeHtml(orderId)}</strong> telah lunas. Produk digital Anda sudah siap diakses kapan saja di menu <strong>Akun Saya &rarr; Pembelian</strong>.
                  </p>
                  <table style="width:100%;border-collapse:collapse;font-size:13px;background:#faf8f5;border:1px solid #e5e0d5;border-radius:8px;margin-bottom:20px;">
                    ${itemsRows}
                    <tr>
                      <td style="padding:11px 12px;color:#1c1917;font-weight:700;">Total Dibayar</td>
                      <td style="padding:11px 12px;color:#14532d;font-weight:800;text-align:right;">${formatRupiah(Number(order.total || 0))}</td>
                    </tr>
                  </table>
                  <a href="https://ebookhub.my.id/" style="display:inline-block;padding:12px 22px;background:#14532d;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Buka Pesanan &amp; Akses File</a>
                  <p style="font-size:12px;color:#78716c;margin:18px 0 0;line-height:1.5;">
                    Ada kendala tautan file? Balas ke <a href="mailto:support.ebookhub@gmail.com" style="color:#14532d;">support.ebookhub@gmail.com</a> dengan menyertakan nomor pesanan Anda.
                  </p>
                </div>
                <p style="text-align:center;font-size:11px;color:#78716c;margin-top:16px;">&copy; 2026 EbookHub &middot; ebookhub.my.id</p>
              </div>
            `;

            await sendResendEmail(
              resendApiKey,
              fromEmail,
              buyerEmail,
              `Struk Pembelian #${orderId} — Produk Siap Diakses | EbookHub`,
              buyerHtml
            );
          }

          // Notifikasi ke masing-masing penjual
          for (const [sellerId, sellerItems] of sellerMap.entries()) {
            const { data: sellerAuth } = await adminClient.auth.admin.getUserById(sellerId);
            const sellerEmail = sellerAuth?.user?.email;
            if (!sellerEmail) continue;

            const grossSum = sellerItems.reduce((acc, s) => acc + s.price, 0);
            const netSum = Math.round(grossSum * 0.95);
            const listHtml = sellerItems
              .map(
                (s) => `
                  <tr>
                    <td style="padding:10px 12px;color:#1c1917;border-bottom:1px solid #e5e0d5;">${escapeHtml(s.title)}</td>
                    <td style="padding:10px 12px;color:#1c1917;font-weight:600;text-align:right;border-bottom:1px solid #e5e0d5;">${formatRupiah(s.price)}</td>
                  </tr>
                `
              )
              .join("");

            const sellerHtml = `
              <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:28px 20px;background:#faf8f5;color:#1c1917;">
                <div style="background:#ffffff;border:1px solid #e5e0d5;border-radius:14px;padding:28px 24px;">
                  <div style="display:inline-block;padding:5px 12px;border-radius:999px;background:#e7f6ef;color:#0f6b4a;font-size:12px;font-weight:700;margin-bottom:12px;">Penjualan Baru</div>
                  <h1 style="font-size:20px;margin:0 0 8px;color:#1c1917;">Selamat! Produk Anda Terjual</h1>
                  <p style="font-size:14px;line-height:1.65;color:#44403c;margin:0 0 18px;">
                    Pesanan <strong>#${escapeHtml(orderId)}</strong> dari <strong>${buyerName}</strong> telah lunas. Pendapatan bersih penjualan (95% setelah biaya platform 5%) tercatat pada ringkasan Keuangan Toko EbookHub. Dana ini merupakan saldo internal platform, bukan bukti transfer otomatis ke rekening bank. Pengajuan pencairan mengikuti proses penarikan yang tersedia di dashboard penjual.
                  </p>
                  <table style="width:100%;border-collapse:collapse;font-size:13px;background:#faf8f5;border:1px solid #e5e0d5;border-radius:8px;margin-bottom:20px;">
                    ${listHtml}
                    <tr>
                      <td style="padding:11px 12px;color:#1c1917;font-weight:700;">Bersih Diterima (95%)</td>
                      <td style="padding:11px 12px;color:#14532d;font-weight:800;text-align:right;">+${formatRupiah(netSum)}</td>
                    </tr>
                  </table>
                  <a href="https://ebookhub.my.id/seller.html" style="display:inline-block;padding:12px 22px;background:#14532d;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Lihat Saldo &amp; Mutasi Toko</a>
                </div>
                <p style="text-align:center;font-size:11px;color:#78716c;margin-top:16px;">&copy; 2026 EbookHub &middot; ebookhub.my.id</p>
              </div>
            `;

            await sendResendEmail(
              resendApiKey,
              fromEmail,
              sellerEmail,
              `Penjualan Baru +${formatRupiah(netSum)} (#${orderId}) — EbookHub`,
              sellerHtml
            );
          }
        } catch {
          // Abaikan error email agar webhook pembayaran tetap sukses 200 OK
        }
      }
    }

    return new Response(JSON.stringify({ ok: true, order_id: orderId, status: newStatus }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Webhook error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
