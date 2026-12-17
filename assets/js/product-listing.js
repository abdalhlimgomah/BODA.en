/* ============================================
   Product Listing Page — Filters, Sort, Pagination
   ============================================ */

var PL = {};

// ========== STATE ==========
PL.state = {
  allProducts: [],
  filtered: [],
  currentPage: 1,
  perPage: 20,
  sortBy: "default",
  viewMode: "grid",
  filters: {
    search: "",
    category: [],
    brand: [],
    priceMin: "",
    priceMax: "",
    rating: "0",
    discount: "0",
    availOnly: false,
    viewedOnly: false,
  },
  activeFilterCount: 0,
};

// ========== DOM REFS ==========
PL.el = {};

PL.cacheDom = function () {
  PL.el.grid = document.getElementById("plGrid");
  PL.el.loading = document.getElementById("plLoading");
  PL.el.empty = document.getElementById("plEmpty");
  PL.el.pagination = document.getElementById("plPagination");
  PL.el.resultsCount = document.getElementById("plResultsCount");
  PL.el.breadcrumbCurrent = document.getElementById("plBreadcrumbCurrent");
  PL.el.filterCount = document.getElementById("plFilterCount");
  PL.el.sidebar = document.getElementById("plSidebar");
  PL.el.filterDrawer = document.getElementById("plFilterDrawer");
  PL.el.filterOverlay = document.getElementById("plFilterOverlay");
  PL.el.filterToggle = document.getElementById("plFilterToggle");
  PL.el.sidebarClose = document.getElementById("plSidebarClose");
  PL.el.searchInput = document.getElementById("plSearchInput");
  PL.el.priceMin = document.getElementById("plPriceMin");
  PL.el.priceMax = document.getElementById("plPriceMax");
  PL.el.priceApply = document.getElementById("plPriceApply");
  PL.el.catContainer = document.getElementById("plFilterCategories");
  PL.el.brandContainer = document.getElementById("plFilterBrands");
  PL.el.sortSelect = document.getElementById("plSortSelect");
  PL.el.viewBtns = document.querySelectorAll(".pl-view-btn");
  PL.el.clearAll = document.getElementById("plClearAll");
  PL.el.emptyClear = document.getElementById("plEmptyClear");
  PL.el.ratingRadios = document.querySelectorAll('input[name="rating"]');
  PL.el.discountRadios = document.querySelectorAll('input[name="discount"]');
  PL.el.availCheck = document.getElementById("plAvailOnly");
};

// ========== URL PARAMS ==========
PL.readUrlParams = function () {
  var params = new URLSearchParams(window.location.search);
  var f = PL.state.filters;
  f.search = params.get("search") || params.get("q") || "";
  f.category = params.getAll("category") || [];
  if (!f.category.length) {
    var catSingle = params.get("cat") || params.get("slug") || "";
    if (catSingle) f.category = [catSingle];
  }
  f.brand = params.getAll("brand") || [];
  f.priceMin = params.get("priceMin") || "";
  f.priceMax = params.get("priceMax") || "";
  f.rating = params.get("rating") || "0";
  f.discount = params.get("discount") || "0";
  f.availOnly = params.get("availOnly") === "1";
  f.viewedOnly = params.get("viewed") === "1";
  var page = parseInt(params.get("page"), 10);
  PL.state.currentPage = page > 0 ? page : 1;
  var sort = params.get("sort");
  if (sort) PL.state.sortBy = sort;
  var view = params.get("view");
  if (view === "grid" || view === "list") PL.state.viewMode = view;

  // Update breadcrumb
  var parts = [];
  if (f.search) parts.push("بحث: " + f.search);
  if (f.category.length) parts.push("تصنيف: " + f.category.join(", "));
  if (f.brand.length) parts.push("ماركة: " + f.brand.join(", "));
  var typeVal = params.get("type");
  if (typeVal) parts.push("نوع: " + typeVal);
  if (f.viewedOnly) parts.push("\u0645\u0646\u062a\u062c\u0627\u062a \u0634\u064a\u0643\u062a \u0639\u0644\u064a\u0647\u0627");
  if (parts.length) {
    PL.el.breadcrumbCurrent.textContent = parts.join(" | ");
  }
  if (f.viewedOnly) {
    document.title = "\u0645\u0646\u062a\u062c\u0627\u062a \u0634\u064a\u0643\u062a \u0639\u0644\u064a\u0647\u0627 - BUDUQ";
    var h = document.querySelector('.pl-page-title, .pl-title, h1');
    if (h && !f.search && !f.category.length && !f.brand.length) h.textContent = "\u0645\u0646\u062a\u062c\u0627\u062a \u0634\u064a\u0643\u062a \u0639\u0644\u064a\u0647\u0627";
  }
};

