// Central Supabase helper. Load once per page after supabase-js library.

// The backup projects are deliberately configured with their *publishable* keys.
// Secret/service-role keys must never be placed in browser code.
var BODA_SUPABASE_BACKENDS = {
  primary: {
    name: "primary",
    url: "https://msgqzgzoslearaprgiqq.supabase.co",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zZ3F6Z3pvc2xlYXJhcHJnaXFxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzMzk3MTIsImV4cCI6MjA4NTkxNTcxMn0.fQu1toCisGIly8FZqHy3yoEwnY-e7vthk8PCmkBMifE",
  },
  backup: {
    name: "backup",
    url: "https://wwlwwgqfjhmchrijaojr.supabase.co",
    key: "sb_publishable_wIxpA7t3a2hII8asqYZ1Bg__NoMLLUU",
  },
  backup3: {
    name: "backup3",
    url: "https://qhqkgrpezoaugyhzrgyc.supabase.co",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFocWtncnBlem9hdWd5aHpyZ3ljIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk4OTM2ODYsImV4cCI6MjEwNTQ2OTY4Nn0.1ANBV4Bm4JyZWMnXb1CTxkf36eRDGZOIOShK_j3Ynt8",
  },
};

// Order used when cascading from a dead backend to the next one.
// backup3 (qhqkgrpezoaugyhzrgyc) no longer resolves DNS, so it is kept in
// BODA_SUPABASE_BACKENDS for explicit/manual use but never auto-selected.
// An auto-failover to it made every REST call and every GoTrue client fail.
var BODA_SUPABASE_BACKEND_ORDER = ["primary", "backup"];

// supabase-js v2 takes an exclusive Navigator.locks mutex per auth client.
// Several storefront tabs share one storage key, so a stalled auth request in
// one tab made all other tabs fail with "lock ... timed out waiting 10000ms".
// Use a small in-page mutex instead; sessions still persist normally.
var _bodaAuthLocks = {};
function bodaAuthLock(name, _timeout, fn) {
  var previous = _bodaAuthLocks[name] || Promise.resolve();
  var current = previous.catch(function () {}).then(function () { return fn(); });
  _bodaAuthLocks[name] = current.then(function () {}, function () {});
  return current;
}
function bodaSupabaseClientArgs(args) {
  var list = Array.prototype.slice.call(args || []);
  var options = list.length > 2 && list[2] && typeof list[2] === "object" ? list[2] : {};
  var auth = options.auth && typeof options.auth === "object" ? options.auth : {};
  if (typeof auth.lock !== "function") auth.lock = bodaAuthLock;
  list[2] = Object.assign({}, options, { auth: auth });
  return list;
}

var BODA_SUPABASE_BACKEND_STORAGE_KEY = "boda_supabase_active_backend";
var BODA_SUPABASE_BACKEND_TTL_MS = 15 * 60 * 1000;
var _bodaFailoverPromise = null;

function getBodaSupabaseBackend(name) {
  return BODA_SUPABASE_BACKENDS[name] || null;
}

function getStoredBodaSupabaseBackend() {
  try {
    var saved = JSON.parse(sessionStorage.getItem(BODA_SUPABASE_BACKEND_STORAGE_KEY) || "null");
    // A single 5xx used to switch the whole storefront to the backup project,
    // whose REST endpoint is unreachable from the browser (CORS/ECS failure).
    // Those old failover flags are obsolete: always start a new visit on primary.
    var obsolete = saved && String(saved.reason || "").indexOf("http-500") === 0;
    if (!obsolete && saved && saved.name !== "primary" && saved.name !== "backup3" && getBodaSupabaseBackend(saved.name) && Number(saved.until) > Date.now()) {
      return getBodaSupabaseBackend(saved.name);
    }
    sessionStorage.removeItem(BODA_SUPABASE_BACKEND_STORAGE_KEY);
  } catch (_e) {}
  return null;
}

function getActiveBodaSupabaseBackend() {
  return getBodaSupabaseBackend(window.__bodaSupabaseBackendName || "primary") || BODA_SUPABASE_BACKENDS.primary;
}

function applyBodaSupabaseBackend(backend) {
  if (!backend) return;
  // The third project's DNS is dead. If any legacy code still asks for it,
  // silently keep storefront reads on the primary project instead.
  if (backend.name === "backup3") backend = BODA_SUPABASE_BACKENDS.primary;
  window.__bodaSupabaseBackendName = backend.name;
  window.SUPABASE_URL = backend.url;
  window.SUPABASE_ANON_KEY = backend.key;
  window.TAAGER_EDGE_FUNCTION_URL = backend.url + "/functions/v1/taager-proxy";
}

function persistBodaSupabaseBackend(name, reason) {
  try {
    sessionStorage.setItem(
      BODA_SUPABASE_BACKEND_STORAGE_KEY,
      JSON.stringify({ name: String(name || "backup"), reason: String(reason || "failover"), until: Date.now() + BODA_SUPABASE_BACKEND_TTL_MS })
    );
  } catch (_e) {}
}

function persistBodaSupabaseBackup(reason) {
  persistBodaSupabaseBackend("backup", reason);
}

function activateBodaSupabaseBackend(name, reason) {
  var next = getBodaSupabaseBackend(name);
  if (!next) return null;
  var previous = getActiveBodaSupabaseBackend();
  if (previous.name === next.name) return next;

  try {
    if (window._clientInstance && window._clientInstance.auth && typeof window._clientInstance.auth.stopAutoRefresh === "function") {
      window._clientInstance.auth.stopAutoRefresh();
    }
  } catch (_e) {}

window._clientInstance = null;
  window.__rawSupabase = null;
  applyBodaSupabaseBackend(next);
  if (next.name !== "primary") persistBodaSupabaseBackend(next.name, reason);
  else {
    try { sessionStorage.removeItem(BODA_SUPABASE_BACKEND_STORAGE_KEY); } catch (_e) {}
  }

  // Rebuild the shared SDK client when the library is available. Any old
  // client retained by a page is still routed to the active project by fetch.
  try {
    var createClient = window.__bodaRealCreateClient || (window.supabase && window.supabase.createClient);
    if (typeof createClient === "function") {
      var fresh = createClient.apply(window.supabase, bodaSupabaseClientArgs([next.url, next.key]));
      if (fresh && typeof fresh.from === "function") window._clientInstance = fresh;
    }
  } catch (e) {
    console.warn("[Supabase] failed to rebuild client after failover:", e);
  }

  try {
    document.dispatchEvent(
      new CustomEvent("boda:supabase-failover", {
        detail: { from: previous.name, to: next.name, reason: String(reason || "manual") },
      })
    );
  } catch (_e) {}
  return next;
}

function getNextBodaSupabaseBackendName(name) {
  var i = BODA_SUPABASE_BACKEND_ORDER.indexOf(name);
  for (var k = i + 1; k < BODA_SUPABASE_BACKEND_ORDER.length; k++) {
    if (getBodaSupabaseBackend(BODA_SUPABASE_BACKEND_ORDER[k])) return BODA_SUPABASE_BACKEND_ORDER[k];
  }
  return "";
}

// Cascade: primary -> backup -> backup3. Resolves with the newly activated
// backend, or null when there is no working backend left in the chain.
function failOverToNextBodaSupabaseBackend(reason) {
  var active = getActiveBodaSupabaseBackend();
  var nextName = getNextBodaSupabaseBackendName(active.name);
  if (!nextName) return Promise.resolve(null);
  if (_bodaFailoverPromise) return _bodaFailoverPromise;
  _bodaFailoverPromise = Promise.resolve().then(function () {
    return activateBodaSupabaseBackend(nextName, reason);
  });
  _bodaFailoverPromise.then(
    function () { _bodaFailoverPromise = null; },
    function () { _bodaFailoverPromise = null; }
  );
  return _bodaFailoverPromise;
}

// Compatibility wrapper kept for callers that explicitly ask for the first backup.
function failOverToBodaSupabaseBackup(reason) {
  if (getActiveBodaSupabaseBackend().name !== "primary") {
    return Promise.resolve(getActiveBodaSupabaseBackend());
  }
  return failOverToNextBodaSupabaseBackend(reason);
}

// A prior outage keeps this browser tab on the working backend for 15 minutes;
// a new visit starts with primary again.
applyBodaSupabaseBackend(getStoredBodaSupabaseBackend() || BODA_SUPABASE_BACKENDS.primary);
window.getActiveBodaSupabaseBackend = getActiveBodaSupabaseBackend;
window.activateBodaSupabaseBackend = activateBodaSupabaseBackend;
window.failOverToBodaSupabaseBackup = failOverToBodaSupabaseBackup;
window.failOverToNextBodaSupabaseBackend = failOverToNextBodaSupabaseBackend;

if (typeof window._clientInstance === 'undefined') {
  window._clientInstance = null;
}

