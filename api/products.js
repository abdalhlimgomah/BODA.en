const SUPABASE_BACKENDS = [
  {
    name: "primary",
    url: "https://msgqzgzoslearaprgiqq.supabase.co",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zZ3F6Z3pvc2xlYXJhcHJnaXFxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzMzk3MTIsImV4cCI6MjA4NTkxNTcxMn0.fQu1toCisGIly8FZqHy3yoEwnY-e7vthk8PCmkBMifE",
  },
  {
    name: "backup",
    url: "https://wwlwwgqfjhmchrijaojr.supabase.co",
    key: "sb_publishable_wIxpA7t3a2hII8asqYZ1Bg__NoMLLUU",
  },
  {
    name: "backup3",
    url: "https://qhqkgrpezoaugyhzrgyc.supabase.co",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFocWtncnBlem9hdWd5aHpyZ3ljIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk4OTM2ODYsImV4cCI6MjEwNTQ2OTY4Nn0.1ANBV4Bm4JyZWMnXb1CTxkf36eRDGZOIOShK_j3Ynt8",
  },
];


function canFailOver(status) {
  return status === 402 || status === 500 || status === 502 || status === 503 || status === 504;
}

const FETCH_TIMEOUT_MS = 8000;

function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

const FILTER_PAGE_SIZE = 1000;

const LEAN_COLUMNS = [
  "id", "product_id", "sku", "name", "title",
  "price", "original_price", "old_price", "price_before_discount",
  "image", "image1", "image_url", "images",
  "category", "keywords", "tags", "description", "brand", "seller", "source",
  "country", "country_code",
  "created_at", "createdAt", "updated_at",
  "colors", "color_options", "variants", "options", "variant_options",
  "warranty", "free_shipping", "freeShipping", "return_allowed",
  "installment_months", "official_store", "is_official",
  "rating", "rate", "review_count", "reviews_count",
  "qty", "stock", "available_qty", "quantity"
];

const SUPPORTED_COUNTRIES = new Set(["EG", "SA"]);
const COUNTRY_ALIASES = {
  EG: ["EG", "EGY", "EGYPT", "مصر"],
  SA: ["SA", "SAU", "SAUDI", "SAUDI-ARABIA", "KSA", "السعودية"],
};

function isJumiaRow(row) {
  if (!row) return false;
  if (String(row.source || "").toLowerCase() === "jumia") return true;
  return /^jumia(?:[\W_0-9]|$)/i.test(String(row.id || row.product_id || ""));
}

function rowMatchesCountry(row, country) {
  if (!row) return false;
  const target = String(country || "").toUpperCase().trim();
  const aliases = COUNTRY_ALIASES[target] || [target];
  const candidates = [];
  if (row.country) candidates.push(row.country);
  if (row.country_code) candidates.push(row.country_code);
  let extra = row.available_countries;
  if (typeof extra === "string") {
    try { extra = JSON.parse(extra); } catch (_e) { extra = []; }
  }
  if (Array.isArray(extra)) candidates.push.apply(candidates, extra);
  const codes = candidates
    .map((value) => String(value || "").toUpperCase().trim())
    .filter(Boolean);
  if (codes.length) {
    return codes.some((code) => aliases.indexOf(code) !== -1);
  }
  // Jumia is scraped from jumia.com.eg. Untagged rows are Egyptian; otherwise
  // they would be dropped by `country=eq.EG` and vanish from the storefront.
  return isJumiaRow(row) && target === "EG";
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const filter = req.query.filter || "";
  const lean = req.query.lean === "1";
  const select = lean ? LEAN_COLUMNS.join(",") : "*";
  const country = String(req.query.country || "").toUpperCase().trim();
  // Only filter when the caller states a market we actually ship to, so an
  // unknown or missing code can never widen the result set.
  const countryFilter = SUPPORTED_COUNTRIES.has(country) ? country : "";
  let lastError = null;
  for (let index = 0; index < SUPABASE_BACKENDS.length; index += 1) {
    const backend = SUPABASE_BACKENDS[index];
    let url = `${backend.url}/rest/v1/products?select=${encodeURIComponent(select)}&order=created_at.desc`;
    if (filter) url += `&category=eq.${encodeURIComponent(filter)}`;
    // Server-side country scoping: this endpoint used to return every market's
    // rows and relied on the browser to filter, which is how one country's
    // products ended up on another country's pages. Include Jumia rows because
    // they often carry no country value; rowMatchesCountry() below applies the
    // strict rule locally so a foreign-tagged Jumia row still cannot leak.
    if (countryFilter) {
      url += `&or=${encodeURIComponent(
        `(country.eq.${countryFilter},country_code.eq.${countryFilter},source.eq.jumia)`
      )}`;
    }

try {
      const response = await fetchWithTimeout(url, { headers: { apikey: backend.key } });
      if (response.ok) {
        const data = await response.json();
        const rows = Array.isArray(data) ? data : [];
        res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET");
        res.setHeader("Vary", "Accept-Encoding");
        res.setHeader("X-Boda-Supabase-Backend", backend.name);
        return res.status(200).json(countryFilter ? rows.filter((row) => rowMatchesCountry(row, countryFilter)) : rows);
      }

      lastError = new Error(`Supabase ${backend.name} returned ${response.status}`);
      console.error("api/products:", lastError.message);
      if (!canFailOver(response.status)) break;
    } catch (err) {
      lastError = err;
      console.error(`api/products: ${backend.name} unavailable:`, err.message);
    }
  }

  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300, stale-while-revalidate=1800");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.status(200).json([]);
}