PL.syncUrl = function () {
  var params = new URLSearchParams();
  var f = PL.state.filters;
  if (f.search) params.set("search", f.search);
  f.category.forEach(function (c) { params.append("category", c); });
  f.brand.forEach(function (b) { params.append("brand", b); });
  if (f.priceMin) params.set("priceMin", f.priceMin);
  if (f.priceMax) params.set("priceMax", f.priceMax);
  if (f.rating !== "0") params.set("rating", f.rating);
  if (f.discount !== "0") params.set("discount", f.discount);
  if (f.availOnly) params.set("availOnly", "1");
  if (f.viewedOnly) params.set("viewed", "1");
  if (PL.state.currentPage > 1) params.set("page", String(PL.state.currentPage));
  if (PL.state.sortBy !== "default") params.set("sort", PL.state.sortBy);
  if (PL.state.viewMode !== "grid") params.set("view", PL.state.viewMode);
  var qs = params.toString();
  var url = window.location.pathname + (qs ? "?" + qs : "");
  window.history.replaceState(null, "", url);
};

// ========== PER-PAGE BY VIEWPORT ==========
PL.getPerPage = function () {
  var w = window.innerWidth;
  if (w < 576) return 8;
  if (w < 992) return 12;
  return 20;
};

PL.CATEGORY_KEYWORDS = {
  "electronics": ["الكترون", "electronics", "electronic", "جهاز", "أجهزة", "laptop", "لابتوب", "تلفزيون", "tv", "شاشة", "كمبيوتر", "تابلت", "tablet", "موبايل", "سماعة", "كاميرا", "tech"],
  "phones": ["موبايل", "هاتف", "phone", "mobile", "iphone", "samsung", "xiaomi", "oppo", "realme", "شاومي", "سامسونج", "ايفون", "جوال", "هواتف"],
  "clothes": ["ملابس", "clothing", "apparel", "تيشيرت", "t-shirt", "shirt", "قميص", "بنطلون", "pants", "جينز", "jeans", "فستان", "dress", "fashion", "هودي", "جاكيت", "عباية", "أزياء", "ازياء"],
  "beauty-and-care": ["جمال", "عناية", "beauty", "care", "skin", "makeup", "مكياج", "كريم", "سيروم", "شعر"],
  "perfume": ["عطر", "perfume", "fragrance", "عطور", "برفان"],
  "sports": ["رياض", "sport", "fitness", "gym", "تمرين", "رياضي", "رياضة"],
  "home": ["منزل", "مطبخ", "home", "kitchen", "بيت", "ديكور", "house"],
  "watches": ["ساعة", "watch", "ساعات", "smart watch"],
  "headphones": ["سماعة", "headphone", "earphone", "earbud", "audio", "سماعات", "ايربود", "airpod"],
  "toys": ["لعبة", "ألعاب", "العاب", "toy", "toys"],
  "baby": ["طفل", "أطفال", "اطفال", "baby", "kids", "رضاعة", "حفاض"],
  "furniture": ["أثاث", "اثاث", "furniture", "كنبة", "كرسي", "طاولة", "سرير"],
  "office": ["مكتب", "office", "stationery", "قرطاسية"],
  "cameras": ["كاميرا", "camera", "تصوير", "lens", "كاميرات"],
  "jewelry": ["مجوهر", "ذهب", "فضة", "jewelry", "accessory", "اكسسوار", "إكسسوار", "خاتم", "سلسلة", "مجوهرات"],
  "gifts": ["هدية", "هدايا", "gift", "gifts"],
  "women-fashion": ["ملابس", "حريمي", "نسائي", "women", "dress", "فساتين", "عباية"],
  "men-fashion": ["ملابس", "رجالي", "men", "قميص", "تيشيرت"]
};

PL.getCategoryKeywords = function (slug) {
  if (!slug) return null;
  var key = String(slug).toLowerCase().trim();
  if (PL.CATEGORY_KEYWORDS[key]) return PL.CATEGORY_KEYWORDS[key];
  // try to normalize common variants
  key = key.replace(/[_\s]+/g, "-");
  if (PL.CATEGORY_KEYWORDS[key]) return PL.CATEGORY_KEYWORDS[key];
  return null;
};