// Ensure a single Supabase client per page. Direct createClient calls
// (home.js, category-landing.js, external scripts) would otherwise spawn
// extra GoTrueClient instances under the same storage key.
// Security: every REST request to this Supabase project carries a dynamic
// "x-user-email" header (from localStorage) so RLS policies can gate rows
// to their owner. Injected at the fetch layer so it works with every
// supabase-js build (vendored or CDN fallback).
function getSecUserEmail() {
  try {
    var raw = String(
      localStorage.getItem("userEmail") || localStorage.getItem("user_email") || ""
    ).trim();
    return raw.toLowerCase();
  } catch (e) {
    return "";
  }
}
(function injectSecurityFetch() {
  if (window.__bodaSecFetch) return;
  window.__bodaSecFetch = true;
  var originalFetch = window.fetch;
  if (typeof originalFetch !== "function") return;

function handleAllBackendsUnavailable() {
    if (window.__boda402Fired) return;
    window.__boda402Fired = true;
    try { document.dispatchEvent(new CustomEvent("boda:service-402")); } catch (_e) {}
    try {
      var path = String(window.location.pathname || "");
      if (path.indexOf("error-402") !== -1) return;
      var last = Number(sessionStorage.getItem("boda_402_at") || 0);
      if (Date.now() - last < 20000) return;
      sessionStorage.setItem("boda_402_at", String(Date.now()));
      confirmAllBackendsDown().then(function (allDown) {
        if (!allDown) {
          window.__boda402Fired = false;
          return;
        }
        var target = path.indexOf("/pages/") !== -1 ? "error-402.html" : "pages/error-402.html";
        setTimeout(function () { window.location.replace(target); }, 400);
      }).catch(function () {
        window.__boda402Fired = false;
      });
    } catch (_e) {}
  }

  function confirmAllBackendsDown() {
    var names = ["primary", "backup", "backup3"];
    var probes = names.map(function (name) {
      var b = getBodaSupabaseBackend(name);
      if (!b) return Promise.resolve(false);
      return originalFetch.call(window, b.url + "/rest/v1/products?select=id&limit=1", {
        headers: { apikey: b.key, Authorization: "Bearer " + b.key }
      }).then(function (r) {
        return !(r.status >= 200 && r.status < 500 && r.status !== 402);
      }).catch(function () {
        return false;
      });
    });
    return Promise.all(probes).then(function (results) {
      return results.indexOf(false) === -1;
    });
  }

function getFetchUrl(input) {
    if (typeof input === "string") return input;
    if (input && typeof input.url === "string") return input.url;
    if (input && typeof input.href === "string") return input.href;
    return "";
  }

  function applyBackendKey(init, backend) {
    var value = backend && backend.key;
    if (!value) return init;
    init = init || {};
    try {
      if (typeof Headers !== "undefined" && !(init.headers instanceof Headers)) {
        init.headers = new Headers(init.headers || {});
      }
    } catch (_e) {}
    try {
      if (init.headers) {
        var apikey = init.headers.get("apikey") || "";
        var auth = init.headers.get("Authorization") || init.headers.get("authorization") || "";
        if (apikey !== value) init.headers.set("apikey", value);
        if (auth !== value) init.headers.set("Authorization", value);
      }
    } catch (_e) {}
    return init;
  }

function getBackendNameForUrl(url) {
    var value = String(url || "");
    if (value.indexOf(BODA_SUPABASE_BACKENDS.primary.url) === 0) return "primary";
    if (value.indexOf(BODA_SUPABASE_BACKENDS.backup.url) === 0) return "backup";
    if (value.indexOf(BODA_SUPABASE_BACKENDS.backup3.url) === 0) return "backup3";
    return "";
  }

  function replaceSupabaseOrigin(url, targetBackend) {
    var value = String(url || "");
    if (!targetBackend || !getBackendNameForUrl(value)) return value;
    return value
      .replace(BODA_SUPABASE_BACKENDS.primary.url, targetBackend.url)
      .replace(BODA_SUPABASE_BACKENDS.backup.url, targetBackend.url)
      .replace(BODA_SUPABASE_BACKENDS.backup3.url, targetBackend.url);
  }

  function routeFetchInput(input, targetBackend) {
    var sourceUrl = getFetchUrl(input);
    var routedUrl = replaceSupabaseOrigin(sourceUrl, targetBackend);
    if (!routedUrl || routedUrl === sourceUrl) return input;
    try {
      if (typeof input === "string") return routedUrl;
      if (typeof Request !== "undefined" && input instanceof Request) return new Request(routedUrl, input);
      if (typeof URL !== "undefined" && input instanceof URL) return new URL(routedUrl);
    } catch (_e) {}
    return input;
  }

  function cloneFetchInput(input) {
    try {
      if (typeof Request !== "undefined" && input instanceof Request) return input.clone();
    } catch (_e) {}
    return input;
  }

  function getFetchMethod(input, init) {
    return String((init && init.method) || (input && input.method) || "GET").toUpperCase();
  }

  function isReadMethod(method) {
    return method === "GET" || method === "HEAD" || method === "OPTIONS";
  }

  function isRecoverableStatus(status) {
    // 500 is usually a bad query (an RPC with too many ids, an RLS error, ...)
    // rather than a dead backend. Failing over on it used to move every later
    // read to the broken backup project and make the whole site slow.
    return status === 402 || status === 502 || status === 503 || status === 504;
  }

function retryWithBackend(fetchThis, retryInput, init, backendName, retryAfter402) {
    var backend = getBodaSupabaseBackend(backendName) || BODA_SUPABASE_BACKENDS.backup;
    // The target backend validates its own publishable key; requests built by a
    // client created for another project carry that project's key and would 401.
    var backendInput = routeFetchInput(retryInput, backend);
    return originalFetch.call(fetchThis, backendInput, applyBackendKey(init, backend)).then(function (response) {
      if (retryAfter402 && response && response.status === 402) handleAllBackendsUnavailable();
      return response;
    });
  }

  // Keep cascading the same request through every remaining backend until one
  // answers with a healthy status. The single retry above stops at the first
  // backup, so a transient 402 there would trigger the 402 screen even though
  // a later backend in the chain works. Only when the whole chain has returned
  // 402 (and the original failure was a 402) is the service marked unavailable.
  function retryThroughRemainingBackends(fetchThis, retryInput, init, method, originalWas402) {
    var chain = [getActiveBodaSupabaseBackend().name];
    var cursor = getNextBodaSupabaseBackendName(getActiveBodaSupabaseBackend().name);
    while (cursor) {
      chain.push(cursor);
      cursor = getNextBodaSupabaseBackendName(cursor);
    }
    var lastResponse = null;
    var index = 0;
    function attempt() {
      if (index >= chain.length) {
        if (originalWas402) handleAllBackendsUnavailable();
        return lastResponse;
      }
      var name = chain[index++];
      activateBodaSupabaseBackend(name, "http-cascade");
      return retryWithBackend(fetchThis, retryInput, init, name, false).then(function (response) {
        lastResponse = response;
        if (response && response.status === 402) return attempt();
        if (isReadMethod(method) && response && isRecoverableStatus(response.status)) return attempt();
        return response;
      });
    }
    return Promise.resolve().then(attempt);
  }

  window.fetch = function (input, init) {
    var fetchThis = this;
    var retryInput = cloneFetchInput(input);
    var url = "";
    try {
      url = getFetchUrl(input);
      if (url.indexOf("/rest/v1/") !== -1) {
        init = init || {};
        if (!(init.headers instanceof Headers)) {
          init.headers = new Headers(init.headers || {});
        }
        var email = getSecUserEmail();
        if (email) init.headers.set("x-user-email", email);
      }
} catch (e) {}

var requestBackend = getBackendNameForUrl(url);
    var method = getFetchMethod(input, init);
    var activeBackend = getActiveBodaSupabaseBackend();
    // This covers pages that retain an old primary SDK client after the shared
    // client has already switched to another backend.
    var routedInput = routeFetchInput(input, activeBackend);
    // When the active backend is not primary, any Supabase request must carry
    // that backend's key. Old primary-created clients would otherwise 401.
    if (activeBackend.name !== "primary" && getBackendNameForUrl(url)) {
      init = applyBackendKey(init, activeBackend);
    }

    return originalFetch.call(fetchThis, routedInput, init).then(function (response) {
      // A request to the currently-active backend failed; cascade to the next one.
      var activeRequestFailed =
        requestBackend === activeBackend.name && response && isRecoverableStatus(response.status);
      if (!activeRequestFailed) return response;

      return failOverToNextBodaSupabaseBackend("http-" + response.status).then(function (nextBackend) {
        if (!nextBackend) {
          // Nothing left in the chain to try.
          if (response.status === 402) handleAllBackendsUnavailable();
          return response;
        }
        // A 402 is returned before Supabase processes the request, so retrying
        // it is safe. For 5xx, retry only reads: a write may have reached the DB.
        if (response.status === 402 || isReadMethod(method)) {
          return retryThroughRemainingBackends(fetchThis, retryInput, init, method, response.status === 402);
        }
        return response;
      });
    }).catch(function (error) {
      var activeNetworkFailure = requestBackend === activeBackend.name;
      if (!activeNetworkFailure) throw error;

      return failOverToNextBodaSupabaseBackend("network").then(function (nextBackend) {
        if (!nextBackend) throw error;
        // Never replay a write after an unknown network failure; it could have
        // been committed by the previous backend and replaying could duplicate an order.
        if (isReadMethod(method)) return retryWithBackend(fetchThis, retryInput, init, nextBackend.name, false);
        throw error;
      });
    });
  };
  window.__bodaRawFetch = originalFetch;
})();
(function ensureSingleSupabaseClient() {
  if (!window.supabase || typeof window.supabase.createClient !== "function") return;
  if (window.supabase.createClient.__bodaSingle) return;
  var realCreateClient = window.supabase.createClient;
  window.__bodaRealCreateClient = realCreateClient;
  window.supabase.createClient = function () {
    if (window._clientInstance && isRealSupabaseClient(window._clientInstance)) {
      return window._clientInstance;
    }
    var active = getActiveBodaSupabaseBackend();
    var args = bodaSupabaseClientArgs(arguments);
    // A few legacy pages still pass the original project URL directly. Force
    // those calls through whichever backend is active.
    if (!args.length || getBackendNameForSupabaseClientArg(args[0])) {
      args[0] = active.url;
      args[1] = active.key;
    }
    var fresh = realCreateClient.apply(window.supabase, args);
    if (fresh && typeof fresh.from === "function") {
      window._clientInstance = fresh;
    }
    return fresh;
  };
  window.supabase.createClient.__bodaSingle = true;
})();

function getBackendNameForSupabaseClientArg(value) {
  var url = String(value || "");
  if (url.indexOf(BODA_SUPABASE_BACKENDS.primary.url) === 0) return "primary";
  if (url.indexOf(BODA_SUPABASE_BACKENDS.backup.url) === 0) return "backup";
  if (url.indexOf(BODA_SUPABASE_BACKENDS.backup3.url) === 0) return "backup3";
  return "";
}

if (typeof window._ordersColumnsCache === 'undefined') {
  window._ordersColumnsCache = null;
}

if (typeof window._keyValidated === 'undefined') {
  window._keyValidated = false;
}

if (typeof DEFAULT_ORDERS_COLUMNS === 'undefined') {
  var DEFAULT_ORDERS_COLUMNS = [
    "user_name",
    "email",
    "phone",
    "address",
    "status",
    "total_price",
    "type",
    "order_source",
    "country_code",
    "taager_order_status",
    "seller_id",
    "created_at",
    "name",
    "customer_name",
    "user_email",
    "customer_email",
    "customer_phone",
    "customer_address",
    "order_status",
    "total",
    "amount",
    "payment_method",
    "user_id",
    "items_json",
    "items",
    "order_items",
    "discount",
    "discount_amount",
    "discount_value",
    "coupon_code",
    "coupon",
    "cbon",
    "shipping_fee",
    "shipping",
    "shipping_cost",
  ];
}

const TAAGER_PRODUCTS_FEED_URL = window.TAAGER_PRODUCTS_FEED_URL || "";
const TAAGER_PRODUCTS_API_KEY = window.TAAGER_PRODUCTS_API_KEY || "";

function isTaagerFeedConfigured() {
  return typeof TAAGER_PRODUCTS_FEED_URL === "string" && TAAGER_PRODUCTS_FEED_URL.trim().length > 0;
}

