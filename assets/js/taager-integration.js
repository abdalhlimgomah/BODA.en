(function () {
  "use strict";

  var TAAGER_MERCHANT_API = "https://merchant.api.taager.com/api";
  var TAAGER_COUNTRIES = [
    { code: "EG", name: "مصر", flag: "🇪🇬", slug: "egypt" },
    { code: "SA", name: "السعودية", flag: "🇸🇦", slug: "ksa" },
  ];

  var COUNTRY_STORAGE_KEY = "boda_selected_country";
  var LEGACY_COUNTRY_STORAGE_KEY = "userCountry";
  // Set only when the visitor picks a country themselves, so the geo bootstrap
  // never overrides a real choice.
  var COUNTRY_EXPLICIT_KEY = "boda_country_explicit";
  var COUNTRY_GEO_ENDPOINT = "/api/country";
  var COUNTRY_GEO_TIMEOUT_MS = 4000;
  // Geo detection is cheap but not free: without this timestamp every new tab
  // repeated /api/country before any product could render. Remember a detected
  // country for a day while still letting an explicit choice win immediately.
  var COUNTRY_GEO_AT_KEY = "boda_country_geo_at";
  var COUNTRY_GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  var DEFAULT_COUNTRY = { code: "EG", name: "مصر", flag: "🇪🇬", slug: "egypt" };
  var CACHE_KEY = "boda_taager_products_cache_v2";
  var CACHE_TTL_MS = 10 * 60 * 1000;
  // Ratings are cosmetic. Fetch them from the primary project with the raw
  // fetch so a slow/failing RPC cannot rotate the whole site onto the broken
  // backup backend (and cannot hold the product catalogue hostage).
  var RATINGS_REST_URL = "https://msgqzgzoslearaprgiqq.supabase.co/rest/v1/ratings";
  var RATINGS_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zZ3F6Z3pvc2xlYXJhcHJnaXFxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzMzk3MTIsImV4cCI6MjA4NTkxNTcxMn0.fQu1toCisGIly8FZqHy3yoEwnY-e7vthk8PCmkBMifE";
  var RATINGS_TIMEOUT_MS = 1500;
  var AUTH_FAILURE_BACKOFF_MS = 2 * 60 * 1000;
  var TAAGER_PRODUCTS_PAGE_SIZE = 100;
  var TAAGER_MAX_PAGES = 50;
  var inFlightProductsRequests = {};
  var countryReadyPromise = null;

  var authFailureUntil = 0;
  var authFailedCountries = {};

  function getEdgeFunctionUrl() {
    return window.TAAGER_EDGE_FUNCTION_URL || "";
  }

  function getApiKey() {
    return window.TAAGER_API_KEY || "";
  }

  function getCountryRequestKey(countryCode) {
    return String(countryCode || "ALL").toUpperCase();
  }

  function createTaagerError(message, status) {
    var error = new Error(message);
    error.status = status || 0;
    error.isTaagerAuthError = status === 401 || status === 403;
    return error;
  }

  function isTaagerAuthError(error) {
    if (!error) return false;
    if (error.isTaagerAuthError) return true;
    var status = Number(error.status || 0);
    if (status === 401 || status === 403) return true;
    var message = String(error.message || "");
    return /\b(401|403)\b/.test(message);
  }

  function setAuthFailureBackoff() {
    authFailureUntil = Date.now() + AUTH_FAILURE_BACKOFF_MS;
  }

  function log(level) {
    var args = Array.prototype.slice.call(arguments, 1);
    var prefix = "[Taager]";
    if (level === "error") {
      console.error.apply(console, [prefix].concat(args));
    } else if (level === "warn") {
      console.warn.apply(console, [prefix].concat(args));
    } else {
      console.log.apply(console, [prefix].concat(args));
    }
  }

  function safeNumber(value) {
    var n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function sanitizeText(value) {
    var text = String(value || "").trim();
    if (!text) return "";
    var lowered = text.toLowerCase();
    if (lowered === "null" || lowered === "undefined" || lowered === "n/a") return "";
    return text;
  }

  // Jumia rows are stored in taager_products with an id that starts with
  // "jumia" (English). Normalizers used to rewrite that id to "taager_..." and
  // hard-code source="taager", which made the row lose its Jumia identity in
  // listings/search even though the product page still resolved it.
  function isJumiaProduct(item) {
    if (!item) return false;
    if (String(item.source || "").toLowerCase() === "jumia") return true;
    var id = String(item.id || item.product_id || item.taager_product_id || "");
    return /^jumia(?:$|[\W_0-9])/i.test(id);
  }

  function parseArrayField(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") {
      var text = value.trim();
      if (!text) return [];
      if ((text.indexOf("[") === 0 && text.lastIndexOf("]") === text.length - 1) ||
          (text.indexOf("{") === 0 && text.lastIndexOf("}") === text.length - 1)) {
        try {
          var parsed = JSON.parse(text);
          return Array.isArray(parsed) ? parsed : [];
        } catch (_a) {}
      }
      return text
        .split(/[,\n;|]+/g)
        .map(function (entry) { return sanitizeText(entry); })
        .filter(Boolean);
    }
    return [];
  }

  var MEMORY_CACHE_TTL_MS = 5 * 60 * 1000;
  var IDB_DB_NAME = "buda_store_cache";
  var IDB_STORE_NAME = "taager_products";
  // v5: older entries stored Jumia ids rewritten to `taager_jumia...`, so the
  // old buckets must be discarded or listings keep serving broken links.
  var IDB_KEY_PREFIX = "list_v5_jumia_";
  var _taagerMemoryCache = {};
  var _idbDbPromise = null;

  function getIDB() {
    if (!window.indexedDB) return null;
    if (_idbDbPromise) return _idbDbPromise;
    _idbDbPromise = new Promise(function (resolve) {
      var req;
      try {
        req = window.indexedDB.open(IDB_DB_NAME, 1);
      } catch (_e) {
        resolve(null);
        return;
      }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        _idbDbPromise = null;
        resolve(null);
      };
    });
    return _idbDbPromise;
  }

  function idbSet(key, value) {
    return getIDB()
      .then(function (db) {
        if (!db) return;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(IDB_STORE_NAME, "readwrite");
            tx.objectStore(IDB_STORE_NAME).put(value, key);
            tx.oncomplete = resolve;
            tx.onerror = function () { resolve(); };
            tx.onabort = function () { resolve(); };
          } catch (_e) {
            resolve();
          }
        });
      });
  }

  function idbGet(key) {
    return getIDB()
      .then(function (db) {
        if (!db) return null;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(IDB_STORE_NAME, "readonly");
            var reqGet = tx.objectStore(IDB_STORE_NAME).get(key);
            reqGet.onsuccess = function () {
              resolve(reqGet.result || null);
            };
            reqGet.onerror = function () { resolve(null); };
          } catch (_e) {
            resolve(null);
          }
        });
      });
  }

  function idbDeleteKey(key) {
    return getIDB()
      .then(function (db) {
        if (!db) return;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(IDB_STORE_NAME, "readwrite");
            tx.objectStore(IDB_STORE_NAME).delete(key);
            tx.oncomplete = resolve;
            tx.onerror = function () { resolve(); };
            tx.onabort = function () { resolve(); };
          } catch (_e) {
            resolve();
          }
        });
      });
  }

  function idbClearAll() {
    return getIDB()
      .then(function (db) {
        if (!db) return;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(IDB_STORE_NAME, "readwrite");
            tx.objectStore(IDB_STORE_NAME).clear();
            tx.oncomplete = resolve;
            tx.onerror = function () { resolve(); };
            tx.onabort = function () { resolve(); };
          } catch (_e) {
            resolve();
          }
        });
      });
  }

  function getCacheKeyForCountry(countryCode) {
    return IDB_KEY_PREFIX + getCountryRequestKey(countryCode);
  }

  // ===== Legacy cleanup: the old localStorage cache (boda_taager_products_cache_v2)
  // exceeded the ~5MB quota so it failed silently and caused a full-table download
  // on every page load. Remove it so it frees space and is never read again.
  try {
    if (localStorage.getItem(CACHE_KEY)) localStorage.removeItem(CACHE_KEY);
  } catch (_a) {}

  function getCachedProducts(countryCode, allowStale) {
    if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ === true) return Promise.resolve(null);
    var cacheKey = getCacheKeyForCountry(countryCode);
    var mem = _taagerMemoryCache[cacheKey];
    if (mem && Date.now() - mem.t < MEMORY_CACHE_TTL_MS) {
      return Promise.resolve(mem.products);
    }
    return idbGet(cacheKey).then(function (entry) {
      if (!entry || !entry.timestamp || !Array.isArray(entry.products)) return null;
      if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
        _taagerMemoryCache[cacheKey] = {
          t: entry.timestamp,
          products: entry.products,
        };
        return entry.products;
      }
      // Offline fallback: search results may still use the last good catalogue
      // even when the 10-minute cache window has expired. Normal callers keep
      // the old behaviour and drop stale data.
      if (allowStale && entry.products.length) {
        _taagerMemoryCache[cacheKey] = {
          t: entry.timestamp,
          products: entry.products,
        };
        return entry.products;
      }
      // Keep the last good catalogue on disk; normal callers ignore it, while
      // the search page can still use it as an offline fallback.
      return null;
    });
  }

  function setCachedProducts(products, countryCode) {
    if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ === true) return;
    var cacheKey = getCacheKeyForCountry(countryCode);
    _taagerMemoryCache[cacheKey] = { t: Date.now(), products: products };
    idbSet(cacheKey, { timestamp: Date.now(), products: products }).catch(function () {});
  }

  function findCountryByCode(code) {
    if (!code) return null;
    code = String(code).toUpperCase();
    for (var i = 0; i < TAAGER_COUNTRIES.length; i++) {
      if (TAAGER_COUNTRIES[i].code === code) return TAAGER_COUNTRIES[i];
    }
    return null;
  }

  function isCountryExplicit() {
    try {
      return localStorage.getItem(COUNTRY_EXPLICIT_KEY) === "1";
    } catch (_a) {
      return false;
    }
  }

  function markCountryExplicit() {
    try {
      localStorage.setItem(COUNTRY_EXPLICIT_KEY, "1");
    } catch (_a) {}
  }

  // Synchronous by contract: every consumer (cart, checkout, addresses, phone
  // prefixes) reads the country during its own init, so this must never await.
  // It returns the stored selection when there is one and otherwise reports the
  // Egypt default WITHOUT persisting it, which leaves room for detectCountry()
  // to replace that guess with the visitor's real country.
  function getSelectedCountry() {
    try {
      var raw = localStorage.getItem(COUNTRY_STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        var canonical = findCountryByCode(parsed && parsed.code);
        if (canonical) {
          try { localStorage.setItem(LEGACY_COUNTRY_STORAGE_KEY, canonical.code); } catch (_a) {}
          return canonical;
        }
      }
    } catch (_a) {}

    // Legacy mirror key (userCountry) — restore it as the canonical selection.
    try {
      var legacy = findCountryByCode(localStorage.getItem(LEGACY_COUNTRY_STORAGE_KEY));
      if (legacy) {
        localStorage.setItem(COUNTRY_STORAGE_KEY, JSON.stringify(legacy));
        return legacy;
      }
    } catch (_a) {}

    return DEFAULT_COUNTRY;
  }

  function persistCountry(country) {
    var valid = findCountryByCode(country && country.code);
    if (!valid) return null;
    try {
      localStorage.setItem(COUNTRY_STORAGE_KEY, JSON.stringify(valid));
      localStorage.setItem(LEGACY_COUNTRY_STORAGE_KEY, valid.code);
    } catch (_a) {}
    return valid;
  }

  function setSelectedCountry(country) {
    var valid = persistCountry(country);
    if (!valid) valid = DEFAULT_COUNTRY;
    markCountryExplicit();
    try {
      document.dispatchEvent(
        new CustomEvent("boda:country-changed", { detail: valid })
      );
    } catch (_a) {}
  }

  // Asks the edge for the visitor's country. Runs at most once per browser and
  // only while the visitor has never picked a country themselves, so a real
  // choice always wins. Resolves to the country that ended up selected.
  function detectCountry() {
    if (countryReadyPromise) return countryReadyPromise;

    countryReadyPromise = (async function () {
      if (isCountryExplicit()) return getSelectedCountry();

      var current = getSelectedCountry();
      try {
        var geoAt = Number(localStorage.getItem(COUNTRY_GEO_AT_KEY) || 0);
        if (geoAt && Date.now() - geoAt < COUNTRY_GEO_CACHE_TTL_MS) return current;
      } catch (_geo) {}
      var requested = current && current.code ? current.code : DEFAULT_COUNTRY.code;

      if (typeof fetch !== "function") return current;
      if (location && location.protocol === "file:") return current;
      // A local static server (VS Code Live Server, python -m http.server)
      // has no /api/country route. Skip it instead of logging a 404; the
      // stored/default country is already correct for local QA.
      var host = String((location && location.hostname) || "");
      if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(host)) return current;

      var controller = typeof AbortController === "function" ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, COUNTRY_GEO_TIMEOUT_MS) : null;

      try {
        var response = await fetch(
          COUNTRY_GEO_ENDPOINT + "?default=" + encodeURIComponent(requested),
          controller ? { signal: controller.signal } : undefined
        );
        if (!response.ok) return current;
        var payload = await response.json();
        var detected = findCountryByCode(payload && payload.country);
        if (!detected || !payload.detected) return current;
        if (detected.code === current.code) return current;
        // Not an explicit choice, so adopt the detected country silently. Going
        // through persistCountry (not setSelectedCountry) keeps the "explicit"
        // flag clear so a later visit can re-detect if the visitor travels.
        persistCountry(detected);
        try { localStorage.setItem(COUNTRY_GEO_AT_KEY, String(Date.now())); } catch (_g) {}
        try {
          document.dispatchEvent(
            new CustomEvent("boda:country-detected", { detail: detected })
          );
        } catch (_a) {}
        return detected;
      } catch (_e) {
        return current;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();

    return countryReadyPromise;
  }

  function getAvailableCountries() {
    return TAAGER_COUNTRIES;
  }

  function normalizeTaagerProduct(item) {
    if (!item || typeof item !== "object") return null;
    var id = String(
      item.variantId || item.id || item.product_id || item.productId || item.sku || item.code || item.legacyVariantId || ""
    ).trim();
    if (!id) return null;

    var fin = item.financials || {};
    var price = safeNumber(
      fin.finalPrice || fin.price || item.price || item.current_price || item.final_price || item.amount || item.sale_price
    );
    var originalPrice = safeNumber(
      fin.originalPrice || fin.finalPriceBeforeDiscount || fin.discountedPrice ||
      item.original_price || item.old_price || item.list_price || item.compare_at_price
    );
    if (originalPrice > 0 && originalPrice >= price) {
      price = Math.min(price, originalPrice);
      originalPrice = Math.max(price, originalPrice);
    } else {
      originalPrice = 0;
    }

    var image = "";
    var VIDEO_SOURCE_RE = /\.(mp4|webm|mov|m4v|ogv|mkv|avi|m3u8|mpg|mpeg|ts)([?#].*)?$/i;
    var thumbnail = item.thumbnail || item.thumbnailUrl || "";
    if (thumbnail && !VIDEO_SOURCE_RE.test(thumbnail)) image = thumbnail;
    if (!image) {
      var imageCandidates = [
        item.image_url, item.image, item.product_image,
        item.img, item.imageUrl, item.image1, item.image_1,
      ];
      for (var i = 0; i < imageCandidates.length; i++) {
        var candidate = sanitizeText(imageCandidates[i]);
        if (candidate && !VIDEO_SOURCE_RE.test(candidate)) {
          image = candidate;
          break;
        }
      }
    }
    if (!image && Array.isArray(item.images) && item.images.length) {
      for (var vi = 0; vi < item.images.length; vi++) {
        var imgEntry = sanitizeText(item.images[vi]);
        if (imgEntry && !VIDEO_SOURCE_RE.test(imgEntry)) {
          image = imgEntry;
          break;
        }
      }
    }

    if (!window.__taager_debug_logged__) {
      window.__taager_debug_logged__ = true;
      console.log("[Taager] Normalize raw image fields:", {
        thumbnail: item.thumbnail,
        thumbnailUrl: item.thumbnailUrl,
        image_url: item.image_url,
        image: item.image,
        product_image: item.product_image,
        img: item.img,
        imageUrl: item.imageUrl,
        image1: item.image1,
        image_1: item.image_1,
        image2: item.image2,
        image_2: item.image_2,
        image3: item.image3,
        image_3: item.image_3,
        image4: item.image4,
        image_4: item.image_4,
        image5: item.image5,
        image_5: item.image_5,
        image6: item.image6,
        image_6: item.image_6,
        image7: item.image7,
        image_7: item.image_7,
        image8: item.image8,
        image_8: item.image_8,
        images: item.images,
        gallery: item.gallery,
        extra_images: item.extra_images,
        additional_images: item.additional_images,
        media: item.media,
        variantImages: item.variantImages,
        productImage: item.productImage,
      });
    }

    var category = sanitizeText(
      item.category || item.category_name || item.type || item.categoryId ||
      (Array.isArray(item.tags) ? item.tags[0] : item.tag) || "بدون تصنيف"
    );
    var description = sanitizeText(
      item.description || item.summary || item.details ||
      (item.additionalInfo ? item.additionalInfo.description : "") || ""
    );
    var additionalInfo = item.additionalInfo || {};
    var quickDetails = sanitizeText(
      item.quickDetails || item.quick_details || item.quickDetail || additionalInfo.quickDetails || additionalInfo.quick_details || ""
    );
    var contentIdeas = sanitizeText(
      item.contentIdeas || item.content_ideas || item.contentIdea || item.content_idea || additionalInfo.contentIdeas || additionalInfo.content_ideas || ""
    );
    var howToUse = sanitizeText(
      item.howToUse || item.how_to_use || item.usageInstructions || additionalInfo.howToUse || additionalInfo.how_to_use || ""
    );
    var videos = parseArrayField(item.videos || item.media || item.videoUrls || item.video_urls || additionalInfo.videos || []);
    var name = sanitizeText(item.name || item.title || item.product_name || "منتج من تاجِر");

    var availableCountries = [];
    if (item._taager_country) {
      availableCountries = [item._taager_country];
    } else if (Array.isArray(item.available_countries)) {
      availableCountries = item.available_countries;
    } else if (item.country || item.country_code) {
      availableCountries = [String(item.country || item.country_code)];
    } else {
      availableCountries = ["EG"];
    }

    var jumia = isJumiaProduct(item);
    var normalized = {
      id: jumia ? id : "taager_" + id,
      source: jumia ? "jumia" : "taager",
      taager_product_id: id,
      name: name,
      quick_details: quickDetails,
      content_ideas: contentIdeas,
      how_to_use: howToUse,
      videos: videos.length ? videos : [],
      price: price,
      original_price: originalPrice || undefined,
      image: image,
      images: Array.isArray(item.images) && item.images.length ? item.images : (image ? [image] : []),
      image1: item.image1 || item.image_1 || "",
      image2: item.image2 || item.image_2 || "",
      image3: item.image3 || item.image_3 || "",
      image4: item.image4 || item.image_4 || "",
      image5: item.image5 || item.image_5 || "",
      image6: item.image6 || item.image_6 || "",
      image7: item.image7 || item.image_7 || "",
      image8: item.image8 || item.image_8 || "",
      image_url: item.image_url || item.imageUrl || "",
      imageUrl: item.imageUrl || item.image_url || "",
      gallery: item.gallery || item.extra_images || item.additional_images || "",
      category: category,
      description: description,
      available_countries: availableCountries,
      seller: "تاجر",
      seller_id: "taager",
      seller_email: "",
      rating: 0,
      reviewCount: 0,
      ratingSource: "ratings",
      rating_source: "ratings",
      hasSupabaseRatings: true,
      stock: 999,
      stockStatus: "in_stock",
    };

    var stockInfo = item.stockAvailability || item.stock || {};
    if (stockInfo.stockBucket || stockInfo.stockRange) {
      var bucket = String(stockInfo.stockBucket || stockInfo.stockRange || "");
      if (bucket === "NOT_AVAILABLE" || bucket.indexOf("NOT") === 0) {
        normalized.stock = 0;
        normalized.stockStatus = "out_of_stock";
      } else if (bucket.indexOf("LESS_THAN") === 0) {
        normalized.stock = 5;
      } else if (bucket.indexOf("more_than_100") === 0) {
        normalized.stock = 999;
      } else {
        normalized.stock = 50;
      }
    }

    if (item.brand) normalized.brand = sanitizeText(item.brand);
    if (item.vendor) normalized.seller = sanitizeText(item.vendor);

    return normalized;
  }

  function normalizeStoredTaagerProduct(item) {
    if (!item || typeof item !== "object") return null;

    var storedId = sanitizeText(item.id);
    var jumia = isJumiaProduct(item);
    var taagerProductId = sanitizeText(
      item.taager_product_id ||
      item.product_id ||
      item.productId ||
      item.variantId ||
      (storedId.indexOf("taager_") === 0 ? storedId.slice(7) : storedId)
    );
    var id = storedId
      ? (storedId.indexOf("taager_") === 0 || jumia
        ? storedId
        : (taagerProductId && storedId === taagerProductId ? "taager_" + taagerProductId : storedId))
      : (taagerProductId ? (jumia ? taagerProductId : "taager_" + taagerProductId) : "");
    if (!id) return null;

    var image = sanitizeText(item.image || item.image_url || item.imageUrl || item.thumbnail);
    var images = parseArrayField(item.images);
    var availableCountries = parseArrayField(item.available_countries).map(function (entry) {
      return sanitizeText(entry).toUpperCase();
    }).filter(Boolean);

    var quickDetails = sanitizeText(item.quick_details || item.quickDetails || "");
    var contentIdeas = sanitizeText(item.content_ideas || item.contentIdeas || "");
    var howToUse = sanitizeText(item.how_to_use || item.howToUse || "");
    var videos = parseArrayField(item.videos || []);

    return {
      id: id,
      source: jumia ? "jumia" : "taager",
      raw_data: item.raw_data,
      sizes: item.sizes,
      colors: item.colors,
      taager_product_id: taagerProductId || (id.indexOf("taager_") === 0 ? id.slice(7) : id),
      product_id: taagerProductId || (id.indexOf("taager_") === 0 ? id.slice(7) : id),
      name: sanitizeText(item.name || item.title || item.product_name || "منتج من تاجِر"),
      description: sanitizeText(item.description || item.summary || item.details),
      quick_details: quickDetails,
      content_ideas: contentIdeas,
      how_to_use: howToUse,
      videos: videos.length ? videos : [],
      category: sanitizeText(item.category || item.category_name || item.type || "بدون تصنيف"),
      price: safeNumber(item.price || item.current_price || item.final_price || item.amount),
      original_price: safeNumber(item.original_price || item.old_price || item.list_price || item.compare_at_price) || undefined,
      image: image,
      images: images.length ? images : (image ? [image] : []),
      image1: sanitizeText(item.image1 || item.image_1),
      image2: sanitizeText(item.image2 || item.image_2),
      image3: sanitizeText(item.image3 || item.image_3),
      image4: sanitizeText(item.image4 || item.image_4),
      image5: sanitizeText(item.image5 || item.image_5),
      image6: sanitizeText(item.image6 || item.image_6),
      image7: sanitizeText(item.image7 || item.image_7),
      image8: sanitizeText(item.image8 || item.image_8),
      image_url: sanitizeText(item.image_url || item.imageUrl || image),
      imageUrl: sanitizeText(item.imageUrl || item.image_url || image),
      gallery: item.gallery || item.extra_images || item.additional_images || "",
      available_countries: availableCountries,
      seller: sanitizeText(item.seller || item.vendor || "تاجر") || "تاجر",
      seller_id: sanitizeText(item.seller_id || "taager") || "taager",
      seller_email: sanitizeText(item.seller_email || item.vendor_email || item.owner_email),
      brand: sanitizeText(item.brand || item.vendor || item.store_name),
      stock: safeNumber(item.stock || item.quantity || 999) || 0,
      stockStatus: sanitizeText(item.stock_status || item.stockStatus || "in_stock") || "in_stock",
      stock_status: sanitizeText(item.stock_status || item.stockStatus || "in_stock") || "in_stock",
      rating: safeNumber(item.rating),
      reviewCount: safeNumber(item.reviewCount || item.review_count),
      ratingSource: sanitizeText(item.ratingSource || item.rating_source || "ratings") || "ratings",
      rating_source: sanitizeText(item.rating_source || item.ratingSource || "ratings") || "ratings",
      hasSupabaseRatings: true,
      created_at: item.created_at,
      updated_at: item.updated_at,
      last_synced_at: item.last_synced_at,
      is_active: item.is_active !== false,
    };
  }

  function buildEdgeHeaders(apiKey) {
    var headers = { "Content-Type": "application/json" };
    if (window.SUPABASE_ANON_KEY) {
      headers.apikey = window.SUPABASE_ANON_KEY;
      // New sb_publishable keys are API keys, not JWTs. They belong on the
      // apikey header only; legacy anon JWTs retain the old bearer behavior.
      if (String(window.SUPABASE_ANON_KEY).indexOf("sb_") !== 0) {
        headers.Authorization = "Bearer " + window.SUPABASE_ANON_KEY;
      }
    }
    if (apiKey) headers["x-api-key"] = apiKey;
    return headers;
  }

  async function fetchTaagerProductsFromEdge(action, countryCode, normalizer) {
    var edgeUrl = getEdgeFunctionUrl();
    if (!edgeUrl) return [];

    var apiKey = getApiKey();
    var url = edgeUrl + "?action=" + encodeURIComponent(action);
    if (countryCode) url += "&country=" + encodeURIComponent(countryCode);

    var response = await fetch(url, { headers: buildEdgeHeaders(apiKey) });
    if (!response.ok) {
      var errorText = await response.text();
      var errorMessage = "Edge function returned " + response.status;
      if (errorText) {
        try {
          var parsedError = JSON.parse(errorText);
          if (parsedError && parsedError.error) {
            errorMessage = parsedError.error;
          }
        } catch (_b) {
          errorMessage += ": " + errorText;
        }
      }
      throw createTaagerError(errorMessage, response.status);
    }

    var data = await response.json();
    var items = Array.isArray(data)
      ? data
      : Array.isArray(data.products)
      ? data.products
      : Array.isArray(data.data)
      ? data.data
      : [];

    return items.map(normalizer).filter(Boolean);
  }

  async function fetchTaagerProductsFromSupabase(countryCode) {
    if (
      !window.supabaseClient ||
      typeof window.supabaseClient.fetchTaagerProducts !== "function"
    ) {
      return [];
    }

    try {
      var products = await window.supabaseClient.fetchTaagerProducts(countryCode);
      if (Array.isArray(products) && products.length) {
        log("info", "Loaded " + products.length + " Taager products from Supabase");
        return products;
      }
    } catch (error) {
      log("warn", "Supabase taager_products fetch failed:", error.message);
    }

    return [];
  }

  // How many stored products a single listing page pulls. The catalog holds
  // thousands of rows (each with heavy description/content fields), so pulling
  // all of them moved 9-35 MB and froze the main thread. A bounded slice keeps
  // the payload small while still giving every home section enough to fill.
  var TAAGER_STORED_LIMIT = 200;
  var TAAGER_STORED_SELECT =
    "id,taager_product_id,name,created_at,description,quick_details,content_ideas,how_to_use,videos,category,price,original_price,image,images,image1,image2,image3,image4,image5,image6,image7,image8,available_countries,stock,stock_status,brand,seller,source,is_active,updated_at,last_synced_at";

  // Bounded, single-page PostgREST read. Country is filtered server-side (jsonb
  // containment). Sorting on created_at server-side made this heavy table hit
  // the 10s statement timeout, so we take a bounded slice and sort it here.
  // Returns [] when no backend/key is available so callers can fall back to the
  // edge function.
  async function fetchStoredTaagerProductsFromRest(countryCode) {
    var base = String(window.SUPABASE_URL || "").replace(/\/+$/, "");
    if (!base && window.TAAGER_EDGE_FUNCTION_URL) {
      base = String(window.TAAGER_EDGE_FUNCTION_URL).split("/functions/v1/")[0];
    }
    var key = String(window.SUPABASE_ANON_KEY || "");
    var cc = String(countryCode || "").toUpperCase();
    if (!base || !key || !cc || typeof fetch !== "function") return [];

    // Jumia rows often have no available_countries tag (the scraper targets
    // Egypt). Include them in the server slice and let matchesCountry() apply
    // the market rule locally instead of losing them at PostgREST level.
    var countryFilter = "or=" + encodeURIComponent(
      '(available_countries.cs.["' + cc + '"],source.eq.jumia)'
    );
    var query = "select=" + encodeURIComponent(TAAGER_STORED_SELECT) +
      "&is_active=eq.true" +
      "&" + countryFilter +
      "&limit=" + TAAGER_STORED_LIMIT;

    var headers = { apikey: key, Accept: "application/json" };
    // New sb_publishable keys belong on the apikey header only; legacy anon
    // JWTs keep the bearer header (mirrors buildEdgeHeaders).
    if (key.indexOf("sb_") !== 0) headers.Authorization = "Bearer " + key;

    var response = await fetch(base + "/rest/v1/taager_products?" + query, { headers: headers });
    if (!response.ok) {
      throw createTaagerError("PostgREST returned " + response.status, response.status);
    }
    var data = await response.json();
    var rows = Array.isArray(data) ? data : [];
    return rows.map(normalizeStoredTaagerProduct).filter(Boolean).sort(function (a, b) {
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
  }

  async function fetchStoredTaagerProducts(countryCode) {
    try {
      var viaRest = await fetchStoredTaagerProductsFromRest(countryCode);
      if (Array.isArray(viaRest) && viaRest.length) {
        log("info", "Loaded " + viaRest.length + " Taager products from REST (limit " + TAAGER_STORED_LIMIT + ")");
        return viaRest;
      }
    } catch (error) {
      log("warn", "Stored Taager products REST fetch failed:", error.message);
    }

    try {
      var products = await fetchTaagerProductsFromEdge("stored-products", countryCode, normalizeStoredTaagerProduct);
      if (Array.isArray(products) && products.length) {
        log("info", "Loaded " + products.length + " Taager products from stored-products");
        return products;
      }
    } catch (error) {
      log("warn", "Stored Taager products fetch failed:", error.message);
    }

    return [];
  }

  async function annotateTaagerRatings(products) {
    if (!products || !products.length) return products;
    var need = products.filter(function (p) { return !p || !(Number(p.reviewCount) > 0); });
    if (!need.length) return products;
    var sumMap = {};
    var cache = {};
    if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ !== true) {
      try {
        var stored = JSON.parse(localStorage.getItem("boda_ratings_cache") || "{}");
        if (stored && stored.data && stored.at && Date.now() - Number(stored.at) < 86400000) {
          cache = stored.data;
        }
        need.forEach(function (p) {
          var id = String(p.id || "").trim();
          var r = id && cache[id];
          if (!r) return;
          if (r.total > 0) {
            p.rating = Number((r.sum / r.total).toFixed(1));
            p.reviewCount = r.total;
            p.ratingSource = "ratings";
            p.rating_source = "ratings";
          }
        });
        need = need.filter(function (p) {
          var id = String(p.id || "").trim();
          var r = id && cache[id];
          return !r || (!r.total && !r.checked);
        });
      } catch (e) {}
    }
    var ids = need.map(function (p) { return String(p.id || "").trim(); }).filter(Boolean);
    if (!ids.length) return products;

    var rawFetch = window.__bodaRawFetch || (typeof fetch === "function" ? fetch : null);
    if (!rawFetch) return products;

    var chunks = [];
    for (var i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));

    var results = await Promise.all(chunks.map(async function (chunk) {
      var encoded = chunk.map(function (id) { return encodeURIComponent(id); }).join(",");
      var url = RATINGS_REST_URL + "?select=item_id%2Crating&item_id=in.(" + encoded + ")";
      var controller = typeof AbortController === "function" ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, RATINGS_TIMEOUT_MS) : null;
      try {
        var headers = {
          apikey: RATINGS_ANON_KEY,
          Authorization: "Bearer " + RATINGS_ANON_KEY,
          Accept: "application/json",
        };
        try {
          var email = localStorage.getItem("userEmail") || localStorage.getItem("user_email") || "";
          if (email) headers["x-user-email"] = email;
        } catch (_e) {}
        var response = await rawFetch(url, {
          headers: headers,
          signal: controller ? controller.signal : undefined,
        });
        if (!response.ok) return { ids: chunk, rows: [], ok: false };
        var rows = await response.json();
        return { ids: chunk, rows: Array.isArray(rows) ? rows : [], ok: true };
      } catch (e) {
        return { ids: chunk, rows: [], ok: false };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }));

    results.forEach(function (result) {
      var byId = {};
      result.rows.forEach(function (row) {
        var id = String(row && row.item_id || "").trim();
        var value = Number(row && row.rating) || 0;
        if (!id || !(value > 0)) return;
        var entry = byId[id] || (byId[id] = { sum: 0, total: 0 });
        entry.sum += value;
        entry.total += 1;
      });
      // An empty successful answer is final for this batch: remember it so the
      // next page load never repeats the same wide ratings query.
      if (result.ok) {
        result.ids.forEach(function (id) {
          if (!byId[id]) cache[id] = { sum: 0, total: 0, checked: true };
        });
      }
      Object.keys(byId).forEach(function (id) {
        var value = byId[id];
        if (!(value.total > 0)) return;
        sumMap[id] = value;
        cache[id] = { sum: value.sum, total: value.total };
      });
    });

    need.forEach(function (p) {
      var id = String(p.id || "").trim();
      var s = sumMap[id];
      if (s && !(Number(p.reviewCount) > 0)) {
        p.rating = Number((s.sum / s.total).toFixed(1));
        p.reviewCount = s.total;
        p.ratingSource = "ratings";
        p.rating_source = "ratings";
      }
    });
    if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ !== true) {
      try {
        localStorage.setItem("boda_ratings_cache", JSON.stringify({ at: Date.now(), data: cache }));
      } catch (e2) {}
    }
    return products;
  }

  function annotateRatingsInBackground(products) {
    if (!products || !products.length) return;
    try {
      var task = annotateTaagerRatings(products);
      if (task && typeof task.catch === "function") {
        task.catch(function (e) { console.warn("taager ratings annotation failed", e); });
      }
    } catch (e) { /* ratings never block the catalogue */ }
  }

  async function fetchTaagerProducts(countryCode) {
    var requestKey = getCountryRequestKey(countryCode);
    if (inFlightProductsRequests[requestKey]) {
      return inFlightProductsRequests[requestKey];
    }

    var requestPromise = (async function () {
    var cached = await getCachedProducts(countryCode);
    if (cached && cached.length) {
      annotateRatingsInBackground(cached);
      return filterByCountry(cached, countryCode);
    }

    var storedProducts = await fetchStoredTaagerProducts(countryCode);
    if (storedProducts.length) {
      annotateRatingsInBackground(storedProducts);
      setCachedProducts(storedProducts, countryCode);
      document.dispatchEvent(new CustomEvent("boda:products-updated", {
        detail: { source: "taager-stored", count: storedProducts.length },
      }));
      return filterByCountry(storedProducts, countryCode);
    }

    var supabaseProducts = await fetchTaagerProductsFromSupabase(countryCode);
    if (supabaseProducts.length) {
      annotateRatingsInBackground(supabaseProducts);
      setCachedProducts(supabaseProducts, countryCode);
      document.dispatchEvent(new CustomEvent("boda:products-updated", {
        detail: { source: "taager-supabase", count: supabaseProducts.length },
      }));
      return filterByCountry(supabaseProducts, countryCode);
    }

    return [];
    })();

    inFlightProductsRequests[requestKey] = requestPromise;
    try {
      return await requestPromise;
    } finally {
      delete inFlightProductsRequests[requestKey];
    }
    }

  async function fetchTaagerProductDetail(productId) {
    var selectedCode = "";
    var selected = getSelectedCountry();
    if (selected && selected.code) selectedCode = selected.code;

    // Only the selected country's bucket may satisfy a product detail lookup.
    // The shared "ALL" bucket holds every market, so reading it here let a
    // Saudi page resolve an Egyptian product.
    if (selectedCode) {
      var cached = await getCachedProducts(selectedCode);
      if (cached) {
        var found = null;
        for (var i = 0; i < cached.length; i++) {
          if (cached[i].id === productId || cached[i].taager_product_id === productId) {
            found = cached[i];
            break;
          }
        }
        if (found) return found;
      }
    }

    var allProducts = await fetchTaagerProducts(selectedCode);
    for (var j = 0; j < allProducts.length; j++) {
      if (allProducts[j].id === productId || allProducts[j].taager_product_id === productId) {
        return allProducts[j];
      }
    }
    return null;
  }

  function filterByCountry(products, countryCode) {
    if (!Array.isArray(products)) return [];
    // No country resolved yet means we cannot prove a product belongs to the
    // visitor's market, so show nothing rather than another country's catalog.
    if (!countryCode) return [];
    return products.filter(function (product) {
      return matchesCountry(product, countryCode);
    });
  }

  function getCountrySlug(code) {
    for (var i = 0; i < TAAGER_COUNTRIES.length; i++) {
      if (TAAGER_COUNTRIES[i].code === code) return TAAGER_COUNTRIES[i].slug;
    }
    return code;
  }

  function countryKeyMatches(value, code) {
    var upp = String(value || "").toUpperCase().trim();
    if (!upp) return false;
    var upper = String(code || "").toUpperCase().trim();
    var iso3 = { EG: "EGY", SA: "SAU", AE: "ARE", IQ: "IRQ", OM: "OMN" };
    var slugs = {
      EG: ["EGYPT", "مصر"],
      SA: ["KSA", "SAUDI-ARABIA", "SAUDI ARABIA", "السعودية"],
      AE: ["UAE", "EMIRATES", "الإمارات"],
      IQ: ["IRAQ", "العراق"],
      OM: ["OMAN", "عمان"],
    };
    if (upp === upper) return true;
    if (upp === iso3[upper]) return true;
    var list = slugs[upper] || [];
    for (var i = 0; i < list.length; i++) {
      if (upp === list[i]) return true;
    }
    return false;
  }

  function matchesCountry(product, countryCode) {
    if (!product) return false;
    var upper = String(countryCode || "").toUpperCase().trim();
    if (!upper) return false;
    var countryField = String(product.country || product.country_code || "").toUpperCase().trim();
    var countries = Array.isArray(product.available_countries) ? product.available_countries : [];
    if (countries.length) {
      for (var i = 0; i < countries.length; i++) {
        if (countryKeyMatches(countries[i], upper)) return true;
      }
      return false;
    }
    if (countryField) return countryKeyMatches(countryField, upper);
    // Jumia rows come from jumia.com.eg and may have no country tag at all.
    // Treat those as Egyptian so they are not silently dropped from every
    // listing; explicitly tagged Jumia rows still follow the tag above.
    if (isJumiaProduct(product)) return upper === "EG";
    // A product with no country metadata is not evidence that it ships to this
    // country. Treating it as a match leaked one country's catalog into another.
    return false;
  }

  function filterProductsByCountry(products, countryCode) {
    if (!Array.isArray(products)) return [];
    var upper = String(countryCode || "").toUpperCase().trim();
    if (!upper) return [];
    return products.filter(function (product) {
      return matchesCountry(product, upper);
    });
  }

  function mergeTaagerIntoStore(taagerProducts) {
    if (!window.BudaStore || !taagerProducts.length) return;
    var allProducts = window.BudaStore.getAllProducts();
    var added = 0;
    for (var i = 0; i < taagerProducts.length; i++) {
      var tp = taagerProducts[i];
      if (!tp || !tp.id) continue;
      if (allProducts[tp.id]) continue;
      window._supabaseProductCache = window._supabaseProductCache || {};
      window._supabaseProductCache[tp.id] = tp;
      if (i === 0) {
        console.log("[Taager] Merging first product images:", tp.images);
        console.log("[Taager] Merging first product image1-5:", tp.image1, tp.image2, tp.image3, tp.image4, tp.image5);
      }
      added++;
    }
    if (added > 0) {
      log("info", "Merged " + added + " Taager products into store");
    }
  }

  function annotateCartItemWithSource(item, selectedCountry) {
    if (!item) return item;
    var product = window.BudaStore ? window.BudaStore.getProductById(String(item.id)) : null;
    if (product && product.source === "taager") {
      item.source = "taager";
      item.taager_product_id = product.taager_product_id || item.id;
      item.country_code = (selectedCountry && selectedCountry.code) || "EG";
    }
    return item;
  }

  function getOrderPayloadExtra(selectedCountry) {
    return {
      order_source: "taager",
      country_code: (selectedCountry && selectedCountry.code) || "EG",
      taager_order_status: "not_submitted",
    };
  }

  function hydrateSelectedCountryFromOrder(order) {
    if (!order) return null;
    var code = order.country_code || order.countryCode || "";
    if (!code) return null;
    for (var i = 0; i < TAAGER_COUNTRIES.length; i++) {
      if (TAAGER_COUNTRIES[i].code === code) return TAAGER_COUNTRIES[i];
    }
    return null;
  }

  function clearCache() {
    _taagerMemoryCache = {};
    idbClearAll();
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch (_a) {}
  }

  function getTaagerConfig() {
    return {
      apiKey: getApiKey(),
      taagerId: window.TAAGER_TAAGER_ID || "",
      sessionKey: window.TAAGER_SESSION_KEY || "",
      edgeUrl: getEdgeFunctionUrl(),
      merchantApi: window.TAAGER_MERCHANT_API || TAAGER_MERCHANT_API,
    };
  }

  async function loadCredentialsFromSupabase() {
    try {
      if (window.supabaseClient && typeof window.supabaseClient.loadTaagerCredentials === "function") {
        await window.supabaseClient.loadTaagerCredentials();
        return true;
      }
    } catch (_e) {}
    return false;
  }

  window.TaagerIntegration = {
    COUNTRIES: TAAGER_COUNTRIES,
    COUNTRY_STORAGE_KEY: COUNTRY_STORAGE_KEY,
    getSelectedCountry: getSelectedCountry,
    setSelectedCountry: setSelectedCountry,
    detectCountry: detectCountry,
    countryReady: detectCountry,
    getAvailableCountries: getAvailableCountries,
    fetchTaagerProducts: fetchTaagerProducts,
    fetchTaagerProductDetail: fetchTaagerProductDetail,
    normalizeTaagerProduct: normalizeTaagerProduct,
    filterByCountry: filterByCountry,
    matchesCountry: matchesCountry,
    filterProductsByCountry: filterProductsByCountry,
    getCountrySlug: getCountrySlug,
    mergeTaagerIntoStore: mergeTaagerIntoStore,
    annotateCartItemWithSource: annotateCartItemWithSource,
    getOrderPayloadExtra: getOrderPayloadExtra,
    hydrateSelectedCountryFromOrder: hydrateSelectedCountryFromOrder,
    clearCache: clearCache,
    getCachedProducts: getCachedProducts,
    getApiKey: getApiKey,
    getEdgeFunctionUrl: getEdgeFunctionUrl,
    getTaagerConfig: getTaagerConfig,
    loadCredentialsFromSupabase: loadCredentialsFromSupabase,
    log: log,
  };
})();