// ========== FILTER LOGIC ==========

PL.getRecentlyViewedIds = function (limit) {
  var max = Math.max(0, Number(limit) || 0);
  function read(store) {
    try {
      if (!store) return [];
      var raw = store.getItem("boda_recently_viewed_products");
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  var merged = read(window.localStorage).concat(read(window.sessionStorage));
  merged = merged.map(function (item, idx) {
    var id = "";
    var ts = 0;
    if (item && typeof item === "object") { id = item.id != null ? String(item.id) : ""; ts = Number(item.viewedAt || item.ts || 0) || 0; }
    else if (item != null && item !== "") { id = String(item); }
    return { id: String(id || "").trim(), ts: ts, idx: idx };
  }).filter(function (x) { return !!x.id; });
  merged.sort(function (a, b) { return (b.ts - a.ts) || (a.idx - b.idx); });
  var ids = [];
  var seen = {};
  merged.forEach(function (item) {
    if (seen[item.id]) return;
    seen[item.id] = true;
    ids.push(item.id);
  });
  return max ? ids.slice(0, max) : ids;
};
PL.matchProduct = function (p) {
  var f = PL.state.filters;

  // Search
  if (f.search) {
    var haystack = ((p.name || "") + " " + (p.title || "") + " " + (p.description || "") + " " + (p.category || "") + " " + (p.brand || "")).toLowerCase();
    if (haystack.indexOf(f.search.toLowerCase()) === -1) return false;
  }

  // Category (OR within)
  if (f.category.length) {
    var pCat = (p.category || "").toLowerCase();
    var pCatSlug = (p.category_slug || p.categorySlug || p.category_id || p.section || "").toLowerCase();
    var pName = (p.name || p.title || "").toLowerCase();
    var pDesc = (p.description || "").toLowerCase();
    var match = false;
    for (var ci = 0; ci < f.category.length; ci++) {
      var needle = String(f.category[ci] || "").toLowerCase().trim();
      if (!needle) continue;
      var needleSlug = needle.replace(/[_\s]+/g, "-");
      // direct match (Arabic name or exact slug stored on product)
      if (pCat === needle || pCatSlug === needle || pCatSlug === needleSlug) { match = true; break; }
      if (pCat.indexOf(needle) > -1 || pCatSlug.indexOf(needle) > -1) { match = true; break; }
      // slug/keyword alias match (e.g. "electronics" -> إلكترونيات/الكتروني...)
      var kws = PL.getCategoryKeywords(needleSlug) || PL.getCategoryKeywords(needle);
      if (kws && kws.length) {
        for (var ki = 0; ki < kws.length; ki++) {
          var kw = String(kws[ki] || "").toLowerCase().trim();
          if (!kw) continue;
          if (pCat.indexOf(kw) > -1 || pCatSlug.indexOf(kw) > -1) { match = true; break; }
          // for name/desc only use meaningful keywords (avoid overly generic short tokens)
          if (kw.length >= 3 && (pName.indexOf(kw) > -1 || pDesc.indexOf(kw) > -1)) { match = true; break; }
        }
        if (match) break;
      }
      // fallback: if needle is a slug token (latin), try matching tokenized slug against name words
      if (!kws && /^[a-z0-9\-]+$/.test(needleSlug)) {
        var token = needleSlug.replace(/-/g, " ");
        if (token.length >= 3 && (pName.indexOf(token) > -1 || pCat.indexOf(token) > -1)) { match = true; break; }
      }
    }
    if (!match) return false;
  }

  // Brand (OR within)
  if (f.brand.length) {
    var pBrand = (p.brand || "").toLowerCase();
    var brandMatch = false;
    for (var bi = 0; bi < f.brand.length; bi++) {
      if (pBrand.indexOf(f.brand[bi].toLowerCase()) > -1) { brandMatch = true; break; }
    }
    if (!brandMatch) return false;
  }

  // Price range
  if (f.priceMin) {
    var minVal = Number(f.priceMin);
    var priceInfo = resolvePrice(p);
    if (priceInfo.finalPrice < minVal) return false;
  }
  if (f.priceMax) {
    var maxVal = Number(f.priceMax);
    var priceInfo2 = resolvePrice(p);
    if (priceInfo2.finalPrice > maxVal) return false;
  }

  // Rating
  if (f.rating !== "0") {
    var minRating = Number(f.rating);
    var r = resolveRating(p);
    if (r.rating < minRating) return false;
  }

  // Discount
  if (f.discount !== "0") {
    var minDisc = Number(f.discount);
    var pr = resolvePrice(p);
    if (!pr.hasDiscount || pr.discountPercent < minDisc) return false;
  }

  // Availability
  if (f.availOnly) {
    if (p.stock === 0 || p.quantity === 0 || p.is_available === false) return false;
  }

  return true;
};

PL.applyFilters = function () {
  var all = PL.state.allProducts;
  var filtered;
  if (PL.state.filters && PL.state.filters.viewedOnly) {
    var viewedIds = PL.getRecentlyViewedIds(25);
    var byId = {};
    all.forEach(function (p) { if (p && p.id != null) byId[String(p.id)] = p; });
    filtered = [];
    viewedIds.forEach(function (id) {
      var p = byId[String(id)];
      if (!p && window.BudaStore && typeof window.BudaStore.getProductById === "function") {
        try { p = window.BudaStore.getProductById(id); } catch (e) { p = null; }
      }
      if (p && PL.matchProduct(p)) filtered.push(p);
    });
  } else {
    filtered = all.filter(function (p) { return PL.matchProduct(p); });
  }
  PL.state.filtered = filtered;
  PL.updateActiveFilterCount();
  PL.state.perPage = PL.getPerPage();
  PL.state.currentPage = 1;
  PL.render();
  PL.syncUrl();
};

// ========== SORT ==========
PL.sortProducts = function (products) {
  var sorted = [].concat(products);
  if (PL.state.filters && PL.state.filters.viewedOnly && PL.state.sortBy === "default") {
    return sorted; // preserve newest-first viewed order
  }
  switch (PL.state.sortBy) {
    case "price-asc":
      sorted.sort(function (a, b) { return resolvePrice(a).finalPrice - resolvePrice(b).finalPrice; });
      break;
    case "price-desc":
      sorted.sort(function (a, b) { return resolvePrice(b).finalPrice - resolvePrice(a).finalPrice; });
      break;
    case "rating":
      sorted.sort(function (a, b) { return (resolveRating(b).rating || 0) - (resolveRating(a).rating || 0); });
      break;
    case "discount":
      sorted.sort(function (a, b) { return (resolvePrice(b).discountPercent || 0) - (resolvePrice(a).discountPercent || 0); });
      break;
    case "name":
      sorted.sort(function (a, b) { return (a.name || "").localeCompare(b.name || ""); });
      break;
    default:
      // الأحدث — sort by created_at or id
      sorted.sort(function (a, b) {
        var ta = a.created_at || a.createdAt || "";
        var tb = b.created_at || b.createdAt || "";
        if (ta && tb) return tb.localeCompare(ta);
        return String(b.id || "").localeCompare(String(a.id || ""));
      });
      break;
  }
  return sorted;
};

// ========== PAGINATION ==========
PL.getPaginated = function () {
  var sorted = PL.sortProducts(PL.state.filtered);
  var page = PL.state.currentPage;
  var perPage = PL.state.perPage;
  var totalPages = Math.ceil(sorted.length / perPage) || 1;
  if (page < 1) page = 1;
  if (page > totalPages) page = totalPages;
  PL.state.currentPage = page;
  var start = (page - 1) * perPage;
  var items = sorted.slice(start, start + perPage);
  return { items: items, total: sorted.length, totalPages: totalPages, page: page, perPage: perPage };
};

PL.renderPagination = function (total, totalPages, page) {
  var el = PL.el.pagination;
  if (totalPages <= 1) { el.innerHTML = ""; return; }

  var html = '<div class="pl-pagination-inner">';
  html += '<span class="pl-pagination-info">' + total + ' من ' + PL.state.filtered.length + ' منتج</span>';
  html += '<div class="pl-pagination-buttons">';

  // First
  html += '<button class="pl-page-btn" data-page="1"' + (page === 1 ? ' disabled' : '') + ' aria-label="الأول"><span class="material-icons-outlined">first_page</span></button>';
  // Prev
  html += '<button class="pl-page-btn" data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + ' aria-label="السابق"><span class="material-icons-outlined">chevron_right</span></button>';

  // Page numbers (max 5)
  var startPage = Math.max(1, page - 2);
  var endPage = Math.min(totalPages, startPage + 4);
  if (endPage - startPage < 4) startPage = Math.max(1, endPage - 4);
  for (var pi = startPage; pi <= endPage; pi++) {
    html += '<button class="pl-page-btn' + (pi === page ? ' active' : '') + '" data-page="' + pi + '">' + pi + '</button>';
  }

  // Next
  html += '<button class="pl-page-btn" data-page="' + (page + 1) + '"' + (page >= totalPages ? ' disabled' : '') + ' aria-label="التالي"><span class="material-icons-outlined">chevron_left</span></button>';
  // Last
  html += '<button class="pl-page-btn" data-page="' + totalPages + '"' + (page >= totalPages ? ' disabled' : '') + ' aria-label="الأخير"><span class="material-icons-outlined">last_page</span></button>';

  html += '</div></div>';
  el.innerHTML = html;

  el.querySelectorAll(".pl-page-btn:not([disabled])").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var p = parseInt(btn.getAttribute("data-page"), 10);
      if (p > 0 && p <= totalPages) {
        PL.state.currentPage = p;
        PL.render();
        PL.syncUrl();
        window.scrollTo({ top: document.querySelector(".pl-page").offsetTop - 100, behavior: "smooth" });
      }
    });
  });
};