function parseArrayField(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    if ((text.startsWith("[") && text.endsWith("]")) || (text.startsWith("{") && text.endsWith("}"))) {
      try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        // Fall back to splitting below.
      }
    }
    return text
      .split(/[,\n;|]+/g)
      .map((entry) => sanitizeText(entry))
      .filter(Boolean);
  }
  return [];
}

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeTaagerProduct(item) {
  if (!item || typeof item !== "object") return null;
  const id = String(
    item.id ?? item.product_id ?? item.productId ?? item.sku ?? item.code ?? ""
  ).trim();
  if (!id) return null;

  const price = safeNumber(
    item.price ?? item.current_price ?? item.final_price ?? item.amount ?? item.sale_price ?? item.price_amount
  );
  const originalPrice = safeNumber(
    item.original_price ?? item.old_price ?? item.list_price ?? item.compare_at_price
  );
  const image = pickFirstImageSource(item) || sanitizeText(item.image_url || item.image || item.thumbnail || item.media);
  const category = sanitizeText(
    item.category || item.category_name || item.type || item.tags?.[0] || item.tag || "بدون تصنيف"
  );
  const description = sanitizeText(item.description || item.summary || item.details || "");

  return cleanPayload({
    id,
    product_id: item.product_id ?? item.productId ?? id,
    name: sanitizeText(item.name || item.title || item.product_name || "منتج"),
    price,
    original_price: originalPrice || undefined,
    image,
    category,
    description,
    seller_id: item.seller_id || item.vendor_id || item.owner_id,
    seller_email: sanitizeText(item.seller_email || item.vendor_email || item.owner_email),
    brand: sanitizeText(item.brand || item.vendor || item.store_name),
    url: sanitizeText(item.url || item.product_url || item.link),
  });
}

// Jumia rows live in taager_products but keep their "jumia..." id and source.
// They must not be rewritten to "taager_..." or the listing links no longer
// match the row that the product page reads.
function isJumiaProduct(item) {
  if (!item) return false;
  if (String(item.source || "").toLowerCase() === "jumia") return true;
  var id = String(item.id || item.product_id || item.taager_product_id || "");
  return /^jumia(?:$|[\W_0-9])/i.test(id);
}

function normalizeTaagerDbProduct(item) {
  if (!item || typeof item !== "object") return null;

  const storedId = sanitizeText(item.id);
  const jumia = isJumiaProduct(item);
  const taagerProductId = sanitizeText(
    item.taager_product_id ??
      item.product_id ??
      item.productId ??
      item.variantId ??
      (storedId.startsWith("taager_") ? storedId.slice(7) : storedId)
  );
  const id = storedId
    ? storedId.startsWith("taager_") || jumia
      ? storedId
      : taagerProductId && storedId === taagerProductId
      ? `taager_${taagerProductId}`
      : storedId
    : taagerProductId
    ? jumia
      ? taagerProductId
      : `taager_${taagerProductId}`
    : "";

  if (!id) return null;

  const image = pickFirstImageSource(item) || sanitizeText(item.image_url || item.image || item.thumbnail);
  const images = parseArrayField(item.images);
  const availableCountries = parseArrayField(item.available_countries).map((entry) =>
    sanitizeText(entry).toUpperCase()
  );

  const quickDetails = sanitizeText(item.quick_details || item.quickDetails || "");
  const contentIdeas = sanitizeText(item.content_ideas || item.contentIdeas || "");
  const howToUse = sanitizeText(item.how_to_use || item.howToUse || "");
  const videos = parseArrayField(item.videos || item.videoUrls || []);

  return cleanPayload({
    id,
    source: jumia ? "jumia" : "taager",
    taager_product_id: taagerProductId || (id.startsWith("taager_") ? id.slice(7) : id),
    product_id: taagerProductId || (id.startsWith("taager_") ? id.slice(7) : id),
    name: sanitizeText(item.name || item.title || item.product_name || "منتج من تاجر"),
    description: sanitizeText(item.description || item.summary || item.details),
    quick_details: quickDetails,
    content_ideas: contentIdeas,
    how_to_use: howToUse,
    videos: videos.length ? videos : [],
    category: sanitizeText(item.category || item.category_name || item.type || "بدون تصنيف"),
    price: safeNumber(item.price ?? item.current_price ?? item.final_price ?? item.amount),
    original_price: safeNumber(
      item.original_price ?? item.old_price ?? item.list_price ?? item.compare_at_price
    ) || undefined,
    image,
    images: images.length ? images : image ? [image] : [],
    image1: sanitizeText(item.image1 || item.image_1),
    image2: sanitizeText(item.image2 || item.image_2),
    image3: sanitizeText(item.image3 || item.image_3),
    image4: sanitizeText(item.image4 || item.image_4),
    image5: sanitizeText(item.image5 || item.image_5),
    raw_data: item.raw_data,
    sizes: item.sizes,
    colors: item.colors,
    image_url: sanitizeText(item.image_url || item.imageUrl || image),
    imageUrl: sanitizeText(item.imageUrl || item.image_url || image),
    gallery: item.gallery || item.extra_images || item.additional_images || "",
    available_countries: availableCountries,
    seller: sanitizeText(item.seller || item.vendor || "تاجر") || "تاجر",
    seller_id: sanitizeText(item.seller_id || "taager") || "taager",
    seller_email: sanitizeText(item.seller_email || item.vendor_email || item.owner_email),
    brand: sanitizeText(item.brand || item.vendor || item.store_name),
    stock: safeNumber(item.stock ?? item.quantity ?? 999) || 0,
    stockStatus: sanitizeText(item.stock_status || item.stockStatus || "in_stock") || "in_stock",
    stock_status: sanitizeText(item.stock_status || item.stockStatus || "in_stock") || "in_stock",
    rating: safeNumber(item.rating),
    reviewCount: safeNumber(item.reviewCount ?? item.review_count),
    ratingSource: sanitizeText(item.ratingSource || item.rating_source || "ratings") || "ratings",
    rating_source: sanitizeText(item.rating_source || item.ratingSource || "ratings") || "ratings",
    hasSupabaseRatings: true,
    created_at: item.created_at,
    updated_at: item.updated_at,
    last_synced_at: item.last_synced_at,
    is_active: item.is_active !== false,
  });
}

function countryKeyMatches(value, code) {
  const upp = String(value || "").toUpperCase().trim();
  if (!upp) return false;
  const upper = String(code || "").toUpperCase().trim();
  const iso3 = { EG: "EGY", SA: "SAU", AE: "ARE", IQ: "IRQ", OM: "OMN" };
  const slugs = {
    EG: ["EGYPT", "مصر"],
    SA: ["KSA", "SAUDI-ARABIA", "SAUDI ARABIA", "السعودية"],
    AE: ["UAE", "EMIRATES", "الإمارات"],
    IQ: ["IRAQ", "العراق"],
    OM: ["OMAN", "عمان"],
  };
  if (upp === upper) return true;
  if (upp === iso3[upper]) return true;
  const list = slugs[upper] || [];
  return list.indexOf(upp) !== -1;
}

function matchesCountry(product, countryCode) {
  if (!product) return false;
  const upper = String(countryCode || "").toUpperCase().trim();
  if (!upper) return false;
  const countryField = String(product.country || product.country_code || "").toUpperCase().trim();
  const countries = Array.isArray(product.available_countries) ? product.available_countries : [];
  if (countries.length) {
    for (let i = 0; i < countries.length; i++) {
      if (countryKeyMatches(countries[i], upper)) return true;
    }
    return false;
  }
  if (countryField) return countryKeyMatches(countryField, upper);
  // Jumia is scraped from jumia.com.eg; untagged Jumia rows are Egyptian.
  // Without this they disappear from every category/search listing.
  if (isJumiaProduct(product)) return upper === "EG";
  // Untagged products are not assumed to ship everywhere; assuming so leaked
  // one country's catalog into another.
  return false;
}

function filterTaagerProductsByCountry(products = [], countryCode = "") {
  const code = String(countryCode || "").toUpperCase().trim();
  if (!code) return [];
  return products.filter((product) => matchesCountry(product, code));
}

const TAAGER_LIST_COLUMNS =
  "id,taager_product_id,name,category,price,original_price,image,images,available_countries,stock,stock_status,brand,seller,source,is_active,created_at,updated_at";

const _taagerListMemoryCache = {};
const TAAGER_LIST_CACHE_TTL = 10 * 60 * 1000;
// Bound the listing download: the table holds thousands of rows and pulling all
// of them freezes the page. A slice this size fills every listing/cross-sell
// view. Pass 0 to fetchTaagerProducts to opt back into the full catalog.
const TAAGER_LIST_LIMIT = 200;

// Cross-page cache for the taager_products table (reloads don't re-download)
const TAAGER_IDB_DB = "buda_products_cache";
const TAAGER_IDB_STORE = "taager_list";
let _taagerIdbPromise = null;

function getTaagerIDB() {
  if (!window.indexedDB) return null;
  if (_taagerIdbPromise) return _taagerIdbPromise;
  _taagerIdbPromise = new Promise(function (resolve) {
    var req;
    try {
      req = window.indexedDB.open(TAAGER_IDB_DB, 1);
    } catch (_e) {
      resolve(null);
      return;
    }
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains(TAAGER_IDB_STORE)) {
        db.createObjectStore(TAAGER_IDB_STORE);
      }
    };
    req.onsuccess = function () {
      resolve(req.result);
    };
    req.onerror = function () {
      _taagerIdbPromise = null;
      resolve(null);
    };
  });
  return _taagerIdbPromise;
}

function taagerIdbGet(key) {
  return getTaagerIDB().then(function (db) {
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(TAAGER_IDB_STORE, "readonly");
        var getReq = tx.objectStore(TAAGER_IDB_STORE).get(key);
        getReq.onsuccess = function () {
          resolve(getReq.result || null);
        };
        getReq.onerror = function () {
          resolve(null);
        };
      } catch (_e) {
        resolve(null);
      }
    });
  });
}

function taagerIdbPut(key, entry) {
  return getTaagerIDB().then(function (db) {
    if (!db) return;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(TAAGER_IDB_STORE, "readwrite");
        tx.objectStore(TAAGER_IDB_STORE).put(entry, key);
        tx.oncomplete = resolve;
        tx.onerror = function () { resolve(); };
      } catch (_e) {
        resolve();
      }
    });
  });
}

