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

function makeResponder(corsHeaders: Record<string, string>) {
  return (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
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

function generateSecureOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const jsonRes = makeResponder(corsHeaders);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonRes({ error: "Method Not Allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const otpFromEmail = Deno.env.get("OTP_FROM_EMAIL") ?? "EbookHub <noreply@ebookhub.my.id>";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonRes({ error: "Autentikasi diperlukan." }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user || !userData.user.email) {
      return jsonRes({ error: "Sesi tidak valid. Silakan login ulang." }, 401);
    }
    const user = userData.user;
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json();
    const action = String(body.action || "").trim();

    if (action === "send") {
      if (!resendApiKey) {
        return jsonRes(
          { error: "RESEND_API_KEY belum dikonfigurasi di Supabase Edge Functions Secrets." },
          500
        );
      }

      const { data: existing } = await adminClient
        .from("seller_otps")
        .select("last_sent_at")
        .eq("user_id", user.id)
        .maybeSingle();

      if (existing?.last_sent_at) {
        const diffSec = Math.floor((Date.now() - new Date(existing.last_sent_at).getTime()) / 1000);
        if (diffSec < 60) {
          return jsonRes(
            { error: `Tunggu ${60 - diffSec} detik sebelum mengirim ulang kode OTP.`, retry_after: 60 - diffSec },
            429
          );
        }
      }

      const otpCode = generateSecureOtp();
      const codeHash = await sha256Hex(`${user.id}:${otpCode}`);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      const { error: upsertErr } = await adminClient.from("seller_otps").upsert({
        user_id: user.id,
        email: user.email,
        code_hash: codeHash,
        attempts: 0,
        expires_at: expiresAt,
        last_sent_at: new Date().toISOString(),
        verified_at: null,
      });

      if (upsertErr) {
        throw new Error("Gagal menyimpan OTP: " + upsertErr.message);
      }

      const userName =
        user.user_metadata?.name ||
        user.user_metadata?.full_name ||
        user.email.split("@")[0];

      const htmlEmail = `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:480px;margin:0 auto;padding:28px 20px;background:#faf8f5;color:#1a1917;">
          <div style="background:#ffffff;border:1px solid #e6e1d8;border-radius:14px;padding:28px 24px;">
            <div style="font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#1a5f4a;margin-bottom:8px;">EbookHub · Verifikasi Penjual</div>
            <h1 style="font-size:20px;margin:0 0 10px;color:#1a1917;">Kode Verifikasi OTP Anda</h1>
            <p style="font-size:14px;line-height:1.6;color:#4a4640;margin:0 0 20px;">
              Halo <strong>${String(userName).replace(/[<>&"]/g, "")}</strong>, gunakan kode 6 digit berikut untuk menyelesaikan pengajuan verifikasi penjual di EbookHub:
            </p>
            <div style="text-align:center;background:#f2f7f5;border:1px dashed #1a5f4a;border-radius:10px;padding:18px;margin-bottom:20px;">
              <span style="font-size:32px;font-weight:800;letter-spacing:0.25em;color:#1a5f4a;">${otpCode}</span>
            </div>
            <p style="font-size:12px;line-height:1.5;color:#78736a;margin:0;">
              Kode ini berlaku selama <strong>10 menit</strong>. Demi keamanan, jangan bagikan kode ini kepada siapa pun. Jika Anda tidak merasa mendaftar sebagai penjual di EbookHub, abaikan email ini.
            </p>
          </div>
          <p style="text-align:center;font-size:11px;color:#8c877e;margin-top:16px;">&copy; 2026 EbookHub · ebookhub.my.id</p>
        </div>
      `;

      const resendRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: otpFromEmail,
          to: [user.email],
          subject: `${otpCode} adalah Kode OTP Verifikasi Penjual EbookHub`,
          html: htmlEmail,
        }),
      });

      const resendJson = await resendRes.json();
      if (!resendRes.ok) {
        return jsonRes(
          { error: resendJson?.message || "Gagal mengirim email OTP melalui Resend." },
          502
        );
      }

      return jsonRes({ ok: true, message: "Kode OTP telah dikirim ke email Anda.", cooldown: 60 });
    }

    if (action === "verify") {
      const code = String(body.code || "").replace(/\D/g, "");
      const storeName = String(body.store_name || "").trim();
      const whatsapp = String(body.whatsapp || "").trim();
      const storeCategory = String(body.store_category || "Semua Kategori").trim();
      const portfolio = String(body.portfolio || "").trim();
      const bankName = String(body.bank_name || "").trim();
      const bankAccount = String(body.bank_account || "").replace(/\D/g, "");
      const bankHolder = String(body.bank_holder || "").trim();

      if (code.length !== 6) {
        return jsonRes({ error: "Masukkan kode OTP 6 digit yang dikirim ke email Anda." }, 400);
      }
      if (storeName.length < 3) {
        return jsonRes({ error: "Nama toko minimal 3 karakter." }, 400);
      }
      if (!/^(\+62|62|0)8[1-9][0-9]{7,11}$/.test(whatsapp.replace(/[\s-]/g, ""))) {
        return jsonRes({ error: "Masukkan nomor WhatsApp Indonesia yang valid." }, 400);
      }
      if (!bankName || bankAccount.length < 8 || bankHolder.length < 2) {
        return jsonRes({ error: "Lengkapi data rekening bank / e-wallet dengan benar." }, 400);
      }
      if (portfolio && !/^https?:\/\/.+/i.test(portfolio)) {
        return jsonRes({ error: "Link portofolio harus diawali https:// atau http://." }, 400);
      }

      const { data: otpRow, error: otpErr } = await adminClient
        .from("seller_otps")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      if (otpErr || !otpRow) {
        return jsonRes({ error: "Kode OTP belum diminta. Klik 'Kirim Kode OTP' terlebih dahulu." }, 400);
      }
      if (new Date(otpRow.expires_at).getTime() < Date.now()) {
        return jsonRes({ error: "Kode OTP sudah kadaluarsa. Silakan kirim ulang kode OTP." }, 400);
      }
      if (Number(otpRow.attempts || 0) >= 5) {
        return jsonRes({ error: "Terlalu banyak percobaan salah. Silakan kirim ulang kode OTP baru." }, 429);
      }

      const expectedHash = await sha256Hex(`${user.id}:${code}`);
      if (!timingSafeEqual(expectedHash, String(otpRow.code_hash || ""))) {
        await adminClient
          .from("seller_otps")
          .update({ attempts: Number(otpRow.attempts || 0) + 1 })
          .eq("user_id", user.id);
        return jsonRes({ error: "Kode OTP tidak sesuai. Periksa kembali email Anda." }, 400);
      }

      // OTP valid -> perbarui profil penjual menjadi 'pending' tanpa menyentuh kolom role
      const { error: profErr } = await adminClient
        .from("profiles")
        .update({
          seller_status: "pending",
          store_name: storeName,
          whatsapp,
          store_category: storeCategory,
          portfolio: portfolio || null,
          bank_name: bankName,
          bank_account: bankAccount,
          bank_holder: bankHolder,
          verification_submitted_at: new Date().toISOString(),
        })
        .eq("id", user.id);

      if (profErr) {
        throw new Error("Gagal menyimpan data verifikasi: " + profErr.message);
      }

      // Hapus OTP agar tidak bisa dipakai ulang
      await adminClient.from("seller_otps").delete().eq("user_id", user.id);

      return jsonRes({ ok: true, status: "pending" });
    }

    return jsonRes({ error: "Aksi tidak dikenali." }, 400);
  } catch (err) {
    return jsonRes(
      { error: err instanceof Error ? err.message : "Terjadi kesalahan server OTP." },
      500
    );
  }
});
