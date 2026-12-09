/* ==========================================================================
   EbookHub — Supabase Client Configuration
   ========================================================================== */

(function () {
    const SUPABASE_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
    const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_py8jEx77LsUbCUuB70gOdQ_yzrfpwsK";

    window.EBOOKHUB_SUPABASE_URL = SUPABASE_URL;
    window.EBOOKHUB_SUPABASE_KEY = SUPABASE_PUBLISHABLE_KEY;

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