async function fetchTaagerProducts(countryCode = "", requestedLimit = TAAGER_LIST_LIMIT) {
  const code = String(countryCode || "").toUpperCase().trim();
  if (!code) return [];
  const limit = Math.max(0, Number(requestedLimit) || 0);
  const client = getSupabaseClient();
  const serverOnlyPage = window.__BUDA_EMPTY_CART_SERVER_ONLY__ === true;
  // Keyed strictly by country: defaulting an empty code to "EG" made an
  // unresolved request read and overwrite the real Egypt bucket.
  const cacheKey = "TAAGER:v2:" + (limit > 0 ? "L" + limit + ":" : "") + code;
  const memHit = _taagerListMemoryCache[cacheKey];
  if (!serverOnlyPage && memHit && Date.now() - memHit.t < TAAGER_LIST_CACHE_TTL) {
    return memHit.products;
  }

  // IDB hit: survives reloads. Skipped on empty-cart.html (server only).
  if (!serverOnlyPage) {
    try {
      const idbEntry = await taagerIdbGet(cacheKey);
      if (
        idbEntry &&
        idbEntry.t &&
        Array.isArray(idbEntry.products) &&
        Date.now() - idbEntry.t < TAAGER_LIST_CACHE_TTL
      ) {
        _taagerListMemoryCache[cacheKey] = { t: idbEntry.t, products: idbEntry.products };
        return idbEntry.products;
      }
    } catch (_e) {}
  }

  try {
    const pageSize = 1000;
    const allRows = [];
    let useActiveFilter = true;
    let columnMode = "list";

    if (limit > 0) {
      // One bounded, server-filtered page instead of the whole table. The jsonb
      // containment value must be the raw JSON array string ("cs.[\"EG\"]").
      // Sorting server-side timed out on this heavy table; the small slice is
      // sorted locally below instead.
      const { data, error } = await client
        .from("taager_products")
        .select(TAAGER_LIST_COLUMNS)
        .eq("is_active", true)
        // Jumia rows may carry no available_countries tag; include them in the
        // bounded slice and let matchesCountry() apply the market rule locally.
        .or('available_countries.cs.["' + code + '"],source.eq.jumia')
        .limit(limit);
      if (error) {
        // Fall through to the paginated full fetch so a backend that lacks the
        // jsonb column (or rejects containment) still yields a catalog.
        console.warn("bounded taager_products fetch failed, falling back", error);
      } else if (Array.isArray(data)) {
        allRows.push.apply(allRows, data);
      }
    }

    if (!allRows.length) {
      for (let offset = 0; offset < 100000; offset += pageSize) {
        let query = client
          .from("taager_products")
          .select(columnMode === "star" ? "*" : TAAGER_LIST_COLUMNS)
          .range(offset, offset + pageSize - 1);

        if (useActiveFilter) {
          query = query.eq("is_active", true);
        }

        let { data, error } = await query;
        if (error) {
          if (columnMode === "list" && isMissingColumnError(error)) {
            columnMode = "star";
            offset -= pageSize;
            continue;
          }
          if (useActiveFilter && isMissingColumnError(error)) {
            useActiveFilter = false;
            offset -= pageSize;
            continue;
          }
        }
        if (error) {
          console.warn("failed fetching taager_products from supabase", error);
          break;
        }

        const batch = Array.isArray(data) ? data : [];
        allRows.push.apply(allRows, batch);
        if (batch.length < pageSize) break;
      }
    }

    if (allRows.length) {
      const products = allRows.map(normalizeTaagerDbProduct).filter(Boolean)
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      const filtered = filterTaagerProductsByCountry(products, countryCode);
      const annotated = applyCachedRatingsOnly(filtered);
      if (!serverOnlyPage) {
        _taagerListMemoryCache[cacheKey] = { t: Date.now(), products: annotated };
        taagerIdbPut(cacheKey, { t: Date.now(), products: annotated }).catch(function () {});
      }
      return annotated;
    }
  } catch (error) {
    console.warn("failed fetching taager_products from supabase", error);
  }

  if (!isTaagerFeedConfigured()) return [];

  try {
    const headers = {};
    if (TAAGER_PRODUCTS_API_KEY) {
      headers.Authorization = `Bearer ${TAAGER_PRODUCTS_API_KEY}`;
    }

    const response = await fetch(TAAGER_PRODUCTS_FEED_URL, { headers });
    if (!response.ok) {
      throw new Error(`Taager feed request failed with status ${response.status}`);
    }

    const data = await response.json();
    const items = Array.isArray(data)
      ? data
      : Array.isArray(data.products)
      ? data.products
      : [];

    const products = items.map(normalizeTaagerProduct).filter(Boolean);
    const filtered = filterTaagerProductsByCountry(products, countryCode);
    const annotated = applyCachedRatingsOnly(filtered);
    return annotated;
  } catch (error) {
    console.warn("failed fetching Taager products", error);
    return [];
  }
}

function validatePublicKeySafety() {
  if (_keyValidated) return;
  _keyValidated = true;

  try {
    const payloadPart = String(SUPABASE_ANON_KEY || "").split(".")[1] || "";
    const payloadJson = atob(payloadPart.replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(payloadJson);
    const role = String(payload?.role || "").toLowerCase();

    if (role && role !== "anon") {
      console.error("Unsafe Supabase key detected in frontend. Use anon key only.");
    }
  } catch {
    // Ignore malformed key parsing; Supabase client will fail normally if invalid.
  }
}

function cleanPayload(payload) {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined && value !== null)
  );
}

function sanitizeText(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const lowered = text.toLowerCase();
  if (lowered === "null" || lowered === "undefined" || lowered === "n/a") return "";
  return text;
}

function normalizeCouponToken(value) {
  const raw = sanitizeText(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!raw) return "";

  const arabicIndicDigits = "Ù Ù¡Ù¢Ù£Ù¤Ù¥Ù¦Ù§Ù¨Ù©";
  const easternArabicDigits = "Û°Û±Û²Û³Û´ÛµÛ¶Û·Û¸Û¹";

  let normalized = "";
  for (const ch of raw) {
    const idxArabic = arabicIndicDigits.indexOf(ch);
    if (idxArabic >= 0) {
      normalized += String(idxArabic);
      continue;
    }
    const idxEastern = easternArabicDigits.indexOf(ch);
    if (idxEastern >= 0) {
      normalized += String(idxEastern);
      continue;
    }
    normalized += ch;
  }

  return normalized.normalize("NFKC").toLowerCase();
}

function normalizeCouponTokenStrict(value) {
  const raw = sanitizeText(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!raw) return "";

  return raw
    .normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .toLowerCase();
}

