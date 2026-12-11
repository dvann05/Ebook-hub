/* ==========================================================================
   EbookHub Marketplace — Dashboard Admin (admin.html)
   Verifikasi Penjual, Penarikan Dana (Payout), Kupon Promo, Pesanan & Moderasi
   ========================================================================== */

(function () {
    const NOTIF_DRAFT_KEY = "ebookhub_admin_notif_draft_v1";
    const ADMIN_TAB_KEY = "ebookhub_admin_active_tab_v1";
    const initialTabParam = new URLSearchParams(window.location.search).get("tab");
    const allowedTabs = ["sellers", "payouts", "notifications", "coupons", "orders", "products"];
    let savedTab = "";
    try { savedTab = sessionStorage.getItem(ADMIN_TAB_KEY) || ""; } catch (_) {}
    let activeTab = allowedTabs.includes(initialTabParam)
        ? initialTabParam
        : (allowedTabs.includes(savedTab) ? savedTab : "sellers");
    let loadedAdminUserId = null;
    let adminData = {
        profiles: [],
        payouts: [],
        notifications: [],
        coupons: [],
        orders: [],
        products: []
    };

    function loadNotifDraft() {
        try {
            const raw = localStorage.getItem(NOTIF_DRAFT_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (_) {
            return {};
        }
    }

    function saveNotifDraft(draft) {
        try {
            const hasContent = Boolean(
                (draft.title || "").trim() ||
                (draft.message || "").trim() ||
                (draft.linkUrl || "").trim() ||
                (draft.linkLabel || "").trim() ||
                (draft.expiresRaw || "").trim()
            );
            if (!hasContent && (!draft.type || draft.type === "info") && (!draft.targetAudience || draft.targetAudience === "all")) {
                localStorage.removeItem(NOTIF_DRAFT_KEY);
                return;
            }
            localStorage.setItem(NOTIF_DRAFT_KEY, JSON.stringify(draft));
        } catch (_) {}
    }

    function clearNotifDraft() {
        try { localStorage.removeItem(NOTIF_DRAFT_KEY); } catch (_) {}
    }

    function hasNotifDraftContent(draft) {
        return Boolean(
            (draft.title || "").trim() ||
            (draft.message || "").trim() ||
            (draft.linkUrl || "").trim() ||
            (draft.linkLabel || "").trim() ||
            (draft.expiresRaw || "").trim()
        );
    }

    function esc(str) {
        return window.EbookHubAuth?.escapeHtml
            ? window.EbookHubAuth.escapeHtml(str)
            : String(str || "");
    }

    function safeUrl(url, allowRelative = false) {
        return window.EbookHubAuth?.sanitizeUrl
            ? window.EbookHubAuth.sanitizeUrl(url, allowRelative)
            : String(url || "#");
    }

    function fmt(amount) {
        return typeof formatRupiah === "function"
            ? formatRupiah(amount)
            : "Rp " + Number(amount || 0).toLocaleString("id-ID");
    }

    function formatDate(dateStr) {
        if (!dateStr) return "-";
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime())) return String(dateStr);
        return d.toLocaleString("id-ID", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
    }

    async function fetchAdminData() {
        if (!window.sb) return;
        const [profRes, payRes, notifRes, coupRes, ordRes, prodRes] = await Promise.all([
            window.sb.from("profiles").select("*").order("verification_submitted_at", { ascending: false, nullsFirst: false }),
            window.sb.from("payout_requests").select("*").order("created_at", { ascending: false }),
            window.sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(50),
            window.sb.from("coupons").select("*").order("created_at", { ascending: false }),
            window.sb.from("orders").select("*").order("created_at", { ascending: false }).limit(100),
            window.sb.from("products").select("id, title, category, price, sales, seller, seller_email, image, created_at").order("created_at", { ascending: false })
        ]);

        adminData = {
            profiles: profRes.data || [],
            payouts: payRes.data || [],
            notifications: notifRes.data || [],
            coupons: coupRes.data || [],
            orders: ordRes.data || [],
            products: prodRes.data || []
        };
    }

    function renderAdmin() {
        const root = document.getElementById("adminRoot");
        if (!root) return;

        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) {
            root.innerHTML = `
                <div class="seller-empty-products" style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);">
                    <h3>Login Admin Diperlukan</h3>
                    <p>Masuk dengan akun admin EbookHub untuk mengakses panel verifikasi dan operasional.</p>
                    <button type="button" class="btn btn-primary" id="adminLoginBtn">Masuk Akun</button>
                </div>
            `;
            root.querySelector("#adminLoginBtn")?.addEventListener("click", () => {
                window.EbookHubAuth?.openAuthModal("login");
            });
            return;
        }

        if (user.role !== "admin") {
            root.innerHTML = `
                <div class="seller-empty-products" style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);max-width:640px;margin:0 auto;">
                    <h3>Akses Khusus Admin</h3>
                    <p style="margin-bottom:12px;">Akun <strong>${esc(user.email)}</strong> saat ini memiliki role <code>user</code>. Untuk mengaktifkan akses admin, jalankan perintah berikut di <strong>Supabase Dashboard &rarr; SQL Editor</strong>:</p>
                    <pre class="admin-sql-snippet">update public.profiles set role = 'admin' where email = '${esc(user.email)}';</pre>
                    <div style="margin-top:14px;">
                        <a href="index.html" class="btn btn-secondary btn-sm">Kembali ke Beranda</a>
                    </div>
                </div>
            `;
            return;
        }

        const pendingSellers = adminData.profiles.filter(p => p.seller_status === "pending");
        const pendingPayouts = adminData.payouts.filter(p => p.status === "pending");
        const paidOrders = adminData.orders.filter(o => o.status === "paid");
        const totalGmv = paidOrders.reduce((s, o) => s + Number(o.total || 0), 0);

        let tabContent = "";

        if (activeTab === "sellers") {
            const sorted = [...adminData.profiles].sort((a, b) => {
                const rank = s => (s === "pending" ? 0 : s === "verified" ? 1 : s === "rejected" ? 2 : 3);
                return rank(a.seller_status) - rank(b.seller_status);
            });
            const applicants = sorted.filter(p => p.seller_status !== "unverified" || p.store_name);

            tabContent = !applicants.length
                ? `<p style="color:var(--muted);padding:16px 0;">Belum ada pengajuan penjual.</p>`
                : applicants.map(p => {
                    const badge = p.seller_status === "verified"
                        ? `<span class="badge-status badge-verified">Terverifikasi</span>`
                        : p.seller_status === "pending"
                            ? `<span class="badge-status badge-pending">Menunggu Review</span>`
                            : `<span class="badge-status badge-unverified">${esc(p.seller_status)}</span>`;

                    return `
                    <div class="account-list-item" style="flex-direction:column;align-items:stretch;gap:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                            <div>
                                <strong style="font-size:1rem;">${esc(p.store_name || p.name)}</strong>
                                <span style="font-size:0.82rem;color:var(--muted);"> · ${esc(p.email)}</span>
                            </div>
                            ${badge}
                        </div>
                        <div style="font-size:0.82rem;color:var(--ink-2);display:flex;gap:14px;flex-wrap:wrap;">
                            <span>Kategori: <strong>${esc(p.store_category || "-")}</strong></span>
                            <span>WA: <strong>${esc(p.whatsapp || "-")}</strong></span>
                            <span>Bank: <strong>${esc(p.bank_name || "-")} ${esc(p.bank_account || "")} (${esc(p.bank_holder || "-")})</strong></span>
                            ${p.portfolio ? `<a href="${esc(safeUrl(p.portfolio))}" target="_blank" rel="noopener noreferrer" style="color:var(--brand);text-decoration:underline;">Portofolio &#8599;</a>` : ""}
                        </div>
                        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                            ${p.seller_status !== "verified" ? `<button type="button" class="btn btn-primary btn-sm" data-seller-approve="${p.id}">Setujui (Verified)</button>` : ""}
                            ${p.seller_status !== "rejected" ? `<button type="button" class="btn btn-danger-soft" data-seller-reject="${p.id}">Tolak / Cabut</button>` : ""}
                        </div>
                    </div>
                    `;
                }).join("");
        } else if (activeTab === "payouts") {
            tabContent = !adminData.payouts.length
                ? `<p style="color:var(--muted);padding:16px 0;">Belum ada permintaan penarikan dana dari penjual.</p>`
                : adminData.payouts.map(pr => {
                    const badge = pr.status === "paid"
                        ? `<span class="badge-status badge-verified">Sudah Ditransfer</span>`
                        : pr.status === "rejected"
                            ? `<span class="badge-status badge-unverified">Ditolak</span>`
                            : pr.status === "cancelled"
                                ? `<span class="badge-status badge-unverified">Dibatalkan Penjual</span>`
                                : `<span class="badge-status badge-pending">Menunggu Transfer</span>`;

                    return `
                    <div class="account-list-item" style="flex-direction:column;align-items:stretch;gap:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                            <div>
                                <strong style="font-size:1rem;">${fmt(pr.amount)}</strong>
                                <span style="font-size:0.84rem;color:var(--muted);"> · ${esc(pr.seller_name)}</span>
                            </div>
                            ${badge}
                        </div>
                        <div style="font-size:0.82rem;color:var(--ink-2);">
                            Transfer ke: <strong>${esc(pr.bank_name)} ${esc(pr.bank_account)}</strong> a.n. <strong>${esc(pr.bank_holder)}</strong> · Diajukan ${esc(formatDate(pr.created_at))}${pr.processed_at ? ` · Diproses ${esc(formatDate(pr.processed_at))}` : ""}
                            ${pr.admin_note ? `<div style="margin-top:4px;color:var(--muted);">Catatan: ${esc(pr.admin_note)}</div>` : ""}
                        </div>
                        ${pr.status === "pending" ? `
                            <div style="display:flex;gap:8px;flex-wrap:wrap;">
                                <button type="button" class="btn btn-primary btn-sm" data-payout-paid="${pr.id}">Tandai Sudah Transfer</button>
                                <button type="button" class="btn btn-danger-soft" data-payout-reject="${pr.id}">Tolak</button>
                            </div>
                        ` : ""}
                    </div>
                    `;
                }).join("");
        } else if (activeTab === "notifications") {
            const typeLabels = {
                info: "Informasi",
                promo: "Promo",
                update: "Pembaruan",
                warning: "Penting"
            };
            const audienceLabels = {
                all: "Semua Pengguna",
                buyers: "Pembeli / Umum",
                sellers: "Penjual Terverifikasi"
            };

            const draft = loadNotifDraft();
            const draftHasText = hasNotifDraftContent(draft);

            tabContent = `
                <form id="adminNotifForm" class="admin-coupon-form">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
                        <h4 style="margin:0;font-family:var(--font-serif);font-size:1.15rem;">Buat Notifikasi untuk Pengguna</h4>
                        <span id="ntDraftStatus" style="font-size:0.75rem;color:var(--brand);font-weight:600;${draftHasText ? "" : "display:none;"}">Draf tersimpan otomatis</span>
                    </div>
                    <p style="font-size:0.82rem;color:var(--muted);margin-bottom:14px;">Notifikasi aktif akan langsung muncul di ikon lonceng navbar pada seluruh halaman website. Ketikan Anda tersimpan otomatis meskipun pindah aplikasi untuk copy-paste.</p>
                    <div class="form-group">
                        <label for="ntTitle">Judul Notifikasi *</label>
                        <input type="text" id="ntTitle" class="form-control" maxlength="140" placeholder="Contoh: Diskon Akhir Tahun 20% dengan kode LAUNCH20!" value="${esc(draft.title || "")}" required>
                    </div>
                    <div class="form-group">
                        <label for="ntMessage">Isi Pesan *</label>
                        <textarea id="ntMessage" class="form-control" rows="4" maxlength="1000" placeholder="Tulis pesan pengumuman yang jelas dan ringkas untuk pengguna..." required>${esc(draft.message || "")}</textarea>
                    </div>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="ntType">Kategori Notifikasi</label>
                            <select id="ntType" class="form-control">
                                <option value="info" ${(draft.type || "info") === "info" ? "selected" : ""}>Informasi</option>
                                <option value="promo" ${draft.type === "promo" ? "selected" : ""}>Promo / Diskon</option>
                                <option value="update" ${draft.type === "update" ? "selected" : ""}>Pembaruan Fitur</option>
                                <option value="warning" ${draft.type === "warning" ? "selected" : ""}>Pengumuman Penting</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="ntAudience">Target Pengguna</label>
                            <select id="ntAudience" class="form-control">
                                <option value="all" ${(draft.targetAudience || "all") === "all" ? "selected" : ""}>Semua Pengguna (Default)</option>
                                <option value="buyers" ${draft.targetAudience === "buyers" ? "selected" : ""}>Pembeli / Pengguna Umum</option>
                                <option value="sellers" ${draft.targetAudience === "sellers" ? "selected" : ""}>Penjual Terverifikasi</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="ntLinkUrl">Tautan Tujuan (Opsional)</label>
                            <input type="text" id="ntLinkUrl" class="form-control" placeholder="Contoh: index.html#katalog atau https://ebookhub.my.id/seller.html" value="${esc(draft.linkUrl || "")}">
                        </div>
                        <div class="form-group">
                            <label for="ntLinkLabel">Teks Tombol Tautan (Opsional)</label>
                            <input type="text" id="ntLinkLabel" class="form-control" maxlength="60" placeholder="Contoh: Lihat Promo" value="${esc(draft.linkLabel || "")}">
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="ntExpires">Kadaluarsa Otomatis (Opsional)</label>
                        <input type="datetime-local" id="ntExpires" class="form-control" value="${esc(draft.expiresRaw || "")}">
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <button type="submit" class="btn btn-primary btn-sm" id="ntSubmitBtn">+ Kirim Notifikasi</button>
                        <button type="button" class="btn btn-secondary btn-sm" id="ntClearDraftBtn" style="${draftHasText ? "" : "display:none;"}">Bersihkan Draf</button>
                    </div>
                </form>

                <div style="margin-top:18px;display:flex;flex-direction:column;gap:8px;">
                    ${!adminData.notifications.length
                        ? `<p style="color:var(--muted);">Belum ada notifikasi yang dibuat.</p>`
                        : adminData.notifications.map(n => {
                            const isExpired = n.expires_at && new Date(n.expires_at).getTime() <= Date.now();
                            const statusBadge = !n.is_active
                                ? `<span class="badge-status badge-unverified">Nonaktif</span>`
                                : isExpired
                                    ? `<span class="badge-status badge-unverified">Kadaluarsa</span>`
                                    : `<span class="badge-status badge-verified">Aktif</span>`;
                            const typeKey = typeLabels[n.type] ? n.type : "info";
                            return `
                                <div class="account-list-item" style="flex-direction:column;align-items:stretch;gap:8px;">
                                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                            <span class="notif-type-tag type-${typeKey}">${typeLabels[typeKey]}</span>
                                            <span class="badge-status badge-pending" style="font-size:0.7rem;">${esc(audienceLabels[n.target_audience] || "Semua Pengguna")}</span>
                                            ${statusBadge}
                                        </div>
                                        <span style="font-size:0.78rem;color:var(--muted);">${esc(formatDate(n.created_at))}</span>
                                    </div>
                                    <div>
                                        <strong style="font-size:0.96rem;display:block;margin-bottom:3px;">${esc(n.title)}</strong>
                                        <p style="font-size:0.83rem;color:var(--ink-2);margin:0;white-space:pre-line;">${esc(n.message)}</p>
                                        ${n.link_url ? `<div style="font-size:0.78rem;color:var(--brand);margin-top:5px;">Tautan: <strong>${esc(n.link_label || "Lihat Selengkapnya")}</strong> (${esc(n.link_url)})</div>` : ""}
                                        ${n.expires_at ? `<div style="font-size:0.76rem;color:var(--muted);margin-top:3px;">Kadaluarsa: ${esc(formatDate(n.expires_at))}</div>` : ""}
                                    </div>
                                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                                        <button type="button" class="btn btn-secondary btn-sm" data-notif-toggle="${n.id}" data-active="${n.is_active ? "1" : "0"}">${n.is_active ? "Nonaktifkan" : "Aktifkan"}</button>
                                        <button type="button" class="btn btn-danger-soft" data-notif-delete="${n.id}">Hapus</button>
                                    </div>
                                </div>
                            `;
                        }).join("")
                    }
                </div>
            `;
        } else if (activeTab === "coupons") {
            tabContent = `
                <form id="adminCouponForm" class="admin-coupon-form">
                    <h4 style="margin-bottom:10px;font-family:var(--font-serif);font-size:1.15rem;">Buat Kode Promo Baru</h4>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="cpCode">Kode Kupon *</label>
                            <input type="text" id="cpCode" class="form-control" placeholder="LAUNCH20" style="text-transform:uppercase;" required>
                        </div>
                        <div class="form-group">
                            <label for="cpType">Tipe Diskon *</label>
                            <select id="cpType" class="form-control">
                                <option value="percent">Persentase (%)</option>
                                <option value="fixed">Nominal Potongan (Rp)</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="cpValue">Nilai Diskon (% atau Rp) *</label>
                            <input type="number" id="cpValue" class="form-control" min="1" placeholder="20" required>
                        </div>
                        <div class="form-group">
                            <label for="cpMin">Minimal Belanja (Rp)</label>
                            <input type="number" id="cpMin" class="form-control" min="0" value="0">
                        </div>
                    </div>
                    <div class="form-row-2">
                        <div class="form-group">
                            <label for="cpMax">Maks. Diskon (Rp, 0 = tanpa batas)</label>
                            <input type="number" id="cpMax" class="form-control" min="0" value="0">
                        </div>
                        <div class="form-group">
                            <label for="cpLimit">Kuota Pemakaian (0 = tak terbatas)</label>
                            <input type="number" id="cpLimit" class="form-control" min="0" value="100">
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="cpExpires">Tanggal Kadaluarsa (Opsional)</label>
                        <input type="datetime-local" id="cpExpires" class="form-control">
                    </div>
                    <button type="submit" class="btn btn-primary btn-sm" id="cpSubmitBtn">+ Simpan Kode Promo</button>
                </form>

                <div style="margin-top:18px;display:flex;flex-direction:column;gap:8px;">
                    ${!adminData.coupons.length
                        ? `<p style="color:var(--muted);">Belum ada kode promo.</p>`
                        : adminData.coupons.map(c => `
                            <div class="account-list-item">
                                <div>
                                    <strong style="font-size:0.96rem;letter-spacing:0.04em;">${esc(c.code)}</strong>
                                    <span class="badge-status ${c.is_active ? "badge-verified" : "badge-unverified"}" style="margin-left:6px;">${c.is_active ? "Aktif" : "Nonaktif"}</span>
                                    <div style="font-size:0.8rem;color:var(--muted);margin-top:3px;">
                                        Diskon: ${c.discount_type === "percent" ? `${c.discount_value}%` : fmt(c.discount_value)}
                                        ${c.min_purchase > 0 ? ` · Min. ${fmt(c.min_purchase)}` : ""}
                                        · Dipakai: ${c.used_count}${c.usage_limit > 0 ? `/${c.usage_limit}` : ""}
                                        ${c.expires_at ? ` · Exp: ${esc(formatDate(c.expires_at))}` : ""}
                                    </div>
                                </div>
                                <div style="display:flex;gap:6px;">
                                    <button type="button" class="btn btn-secondary btn-sm" data-coupon-toggle="${c.id}" data-active="${c.is_active ? "1" : "0"}">${c.is_active ? "Nonaktifkan" : "Aktifkan"}</button>
                                    <button type="button" class="btn btn-danger-soft" data-coupon-delete="${c.id}">Hapus</button>
                                </div>
                            </div>
                        `).join("")
                    }
                </div>
            `;
        } else if (activeTab === "orders") {
            tabContent = !adminData.orders.length
                ? `<p style="color:var(--muted);padding:16px 0;">Belum ada transaksi pesanan.</p>`
                : adminData.orders.map(o => {
                    const st = o.status || "paid";
                    const badge = st === "paid"
                        ? `<span class="badge-status badge-verified">Lunas</span>`
                        : st === "pending"
                            ? `<span class="badge-status badge-pending">Pending</span>`
                            : `<span class="badge-status badge-unverified">${esc(st)}</span>`;
                    return `
                    <div class="account-list-item">
                        <div>
                            <strong>#${esc(o.id)}</strong> · ${esc(o.user_name)} (${esc(o.user_email)})
                            <div style="font-size:0.8rem;color:var(--muted);margin-top:2px;">
                                ${esc(formatDate(o.created_at))} · ${esc(o.payment_method)} · ${(o.items || []).length} item
                                ${o.coupon_code ? ` · Kupon ${esc(o.coupon_code)}` : ""}
                            </div>
                        </div>
                        <div style="text-align:right;">
                            <strong style="display:block;font-size:0.95rem;">${fmt(o.total)}</strong>
                            ${badge}
                        </div>
                    </div>
                    `;
                }).join("");
        } else if (activeTab === "products") {
            tabContent = !adminData.products.length
                ? `<p style="color:var(--muted);padding:16px 0;">Belum ada produk di katalog.</p>`
                : adminData.products.map(p => `
                    <div class="account-list-item">
                        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                            <img class="account-prod-thumb" src="${esc(safeUrl(p.image, true))}" alt="${esc(p.title)}" width="64" height="64" loading="lazy" decoding="async">
                            <div style="min-width:0;">
                                <strong style="display:block;font-size:0.92rem;">${esc(p.title)}</strong>
                                <span style="font-size:0.8rem;color:var(--muted);">${esc(p.seller)} · ${esc(p.category)} · ${fmt(p.price)} · ${Number(p.sales || 0)} terjual</span>
                            </div>
                        </div>
                        <button type="button" class="btn btn-danger-soft" data-admin-del-prod="${p.id}" data-prod-title="${esc(p.title)}">Hapus</button>
                    </div>
                `).join("");
        }

        root.innerHTML = `
            <section class="seller-profile-card">
                <div class="seller-profile-top">
                    <div>
                        <span class="section-kicker">Operasional Platform</span>
                        <h1 style="font-family:var(--font-serif);font-size:1.75rem;margin-top:4px;">Dashboard Admin EbookHub</h1>
                        <p style="font-size:0.88rem;color:var(--muted);">Kelola verifikasi penjual, pencairan dana, kode promo, dan moderasi produk.</p>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" id="adminRefreshBtn">Muat Ulang Data</button>
                </div>

                <div class="seller-kpi-grid">
                    <div class="seller-kpi-card">
                        <span>Verifikasi Pending</span>
                        <strong style="color:${pendingSellers.length ? "var(--brand)" : "var(--ink)"};">${pendingSellers.length}</strong>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Payout Pending</span>
                        <strong style="color:${pendingPayouts.length ? "var(--brand)" : "var(--ink)"};">${pendingPayouts.length}</strong>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Total GMV Lunas</span>
                        <strong>${fmt(totalGmv)}</strong>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Produk Aktif</span>
                        <strong>${adminData.products.length}</strong>
                    </div>
                </div>
            </section>

            <section class="seller-products-panel">
                <div class="account-tabs" style="margin-bottom:18px;">
                    <button type="button" class="account-tab ${activeTab === "sellers" ? "active" : ""}" data-adm-tab="sellers">Verifikasi Penjual (${pendingSellers.length})</button>
                    <button type="button" class="account-tab ${activeTab === "payouts" ? "active" : ""}" data-adm-tab="payouts">Payout Penjual (${pendingPayouts.length})</button>
                    <button type="button" class="account-tab ${activeTab === "notifications" ? "active" : ""}" data-adm-tab="notifications">Notifikasi (${adminData.notifications.filter(n => n.is_active && (!n.expires_at || new Date(n.expires_at).getTime() > Date.now())).length})</button>
                    <button type="button" class="account-tab ${activeTab === "coupons" ? "active" : ""}" data-adm-tab="coupons">Kode Promo (${adminData.coupons.length})</button>
                    <button type="button" class="account-tab ${activeTab === "orders" ? "active" : ""}" data-adm-tab="orders">Pesanan (${adminData.orders.length})</button>
                    <button type="button" class="account-tab ${activeTab === "products" ? "active" : ""}" data-adm-tab="products">Moderasi Produk (${adminData.products.length})</button>
                </div>
                <div>${tabContent}</div>
            </section>
        `;

        // Bind events
        root.querySelector("#adminRefreshBtn")?.addEventListener("click", async () => {
            await fetchAdminData();
            renderAdmin();
            window.EbookHubAuth?.showToast("Data admin diperbarui.", "info");
        });

        root.querySelectorAll("[data-adm-tab]").forEach(btn => {
            btn.addEventListener("click", () => {
                activeTab = btn.dataset.admTab;
                try { sessionStorage.setItem(ADMIN_TAB_KEY, activeTab); } catch (_) {}
                renderAdmin();
            });
        });

        // Seller Approve / Reject
        root.querySelectorAll("[data-seller-approve]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const id = btn.dataset.sellerApprove;
                const { error } = await window.sb
                    .from("profiles")
                    .update({ seller_status: "verified", verified_at: new Date().toISOString() })
                    .eq("id", id);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal menyetujui: " + error.message, "error");
                    return;
                }
                window.EbookHubAuth?.showToast("Penjual berhasil diverifikasi!", "success");
                await fetchAdminData();
                renderAdmin();
            });
        });

        root.querySelectorAll("[data-seller-reject]").forEach(btn => {
            btn.addEventListener("click", async () => {
                if (!confirm("Tolak / cabut status verifikasi penjual ini?")) return;
                const id = btn.dataset.sellerReject;
                const { error } = await window.sb
                    .from("profiles")
                    .update({ seller_status: "rejected" })
                    .eq("id", id);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal menolak: " + error.message, "error");
                    return;
                }
                window.EbookHubAuth?.showToast("Status penjual diperbarui menjadi ditolak.", "info");
                await fetchAdminData();
                renderAdmin();
            });
        });

        // Payout Paid / Reject
        root.querySelectorAll("[data-payout-paid]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const payoutId = btn.dataset.payoutPaid;
                const note = prompt("Catatan transfer (opsional, mis. No. Referensi Bank):", "Sudah ditransfer");
                if (note === null) return;
                btn.disabled = true;
                const { error } = await window.sb
                    .from("payout_requests")
                    .update({ status: "paid", admin_note: note.trim(), processed_at: new Date().toISOString() })
                    .eq("id", payoutId)
                    .eq("status", "pending");
                if (error) {
                    btn.disabled = false;
                    window.EbookHubAuth?.showToast("Gagal memperbarui payout: " + error.message, "error");
                    return;
                }
                // Kirim notifikasi email ke penjual (non-blocking)
                window.sb.functions.invoke("notify-payout", { body: { payout_id: payoutId } }).catch(() => {});
                window.EbookHubAuth?.showToast("Payout ditandai sudah ditransfer!", "success");
                await fetchAdminData();
                renderAdmin();
            });
        });

        root.querySelectorAll("[data-payout-reject]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const payoutId = btn.dataset.payoutReject;
                const note = prompt("Alasan penolakan payout:", "Data rekening tidak sesuai");
                if (note === null) return;
                btn.disabled = true;
                const { error } = await window.sb
                    .from("payout_requests")
                    .update({ status: "rejected", admin_note: note.trim(), processed_at: new Date().toISOString() })
                    .eq("id", payoutId)
                    .eq("status", "pending");
                if (error) {
                    btn.disabled = false;
                    window.EbookHubAuth?.showToast("Gagal menolak payout: " + error.message, "error");
                    return;
                }
                // Kirim notifikasi email ke penjual (non-blocking)
                window.sb.functions.invoke("notify-payout", { body: { payout_id: payoutId } }).catch(() => {});
                window.EbookHubAuth?.showToast("Permintaan payout ditolak.", "info");
                await fetchAdminData();
                renderAdmin();
            });
        });

        // Create / Manage Notifications (Auto-save draft agar aman saat pindah aplikasi copy-paste)
        const notifForm = root.querySelector("#adminNotifForm");
        const syncNotifDraft = () => {
            if (!notifForm) return;
            const currentDraft = {
                title: document.getElementById("ntTitle")?.value || "",
                message: document.getElementById("ntMessage")?.value || "",
                type: document.getElementById("ntType")?.value || "info",
                targetAudience: document.getElementById("ntAudience")?.value || "all",
                linkUrl: document.getElementById("ntLinkUrl")?.value || "",
                linkLabel: document.getElementById("ntLinkLabel")?.value || "",
                expiresRaw: document.getElementById("ntExpires")?.value || ""
            };
            saveNotifDraft(currentDraft);
            const hasText = hasNotifDraftContent(currentDraft);
            const statusEl = document.getElementById("ntDraftStatus");
            const clearBtn = document.getElementById("ntClearDraftBtn");
            if (statusEl) statusEl.style.display = hasText ? "" : "none";
            if (clearBtn) clearBtn.style.display = hasText ? "" : "none";
        };

        notifForm?.addEventListener("input", syncNotifDraft);
        notifForm?.addEventListener("change", syncNotifDraft);

        root.querySelector("#ntClearDraftBtn")?.addEventListener("click", () => {
            if (!confirm("Bersihkan draf notifikasi yang sedang ditulis?")) return;
            clearNotifDraft();
            renderAdmin();
            window.EbookHubAuth?.showToast("Draf notifikasi dibersihkan.", "info");
        });

        notifForm?.addEventListener("submit", async e => {
            e.preventDefault();
            const submitBtn = document.getElementById("ntSubmitBtn");
            const title = document.getElementById("ntTitle").value.trim();
            const message = document.getElementById("ntMessage").value.trim();
            const type = document.getElementById("ntType").value;
            const targetAudience = document.getElementById("ntAudience").value;
            const linkUrl = document.getElementById("ntLinkUrl").value.trim();
            const linkLabel = document.getElementById("ntLinkLabel").value.trim();
            const expiresRaw = document.getElementById("ntExpires").value;

            if (!title || !message) {
                window.EbookHubAuth?.showToast("Judul dan isi pesan notifikasi wajib diisi.", "error");
                return;
            }
            if (linkUrl && !/^(https?:\/\/|\/|[a-z0-9_-]+\.html(#.*)?|#)/i.test(linkUrl)) {
                window.EbookHubAuth?.showToast("Format tautan tidak valid. Gunakan https://..., /..., #..., atau nama-halaman.html.", "error");
                return;
            }

            if (submitBtn) submitBtn.disabled = true;
            const { error } = await window.sb.from("notifications").insert({
                title,
                message,
                type,
                target_audience: targetAudience,
                link_url: linkUrl || null,
                link_label: linkLabel || null,
                expires_at: expiresRaw ? new Date(expiresRaw).toISOString() : null,
                is_active: true,
                created_by: user.id
            });
            if (submitBtn) submitBtn.disabled = false;

            if (error) {
                window.EbookHubAuth?.showToast("Gagal mengirim notifikasi: " + error.message, "error");
                return;
            }
            clearNotifDraft();
            window.EbookHubAuth?.showToast("Notifikasi berhasil dikirim ke pengguna!", "success");
            await fetchAdminData();
            renderAdmin();
            window.EbookHubAuth?.refreshNotifications?.();
        });

        root.querySelectorAll("[data-notif-toggle]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const isActive = btn.dataset.active === "1";
                const { error } = await window.sb
                    .from("notifications")
                    .update({ is_active: !isActive })
                    .eq("id", btn.dataset.notifToggle);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal mengubah status notifikasi: " + error.message, "error");
                    return;
                }
                window.EbookHubAuth?.showToast(!isActive ? "Notifikasi diaktifkan." : "Notifikasi dinonaktifkan.", "info");
                await fetchAdminData();
                renderAdmin();
                window.EbookHubAuth?.refreshNotifications?.();
            });
        });

        root.querySelectorAll("[data-notif-delete]").forEach(btn => {
            btn.addEventListener("click", async () => {
                if (!confirm("Hapus notifikasi ini secara permanen?")) return;
                const { error } = await window.sb.from("notifications").delete().eq("id", btn.dataset.notifDelete);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal menghapus notifikasi: " + error.message, "error");
                    return;
                }
                window.EbookHubAuth?.showToast("Notifikasi dihapus.", "info");
                await fetchAdminData();
                renderAdmin();
                window.EbookHubAuth?.refreshNotifications?.();
            });
        });

        // Create Coupon
        root.querySelector("#adminCouponForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const code = document.getElementById("cpCode").value.trim().toUpperCase();
            const discountType = document.getElementById("cpType").value;
            const discountValue = Number(document.getElementById("cpValue").value);
            const minPurchase = Number(document.getElementById("cpMin").value) || 0;
            const maxDiscount = Number(document.getElementById("cpMax").value) || 0;
            const usageLimit = Number(document.getElementById("cpLimit").value) || 0;
            const expiresRaw = document.getElementById("cpExpires").value;

            const { error } = await window.sb.from("coupons").insert({
                code,
                discount_type: discountType,
                discount_value: discountValue,
                min_purchase: minPurchase,
                max_discount: maxDiscount,
                usage_limit: usageLimit,
                expires_at: expiresRaw ? new Date(expiresRaw).toISOString() : null,
                is_active: true
            });
            if (error) {
                window.EbookHubAuth?.showToast("Gagal membuat kupon: " + error.message, "error");
                return;
            }
            window.EbookHubAuth?.showToast(`Kupon ${code} berhasil dibuat!`, "success");
            await fetchAdminData();
            renderAdmin();
        });

        root.querySelectorAll("[data-coupon-toggle]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const isActive = btn.dataset.active === "1";
                const { error } = await window.sb
                    .from("coupons")
                    .update({ is_active: !isActive })
                    .eq("id", btn.dataset.couponToggle);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal mengubah status kupon: " + error.message, "error");
                    return;
                }
                await fetchAdminData();
                renderAdmin();
            });
        });

        root.querySelectorAll("[data-coupon-delete]").forEach(btn => {
            btn.addEventListener("click", async () => {
                if (!confirm("Hapus kupon promo ini?")) return;
                const { error } = await window.sb.from("coupons").delete().eq("id", btn.dataset.couponDelete);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal menghapus kupon: " + error.message, "error");
                    return;
                }
                await fetchAdminData();
                renderAdmin();
            });
        });

        // Product Moderation Delete
        root.querySelectorAll("[data-admin-del-prod]").forEach(btn => {
            btn.addEventListener("click", async () => {
                if (!confirm(`Hapus produk "${btn.dataset.prodTitle}" dari katalog?`)) return;
                const { error } = await window.sb.from("products").delete().eq("id", btn.dataset.adminDelProd);
                if (error) {
                    window.EbookHubAuth?.showToast("Gagal menghapus produk: " + error.message, "error");
                    return;
                }
                window.EbookHubAuth?.showToast("Produk dihapus oleh admin.", "info");
                await fetchAdminData();
                renderAdmin();
            });
        });
    }

    async function initAdmin(forceReload = false) {
        const user = window.EbookHubAuth?.getCurrentUser();
        const nextAdminId = user && user.role === "admin" ? user.id : null;

        // Jangan mereset form saat token sesi diperbarui otomatis ketika admin kembali dari pindah aplikasi
        if (!forceReload && nextAdminId && loadedAdminUserId === nextAdminId) {
            return;
        }

        loadedAdminUserId = nextAdminId;
        if (nextAdminId) {
            await fetchAdminData();
        }
        renderAdmin();
    }

    document.addEventListener("DOMContentLoaded", () => {
        window.addEventListener("ebookhub:authchange", () => initAdmin(false));
        setTimeout(() => initAdmin(false), 250);
    });
})();
