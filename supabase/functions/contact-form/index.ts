import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://ebookhub.my.id",
  "https://www.ebookhub.my.id",
  "http://localhost:3000",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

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

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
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
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const fromEmail = Deno.env.get("OTP_FROM_EMAIL") ?? "EbookHub <noreply@ebookhub.my.id>";
    const supportEmail = Deno.env.get("SUPPORT_EMAIL") ?? "support.ebookhub@gmail.com";

    if (!resendApiKey) {
      return respond({ error: "RESEND_API_KEY belum dikonfigurasi di server." }, 500);
    }

    const body = await req.json();

    // Honeypot anti-spam (field tersembunyi tidak boleh terisi)
    if (body.website && String(body.website).trim().length > 0) {
      return respond({ ok: true, message: "Pesan Anda telah diterima." });
    }

    // Server-side IP rate limiting (maks. 5 pesan per 15 menit per IP)
    if (supabaseUrl && supabaseServiceKey) {
      try {
        const adminClient = createClient(supabaseUrl, supabaseServiceKey);
        const clientIp = getClientIp(req);
        const ipHash = await sha256Hex(`contact:${clientIp}`);
        const now = Date.now();

        const { data: rlRow, error: rlErr } = await adminClient
          .from("contact_rate_limits")
          .select("request_count, window_start")
          .eq("ip_hash", ipHash)
          .maybeSingle();

        if (!rlErr) {
          if (rlRow) {
            const windowAge = now - new Date(rlRow.window_start).getTime();
            if (windowAge < RATE_LIMIT_WINDOW_MS) {
              if (Number(rlRow.request_count || 0) >= RATE_LIMIT_MAX) {
                const retryMin = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - windowAge) / 60000));
                return respond(
                  { error: `Terlalu banyak pesan dikirim. Silakan coba lagi dalam ${retryMin} menit.` },
                  429
                );
              }
              await adminClient
                .from("contact_rate_limits")
                .update({ request_count: Number(rlRow.request_count || 0) + 1 })
                .eq("ip_hash", ipHash);
            } else {
              await adminClient
                .from("contact_rate_limits")
                .update({ request_count: 1, window_start: new Date(now).toISOString() })
                .eq("ip_hash", ipHash);
            }
          } else {
            await adminClient.from("contact_rate_limits").insert({
              ip_hash: ipHash,
              request_count: 1,
              window_start: new Date(now).toISOString(),
            });
          }
        }
      } catch {
        // Fallback aman jika tabel contact_rate_limits belum dijalankan
      }
    }

    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const topic = String(body.topic || "Pertanyaan Umum").trim();
    const message = String(body.message || "").trim();

    if (name.length < 2 || name.length > 120) {
      return respond({ error: "Nama lengkap minimal 2 karakter." }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return respond({ error: "Masukkan alamat email yang valid." }, 400);
    }
    if (message.length < 10 || message.length > 3000) {
      return respond({ error: "Pesan minimal 10 karakter dan maksimal 3000 karakter." }, 400);
    }

    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safeTopic = escapeHtml(topic);
    const safeMessage = escapeHtml(message).replace(/\n/g, "<br>");
    const sentAt = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });

    const htmlEmail = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:28px 20px;background:#faf8f5;color:#1c1917;">
        <div style="background:#ffffff;border:1px solid #e5e0d5;border-radius:14px;padding:28px 24px;">
          <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#14532d;margin-bottom:8px;">EbookHub &middot; Pesan Hubungi Kami</div>
          <h1 style="font-size:20px;margin:0 0 16px;color:#1c1917;">[${safeTopic}] dari ${safeName}</h1>
          <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;background:#faf8f5;border:1px solid #e5e0d5;border-radius:8px;">
            <tr>
              <td style="padding:10px 12px;color:#78716c;width:110px;border-bottom:1px solid #e5e0d5;">Pengirim</td>
              <td style="padding:10px 12px;color:#1c1917;font-weight:600;border-bottom:1px solid #e5e0d5;">${safeName}</td>
            </tr>
            <tr>
              <td style="padding:10px 12px;color:#78716c;border-bottom:1px solid #e5e0d5;">Email</td>
              <td style="padding:10px 12px;color:#14532d;font-weight:600;border-bottom:1px solid #e5e0d5;">${safeEmail}</td>
            </tr>
            <tr>
              <td style="padding:10px 12px;color:#78716c;border-bottom:1px solid #e5e0d5;">Topik</td>
              <td style="padding:10px 12px;color:#1c1917;border-bottom:1px solid #e5e0d5;">${safeTopic}</td>
            </tr>
            <tr>
              <td style="padding:10px 12px;color:#78716c;">Waktu (WIB)</td>
              <td style="padding:10px 12px;color:#1c1917;">${sentAt} WIB</td>
            </tr>
          </table>
          <div style="font-size:14px;line-height:1.7;color:#44403c;background:#fcfbf9;border-left:3px solid #14532d;padding:14px 16px;border-radius:0 8px 8px 0;">
            ${safeMessage}
          </div>
          <p style="font-size:12px;color:#78716c;margin:18px 0 0;">
            Anda dapat langsung menekan tombol <strong>Balas (Reply)</strong> di email ini untuk membalas ke <strong>${safeEmail}</strong>.
          </p>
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
        to: [supportEmail],
        reply_to: email,
        subject: `[Hubungi Kami - ${topic}] ${name}`,
        html: htmlEmail,
      }),
    });

    const resendJson = await resendRes.json();
    if (!resendRes.ok) {
      return respond(
        { error: resendJson?.message || "Gagal mengirim pesan melalui layanan email." },
        502
      );
    }

    return respond({
      ok: true,
      message: "Pesan Anda berhasil dikirim. Tim EbookHub akan membalas melalui email.",
    });
  } catch (err) {
    return respond(
      { error: err instanceof Error ? err.message : "Terjadi kesalahan saat mengirim pesan." },
      500
    );
  }
});