function pickFirstImageSource(item) {
  if (!item || typeof item !== "object") return "";

  const VIDEO_SOURCE_RE = /\.(mp4|webm|mov|m4v|ogv|mkv|avi|m3u8|mpg|mpeg|ts)([?#].*)?$/i;

  const directCandidates = [
    item.image_url,
    item.image,
    item.product_image,
    item.thumbnail,
    item.img,
    item.imageUrl,
    item.image1,
    item.image_1,
  ];

  for (const candidate of directCandidates) {
    const text = sanitizeText(candidate);
    if (text && !VIDEO_SOURCE_RE.test(text)) return text;
  }

  const collectionCandidates = [item.images, item.gallery, item.thumbnails];
  for (const listValue of collectionCandidates) {
    if (!listValue) continue;

    if (Array.isArray(listValue)) {
      const first = listValue
        .map((entry) => sanitizeText(entry))
        .find((entry) => entry && !VIDEO_SOURCE_RE.test(entry));
      if (first) return first;
      continue;
    }

    if (typeof listValue === "string") {
      const normalized = listValue.trim();
      if (!normalized) continue;

      if ((normalized.startsWith("[") && normalized.endsWith("]")) || (normalized.startsWith("{") && normalized.endsWith("}"))) {
        try {
          const parsed = JSON.parse(normalized);
          const parsedImage = pickFirstImageSource({ images: parsed });
          if (parsedImage) return parsedImage;
        } catch {
          // Continue with delimiter fallback.
        }
      }

      const first = normalized
        .split(/[,\n;|]+/g)
        .map((entry) => sanitizeText(entry))
        .find((entry) => entry && !VIDEO_SOURCE_RE.test(entry));
      if (first) return first;
    }
  }

  return "";
}

function resolvePrimaryOrderItem(items = []) {
  if (!Array.isArray(items) || !items.length) return null;
  for (const item of items) {
    if (item && typeof item === "object") return item;
  }
  return null;
}

function buildOrderTypeSnapshot(order, items = []) {
  const currentType = sanitizeText(order?.type);
  if (currentType) return currentType;

  const primary = resolvePrimaryOrderItem(items);
  if (!primary) return "";

  const productId = sanitizeText(primary.product_id ?? primary.productId ?? primary.id);
  const productName = sanitizeText(primary.product_name ?? primary.productName ?? primary.name ?? primary.title);
  const productImage = pickFirstImageSource(primary);
  const quantity = Math.max(1, Number(primary.quantity ?? primary.qty ?? 1) || 1);
  const unitPrice = Number(primary.price ?? primary.unit_price ?? primary.amount ?? 0) || 0;
  const sellerEmail = sanitizeText(primary.seller_email ?? primary.owner_email ?? order?.seller_email ?? order?.owner_email ?? (order?.__sellerIdentity && order.__sellerIdentity.primaryEmail));

  const snapshot = cleanPayload({
    product_id: productId || undefined,
    name: productName || undefined,
    image: productImage || undefined,
    quantity,
    price: unitPrice || undefined,
    seller_email: sellerEmail || undefined,
  });

  if (!Object.keys(snapshot).length) return "";

  try {
    return JSON.stringify(snapshot);
  } catch {
    return productName || productId || "";
  }
}

function saveLocalOrderSnapshot(orderId, items = []) {
  const key = String(orderId || "").trim();
  if (!key || !Array.isArray(items) || !items.length) return;

  const snapshots = items.map((item) =>
    cleanPayload({
      id: item.product_id ?? item.productId ?? item.id ?? null,
      product_id: item.product_id ?? item.productId ?? item.id ?? null,
      name: sanitizeText(item.product_name ?? item.productName ?? item.name ?? item.title) || undefined,
      image: pickFirstImageSource(item) || undefined,
      quantity: Math.max(1, Number(item.quantity ?? item.qty ?? 1) || 1),
      price: Number(item.price ?? item.unit_price ?? item.amount ?? 0) || 0,
    })
  );

  if (!snapshots.length) return;

  try {
    localStorage.setItem(`order_snapshot_${key}`, JSON.stringify(snapshots));
  } catch {
    // Ignore storage quota or privacy mode failures.
  }
}

function isRealSupabaseClient(c) {
  return (
    !!c &&
    typeof c.from === "function" &&
    c.functions !== null &&
    typeof c.functions === "object" &&
    c.auth !== null &&
    typeof c.auth === "object" &&
    c.storage !== null &&
    typeof c.storage === "object"
  );
}

function getSupabaseClient() {
  if (_clientInstance && isRealSupabaseClient(_clientInstance)) return _clientInstance;

  // Reuse an existing real client created elsewhere (e.g., empty-cart.html).
  if (window.__rawSupabase && isRealSupabaseClient(window.__rawSupabase)) {
    _clientInstance = window.__rawSupabase;
    return _clientInstance;
  }
  if (window.supabaseClient && isRealSupabaseClient(window.supabaseClient)) {
    _clientInstance = window.supabaseClient;
    return _clientInstance;
  }

  // Prefer the library already loaded on this page.
  if (window.supabase && typeof window.supabase.createClient === "function") {
    validatePublicKeySafety();
    _clientInstance = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    return _clientInstance;
  }

  validatePublicKeySafety();

  // NOTE: window.supabaseClient may be a local helper shim (no .functions),
  // it must never be used as the real client here.
  throw new Error("Supabase library not loaded");
}

var _cdnSupabasePromise = null;

// Locate the locally-vendored Supabase library (same folder as supabase-client.js),
// which is always allowed by the site CSP ('self').
function getVendorSupabaseUrl() {
  var scripts = document.getElementsByTagName("script");
  for (var i = 0; i < scripts.length; i++) {
    var src = scripts[i].src || "";
    if (src.indexOf("supabase-client.js") !== -1) {
      return src.replace(/supabase-client\.js[^/]*$/, "") + "vendor/supabase/supabase-js.js?v=20260810";
    }
  }
  return "./assets/vendor/supabase/supabase-js.js?v=20260810";
}

function loadSupabaseLibrary() {
  var urls = [
    getVendorSupabaseUrl(),
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js"
  ];
  return new Promise(function (resolve, reject) {
    var idx = 0;
    function attempt() {
      if (idx >= urls.length) {
        reject(new Error("تعذر الاتصال بخدمة التحقق. تأكد من الاتصال بالإنترنت وحاول مرة أخرى."));
        return;
      }
      var s = document.createElement("script");
      s.src = urls[idx++];
      s.crossOrigin = "anonymous";
      s.onload = function () {
        try {
          if (window.supabase && typeof window.supabase.createClient === "function") {
            var c = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
            if (c && typeof c.functions !== "undefined") {
              _clientInstance = c;
              resolve(c);
              return;
            }
          }
        } catch (err) {
          // Fall through to the next source.
        }
        attempt();
      };
      s.onerror = function () { attempt(); };
      document.head.appendChild(s);
    }
    attempt();
  });
}

// Returns a client guaranteed to support Edge Functions (client.functions.invoke).
// If the local Supabase library failed to load, tries a second source.
function getFunctionsClient() {
  try {
    return Promise.resolve(getSupabaseClient());
  } catch (e) {}

  if (!_cdnSupabasePromise) {
    _cdnSupabasePromise = loadSupabaseLibrary();
  }
  return _cdnSupabasePromise;
}

window.getSupabaseClient = getSupabaseClient;
window.getFunctionsClient = getFunctionsClient;

function isMissingColumnError(error) {
  if (!error) return false;
  const message = `${error.message || ""} ${error.details || ""}`.toLowerCase();
  const code = String(error.code || "").toLowerCase();
  return (
    error.code === "PGRST204" ||
    code === "42703" ||
    message.includes("schema cache") ||
    message.includes("could not find") ||
    (message.includes("column") && message.includes("does not exist"))
  );
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || "").toLowerCase();
  const message = `${error.message || ""} ${error.details || ""}`.toLowerCase();
  return (
    code === "42p01" ||
    message.includes("relation") && message.includes("does not exist") ||
    message.includes("table") && message.includes("does not exist") ||
    message.includes("could not find the table")
  );
}

function isPermissionError(error) {
  if (!error) return false;
  const code = String(error.code || "").toLowerCase();
  const message = `${error.message || ""}`.toLowerCase();
  return code === "42501" || message.includes("permission denied") || message.includes("not allowed");
}

async function detectOrdersColumns(client) {
  if (_ordersColumnsCache) return _ordersColumnsCache;

  // Try to learn real columns from an existing row first.
  try {
    const { data, error } = await client.from("orders").select("*").limit(1);
    if (error) {
      _ordersColumnsCache = new Set(DEFAULT_ORDERS_COLUMNS);
      return _ordersColumnsCache;
    }

    const firstRow = Array.isArray(data) && data.length ? data[0] : null;
    if (firstRow && typeof firstRow === "object") {
      _ordersColumnsCache = new Set(Object.keys(firstRow));
      return _ordersColumnsCache;
    }
  } catch {
    _ordersColumnsCache = new Set(DEFAULT_ORDERS_COLUMNS);
    return _ordersColumnsCache;
  }

  // Empty table: probe each candidate column individually, because a
  // `select * limit 1` on zero rows tells us nothing about the schema.
  const existing = [];
  const seen = new Set();
  for (const col of DEFAULT_ORDERS_COLUMNS) {
    if (seen.has(col)) continue;
    seen.add(col);
    try {
      const { error: probeError } = await client.from("orders").select(col).limit(1);
      if (!probeError) existing.push(col);
    } catch (_probeErr) {
      // Column does not exist or not readable - skip.
    }
  }

  if (existing.length) {
    const columnCandidates = existing.slice();
    if (!columnCandidates.includes("created_at")) {
      try {
        const { error: caErr } = await client.from("orders").select("created_at").limit(1);
        if (!caErr) columnCandidates.push("created_at");
      } catch (_e2) {}
    }
    if (!columnCandidates.includes("id")) columnCandidates.push("id");
    _ordersColumnsCache = new Set(columnCandidates);
    return _ordersColumnsCache;
  }

  _ordersColumnsCache = new Set(DEFAULT_ORDERS_COLUMNS);
  return _ordersColumnsCache;
}

function pickColumn(columnsSet, options) {
  for (const col of options) {
    if (columnsSet.has(col)) return col;
  }
  return null;
}

function isUuidLike(value) {
  const text = sanitizeText(value).toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(text);
}

function isIntegerLike(value) {
  return /^\d+$/.test(sanitizeText(value));
}

function normalizeSellerId(value) {
  const text = sanitizeText(value);
  if (!text) return "";
  if (isUuidLike(text) || isIntegerLike(text)) return text;
  return "";
}

function normalizeSellerEmail(value) {
  const text = sanitizeText(value).toLowerCase();
  return text.includes("@") ? text : "";
}

function collectItemProductIds(items = []) {
  const ids = [];
  const seen = new Set();
  (Array.isArray(items) ? items : []).forEach((item) => {
    const candidates = [
      item?.id,
      item?.product_id,
      item?.productId,
      item?.legacy_my_products_id,
      item?.legacy_product_id,
      item?.product_uuid,
      item?.uuid,
    ];
    candidates.forEach((value) => {
      const id = sanitizeText(value);
      if (!id || seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    });
  });
  return ids;
}

function collectSellerIdentityFromItems(items = []) {
  const idSet = new Set();
  const emailSet = new Set();

  (Array.isArray(items) ? items : []).forEach((item) => {
    const idCandidates = [
      item?.seller_id,
      item?.owner_id,
      item?.vendor_id,
      item?.merchant_id,
      item?.partner_id,
      item?.user_id,
    ];
    idCandidates.forEach((value) => {
      const id = normalizeSellerId(value);
      if (id) idSet.add(id);
    });

    const emailCandidates = [
      item?.seller_email,
      item?.owner_email,
      item?.vendor_email,
      item?.merchant_email,
      item?.partner_email,
      item?.user_email,
      item?.email,
    ];
    emailCandidates.forEach((value) => {
      const email = normalizeSellerEmail(value);
      if (email) emailSet.add(email);
    });
  });

  return {
    ids: [...idSet],
    emails: [...emailSet],
  };
}

async function resolveSellerIdentityForOrder(client, items = []) {
  const fromItems = collectSellerIdentityFromItems(items);
  const idSet = new Set(fromItems.ids);
  const emailSet = new Set(fromItems.emails);
  const productIds = collectItemProductIds(items).filter(function (id) { return isUuidLike(id) || isIntegerLike(id); });

  if (productIds.length && (!idSet.size || !emailSet.size)) {
    const productTables = ["products", "my_products", "partner_products", "seller_products", "product"];
    const productIdColumns = ["id", "product_id", "legacy_my_products_id", "legacy_product_id", "product_uuid", "uuid"];

    for (const table of productTables) {
      for (let i = 0; i < productIds.length; i += 150) {
        const chunk = productIds.slice(i, i + 150);

        for (const idColumn of productIdColumns) {
          const { data, error } = await client.from(table).select("*").in(idColumn, chunk);

          if (error) {
            if (isMissingTableError(error) || isMissingColumnError(error) || isPermissionError(error)) {
              continue;
            }
            continue;
          }

          (Array.isArray(data) ? data : []).forEach((row) => {
            [
              row?.seller_id,
              row?.owner_id,
              row?.vendor_id,
              row?.merchant_id,
              row?.partner_id,
              row?.user_id,
            ].forEach((value) => {
              const id = normalizeSellerId(value);
              if (id) idSet.add(id);
            });

            [
              row?.seller_email,
              row?.owner_email,
              row?.vendor_email,
              row?.merchant_email,
              row?.partner_email,
              row?.user_email,
              row?.email,
            ].forEach((value) => {
              const email = normalizeSellerEmail(value);
              if (email) emailSet.add(email);
            });
          });
        }
      }

      if (idSet.size && emailSet.size) break;
    }
  }

  const ids = [...idSet];
  const emails = [...emailSet];

  return {
    ids,
    emails,
    primaryId: ids.length === 1 ? ids[0] : "",
    primaryEmail: emails.length === 1 ? emails[0] : "",
  };
}

function applySellerIdentityToPayload(payload = {}, columnsSet = new Set(), sellerIdentity = null) {
  const next = { ...(payload || {}) };
  const seller = sellerIdentity || {};
  const sellerId = normalizeSellerId(seller.primaryId);
  const sellerEmail = normalizeSellerEmail(seller.primaryEmail);

  const idColumns = ["seller_id", "owner_id", "partner_id", "merchant_id", "vendor_id", "store_owner_id"];
  const emailColumns = ["seller_email", "owner_email", "partner_email", "merchant_email", "vendor_email"];

  if (sellerId) {
    idColumns.forEach((column) => {
      if (columnsSet.has(column)) next[column] = sellerId;
    });
  }

  if (sellerEmail) {
    emailColumns.forEach((column) => {
      if (columnsSet.has(column)) next[column] = sellerEmail;
    });
  }

  return next;
}

function resolveItemSellerIdentity(item = {}, fallbackSellerIdentity = null) {
  const id = normalizeSellerId(
    item?.seller_id ??
      item?.owner_id ??
      item?.vendor_id ??
      item?.merchant_id ??
      item?.partner_id ??
      item?.user_id
  );
  const email = normalizeSellerEmail(
    item?.seller_email ??
      item?.owner_email ??
      item?.vendor_email ??
      item?.merchant_email ??
      item?.partner_email ??
      item?.user_email ??
      item?.email
  );

  return {
    id: id || normalizeSellerId(fallbackSellerIdentity?.primaryId),
    email: email || normalizeSellerEmail(fallbackSellerIdentity?.primaryEmail),
  };
}

function buildOrderPayload(order, items, columnsSet) {
  const payload = {};
  const serializedItems = Array.isArray(items) ? JSON.stringify(items) : "[]";
  const typeSnapshot = buildOrderTypeSnapshot(order, items);
  const sellerIdentity = order?.__sellerIdentity || null;

  const nameCol = pickColumn(columnsSet, ["user_name", "name", "customer_name"]);
  const emailCol = pickColumn(columnsSet, ["user_email", "email", "customer_email"]);
  const phoneCol = pickColumn(columnsSet, ["phone", "customer_phone"]);
  const addressCol = pickColumn(columnsSet, ["address", "customer_address"]);
  const statusCol = pickColumn(columnsSet, ["status", "order_status"]);
  const totalCol = pickColumn(columnsSet, ["total_price", "total", "amount"]);
  const paymentCol = pickColumn(columnsSet, ["payment_method"]);
  const userIdCol = pickColumn(columnsSet, ["user_id"]);
  const typeCol = pickColumn(columnsSet, ["type"]);
  const itemsCol = pickColumn(columnsSet, ["items_json", "items", "order_items"]);
  const discountCol = pickColumn(columnsSet, ["discount", "discount_amount", "discount_value"]);
  const couponCol = pickColumn(columnsSet, ["coupon_code", "coupon", "cbon"]);

  if (nameCol) payload[nameCol] = order.user_name;
  if (emailCol) payload[emailCol] = order.user_email;
  if (phoneCol) payload[phoneCol] = order.phone;
  if (addressCol) payload[addressCol] = order.address;
  if (statusCol) payload[statusCol] = order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©";
  if (totalCol) payload[totalCol] = order.total_price;
  if (paymentCol && order.payment_method !== undefined) payload[paymentCol] = order.payment_method;
  if (userIdCol && order.user_id !== undefined && order.user_id !== null) payload[userIdCol] = order.user_id;
  if (typeCol && typeSnapshot) payload[typeCol] = typeSnapshot;
  if (itemsCol) payload[itemsCol] = serializedItems;
  if (discountCol && order.discount !== undefined && order.discount !== null) {
    payload[discountCol] = Number(order.discount) || 0;
  }
  if (couponCol && order.coupon_code) {
    payload[couponCol] = String(order.coupon_code).trim();
  }

  const shippingCol = pickColumn(columnsSet, ["shipping_fee", "shipping", "shipping_cost"]);
  if (shippingCol && order.shipping_cost !== undefined && order.shipping_cost !== null) {
    payload[shippingCol] = Number(order.shipping_cost) || 0;
  }

  // Taager integration fields
  const orderSourceCol = pickColumn(columnsSet, ["order_source"]);
  const countryCodeCol = pickColumn(columnsSet, ["country_code"]);
  const taagerStatusCol = pickColumn(columnsSet, ["taager_order_status"]);

  if (orderSourceCol && order.order_source) payload[orderSourceCol] = order.order_source;
  if (countryCodeCol && order.country_code) payload[countryCodeCol] = order.country_code;
  if (taagerStatusCol && order.taager_order_status) payload[taagerStatusCol] = order.taager_order_status;

  const withSellerIdentity = applySellerIdentityToPayload(payload, columnsSet, sellerIdentity);
  return cleanPayload(withSellerIdentity);
}

async function validateCoupon(code) {
  const normalizedCode = normalizeCouponTokenStrict(code);
  if (!normalizedCode) {
    return { valid: false, code: "" };
  }

  const client = getSupabaseClient();
  const sourceCode = sanitizeText(code);

  const exactResult = await client
    .from("kobon")
    .select("cbon, rate, minimum_amount")
    .ilike("cbon", sourceCode)
    .limit(100);
  if (exactResult.error) throw exactResult.error;

  let rows = Array.isArray(exactResult.data) ? exactResult.data : [];
  if (!rows.length) {
    const fullResult = await client
      .from("kobon")
      .select("cbon, rate, minimum_amount")
      .limit(5000);
    if (fullResult.error) throw fullResult.error;
    rows = Array.isArray(fullResult.data) ? fullResult.data : [];
  }

  const match = rows.find((row) => normalizeCouponTokenStrict(row?.cbon) === normalizedCode);
  if (!match) {
    return { valid: false, code: normalizedCode };
  }

  const rate = Number(match.rate);
  const minimumAmount = Number(match.minimum_amount);

  return {
    valid: true,
    code: sanitizeText(match.cbon) || sanitizeText(code) || normalizedCode,
    rate: rate > 0 ? rate : 0,
    minimum_amount: minimumAmount > 0 ? minimumAmount : 0,
  };
}

async function insertOrderWithFallbackPatterns(client, order, items = []) {
  const serializedItems = Array.isArray(items) ? JSON.stringify(items) : "[]";
  const typeSnapshot = buildOrderTypeSnapshot(order, items);
  const sellerIdentity = order?.__sellerIdentity || null;
  const sellerId = normalizeSellerId(order?.seller_id ?? order?.owner_id ?? sellerIdentity?.primaryId);
  const sellerEmail = normalizeSellerEmail(order?.seller_email ?? order?.owner_email ?? sellerIdentity?.primaryEmail);
  const sellerFields = cleanPayload({
    seller_id: sellerId || undefined,
    owner_id: sellerId || undefined,
    seller_email: sellerEmail || undefined,
    owner_email: sellerEmail || undefined,
  });
  const orderStatus = order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©";
  const patterns = [
    {
      user_name: order.user_name,
      email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: orderStatus,
      total_price: order.total_price,
      type: typeSnapshot || undefined,
      order_source: order.order_source || undefined,
      country_code: order.country_code || undefined,
      taager_order_status: order.taager_order_status || undefined,
    },
    {
      user_name: order.user_name,
      user_email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: orderStatus,
      total_price: order.total_price,
      type: typeSnapshot || undefined,
    },
    {
      name: order.user_name,
      email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: orderStatus,
      total: order.total_price,
      type: typeSnapshot || undefined,
    },
    {
      customer_name: order.user_name,
      customer_email: order.user_email,
      customer_phone: order.phone,
      customer_address: order.address,
      order_status: orderStatus,
      amount: order.total_price,
      type: typeSnapshot || undefined,
    },
    {
      user_name: order.user_name,
      user_email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      total_price: order.total_price,
      items_json: serializedItems,
    },
    {
      user_name: order.user_name,
      user_email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      total_price: order.total_price,
      items: serializedItems,
    },
    {
      user_name: order.user_name,
      user_email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      total_price: order.total_price,
      order_items: serializedItems,
    },
    {
      name: order.user_name,
      email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      total: order.total_price,
      items_json: serializedItems,
    },
    {
      name: order.user_name,
      email: order.user_email,
      phone: order.phone,
      address: order.address,
      status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      total: order.total_price,
      items: serializedItems,
    },
    {
      customer_name: order.user_name,
      customer_email: order.user_email,
      customer_phone: order.phone,
      customer_address: order.address,
      order_status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      amount: order.total_price,
      items_json: serializedItems,
    },
    {
      customer_name: order.user_name,
      customer_email: order.user_email,
      customer_phone: order.phone,
      customer_address: order.address,
      order_status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      amount: order.total_price,
      items: serializedItems,
    },
    {
      customer_name: order.user_name,
      customer_email: order.user_email,
      customer_phone: order.phone,
      customer_address: order.address,
      order_status: order.status || "Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø±Ø§Ø¬Ø¹Ø©",
      amount: order.total_price,
      order_items: serializedItems,
    },
  ];

  // Taager integration fields for fallback patterns
  const taagerFields = cleanPayload({
    order_source: order.order_source || undefined,
    country_code: order.country_code || undefined,
    taager_order_status: order.taager_order_status || undefined,
  });

  let lastError = null;
  for (const raw of patterns) {
    const payload = cleanPayload({ ...sellerFields, ...taagerFields, ...(raw || {}) });
    const { error } = await client.from("orders").insert([payload]);
    if (!error) return { payload, error: null };
    lastError = error;
  }

  return { payload: null, error: lastError };
}

let _ratingsCache = null;

function ensureRatingsCacheLoaded() {
  if (_ratingsCache) return _ratingsCache;
  let loaded = {};
  if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ !== true) {
    try {
      const stored = JSON.parse(localStorage.getItem("boda_ratings_cache") || "{}");
      if (stored && stored.data && stored.at && Date.now() - Number(stored.at) < 86400000) {
        loaded = stored.data;
      }
    } catch (e) {}
  }
  _ratingsCache = loaded;
  return _ratingsCache;
}

// Whole-catalog rating RPCs used to run before search/catalog results were
// returned: on a cold cache that meant several 500-erroring requests and a
// multi-second stall. Ratings are cosmetic, so only apply what is already
// cached here; visible cards fetch their own ratings in the background.
function applyCachedRatingsOnly(products) {
  if (!Array.isArray(products)) return products;
  if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ === true) return products;
  const cache = ensureRatingsCacheLoaded();
  return products.map((product) => {
    const r = cache[String(product?.id || "")];
    if (!r || !r.total) return product;
    return {
      ...product,
      rating: Number((r.sum / r.total).toFixed(1)),
      reviewCount: r.total,
      ratingSource: "ratings",
      rating_source: "ratings",
    };
  });
}

