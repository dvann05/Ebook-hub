/* ==========================================================================
   EbookHub — Supabase Client Configuration
   ========================================================================== */

(function () {
    const SUPABASE_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
    const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_py8jEx77LsUbCUuB70gOdQ_yzrfpwsK";
    const GOOGLE_CLIENT_ID = "1058880570106-7qcol9jqfp4u34vfc8cs6dola1vlg2tm.apps.googleusercontent.com";

    // Konfigurasi Midtrans Snap (Sandbox -> ganti ke Production setelah verifikasi Midtrans disetujui)
    const MIDTRANS_CLIENT_KEY = ""; // Isi dengan SB-Mid-client-xxxx (Sandbox) atau Mid-client-xxxx (Production)
    const MIDTRANS_IS_PRODUCTION = false;

    window.EBOOKHUB_SUPABASE_URL = SUPABASE_URL;
    window.EBOOKHUB_SUPABASE_KEY = SUPABASE_PUBLISHABLE_KEY;
    window.EBOOKHUB_GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;
    window.EBOOKHUB_MIDTRANS_CLIENT_KEY = MIDTRANS_CLIENT_KEY;
    window.EBOOKHUB_MIDTRANS_IS_PRODUCTION = MIDTRANS_IS_PRODUCTION;

    window.loadMidtransSnapScript = function (isProd = MIDTRANS_IS_PRODUCTION) {
        return new Promise((resolve) => {
            if (window.snap && typeof window.snap.pay === "function") {
                resolve(true);
                return;
            }
            if (!MIDTRANS_CLIENT_KEY) {
                resolve(false);
                return;
            }
            const existing = document.getElementById("midtrans-snap-script");
            if (existing) {
                existing.addEventListener("load", () => resolve(Boolean(window.snap)));
                existing.addEventListener("error", () => resolve(false));
                return;
            }
            const script = document.createElement("script");
            script.id = "midtrans-snap-script";
            script.src = isProd
                ? "https://app.midtrans.com/snap/snap.js"
                : "https://app.sandbox.midtrans.com/snap/snap.js";
            script.setAttribute("data-client-key", MIDTRANS_CLIENT_KEY);
            script.onload = () => resolve(Boolean(window.snap));
            script.onerror = () => resolve(false);
            document.head.appendChild(script);
        });
    };

    if (window.supabase && typeof window.supabase.createClient === "function") {
        window.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
            auth: {
                persistSession: true,
                autoRefreshToken: true,
                detectSessionInUrl: true
            }
        });
    } else {
        window.sb = null;
        console.warn("[EbookHub] Supabase JS SDK belum dimuat.");
    }
})();