// ========== RENDER ==========
PL.render = function () {
  var paginated = PL.getPaginated();
  var items = paginated.items;
  var total = paginated.total;

  // Results count
  PL.el.resultsCount.textContent = total;

  // Grid
  PL.el.grid.innerHTML = "";
  if (!items.length) {
    PL.el.grid.style.display = "none";
    PL.el.empty.style.display = "";
    PL.el.pagination.innerHTML = "";
    return;
  }
  PL.el.grid.style.display = "";
  PL.el.empty.style.display = "none";

  items.forEach(function (p) {
    PL.el.grid.insertAdjacentHTML("beforeend", buildProductCard(p));
  });
  attachProductCardEvents(PL.el.grid);

  // View mode
  PL.el.grid.className = "pl-grid";
  if (PL.state.viewMode === "list") PL.el.grid.classList.add("pl-grid-list");

  // Pagination
  PL.renderPagination(total, paginated.totalPages, paginated.page);
};

// ========== BUILD FILTER UI ==========
PL.getUniqueValues = function (key) {
  var seen = {};
  var values = [];
  PL.state.allProducts.forEach(function (p) {
    var v = String(p[key] || "").trim();
    if (v && !seen[v]) {
      seen[v] = true;
      values.push(v);
    }
  });
  values.sort();
  return values;
};