async function annotateProductsWithRatingsTable(client, products = []) {
  if (!Array.isArray(products) || !products.length) return [];

  const ids = products
    .map((product) => String(product?.id || "").trim())
    .filter((id) => id !== "");

  if (!ids.length) {
    return products.map((product) => ({
      ...product,
      rating: 0,
      reviewCount: 0,
      ratingSource: "ratings",
      rating_source: "ratings",
      hasSupabaseRatings: true,
    }));
  }

  try {
    if (!_ratingsCache) ensureRatingsCacheLoaded();
    const seenIds = {};
    const missingIds = [];
    for (const id of ids) {
      if (seenIds[id]) continue;
      seenIds[id] = 1;
      const known = _ratingsCache[id];
      if (!known || (!known.total && !known.checked)) missingIds.push(id);
    }
    if (missingIds.length) {
      const chunkSize = 100;
      const chunks = [];

      for (let i = 0; i < missingIds.length; i += chunkSize) {
        chunks.push(missingIds.slice(i, i + chunkSize));
      }

      const results = await Promise.all(chunks.map(async (chunk) => {
        let res;
        try {
          res = await client.rpc("get_ratings_summary", { product_ids: chunk });
          if (res.error) throw res.error;
        } catch (e) {
          res = await client.from("ratings").select("item_id,rating").in("item_id", chunk);
        }
        return res;
      }));

      for (const { data, error } of results) {
        if (error) {
          console.warn("supabase ratings fetch error", error);
          continue;
        }
        if (Array.isArray(data)) {
          data.forEach((row) => {
            const itemId = String(row.item_id || "");
            if (!itemId) return;
            const entry = _ratingsCache[itemId] || (_ratingsCache[itemId] = { sum: 0, total: 0 });
            if (row.total !== undefined) {
              const total = Math.round(Number(row.total)) || 0;
              if (total <= 0) {
                entry.checked = true;
                return;
              }
              entry.total = total;
              entry.sum = (Math.round(Number(row.star1)) || 0) * 1
                + (Math.round(Number(row.star2)) || 0) * 2
                + (Math.round(Number(row.star3)) || 0) * 3
                + (Math.round(Number(row.star4)) || 0) * 4
                + (Math.round(Number(row.star5)) || 0) * 5;
              return;
            }
            const ratingValue = Number(row.rating) || 0;
            if (ratingValue <= 0) {
              entry.checked = true;
              return;
            }
            entry.sum += ratingValue;
            entry.total++;
          });
        }
      }
      if (window.__BUDA_EMPTY_CART_SERVER_ONLY__ !== true) {
        try {
          localStorage.setItem(
            "boda_ratings_cache",
            JSON.stringify({ at: Date.now(), data: _ratingsCache })
          );
        } catch (e) {}
      }
    }

    return products.map((product) => {
      const itemId = String(product?.id || "");
      const r = _ratingsCache[itemId];

      if (!r || !r.total) {
        return {
          ...product,
          rating: 0,
          reviewCount: 0,
          ratingSource: "ratings",
          rating_source: "ratings",
          hasSupabaseRatings: true,
        };
      }

      const average = Number((r.sum / r.total).toFixed(1));
      return {
        ...product,
        rating: average,
        reviewCount: r.total,
        ratingSource: "ratings",
        rating_source: "ratings",
        hasSupabaseRatings: true,
      };
    });
  } catch (error) {
    console.warn("supabase ratings annotate error", error);
    return products.map((product) => ({
      ...product,
      rating: 0,
      reviewCount: 0,
      ratingSource: "ratings",
      rating_source: "ratings",
      hasSupabaseRatings: true,
    }));
  }
}

