import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://ebookhub.my.id",
  "https://www.ebookhub.my.id",
  "http://localhost:3000",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://ebookhub.my.id";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function jsonRes(body: unknown, status = 200, corsHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatRupiah(amount: number): string {
  return "Rp " + Math.round(Number(amount || 0)).toLocaleString("id-ID");
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const respond = (body: unknown, status = 200) => jsonRes(body, status, corsHeaders);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return respond({ error: "Method Not Allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const fromEmail = Deno.env.get("OTP_FROM_EMAIL") ?? "EbookHub <noreply@ebookhub.my.id>";

    if (!resendApiKey) {
      return respond({ ok: false, skipped: true, reason: "RESEND_API_KEY belum diatur." });
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return respond({ error: "Autentikasi diperlukan." }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: callerData, error: callerErr } = await userClient.auth.getUser();
    if (callerErr || !callerData?.user) {
      return respond({ error: "Sesi tidak valid." }, 401);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Pastikan pemanggil adalah admin
    const { data: callerProfile } = await adminClient
      .from("profiles")
      .select("role")
      .eq("id", callerData.user.id)
      .maybeSingle();

    if (callerProfile?.role !== "admin") {
      return respond({ error: "Akses ditolak. Khusus admin." }, 403);
    }

    const body = await req.json();
    const payoutId = String(body.payout_id || "").trim();
    if (!payoutId) {
      return respond({ error: "payout_id wajib diisi." }, 400);
    }

    const { data: payout, error: payoutErr } = await adminClient
      .from("payout_requests")
      .select("*")
      .eq("id", payoutId)
      .maybeSingle();

    if (payoutErr || !payout) {
      return respond({ error: "Data payout tidak ditemukan." }, 404);
    }

    const { data: sellerAuth } = await adminClient.auth.admin.getUserById(payout.seller_id);
    const sellerEmail = sellerAuth?.user?.email;
    if (!sellerEmail) {
      return respond({ ok: false, skipped: true, reason: "Email penjual tidak ditemukan." });
    }

    const { data: sellerProf } = await adminClient
      .from("profiles")
      .select("store_name, name")
      .eq("id", payout.seller_id)
      .maybeSingle();

    const sellerName = escapeHtml(sellerProf?.store_name || sellerProf?.name || sellerEmail.split("@")[0]);
    const amountText = formatRupiah(Number(payout.amount || 0));
    const bankInfo = escapeHtml(`${payout.bank_name || "-"} · ${payout.bank_account || "-"} (${payout.bank_holder || "-"})`);
    const noteText = escapeHtml(String(payout.admin_note || "-"));
    const isPaid = payout.status === "paid";

    const subject = isPaid
      ? `Dana Penarikan ${amountText} Sudah Ditransfer — EbookHub`
      : `Permintaan Penarikan ${amountText} Ditolak — EbookHub`;

    const badgeBg = isPaid ? "#e7f6ef" : "#fef2f2";
    const badgeColor = isPaid ? "#0f6b4a" : "#b91c1c";
    const badgeLabel = isPaid ? "Pencairan Berhasil Ditransfer" : "Permintaan Penarikan Ditolak";
    const introText = isPaid
      ? `Halo <strong>${sellerName}</strong>, permintaan penarikan saldo Anda sebesar <strong>${amountText}</strong> telah kami proses dan transfer ke rekening tujuan.`
      : `Halo <strong>${sellerName}</strong>, mohon maaf permintaan penarikan saldo Anda sebesar <strong>${amountText}</strong> belum dapat kami proses. Dana telah dikembalikan ke saldo siap cair Anda.`;

    const htmlEmail = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:540px;margin:0 auto;padding:28px 20px;background:#faf8f5;color:#1c1917;">
        <div style="background:#ffffff;border:1px solid #e5e0d5;border-radius:14px;padding:28px 24px;">
          <div style="display:inline-block;padding:5px 12px;border-radius:999px;background:${badgeBg};color:${badgeColor};font-size:12px;font-weight:700;margin-bottom:12px;">${badgeLabel}</div>
          <h1 style="font-size:20px;margin:0 0 10px;color:#1c1917;">Status Penarikan Dana EbookHub</h1>
          <p style="font-size:14px;line-height:1.65;color:#44403c;margin:0 0 18px;">${introText}</p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;background:#faf8f5;border:1px solid #e5e0d5;border-radius:8px;margin-bottom:20px;">
            <tr>
              <td style="padding:10px 12px;color:#78716c;border-bottom:1px solid #e5e0d5;">Nominal</td>
              <td style="padding:10px 12px;color:#1c1917;font-weight:700;text-align:right;border-bottom:1px solid #e5e0d5;">${amountText}</td>
            </tr>
            <tr>
              <td style="padding:10px 12px;color:#78716c;border-bottom:1px solid #e5e0d5;">Rekening Tujuan</td>
              <td style="padding:10px 12px;color:#1c1917;text-align:right;border-bottom:1px solid #e5e0d5;">${bankInfo}</td>
            </tr>
            <tr>
              <td style="padding:10px 12px;color:#78716c;">Catatan Admin</td>
              <td style="padding:10px 12px;color:#1c1917;text-align:right;">${noteText}</td>
            </tr>
          </table>
          <a href="https://ebookhub.my.id/seller.html" style="display:inline-block;padding:11px 20px;background:#14532d;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Buka Keuangan Toko</a>
        </div>
        <p style="text-align:center;font-size:11px;color:#78716c;margin-top:16px;">&copy; 2026 EbookHub &middot; ebookhub.my.id</p>
      </div>
    `;

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [sellerEmail],
        subject,
        html: htmlEmail,
      }),
    });

    if (!resendRes.ok) {
      const errJson = await resendRes.json().catch(() => ({}));
      return respond({ ok: false, error: errJson?.message || "Resend error" }, 502);
    }

    return respond({ ok: true, sent_to: sellerEmail });
  } catch (err) {
    return respond(
      { error: err instanceof Error ? err.message : "Gagal mengirim notifikasi payout." },
      500
    );
  }
});