PL.buildCategoryFilters = function () {
  var cats = PL.getUniqueValues("category");
  var container = PL.el.catContainer;
  container.innerHTML = "";
  cats.forEach(function (cat) {
    var checked = PL.state.filters.category.indexOf(cat) > -1;
    var label = document.createElement("label");
    label.className = "pl-check-label";
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = cat;
    if (checked) cb.checked = true;
    cb.addEventListener("change", function () {
      var arr = PL.state.filters.category;
      var idx = arr.indexOf(cat);
      if (cb.checked) { if (idx === -1) arr.push(cat); }
      else { if (idx > -1) arr.splice(idx, 1); }
      PL.applyFilters();
    });
    label.appendChild(cb);
    label.appendChild(document.createTextNode(" " + cat));
    container.appendChild(label);
  });
};

PL.buildBrandFilters = function () {
  var brands = PL.getUniqueValues("brand");
  var container = PL.el.brandContainer;
  container.innerHTML = "";
  brands.forEach(function (brand) {
    var checked = PL.state.filters.brand.indexOf(brand) > -1;
    var label = document.createElement("label");
    label.className = "pl-check-label";
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = brand;
    if (checked) cb.checked = true;
    cb.addEventListener("change", function () {
      var arr = PL.state.filters.brand;
      var idx = arr.indexOf(brand);
      if (cb.checked) { if (idx === -1) arr.push(brand); }
      else { if (idx > -1) arr.splice(idx, 1); }
      PL.applyFilters();
    });
    label.appendChild(cb);
    label.appendChild(document.createTextNode(" " + brand));
    container.appendChild(label);
  });
};

