/* ============================================================
   HSView — shared renderer for Home Studio layouts.
   Used by the studio preview and by pages/home.html.
   Standalone vanilla JS: no build step, no external images.
   ============================================================ */
(function () {
  "use strict";

  var FALLBACK_URL = "https://msgqzgzoslearaprgiqq.supabase.co";
  var FALLBACK_KEY =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zZ3F6Z3pvc2xlYXJhcHJnaXFxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzMzk3MTIsImV4cCI6MjA4NTkxNTcxMn0.fQu1toCisGIly8FZqHy3yoEwnY-e7vthk8PCmkBMifE";

  var KEYFRAMES = [
    "@keyframes hs-float{0%,100%{transform:translateY(0)}50%{transform:translateY(calc(var(--hs-power,4) * -1px))}}",
    "@keyframes hs-rocket{0%{transform:translateY(0) scale(1);opacity:1}70%{transform:translateY(calc(var(--hs-power,4) * -14px)) scale(1.04);opacity:1}100%{transform:translateY(calc(var(--hs-power,4) * -30px));opacity:0}}",
    "@keyframes hs-fade{0%{opacity:.1}50%{opacity:1}100%{opacity:.1}}",
    "@keyframes hs-slide{0%{transform:translateX(calc(var(--hs-power,4) * 14px))}100%{transform:translateX(calc(var(--hs-power,4) * -14px))}}",
    "@keyframes hs-pulse{0%,100%{transform:scale(1)}50%{transform:scale(calc(1 + var(--hs-power,4) / 100))}}",
  ].join("\n");

  function backend() {
    var url = String(window.SUPABASE_URL || FALLBACK_URL).replace(/\/$/, "");
    var key = String(window.SUPABASE_ANON_KEY || FALLBACK_KEY);
    // The third project's DNS no longer resolves. Never send storefront reads
    // there, even if another script on the page set it as the active backend.
    if (url.indexOf("qhqkgrpezoaugyhzrgyc") !== -1) {
      url = FALLBACK_URL;
      key = FALLBACK_KEY;
    }
    return { url: url, key: key };
  }
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function safeCss(value) { return String(value == null ? "" : value).replace(/[<>;"'{}\\]/g, "").trim(); }
  function safeUrl(value) {
    var v = String(value == null ? "" : value).trim();
    if (!v) return "#";
    return /^(https?:\/\/|\/|\.\/|\.\.\/|#|\?)/i.test(v) || /^[a-z0-9_.-]+(?:\/|$|\?)/i.test(v) ? v : "#";
  }
  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }
  function currentDevice() {
    return window.matchMedia && window.matchMedia("(max-width: 700px)").matches ? "mobile" : "desktop";
  }
  // Used only when a real product image is missing. Inline SVG keeps the file
  // self-contained and avoids broken-image icons in the studio canvas.
  var FALLBACK_PRODUCT_IMAGE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='400'%3E%3Crect width='100%25' height='100%25' fill='%23eef2f7'/%3E%3Ctext x='50%25' y='53%25' text-anchor='middle' font-family='Arial' font-size='54' fill='%2394a3b8'%3E%E2%9C%A6%3C/text%3E%3C/svg%3E";

  // The studio has no storefront CSS. Mirror the site's noon card styles there;
  // on the live page the site's own noon.css wins and we inject nothing.
  var STUDIO_CARD_CSS = [
    ".hs-view-root .noon-product-card{position:relative;display:flex;flex-direction:column;background:#fff;border:1px solid #edf1f7;border-radius:12px;overflow:hidden;min-width:0}",
    ".hs-view-root .noon-product-media-wrap{position:relative;display:block;padding-top:100%;background:#f8fafc}",
    ".hs-view-root .noon-product-media{position:absolute;inset:0;display:block;width:100%;height:100%;border:0;padding:0;background:none;cursor:pointer}",
    ".hs-view-root .noon-gallery-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}",
    ".hs-view-root .buda-badge{position:absolute;top:8px;left:8px;z-index:3;background:#dc2626;color:#fff;border-radius:6px;padding:3px 7px;font-size:11px;font-weight:800}",
    ".hs-view-root .buda-badge-official{position:absolute;top:8px;right:8px;z-index:3;background:#0f172a;color:#fff;border-radius:6px;padding:3px 7px;font-size:10px;font-weight:700}",
    ".hs-view-root .noon-wishlist-btn{position:absolute;top:8px;right:8px;z-index:4;width:30px;height:30px;border:0;border-radius:50%;background:rgba(255,255,255,.92);color:#64748b;font-size:16px;line-height:30px;text-align:center;cursor:pointer}",
    ".hs-view-root .noon-wishlist-btn.is-active{color:#dc2626}",
    ".hs-view-root .noon-add-square{position:absolute;bottom:8px;right:8px;z-index:4;width:32px;height:32px;border:0;border-radius:8px;background:#fff;color:#0f172a;box-shadow:0 2px 10px rgba(15,23,42,.18);font-size:20px;line-height:32px;text-align:center;cursor:pointer}",
    ".hs-view-root .noon-product-body{display:flex;flex-direction:column;gap:4px;padding:9px 10px 11px;min-width:0}",
    ".hs-view-root .noon-title{margin:0;font-size:12px;line-height:1.45;font-weight:600;color:#0f172a;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:34px}",
    ".hs-view-root .noon-seller{font-size:10px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".hs-view-root .noon-rating-pill{align-self:flex-start;background:#f1f5f9;border-radius:99px;padding:1px 7px;font-size:10px;color:#334155}",
    ".hs-view-root .noon-rating-stars{color:#f59e0b}",
    ".hs-view-root .noon-price-line{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;margin-top:2px}",
    ".hs-view-root .noon-price{font-size:15px;font-weight:800;color:#0f172a}",
    ".hs-view-root .noon-price-compare{display:inline-flex;align-items:center;gap:5px}",
    ".hs-view-root .noon-old-price{font-size:10px;color:#94a3b8;text-decoration:line-through}",
    ".hs-view-root .noon-discount-pill{font-size:10px;font-weight:800;color:#16a34a}",
    ".hs-view-root .noon-installment{font-size:10px;color:#64748b}",
  ].join("\n");

  function injectKeyframes() {
    if (document.getElementById("hs-view-anim")) return;
    var style = document.createElement("style");
    style.id = "hs-view-anim";
    var css = KEYFRAMES + "\n" +
      "#hm-content.hs-native-hidden{display:none!important}\n" +
      ".hs-storefront-root{display:flex;flex-direction:column;gap:0;width:100%;max-width:100%!important;margin:0!important;padding:0;direction:rtl}\n" +
      ".hs-view-block{width:100%;max-width:100%;box-sizing:border-box}\n" +
      ".hs-view-product-grid{width:100%;max-width:100%}";
    if (!document.getElementById("hm-content")) css += "\n" + STUDIO_CARD_CSS;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  var HSView = {};
  HSView.version = 1;

  // Exposes the layout currently rendered on the storefront. The HS studio
  // reads this through the iframe to import the exact live shape/order.
  HSView.current = function () {
    try { return activeDoc ? JSON.parse(JSON.stringify(activeDoc)) : null; }
    catch (_e) { return activeDoc || null; }
  };

  /* ---------------- hand the live page layout back to the studio ---------------- */
  function capText(el) {
    return String(el && el.textContent || "").replace(/\s+/g, " ").trim();
  }
  function capStyle(el, prop) {
    try { return window.getComputedStyle(el)[prop] || ""; } catch (_e) { return ""; }
  }
  function capVisible(el) {
    return capStyle(el, "display") !== "none" && capStyle(el, "visibility") !== "hidden";
  }
  function capImages(node, type) {
    if (!node) return [];
    var rect = node.getBoundingClientRect();
    var imgs = Array.prototype.slice.call(node.querySelectorAll("img")).filter(function (img) {
      var r = img.getBoundingClientRect();
      return r.width >= 24 && r.height >= 24 && capVisible(img);
    });
    if (type === "categories" || type === "products") imgs = imgs.slice(0, 1);
    else imgs = imgs.slice(0, 4);
    return imgs.map(function (img, i) {
      var r = img.getBoundingClientRect();
      var wide = imgs.length === 1 || r.width >= rect.width * 0.8;
      return {
        url: img.currentSrc || img.src || "",
        x: wide ? 0 : Math.max(0, Math.min(100, Math.round(((r.left - rect.left) / Math.max(1, rect.width)) * 100))),
        y: wide ? 0 : Math.max(0, Math.min(100, Math.round(((r.top - rect.top) / Math.max(1, rect.height)) * 100))),
        w: wide ? 100 : Math.max(5, Math.min(100, Math.round((r.width / Math.max(1, rect.width)) * 100))),
        h: wide ? 100 : Math.max(5, Math.min(100, Math.round((r.height / Math.max(1, rect.height)) * 100))),
        radius: capStyle(img, "borderRadius") || "8px",
        sourceRowId: String(img.getAttribute("data-id") || (img.closest && img.closest("[data-id]") ? img.closest("[data-id]").getAttribute("data-id") : "") || ("img_" + i)),
      };
    });
  }
  function capItems(node) {
    if (!node) return [];
    var nodes = Array.prototype.slice.call(node.querySelectorAll("a")).filter(function (a) {
      return a.querySelector("img") || capText(a);
    });
    if (!nodes.length) nodes = Array.prototype.slice.call(node.querySelectorAll("[class*=item],[class*=card]"));
    return nodes.slice(0, 24).map(function (a, i) {
      var img = a.querySelector("img");
      var href = a.getAttribute("href") || "";
      var m = href.match(/[?&]id=([^&#]+)/);
      var holder = a.closest && a.closest("[data-view-product],[data-wishlist],[data-add-to-cart]");
      var id = m ? decodeURIComponent(m[1]) : (holder ? (holder.getAttribute("data-view-product") || holder.getAttribute("data-wishlist") || holder.getAttribute("data-add-to-cart")) : "");
      return {
        id: id || ("item_" + i),
        name: capText(a) || ("عنصر " + (i + 1)),
        image: img ? (img.currentSrc || img.src || "") : "",
        link: href,
        localName: "item",
      };
    });
  }
  function capType(cfg) {
    var t = String(cfg && cfg.type || "");
    if (t === "hero") return "hero";
    if (t === "ad-hero" || (t === "banner" && num(cfg.index, 0) > 0)) return "ads";
    if (t === "categories" || t === "smart-categories" || t === "brands") return "categories";
    if (t === "features") return "text";
    if (/banner/i.test(t)) return "banner";
    return "products";
  }
  function capBlock(node, cfg, index) {
    cfg = cfg || {};
    var type = capType(cfg);
    var heading = node ? node.querySelector("h1,h2,h3,h4,strong,[class*=title],[class*=heading]") : null;
    var title = capText(cfg.title) || (heading ? capText(heading) : "") || (node ? capText(node).slice(0, 80) : "") || type;
    var name = capText(cfg.title) || capText(cfg.id) || (heading ? capText(heading).slice(0, 40) : "") || ("قسم " + (index + 1));
    var block = {
      id: "live_" + index + "_" + Math.random().toString(36).slice(2, 8),
      type: type,
      name: name,
      visible: true,
      device: "all",
      style: {
        background: node ? (capStyle(node, "backgroundColor") || "#ffffff") : "#ffffff",
        color: node ? (capStyle(node, "color") || "#101828") : "#101828",
        radius: node ? (capStyle(node, "borderRadius") || "14px") : "14px",
        padding: node ? (capStyle(node, "padding") || "18px") : "18px",
      },
      text: { title: title, subtitle: capText(cfg.subtitle) || "", perLetter: [] },
      images: capImages(node, type),
      items: (type === "categories" || type === "products") ? capItems(node) : [],
      ad: { link: capText(cfg.link) || "#" },
      source: {
        live: true, sectionType: String(cfg.type || ""), sectionIndex: index,
        sectionId: capText(cfg.id), order: index,
      },
      anim: { type: "none", power: 4, delay: 0, duration: 1.2, repeat: "infinite" },
    };
    if (type === "ads" && /banner/i.test(String(cfg.type)) && num(cfg.index, 0) > 0) {
      block.ad.position = "middle";
    }
    return block;
  }
  HSView.captureLayout = function () {
    try { if (activeDoc && activeDoc.blocks && activeDoc.blocks.length) return JSON.parse(JSON.stringify(activeDoc)); }
    catch (_e) { return activeDoc; }
    var configs = (window.HOME_CONFIG && Array.isArray(window.HOME_CONFIG.sections)) ? window.HOME_CONFIG.sections : [];
    if (!configs.length) return null;
    var mount = document.getElementById("hm-content") || document.body;
    var nodes = Array.prototype.slice.call(mount.querySelectorAll("[data-hm-section-index]"));
    var nodeMap = {};
    nodes.forEach(function (node) { nodeMap[num(node.getAttribute("data-hm-section-index"), -1)] = node; });
    function capUsable(node) {
      if (!node) return null;
      var r = node.getBoundingClientRect();
      return r.width >= 24 && r.height >= 24 && capVisible(node) ? node : null;
    }
    var children = Array.prototype.slice.call(mount.children);
    var entries = configs.map(function (cfg, i) { return { cfg: cfg, node: capUsable(nodeMap[i]), index: i }; });
    children.forEach(function (el, i) {
      if (el.id === "hm-skeleton" || el.id === "hs-storefront-root") return;
      var idx = num(el.getAttribute("data-hm-section-index"), -1);
      if (el.hasAttribute("data-hm-section-index") && idx >= 0 && idx < configs.length) return;
      if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) return;
      var r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 28 || !capVisible(el)) return;
      entries.push({ cfg: {}, node: el, index: configs.length + i });
    });
    function pos(entry) {
      if (!entry.node) return { dom: entry.index + 1000, top: entry.index * 1000, left: 0 };
      var r = entry.node.getBoundingClientRect();
      var dom = children.indexOf(entry.node);
      return { dom: dom < 0 ? entry.index + 1000 : dom, top: r.top, left: r.left };
    }
    entries.sort(function (a, b) {
      var pa = pos(a), pb = pos(b);
      if (currentDevice() === "desktop") return pa.top - pb.top || pa.left - pb.left || pa.dom - pb.dom;
      return pa.dom - pb.dom;
    });
    return {
      version: 1,
      theme: { bg: "#ffffff", text: "#101828", accent: "#7c3aed", fontFamily: "Cairo", radius: "14px", pageWidth: "100%" },
      blocks: entries.map(function (entry, i) { return capBlock(entry.node, entry.cfg, i); }),
    };
  };

  // The studio can ask for the current layout even when the storefront cannot be
  // framed (Vercel sends X-Frame-Options: DENY). A normal tab still has opener.
  if (!window.__hsCaptureListener) {
    window.__hsCaptureListener = true;
    window.addEventListener("message", function (event) {
      var data = event.data;
      if (!data || data.source !== "hs-studio-capture" || data.type !== "hs-capture-request") return;
      var response = { source: "hs-storefront", type: "hs-capture-response", requestId: data.requestId };
      try {
        var doc = HSView.captureLayout();
        if (!doc || !doc.blocks || !doc.blocks.length) throw new Error("الصفحة لم تكتمل بعد");
        response.doc = doc;
      } catch (err) {
        response.error = err && err.message ? err.message : String(err);
      }
      if (event.source && typeof event.source.postMessage === "function") {
        event.source.postMessage(response, "*");
      }
    }, false);
  }

  /* ---------------- load published doc ---------------- */
  HSView.load = async function (country) {
    try {
      var cfg = backend();
      var url = cfg.url + "/rest/v1/home_studio_docs?select=doc,published_doc,country,scope&is_published=eq.true";
      var response = await fetch(url, {
        headers: {
          apikey: cfg.key,
          Authorization: "Bearer " + cfg.key,
          Accept: "application/json",
        },
        credentials: "omit",
      });
      if (!response || !response.ok) return null;
      var rows = await response.json();
      if (!Array.isArray(rows) || !rows.length) return null;
      var wanted = String(country || "EG");
      var small = !!(window.matchMedia && window.matchMedia("(max-width: 700px)").matches);
      var device = small ? "mobile" : "desktop";
      var row =
        rows.find(function (r) { return r && r.country === wanted && r.scope === device; }) ||
        rows.find(function (r) { return r && r.country === wanted && r.scope === "all"; });
      if (!row) return null;
      // `published_doc` is the live snapshot; `doc` is the editable draft.
      // Older rows created before the column existed fall back to `doc`.
      var live = row.published_doc || row.doc;
      if (!live || typeof live !== "object") return null;
      return live;
    } catch (_error) {
      return null;
    }
  };

  /* ---------------- data helpers ---------------- */
  function allProducts(products) {
    if (Array.isArray(products) && products.length) return products;
    if (window.HM && Array.isArray(window.HM.allProducts) && window.HM.allProducts.length) return window.HM.allProducts;
    if (window.BudaStore && typeof window.BudaStore.getAllProducts === "function") {
      var raw = window.BudaStore.getAllProducts();
      var arr = Array.isArray(raw) ? raw : Object.keys(raw || {}).map(function (k) { return raw[k]; });
      if (arr.length) return arr.filter(Boolean);
    }
    return [];
  }
  function imageOf(item) {
    if (!item) return "";
    var image = item.image || item.image_url || item.thumbnail || item.photo ||
      (Array.isArray(item.images) && item.images[0]) ||
      (item.raw_data && (item.raw_data.image || item.raw_data.image_url)) || "";
    if (window.BudaStore && typeof window.BudaStore.getImagePath === "function") {
      try { return window.BudaStore.getImagePath(image); } catch (_e) {}
    }
    return image;
  }
  function money(value) {
    var n = num(value, 0);
    if (window.BudaStore && typeof window.BudaStore.formatMoney === "function") {
      try { return window.BudaStore.formatMoney(n); } catch (_e) {}
    }
    return n.toFixed(2).replace(/\.00$/, "");
  }
  function deviceAllowed(block, device) {
    var d = block.device || "all";
    return d === "all" || !device || device === "all" || d === device;
  }
  function adActive(block) {
    if (block.type !== "ads") return true;
    var ad = block.ad || {};
    var now = Date.now();
    if (ad.startAt && new Date(ad.startAt).getTime() > now) return false;
    if (ad.endAt && new Date(ad.endAt).getTime() < now) return false;
    return true;
  }
  function animStyle(anim) {
    if (!anim || !anim.type || anim.type === "none") return "";
    var type = /^(float|rocket|fade|slide|pulse)$/.test(anim.type) ? anim.type : "fade";
    var power = Math.max(1, Math.min(20, num(anim.power, 4)));
    var delay = Math.max(0, num(anim.delay, 0));
    var duration = Math.max(0.1, num(anim.duration, 1.2));
    var repeat = anim.repeat == null || anim.repeat === "" ? "infinite" : /^(infinite|\d+)$/.test(String(anim.repeat)) ? String(anim.repeat) : "infinite";
    return "--hs-power:" + power + ";animation:hs-" + type + " " + duration + "s ease-in-out " + delay + "s " + repeat + ";";
  }
  function styleOf(block, opts) {
    var s = block.style || {};
    var pieces = [];
    if (s.gradient) pieces.push("background:linear-gradient(135deg,#7c3aed,#22d3ee)");
    else if (s.background) pieces.push("background:" + safeCss(s.background));
    if (s.color) pieces.push("color:" + safeCss(s.color));
    if (s.border) pieces.push("border:" + safeCss(s.border));
    if (s.radius) pieces.push("border-radius:" + safeCss(s.radius));
    if (s.padding) pieces.push("padding:" + safeCss(s.padding));
    if (s.margin) pieces.push("margin:" + safeCss(s.margin));
    if (s.width) pieces.push("width:" + safeCss(s.width));
    if (s.height) pieces.push("height:" + safeCss(s.height));
    if (s.fontFamily) pieces.push("font-family:'" + safeCss(s.fontFamily).replace(/'/g, "") + "',sans-serif");
    if (s.fontSize) pieces.push("font-size:" + safeCss(s.fontSize));
    if (s.fontWeight) pieces.push("font-weight:" + safeCss(s.fontWeight));
    if (s.letterSpacing) pieces.push("letter-spacing:" + safeCss(s.letterSpacing));
    if (s.shadow) pieces.push("box-shadow:" + safeCss(s.shadow));
    if (s.align) pieces.push("text-align:" + (/^(center|right|left)$/.test(s.align) ? s.align : "center"));
    if (opts && opts.animate === false) pieces.push("animation:none!important");
    else pieces.push(animStyle(block.anim));
    if (block.type === "ads" && block.ad) {
      var pos = block.ad.position || "top";
      if (pos === "top") pieces.push("order:-1");
      else if (pos === "bottom") pieces.push("order:1");
      // middle/inline keep the block's natural order among the other blocks.
      var power = Math.max(1, Math.min(10, num(block.ad.power, 5)));
      if (!s.shadow) {
        pieces.push("box-shadow:0 0 " + (power * 2) + "px rgba(124,58,237," + (power / 20).toFixed(2) + ")");
      }
    }
    return pieces.filter(Boolean).join(";");
  }
  function imageStyle(img, opts) {
    var pieces = [
      "position:absolute", "display:block",
      "left:" + num(img.x, 50) + "%", "top:" + num(img.y, 50) + "%",
      "width:" + num(img.w, 100) + "%", "height:" + num(img.h, 100) + "%",
      "object-fit:cover",
      "object-position:" + num(img.cropX, 50) + "% " + num(img.cropY, 50) + "%",
      "transform:scale(" + Math.max(1, num(img.zoom, 1)) + ")",
      "border-radius:" + safeCss(img.radius || "0px"),
      "opacity:" + num(img.opacity, 1), "z-index:" + num(img.z, 1),
    ];
    if (opts && opts.animate === false) pieces.push("animation:none!important");
    else pieces.push(animStyle(img.anim));
    return pieces.filter(Boolean).join(";");
  }
  function lettersHTML(block, text) {
    var chars = Array.from(String(text || ""));
    var colors = (block.text && block.text.perLetter) || [];
    return chars.map(function (ch, i) {
      var color = colors[i] && colors[i].color ? safeCss(colors[i].color) : safeCss((block.style && block.style.color) || "#101828");
      return '<span style="color:' + color + '">' + esc(ch) + "</span>";
    }).join("");
  }
  function effectiveCols(pl, device) {
    var cols = Math.max(1, Math.min(8, num(pl && pl.cols, 4)));
    // A five-column Noon grid becomes unreadable on a phone. Keep the desktop
    // density but give each phone card enough room for the real card details.
    if (device === "mobile") return Math.min(cols, 2);
    return cols;
  }
  function blockProducts(block, products) {
    var pl = block.productLayout || {};
    if (pl.mode === "manual" && block.items && block.items.length) return block.items.slice(0, 40);
    var arr = allProducts(products).slice();
    var cat = String(pl.category || "").trim().toLowerCase();
    if (cat) {
      arr = arr.filter(function (p) {
        return [p.category, p.category_name, p.categoryName, p.section, p.tag].some(function (v) {
          return String(v || "").toLowerCase().indexOf(cat) >= 0;
        });
      });
    }
    var cols = Math.max(1, Math.min(8, num(pl.cols, 4)));
    return arr.slice(0, Math.max(8, cols * 3));
  }
  function productPrice(p) {
    var rp = null;
    try {
      if (window.BudaStore && typeof window.BudaStore.resolveProductPrice === "function") rp = window.BudaStore.resolveProductPrice(p);
    } catch (_e) {}
    var rawPrice = rp && rp.currentPrice != null ? rp.currentPrice : (p && p.price != null ? p.price : (p && p.selling_price));
    var price = num(rawPrice, 0);
    var rawOld = rp && rp.originalPrice != null ? rp.originalPrice :
      ((p && (p.originalPrice || p.oldPrice || p.old_price || p.original_price || p.compare_at_price)) || 0);
    var old = num(rawOld, 0);
    var percent = num(rp && rp.discountPercent, 0);
    if (!percent && old > price && old > 0) percent = Math.round((1 - price / old) * 100);
    return { current: price, original: old, discount: old > price, percent: percent };
  }
  function noonCardHTML(p, interactive) {
    if (!p) return "";
    var show = p._hsShow || {};
    var info = productPrice(p);
    var pid = String(p.id || p.product_id || "");
    var name = p.name || p.title || "منتج";
    var img = imageOf(p) || FALLBACK_PRODUCT_IMAGE;
    var rating = num(p.rating, 0);
    var reviews = num(p.review_count || p.reviews_count || p.reviewCount, 0);
    var seller = p.seller || p.brand || p.company_name || "";
    var months = Math.max(3, Math.min(24, num(p.installment_months, 3)));
    var tag = interactive ? "button" : "span";
    var typeAttr = interactive ? ' type="button"' : "";
    var dataAttrs = interactive ? ' data-view-product="' + esc(pid) + '"' : "";
    var html = '<article class="noon-product-card">';
    html += '<div class="noon-product-media-wrap">';
    if (show.discount !== false && info.discount && info.percent > 10) html += '<span class="buda-badge">-' + esc(info.percent) + '%</span>';
    if (p.official_store || p.is_official) html += '<span class="buda-badge-official">المتجر الرسمي</span>';
    html += '<' + tag + typeAttr + ' class="noon-wishlist-btn' + (p._hsWish ? " is-active" : "") + '"' +
      (interactive ? ' data-wishlist="' + esc(pid) + '" aria-label="إضافة إلى المفضلة"' : "") + '>' +
      (p._hsWish ? "&#10084;" : "&#9825;") + "</" + tag + ">";
    html += '<' + tag + typeAttr + ' class="noon-product-media"' + dataAttrs + ' aria-label="عرض المنتج">' +
      '<img class="noon-gallery-img" src="' + esc(img) + '" alt="' + esc(name) + '" loading="lazy" decoding="async" />' +
      "</" + tag + ">";
    html += '<' + tag + typeAttr + ' class="noon-add-square"' + (interactive ? ' data-add-to-cart="' + esc(pid) + '"' : "") +
      ' aria-label="إضافة إلى السلة">+</' + tag + ">";
    html += "</div>";
    html += '<div class="noon-product-body">';
    if (show.name !== false) html += '<h4 class="noon-title">' + esc(name) + "</h4>";
    if (seller) html += '<div class="noon-seller">' + esc(seller) + "</div>";
    if (show.rating !== false && rating > 0) html += '<div class="noon-rating-pill"><span class="noon-rating-stars">★</span> ' +
      esc(rating.toFixed(1)) + (reviews > 0 ? ' <span class="noon-rating-count">(' + esc(reviews) + ")</span>" : "") + "</div>";
    if (show.price !== false) {
      html += '<div class="noon-price-line"><span class="noon-price">' + esc(money(info.current)) + "</span>";
      if (show.oldPrice !== false && info.discount) {
        html += '<span class="noon-price-compare"><span class="noon-old-price">' + esc(money(info.original)) +
          '</span><span class="noon-discount-pill">' + esc(info.percent) + "%</span></span>";
      }
      html += "</div>";
    }
    if (show.installment !== false && info.current > 0) html += '<div class="noon-installment">' + esc(money(info.current / months)) + " / شهر</div>";
    html += "</div></article>";
    return html;
  }
  function productsHTML(block, products, interactive, device) {
    var pl = block.productLayout || {};
    var list = blockProducts(block, products);
    if (!list.length) return '<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px">لا توجد منتجات لعرضها</div>';
    var cols = effectiveCols(pl, device);
    var nativeCard = interactive && typeof window.buildProductCard === "function";
    list = list.map(function (p) {
      if (!p) return null;
      var copy = Object.assign({}, p);
      copy._hsShow = pl.show || {};
      try {
        copy._hsWish = !!(window.BudaStore && typeof window.BudaStore.isWishlisted === "function" && window.BudaStore.isWishlisted(String(p.id || p.product_id || "")));
      } catch (_e) {}
      return copy;
    }).filter(Boolean);
    var cards = list.map(function (p) {
      if (nativeCard) {
        // On the real storefront reuse the site's own card builder so HS blocks
        // are pixel-identical to every other product section.
        try { return window.buildProductCard(p); } catch (_e) {}
      }
      return noonCardHTML(p, interactive);
    }).join("");
    return '<div class="hs-view-product-grid" style="display:grid;grid-template-columns:repeat(' + cols +
      ',minmax(0,1fr));gap:10px;width:100%">' + cards + "</div>";
  }
  function itemsHTML(block, interactive) {
    var items = Array.isArray(block.items) ? block.items.slice(0, 24) : [];
    if (!items.length) return "";
    var tag = interactive ? "a" : "span";
    return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:10px">' +
      items.map(function (item) {
        var href = interactive ? ' href="' + esc(safeUrl(item.link)) + '"' : "";
        return '<' + tag + href + ' style="text-decoration:none;color:inherit;text-align:center">' +
          '<img src="' + esc(imageOf(item)) + '" alt="' + esc(item.name || "") +
          '" style="width:100%;height:90px;object-fit:cover;border-radius:10px;background:#eef2f7" loading="lazy" />' +
          '<span style="display:block;font-size:11px;font-weight:700;margin-top:5px">' + esc(item.name || "") + "</span></" + tag + ">";
      }).join("") + "</div>";
  }

  /* ---------------- render ---------------- */
  HSView.render = function (el, doc, products, opts) {
    if (!el || !doc || typeof doc !== "object") return;
    injectKeyframes();
    opts = opts || {};
    // The studio and its preview are editors, not the live storefront: never
    // let their rendered links navigate away while a block is being edited.
    var interactive = opts.interactive !== false && !opts.studio;
    var theme = doc.theme || {};
    var device = opts.device || currentDevice();
    var blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
    // The published page must use the whole screen. A fixed pageWidth used to
    // leave empty gutters on desktop, so it is deliberately not applied here.
    var html = '<div class="hs-view-root" style="display:flex;flex-direction:column;width:100%;max-width:100%;margin:0;background:' +
      safeCss(theme.bg || "#fff") + ";color:" + safeCss(theme.text || "#101828") +
      ";font-family:'" + safeCss(theme.fontFamily || "Cairo").replace(/'/g, "") +
      "',sans-serif\">";

    blocks.forEach(function (b) {
      if (!b || b.visible === false || !deviceAllowed(b, device) || (!opts.studio && !adActive(b))) return;
      var content = "";
      if (b.type === "products") content = productsHTML(b, products, interactive, device);
      else if (b.type === "categories") content = itemsHTML(b, interactive);
      else if (b.type === "spacer") content = '<div style="height:' + safeCss((b.style && b.style.height) || "40px") + '"></div>';
      else {
        var title = b.text && b.text.title ? lettersHTML(b, b.text.title) : "";
        var subtitle = b.text && b.text.subtitle ? esc(b.text.subtitle) : "";
        content = (title ? '<h3 style="margin:0 0 6px;font-size:' + safeCss((b.style && b.style.fontSize) || "18px") + '">' + title + "</h3>" : "") +
          (subtitle ? '<p style="margin:0;font-size:12px;opacity:.82">' + subtitle + "</p>" : "");
      }
      var images = (b.images || []).map(function (im) {
        return im && im.url ? '<img src="' + esc(im.url) + '" alt="" style="' + imageStyle(im, opts) + '" />' : "";
      }).join("");
      var badge = b.type === "ads" && b.ad && b.ad.badge
        ? '<span style="position:absolute;top:6px;right:6px;z-index:9;background:rgba(0,0,0,.6);color:#fff;padding:2px 7px;border-radius:99px;font-size:9px">' +
          esc(b.ad.badge) + "</span>" : "";
      var link = b.type === "ads" && b.ad && b.ad.link ? esc(safeUrl(b.ad.link)) : "";
      var inner = '<div style="position:relative;z-index:2">' + content + "</div>";
      if (link) {
        var linkTag = interactive ? "a" : "span";
        var linkHref = interactive ? ' href="' + link + '"' : "";
        inner = '<' + linkTag + linkHref + ' style="text-decoration:none;color:inherit;display:block">' + inner + '</' + linkTag + ">";
      }
      var trigger = interactive && b.type === "ads" && b.ad && /^(scroll|click)$/.test(b.ad.trigger || "")
        ? ' data-hs-ad-trigger="' + esc(b.ad.trigger) + '"' : "";
      html += '<section class="hs-view-block" data-hs-block="' + esc(b.id) + '"' + trigger +
        ' style="position:relative;overflow:hidden;align-self:stretch;' +
        styleOf(b, opts) + '">' + images + badge + inner + "</section>";
    });
    html += "</div>";
    el.innerHTML = html;
    var viewRoot = el.querySelector(".hs-view-root") || el;
    if (interactive) {
      // Bind to the freshly created inner root, never to #hs-storefront-root:
      // re-renders replace the inner HTML but keep the outer element alive.
      if (typeof window.attachProductCardEvents === "function") window.attachProductCardEvents(viewRoot);
      else attachProductEvents(viewRoot);
      attachAdTriggers(viewRoot);
    }
    scheduleTimers(el, doc, products, opts);
    return el;
  };

  function setWishState(btn, active) {
    if (!btn) return;
    btn.classList.toggle("is-active", !!active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    var icon = btn.querySelector(".material-icons-outlined");
    if (icon) icon.textContent = active ? "favorite" : "favorite_border";
    else btn.innerHTML = active ? "&#10084;" : "&#9825;";
  }
  function attachProductEvents(root) {
    root.querySelectorAll("[data-view-product]").forEach(function (node) {
      if (node.__hsBound) return;
      node.__hsBound = true;
      node.addEventListener("click", function (e) {
        var pid = node.getAttribute("data-view-product");
        if (!pid) return;
        e.preventDefault();
        e.stopPropagation();
        if (typeof window.navigateToProduct === "function") window.navigateToProduct(pid);
        else window.location.href = "product.html?id=" + encodeURIComponent(pid);
      });
    });
    root.querySelectorAll("[data-add-to-cart]").forEach(function (btn) {
      if (btn.__hsBound) return;
      btn.__hsBound = true;
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        var pid = btn.getAttribute("data-add-to-cart");
        if (!pid || !window.BudaStore || typeof window.BudaStore.getProductById !== "function") return;
        var product = window.BudaStore.getProductById(pid);
        if (!product) return;
        window.BudaStore.addToCart(product, 1);
        if (typeof window.BudaStore.updateCartCount === "function") window.BudaStore.updateCartCount();
        if (window.BudaUI && typeof window.BudaUI.refreshShell === "function") window.BudaUI.refreshShell();
      });
    });
    root.querySelectorAll("[data-wishlist]").forEach(function (btn) {
      if (btn.__hsBound) return;
      btn.__hsBound = true;
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        var pid = btn.getAttribute("data-wishlist");
        if (!pid || !window.BudaStore || typeof window.BudaStore.toggleWishlist !== "function") return;
        setWishState(btn, window.BudaStore.toggleWishlist(pid));
      });
    });
    root.querySelectorAll(".noon-product-card").forEach(function (card) {
      if (card.__hsBound) return;
      card.__hsBound = true;
      card.addEventListener("click", function (e) {
        if (e.target.closest("[data-add-to-cart],[data-wishlist],[data-view-product],.noon-img-dots")) return;
        var media = card.querySelector("[data-view-product]");
        var pid = media && media.getAttribute("data-view-product");
        if (!pid) return;
        if (typeof window.navigateToProduct === "function") window.navigateToProduct(pid);
        else window.location.href = "product.html?id=" + encodeURIComponent(pid);
      });
    });
  }

  // "scroll" reveals an ad when it enters the viewport; "click" reveals it on tap.
  // Studio renders pass interactive:false, so ads stay fully visible while editing.
  function attachAdTriggers(root) {
    root.querySelectorAll("[data-hs-ad-trigger]").forEach(function (node) {
      if (node.__hsAdBound) return;
      node.__hsAdBound = true;
      var kind = node.getAttribute("data-hs-ad-trigger");
      if (kind === "click") {
        node.style.opacity = ".65";
        node.style.cursor = "pointer";
        node.addEventListener("click", function () {
          node.style.opacity = "1";
          node.removeAttribute("data-hs-ad-trigger");
        });
      } else if (kind === "scroll") {
        node.style.opacity = "0";
        node.style.transition = "opacity .35s ease";
        if (window.IntersectionObserver) {
          var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (en) {
              if (en.isIntersecting) { node.style.opacity = "1"; io.unobserve(node); }
            });
          });
          io.observe(node);
        } else {
          node.style.opacity = "1";
        }
      }
    });
  }

  function scheduleTimers(root, doc, products, opts) {
    var now = Date.now();
    (doc.blocks || []).forEach(function (b) {
      if (!b || b.type !== "ads" || !b.ad) return;
      var start = b.ad.startAt ? new Date(b.ad.startAt).getTime() : 0;
      var end = b.ad.endAt ? new Date(b.ad.endAt).getTime() : 0;
      var node = root.querySelector('[data-hs-block="' + String(b.id).replace(/"/g, '\\"') + '"]');
      var delay = 0;
      if (start && start > now) delay = start - now;
      else if (end && end > now) delay = end - now;
      if (!delay) return;
      delay = Math.min(delay + 50, 2147483000);
      setTimeout(function () {
        if (!node || !node.isConnected) return;
        if (end && Date.now() >= end) node.remove();
        else HSView.render(root, doc, products, opts);
      }, delay);
    });
  }

  var activeDoc = null;
  var docCache = {};
  var applyToken = 0;

  function nativeNode() { return document.getElementById("hm-content"); }

  // HS renders into a sibling overlay instead of replacing #hm-content.
  // This avoids racing home.js hydration, which still owns the native DOM.
  function ensureRoot() {
    var el = nativeNode();
    if (!el || !el.parentNode) return null;
    injectKeyframes();
    el.classList.add("hs-native-hidden");
    var root = document.getElementById("hs-storefront-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "hs-storefront-root";
      root.className = "hs-storefront-root";
      el.parentNode.insertBefore(root, el.nextSibling);
    }
    return root;
  }

  function removeRoot() {
    activeDoc = null;
    var el = nativeNode();
    if (el) el.classList.remove("hs-native-hidden");
    var root = document.getElementById("hs-storefront-root");
    if (root && root.parentNode) root.parentNode.removeChild(root);
  }

  function renderActive(products) {
    if (!activeDoc) return;
    var root = ensureRoot();
    if (!root) return;
    HSView.render(root, activeDoc, products || allProducts(null), {});
  }

  HSView.apply = async function (doc, products, opts) {
    var current = doc;
    if (!current) current = await HSView.load(currentCountry());
    if (!current) { removeRoot(); return null; }
    activeDoc = current;
    var root = ensureRoot();
    if (!root) return null;
    HSView.render(root, current, products || allProducts(null), opts || {});
    return current;
  };

  function currentCountry() {
    try {
      if (window.TaagerIntegration && typeof window.TaagerIntegration.getSelectedCountry === "function") {
        var selected = window.TaagerIntegration.getSelectedCountry();
        if (selected && selected.code) return String(selected.code);
      }
      return String(localStorage.getItem("userCountry") || "EG");
    } catch (_e) {
      return "EG";
    }
  }

  function waitForProducts(done) {
    var attempts = 0;
    var maxAttempts = 30; // ~6 seconds at 200ms intervals
    var tick = function () {
      var products = allProducts(null);
      if (products.length || attempts >= maxAttempts) { done(products); return; }
      attempts++;
      setTimeout(tick, 200);
    };
    tick();
  }

  async function autoApplyCountry(force) {
    if (!nativeNode()) return;
    var country = currentCountry();
    var token = ++applyToken;
    var doc = null;
    if (!force && Object.prototype.hasOwnProperty.call(docCache, country)) doc = docCache[country];
    else {
      doc = await HSView.load(country);
      docCache[country] = doc;
    }
    if (token !== applyToken) return;
    if (!doc) { removeRoot(); return; } // untouched — native hydration keeps ownership
    activeDoc = doc;
    renderActive(allProducts(null)); // paint immediately, no blank window
    var captured = country;
    waitForProducts(function (products) {
      if (token !== applyToken || currentCountry() !== captured) return;
      renderActive(products);
    });
  }

  async function autoApply() {
    if (!nativeNode()) return;
    // Register synchronously so an early country-detected event is not missed.
    ["boda:country-changed", "boda:country-detected"].forEach(function (name) {
      document.addEventListener(name, function () { autoApplyCountry(true); });
    });
    document.addEventListener("boda:products-updated", function () {
      if (activeDoc) renderActive(allProducts(null));
    });
    await autoApplyCountry(false);
  }

  window.HSView = HSView;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", autoApply);
  else autoApply();
})();
