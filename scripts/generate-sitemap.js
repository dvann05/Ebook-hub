const fs = require("fs");
const path = require("path");

const BASE_URL = "https://ebookhub.my.id";
const SUPABASE_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
const SUPABASE_KEY = "sb_publishable_py8jEx77LsUbCUuB70gOdQ_yzrfpwsK";

async function fetchProducts() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/products?select=slug,published,created_at&order=created_at.desc`, {
            headers: { apikey: SUPABASE_KEY }
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

(async () => {
    const products = await fetchProducts();
    const today = new Date().toISOString().split("T")[0];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

    const pages = [
        { path: "/", priority: "1.0", freq: "daily" },
        { path: "/about.html", priority: "0.7", freq: "monthly" },
        { path: "/contact.html", priority: "0.7", freq: "monthly" },
        { path: "/category.html", priority: "0.8", freq: "weekly" },
        { path: "/search.html", priority: "0.7", freq: "weekly" },
        { path: "/privacy.html", priority: "0.5", freq: "yearly" },
        { path: "/terms.html", priority: "0.5", freq: "yearly" },
        { path: "/refund.html", priority: "0.5", freq: "yearly" }
    ];

    for (const p of pages) {
        xml += `  <url>\n    <loc>${BASE_URL}${p.path}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${p.freq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>\n`;
    }

    for (const item of products) {
        if (!item.slug) continue;
        const lastmod = (item.published || item.created_at || today).slice(0, 10);
        xml += `  <url>\n    <loc>${BASE_URL}/detail.html?slug=${encodeURIComponent(item.slug)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`;
    }

    xml += `</urlset>\n`;

    fs.writeFileSync(path.join(__dirname, "../sitemap.xml"), xml, "utf8");
    console.log(`sitemap.xml berhasil dibuat (${products.length} produk).`);
})();