// ========== FILTER COUNT ==========
PL.updateActiveFilterCount = function () {
  var f = PL.state.filters;
  var count = 0;
  if (f.search) count++;
  if (f.category.length) count++;
  if (f.brand.length) count++;
  if (f.priceMin || f.priceMax) count++;
  if (f.rating !== "0") count++;
  if (f.discount !== "0") count++;
  if (f.availOnly) count++;
  PL.state.activeFilterCount = count;
  PL.el.filterCount.textContent = count;
  PL.el.filterCount.style.display = count > 0 ? "" : "none";
};

// ========== SYNC UI FROM STATE ==========
PL.syncFilterUI = function () {
  var f = PL.state.filters;

  // Search
  if (PL.el.searchInput.value !== f.search) PL.el.searchInput.value = f.search;

  // Price
  if (PL.el.priceMin.value !== f.priceMin) PL.el.priceMin.value = f.priceMin;
  if (PL.el.priceMax.value !== f.priceMax) PL.el.priceMax.value = f.priceMax;

  // Category checkboxes
  PL.el.catContainer.querySelectorAll("input[type=checkbox]").forEach(function (cb) {
    cb.checked = f.category.indexOf(cb.value) > -1;
  });

  // Brand checkboxes
  PL.el.brandContainer.querySelectorAll("input[type=checkbox]").forEach(function (cb) {
    cb.checked = f.brand.indexOf(cb.value) > -1;
  });

  // Rating
  PL.el.ratingRadios.forEach(function (r) {
    r.checked = r.value === f.rating;
  });

  // Discount
  PL.el.discountRadios.forEach(function (r) {
    r.checked = r.value === f.discount;
  });

  // Avail
  if (PL.el.availCheck) PL.el.availCheck.checked = f.availOnly;

  // Sort
  PL.el.sortSelect.value = PL.state.sortBy;

  // View
  PL.el.viewBtns.forEach(function (btn) {
    btn.classList.toggle("active", btn.getAttribute("data-view") === PL.state.viewMode);
  });
};

// ========== LOADING STATE ==========
PL.showLoading = function () {
  PL.el.loading.style.display = "";
  PL.el.grid.style.display = "none";
  PL.el.empty.style.display = "none";
};

PL.hideLoading = function () {
  PL.el.loading.style.display = "none";
  PL.el.grid.style.display = "";
};

// ========== SKELETON ==========
PL.renderSkeleton = function () {
  if (!PL.el.grid) return;
  var html = "";
  for (var si = 0; si < 20; si++) {
    html += '<div class="pl-skeleton-card"><div class="pl-skeleton-img"></div><div class="pl-skeleton-line pl-skeleton-title"></div><div class="pl-skeleton-line pl-skeleton-price"></div></div>';
  }
  PL.el.grid.innerHTML = html;
  PL.el.grid.style.display = "";
  PL.el.loading.style.display = "none";
};

