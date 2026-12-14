const fs = require("fs");
const path = require("path");

const BASE_URL = "https://ebookhub.my.id";

(() => {
    const today = new Date().toISOString().split("T")[0];

    const pages = [
        { path: "/", priority: "1.0", freq: "daily" },
        { path: "/about.html", priority: "0.7", freq: "monthly" },
        { path: "/contact.html", priority: "0.7", freq: "monthly" },
        { path: "/privacy.html", priority: "0.5", freq: "yearly" },
        { path: "/terms.html", priority: "0.5", freq: "yearly" },
        { path: "/refund.html", priority: "0.5", freq: "yearly" }
    ];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

    for (const p of pages) {
        xml += `  <url>\n    <loc>${BASE_URL}${p.path}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${p.freq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>\n`;
    }

    xml += `</urlset>\n`;

    fs.writeFileSync(path.join(__dirname, "../sitemap.xml"), xml, "utf8");
    console.log(`sitemap.xml berhasil dibuat (${pages.length} halaman utama).`);
})();
