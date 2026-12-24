/* ==========================================================================
   EbookHub Marketplace — Autentikasi, Verifikasi Penjual, & Pesanan (Supabase)
   ========================================================================== */

(function () {
    let currentUserState = null;
    let cachedOrders = [];
    let cachedWishlistIds = new Set();

    /* ----------------------------------------------------------------------
       Crisp Monochrome SVG Icons
    ---------------------------------------------------------------------- */
    const GOOGLE_SVG = `
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303C33.654 32.657 29.223 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/>
            <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/>
            <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/>
            <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/>
        </svg>
    `;

    const VERIFIED_ICON_SVG = `
        <svg class="verified-icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-label="Penjual Terverifikasi">
            <path d="M12 2l2.39 1.67 2.9-.24 1.24 2.63 2.55 1.41-.24 2.9L22.5 12l-1.66 2.39.24 2.9-2.55 1.41-1.24 2.63-2.9-.24L12 22.75l-2.39-1.66-2.9.24-1.24-2.63-2.55-1.41.24-2.9L1.5 12l1.66-2.39-.24-2.9 2.55-1.41 1.24-2.63 2.9.24L12 2zm-1.15 13.42l5.2-5.2-1.18-1.18-4.02 4.02-1.78-1.78-1.18 1.18 2.96 2.96z"/>
        </svg>
    `;

    /* ----------------------------------------------------------------------
       Utilities & Toast
    ---------------------------------------------------------------------- */
    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function sanitizeUrl(url, allowRelative = false) {
        const raw = String(url || "").trim();
        if (!raw) return "#";
        if (/^https?:\/\//i.test(raw)) return raw;
        if (allowRelative && /^(assets\/|downloads\/|blob:)/i.test(raw) && !raw.includes("..")) {
            return raw;
        }
        return "#";
    }

    function ensureToastContainer() {
        let el = document.getElementById("toastContainer");
        if (!el) {
            el = document.createElement("div");
            el.id = "toastContainer";
            el.className = "toast-container";
            el.setAttribute("role", "status");
            el.setAttribute("aria-live", "polite");
            el.setAttribute("aria-atomic", "false");
            document.body.appendChild(el);
        }
        return el;
    }

    function showToast(message, type = "info") {
        const container = ensureToastContainer();
        const toast = document.createElement("div");
        toast.className = `toast ${type}`;
        const mark = type === "success" ? "OK" : type === "error" ? "!" : "i";
        toast.innerHTML = `<strong style="font-size:0.78rem;opacity:0.85;">${mark}</strong><span>${escapeHtml(message)}</span>`;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(8px)";
            toast.style.transition = "all 0.22s ease";
            setTimeout(() => toast.remove(), 240);
        }, 3800);
    }

    function isValidEmail(email) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
    }

    function maskAccount(acc) {
        const clean = String(acc || "").replace(/\s+/g, "");
        if (clean.length <= 4) return clean;
        return "•".repeat(Math.max(4, clean.length - 4)) + clean.slice(-4);
    }

    const SELLER_AVATAR_PRESETS = [
        {
            id: "preset:pustaka",
            label: "Pustaka",
            bg: "linear-gradient(135deg, #1a5f4a 0%, #2d8a6d 100%)",
            svg: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>`
        },
        {
            id: "preset:pena",
            label: "Penulis",
            bg: "linear-gradient(135deg, #b45309 0%, #d97706 100%)",
            svg: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path><path d="M2 2l7.586 7.586"></path></svg>`
        },
        {
            id: "preset:desain",
            label: "Desain",
            bg: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
            svg: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>`
        },
        {
            id: "preset:kode",
            label: "Tech & AI",
            bg: "linear-gradient(135deg, #0f172a 0%, #334155 100%)",
            svg: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>`
        },
        {
            id: "preset:bisnis",
            label: "Bisnis",
            bg: "linear-gradient(135deg, #0369a1 0%, #0ea5e9 100%)",
            svg: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path></svg>`
        },
        {
            id: "preset:kreator",
            label: "Kreator",
            bg: "linear-gradient(135deg, #9d174d 0%, #e11d48 100%)",
            svg: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`
        }
    ];

    function renderSellerAvatarHtml(avatarUrl, storeName, extraClass = "") {
        const val = String(avatarUrl || "").trim();
        const initial = (String(storeName || "T").trim().charAt(0) || "T").toUpperCase();
        const cls = `seller-avatar-lg ${extraClass}`.trim();

        if (/^(https?:\/\/|blob:|data:image\/)/i.test(val)) {
            const safeSrc = val.startsWith("blob:") || val.startsWith("data:image/") ? val : sanitizeUrl(val, false);
            return `<div class="${cls} has-photo" aria-hidden="true"><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(storeName || "Avatar Toko")}"></div>`;
        }

        const preset = SELLER_AVATAR_PRESETS.find(p => p.id === val);
        if (preset) {
            return `<div class="${cls} has-preset" style="background:${preset.bg};" aria-hidden="true" title="Avatar ${escapeHtml(preset.label)}">${preset.svg}</div>`;
        }

        return `<div class="${cls}" aria-hidden="true">${escapeHtml(initial)}</div>`;
    }

    function mapProfileToUser(authUser, profile) {
        const name = profile?.name || authUser.user_metadata?.name || authUser.user_metadata?.full_name || (authUser.email || "").split("@")[0];
        return {
            id: authUser.id,
            name,
            email: authUser.email || profile?.email || "",
            role: profile?.role || "user",
            provider: authUser.app_metadata?.provider || "email",
            joinedAt: authUser.created_at,
            sellerVerification: {
                status: profile?.seller_status || "unverified",
                storeName: profile?.store_name || "",
                whatsapp: profile?.whatsapp || "",
                category: profile?.store_category || "",
                portfolio: profile?.portfolio || "",
                avatarUrl: profile?.avatar_url || "",
                bankName: profile?.bank_name || "",
                bankAccount: profile?.bank_account || "",
                bankHolder: profile?.bank_holder || "",
                submittedAt: profile?.verification_submitted_at || null,
                verifiedAt: profile?.verified_at || null
            }
        };
    }

    /* ----------------------------------------------------------------------
       Supabase Session, Profile, & Orders Sync
    ---------------------------------------------------------------------- */
    async function fetchOrCreateProfile(authUser) {
        if (!window.sb || !authUser) return null;
        const { data, error } = await window.sb
            .from("profiles")
            .select("*")
            .eq("id", authUser.id)
            .maybeSingle();

        if (error) {
            console.warn("[EbookHub] Gagal memuat profil:", error.message);
            return null;
        }
        if (data) return data;

        const fallbackName = authUser.user_metadata?.name || authUser.user_metadata?.full_name || (authUser.email || "").split("@")[0];
        const { data: inserted } = await window.sb
            .from("profiles")
            .upsert({
                id: authUser.id,
                name: fallbackName,
                email: authUser.email || ""
            })
            .select()
            .single();
        return inserted || null;
    }

    async function fetchUserOrders(userId) {
        if (!window.sb || !userId) {
            cachedOrders = [];
            return [];
        }
        const { data, error } = await window.sb
            .from("orders")
            .select("*")
            .eq("user_id", userId)
            .order("created_at", { ascending: false });

        if (error) {
            console.warn("[EbookHub] Gagal memuat pesanan:", error.message);
            return cachedOrders;
        }

        cachedOrders = (data || []).map(row => ({
            id: row.id,
            date: row.created_at,
            userId: row.user_id,
            userEmail: row.user_email,
            userName: row.user_name,
            paymentMethod: row.payment_method,
            status: row.status || "paid",
            subtotal: Number(row.subtotal || row.total || 0),
            discountAmount: Number(row.discount_amount || 0),
            serviceFee: Number(row.service_fee || 0),
            couponCode: row.coupon_code || "",
            snapToken: row.snap_token || "",
            omqrisPaymentUrl: row.omqris_payment_url || "",
            omqrisTotalAmount: Number(row.omqris_total_amount || 0),
            paidAt: row.paid_at || null,
            total: Number(row.total || 0),
            items: Array.isArray(row.items) ? row.items : []
        }));
        return cachedOrders;
    }

    async function fetchUserWishlists(userId) {
        if (!window.sb || !userId) {
            cachedWishlistIds = new Set();
            return cachedWishlistIds;
        }
        const { data, error } = await window.sb
            .from("wishlists")
            .select("product_id")
            .eq("user_id", userId);

        if (error) {
            // Abaikan secara halus jika tabel wishlists belum dibuat di Supabase
            if (!/relation .*wishlists.* does not exist|could not find the table/i.test(error.message)) {
                console.warn("[EbookHub] Gagal memuat wishlist:", error.message);
            }
            return cachedWishlistIds;
        }
        cachedWishlistIds = new Set((data || []).map(r => String(r.product_id)));
        return cachedWishlistIds;
    }

    function getWishlistIds() {
        return new Set(cachedWishlistIds);
    }

    async function toggleWishlist(productId) {
        const user = getCurrentUser();
        if (!user) {
            showToast("Masuk akun terlebih dahulu untuk menyimpan produk ke Wishlist.", "info");
            openAuthModal("login");
            return false;
        }
        if (!window.sb) {
            showToast("Koneksi Supabase belum siap.", "error");
            return false;
        }
        const pid = String(productId);
        const exists = cachedWishlistIds.has(pid);

        if (exists) {
            const { error } = await window.sb
                .from("wishlists")
                .delete()
                .eq("user_id", user.id)
                .eq("product_id", pid);
            if (error) {
                showToast("Gagal menghapus dari Wishlist: " + error.message, "error");
                return true;
            }
            cachedWishlistIds.delete(pid);
            showToast("Dihapus dari Wishlist.", "info");
        } else {
            const { error } = await window.sb
                .from("wishlists")
                .insert({ user_id: user.id, product_id: pid });
            if (error) {
                showToast("Gagal menyimpan ke Wishlist: " + error.message, "error");
                return false;
            }
            cachedWishlistIds.add(pid);
            showToast("Produk disimpan ke Wishlist.", "success");
        }

        window.dispatchEvent(new CustomEvent("ebookhub:wishlistchange", { detail: getWishlistIds() }));
        return !exists;
    }

    async function hydrateSession(session) {
        if (!session || !session.user) {
            currentUserState = null;
            cachedOrders = [];
            cachedWishlistIds = new Set();
            renderAuthNav();
            window.dispatchEvent(new CustomEvent("ebookhub:authchange", { detail: null }));
            return null;
        }

        const profile = await fetchOrCreateProfile(session.user);
        currentUserState = mapProfileToUser(session.user, profile);
        await Promise.all([
            fetchUserOrders(session.user.id),
            fetchUserWishlists(session.user.id)
        ]);
        renderAuthNav();
        window.dispatchEvent(new CustomEvent("ebookhub:authchange", { detail: currentUserState }));
        return currentUserState;
    }

    async function refreshProfile() {
        if (!window.sb) return currentUserState;
        const { data } = await window.sb.auth.getSession();
        return hydrateSession(data?.session || null);
    }

    function getCurrentUser() {
        return currentUserState;
    }

    function isAdmin() {
        return currentUserState?.role === "admin";
    }

    function getSellerVerification() {
        return currentUserState?.sellerVerification || { status: "unverified" };
    }

    function isVerifiedSeller() {
        return getSellerVerification().status === "verified";
    }

    function getOrders() {
        return cachedOrders;
    }

    async function createMidtransTransaction({ productIds, paymentMethod, couponCode = "" }) {
        if (!window.sb || !currentUserState) {
            throw new Error("Anda harus masuk akun terlebih dahulu.");
        }
        const { data, error } = await window.sb.functions.invoke("create-transaction", {
            body: {
                product_ids: productIds,
                payment_method: paymentMethod,
                coupon_code: couponCode || ""
            }
        });
        if (error) {
            let detailMsg = error.message || "Gagal menghubungi server pembayaran Midtrans.";
            try {
                if (error.context && typeof error.context.json === "function") {
                    const errBody = await error.context.json();
                    if (errBody?.error) detailMsg = errBody.error;
                }
            } catch {}
            throw new Error(detailMsg);
        }
        if (data?.error) {
            throw new Error(data.error);
        }
        await fetchUserOrders(currentUserState.id);
        return data;
    }

    async function cancelPendingOrder(orderId) {
        if (!window.sb || !currentUserState) {
            throw new Error("Anda harus masuk akun terlebih dahulu.");
        }
        const { error } = await window.sb.rpc("cancel_pending_order", {
            p_order_id: String(orderId)
        });
        if (error) {
            throw new Error(error.message);
        }
        await fetchUserOrders(currentUserState.id);
    }

    function openCancelOrderModal(order) {
        if (!order) return;
        injectModals();
        const modal = document.getElementById("cancelOrderModal");
        const body = document.getElementById("cancelOrderModalBody");
        if (!modal || !body) return;

        const fmt = typeof formatRupiah === "function" ? formatRupiah : (n => "Rp " + Number(n || 0).toLocaleString("id-ID"));
        const items = Array.isArray(order.items) ? order.items : [];
        const reasons = [
            "Ingin ganti metode pembayaran",
            "Ingin menggunakan kode promo",
            "Berubah pikiran",
            "Salah memilih produk"
        ];

        body.innerHTML = `
            <div class="cancel-modal-head">
                <div class="cancel-modal-icon" aria-hidden="true">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="15" y1="9" x2="9" y2="15"></line>
                        <line x1="9" y1="9" x2="15" y2="15"></line>
                    </svg>
                </div>
                <h3 id="cancelOrderModalTitle">Batalkan Pesanan Ini?</h3>
                <p>Pesanan yang dibatalkan akan dipindahkan ke tab <strong>Pembatalan</strong> dan tautan pembayaran Midtrans tidak lagi aktif.</p>
            </div>

            <div class="cancel-order-summary">
                <div class="cancel-summary-top">
                    <span>Pesanan #${escapeHtml(order.id)}</span>
                    <strong>${fmt(order.omqrisTotalAmount || (order.total + order.serviceFee))}</strong>
                </div>
                <div class="cancel-summary-meta">
                    Metode: ${escapeHtml(order.paymentMethod || "-")} · ${items.length} produk
                </div>
                <div class="cancel-summary-items">
                    ${items.map(it => `
                        <div class="cancel-summary-item">
                            <span class="cancel-summary-dot"></span>
                            <span>${escapeHtml(it.title)}</span>
                        </div>
                    `).join("")}
                </div>
            </div>

            <div class="cancel-reason-block">
                <label class="cancel-reason-label">Alasan pembatalan (opsional)</label>
                <div class="cancel-reason-chips" id="cancelReasonChips">
                    ${reasons.map((r, idx) => `
                        <button type="button" class="cancel-reason-chip ${idx === 0 ? "active" : ""}" data-reason="${escapeHtml(r)}">${escapeHtml(r)}</button>
                    `).join("")}
                </div>
            </div>

            <div class="cancel-modal-actions">
                <button type="button" class="btn btn-secondary" id="keepOrderBtn">Kembali</button>
                <button type="button" class="btn btn-danger-solid" id="confirmCancelOrderBtn">Ya, Batalkan Pesanan</button>
            </div>
        `;

        const closeModal = () => modal.classList.remove("open");
        document.getElementById("closeCancelOrderModal")?.addEventListener("click", closeModal, { once: true });
        body.querySelector("#keepOrderBtn")?.addEventListener("click", closeModal);

        modal.onclick = e => {
            if (e.target === modal) closeModal();
        };

        body.querySelectorAll("[data-reason]").forEach(chip => {
            chip.addEventListener("click", () => {
                body.querySelectorAll("[data-reason]").forEach(c => c.classList.remove("active"));
                chip.classList.add("active");
            });
        });

        body.querySelector("#confirmCancelOrderBtn")?.addEventListener("click", async e => {
            const btn = e.currentTarget;
            const keepBtn = body.querySelector("#keepOrderBtn");
            const selectedReason = body.querySelector(".cancel-reason-chip.active")?.dataset.reason || "";
            btn.disabled = true;
            if (keepBtn) keepBtn.disabled = true;
            btn.textContent = "Membatalkan pesanan...";

            try {
                await cancelPendingOrder(order.id);
                renderAccountDashboard("cancelled");

                body.innerHTML = `
                    <div class="cancel-success-view">
                        <div class="cancel-success-badge" aria-hidden="true">
                            <svg class="cancel-success-check" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </div>
                        <h3>Pesanan Berhasil Dibatalkan</h3>
                        <p>Pesanan <strong>#${escapeHtml(order.id)}</strong> telah dipindahkan ke tab <strong>Pembatalan</strong> dan tidak akan ditagih.</p>

                        <div class="cancel-success-receipt">
                            <div>
                                <span>Status</span>
                                <strong class="cancel-status-pill">Dibatalkan</strong>
                            </div>
                            <div>
                                <span>Total Pesanan</span>
                                <strong>${fmt(order.total)}</strong>
                            </div>
                            ${selectedReason ? `
                                <div>
                                    <span>Alasan</span>
                                    <strong>${escapeHtml(selectedReason)}</strong>
                                </div>
                            ` : ""}
                        </div>

                        <div class="cancel-modal-actions">
                            <button type="button" class="btn btn-secondary" id="closeCancelSuccessBtn">Tutup</button>
                            <button type="button" class="btn btn-primary" id="viewCancelledTabBtn">Lihat Tab Pembatalan</button>
                        </div>
                    </div>
                `;

                body.querySelector("#closeCancelSuccessBtn")?.addEventListener("click", closeModal);
                body.querySelector("#viewCancelledTabBtn")?.addEventListener("click", () => {
                    closeModal();
                    renderAccountDashboard("cancelled");
                });
            } catch (err) {
                showToast("Gagal membatalkan pesanan: " + err.message, "error");
                btn.disabled = false;
                if (keepBtn) keepBtn.disabled = false;
                btn.textContent = "Ya, Batalkan Pesanan";
            }
        });

        modal.classList.add("open");
    }

    async function resumeMidtransPayment(snapToken) {
        if (!snapToken) {
            showToast("Token pembayaran tidak tersedia.", "error");
            return;
        }
        const loaded = typeof window.loadMidtransSnapScript === "function"
            ? await window.loadMidtransSnapScript()
            : Boolean(window.snap);

        if (loaded && window.snap && typeof window.snap.pay === "function") {
            window.snap.pay(snapToken, {
                onSuccess: async () => {
                    showToast("Pembayaran berhasil! Memperbarui status pesanan...", "success");
                    if (currentUserState) await fetchUserOrders(currentUserState.id);
                    if (typeof window.fetchProductsFromSupabase === "function") await window.fetchProductsFromSupabase();
                    renderAccountDashboard("orders");
                },
                onPending: async () => {
                    showToast("Menunggu penyelesaian pembayaran Anda.", "info");
                    if (currentUserState) await fetchUserOrders(currentUserState.id);
                    renderAccountDashboard("orders");
                },
                onError: () => {
                    showToast("Pembayaran gagal diproses. Silakan coba lagi.", "error");
                },
                onClose: () => {
                    showToast("Jendela pembayaran ditutup. Anda dapat melanjutkannya dari menu Pembelian.", "info");
                }
            });
        } else {
            const snapUrl = window.EBOOKHUB_MIDTRANS_IS_PRODUCTION
                ? `https://app.midtrans.com/snap/v2/vtweb/${encodeURIComponent(snapToken)}`
                : `https://app.sandbox.midtrans.com/snap/v2/vtweb/${encodeURIComponent(snapToken)}`;
            window.open(snapUrl, "_blank", "noopener,noreferrer");
        }
    }

    function getOwnedProductIds() {
        const ids = new Set();
        cachedOrders
            .filter(o => o.status === "paid")
            .forEach(o => (o.items || []).forEach(i => ids.add(String(i.id))));
        return ids;
    }

    function getOwnedProductLink(productId) {
        for (const o of cachedOrders) {
            if (o.status !== "paid") continue;
            const match = (o.items || []).find(i => String(i.id) === String(productId));
            if (match) return match.drive || "#";
        }
        return null;
    }

    /* ----------------------------------------------------------------------
       Inject Modals (Auth, Seller Verification, Account Dashboard)
    ---------------------------------------------------------------------- */
    function injectModals() {
        const logoPath = location.pathname.includes("/ebook/")
            ? "../assets/images/logo/logo.svg"
            : "assets/images/logo/logo.svg";

        if (!document.getElementById("authModal")) {
            document.body.insertAdjacentHTML("beforeend", `
            <div class="modal-backdrop" id="authModal" role="dialog" aria-modal="true" aria-labelledby="authModalTitle">
                <div class="modal-box">
                    <button type="button" class="modal-close" id="closeAuthModal" aria-label="Tutup">&times;</button>
                    <div class="auth-header">
                        <img src="${logoPath}" alt="EbookHub">
                        <h3 id="authModalTitle">Masuk ke EbookHub</h3>
                        <p id="authModalSubtitle">Beli produk digital atau ajukan verifikasi untuk mulai berjualan.</p>
                    </div>

                    <div class="auth-tabs">
                        <button type="button" class="auth-tab active" data-auth-tab="login">Masuk</button>
                        <button type="button" class="auth-tab" data-auth-tab="register">Daftar Akun</button>
                    </div>

                    <div id="googleSignInSlot" style="display:flex;justify-content:center;min-height:44px;margin-bottom:4px;">
                        <button type="button" class="btn-google" id="btnContinueGmail">
                            ${GOOGLE_SVG}
                            <span id="gmailBtnLabel">Lanjutkan dengan Google</span>
                        </button>
                    </div>

                    <div class="auth-divider">atau gunakan email &amp; kata sandi</div>

                    <form id="loginForm">
                        <div class="form-group">
                            <label for="loginEmail">Alamat Email</label>
                            <input type="email" id="loginEmail" class="form-control" placeholder="nama@email.com" autocomplete="email" required>
                        </div>
                        <div class="form-group">
                            <label for="loginPassword">Kata Sandi</label>
                            <div class="password-wrap">
                                <input type="password" id="loginPassword" class="form-control" placeholder="Masukkan kata sandi" autocomplete="current-password" required>
                                <button type="button" class="toggle-pass" data-toggle-pass="loginPassword">Lihat</button>
                            </div>
                        </div>
                        <div class="form-error" id="loginFormError"></div>
                        <button type="submit" class="btn btn-primary btn-full" id="loginSubmitBtn">Masuk</button>
                    </form>

                    <form id="registerForm" style="display:none;">
                        <div class="form-group">
                            <label for="regName">Nama Lengkap</label>
                            <input type="text" id="regName" class="form-control" placeholder="Nama Anda" autocomplete="name" required>
                        </div>
                        <div class="form-group">
                            <label for="regEmail">Alamat Email</label>
                            <input type="email" id="regEmail" class="form-control" placeholder="nama@email.com" autocomplete="email" required>
                        </div>
                        <div class="form-group">
                            <label for="regPassword">Kata Sandi (minimal 6 karakter)</label>
                            <div class="password-wrap">
                                <input type="password" id="regPassword" class="form-control" placeholder="Buat kata sandi" autocomplete="new-password" required>
                                <button type="button" class="toggle-pass" data-toggle-pass="regPassword">Lihat</button>
                            </div>
                        </div>
                        <div class="form-group">
                            <label for="regConfirm">Konfirmasi Kata Sandi</label>
                            <input type="password" id="regConfirm" class="form-control" placeholder="Ulangi kata sandi" autocomplete="new-password" required>
                        </div>
                        <div class="form-error" id="registerFormError"></div>
                        <button type="submit" class="btn btn-primary btn-full" id="registerSubmitBtn">Buat Akun</button>
                    </form>
                </div>
            </div>`);
        }

        if (!document.getElementById("sellerVerifyModal")) {
            document.body.insertAdjacentHTML("beforeend", `
            <div class="modal-backdrop" id="sellerVerifyModal" role="dialog" aria-modal="true" aria-labelledby="sellerVerifyTitle">
                <div class="modal-box modal-lg">
                    <button type="button" class="modal-close" id="closeSellerVerifyModal" aria-label="Tutup">&times;</button>
                    <div id="sellerVerifyBody"></div>
                </div>
            </div>`);
        }

        if (!document.getElementById("accountModal")) {
            document.body.insertAdjacentHTML("beforeend", `
            <div class="modal-backdrop" id="accountModal" role="dialog" aria-modal="true" aria-label="Akun Saya">
                <div class="modal-box modal-lg">
                    <button type="button" class="modal-close" id="closeAccountModal" aria-label="Tutup">&times;</button>
                    <div id="accountModalBody"></div>
                </div>
            </div>`);
        }

        if (!document.getElementById("reviewModal")) {
            document.body.insertAdjacentHTML("beforeend", `
            <div class="modal-backdrop" id="reviewModal" role="dialog" aria-modal="true" aria-labelledby="reviewModalTitle">
                <div class="modal-box">
                    <button type="button" class="modal-close" id="closeReviewModal" aria-label="Tutup">&times;</button>
                    <div id="reviewModalBody"></div>
                </div>
            </div>`);
        }

        if (!document.getElementById("cancelOrderModal")) {
            document.body.insertAdjacentHTML("beforeend", `
            <div class="modal-backdrop" id="cancelOrderModal" role="dialog" aria-modal="true" aria-labelledby="cancelOrderModalTitle">
                <div class="modal-box cancel-modal-box">
                    <button type="button" class="modal-close" id="closeCancelOrderModal" aria-label="Tutup">&times;</button>
                    <div id="cancelOrderModalBody"></div>
                </div>
            </div>`);
        }
    }

    /* ----------------------------------------------------------------------
       Google Identity Services (Sign in directly on ebookhub.my.id — No supabase.co redirect)
    ---------------------------------------------------------------------- */
    let gisScriptPromise = null;
    let currentGisRawNonce = null;

    function loadGisScript() {
        if (window.google?.accounts?.id) return Promise.resolve();
        if (gisScriptPromise) return gisScriptPromise;
        gisScriptPromise = new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = "https://accounts.google.com/gsi/client";
            s.async = true;
            s.defer = true;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error("Gagal memuat Google Identity Services."));
            document.head.appendChild(s);
        });
        return gisScriptPromise;
    }

    async function generateNoncePair() {
        const arr = new Uint8Array(24);
        crypto.getRandomValues(arr);
        const rawNonce = Array.from(arr, b => b.toString(16).padStart(2, "0")).join("");
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawNonce));
        const hashedNonce = Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
        return { rawNonce, hashedNonce };
    }

    async function initGoogleSignInButton() {
        const clientId = window.EBOOKHUB_GOOGLE_CLIENT_ID;
        const slot = document.getElementById("googleSignInSlot");
        if (!clientId || !slot || !window.crypto?.subtle) return;

        try {
            await loadGisScript();
            const { rawNonce, hashedNonce } = await generateNoncePair();
            currentGisRawNonce = rawNonce;

            window.google.accounts.id.initialize({
                client_id: clientId,
                nonce: hashedNonce,
                ux_mode: "popup",
                callback: async response => {
                    if (!response?.credential || !window.sb) return;
                    const { data, error } = await window.sb.auth.signInWithIdToken({
                        provider: "google",
                        token: response.credential,
                        nonce: currentGisRawNonce
                    });

                    if (error) {
                        showToast("Gagal masuk dengan Google: " + error.message, "error");
                        return;
                    }

                    const user = await hydrateSession(data.session);
                    closeAuthModal();
                    showToast(`Selamat datang, ${user?.name || "Pengguna"}.`, "success");
                    if (postLoginCallback) {
                        const cb = postLoginCallback;
                        postLoginCallback = null;
                        cb(user);
                    }
                }
            });

            slot.innerHTML = "";
            const width = Math.min(390, Math.max(260, slot.clientWidth || 340));
            window.google.accounts.id.renderButton(slot, {
                theme: "outline",
                size: "large",
                type: "standard",
                shape: "rectangular",
                text: "continue_with",
                logo_alignment: "left",
                locale: "id",
                width
            });
        } catch (err) {
            console.warn("[EbookHub] GIS fallback:", err.message);
        }
    }

    /* ----------------------------------------------------------------------
       Auth Modal Logic
    ---------------------------------------------------------------------- */
    let postLoginCallback = null;

    function openAuthModal(tab = "login", onSuccess = null) {
        injectModals();
        bindGlobalEvents();
        postLoginCallback = typeof onSuccess === "function" ? onSuccess : null;
        switchAuthTab(tab);
        document.getElementById("authModal").classList.add("open");
        initGoogleSignInButton();
    }

    function closeAuthModal() {
        document.getElementById("authModal")?.classList.remove("open");
    }

    function switchAuthTab(tab) {
        const loginForm = document.getElementById("loginForm");
        const registerForm = document.getElementById("registerForm");
        const title = document.getElementById("authModalTitle");
        const subtitle = document.getElementById("authModalSubtitle");

        document.querySelectorAll(".auth-tab").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.authTab === tab);
        });

        document.getElementById("loginFormError").textContent = "";
        document.getElementById("registerFormError").textContent = "";

        if (tab === "register") {
            loginForm.style.display = "none";
            registerForm.style.display = "block";
            title.textContent = "Daftar Akun EbookHub";
            subtitle.textContent = "Satu akun untuk membeli produk dan mendaftar sebagai penjual terverifikasi.";
        } else {
            loginForm.style.display = "block";
            registerForm.style.display = "none";
            title.textContent = "Masuk ke EbookHub";
            subtitle.textContent = "Akses perpustakaan pembelian dan dashboard toko Anda.";
        }
    }

    /* ----------------------------------------------------------------------
       Seller Verification Modal (Toko + Rekening + OTP — Tanpa KTP)
    ---------------------------------------------------------------------- */
    let activeOtpCode = null;
    let postVerifyCallback = null;

    function openSellerVerificationModal(onVerified = null) {
        const user = getCurrentUser();
        if (!user) {
            openAuthModal("login", () => openSellerVerificationModal(onVerified));
            return;
        }
        injectModals();
        bindGlobalEvents();
        postVerifyCallback = typeof onVerified === "function" ? onVerified : null;
        renderSellerVerificationModal();
        document.getElementById("sellerVerifyModal").classList.add("open");
    }

    function closeSellerVerificationModal() {
        document.getElementById("sellerVerifyModal")?.classList.remove("open");
    }

    function renderSellerVerificationModal() {
        const user = getCurrentUser();
        const body = document.getElementById("sellerVerifyBody");
        if (!user || !body) return;

        const ver = user.sellerVerification || { status: "unverified" };

        if (ver.status === "verified") {
            body.innerHTML = `
                <div style="margin-bottom:16px;">
                    <span class="badge-status badge-verified">${VERIFIED_ICON_SVG} Penjual Terverifikasi</span>
                    <h3 id="sellerVerifyTitle" style="font-family:var(--font-serif);font-size:1.5rem;margin-top:8px;">Akun Penjual Anda Aktif</h3>
                    <p style="font-size:0.9rem;color:var(--muted);">Profil toko, WhatsApp, dan rekening pencairan Anda telah terverifikasi di Supabase. Anda dapat langsung mengunggah dan menjual produk digital.</p>
                </div>
                <div class="verify-status-card">
                    <div class="detail-specs" style="border:none;padding:0;background:transparent;">
                        <div><span>Nama Toko</span><strong>${escapeHtml(ver.storeName)}</strong></div>
                        <div><span>Kategori Utama</span><strong>${escapeHtml(ver.category || "-")}</strong></div>
                        <div><span>WhatsApp</span><strong>${escapeHtml(ver.whatsapp)}</strong></div>
                        <div><span>Rekening Pencairan</span><strong>${escapeHtml(ver.bankName)} · ${escapeHtml(maskAccount(ver.bankAccount))} (${escapeHtml(ver.bankHolder)})</strong></div>
                        <div><span>Tanggal Disetujui</span><strong>${ver.verifiedAt ? new Date(ver.verifiedAt).toLocaleString("id-ID") : "-"}</strong></div>
                    </div>
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-primary" id="svGoSellBtn">Tambah Produk Baru</button>
                    <a href="${location.pathname.includes("/ebook/") ? "../seller.html" : "seller.html"}" class="btn btn-secondary">Buka Profil Penjual</a>
                    <button type="button" class="btn btn-ghost" id="svCloseBtn">Tutup</button>
                </div>
            `;
            body.querySelector("#svGoSellBtn")?.addEventListener("click", () => {
                closeSellerVerificationModal();
                if (typeof window.openSellModal === "function") {
                    window.openSellModal();
                } else {
                    window.location.href = "index.html#jual-produk";
                }
            });
            body.querySelector("#svCloseBtn")?.addEventListener("click", closeSellerVerificationModal);
            return;
        }

        if (ver.status === "pending") {
            body.innerHTML = `
                <div style="margin-bottom:16px;">
                    <span class="badge-status badge-pending">Sedang Ditinjau</span>
                    <h3 id="sellerVerifyTitle" style="font-family:var(--font-serif);font-size:1.5rem;margin-top:8px;">Pengajuan Verifikasi Penjual Diterima</h3>
                    <p style="font-size:0.9rem;color:var(--muted);">Data toko dan rekening pencairan Anda sudah tersimpan di database Supabase.</p>
                </div>

                <div class="verify-status-card">
                    <strong style="font-size:0.86rem;display:block;margin-bottom:8px;">Ringkasan Data Pengajuan</strong>
                    <ul class="verify-checklist">
                        <li>${VERIFIED_ICON_SVG} <span>Nama Toko: <strong>${escapeHtml(ver.storeName)}</strong> (${escapeHtml(ver.category)})</span></li>
                        <li>${VERIFIED_ICON_SVG} <span>WhatsApp Aktif: <strong>${escapeHtml(ver.whatsapp)}</strong></span></li>
                        <li>${VERIFIED_ICON_SVG} <span>Rekening Pencairan: <strong>${escapeHtml(ver.bankName)}</strong> · ${escapeHtml(maskAccount(ver.bankAccount))} a.n. ${escapeHtml(ver.bankHolder)}</span></li>
                        <li>${VERIFIED_ICON_SVG} <span>Kode OTP Email telah dikonfirmasi</span></li>
                    </ul>
                    <p style="font-size:0.8rem;color:var(--muted);margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">
                        Demi keamanan marketplace, persetujuan akhir hanya dilakukan oleh Admin EbookHub. Setelah disetujui, klik tombol <strong>Cek Status Terbaru</strong> di bawah ini.
                    </p>
                </div>

                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-primary" id="svRefreshStatusBtn">Cek Status Terbaru</button>
                    <button type="button" class="btn btn-secondary" id="svEditAgainBtn">Ubah Data Pengajuan</button>
                </div>
            `;

            body.querySelector("#svRefreshStatusBtn")?.addEventListener("click", async () => {
                const btn = body.querySelector("#svRefreshStatusBtn");
                btn.disabled = true;
                btn.textContent = "Memeriksa...";
                const updatedUser = await refreshProfile();
                btn.disabled = false;
                btn.textContent = "Cek Status Terbaru";

                if (updatedUser?.sellerVerification?.status === "verified") {
                    showToast("Selamat! Akun Anda sudah disetujui sebagai Penjual Terverifikasi.", "success");
                    if (postVerifyCallback) {
                        const cb = postVerifyCallback;
                        postVerifyCallback = null;
                        closeSellerVerificationModal();
                        cb();
                        return;
                    }
                } else {
                    showToast("Pengajuan Anda masih dalam tahap peninjauan admin.", "info");
                }
                renderSellerVerificationModal();
            });

            body.querySelector("#svEditAgainBtn")?.addEventListener("click", async () => {
                await window.sb.from("profiles").update({ seller_status: "unverified" }).eq("id", user.id);
                await refreshProfile();
                renderSellerVerificationModal();
            });
            return;
        }

        // Unverified / Form View (Tanpa KTP)
        activeOtpCode = null;

        body.innerHTML = `
            <h3 id="sellerVerifyTitle" style="font-family:var(--font-serif);font-size:1.5rem;margin-bottom:4px;">Verifikasi Penjual EbookHub</h3>
            <p style="font-size:0.88rem;color:var(--muted);margin-bottom:18px;">
                Lengkapi profil toko, rekening pencairan dana, dan verifikasi kode OTP untuk mulai menjual produk digital di EbookHub.
            </p>

            <form id="sellerVerifyForm">
                <div class="verify-section-box">
                    <div class="verify-section-title">1. Informasi Toko &amp; Kreator</div>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="svStoreName">Nama Toko / Nama Kreator *</label>
                            <input type="text" id="svStoreName" class="form-control" value="${escapeHtml(ver.storeName || user.name)}" placeholder="Contoh: Pustaka Karya Studio" required>
                        </div>
                        <div class="form-group">
                            <label for="svWhatsapp">Nomor WhatsApp Aktif *</label>
                            <input type="tel" id="svWhatsapp" class="form-control" value="${escapeHtml(ver.whatsapp || "")}" placeholder="081234567890" required>
                        </div>
                    </div>
                    <div class="form-row-2">
                        <div class="form-group" style="margin-bottom:0;">
                            <label for="svCategory">Kategori Utama Produk *</label>
                            <select id="svCategory" class="form-control" required>
                                <option value="Semua Kategori">Semua Kategori</option>
                                <option value="Bisnis">Bisnis</option>
                                <option value="Produktivitas">Produktivitas</option>
                                <option value="Worksheet">Worksheet</option>
                                <option value="Template Desain">Template Desain</option>
                                <option value="E-Course">E-Course</option>
                                <option value="Programming & AI">Programming &amp; AI</option>
                            </select>
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label for="svPortfolio">Link Portofolio / Media Sosial (Opsional)</label>
                            <input type="url" id="svPortfolio" class="form-control" value="${escapeHtml(ver.portfolio || "")}" placeholder="https://instagram.com/tokoanda">
                        </div>
                    </div>
                </div>

                <div class="verify-section-box">
                    <div class="verify-section-title">2. Rekening Pencairan Hasil Penjualan</div>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="svBankName">Bank / E-Wallet *</label>
                            <select id="svBankName" class="form-control" required>
                                <optgroup label="E-Wallet">
                                    <option value="DANA">DANA</option>
                                    <option value="GoPay">GoPay</option>
                                    <option value="OVO">OVO</option>
                                    <option value="ShopeePay">ShopeePay</option>
                                    <option value="LinkAja">LinkAja</option>
                                    <option value="Sakuku">Sakuku</option>
                                    <option value="DOKU">DOKU</option>
                                </optgroup>
                                <optgroup label="Bank Nasional">
                                    <option value="BCA">Bank BCA</option>
                                    <option value="Mandiri">Bank Mandiri</option>
                                    <option value="BRI">Bank BRI</option>
                                    <option value="BNI">Bank BNI</option>
                                    <option value="BSI">Bank Syariah Indonesia (BSI)</option>
                                    <option value="BTN">Bank BTN</option>
                                    <option value="CIMB Niaga">Bank CIMB Niaga</option>
                                    <option value="Danamon">Bank Danamon</option>
                                    <option value="Permata">Bank Permata</option>
                                    <option value="OCBC">Bank OCBC</option>
                                    <option value="Maybank">Bank Maybank</option>
                                    <option value="Mega">Bank Mega</option>
                                    <option value="Panin">Bank Panin</option>
                                    <option value="Muamalat">Bank Muamalat</option>
                                    <option value="Sinarmas">Bank Sinarmas</option>
                                    <option value="Bank BJB">Bank BJB</option>
                                    <option value="Bank DKI">Bank DKI</option>
                                    <option value="Bank Jatim">Bank Jatim</option>
                                    <option value="Bank Jateng">Bank Jateng</option>
                                </optgroup>
                                <optgroup label="Bank Digital">
                                    <option value="SeaBank">SeaBank</option>
                                    <option value="Bank Jago">Bank Jago</option>
                                    <option value="Blu by BCA Digital">Blu by BCA Digital</option>
                                    <option value="Jenius (BTPN)">Jenius (SMBC / BTPN)</option>
                                    <option value="Bank Neo Commerce">Bank Neo Commerce (BNC)</option>
                                    <option value="Allo Bank">Allo Bank</option>
                                    <option value="Superbank">Superbank</option>
                                    <option value="LINE Bank">LINE Bank</option>
                                    <option value="Krom Bank">Krom Bank</option>
                                    <option value="Hibank">Hibank</option>
                                </optgroup>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="svBankAccount">Nomor Rekening / E-Wallet *</label>
                            <input type="text" id="svBankAccount" class="form-control" inputmode="numeric" value="${escapeHtml(ver.bankAccount || "")}" placeholder="Contoh: 1234567890" required>
                        </div>
                    </div>
                    <div class="form-group" style="margin-bottom:0;">
                        <label for="svBankHolder">Nama Pemilik Rekening *</label>
                        <input type="text" id="svBankHolder" class="form-control" value="${escapeHtml(ver.bankHolder || user.name)}" required>
                    </div>
                </div>

                <div class="verify-section-box">
                    <div class="verify-section-title">3. Konfirmasi OTP &amp; Pernyataan Orisinalitas</div>
                    <div class="form-group">
                        <label for="svOtpInput">Kode Verifikasi 6 Digit (${escapeHtml(user.email)}) *</label>
                        <div class="otp-row">
                            <input type="text" id="svOtpInput" class="form-control" inputmode="numeric" maxlength="6" placeholder="000000" required>
                            <button type="button" class="btn btn-secondary btn-sm" id="svSendOtpBtn">Kirim Kode OTP</button>
                        </div>
                        <div id="svOtpNotice" class="form-hint" style="color:var(--brand);font-weight:600;"></div>
                    </div>

                    <label class="checkbox-row">
                        <input type="checkbox" id="svAgreeOriginal" required>
                        <span>Saya menyatakan bahwa seluruh produk digital yang saya jual adalah karya orisinal atau memiliki lisensi distribusi resmi, dan saya bersedia akun toko dinonaktifkan jika terbukti melanggar hak cipta.</span>
                    </label>
                </div>

                <div class="form-error" id="svFormError"></div>
                <button type="submit" class="btn btn-primary btn-full btn-lg" id="svSubmitBtn">Kirim Pengajuan Verifikasi Penjual</button>
            </form>
        `;

        if (ver.category) {
            const catEl = body.querySelector("#svCategory");
            if (catEl && Array.from(catEl.options).some(o => o.value === ver.category)) catEl.value = ver.category;
        }
        if (ver.bankName) {
            const bankEl = body.querySelector("#svBankName");
            if (bankEl && Array.from(bankEl.options).some(o => o.value === ver.bankName)) bankEl.value = ver.bankName;
        }

        let otpCountdownTimer = null;
        const startOtpCooldown = (btn, sec = 60) => {
            if (!btn) return;
            if (otpCountdownTimer) clearInterval(otpCountdownTimer);
            let remaining = Math.max(1, Math.floor(sec));
            btn.disabled = true;
            btn.textContent = `Kirim Ulang (${remaining}s)`;
            otpCountdownTimer = setInterval(() => {
                remaining -= 1;
                if (remaining <= 0) {
                    clearInterval(otpCountdownTimer);
                    otpCountdownTimer = null;
                    btn.disabled = false;
                    btn.textContent = "Kirim Ulang OTP";
                } else {
                    btn.textContent = `Kirim Ulang (${remaining}s)`;
                }
            }, 1000);
        };

        const parseInvokeError = async (error, fallbackMsg) => {
            let msg = error?.message || fallbackMsg;
            try {
                if (error?.context && typeof error.context.json === "function") {
                    const errBody = await error.context.json();
                    if (errBody?.error) return { message: errBody.error, retryAfter: errBody.retry_after || 0 };
                }
            } catch (_) {}
            return { message: msg, retryAfter: 0 };
        };

        body.querySelector("#svSendOtpBtn")?.addEventListener("click", async e => {
            const btn = e.currentTarget;
            const notice = body.querySelector("#svOtpNotice");
            const errEl = body.querySelector("#svFormError");
            if (errEl) errEl.textContent = "";
            if (!window.sb) {
                if (errEl) errEl.textContent = "Koneksi Supabase belum siap.";
                return;
            }

            btn.disabled = true;
            btn.textContent = "Mengirim...";
            if (notice) {
                notice.style.color = "var(--muted)";
                notice.textContent = `Mengirim kode OTP ke ${user.email}...`;
            }

            const { data, error } = await window.sb.functions.invoke("seller-otp", {
                body: { action: "send" }
            });

            if (error || data?.error) {
                const parsed = error ? await parseInvokeError(error, "Gagal mengirim kode OTP.") : { message: data.error, retryAfter: data.retry_after || 0 };
                if (notice) {
                    notice.style.color = "#c62828";
                    notice.textContent = parsed.message;
                }
                if (parsed.retryAfter > 0) {
                    startOtpCooldown(btn, parsed.retryAfter);
                } else {
                    btn.disabled = false;
                    btn.textContent = "Kirim Kode OTP";
                }
                showToast(parsed.message, "error");
                return;
            }

            if (notice) {
                notice.style.color = "var(--brand)";
                notice.textContent = `Kode OTP 6 digit telah dikirim ke ${user.email}. Cek kotak masuk atau folder spam (berlaku 10 menit).`;
            }
            showToast("Kode OTP berhasil dikirim ke email Anda!", "success");
            startOtpCooldown(btn, Number(data?.cooldown || 60));
        });

        body.querySelector("#sellerVerifyForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const errEl = body.querySelector("#svFormError");
            const submitBtn = body.querySelector("#svSubmitBtn");
            errEl.textContent = "";

            const storeName = body.querySelector("#svStoreName").value.trim();
            const whatsapp = body.querySelector("#svWhatsapp").value.trim();
            const category = body.querySelector("#svCategory").value;
            const portfolio = body.querySelector("#svPortfolio").value.trim();
            const bankName = body.querySelector("#svBankName").value;
            const bankAccount = body.querySelector("#svBankAccount").value.replace(/\D/g, "");
            const bankHolder = body.querySelector("#svBankHolder").value.trim();
            const otpVal = body.querySelector("#svOtpInput").value.replace(/\D/g, "");
            const agreed = body.querySelector("#svAgreeOriginal").checked;

            if (storeName.length < 3) {
                errEl.textContent = "Nama toko minimal 3 karakter.";
                return;
            }
            if (!/^(\+62|62|0)8[1-9][0-9]{7,11}$/.test(whatsapp.replace(/[\s-]/g, ""))) {
                errEl.textContent = "Masukkan nomor WhatsApp Indonesia yang valid (contoh: 081234567890).";
                return;
            }
            if (bankAccount.length < 8) {
                errEl.textContent = "Nomor rekening / e-wallet minimal 8 digit.";
                return;
            }
            if (otpVal.length !== 6) {
                errEl.textContent = "Masukkan kode OTP 6 digit yang dikirim ke email Anda.";
                return;
            }
            if (!agreed) {
                errEl.textContent = "Anda harus menyetujui pernyataan orisinalitas karya.";
                return;
            }

            submitBtn.disabled = true;
            submitBtn.textContent = "Memverifikasi OTP...";

            const { data, error } = await window.sb.functions.invoke("seller-otp", {
                body: {
                    action: "verify",
                    code: otpVal,
                    store_name: storeName,
                    whatsapp,
                    store_category: category,
                    portfolio,
                    bank_name: bankName,
                    bank_account: bankAccount,
                    bank_holder: bankHolder
                }
            });

            if (error || data?.error) {
                const parsed = error ? await parseInvokeError(error, "Gagal memverifikasi OTP.") : { message: data.error };
                errEl.textContent = parsed.message;
                submitBtn.disabled = false;
                submitBtn.textContent = "Kirim Pengajuan Verifikasi Penjual";
                return;
            }

            if (otpCountdownTimer) {
                clearInterval(otpCountdownTimer);
                otpCountdownTimer = null;
            }
            await refreshProfile();
            showToast("OTP valid! Pengajuan verifikasi penjual berhasil dikirim.", "success");
            renderSellerVerificationModal();
        });
    }

    /* ----------------------------------------------------------------------
       Account Dashboard Modal
    ---------------------------------------------------------------------- */
    function openAccountModal(defaultTab = "profile") {
        const user = getCurrentUser();
        if (!user) {
            openAuthModal("login");
            return;
        }
        injectModals();
        bindGlobalEvents();
        renderAccountDashboard(defaultTab);
        document.getElementById("accountModal").classList.add("open");
    }

    function renderAccountDashboard(tab = "profile") {
        const user = getCurrentUser();
        const body = document.getElementById("accountModalBody");
        if (!user || !body) return;

        const ver = user.sellerVerification || { status: "unverified" };
        const orders = getOrders();
        const myProducts = typeof getAllProducts === "function"
            ? getAllProducts().filter(p => p.sellerId === user.id || p.sellerEmail?.toLowerCase() === user.email.toLowerCase())
            : [];

        const totalSalesCount = myProducts.reduce((sum, p) => sum + Number(p.sales || 0), 0);
        const totalRevenue = myProducts.reduce((sum, p) => sum + (Number(p.sales || 0) * Number(p.price || 0)), 0);

        const statusBadgeHtml = ver.status === "verified"
            ? `<span class="badge-status badge-verified">${VERIFIED_ICON_SVG} Penjual Terverifikasi</span>`
            : ver.status === "pending"
                ? `<span class="badge-status badge-pending">Verifikasi Sedang Ditinjau</span>`
                : `<span class="badge-status badge-unverified">Akun Pembeli</span>`;

        const fmt = typeof formatRupiah === "function" ? formatRupiah : (n => "Rp " + n);
        const sellerPageHref = location.pathname.includes("/ebook/") ? "../seller.html" : "seller.html";
        const adminPageHref = location.pathname.includes("/ebook/") ? "../admin.html" : "admin.html";
        const wishIds = getWishlistIds();
        const wishProducts = typeof getAllProducts === "function"
            ? getAllProducts().filter(p => wishIds.has(String(p.id)))
            : [];
        const activeOrders = orders.filter(o => (o.status || "paid") === "paid" || o.status === "pending");
        const cancelledOrders = orders.filter(o => o.status === "cancelled" || o.status === "expired" || o.status === "failed");
        const paidOrdersCount = orders
            .filter(o => (o.status || "paid") === "paid")
            .reduce((acc, o) => acc + (o.items?.length || 0), 0);

        let contentHtml = "";

        if (tab === "profile") {
            contentHtml = `
                <div style="display:flex;align-items:center;gap:14px;padding:16px;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-md);margin-bottom:16px;flex-wrap:wrap;">
                    <div class="user-avatar" style="width:52px;height:52px;font-size:1.3rem;">${escapeHtml(user.name.charAt(0).toUpperCase())}</div>
                    <div style="flex:1;min-width:180px;">
                        <h4 style="font-size:1.1rem;margin-bottom:2px;">${escapeHtml(user.name)}</h4>
                        <div style="font-size:0.85rem;color:var(--muted);margin-bottom:6px;">${escapeHtml(user.email)}</div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            ${statusBadgeHtml}
                            ${user.role === "admin" ? `<span class="badge-status badge-verified">Admin Platform</span>` : ""}
                        </div>
                    </div>
                </div>

                <div class="stat-grid-3">
                    <div class="stat-tile">
                        <span>Produk Dibeli</span>
                        <strong>${paidOrdersCount}</strong>
                    </div>
                    <div class="stat-tile">
                        <span>Wishlist</span>
                        <strong>${wishProducts.length}</strong>
                    </div>
                    <div class="stat-tile">
                        <span>Produk Dijual</span>
                        <strong>${myProducts.length}</strong>
                    </div>
                </div>

                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                    ${ver.status === "verified"
                        ? `<button type="button" class="btn btn-primary btn-sm" id="accOpenSellBtn">+ Tambah Produk</button>`
                        : `<button type="button" class="btn btn-primary btn-sm" id="accStartVerifyBtn">${ver.status === "pending" ? "Lihat Status Verifikasi" : "Verifikasi Jadi Penjual"}</button>`
                    }
                    <a href="${sellerPageHref}" class="btn btn-secondary btn-sm">Buka Profil Penjual</a>
                    ${user.role === "admin" ? `<a href="${adminPageHref}" class="btn btn-primary btn-sm">Dashboard Admin</a>` : ""}
                    <button type="button" class="btn btn-danger-soft" id="accLogoutBtn">Keluar dari Akun</button>
                </div>
            `;
        } else if (tab === "orders") {
            if (!activeOrders.length) {
                contentHtml = `<p style="color:var(--muted);padding:20px 0;">Belum ada pembelian aktif. Pilih produk di katalog untuk mulai belajar atau menggunakan template.</p>`;
            } else {
                contentHtml = activeOrders.map(order => {
                    const st = order.status || "paid";
                    const stBadge = st === "paid"
                        ? `<span class="badge-status badge-verified">Lunas · ${escapeHtml(order.paymentMethod)}</span>`
                        : `<span class="badge-status badge-pending">Menunggu Pembayaran · ${escapeHtml(order.paymentMethod)}</span>`;

                    return `
                    <div class="account-list-item" style="flex-direction:column;align-items:stretch;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                            <strong>Pesanan #${escapeHtml(order.id)}</strong>
                            ${stBadge}
                        </div>
                        <div style="font-size:0.82rem;color:var(--muted);margin:4px 0 8px;">
                            ${new Date(order.date).toLocaleString("id-ID")} · Total: <strong style="color:var(--ink);">${fmt(order.omqrisTotalAmount || (order.total + order.serviceFee))}</strong>
                            ${order.couponCode ? ` · Kupon <strong>${escapeHtml(order.couponCode)}</strong> (-${fmt(order.discountAmount)})` : ""}
                        </div>
                        ${st === "pending" ? `
                            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                                ${order.omqrisPaymentUrl ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(order.omqrisPaymentUrl)}" target="_blank" rel="noopener noreferrer">Lanjutkan Pembayaran QRIS</a>` : ""}
                                ${order.snapToken ? `<button type="button" class="btn btn-primary btn-sm" data-resume-snap="${escapeHtml(order.snapToken)}">Lanjutkan Pembayaran</button>` : ""}
                                <button type="button" class="btn btn-secondary btn-sm" data-refresh-orders="1">Cek Status</button>
                                <button type="button" class="btn btn-danger-soft" data-cancel-order="${escapeHtml(order.id)}">Batalkan Pesanan</button>
                            </div>
                        ` : ""}
                        <div style="display:flex;flex-direction:column;gap:6px;">
                            ${(order.items || []).map(item => `
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;background:var(--bg);padding:9px 12px;border-radius:var(--r-xs);border:1px solid var(--border);flex-wrap:wrap;">
                                    <span style="font-size:0.86rem;font-weight:600;flex:1;min-width:140px;">${escapeHtml(item.title)}</span>
                                    ${st === "paid" ? `
                                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                                            <button type="button" class="btn btn-secondary btn-sm" data-open-review-id="${escapeHtml(item.id)}" data-open-review-title="${escapeHtml(item.title)}">&#9733; Beri Ulasan</button>
                                            <button type="button" class="btn btn-primary btn-sm" data-secure-order-file="${escapeHtml(item.id)}" data-legacy-drive="${escapeHtml(item.drive || "")}">Akses File</button>
                                        </div>
                                    ` : `<span style="font-size:0.78rem;color:var(--muted);">Akses terbuka setelah lunas</span>`}
                                </div>
                            `).join("")}
                        </div>
                    </div>
                `;
                }).join("");
            }
        } else if (tab === "cancelled") {
            if (!cancelledOrders.length) {
                contentHtml = `<p style="color:var(--muted);padding:20px 0;">Tidak ada riwayat pembatalan pesanan.</p>`;
            } else {
                contentHtml = cancelledOrders.map(order => {
                    const st = order.status;
                    const stBadge = st === "cancelled"
                        ? `<span class="badge-status badge-unverified">Dibatalkan</span>`
                        : st === "expired"
                            ? `<span class="badge-status badge-unverified">Kadaluarsa</span>`
                            : `<span class="badge-status badge-unverified">Gagal</span>`;

                    return `
                    <div class="account-list-item" style="flex-direction:column;align-items:stretch;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                            <strong>Pesanan #${escapeHtml(order.id)}</strong>
                            ${stBadge}
                        </div>
                        <div style="font-size:0.82rem;color:var(--muted);margin:4px 0 8px;">
                            ${new Date(order.date).toLocaleString("id-ID")} · Total: <strong style="color:var(--ink);">${fmt(order.total)}</strong> · ${escapeHtml(order.paymentMethod)}
                        </div>
                        <div style="display:flex;flex-direction:column;gap:6px;">
                            ${(order.items || []).map(item => `
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;background:var(--bg);padding:9px 12px;border-radius:var(--r-xs);border:1px solid var(--border);flex-wrap:wrap;">
                                    <span style="font-size:0.86rem;font-weight:600;flex:1;min-width:140px;">${escapeHtml(item.title)}</span>
                                    <button type="button" class="btn btn-secondary btn-sm" data-wish-detail="${escapeHtml(item.id)}">Lihat Produk</button>
                                </div>
                            `).join("")}
                        </div>
                    </div>
                `;
                }).join("");
            }
        } else if (tab === "wishlist") {
            if (!wishProducts.length) {
                contentHtml = `<p style="color:var(--muted);padding:20px 0;">Wishlist Anda masih kosong. Klik ikon hati pada kartu produk untuk menyimpan produk incaran.</p>`;
            } else {
                contentHtml = wishProducts.map(p => `
                    <div class="account-list-item">
                        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                            <img class="account-prod-thumb" src="${escapeHtml(sanitizeUrl(p.image, true))}" alt="${escapeHtml(p.title)}" width="64" height="64" loading="lazy" decoding="async">
                            <div style="min-width:0;">
                                <strong style="display:block;font-size:0.92rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.title)}</strong>
                                <span style="font-size:0.8rem;color:var(--muted);">${escapeHtml(p.category)} · ${fmt(p.price)}</span>
                            </div>
                        </div>
                        <div style="display:flex;gap:6px;flex-shrink:0;">
                            <button type="button" class="btn btn-secondary btn-sm" data-wish-detail="${escapeHtml(p.id)}">Lihat</button>
                            <button type="button" class="btn btn-danger-soft" data-wish-remove="${escapeHtml(p.id)}">Hapus</button>
                        </div>
                    </div>
                `).join("");
            }
        } else if (tab === "verification") {
            if (ver.status === "verified") {
                contentHtml = `
                    <div class="verify-status-card">
                        <div style="margin-bottom:10px;">${statusBadgeHtml}</div>
                        <strong style="display:block;font-size:1rem;margin-bottom:4px;">${escapeHtml(ver.storeName)}</strong>
                        <p style="font-size:0.86rem;color:var(--muted);margin-bottom:12px;">Profil toko, nomor WhatsApp, dan rekening pencairan Anda telah terverifikasi.</p>
                        <div class="detail-specs" style="background:var(--surface);">
                            <div><span>Kategori Utama</span><strong>${escapeHtml(ver.category || "-")}</strong></div>
                            <div><span>WhatsApp</span><strong>${escapeHtml(ver.whatsapp || "-")}</strong></div>
                            <div><span>Rekening</span><strong>${escapeHtml(ver.bankName)} · ${escapeHtml(maskAccount(ver.bankAccount))}</strong></div>
                            <div><span>Disetujui</span><strong>${ver.verifiedAt ? new Date(ver.verifiedAt).toLocaleDateString("id-ID") : "-"}</strong></div>
                        </div>
                    </div>
                `;
            } else if (ver.status === "pending") {
                contentHtml = `
                    <div class="verify-status-card">
                        <div style="margin-bottom:10px;">${statusBadgeHtml}</div>
                        <strong style="display:block;font-size:1rem;margin-bottom:4px;">Pengajuan sedang ditinjau untuk toko "${escapeHtml(ver.storeName)}"</strong>
                        <p style="font-size:0.86rem;color:var(--muted);margin-bottom:14px;">Anda dapat melihat detail pengajuan atau menyelesaikan verifikasi pada jendela verifikasi penjual.</p>
                        <button type="button" class="btn btn-primary btn-sm" id="accOpenVerifyModalBtn">Buka Status Verifikasi</button>
                    </div>
                `;
            } else {
                contentHtml = `
                    <div class="verify-status-card">
                        <strong style="display:block;font-size:1rem;margin-bottom:6px;">Belum Terverifikasi Sebagai Penjual</strong>
                        <p style="font-size:0.86rem;color:var(--muted);margin-bottom:14px;">
                            Sebelum menjual produk digital di EbookHub, Anda perlu melengkapi profil toko, nomor WhatsApp aktif, rekening pencairan dana, serta konfirmasi kode OTP.
                        </p>
                        <button type="button" class="btn btn-primary btn-sm" id="accOpenVerifyModalBtn">Ajukan Verifikasi Penjual</button>
                    </div>
                `;
            }
        } else if (tab === "selling") {
            if (ver.status !== "verified") {
                contentHtml = `
                    <div class="verify-status-card">
                        <div style="margin-bottom:8px;">${statusBadgeHtml}</div>
                        <strong style="display:block;font-size:1rem;margin-bottom:6px;">Verifikasi Penjual Diperlukan</strong>
                        <p style="font-size:0.86rem;color:var(--muted);margin-bottom:14px;">
                            ${ver.status === "pending"
                                ? "Pengajuan verifikasi penjual Anda masih dalam tahap peninjauan. Setelah disetujui, Anda dapat menerbitkan dan mengelola produk di sini."
                                : "Selesaikan verifikasi penjual terlebih dahulu agar produk digital Anda tampil dengan lencana terverifikasi di katalog."
                            }
                        </p>
                        <button type="button" class="btn btn-primary btn-sm" id="accOpenVerifyModalBtn">
                            ${ver.status === "pending" ? "Lihat Status Verifikasi" : "Mulai Verifikasi Penjual"}
                        </button>
                    </div>
                `;
            } else {
                contentHtml = `
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
                        <div>
                            <strong style="display:inline-flex;align-items:center;gap:5px;font-size:0.95rem;">${escapeHtml(ver.storeName)} ${VERIFIED_ICON_SVG}</strong>
                            <div style="font-size:0.82rem;color:var(--muted);">${myProducts.length} produk aktif · ${totalSalesCount} terjual · ${fmt(totalRevenue)}</div>
                        </div>
                        <div style="display:flex;gap:8px;flex-wrap:wrap;">
                            <button type="button" class="btn btn-primary btn-sm" id="accOpenSellBtn2">+ Tambah Produk</button>
                            <a href="${sellerPageHref}" class="btn btn-secondary btn-sm">Halaman Profil Penjual</a>
                        </div>
                    </div>
                    ${!myProducts.length
                        ? `<p style="color:var(--muted);padding:16px 0;">Toko Anda belum memiliki produk. Klik "+ Tambah Produk" untuk menerbitkan produk digital pertama Anda.</p>`
                        : myProducts.map(p => `
                            <div class="account-list-item">
                                <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                                    <img class="account-prod-thumb" src="${escapeHtml(sanitizeUrl(p.image, true))}" alt="${escapeHtml(p.title)}" width="64" height="64" loading="lazy" decoding="async">
                                    <div style="min-width:0;">
                                        <strong style="display:block;font-size:0.92rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.title)}</strong>
                                        <span style="font-size:0.8rem;color:var(--muted);">${escapeHtml(p.category)} · ${fmt(p.price)} · ${Number(p.sales || 0)} terjual</span>
                                    </div>
                                </div>
                                <div style="display:flex;gap:6px;flex-shrink:0;">
                                    <button type="button" class="btn btn-secondary btn-sm" data-edit-product="${p.id}">Edit</button>
                                    <button type="button" class="btn btn-danger-soft" data-delete-product="${p.id}">Hapus</button>
                                </div>
                            </div>
                        `).join("")
                    }
                `;
            }
        }

        body.innerHTML = `
            <h3 style="font-family:var(--font-serif);font-size:1.45rem;margin-bottom:12px;">Akun Saya</h3>
            <div class="account-tabs">
                <button type="button" class="account-tab ${tab === "profile" ? "active" : ""}" data-acc-tab="profile">Profil</button>
                <button type="button" class="account-tab ${tab === "orders" ? "active" : ""}" data-acc-tab="orders">Pembelian (${activeOrders.length})</button>
                <button type="button" class="account-tab ${tab === "cancelled" ? "active" : ""}" data-acc-tab="cancelled">Pembatalan (${cancelledOrders.length})</button>
                <button type="button" class="account-tab ${tab === "wishlist" ? "active" : ""}" data-acc-tab="wishlist">Wishlist (${wishProducts.length})</button>
                <button type="button" class="account-tab ${tab === "verification" ? "active" : ""}" data-acc-tab="verification">Verifikasi Penjual</button>
                <button type="button" class="account-tab ${tab === "selling" ? "active" : ""}" data-acc-tab="selling">Toko Saya (${myProducts.length})</button>
            </div>
            <div>${contentHtml}</div>
        `;

        body.querySelectorAll("[data-acc-tab]").forEach(btn => {
            btn.addEventListener("click", () => renderAccountDashboard(btn.dataset.accTab));
        });

        body.querySelectorAll("[data-resume-snap]").forEach(btn => {
            btn.addEventListener("click", () => resumeMidtransPayment(btn.dataset.resumeSnap));
        });

        body.querySelectorAll("[data-refresh-orders]").forEach(btn => {
            btn.addEventListener("click", async () => {
                btn.disabled = true;
                btn.textContent = "Memeriksa...";
                await fetchUserOrders(user.id);
                renderAccountDashboard("orders");
                showToast("Status pesanan diperbarui.", "info");
            });
        });

        body.querySelectorAll("[data-cancel-order]").forEach(btn => {
            btn.addEventListener("click", () => {
                const orderId = btn.dataset.cancelOrder;
                const targetOrder = orders.find(o => String(o.id) === String(orderId));
                if (targetOrder) {
                    openCancelOrderModal(targetOrder);
                }
            });
        });

        body.querySelectorAll("[data-wish-remove]").forEach(btn => {
            btn.addEventListener("click", async () => {
                await toggleWishlist(btn.dataset.wishRemove);
                renderAccountDashboard("wishlist");
            });
        });

        body.querySelectorAll("[data-wish-detail]").forEach(btn => {
            btn.addEventListener("click", () => {
                document.getElementById("accountModal")?.classList.remove("open");
                if (typeof window.openProductDetail === "function") {
                    window.openProductDetail(btn.dataset.wishDetail);
                } else {
                    window.location.href = `index.html#katalog`;
                }
            });
        });

        body.querySelectorAll("[data-secure-order-file]").forEach(btn => {
            btn.addEventListener("click", () => {
                if (typeof window.openSecureProductFile === "function") {
                    window.openSecureProductFile(btn.dataset.secureOrderFile, btn.dataset.legacyDrive || null);
                }
            });
        });

        body.querySelectorAll("[data-open-review-id]").forEach(btn => {
            btn.addEventListener("click", () => {
                document.getElementById("accountModal")?.classList.remove("open");
                openReviewModal(btn.dataset.openReviewId, btn.dataset.openReviewTitle);
            });
        });

        body.querySelector("#accLogoutBtn")?.addEventListener("click", async () => {
            if (window.sb) await window.sb.auth.signOut();
            document.getElementById("accountModal").classList.remove("open");
            showToast("Anda telah keluar dari akun.", "info");
        });

        const openVerify = () => {
            document.getElementById("accountModal").classList.remove("open");
            openSellerVerificationModal(() => openAccountModal("selling"));
        };
        body.querySelector("#accStartVerifyBtn")?.addEventListener("click", openVerify);
        body.querySelector("#accOpenVerifyModalBtn")?.addEventListener("click", openVerify);

        const openSell = () => {
            document.getElementById("accountModal").classList.remove("open");
            if (typeof window.openSellModal === "function") {
                window.openSellModal();
            } else {
                window.location.href = "index.html#jual-produk";
            }
        };
        body.querySelector("#accOpenSellBtn")?.addEventListener("click", openSell);
        body.querySelector("#accOpenSellBtn2")?.addEventListener("click", openSell);

        body.querySelectorAll("[data-edit-product]").forEach(btn => {
            btn.addEventListener("click", () => {
                document.getElementById("accountModal").classList.remove("open");
                if (typeof window.openEditProductModal === "function") {
                    window.openEditProductModal(btn.dataset.editProduct);
                } else {
                    window.location.href = "index.html#jual-produk";
                }
            });
        });

        body.querySelectorAll("[data-delete-product]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const id = String(btn.dataset.deleteProduct);
                if (!confirm("Hapus produk ini dari katalog EbookHub?")) return;
                try {
                    if (typeof window.deleteProductFromSupabase === "function") {
                        await window.deleteProductFromSupabase(id);
                    }
                    showToast("Produk berhasil dihapus.", "info");
                    renderAccountDashboard("selling");
                } catch (err) {
                    showToast("Gagal menghapus produk: " + err.message, "error");
                }
            });
        });
    }

    /* ----------------------------------------------------------------------
       Buyer Rating & Review Modal (Dapat dibuka dari menu Pembelian di halaman mana saja)
    ---------------------------------------------------------------------- */
    async function openReviewModal(productId, productTitle = "Produk Digital") {
        const user = getCurrentUser();
        if (!user) {
            openAuthModal("login", () => openReviewModal(productId, productTitle));
            return;
        }
        injectModals();
        bindGlobalEvents();
        const modal = document.getElementById("reviewModal");
        const body = document.getElementById("reviewModalBody");
        if (!modal || !body) return;

        body.innerHTML = `<p style="color:var(--muted);padding:16px 0;">Memuat ulasan Anda...</p>`;
        modal.classList.add("open");

        let myReview = null;
        if (typeof window.fetchProductReviews === "function") {
            const reviews = await window.fetchProductReviews(productId);
            myReview = reviews.find(r => r.user_id === user.id) || null;
        }

        let selectedRating = myReview ? Number(myReview.rating) : 5;

        body.innerHTML = `
            <span class="badge-status badge-verified" style="margin-bottom:8px;">Pembeli Terverifikasi</span>
            <h3 id="reviewModalTitle" style="font-family:var(--font-serif);font-size:1.4rem;margin-bottom:4px;">${myReview ? "Edit Rating & Ulasan" : "Beri Rating & Ulasan"}</h3>
            <p style="font-size:0.86rem;color:var(--muted);margin-bottom:16px;">${escapeHtml(productTitle)}</p>

            <form id="modalReviewForm">
                <div class="form-group">
                    <label>Penilaian Anda *</label>
                    <div class="star-picker" id="modalStarPicker" role="radiogroup" aria-label="Pilih rating 1 sampai 5 bintang">
                        ${[1, 2, 3, 4, 5].map(n => `
                            <button type="button" class="star-pick-btn ${n <= selectedRating ? "active" : ""}" data-mstar="${n}" aria-label="${n} bintang">&#9733;</button>
                        `).join("")}
                        <span class="star-picker-label" id="modalStarLabel">${selectedRating} / 5</span>
                    </div>
                </div>
                <div class="form-group">
                    <label for="modalReviewComment">Ulasan (Opsional)</label>
                    <textarea id="modalReviewComment" class="form-control" rows="4" maxlength="1000" placeholder="Ceritakan kualitas materi, kemudahan akses, atau manfaat produk ini...">${escapeHtml(myReview?.comment || "")}</textarea>
                </div>
                <div class="form-error" id="modalReviewError"></div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
                    ${myReview ? `<button type="button" class="btn btn-danger-soft" id="modalReviewDeleteBtn" style="margin-right:auto;">Hapus Ulasan</button>` : ""}
                    <button type="button" class="btn btn-secondary" id="modalReviewCancelBtn">Batal</button>
                    <button type="submit" class="btn btn-primary" id="modalReviewSubmitBtn">${myReview ? "Simpan Perubahan" : "Kirim Ulasan"}</button>
                </div>
            </form>
        `;

        const starBtns = body.querySelectorAll("[data-mstar]");
        const starLabel = body.querySelector("#modalStarLabel");
        starBtns.forEach(btn => {
            btn.addEventListener("click", () => {
                selectedRating = Number(btn.dataset.mstar);
                starBtns.forEach(b => b.classList.toggle("active", Number(b.dataset.mstar) <= selectedRating));
                if (starLabel) starLabel.textContent = `${selectedRating} / 5`;
            });
        });

        body.querySelector("#modalReviewCancelBtn")?.addEventListener("click", () => modal.classList.remove("open"));

        body.querySelector("#modalReviewForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const errEl = body.querySelector("#modalReviewError");
            const submitBtn = body.querySelector("#modalReviewSubmitBtn");
            const comment = body.querySelector("#modalReviewComment").value.trim();
            errEl.textContent = "";

            if (typeof window.saveProductReview !== "function") {
                errEl.textContent = "Fitur ulasan belum siap dimuat.";
                return;
            }

            submitBtn.disabled = true;
            submitBtn.textContent = "Menyimpan...";
            try {
                await window.saveProductReview({
                    productId,
                    userId: user.id,
                    userName: user.name,
                    rating: selectedRating,
                    comment
                });
                modal.classList.remove("open");
                showToast("Terima kasih! Rating & ulasan Anda berhasil disimpan.", "success");
            } catch (err) {
                errEl.textContent = "Gagal menyimpan ulasan: " + err.message;
                submitBtn.disabled = false;
                submitBtn.textContent = myReview ? "Simpan Perubahan" : "Kirim Ulasan";
            }
        });

        body.querySelector("#modalReviewDeleteBtn")?.addEventListener("click", async () => {
            if (!myReview || !confirm("Hapus ulasan Anda untuk produk ini?")) return;
            try {
                await window.deleteProductReview(myReview.id);
                modal.classList.remove("open");
                showToast("Ulasan Anda telah dihapus.", "info");
            } catch (err) {
                showToast("Gagal menghapus ulasan: " + err.message, "error");
            }
        });
    }

    /* ----------------------------------------------------------------------
       Global Event Binding
    ---------------------------------------------------------------------- */
    let eventsBound = false;
    function bindGlobalEvents() {
        if (eventsBound) return;
        eventsBound = true;

        const authModal = document.getElementById("authModal");
        document.getElementById("closeAuthModal")?.addEventListener("click", closeAuthModal);
        authModal?.addEventListener("click", e => {
            if (e.target === authModal) closeAuthModal();
        });

        const svModal = document.getElementById("sellerVerifyModal");
        document.getElementById("closeSellerVerifyModal")?.addEventListener("click", closeSellerVerificationModal);
        svModal?.addEventListener("click", e => {
            if (e.target === svModal) closeSellerVerificationModal();
        });

        const accModal = document.getElementById("accountModal");
        document.getElementById("closeAccountModal")?.addEventListener("click", () => accModal.classList.remove("open"));
        accModal?.addEventListener("click", e => {
            if (e.target === accModal) accModal.classList.remove("open");
        });

        const revModal = document.getElementById("reviewModal");
        document.getElementById("closeReviewModal")?.addEventListener("click", () => revModal.classList.remove("open"));
        revModal?.addEventListener("click", e => {
            if (e.target === revModal) revModal.classList.remove("open");
        });

        document.addEventListener("keydown", e => {
            if (e.key === "Escape") {
                document.querySelectorAll(".modal-backdrop.open, .drawer-backdrop.open, .mobile-drawer.open").forEach(el => {
                    el.classList.remove("open");
                });
            }
        });

        document.querySelectorAll(".auth-tab").forEach(btn => {
            btn.addEventListener("click", () => switchAuthTab(btn.dataset.authTab));
        });

        document.querySelectorAll("[data-toggle-pass]").forEach(btn => {
            btn.addEventListener("click", () => {
                const input = document.getElementById(btn.dataset.togglePass);
                if (!input) return;
                const isPwd = input.type === "password";
                input.type = isPwd ? "text" : "password";
                btn.textContent = isPwd ? "Tutup" : "Lihat";
            });
        });

        // Google OAuth via Supabase
        document.getElementById("btnContinueGmail")?.addEventListener("click", async () => {
            if (!window.sb) {
                showToast("Koneksi Supabase belum tersedia.", "error");
                return;
            }
            const { error } = await window.sb.auth.signInWithOAuth({
                provider: "google",
                options: {
                    redirectTo: window.location.origin + window.location.pathname
                }
            });
            if (error) {
                showToast("Login Google belum aktif di Supabase Auth: " + error.message, "error");
            }
        });

        // Email Login
        document.getElementById("loginForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const email = document.getElementById("loginEmail").value.trim().toLowerCase();
            const password = document.getElementById("loginPassword").value;
            const errEl = document.getElementById("loginFormError");
            const btn = document.getElementById("loginSubmitBtn");
            errEl.textContent = "";

            if (!isValidEmail(email)) {
                errEl.textContent = "Format alamat email tidak valid.";
                return;
            }
            if (!window.sb) {
                errEl.textContent = "Koneksi Supabase belum siap.";
                return;
            }

            btn.disabled = true;
            btn.textContent = "Memproses...";
            const { data, error } = await window.sb.auth.signInWithPassword({ email, password });
            btn.disabled = false;
            btn.textContent = "Masuk";

            if (error) {
                errEl.textContent = error.message === "Invalid login credentials"
                    ? "Email atau kata sandi salah."
                    : error.message;
                return;
            }

            const user = await hydrateSession(data.session);
            closeAuthModal();
            showToast(`Selamat datang kembali, ${user?.name || email}.`, "success");
            if (postLoginCallback) {
                const cb = postLoginCallback;
                postLoginCallback = null;
                cb(user);
            }
        });

        // Email Register
        document.getElementById("registerForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const name = document.getElementById("regName").value.trim();
            const email = document.getElementById("regEmail").value.trim().toLowerCase();
            const password = document.getElementById("regPassword").value;
            const confirm = document.getElementById("regConfirm").value;
            const errEl = document.getElementById("registerFormError");
            const btn = document.getElementById("registerSubmitBtn");
            errEl.textContent = "";

            if (name.length < 3) {
                errEl.textContent = "Nama lengkap minimal 3 karakter.";
                return;
            }
            if (!isValidEmail(email)) {
                errEl.textContent = "Masukkan alamat email yang valid.";
                return;
            }
            if (password.length < 6) {
                errEl.textContent = "Kata sandi minimal 6 karakter.";
                return;
            }
            if (password !== confirm) {
                errEl.textContent = "Konfirmasi kata sandi tidak cocok.";
                return;
            }
            if (!window.sb) {
                errEl.textContent = "Koneksi Supabase belum siap.";
                return;
            }

            btn.disabled = true;
            btn.textContent = "Mendaftarkan...";
            const { data, error } = await window.sb.auth.signUp({
                email,
                password,
                options: { data: { name } }
            });
            btn.disabled = false;
            btn.textContent = "Buat Akun";

            if (error) {
                errEl.textContent = error.message;
                return;
            }

            if (data.session) {
                const user = await hydrateSession(data.session);
                closeAuthModal();
                showToast(`Akun berhasil dibuat. Selamat datang, ${user?.name || name}.`, "success");
                if (postLoginCallback) {
                    const cb = postLoginCallback;
                    postLoginCallback = null;
                    cb(user);
                }
            } else {
                closeAuthModal();
                showToast("Pendaftaran berhasil! Cek email Anda untuk tautan konfirmasi sebelum masuk.", "info");
            }
        });
    }

    /* ----------------------------------------------------------------------
       Notifikasi Pengumuman (Logo Lonceng di Semua Halaman)
    ---------------------------------------------------------------------- */
    let cachedNotifications = [];
    let notifPanelOpen = false;
    let notifLoading = false;
    let selectedNotifId = null;
    const NOTIF_READ_STORAGE_KEY = "ebookhub_read_notifs_v1";

    const NOTIF_TYPE_META = {
        info: {
            label: "Informasi",
            icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`
        },
        promo: {
            label: "Promo",
            icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>`
        },
        update: {
            label: "Pembaruan",
            icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>`
        },
        warning: {
            label: "Penting",
            icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`
        }
    };

    function getNotifScopeKey() {
        return currentUserState?.id || "guest";
    }

    function getReadNotifIds() {
        try {
            const raw = localStorage.getItem(NOTIF_READ_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            const list = Array.isArray(parsed[getNotifScopeKey()]) ? parsed[getNotifScopeKey()] : [];
            return new Set(list);
        } catch (_) {
            return new Set();
        }
    }

    function saveReadNotifIds(idSet) {
        try {
            const raw = localStorage.getItem(NOTIF_READ_STORAGE_KEY);
            const parsed = raw && raw.startsWith("{") ? JSON.parse(raw) : {};
            parsed[getNotifScopeKey()] = Array.from(idSet).slice(-120);
            localStorage.setItem(NOTIF_READ_STORAGE_KEY, JSON.stringify(parsed));
        } catch (_) {}
    }

    function sanitizeNotifLink(url) {
        const raw = String(url || "").trim();
        if (!raw) return "";
        if (/^https?:\/\//i.test(raw)) return raw;
        if ((/^\/[^/]/.test(raw) || /^#[a-z0-9_-]/i.test(raw) || /^[a-z0-9_-]+\.html(#.*)?$/i.test(raw)) && !raw.includes("..")) {
            return raw;
        }
        return "";
    }

    function formatNotifRelativeTime(dateStr) {
        if (!dateStr) return "";
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime())) return "";
        const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
        if (diffSec < 60) return "Baru saja";
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) return `${diffMin} menit lalu`;
        const diffHour = Math.floor(diffMin / 60);
        if (diffHour < 24) return `${diffHour} jam lalu`;
        const diffDay = Math.floor(diffHour / 24);
        if (diffDay < 7) return `${diffDay} hari lalu`;
        return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
    }

    function getVisibleNotifications() {
        const now = Date.now();
        const user = getCurrentUser();
        const userIsAdmin = user?.role === "admin";
        const userIsSeller = user?.sellerVerification?.status === "verified";

        return cachedNotifications.filter(n => {
            if (!n || n.is_active === false) return false;
            if (n.expires_at) {
                const exp = new Date(n.expires_at).getTime();
                if (!Number.isNaN(exp) && exp <= now) return false;
            }
            const audience = n.target_audience || "all";
            if (audience === "all" || userIsAdmin) return true;
            if (audience === "sellers") return userIsSeller;
            if (audience === "buyers") return !userIsSeller;
            return true;
        });
    }

    function ensureNotifBell() {
        const authNav = document.getElementById("authNavArea");
        if (!authNav || !authNav.parentElement) return null;

        let wrap = document.getElementById("notifBellWrap");
        if (wrap) return wrap;

        wrap = document.createElement("div");
        wrap.className = "notif-bell-wrap";
        wrap.id = "notifBellWrap";
        wrap.innerHTML = `
            <button type="button" class="icon-btn notif-bell-btn" id="openNotifBtn" aria-label="Notifikasi" aria-expanded="false" aria-haspopup="true" title="Notifikasi">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                </svg>
                <span class="notif-badge empty" id="notifBadge">0</span>
            </button>
            <div class="notif-panel" id="notifPanel" role="dialog" aria-label="Daftar Notifikasi" hidden>
                <div class="notif-panel-header">
                    <div class="notif-panel-title-wrap">
                        <strong>Notifikasi</strong>
                        <span class="notif-unread-pill" id="notifUnreadPill" hidden>0 baru</span>
                    </div>
                    <div class="notif-panel-actions">
                        <button type="button" class="notif-mark-all-btn" id="notifMarkAllBtn" hidden>Tandai dibaca</button>
                        <button type="button" class="notif-close-btn" id="closeNotifPanelBtn" aria-label="Tutup notifikasi">&times;</button>
                    </div>
                </div>
                <div class="notif-panel-body" id="notifPanelBody">
                    <div class="notif-empty">
                        <p>Memuat notifikasi...</p>
                    </div>
                </div>
                <div class="notif-panel-footer" id="notifPanelFooter" hidden></div>
            </div>
        `;

        authNav.parentElement.insertBefore(wrap, authNav);

        const openBtn = wrap.querySelector("#openNotifBtn");
        const closeBtn = wrap.querySelector("#closeNotifPanelBtn");
        const markAllBtn = wrap.querySelector("#notifMarkAllBtn");

        openBtn?.addEventListener("click", e => {
            e.stopPropagation();
            toggleNotifPanel(!notifPanelOpen);
        });

        closeBtn?.addEventListener("click", e => {
            e.stopPropagation();
            toggleNotifPanel(false);
        });

        markAllBtn?.addEventListener("click", e => {
            e.stopPropagation();
            markAllNotificationsRead();
        });

        document.addEventListener("click", e => {
            if (!notifPanelOpen) return;
            if (!wrap.contains(e.target)) {
                toggleNotifPanel(false);
            }
        });

        document.addEventListener("keydown", e => {
            if (e.key === "Escape" && notifPanelOpen) {
                toggleNotifPanel(false);
            }
        });

        return wrap;
    }

    function formatNotifFullDate(dateStr) {
        if (!dateStr) return "";
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime())) return "";
        return d.toLocaleString("id-ID", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
    }

    function toggleNotifPanel(open) {
        const panel = document.getElementById("notifPanel");
        const btn = document.getElementById("openNotifBtn");
        if (!panel || !btn) return;
        notifPanelOpen = Boolean(open);
        if (!notifPanelOpen) {
            selectedNotifId = null;
        }
        panel.hidden = !notifPanelOpen;
        btn.setAttribute("aria-expanded", notifPanelOpen ? "true" : "false");
        btn.classList.toggle("active", notifPanelOpen);
        if (notifPanelOpen) {
            renderNotificationsUI();
        }
    }

    function markNotificationRead(id) {
        if (!id) return;
        const readSet = getReadNotifIds();
        if (!readSet.has(id)) {
            readSet.add(id);
            saveReadNotifIds(readSet);
            renderNotificationsUI();
        }
    }

    function markAllNotificationsRead() {
        const visible = getVisibleNotifications();
        const readSet = getReadNotifIds();
        visible.forEach(n => readSet.add(n.id));
        saveReadNotifIds(readSet);
        renderNotificationsUI();
    }

    function renderNotificationsUI() {
        ensureNotifBell();
        const badge = document.getElementById("notifBadge");
        const btn = document.getElementById("openNotifBtn");
        const pill = document.getElementById("notifUnreadPill");
        const markAllBtn = document.getElementById("notifMarkAllBtn");
        const body = document.getElementById("notifPanelBody");
        const footer = document.getElementById("notifPanelFooter");
        if (!badge || !body) return;

        const visible = getVisibleNotifications();
        const readSet = getReadNotifIds();
        const unreadCount = visible.filter(n => !readSet.has(n.id)).length;

        if (unreadCount > 0) {
            badge.textContent = unreadCount > 9 ? "9+" : String(unreadCount);
            badge.classList.remove("empty");
            btn?.classList.add("has-unread");
        } else {
            badge.textContent = "0";
            badge.classList.add("empty");
            btn?.classList.remove("has-unread");
        }

        if (pill) {
            pill.textContent = `${unreadCount} baru`;
            pill.hidden = unreadCount === 0;
        }
        if (markAllBtn) {
            markAllBtn.hidden = unreadCount === 0;
        }

        const selectedNotif = selectedNotifId ? visible.find(n => n.id === selectedNotifId) : null;
        if (selectedNotifId && !selectedNotif) {
            selectedNotifId = null;
        }

        if (notifLoading && !visible.length) {
            body.innerHTML = `<div class="notif-empty"><p>Memuat notifikasi...</p></div>`;
        } else if (!visible.length) {
            body.innerHTML = `
                <div class="notif-empty">
                    <div class="notif-empty-icon" aria-hidden="true">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                            <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                        </svg>
                    </div>
                    <strong>Belum ada notifikasi</strong>
                    <p>Pengumuman promo, pembaruan fitur, dan informasi penting dari admin akan muncul di sini.</p>
                </div>
            `;
        } else if (selectedNotif) {
            const typeKey = NOTIF_TYPE_META[selectedNotif.type] ? selectedNotif.type : "info";
            const meta = NOTIF_TYPE_META[typeKey];
            const safeHref = sanitizeNotifLink(selectedNotif.link_url);
            const isExternal = /^https?:\/\//i.test(safeHref) && !safeHref.startsWith("https://ebookhub.my.id");
            const linkLabel = (selectedNotif.link_label || "").trim() || "Lihat Selengkapnya";
            const safeMsg = escapeHtml(selectedNotif.message).replace(/\n/g, "<br>");

            body.innerHTML = `
                <div class="notif-detail-view">
                    <div class="notif-detail-nav">
                        <button type="button" class="notif-back-btn" id="notifBackBtn">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <polyline points="15 18 9 12 15 6"></polyline>
                            </svg>
                            <span>Kembali ke Daftar</span>
                        </button>
                    </div>
                    <div class="notif-detail-card">
                        <div class="notif-detail-meta">
                            <span class="notif-type-tag type-${typeKey}">${meta.label}</span>
                            <span class="notif-time">${escapeHtml(formatNotifFullDate(selectedNotif.created_at))}</span>
                        </div>
                        <h4 class="notif-detail-title">${escapeHtml(selectedNotif.title)}</h4>
                        <div class="notif-detail-msg">${safeMsg}</div>
                        ${safeHref ? `
                            <a href="${escapeHtml(safeHref)}" class="btn btn-primary btn-sm notif-detail-cta" ${isExternal ? 'target="_blank" rel="noopener noreferrer"' : ""}>
                                ${escapeHtml(linkLabel)} &rarr;
                            </a>
                        ` : ""}
                    </div>
                </div>
            `;

            body.querySelector("#notifBackBtn")?.addEventListener("click", e => {
                e.stopPropagation();
                selectedNotifId = null;
                renderNotificationsUI();
            });
        } else {
            body.innerHTML = visible.map(n => {
                const isUnread = !readSet.has(n.id);
                const typeKey = NOTIF_TYPE_META[n.type] ? n.type : "info";
                const meta = NOTIF_TYPE_META[typeKey];

                return `
                    <button type="button" class="notif-item notif-item-compact ${isUnread ? "unread" : ""}" data-notif-id="${escapeHtml(n.id)}">
                        <div class="notif-item-icon type-${typeKey}">${meta.icon}</div>
                        <div class="notif-item-content">
                            <div class="notif-item-top">
                                <span class="notif-type-tag type-${typeKey}">${meta.label}</span>
                                <span class="notif-time">${escapeHtml(formatNotifRelativeTime(n.created_at))}</span>
                            </div>
                            <h4 class="notif-item-title">${escapeHtml(n.title)}</h4>
                        </div>
                        <div class="notif-item-right" aria-hidden="true">
                            ${isUnread ? `<span class="notif-unread-dot" aria-label="Belum dibaca"></span>` : ""}
                            <svg class="notif-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="9 18 15 12 9 6"></polyline>
                            </svg>
                        </div>
                    </button>
                `;
            }).join("");

            body.querySelectorAll("[data-notif-id]").forEach(el => {
                el.addEventListener("click", e => {
                    e.stopPropagation();
                    const id = el.dataset.notifId;
                    selectedNotifId = id;
                    const readSetNow = getReadNotifIds();
                    if (!readSetNow.has(id)) {
                        readSetNow.add(id);
                        saveReadNotifIds(readSetNow);
                    }
                    renderNotificationsUI();
                });
            });
        }

        if (footer) {
            const user = getCurrentUser();
            if (user?.role === "admin") {
                footer.hidden = false;
                footer.innerHTML = `<a href="admin.html?tab=notifications" class="notif-admin-link">Kelola Notifikasi di Dashboard Admin &rarr;</a>`;
            } else {
                footer.hidden = true;
                footer.innerHTML = "";
            }
        }
    }

    async function fetchNotifications() {
        ensureNotifBell();
        if (!window.sb) {
            renderNotificationsUI();
            return [];
        }
        notifLoading = true;
        try {
            const { data, error } = await window.sb
                .from("notifications")
                .select("id, title, message, type, target_audience, link_url, link_label, is_active, expires_at, created_at")
                .eq("is_active", true)
                .order("created_at", { ascending: false })
                .limit(30);

            if (!error && Array.isArray(data)) {
                cachedNotifications = data;
            }
        } catch (_) {
            // Abaikan error jika tabel belum dibuat di Supabase
        } finally {
            notifLoading = false;
            renderNotificationsUI();
        }
        return cachedNotifications;
    }

    /* ----------------------------------------------------------------------
       Navbar Auth UI Sync
    ---------------------------------------------------------------------- */
    function renderAuthNav() {
        ensureNotifBell();
        const container = document.getElementById("authNavArea");
        const user = getCurrentUser();
        const isVer = user && user.sellerVerification?.status === "verified";

        if (container) {
            const homeBtnHtml = `
                <a href="https://ebookhub.my.id" class="nav-home-btn" title="Kembali ke Beranda" aria-label="Beranda">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
                        <polyline points="9 22 9 12 15 12 15 22"></polyline>
                    </svg>
                    <span class="nav-home-label">Home</span>
                </a>
            `;
            if (user) {
                container.innerHTML = `
                    ${homeBtnHtml}
                    <button type="button" class="user-menu-btn" id="openAccountBtn" title="Akun Saya">
                        <span class="user-avatar">${escapeHtml(user.name.charAt(0).toUpperCase())}</span>
                        <span class="user-menu-name">${escapeHtml(user.name)}</span>
                        ${isVer ? `<span class="nav-verified-dot" title="Penjual Terverifikasi">${VERIFIED_ICON_SVG}</span>` : ""}
                    </button>
                `;
                document.getElementById("openAccountBtn")?.addEventListener("click", () => openAccountModal("profile"));
            } else {
                container.innerHTML = `
                    ${homeBtnHtml}
                    <button type="button" class="btn btn-ghost btn-ghost-desktop" id="navLoginBtn">Masuk</button>
                    <button type="button" class="btn btn-primary btn-sm" id="navRegisterBtn">Daftar</button>
                `;
                document.getElementById("navLoginBtn")?.addEventListener("click", () => openAuthModal("login"));
                document.getElementById("navRegisterBtn")?.addEventListener("click", () => openAuthModal("register"));
            }
        }

        const mobileAuth = document.getElementById("mobileAuthArea");
        if (mobileAuth) {
            if (user) {
                mobileAuth.innerHTML = `
                    <button type="button" class="btn btn-secondary btn-full" id="mobAccountBtn">
                        Akun: ${escapeHtml(user.name)} ${isVer ? "(Terverifikasi)" : ""}
                    </button>
                `;
                document.getElementById("mobAccountBtn")?.addEventListener("click", () => {
                    document.getElementById("mobileDrawer")?.classList.remove("open");
                    openAccountModal("profile");
                });
            } else {
                mobileAuth.innerHTML = `
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                        <button type="button" class="btn btn-secondary" id="mobLoginBtn">Masuk</button>
                        <button type="button" class="btn btn-primary" id="mobRegisterBtn">Daftar</button>
                    </div>
                `;
                document.getElementById("mobLoginBtn")?.addEventListener("click", () => {
                    document.getElementById("mobileDrawer")?.classList.remove("open");
                    openAuthModal("login");
                });
                document.getElementById("mobRegisterBtn")?.addEventListener("click", () => {
                    document.getElementById("mobileDrawer")?.classList.remove("open");
                    openAuthModal("register");
                });
            }
        }

        renderNotificationsUI();
    }

    document.addEventListener("DOMContentLoaded", async () => {
        injectModals();
        bindGlobalEvents();
        renderAuthNav();
        fetchNotifications();

        document.getElementById("mobMyOrdersBtn")?.addEventListener("click", e => {
            e.preventDefault();
            document.getElementById("mobileDrawer")?.classList.remove("open");
            if (!getCurrentUser()) {
                showToast("Masuk akun terlebih dahulu untuk melihat pesanan Anda.", "info");
                openAuthModal("login", () => openAccountModal("orders"));
                return;
            }
            openAccountModal("orders");
        });

        if (window.sb) {
            const { data } = await window.sb.auth.getSession();
            await hydrateSession(data?.session || null);

            window.sb.auth.onAuthStateChange((event, session) => {
                if (event === "SIGNED_OUT") {
                    hydrateSession(null);
                } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
                    hydrateSession(session);
                }
            });
        }
    });

    // UI Polish Universal: Navbar scroll elevation & subtle progressive scroll-reveal
    function initUiPolish() {
        const navbar = document.getElementById("navbar");
        if (navbar) {
            let ticking = false;
            const syncNav = () => {
                navbar.classList.toggle("scrolled", window.scrollY > 12);
                ticking = false;
            };
            syncNav();
            window.addEventListener("scroll", () => {
                if (!ticking) {
                    ticking = true;
                    window.requestAnimationFrame(syncNav);
                }
            }, { passive: true });
        }

        const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (reduceMotion || !("IntersectionObserver" in window)) return;

        const targets = document.querySelectorAll(".seller-panel, .faq-layout, .content-card, .about-cta-card, .contact-form-card, .legal-summary-box");
        if (!targets.length) return;

        const io = new IntersectionObserver((entries, observer) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add("eh-revealed");
                    observer.unobserve(entry.target);
                }
            });
        }, { threshold: 0.08, rootMargin: "0px 0px -32px 0px" });

        targets.forEach(el => {
            const rect = el.getBoundingClientRect();
            if (rect.top > window.innerHeight * 0.92) {
                el.classList.add("eh-reveal-ready");
                io.observe(el);
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initUiPolish, { once: true });
    } else {
        initUiPolish();
    }

    // Daftarkan Service Worker secara non-blocking setelah halaman selesai dimuat
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
        window.addEventListener("load", () => {
            navigator.serviceWorker.register("sw.js").catch(() => {});
        }, { once: true });
    }

    window.EbookHubAuth = {
        getCurrentUser,
        getSellerVerification,
        isVerifiedSeller,
        isAdmin,
        refreshProfile,
        refreshNotifications: fetchNotifications,
        openNotifPanel: () => toggleNotifPanel(true),
        openAuthModal,
        openSellerVerificationModal,
        openAccountModal,
        openReviewModal,
        createMidtransTransaction,
        resumeMidtransPayment,
        getOrders,
        getWishlistIds,
        toggleWishlist,
        getOwnedProductIds,
        getOwnedProductLink,
        showToast,
        escapeHtml,
        sanitizeUrl,
        VERIFIED_ICON_SVG,
        SELLER_AVATAR_PRESETS,
        renderSellerAvatarHtml
    };
})();

// OmQris QRIS integration
async function createOmQrisInvoice({ productIds, couponCode }) {
    if (!window.sb || !window.EbookHubAuth?.getCurrentUser()) {
        throw new Error("Anda harus masuk akun terlebih dahulu.");
    }
    const { data, error } = await window.sb.functions.invoke("create-omqris-transaction", {
        body: {
            product_ids: productIds,
            coupon_code: couponCode || ""
        }
    });
    if (error) {
        let message = error.message || "Gagal membuat invoice OmQris.";
        try {
            if (error.context && typeof error.context.json === "function") {
                const body = await error.context.json();
                if (body?.error) message = body.error;
            }
        } catch {}
        throw new Error(message);
    }
    if (data?.error) throw new Error(data.error);
    if (!data?.payment_url) throw new Error("Invoice OmQris berhasil dibuat, tetapi tautan pembayaran tidak ditemukan.");
    return data;
}
window.EbookHubAuth.createOmQrisInvoice = createOmQrisInvoice;