// ========== EVENTS ==========
PL.bindEvents = function () {
  // Mobile filter toggle
  PL.el.filterToggle.addEventListener("click", function () {
    if (PL.el.filterDrawer.innerHTML === "") {
      PL.el.filterDrawer.innerHTML = PL.el.sidebar.innerHTML;
      // Re-bind events inside drawer
      PL.bindDrawerEvents(PL.el.filterDrawer);
    }
    PL.el.filterOverlay.classList.add("active");
    PL.el.filterDrawer.classList.add("active");
    document.body.style.overflow = "hidden";
  });

  PL.el.sidebarClose.addEventListener("click", PL.closeMobileFilter);
  PL.el.filterOverlay.addEventListener("click", PL.closeMobileFilter);

  // Search (debounced)
  var debounceTimer;
  PL.el.searchInput.addEventListener("input", function () {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      PL.state.filters.search = PL.el.searchInput.value.trim();
      PL.applyFilters();
    }, 300);
  });

  // Price range
  PL.el.priceApply.addEventListener("click", function () {
    PL.state.filters.priceMin = PL.el.priceMin.value.trim();
    PL.state.filters.priceMax = PL.el.priceMax.value.trim();
    PL.applyFilters();
  });

  // Rating
  PL.el.ratingRadios.forEach(function (r) {
    r.addEventListener("change", function () {
      if (r.checked) {
        PL.state.filters.rating = r.value;
        PL.applyFilters();
      }
    });
  });

  // Discount
  PL.el.discountRadios.forEach(function (r) {
    r.addEventListener("change", function () {
      if (r.checked) {
        PL.state.filters.discount = r.value;
        PL.applyFilters();
      }
    });
  });

  // Availability
  PL.el.availCheck.addEventListener("change", function () {
    PL.state.filters.availOnly = PL.el.availCheck.checked;
    PL.applyFilters();
  });

  // Sort
  PL.el.sortSelect.addEventListener("change", function () {
    PL.state.sortBy = PL.el.sortSelect.value;
    PL.state.currentPage = 1;
    PL.render();
    PL.syncUrl();
  });

  // View toggle
  PL.el.viewBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      PL.state.viewMode = btn.getAttribute("data-view");
      PL.el.viewBtns.forEach(function (b) { b.classList.remove("active"); });
      btn.classList.add("active");
      PL.render();
      PL.syncUrl();
    });
  });

  // Clear all
  PL.el.clearAll.addEventListener("click", function () {
    PL.state.filters = {
      search: "",
      category: [],
      brand: [],
      priceMin: "",
      priceMax: "",
      rating: "0",
      discount: "0",
      availOnly: false,
      viewedOnly: false,
    };
    PL.state.sortBy = "default";
    PL.state.currentPage = 1;
    PL.syncFilterUI();
    PL.applyFilters();
  });

  // Empty state clear
  PL.el.emptyClear.addEventListener("click", function () {
    PL.el.clearAll.click();
  });

  // Filter group collapse
  document.querySelectorAll(".pl-filter-header").forEach(function (header) {
    header.addEventListener("click", function () {
      var body = header.nextElementSibling;
      if (!body) return;
      var isOpen = body.style.display !== "none";
      body.style.display = isOpen ? "none" : "";
      header.querySelector(".pl-filter-arrow").textContent = isOpen ? "expand_more" : "expand_less";
    });
  });

  // Resize — update perPage
  window.addEventListener("resize", function () {
    var newPerPage = PL.getPerPage();
    if (newPerPage !== PL.state.perPage) {
      PL.state.perPage = newPerPage;
      PL.state.currentPage = 1;
      PL.render();
    }
  });
};

PL.bindDrawerEvents = function (drawer) {
  // Close button inside drawer
  var closeBtn = drawer.querySelector(".pl-sidebar-close");
  if (closeBtn) closeBtn.addEventListener("click", PL.closeMobileFilter);

  // Search
  var searchInput = drawer.querySelector("#plSearchInput");
  if (searchInput) {
    var dt;
    searchInput.addEventListener("input", function () {
      clearTimeout(dt);
      dt = setTimeout(function () {
        PL.state.filters.search = searchInput.value.trim();
        PL.applyFilters();
        PL.closeMobileFilter();
      }, 300);
    });
  }

  // Price apply
  var priceApply = drawer.querySelector("#plPriceApply");
  if (priceApply) {
    priceApply.addEventListener("click", function () {
      var minInp = drawer.querySelector("#plPriceMin");
      var maxInp = drawer.querySelector("#plPriceMax");
      PL.state.filters.priceMin = minInp ? minInp.value.trim() : "";
      PL.state.filters.priceMax = maxInp ? maxInp.value.trim() : "";
      PL.applyFilters();
      PL.closeMobileFilter();
    });
  }

  // Checkboxes (categories, brands, availability)
  drawer.querySelectorAll("input[type=checkbox]").forEach(function (cb) {
    cb.addEventListener("change", function () {
      if (cb.id === "plAvailOnly") {
        PL.state.filters.availOnly = cb.checked;
      } else {
        var parent = cb.closest("#plFilterCategories, #plFilterBrands");
        if (!parent) return;
        var isCat = parent.id === "plFilterCategories";
        var arr = isCat ? PL.state.filters.category : PL.state.filters.brand;
        var idx = arr.indexOf(cb.value);
        if (cb.checked) { if (idx === -1) arr.push(cb.value); }
        else { if (idx > -1) arr.splice(idx, 1); }
      }
      PL.applyFilters();
      PL.closeMobileFilter();
    });
  });

  // Radios
  drawer.querySelectorAll('input[type=radio]').forEach(function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      var name = r.getAttribute("name");
      if (name === "rating") PL.state.filters.rating = r.value;
      else if (name === "discount") PL.state.filters.discount = r.value;
      PL.applyFilters();
      PL.closeMobileFilter();
    });
  });

  // Clear all
  var clearBtn = drawer.querySelector(".pl-clear-all");
  if (clearBtn) clearBtn.addEventListener("click", function () {
    PL.el.clearAll.click();
    PL.closeMobileFilter();
  });

  // Collapse headers
  drawer.querySelectorAll(".pl-filter-header").forEach(function (header) {
    header.addEventListener("click", function () {
      var body = header.nextElementSibling;
      if (!body) return;
      var isOpen = body.style.display !== "none";
      body.style.display = isOpen ? "none" : "";
      var arrow = header.querySelector(".pl-filter-arrow");
      if (arrow) arrow.textContent = isOpen ? "expand_more" : "expand_less";
    });
  });
};

