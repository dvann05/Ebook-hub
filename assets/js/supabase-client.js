/* ==========================================================================
   EbookHub — Supabase Client Configuration
   ========================================================================== */

(function () {
    const SUPABASE_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
    const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_py8jEx77LsUbCUuB70gOdQ_yzrfpwsK";
    const GOOGLE_CLIENT_ID = "1058880570106-7qcol9jqfp4u34vfc8cs6dola1vlg2tm.apps.googleusercontent.com";

    window.EBOOKHUB_SUPABASE_URL = SUPABASE_URL;
    window.EBOOKHUB_SUPABASE_KEY = SUPABASE_PUBLISHABLE_KEY;
    window.EBOOKHUB_GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;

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