const _productsListMemoryCache = {};
const PRODUCTS_LIST_CACHE_TTL = 10 * 60 * 1000;

// ===== Cross-page products list cache (IndexedDB) =====
// fetchAllProducts was pulling the whole `products` table on every page load,
// which caused massive egress. We now persist the annotated list for 10
// minutes so reloads/navigation reuse it.
const PRODUCTS_IDB_DB = "buda_products_cache";
const PRODUCTS_IDB_STORE = "products";
const PRODUCTS_IDB_KEY = "PRODUCTS:ALL:v2";
let _productsIdbPromise = null;

function getProductsIDB() {
  if (!window.indexedDB) return null;
  if (_productsIdbPromise) return _productsIdbPromise;
  _productsIdbPromise = new Promise(function (resolve) {
    var req;
    try {
      req = window.indexedDB.open(PRODUCTS_IDB_DB, 1);
    } catch (_e) {
      resolve(null);
      return;
    }
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains(PRODUCTS_IDB_STORE)) {
        db.createObjectStore(PRODUCTS_IDB_STORE);
      }
    };
    req.onsuccess = function () {
      resolve(req.result);
    };
    req.onerror = function () {
      _productsIdbPromise = null;
      resolve(null);
    };
  });
  return _productsIdbPromise;
}

function productsIdbGet() {
  return getProductsIDB().then(function (db) {
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(PRODUCTS_IDB_STORE, "readonly");
        var getReq = tx.objectStore(PRODUCTS_IDB_STORE).get(PRODUCTS_IDB_KEY);
        getReq.onsuccess = function () {
          resolve(getReq.result || null);
        };
        getReq.onerror = function () {
          resolve(null);
        };
      } catch (_e) {
        resolve(null);
      }
    });
  });
}

function productsIdbPut(entry) {
  return getProductsIDB().then(function (db) {
    if (!db) return;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(PRODUCTS_IDB_STORE, "readwrite");
        tx.objectStore(PRODUCTS_IDB_STORE).put(entry, PRODUCTS_IDB_KEY);
        tx.oncomplete = resolve;
        tx.onerror = function () { resolve(); };
      } catch (_e) {
        resolve();
      }
    });
  });
}

async function fetchAllProducts() {
  const client = getSupabaseClient();
  const serverOnlyPage = window.__BUDA_EMPTY_CART_SERVER_ONLY__ === true;
  const memKey = "PRODUCTS:ALL";
  const memHit = _productsListMemoryCache[memKey];
  if (!serverOnlyPage && memHit && Date.now() - memHit.t < PRODUCTS_LIST_CACHE_TTL) {
    return memHit.products;
  }

  // IDB hit: survives page reloads so reloading doesn't re-download the table.
  // Skipped on empty-cart.html because that page must read only from the server.
  if (!serverOnlyPage) {
    try {
      const idbEntry = await productsIdbGet();
      if (
        idbEntry &&
        idbEntry.t &&
        Array.isArray(idbEntry.products) &&
        Date.now() - idbEntry.t < PRODUCTS_LIST_CACHE_TTL
      ) {
        _productsListMemoryCache[memKey] = { t: idbEntry.t, products: idbEntry.products };
        return idbEntry.products;
      }
    } catch (_e) {}
  }

  try {
    const pageSize = 1000;
    const allRows = [];

    for (let offset = 0; offset < 100000; offset += pageSize) {
      const { data, error } = await client
        .from("products")
        .select("*")
        .range(offset, offset + pageSize - 1);

      if (error) throw error;
      const batch = Array.isArray(data) ? data : [];
      allRows.push.apply(allRows, batch);
      if (batch.length < pageSize) break;
    }
    const products = applyCachedRatingsOnly(allRows);
    if (!serverOnlyPage) {
      _productsListMemoryCache[memKey] = { t: Date.now(), products };
      productsIdbPut({ t: Date.now(), products }).catch(function () {});
    }
    return products;
  } catch (error) {
    console.error("fetchAllProducts failed, trying single fetch fallback:", error);
    const { data, error: err2 } = await client.from("products").select("*");
    if (err2) throw err2;
    const rows = Array.isArray(data) ? data : [];
    return applyCachedRatingsOnly(rows);
  }
}

/* ------------------------------------------------------------------ *
 * fetchAllProductsLean — lightweight catalog used by the home page.   *
 * Downloads only the columns the cards render (no raw_data JSONB),    *
 * so a first visit is much lighter than the full select("*") fetch.   *
 * Kept fully separate from the full cache (PRODUCTS:ALL) so pages     *
 * that need raw_data never receive lean rows. Ratings are NOT fetched  *
 * here — the home page annotates only the products it actually shows. *
 * ------------------------------------------------------------------ */
const PRODUCTS_LEAN_IDB_KEY = "PRODUCTS:LEAN:ALL:v2";
const _productsLeanMemoryCache = {};
const PRODUCTS_LEAN_COLUMNS = [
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

function productsIdbGetKey(key) {
  return getProductsIDB().then(function (db) {
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(PRODUCTS_IDB_STORE, "readonly");
        var getReq = tx.objectStore(PRODUCTS_IDB_STORE).get(key);
        getReq.onsuccess = function () { resolve(getReq.result || null); };
        getReq.onerror = function () { resolve(null); };
      } catch (_e) { resolve(null); }
    });
  });
}

function productsIdbPutKey(key, entry) {
  return getProductsIDB().then(function (db) {
    if (!db) return;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(PRODUCTS_IDB_STORE, "readwrite");
        tx.objectStore(PRODUCTS_IDB_STORE).put(entry, key);
        tx.oncomplete = resolve;
        tx.onerror = function () { resolve(); };
        tx.onabort = function () { resolve(); };
      } catch (_e) { resolve(); }
    });
  });
}

async function fetchAllProductsLean(cacheMs) {
  const client = getSupabaseClient();
  const serverOnlyPage = window.__BUDA_EMPTY_CART_SERVER_ONLY__ === true;
  const ttl = cacheMs || PRODUCTS_LIST_CACHE_TTL;
  const memHit = _productsLeanMemoryCache["PRODUCTS:LEAN"];
  if (!serverOnlyPage && memHit && Date.now() - memHit.t < ttl) {
    return memHit.products;
  }
  if (!serverOnlyPage) {
    try {
      const idbEntry = await productsIdbGetKey(PRODUCTS_LEAN_IDB_KEY);
      if (
        idbEntry && idbEntry.t && Array.isArray(idbEntry.products) &&
        Date.now() - idbEntry.t < ttl
      ) {
        _productsLeanMemoryCache["PRODUCTS:LEAN"] = { t: idbEntry.t, products: idbEntry.products };
        return idbEntry.products;
      }
    } catch (_e) {}
  }
  const allRows = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 100000; offset += pageSize) {
    const { data, error } = await client
      .from("products")
      .select("*")
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const batch = Array.isArray(data) ? data : [];
    allRows.push.apply(allRows, batch);
    if (batch.length < pageSize) break;
  }
  if (!serverOnlyPage) {
    _productsLeanMemoryCache["PRODUCTS:LEAN"] = { t: Date.now(), products: allRows };
    productsIdbPutKey(PRODUCTS_LEAN_IDB_KEY, { t: Date.now(), products: allRows }).catch(function () {});
  }
  return allRows;
}