PL.closeMobileFilter = function () {
  PL.el.filterOverlay.classList.remove("active");
  PL.el.filterDrawer.classList.remove("active");
  document.body.style.overflow = "";
};

// ========== FETCH PRODUCTS ==========
PL.fetchProducts = async function () {
  var source;

  // Try Supabase first
  if (typeof getSupabaseClient === "function") {
    var client = getSupabaseClient();
    if (client) {
      try {
        var result = await client.from("products").select("*").order("created_at", { ascending: false });
        if (!result.error && Array.isArray(result.data)) {
          source = result.data.filter(function (r) { return r && typeof r.id !== "undefined"; });
          if (window.addProductToStore) source.forEach(function (p) { window.addProductToStore(p); });
        }
      } catch (e) {
        console.warn("Supabase fetch error:", e);
      }
    }
  }

  // Fallback to local store
  if (!source || !source.length) {
    source = window.BudaStore && typeof window.BudaStore.getAllProducts === "function"
      ? Object.values(window.BudaStore.getAllProducts()).filter(Boolean)
      : [];
  }

  // Taager integration
  if (window.TaagerIntegration) {
    try {
      var cc = (window.TaagerIntegration.getSelectedCountry() || {}).code;
      var tp = await window.TaagerIntegration.fetchTaagerProducts(cc);
      window.TaagerIntegration.mergeTaagerIntoStore(tp);
      source = source.concat(tp);
      // Strict: no "keep the unfiltered list when nothing matched" fallback.
      source = window.TaagerIntegration.filterByCountry(source, cc);
    } catch (e) {
      console.warn("Taager error:", e);
    }
  }

  // Filter by current country
  var currentCountry = (window.TaagerIntegration?.getSelectedCountry?.() || {}).code;
  source = (source || []).filter(function (p) {
    if (!currentCountry) return true; // no resolved country -> don't hide products
    if (window.TaagerIntegration && typeof window.TaagerIntegration.matchesCountry === "function") {
      var hasCountryMeta = !!(p && (p.country || p.country_code || (Array.isArray(p.available_countries) && p.available_countries.length)));
      if (!hasCountryMeta) {
        // Products with no country metadata: keep them (catalog/manual items) instead of hiding everything.
        // Jumia/explicitly tagged Taager items will have metadata and are filtered strictly.
        return true;
      }
      return window.TaagerIntegration.matchesCountry(p, currentCountry);
    }
    var pCountry = (p?.country || p?.country_code || "").toUpperCase();
    if (!pCountry) return true;
    return pCountry === String(currentCountry || "").toUpperCase();
  });

  PL.state.allProducts = source || [];
};

// ========== INIT ==========
PL.init = async function () {
  var isPL = document.querySelector(".pl-page") !== null;
  if (!isPL) return;

  PL.cacheDom();
  PL.readUrlParams();

  // Show skeleton
  PL.renderSkeleton();

  // Fetch products
  await PL.fetchProducts();

  // Build filter UI
  PL.buildCategoryFilters();
  PL.buildBrandFilters();

  // Sync UI from state
  PL.syncFilterUI();

  // Bind events
  PL.bindEvents();

  // Apply initial filters
  PL.state.filtered = PL.state.allProducts.filter(function (p) { return PL.matchProduct(p); });
  PL.updateActiveFilterCount();

  // Read page from URL
  var pageParam = parseInt(new URLSearchParams(window.location.search).get("page"), 10);
  if (pageParam > 0) PL.state.currentPage = pageParam;

  // Render
  PL.render();
  PL.syncUrl();

  document.body.classList.remove("pl-loading");
};

document.addEventListener("DOMContentLoaded", function () {
  PL.init();
});
