const fs = require("fs");
const path = require("path");

const BASE_URL = "https://ebookhub.my.id";
const SUPABASE_URL = "https://ktjzruzychqraqttcsbv.supabase.co";
const SUPABASE_KEY = "sb_publishable_py8jEx77LsUbCUuB70gOdQ_yzrfpwsK";
const outputFile = path.join(__dirname, "../rss.xml");

async function fetchProducts() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/products?select=title,slug,description,created_at&order=created_at.desc&limit=50`, {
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

    const items = products.map(p => {
        const url = `${BASE_URL}/detail.html?slug=${encodeURIComponent(p.slug || "")}`;
        const pubDate = p.created_at ? new Date(p.created_at).toUTCString() : new Date().toUTCString();
        return `    <item>
      <title><![CDATA[${p.title || ""}]]></title>
      <link>${url}</link>
      <guid>${url}</guid>
      <description><![CDATA[${p.description || ""}]]></description>
      <pubDate>${pubDate}</pubDate>
    </item>`;
    }).join("\n");

    const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>EbookHub Marketplace</title>
    <link>${BASE_URL}/</link>
    <description>Marketplace jual beli e-book, template desain, e-course, dan produk digital Indonesia.</description>
    <language>id-ID</language>
${items}
  </channel>
</rss>
`;

    fs.writeFileSync(outputFile, rss, "utf8");
    console.log(`rss.xml berhasil dibuat (${products.length} produk).`);
})();