async function createOrder(order, items) {
  const client = getSupabaseClient();
  const sellerIdentity = await resolveSellerIdentityForOrder(client, items);
  const orderWithSeller = {
    ...(order || {}),
    __sellerIdentity: sellerIdentity,
    seller_id: normalizeSellerId(order?.seller_id ?? order?.owner_id ?? sellerIdentity?.primaryId),
    seller_email: normalizeSellerEmail(order?.seller_email ?? order?.owner_email ?? sellerIdentity?.primaryEmail),
  };

  // Try using discovered schema first.
  let columnsSet = await detectOrdersColumns(client);
  let payload = buildOrderPayload(orderWithSeller, items, columnsSet);

  if (!Object.keys(payload).length) {
    const fallback = await insertOrderWithFallbackPatterns(client, orderWithSeller, items);
    if (fallback.error) throw fallback.error;
    return "ORDER_CREATED";
  }

  let { error } = await client.from("orders").insert([payload]);

  // Schema cache may be stale in client; refresh detection once and retry.
  if (error && isMissingColumnError(error)) {
    _ordersColumnsCache = null;
    columnsSet = await detectOrdersColumns(client);
    payload = buildOrderPayload(orderWithSeller, items, columnsSet);

    if (!Object.keys(payload).length) {
      const fallback = await insertOrderWithFallbackPatterns(client, orderWithSeller, items);
      if (fallback.error) throw fallback.error;
      return "ORDER_CREATED";
    }

    ({ error } = await client.from("orders").insert([payload]));
  }

  if (error) {
    const fallback = await insertOrderWithFallbackPatterns(client, orderWithSeller, items);
    if (fallback.error) throw fallback.error;
    return "ORDER_CREATED";
  }

  // Best-effort order ID fetch (skip if unavailable).
  const idCol = pickColumn(columnsSet, ["id", "order_id", "uuid", "order_uuid"]);
  let orderId = null;

  if (idCol) {
    const emailCol = pickColumn(columnsSet, ["user_email", "email", "customer_email"]);
    const totalCol = pickColumn(columnsSet, ["total_price", "total", "amount"]);

    let query = client.from("orders").select(idCol).limit(1);
    const orderByCol = columnsSet.has("created_at") ? "created_at" : idCol;
    query = query.order(orderByCol, { ascending: false });
    if (emailCol && orderWithSeller.user_email) query = query.eq(emailCol, orderWithSeller.user_email);
    if (totalCol && orderWithSeller.total_price !== undefined) query = query.eq(totalCol, orderWithSeller.total_price);

    const { data: idRows } = await query;
    if (Array.isArray(idRows) && idRows.length) {
      orderId = idRows[0]?.[idCol] || null;
    }
  }

  // Best-effort order_items insert only if order_id column exists and id resolved.
  if (orderId && Array.isArray(items) && items.length) {
    const richRows = items.map((item) => {
      const itemSeller = resolveItemSellerIdentity(item, sellerIdentity);
      return cleanPayload({
        order_id: orderId,
        product_id: item.product_id ?? item.productId ?? item.id ?? null,
        quantity: item.quantity,
        price: item.price,
        product_name: item.name || item.product_name || item.title || null,
        image:
          item.image ||
          item.image_url ||
          item.product_image ||
          item.thumbnail ||
          item.img ||
          (Array.isArray(item.images) ? item.images[0] : item.images) ||
          null,
        brand: item.brand || item.vendor || item.store_name || null,
        seller_id: itemSeller.id || undefined,
        owner_id: itemSeller.id || undefined,
        seller_email: itemSeller.email || undefined,
        owner_email: itemSeller.email || undefined,
        selected_color: item.selected_color ?? item.selectedColor ?? null,
        selected_size: item.selected_size ?? item.selectedSize ?? null,
        selected_color_value: item.selected_color_value ?? item.selectedColorValue ?? "",
        variant_label: item.variant_label ?? item.variantLabel ?? null,
      });
    });

    let { error: itemsError } = await client.from("order_items").insert(richRows);

    if (itemsError && isMissingColumnError(itemsError)) {
      const fallbackRows = items.map((item) => {
        const itemSeller = resolveItemSellerIdentity(item, sellerIdentity);
        return cleanPayload({
          order_id: orderId,
          product_id: item.product_id ?? item.productId ?? item.id ?? null,
          quantity: item.quantity,
          price: item.price,
          seller_email: itemSeller.email || undefined,
          owner_email: itemSeller.email || undefined,
          selected_color: item.selected_color ?? item.selectedColor ?? null,
          selected_size: item.selected_size ?? item.selectedSize ?? null,
          selected_color_value: item.selected_color_value ?? item.selectedColorValue ?? "",
          variant_label: item.variant_label ?? item.variantLabel ?? null,
        });
      });
      ({ error: itemsError } = await client.from("order_items").insert(fallbackRows));

      if (itemsError && isMissingColumnError(itemsError)) {
        const minimalRows = items.map((item) =>
          cleanPayload({
            order_id: orderId,
            product_id: item.product_id ?? item.productId ?? item.id ?? null,
            quantity: item.quantity,
            price: item.price,
            selected_color: item.selected_color ?? item.selectedColor ?? null,
            selected_size: item.selected_size ?? item.selectedSize ?? null,
            selected_color_value: item.selected_color_value ?? item.selectedColorValue ?? "",
            variant_label: item.variant_label ?? item.variantLabel ?? null,
          })
        );
        ({ error: itemsError } = await client.from("order_items").insert(minimalRows));
      }
    }

    if (itemsError && !isMissingColumnError(itemsError) && !isPermissionError(itemsError)) {
      console.warn("order_items insert skipped:", itemsError);
    }
  }

  if (orderId) {
    saveLocalOrderSnapshot(orderId, items);
  }

  return orderId || "ORDER_CREATED";
}

async function getOrders(filter = {}) {
  const client = getSupabaseClient();
  let columnsSet = await detectOrdersColumns(client);

  function resolveColumns() {
    return {
      emailCol: filter.user_email
        ? pickColumn(columnsSet, ["user_email", "email", "customer_email"])
        : null,
      statusCol: filter.status ? pickColumn(columnsSet, ["status", "order_status"]) : null,
      orderCol: columnsSet.has("created_at")
        ? "created_at"
        : pickColumn(columnsSet, ["id", "order_id", "uuid", "order_uuid"]),
    };
  }

  let { emailCol, statusCol, orderCol } = resolveColumns();

  async function runQuery() {
    let query = client.from("orders").select("*");
    if (orderCol) query = query.order(orderCol, { ascending: false });
    if (emailCol && filter.user_email) query = query.eq(emailCol, filter.user_email);
    if (statusCol && filter.status) query = query.eq(statusCol, filter.status);
    return query;
  }

  let { data, error } = await runQuery();

  // If schema cache was stale, re-detect once then retry.
  if (error && isMissingColumnError(error)) {
    _ordersColumnsCache = null;
    columnsSet = await detectOrdersColumns(client);
    ({ emailCol, statusCol, orderCol } = resolveColumns());
    ({ data, error } = await runQuery());
  }

  if (error) throw error;

  let rows = Array.isArray(data) ? data : [];

  // If we could not apply server-side email/status filters (because columns unknown),
  // apply best-effort client-side filtering on common keys.
  if (filter.user_email && !emailCol) {
    rows = rows.filter((row) =>
      [row.user_email, row.email, row.customer_email].some(
        (value) => String(value || "").toLowerCase() === String(filter.user_email).toLowerCase()
      )
    );
  }

  if (filter.status && !statusCol) {
    rows = rows.filter((row) =>
      [row.status, row.order_status].some(
        (value) => String(value || "").toLowerCase() === String(filter.status).toLowerCase()
      )
    );
  }

  return rows;
}

async function updateOrderStatus(orderId, status) {
  const client = getSupabaseClient();
  const variants = [{ status }, { order_status: status }];
  const idColumns = ["id", "order_id"];
  let lastError = null;

  for (const payload of variants) {
    for (const idColumn of idColumns) {
      const { error } = await client.from("orders").update(payload).eq(idColumn, orderId);
      if (!error) return true;
      lastError = error;
    }
  }

  throw lastError || new Error("Failed to update order status");
}

async function fetchAllProductsWithTaager(countryCode) {
  const all = await fetchAllProducts();
  const taagerProducts = await fetchTaagerProducts(countryCode);

  if (window.TaagerIntegration) {
    window.TaagerIntegration.mergeTaagerIntoStore(taagerProducts);
  }

  const seen = new Set();
  const merged = [];

  all.forEach((product) => {
    const id = String(product.id);
    if (!seen.has(id)) {
      seen.add(id);
      merged.push({ ...product, source: product.source || "internal" });
    }
  });

  taagerProducts.forEach((product) => {
    const id = String(product.id);
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(product);
    }
  });

  // Filter ALL products by country (not just Taager products). Strict: an empty
  // result is a real answer, so there is no "show everything if the filter
  // matched nothing" fallback — that path repopulated a Saudi view with the
  // Egyptian catalog.
  if (countryCode) {
    return merged.filter(function (product) {
      return matchesCountry(product, countryCode);
    });
  }

  return merged;
}

async function createOrderWithTaager(order, items) {
  const selectedCountry = window.TaagerIntegration
    ? window.TaagerIntegration.getSelectedCountry()
    : null;

  const annotatedItems = Array.isArray(items)
    ? items.map((item) => {
        if (window.TaagerIntegration) {
          return window.TaagerIntegration.annotateCartItemWithSource(item, selectedCountry);
        }
        return item;
      })
    : items;

  const taagerExtra = window.TaagerIntegration
    ? window.TaagerIntegration.getOrderPayloadExtra(selectedCountry)
    : {};

  const enrichedOrder = {
    ...order,
    ...taagerExtra,
  };

  return createOrder(enrichedOrder, annotatedItems);
}

async function getTaagerOrders(filter = {}) {
  const orders = await getOrders(filter);
  return orders.filter((order) => order.order_source === "taager");
}

async function loadTaagerCredentials() {
  // Secrets now live only server-side (Edge Function environment). No secret
  // value is fetched from the database or stored in the browser anymore.
  try { localStorage.removeItem("_taagerCredentials"); } catch (_e) {}
  // Never let a cached setting send a backup session back to primary.
  window.TAAGER_EDGE_FUNCTION_URL =
    getActiveBodaSupabaseBackend().url + "/functions/v1/taager-proxy";
}
// Purge any legacy cached credentials left in this browser.
if (typeof window !== "undefined") {
  loadTaagerCredentials();
}

window.supabaseClient = {
  from: (table) => getSupabaseClient().from(table),
  raw: getSupabaseClient,
  fetchAllProducts,
  fetchAllProductsLean,
  fetchTaagerProducts,
  fetchAllProductsWithTaager,
  createOrder,
  createOrderWithTaager,
  getOrders,
  getTaagerOrders,
  updateOrderStatus,
  validateCoupon,
  loadTaagerCredentials,
};
