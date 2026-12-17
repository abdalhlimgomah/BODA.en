/**
 * PDP.Data — the single data contract for the rebuilt Product
 * Detail Page. Every component reads from the "view model" built
 * here instead of touching the raw product record, so components
 * stay decoupled from storage/schema details.
 *
 * Nothing here fabricates business data: optional fields (variants,
 * seller stats, installment provider, banner) are only surfaced when
 * present on the product record (or derivable from price/stock,
 * which are legitimate computed values, not invented content).
 */
(function (global) {
  "use strict";

  var U = null; // resolved lazily so load order in the HTML stays flexible

  function utils() { return U || (U = global.PDP.Utils); }

  function parseRaw(raw) {
    if (!raw) return null;
    if (typeof raw === "object") return raw;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  // ---------------------------------------------------------------
  // Raw product resolution (id/session/local/remote) — behavior kept
  // compatible with the previous implementation so existing links
  // ("product.html?id=...", sessionStorage "selectedProduct") work.
  // ---------------------------------------------------------------

  function readStoredProduct(id) {
    try {
      var raw = sessionStorage.getItem("selectedProduct");
      if (!raw) return null;
      var parsed;
      try { parsed = JSON.parse(decodeURIComponent(raw)); }
      catch (e) { parsed = JSON.parse(raw); }
      if (!parsed) return null;
      if (id && String(parsed.id) !== String(id)) return null;
      return parsed;
    } catch (e) { return null; }
  }

  function persistProduct(product) {
    if (!product) return;
    try { sessionStorage.setItem("selectedProduct", encodeURIComponent(JSON.stringify(product))); }
    catch (e) { /* storage may be unavailable (private mode, etc.) */ }
  }

  async function loadRemoteProduct(id) {
    if (!id) return null;
    var requestedMarket = utils().getRequestedMarket ? utils().getRequestedMarket() : "";
    if (String(id).indexOf("taager_") === 0) {
      var local = global.BudaStore && global.BudaStore.getProductById ? global.BudaStore.getProductById(id) : null;
      if (local) {
        if (utils().productMatchesMarket && !utils().productMatchesMarket(local, requestedMarket)) {
          return null;
        }
        return local;
      }
      try {
        var base = global.TAAGER_EDGE_FUNCTION_URL || "";
        if (base) {
          var res = await fetch(base + "?action=get-product&id=" + encodeURIComponent(id));
          if (res.ok) {
            var data = await res.json();
            if (data && data.id) {
              if (global.addProductToStore) global.addProductToStore(data);
              if (utils().productMatchesMarket && !utils().productMatchesMarket(data, requestedMarket)) {
                return null;
              }
              return data;
            }
          }
        }
      } catch (e) { console.warn("[PDP] taager get-product failed", e); }
      return null;
    }
    var record = null;
    try {
      var client = global.supabaseClient;
      if (client && typeof client.from === "function") {
        var idStr = String(id);
        var numericId = /^\d+$/.test(idStr) ? Number(idStr) : null;
        // products.id is a UUID column and the table has no product_id column:
        // PostgREST answers 400 for every non-UUID value (and for product_id
        // at all), so only query products when the id really is a UUID.
        var isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr);
        // The old fallback ran these one after another, adding ~1s to every
        // product page. They are independent reads, so run them together and
        // stop at the first successful hit in the original priority order.
        var lookups = [];
        if (isUuid) {
          lookups.push(client.from("products").select("*").eq("id", idStr).limit(1));
        }
        lookups.push(client.from("taager_products").select("*").eq("id", idStr).limit(1));
        if (numericId !== null) {
          lookups.push(client.from("taager_products").select("*").eq("taager_product_id", idStr).limit(1));
        }
        var responses = await Promise.all(lookups.map(function (query) {
          return Promise.resolve(query).catch(function () { return { error: null, data: [] }; });
        }));
        for (var ri = 0; ri < responses.length; ri += 1) {
          var response = responses[ri];
          if (!response || response.error || !Array.isArray(response.data) || !response.data.length) continue;
          record = response.data[0];
          break;
        }
        // Only touch the cached catalogue when no targeted lookup found a row.
        // A raw select("*").limit(2000) fallback used to re-download the table
        // on every miss even though this cached pool already covers it.
        if (!record && typeof client.fetchAllProducts === "function") {
          var pool = (await client.fetchAllProducts()) || [];
          record = pool.find(function (p) { return String(p.id || p.product_id) === String(id); }) || null;
        }
      }
    } catch (e) { console.warn("[PDP] supabase lookup failed", e); }
    if (!record) return null;
    // Market gate: reject only when the product's own market metadata excludes ours.
    if (utils().productMatchesMarket && !utils().productMatchesMarket(record, requestedMarket)) {
      return null;
    }
    if (global.addProductToStore) global.addProductToStore(record);
    var normId = record.id || record.product_id;
    var norm = normId && global.BudaStore && global.BudaStore.getProductById ? global.BudaStore.getProductById(normId) : null;
    if (norm && utils().productMatchesMarket && !utils().productMatchesMarket(norm, requestedMarket)) {
      return null;
    }
    return norm ? Object.assign({}, record, norm) : record;
  }

  /**
   * A stored copy is "complete" enough to paint the page without any
   * network wait: name, a positive price, and at least one real image
   * field. Checks RAW fields only — getProductImages() always returns
   * the fallback placeholder, so its length is meaningless here.
   */
  function looksComplete(product) {
    if (!product || !product.name) return false;
    var price = Number(
      product.price || product.currentPrice || product.finalPrice ||
      product.price_after_discount || product.discountPrice
    ) || 0;
    if (!(price > 0)) return false;
    if (Array.isArray(product.images) && product.images.length) return true;
    return Boolean(product.image || product.image1 || product.image_url || product.img);
  }

  /** Refreshes the store cache for a painted product without blocking UI. */
  function refreshProductInBackground(id) {
    loadRemoteProduct(id)["catch"](function () { /* store keeps the painted copy */ });
  }

  async function resolveProduct() {
    var id = utils().getQueryParam("id");
    var requestedMarket = utils().getRequestedMarket ? utils().getRequestedMarket() : "";
    var product = null;
    if (id && global.BudaStore && global.BudaStore.getProductById) product = global.BudaStore.getProductById(id) || null;
    // Check market for cached product
    if (product && utils().productMatchesMarket && !utils().productMatchesMarket(product, requestedMarket)) {
      product = null;
    }
    var stored = readStoredProduct(id);
    if (stored) {
      if (utils().productMatchesMarket && !utils().productMatchesMarket(stored, requestedMarket)) {
        product = null;
      } else {
        product = product ? Object.assign({}, product, stored) : stored;
      }
    }
    if (id && String(id).indexOf("taager_") === 0) {
      if (product && looksComplete(product)) {
        // Stale-while-revalidate: paint instantly from the copy the visitor
        // just clicked in the listing; refresh the store cache in background.
        refreshProductInBackground(id);
      } else {
        var remote = await loadRemoteProduct(id);
        if (remote) product = remote;
      }
    } else if (id) {
      var imageCount = product ? utils().getProductImages(product).length : 0;
      var isJumiaProduct = String(id).indexOf("jumia_") === 0 || Boolean(product && String(product.source || "").toLowerCase() === "jumia");
      if (!product || !looksComplete(product) || imageCount <= 1 || isJumiaProduct) {
        // Jumia rows always re-read the authoritative row so raw_data (seller,
        // delivery, rating breakdown, related products) is available before paint.
        var remote2 = await loadRemoteProduct(id);
        if (remote2) product = product ? Object.assign({}, product, remote2) : remote2;
      } else {
        refreshProductInBackground(id);
      }
    }
    if (!product && !id && global.BudaStore && global.BudaStore.getAllProducts) {
      var all = Object.values(global.BudaStore.getAllProducts() || {});
      product = all[0] || null;
    }
    if (product && utils().productMatchesMarket && !utils().productMatchesMarket(product, requestedMarket)) {
      product = null;
    }
    if (product && global.BudaStore && global.BudaStore.normalizeProductRecord) {
      try { var n = global.BudaStore.normalizeProductRecord(product); } catch (e) { var n = null; }
      if (n) {
        if (!(utils().productMatchesMarket && !utils().productMatchesMarket(n, requestedMarket))) {
          product = Object.assign({}, product, n);
        } else {
          product = null;
        }
      }
    }
    // Final market gate
    if (product && utils().productMatchesMarket && !utils().productMatchesMarket(product, requestedMarket)) {
      product = null;
    }
    if (product) persistProduct(product);
    return product;
  }

  async function fetchRatings(id) {
    var empty = { comments: [], ratingsRows: [], average: 0, total: 0 };
    if (!id || !global.supabaseClient || typeof global.supabaseClient.from !== "function") return empty;
    try {
      var result = await global.supabaseClient.from("ratings").select("*").eq("item_id", String(id)).order("created_at", { ascending: false });
      if (result.error) return empty;
      var list = Array.isArray(result.data) ? result.data : [];

      function parseComment(raw) {
        var value = String(raw || "").trim();
        if (value.indexOf("__buda_title__:") === 0) {
          var payload = value.slice("__buda_title__:".length);
          var lines = payload.split(/\r?\n/g);
          return { title: String(lines.shift() || "").trim(), body: lines.join("\n").trim() };
        }
        return { title: "", body: value };
      }

      var comments = list
        .map(function (r) {
          var parsed = parseComment(r && r.comment);
          var imagesRaw = r && r.images;
          var images = [];
          if (Array.isArray(imagesRaw)) {
            images = imagesRaw.filter(function (u) { return typeof u === "string" && u.indexOf("http") === 0; });
          } else if (typeof imagesRaw === "string") {
            try { images = JSON.parse(imagesRaw).filter(function (u) { return typeof u === "string" && u.indexOf("http") === 0; }); }
            catch (e) { /* not parseable */ }
          }
          return {
            id: String((r && r.id) || ""),
            name: (r && (r.reviewer_name || r.name || r.user_name)) || "عميل",
            rating: Number(r && r.rating) || 0,
            text: parsed.title ? parsed.title + " - " + parsed.body : parsed.body,
            photo: (r && (r.photo_url || r.image_url)) || "",
            images: images,
            createdAt: (r && r.created_at) || new Date().toISOString(),
          };
        })
        .filter(function (c) { return c.id && c.rating > 0; });
      var values = list.map(function (r) { return Number(r.rating) || 0; }).filter(function (v) { return v > 0; });
      var average = values.length ? Number((values.reduce(function (s, v) { return s + v; }, 0) / values.length).toFixed(1)) : 0;
      return { comments: comments, ratingsRows: list, average: average, total: values.length };
    } catch (e) { return empty; }
  }

  async function getAllProducts() {
    var local = global.BudaStore ? Object.values(global.BudaStore.getAllProducts() || {}) : [];
    var hasTaager = global.TaagerIntegration && global.TaagerIntegration.fetchTaagerProducts;
    var hasSupabase = global.supabaseClient && global.supabaseClient.fetchAllProducts;
    if (!hasTaager && !hasSupabase) return local;
    try {
      var country = global.TaagerIntegration && global.TaagerIntegration.getSelectedCountry ? global.TaagerIntegration.getSelectedCountry() : null;
      var countryCode = country ? country.code : null;
      var remote = [];
      if (hasSupabase) remote = (await global.supabaseClient.fetchAllProducts()) || [];
      if (hasTaager) {
        var tp = await global.TaagerIntegration.fetchTaagerProducts(countryCode);
        global.TaagerIntegration.mergeTaagerIntoStore(tp);
        remote = remote.concat(tp);
      }
      var map = new Map();
      local.concat(remote).forEach(function (p) { if (p && p.id != null) map.set(String(p.id), p); });
      return Array.from(map.values());
    } catch (e) { return local; }
  }

  // ---------------------------------------------------------------
  // View-model builders (pure functions over a raw product record)
  // ---------------------------------------------------------------

  /** True when the stored price is already the FINAL selling price (Vendoor/Taager rows hold the
   *  seller's price — applying the tier markup on top would double-inflate it). */
  function isFinalPriceProduct(product) {
    if (!product) return false;
    var src = String(product.source || "").toLowerCase();
    var pid = String(product.id || product.product_id || "");
    return (
      src === "vendor" ||
      src === "taager" ||
      src === "jumia" ||
      pid.indexOf("vendor_") === 0 ||
      pid.indexOf("taager_") === 0 ||
      pid.indexOf("jumia_") === 0
    );
  }

  function buildPrice(product) {
    var u = utils();
    var current = 0, original = 0;
    var finalPrice = isFinalPriceProduct(product);
    if (global.BudaStore && global.BudaStore.resolveProductPrice) {
      var r = global.BudaStore.resolveProductPrice(product);
      current = r.currentPrice > 0 ? r.currentPrice : 0;
      if (!finalPrice && global.PricingEngine && global.PricingEngine.tiersLoaded) {
        current = global.PricingEngine.calculate(current);
      }
      original = r.originalPrice > current ? r.originalPrice : current;
    } else {
      current = Number(product && product.price) || 0;
      original = current;
    }
    var hasDiscount = original > current;
    var discountPercent = hasDiscount ? Math.round(((original - current) / original) * 100) : 0;
    return {
      current: current,
      original: original,
      hasDiscount: hasDiscount,
      discountPercent: discountPercent,
      savings: hasDiscount ? original - current : 0,
      currentText: u.money(current),
      originalText: u.money(original),
    };
  }

  function buildRating(product) {
    if (global.BudaStore && global.BudaStore.resolveProductRating) {
      var r = global.BudaStore.resolveProductRating(product);
      return { average: r.rating > 0 ? r.rating : 0, count: r.reviewCount || 0 };
    }
    return { average: Number(product && product.rating) || 0, count: Number(product && product.reviewCount) || 0 };
  }

  function buildStock(product) {
    var qty = Math.max(0, Math.round(Number(product && (product.stock || product.quantity)) || 0));
    // Vendoor/Taager rows store `stock` = minimum variant stock, which reads as a fake
    // "1 left" scare while there may be plenty in hand. Use the real total for the
    // product-level badge; the per-size number is surfaced when a size is selected.
    var pidSrc = String(product && product.source || "").toLowerCase();
    var pid = String(product && (product.id || product.product_id) || "");
    var isFinal = pidSrc === "vendor" || pidSrc === "taager" || pidSrc === "jumia" || pid.indexOf("vendor_") === 0 || pid.indexOf("taager_") === 0 || pid.indexOf("jumia_") === 0;
    if (isFinal && Array.isArray(product.sizes) && product.sizes.length) {
      var total = 0;
      for (var vi = 0; vi < product.sizes.length; vi++) {
        total += Math.max(0, Number(product.sizes[vi] && product.sizes[vi].stock) || 0);
      }
      if (total > 0) qty = total;
    }
    // Also check if sizes array (from buildSizes) has any available stock
    // This handles cases where raw product.sizes doesn't have stock but processed sizes do
    if (qty === 0 && Array.isArray(product.sizes) && product.sizes.length) {
      var hasAvailableSize = false;
      for (var vi = 0; vi < product.sizes.length; vi++) {
        var s = product.sizes[vi];
        var sStock = Math.max(0, Number(s && (s.stock || s.quantity)) || 0);
        var sAvailable = s.is_available !== false && sStock > 0;
        if (sAvailable) { hasAvailableSize = true; break; }
      }
      if (!hasAvailableSize) qty = 0;
    }
    var declaredStatus = String((product && (product.stockStatus || product.stock_status)) || "").toLowerCase();
    var status = "in_stock";
    if (declaredStatus === "out_of_stock" || qty === 0) status = "out_of_stock";
    else if (qty > 0 && qty <= 10) status = "low_stock";
    return { quantity: qty, status: status };
  }

  function buildBadges(product) {
    return {
      express: Boolean(product && (product.express || product.noon_express || product.isExpress)),
      freeShipping: Boolean(product && (product.free_shipping || product.freeShipping)),
      bestSeller: Boolean(product && (product.bestseller || product.bestSeller || product.best_seller)),
    };
  }

  /** Next order cut-off (22:00 local) used for the delivery countdown + ETA date. */
  function nextCutoff() {
    var now = new Date();
    var cutoff = new Date(now);
    cutoff.setHours(22, 0, 0, 0);
    if (now.getTime() >= cutoff.getTime()) cutoff.setDate(cutoff.getDate() + 1);
    return cutoff;
  }

  function formatArabicDate(date) {
    try { return date.toLocaleDateString("ar-EG", { day: "numeric", month: "long" }); }
    catch (e) { return date.toDateString(); }
  }

  function buildDelivery(product, badges) {
    var jd = buildJumiaDetails(product);
    if (jd) {
      var jdDelivery = jd.delivery || {};
      var jdFee = Number(jdDelivery.shipping_fee) || 0;
      var jdFreeOver = Number(jdDelivery.free_over) || 0;
      return {
        express: false,
        etaDate: jdDelivery.eta_text || "حسب جوميا",
        etaEndDate: "",
        cutoffTs: 0,
        feeText: jdFee > 0 ? utils().money(jdFee) : (jdDelivery.free_shipping_text ? "مجاني" : "تُحسب على جوميا"),
        isJumia: true,
        etaText: jdDelivery.eta_text || "",
        freeShippingText: jdDelivery.free_shipping_text || "",
        freeOver: jdFreeOver,
        lines: Array.isArray(jdDelivery.lines) ? jdDelivery.lines.slice() : [],
      };
    }
    var cutoff = nextCutoff();
    var shippingDays = badges.express ? 1 : 3;
    var etaStart = new Date(cutoff);
    etaStart.setDate(etaStart.getDate() + shippingDays);
    var etaEnd = new Date(etaStart);
    etaEnd.setDate(etaEnd.getDate() + 3);
    var fee = Number(product && (product.shipping_fee || product.shippingFee));
    return {
      express: badges.express,
      etaDate: formatArabicDate(etaStart),
      etaEndDate: formatArabicDate(etaEnd),
      cutoffTs: cutoff.getTime(),
      feeText: fee > 0 ? utils().money(fee) : (badges.freeShipping ? "مجاني" : "يُحسب عند الدفع"),
    };
  }

  function buildInstallment(product, price) {
    if (isFinalPriceProduct(product) && String(product && product.source || "").toLowerCase() === "jumia") return null;
    if (price.current < 20) return null; // not meaningful below a small floor
    var months = utils().clampInt(product && product.installment_months, 3, 24) || 3;
    var provider = String((product && product.installment_provider) || "ValU");
    var perMonth = price.current / months;
    return {
      provider: provider,
      months: months,
      perMonthText: utils().money(perMonth),
      providers: ["ValU", "Premium", "Visa", "Mastercard"],
    };
  }

  /** Reads structured variant groups if present; never invents data. */
  function buildVariants(product) {
    var u = utils();
    var groups = [];

    function pushGroup(key, label, raw, type) {
      if (!Array.isArray(raw) || raw.length < 2) return;
      var options = raw.map(function (opt, i) {
        if (typeof opt === "string") return { label: opt, value: opt, image: "", available: true };
        return {
          label: opt.name || opt.label || opt.value || String(opt),
          value: opt.value || opt.name || opt.label || String(i),
          image: opt.image || opt.img || "",
          available: opt.available !== false && opt.inStock !== false,
        };
      });
      groups.push({ key: key, label: label, type: type, options: options });
    }

    pushGroup("color", "اللون", product && (product.colors || product.color_options), "color");
    if (!product || !Array.isArray(product.sizes) || !product.sizes.length) {
      pushGroup("size", "المقاس", product && (product.sizes || product.size_options), "size");
    }
    pushGroup("capacity", "السعة", product && (product.capacities || product.capacity_options), "text");
    pushGroup("edition", "النسخة", product && (product.editions || product.edition_options), "text");

    // A color whose colors×sizes matrix holds zero stock for EVERY size is
    // itself out of stock — strike it and block selection (never bottom-up).
    if (product && Array.isArray(product.colors) && product.colors.length) {
      var colorGroupLbl = null;
      for (var _gi = 0; _gi < groups.length; _gi++) {
        if (groups[_gi].type === "color") { colorGroupLbl = groups[_gi]; break; }
      }
      if (colorGroupLbl) {
        var cm = buildColorsMatrix(product);
        colorGroupLbl.options.forEach(function (opt) {
          for (var _ci = 0; _ci < cm.length; _ci++) {
            if (String(cm[_ci].name).toLowerCase() === String(opt.label).toLowerCase()) {
              var hasAny = 0;
              for (var _sj = 0; _sj < (cm[_ci].sizes || []).length; _sj++) {
                if ((Number(cm[_ci].sizes[_sj].stock) || 0) > 0) { hasAny = 1; break; }
              }
              opt.available = hasAny === 1;
              break;
            }
          }
        });
      }
    }

    if (!groups.length) {
      var generic = (product && (product.variants || product.options || product.variant_options)) || [];
      pushGroup("variant", (product && product.variant_label) || "اختر النوع", generic, "text");
    }

    // === TAAGER MULTI-VARIANT ===
    var taagerRaw = parseRaw(product && product.raw_data);
    if (product && product.source === "taager" && taagerRaw && taagerRaw.productId) {
      var store = global.BudaStore;
      var pool = store && typeof store.getAllProducts === "function" ? Object.values(store.getAllProducts() || {}) : [];
      var prodName = (product.name || "").trim().toLowerCase();
      var siblings = pool.filter(function (p) {
        if (!p || p.id === product.id || p.source !== "taager") return false;
        var pr = parseRaw(p.raw_data);
        if (pr && pr.productId === taagerRaw.productId) return true;
        if (!pr && p.name && prodName.length > 3 && String(p.name).trim().toLowerCase() === prodName) return true;
        return false;
      });
      if (siblings.length) {
        var currentAttr = taagerRaw.attributes && taagerRaw.attributes[0];
        var attrName = (currentAttr && currentAttr.name) || "Size";
        var attrLabel = attrName === "Size" || attrName === "size" ? "المقاس" : attrName;
        var allVariants = [product].concat(siblings);
        var seen = {};
        var taagerOptions = allVariants.map(function (v) {
          var vr = parseRaw(v.raw_data);
          var a = vr && vr.attributes && vr.attributes[0];
          var label = (a && a.value) || "";
          var vid = v.taager_product_id || (v.id && v.id.indexOf("taager_") === 0 ? v.id.slice(7) : v.id);
          return { label: label, value: "taager_" + vid, image: "", available: true };
        }).filter(function (o) {
          var dup = seen[o.label];
          seen[o.label] = true;
          return !dup;
        });
        if (taagerOptions.length >= 2) {
          var existing = groups.some(function (g) { return g.label === attrLabel || g.key === "size" || g.key === "color"; });
          if (!existing) {
            groups.push({ key: "taager_variant", label: attrLabel, type: "text", options: taagerOptions, _taagerMulti: true });
          }
        }
      } else {
        product._needsTaagerVariants = true;
      }
    }

    return groups;
  }

  function buildHighlights(product) {
    var keys = ["highlights", "features", "key_features", "keyFeatures"];
    var items = [];

    // Try raw_data first
    var raw = product && product.raw_data;
    if (raw) {
      var obj = (typeof raw === "string") ? null : raw;
      if (!obj) { try { obj = JSON.parse(raw); } catch (e) {} }
      if (obj) {
        for (var ri = 0; ri < keys.length; ri++) {
          var v = obj[keys[ri]];
          if (!v) continue;
          if (Array.isArray(v)) { items = v.filter(Boolean).map(String); break; }
          if (typeof v === "object") { items = Object.values(v).filter(Boolean).map(String); break; }
          if (typeof v === "string") {
            items = v.split("\n").filter(Boolean).map(function (s) { return s.replace(/^[-•*]\s*/, "").trim(); }).filter(Boolean);
            if (items.length >= 2) break;
            items = v.split(/[،,]/).filter(Boolean).map(function (s) { return s.trim(); }).filter(Boolean);
            if (items.length >= 2) break;
          }
        }
        if (items.length) return items.slice(0, 8);
      }
    }

    // Then check product top-level
    for (var i = 0; i < keys.length; i++) {
      var v = product && product[keys[i]];
      if (!v) continue;
      if (Array.isArray(v)) { items = v.filter(Boolean).map(String); break; }
      if (typeof v === "object") { items = Object.values(v).filter(Boolean).map(String); break; }
      if (typeof v === "string") {
        items = v.split("\n").filter(Boolean).map(function (s) { return s.replace(/^[-•*]\s*/, "").trim(); }).filter(Boolean);
        if (items.length >= 2) break;
        items = v.split(/[،,]/).filter(Boolean).map(function (s) { return s.trim(); }).filter(Boolean);
        if (items.length >= 2) break;
      }
    }
    return items.slice(0, 8);
  }

  function extractSpecsFromRawData(raw) {
    if (!raw) return null;
    var obj = (typeof raw === "string") ? null : raw;
    if (!obj && typeof raw === "string") { try { obj = JSON.parse(raw); } catch (e) {} }
    if (!obj) return null;
    var specKeys = ["specifications", "specs", "attributes", "attribute_list", "product_specs"];
    for (var ki = 0; ki < specKeys.length; ki++) {
      var val = obj[specKeys[ki]];
      if (!val) continue;
      if (Array.isArray(val) && val.length) {
        var out = [];
        val.forEach(function (item) {
          if (typeof item === "string") out.push({ label: item, value: "" });
          else if (item && typeof item === "object") {
            var label = item.label || item.name || item.key || item.title || "";
            var value = item.value || item.val || item.description || "";
            if (label && String(label).trim()) out.push({ label: String(label).trim(), value: String(value).trim() });
          }
        });
        if (out.length) return out;
      }
      if (typeof val === "object") {
        var out = [];
        Object.keys(val).forEach(function (key) {
          var v = val[key];
          if (v && String(v).trim()) out.push({ label: key, value: String(v).trim() });
        });
        if (out.length) return out;
      }
    }
    return null;
  }

  function buildSpecs(product) {
    if (!product) return [];
    var rows = [];

    // 1) Check raw_data first (full Taager API response stored in DB)
    var fromRaw = extractSpecsFromRawData(product.raw_data);
    if (fromRaw) return fromRaw;

    // 2) Check for structured specs/specifications/attributes arrays on product
    var specKeys = ["specifications", "specs", "attributes", "attribute_list", "product_specs"];
    for (var si = 0; si < specKeys.length; si++) {
      var raw = product[specKeys[si]];
      if (!raw) continue;
      if (Array.isArray(raw)) {
        var parsed = [];
        raw.forEach(function (item) {
          if (typeof item === "string") parsed.push({ label: item, value: "" });
          else if (item && typeof item === "object") {
            var label = item.label || item.name || item.key || item.title || "";
            var value = item.value || item.val || item.description || "";
            if (label && String(label).trim()) parsed.push({ label: String(label).trim(), value: String(value).trim() });
          }
        });
        if (parsed.length) { rows = parsed; break; }
      }
      if (typeof raw === "object") {
        var parsed = [];
        Object.keys(raw).forEach(function (key) {
          var val = raw[key];
          if (val && String(val).trim()) parsed.push({ label: key, value: String(val).trim() });
        });
        if (parsed.length) { rows = parsed; break; }
      }
    }
    if (rows.length) return rows;

    // 3) Fallback: individual known fields
    var fields = [
      { k: "sku", l: "رمز المنتج" }, { k: "model", l: "الموديل" },
      { k: "brand", l: "العلامة التجارية" }, { k: "brand_name", l: "العلامة التجارية" },
      { k: "category", l: "الفئة" },
      { k: "color", l: "اللون" }, { k: "material", l: "الخامة" },
      { k: "weight", l: "الوزن" }, { k: "dimensions", l: "الأبعاد" },
      { k: "country_of_origin", l: "بلد المنشأ" }, { k: "warranty", l: "الضمان" },
      { k: "size", l: "المقاس" }, { k: "style", l: "النمط" },
      { k: "gender", l: "الجنس" }, { k: "type", l: "النوع" },
    ];
    fields.forEach(function (f) {
      var v = product[f.k];
      if (v && String(v).trim()) rows.push({ label: f.l, value: String(v).trim() });
    });
    var qd = product && product.quick_details;
    if (qd && String(qd).trim()) rows.push({ label: "تفاصيل سريعة", value: String(qd).trim() });
    var generic = { product: true, products: true, category: true, general: true, عام: true, منتج: true };
    return rows.filter(function (r) {
      if (r.label === "الفئة" && generic[String(r.value).toLowerCase().trim()]) return false;
      return true;
    });
  }

  var GENERIC_SELLER_NAMES = {
    "تاجر": true, "seller": true, "vendor": true, "البائع": true,
    "متجر": true, "المتجر": true, "store": true, "shop": true,
  };

  function isGenericSeller(name) {
    if (!name) return true;
    var lower = String(name).trim().toLowerCase();
    if (GENERIC_SELLER_NAMES[lower]) return true;
    if (lower.length < 3) return true;
    return false;
  }

  function buildSeller(product) {
    var sellerField = product && (product.j_seller_name || product.seller || product.vendor);
    var jumiaSellerRating = Number(product && product.j_seller_rating) || 0;
    var jumiaFollowers = Number(product && product.j_seller_followers) || 0;
    var hasSellerStats = product && (
      Number(product.seller_rating) > 0 ||
      Number(product.seller_satisfaction) > 0 ||
      Number(product.seller_orders || product.sales_count || product.sold) > 0 ||
      jumiaSellerRating > 0 ||
      jumiaFollowers > 0
    );

    // Use real data only if there are actual stats OR a specific non-generic name
    if (hasSellerStats || (sellerField && !isGenericSeller(sellerField))) {
      var name = sellerField || (product && (product.vendor || product.brand)) || "المتجر";
      return {
        name: String(name),
        yearsWithBuda: 0,
        rating: Number(product && product.seller_rating) || 0,
        positivePercent: Number(product && product.seller_satisfaction) || jumiaSellerRating,
        salesCount: Number(product && (product.seller_orders || product.sales_count || product.sold)) || 0,
        followers: jumiaFollowers,
        shippingSpeedText: (product && product.seller_shipping_speed) || (product && (product.express || product.noon_express) ? "شحن سريع" : "") || (jumiaSellerRating > 0 ? "ممتاز جداا" : ""),
        isOfficial: Boolean(product && (product.seller_official || product.is_official_store)),
      };
    }

    // Ultimate fallback (no generator, no extras)
    return {
      name: "المتجر",
      yearsWithBuda: 0,
      rating: 0,
      positivePercent: 0,
      salesCount: 0,
      shippingSpeedText: "",
      isOfficial: false,
    };
  }

  /**
   * Async seller resolution — checks pool, assigns profile, returns seller object.
   * `presolved`: optional promise started earlier in parallel (index.js) when the
   * generator path was already known to be needed; awaited before a redundant call.
   */
  async function resolveSeller(product, presolved) {
    if (!product || !product.id) return buildSeller(product);
    var sellerField = product.seller || product.vendor;
    var hasSellerStats = (
      Number(product.seller_rating) > 0 ||
      Number(product.seller_satisfaction) > 0 ||
      Number(product.seller_orders || product.sales_count || product.sold) > 0
    );
    if (hasSellerStats || (sellerField && !isGenericSeller(sellerField))) return buildSeller(product);
    var gen = global.PDP && global.PDP.SellerGenerator;
    if (gen && gen.resolve) {
      if (presolved && typeof presolved.then === "function") {
        var pre = await presolved;
        if (pre) return pre;
      }
      return await gen.resolve(product.id);
    }
    return buildSeller(product);
  }

  function buildDescription(product) {
    var content = (product && product.content_ideas) || "";
    var desc = (product && product.description) || "";
    var full = content ? content + (desc ? "\n\n" + desc : "") : desc;
    return { full: full || "", hasContent: Boolean(full && full.trim()) };
  }

  function buildOffers(product) {
    var coupons = utils().splitField(product && (product.coupons || product.coupon_codes)).map(function (c) {
      return { code: c, label: "استخدم الكود للحصول على خصم إضافي" };
    });
    var bankOffers = utils().splitField(product && (product.bank_offers)).map(function (b) { return { label: b }; });
    return { coupons: coupons, bankOffers: bankOffers, hasAny: Boolean(coupons.length || bankOffers.length) };
  }

  function buildBanner(product) {
    var img = product && (product.related_banner || product.promo_banner);
    if (!img) return null;
    return { image: utils().safeImage(img), link: (product && product.promo_banner_link) || "#" };
  }

  /** Builds a fallback view-model when no product data is available (empty database, no ID, etc.). */
  function buildFallbackViewModel() {
    var u = utils();
    var fb = u.fallbackImage();
    var eta = new Date(Date.now() + 3 * 86400000);
    var etaEnd = new Date(eta);
    etaEnd.setDate(etaEnd.getDate() + 3);
    var etaStr, etaEndStr;
      try {
        etaStr = formatArabicDate(eta);
        etaEndStr = formatArabicDate(etaEnd);
      } catch (e) { etaStr = eta.toDateString(); etaEndStr = etaEnd.toDateString(); }
    return {
      id: "demo",
      raw: null,
      name: "منتج تجريبي",
      brand: "المتجر",
      category: "",
      images: [fb, fb],
      videos: [],
      price: { current: 199.99, original: 299.99, hasDiscount: true, discountPercent: 33, savings: 100, currentText: u.money(199.99), originalText: u.money(299.99) },
      rating: { average: 4.2, count: 15 },
      stock: { quantity: 10, status: "in_stock" },
      badges: { express: true, freeShipping: true, bestSeller: true },
      delivery: { express: true, etaDate: etaStr, etaEndDate: etaEndStr, cutoffTs: Date.now() + 3600000, feeText: "مجاني" },
      installment: { provider: "ValU", months: 6, perMonthText: u.money(33.33), providers: ["ValU", "Premium", "Visa", "Mastercard"] },
      offers: { coupons: [], bankOffers: [], hasAny: false },
      variants: [],
      sizes: [],
      seller: { name: "المتجر الرسمي", yearsWithBuda: 5, rating: 4.5, positivePercent: 96, salesCount: 1200, shippingSpeedText: "شحن سريع", isOfficial: true },
      highlights: ["جودة عالية", "ضمان لمدة عام", "الشحن مجاني", "منتج أصلي 100%"],
      specs: [{ label: "الموديل", value: "2024" }, { label: "الضمان", value: "سنة" }, { label: "بلد المنشأ", value: "مصر" }],
      description: { full: "هذا منتج تجريبي يتم عرضه لاختبار واجهة المستخدم.", hasContent: true },
      soldCount: 350,
      banner: null,
      reviews: { average: 4.2, count: 15, comments: [], ratingsRows: [] },
    };
  }

  /** Builds size options from product.sizes array or Taager raw_data.attributes. */
  function buildSizes(product) {
    var raw = product && product.sizes;
    if (!Array.isArray(raw) || !raw.length) {
      var taagerRaw = parseRaw(product && product.raw_data);
      if (taagerRaw && product.source === "taager" && taagerRaw.productId) {
        var store = global.BudaStore;
        var pool = store && typeof store.getAllProducts === "function" ? Object.values(store.getAllProducts() || {}) : [];
        var siblings = [product];
        var productName = (product.name || "").trim().toLowerCase();
        pool.forEach(function (p) {
          if (p && p.id !== product.id && p.source === "taager") {
            var pr = parseRaw(p.raw_data);
            if (pr && pr.productId === taagerRaw.productId) { siblings.push(p); }
            else if (!pr && p.name && productName && productName.length > 3 && String(p.name).trim().toLowerCase() === productName) { siblings.push(p); }
          }
        });
        var seen = {}, taagerSizes = [];
        siblings.forEach(function (sib) {
          var sr = parseRaw(sib.raw_data);
          var attrs = sr && sr.attributes;
          if (!Array.isArray(attrs)) return;
          for (var ai = 0; ai < attrs.length; ai++) {
            var a = attrs[ai];
            var aName = String(a && (a.name || a.attr || a.key || "")).toLowerCase();
            if (aName === "size" || aName === "المقاس" || aName === "sizes" || aName === "مقاس") {
              if (a.value && !seen[a.value]) {
                seen[a.value] = true;
                taagerSizes.push({ name: a.value, stock: 999, is_available: true, _siblingId: sib.id });
              }
            }
          }
        });
        if (taagerSizes.length > 1) { raw = taagerSizes; product._taagerMultiSizes = true; }
        else { product._needsTaagerSizes = true; }
      }
      if ((!Array.isArray(raw) || !raw.length) && taagerRaw && Array.isArray(taagerRaw.attributes)) {
        for (var bi = 0; bi < taagerRaw.attributes.length; bi++) {
          var b = taagerRaw.attributes[bi];
          var bName = String(b && (b.name || b.attr || b.key || "")).toLowerCase();
          if (bName === "size" || bName === "المقاس" || bName === "sizes" || bName === "مقاس") {
            if (b.value) { raw = [{ name: b.value, stock: 999, is_available: true }]; }
            break;
          }
        }
      }
      if (!Array.isArray(raw) || !raw.length) return [];
    }
    return raw.map(function (s) {
      if (typeof s === "string") return { name: s, stock: 999, is_available: true };
      return {
        name: s.name || s.size || s.label || String(s),
        stock: Math.max(0, Number(s.stock) || 0),
        is_available: s.is_available !== false && s.stock !== 0,
        price: (typeof s.price === "number" && s.price > 0) ? s.price : (typeof s.price === "string" && Number(s.price) > 0 ? Number(s.price) : undefined),
      };
    }).filter(function (s) { return s.name; });
  }

  /** Builds a per-color → per-size stock matrix from the stored `colors` column. */
  function buildColorsMatrix(product) {
    var cols = product && Array.isArray(product.colors) ? product.colors : [];
    return cols.map(function (c) {
      return {
        name: String((c && (c.name || c.label || c.value)) || "").trim(),
        sizes: (Array.isArray(c && c.sizes) ? c.sizes : [])
          .map(function (x) {
            return { size: String((x && (x.size || x.name)) || "").trim(), stock: Math.max(0, Number(x && x.stock) || 0) };
          })
          .filter(function (x) { return x.size; }),
      };
    }).filter(function (c) { return c.name; });
  }

  // ---------------------------------------------------------------
  // Jumia-sourced details (raw_data.jumia + optional j_* columns)
  // ---------------------------------------------------------------

  function asObject(value) {
    if (!value) return null;
    if (typeof value === "object") return value;
    try { var parsed = JSON.parse(value); return parsed && typeof parsed === "object" ? parsed : null; }
    catch (e) { return null; }
  }

  function asArray(value) {
    if (Array.isArray(value)) return value;
    if (!value) return [];
    if (typeof value === "string") {
      var parsed = asObject(value);
      if (Array.isArray(parsed)) return parsed;
      return value.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
    }
    return [];
  }

  function firstValue() {
    for (var i = 0; i < arguments.length; i++) {
      var value = arguments[i];
      if (value !== undefined && value !== null && value !== "") return value;
    }
    return "";
  }

  function buildJumiaDetails(product) {
    if (!product) return null;
    var raw = parseRaw(product.raw_data) || {};
    var nested = asObject(raw.jumia) || {};
    var jumiaId = String(product.id || product.product_id || "").indexOf("jumia_") === 0;
    var isJumia =
      String(product.source || "").toLowerCase() === "jumia" ||
      jumiaId ||
      String(raw.supplier_source || "").toLowerCase() === "jumia";
    if (!isJumia) return null;

    var sellerRaw = asObject(firstValue(product.j_seller, nested.seller, raw.seller_info)) || {};
    if (typeof raw.seller_info === "string" && !sellerRaw.name) sellerRaw.name = raw.seller_info;
    if (typeof nested.seller === "string" && !sellerRaw.name) sellerRaw.name = nested.seller;
    var sellerName = String(
      firstValue(product.j_seller_name, sellerRaw.name, typeof nested.seller === "string" ? nested.seller : "", product.seller, "")
    ).trim();
    var sellerRating = Number(firstValue(product.j_seller_rating, sellerRaw.rating, 0)) || 0;
    var sellerFollowers = Number(firstValue(product.j_seller_followers, sellerRaw.followers, 0)) || 0;
    var sellerPerformance = asArray(firstValue(product.j_seller_performance, sellerRaw.performance, []))
      .map(function (item) {
        if (!item) return null;
        if (typeof item === "string") return { label: item, value: "" };
        return {
          label: String(item.label || item.name || item.key || "").trim(),
          value: String(item.value || item.val || item.text || "").trim(),
        };
      })
      .filter(function (item) { return item && item.label; });

    var delivery = asObject(firstValue(product.j_delivery, nested.delivery, raw.delivery)) || {};
    var lines = asArray(delivery.lines).map(function (line) {
      if (!line) return "";
      if (typeof line === "string") return line;
      return String(line.text || line.label || line.value || "").trim();
    }).filter(Boolean);

    var breadcrumb = asArray(firstValue(product.j_breadcrumb, nested.breadcrumb, raw.breadcrumb))
      .map(function (item) {
        if (typeof item === "string") return { name: item };
        return { name: String((item && (item.name || item.label || item.title)) || "").trim() };
      })
      .filter(function (item) { return item.name; });

    var related = asArray(firstValue(product.j_related, nested.related, raw.related))
      .map(function (item) {
        if (!item || typeof item !== "object") return null;
        return {
          name: String(item.name || item.title || "").trim(),
          price: Number(item.price) || 0,
          image: String(item.image || item.img || "").trim(),
          url: String(item.url || item.link || "").trim(),
        };
      })
      .filter(function (item) { return item && item.name; });

    var breakdownRaw = asObject(firstValue(product.j_rating_breakdown, nested.rating_breakdown, raw.rating_breakdown)) || {};
    var breakdown = {};
    Object.keys(breakdownRaw).forEach(function (key) {
      var value = Number(breakdownRaw[key]);
      if (!isNaN(value) && value > 0) breakdown[String(key)] = value;
    });

    var externalUrl = String(
      firstValue(product.external_url, product.j_url, product.taager_code, nested.url, raw.external_url, raw.source_url, "")
    ).trim();

    return {
      source: "jumia",
      externalUrl: externalUrl,
      sku: String(firstValue(product.j_sku, nested.sku, product.sku, jumiaId ? String(product.id).replace(/^jumia_/i, "") : "")).trim(),
      seller: {
        name: sellerName,
        rating: sellerRating,
        followers: sellerFollowers,
        performance: sellerPerformance,
        url: String(firstValue(product.j_seller_url, sellerRaw.url, "")).trim(),
      },
      delivery: {
        lines: lines,
        free_shipping_text: String(firstValue(delivery.free_shipping_text, delivery.freeShippingText, "")).trim(),
        shipping_fee: Number(firstValue(delivery.shipping_fee, delivery.shippingFee, 0)) || 0,
        free_over: Number(firstValue(delivery.free_over, delivery.freeOver, 0)) || 0,
        eta_text: String(firstValue(delivery.eta_text, delivery.etaText, "")).trim(),
        warranty: String(firstValue(delivery.warranty, "")).trim(),
        return_policy: String(firstValue(delivery.return_policy, delivery.returnPolicy, "")).trim(),
      },
      rating: {
        average: Number(firstValue(product.rating, product.j_rating, nested.rating, raw.rating, 0)) || 0,
        count: Math.round(Number(firstValue(product.review_count, product.reviews_count, product.j_reviews_count, nested.reviews_count, raw.reviews, 0))) || 0,
        breakdown: breakdown,
      },
      warranty: String(firstValue(product.j_warranty, product.warranty, nested.warranty, raw.warranty, delivery.warranty, "")).trim(),
      returnPolicy: String(firstValue(product.j_return_policy, product.return_policy, nested.return_policy, raw.return_policy, delivery.return_policy, "")).trim(),
      stockText: String(firstValue(product.j_stock_text, nested.stock_text, "")).trim(),
      currency: String(firstValue(product.j_currency, nested.currency, "EGP")).trim() || "EGP",
      scrapedAt: String(firstValue(product.j_scraped_at, nested.fetched_at, raw.saved_at, "")).trim(),
      specs: asArray(firstValue(product.j_specs, raw.specifications, nested.specs, raw.specs)),
      highlights: asArray(firstValue(product.j_highlights, raw.highlights, nested.highlights, raw.features)),
      breadcrumb: breadcrumb,
      related: related,
    };
  }

  /** Builds the full, stable view-model every component consumes. */
  function buildViewModel(product, extras) {
    extras = extras || {};
    var price = buildPrice(product);
    var badges = buildBadges(product);
    var images = utils().getProductImages(product);
    var videos = Array.isArray(product && product.videos) ? product.videos.map(String).filter(Boolean) : [];
    var jumia = buildJumiaDetails(product);
    return {
      id: String(product.id),
      raw: product,
      name: (product && product.name) || "منتج",
      brand: (product && (product.brand || product.brand_name || product.vendor)) || "",
      category: (product && product.category) || "",
      images: images,
      videos: videos,
      price: price,
      rating: buildRating(product),
      stock: buildStock(product),
      badges: badges,
      delivery: buildDelivery(product, badges),
      installment: buildInstallment(product, price),
      offers: buildOffers(product),
      variants: buildVariants(product),
      sizes: buildSizes(product),
      colorsMatrix: buildColorsMatrix(product),
      seller: extras.seller || buildSeller(product),
      highlights: buildHighlights(product),
      specs: buildSpecs(product),
      description: buildDescription(product),
      soldCount: Number(product && (product.sales_count || product.sold || product.sales)) || 0,
      banner: buildBanner(product),
      reviews: extras.reviews || { average: 0, count: 0, comments: [], ratingsRows: [] },
      jumia: jumia,
      source: String((product && product.source) || (jumia ? "jumia" : "internal")),
      externalUrl: jumia ? jumia.externalUrl : "",
      isExternal: Boolean(jumia && jumia.externalUrl),
    };
  }

  // ---------------------------------------------------------------
  // Cross-sell selection helpers
  // ---------------------------------------------------------------

  // ---------------------------------------------------------------
  // Similarity ranking — every PDP recommendation widget uses this
  // one ranking, so "may also like", "related", "more from brand"
  // and "best suggestions" are all about products like the one the
  // customer is actually viewing (never a random grab-bag).
  // ---------------------------------------------------------------

  var SIM_STOP = {
    "من": 1, "في": 1, "على": 1, "الى": 1, "إلى": 1, "مع": 1, "عن": 1, "هذا": 1,
    "هذه": 1, "ذلك": 1, "او": 1, "أو": 1, "و": 1, "ال": 1, "منتج": 1, "منتجات": 1,
    "and": 1, "for": 1, "with": 1, "the": 1, "of": 1, "for2": 1, "piece": 1,
    "مل": 1, "جرام": 1, "كجم": 1, "قطعة": 1, "عبوة": 1, "حجم": 1, "لون": 1,
  };

  // Topic signatures. A product is tagged when any keyword appears in
  // its name/category/short description. Shared topics dominate the score.
  var SIM_GROUPS = [
    { weight: 85, words: ["عطر", "عطور", "بارفان", "برفوم", "فراجرانس", "فرانس", "بخور", "بخاخ", "معطر", "ماء عطر", "اودي", "اوديبارفان", "مزيل عرق", "perfume", "parfum", "fragrance", "cologne", "deodorant", "body spray", " mist "] },
    { weight: 45, words: ["مكياج", "تجميل", "كريم", "مرطب", "بشرة", "شامبو", "شعر", "صابون", "منظف", "ملمع", "احمر شفاة", "أحمر شفاة", "بودرة", "هايلايتر", "قناع", "سيروم", "عناية", "صحة", "skin", "hair", "cream", "lotion", "serum", "mask", "makeup", "powder", "highlighter", "wash", "gel"] },
    { weight: 42, words: ["ملابس", "تيشيرت", "قميص", "قمصان", "فستان", "فساتين", "بنطلون", "جاكيت", "جواكيت", "سويت شيرت", "بلوزة", "بلوزات", "كاجوال", "ملابس داخلية", "ملابس نوم", "مايوه", "t-shirt", "tshirt", "shirt", "dress", "trousers", "jeans", "boxer", "knitted", "sweatshirt"] },
    { weight: 42, words: ["حذاء", "احذية", "احذيه", "sneaker", "shoes", "sandal", "صندل", "كعب"] },
    { weight: 36, words: ["حقيبة", "شنطة", "حافظة", "جراب", "اكسسوارات", "مجوهرات", "اساور", "أساور", "ساعة", "سكارف", "طاقية", "محفظة", "bag", "case", "cover", "watch", "jewelry", "bracelet"] },
    { weight: 34, words: ["مطبخ", "منزل", "أطباق", "اطباق", "كوب", "علبة", "سلة", "غسيل", "مفارش", "اضاءة", "إضاءة", "مصباح", "شمعة", "زينة", "رمضان", "home", "kitchen", "candle", "lamp", "storage", "organizer"] },
    { weight: 34, words: ["اطفال", "أطفال", "طفل", "لعبة", "العاب", "دمية", "دمى", "حفاضات", "رضاعة", "baby", "kids", "toy", "doll"] },
    { weight: 32, words: ["هاتف", "جوال", "كمبيوتر", "سماعة", "لابتوب", "كاميرا", "شاحن", "بطارية", "iphone", "samsung", "phone", "headphone", "laptop", "camera", "charger"] },
  ];

  function simNorm(value) {
    return String(value == null ? "" : value)
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, "")   // Arabic diacritics
      .replace(/[أإآا]/g, "ا").replace(/ى/g, "ي")
      .replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[^\u0600-\u06ff0-9a-z ]+/g, " ")
      .replace(/\s+/g, " ").trim();
  }

  function simTokens(product) {
    var text = simNorm([
      product && product.name, product && product.category,
      product && product.brand, product && product.vendor,
      product && product.quick_details,
    ].join(" "));
    var out = Object.create(null);
    text.split(" ").forEach(function (w) {
      if (w.length > 1 && !SIM_STOP[w]) out[w] = true;
    });
    return out;
  }

  function simGroups(product) {
    var text = " " + simNorm([
      product && product.name, product && product.category,
      product && product.quick_details,
    ].join(" ")) + " ";
    var hit = [];
    SIM_GROUPS.forEach(function (g, i) {
      for (var k = 0; k < g.words.length; k++) {
        if (text.indexOf(g.words[k]) !== -1) { hit.push(i); break; }
      }
    });
    return hit;
  }

  function simBrand(product) {
    var b = simNorm(product && (product.brand || product.brand_name || product.vendor));
    return b && b !== "null" && b !== "undefined" ? b : "";
  }

  function simHash(id) {
    var h = 0;
    for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
    return (h % 100) / 100;
  }

  /** All other products, ranked from "most like current" to "least like current". */
  function rankSimilar(current, all, count) {
    current = current || {};
    all = Array.isArray(all) ? all : [];
    var cid = String(current.id);
    var cp = Number(current.price) || 0;
    var ct = simTokens(current);
    var ccat = simNorm(current.category);
    var cgroups = simGroups(current);
    var cbrand = simBrand(current);
    var cseller = simNorm(current.seller || current.vendor);
    var scored = [];

    all.forEach(function (item, index) {
      if (!item || String(item.id) === cid) return;
      var score = 0;
      var groups = simGroups(item);
      // Shared topical signature (perfume ↔ perfume, beauty ↔ beauty, …).
      cgroups.forEach(function (g) {
        if (groups.indexOf(g) !== -1) score += SIM_GROUPS[g].weight;
      });
      // Exact category is the strongest single signal available.
      if (ccat && simNorm(item.category) === ccat) score += 100;
      // Shared descriptive words, e.g. "chanel", "رجال", "نسائي".
      var it = simTokens(item), shared = 0;
      Object.keys(ct).forEach(function (w) { if (it[w]) shared++; });
      score += Math.min(shared, 5) * 16;
      if (cbrand && simBrand(item) === cbrand) score += 55;
      if (cseller && simNorm(item.seller || item.vendor) === cseller) score += 22;
      var ip = Number(item.price) || 0;
      if (cp > 0 && ip > 0) score += Math.round((Math.min(cp, ip) / Math.max(cp, ip)) * 18);
      var rating = Number(item.rating) || 0;
      if (rating > 0) score += Math.min(rating, 5) * 2;
      score += simHash(String(item.id)); // stable tie-break, no random reshuffle
      scored.push({ item: item, score: score, index: index });
    });

    scored.sort(function (a, b) {
      return (b.score - a.score) || (a.index - b.index);
    });
    var ranked = scored.map(function (s) { return s.item; });
    return count > 0 ? ranked.slice(0, count) : ranked;
  }

  function shuffle(list) {
    var items = list.slice();
    for (var i = items.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = items[i]; items[i] = items[j]; items[j] = t;
    }
    return items;
  }

  function pickBoughtTogether(current, all, count) {
    var ranked = rankSimilar(current, all, 0);
    return ranked.filter(function (p) {
      return p && String(p.category || "").toLowerCase() === String(current.category || "").toLowerCase();
    }).slice(0, count || 3);
  }

  function pickRecommended(current, all, excludeIds, count) {
    var used = new Set([String(current.id)].concat((excludeIds || []).map(String)));
    return rankSimilar(current, all, 0).filter(function (p) { return p && !used.has(String(p.id)); })
      .slice(0, count || 12);
  }

  function pickMayLike(current, all, excludeIds, count) {
    var used = new Set([String(current.id)].concat((excludeIds || []).map(String)));
    return rankSimilar(current, all, 0).filter(function (p) { return p && !used.has(String(p.id)); })
      .slice(0, count || 12);
  }

  function pickSimilar(current, all, count) {
    return rankSimilar(current, all, 0).slice(0, count || 12);
  }

  /** Fallback: fetch size variants from Supabase taager_variant_groups */
  async function fetchSizesFromVariantGroups(product) {
    if (!product || product.source !== "taager" || !global.supabaseClient) return null;
    var raw = parseRaw(product.raw_data);
    if (!raw || !raw.productId) return null;
    try {
      var pid = String(raw.productId);
      var { data, error } = await global.supabaseClient.from("taager_variant_groups").select("variants").eq("parent_id", pid).limit(1).maybeSingle();
      if (error || !data || !Array.isArray(data.variants) || data.variants.length < 2) return null;
      var seen = {}, sizes = [];
      data.variants.forEach(function(v) {
        if (v && v.size && !seen[v.size]) {
          seen[v.size] = true;
          sizes.push({ name: v.size, stock: 999, is_available: true, _siblingId: v.id || null });
        }
      });
      return sizes.length >= 2 ? sizes : null;
    } catch (e) { return null; }
  }

  global.PDP = global.PDP || {};
  global.PDP.Data = {
    resolveProduct: resolveProduct,
    resolveSeller: resolveSeller,
    fetchRatings: fetchRatings,
    getAllProducts: getAllProducts,
    buildViewModel: buildViewModel,
    buildVariants: buildVariants,
    buildSizes: buildSizes,
    buildPrice: buildPrice,
    buildFallbackViewModel: buildFallbackViewModel,
    pickBoughtTogether: pickBoughtTogether,
    pickRecommended: pickRecommended,
    pickMayLike: pickMayLike,
    pickSimilar: pickSimilar,
    fetchSizesFromVariantGroups: fetchSizesFromVariantGroups,
  };
})(window);