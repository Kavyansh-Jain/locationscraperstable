// Extracted: Manual picker pagination (v2 rebuild)
// Pagination helpers for URL manipulation, page detection, pager link analysis.

// ---------- Manual picker pagination (v2 rebuild) ----------

function normalizePagerText(text) {
  return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function extractPageInfoFromText(text) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();

  let m = raw.match(/\bpage\s+(\d+)\s+of\s+(\d+)\b/i);
  if (m) return { current: Number(m[1]), total: Number(m[2]) };

  m = raw.match(/\bpage\s+(\d+)\s*\/\s*(\d+)\b/i);
  if (m) return { current: Number(m[1]), total: Number(m[2]) };

  m = raw.match(/\b(\d+)\s*\/\s*(\d+)\b/);
  if (m) return { current: Number(m[1]), total: Number(m[2]) };

  m = raw.match(/\bpage\s+(\d+)\s+out\s+of\s+(\d+)\b/i);
  if (m) return { current: Number(m[1]), total: Number(m[2]) };

  return null;
}

function getPaginationTextContextCandidates(scope) {
  const root = scope || document;
  const out = [];
  const seen = new Set();

  const push = (el) => {
    if (!el || typeof el !== "object") return;
    if (seen.has(el)) return;
    seen.add(el);
    out.push(el);
  };

  push(root);

  try {
    const parent = root?.parentElement || null;
    push(parent);
    push(parent?.querySelector?.(".pagination-page-count") || null);
    push(parent?.querySelector?.("[aria-label*='page' i]") || null);
  } catch (e) {}

  try {
    const wrapper =
      root?.closest?.(".pagination, .pager, nav, [role='navigation'], [aria-label*='pagination' i]") || null;
    push(wrapper);
    push(wrapper?.querySelector?.(".pagination-page-count") || null);
  } catch (e) {}

  return out;
}

const STRONG_PAGE_PARAM_KEYS = [
  "page",
  "Page",
  "pageNumber",
  "page_number",
  "pageNum",
  "page_num",
  "pagenum",
  "pageno",
  "page_no",
  "pg",
  "paged",
  "sf_paged",
  "listPage",
  "_pagination",
  "pagination",
  "index",
  "Index",
  "pageIndex",
  "page_index"
];

const MEDIUM_PAGE_PARAM_KEYS = [
  "p",
  "idx",
  "currentPage",
  "resultPage",
  "resultsPage",
  "searchPage",
  "listingPage",
  "viewPage"
];

const OFFSET_PARAM_KEYS = [
  "offset",
  "start",
  "from",
  "skip",
  "row",
  "rows",
  "first",
  "begin",
  "cursor",
  "after",
  "before",
  "startIndex"
];

const LIMIT_PARAM_KEYS = [
  "limit",
  "per_page",
  "perPage",
  "pageSize",
  "page_size",
  "pagesize",
  "size",
  "count",
  "take",
  "top",
  "max"
];

const RESULT_WINDOW_PAGE_PARAM_KEYS = [
  "resultPage",
  "resultsPage",
  "result_page",
  "results_page",
  "searchPage",
  "search_page",
  "listingPage",
  "listing_page",
  "viewPage",
  "view_page"
];

const FRAMEWORK_PAGE_PARAM_KEYS = [
  "sf_paged",
  "paged",
  "wpv_paged",
  "product-page",
  "product_page",
  "facet-page",
  "facet_page",
  "_page",
  "_pagination",
  "startIndex",
  "pageIndex",
  "page_index"
];

function toUniqueLowerKeySet(keys) {
  const set = new Set();
  for (const key of keys || []) {
    const normalized = String(key || "").trim().toLowerCase();
    if (!normalized) continue;
    set.add(normalized);
  }
  return set;
}

function toUniqueList(keys) {
  const out = [];
  const seen = new Set();
  for (const key of keys || []) {
    const normalized = String(key || "").trim();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

const STRONG_PAGE_PARAM_KEY_SET = toUniqueLowerKeySet(STRONG_PAGE_PARAM_KEYS);
const MEDIUM_PAGE_PARAM_KEY_SET = toUniqueLowerKeySet(MEDIUM_PAGE_PARAM_KEYS);
const OFFSET_PARAM_KEY_SET = toUniqueLowerKeySet(OFFSET_PARAM_KEYS);
const LIMIT_PARAM_KEY_SET = toUniqueLowerKeySet(LIMIT_PARAM_KEYS);
const RESULT_WINDOW_PAGE_PARAM_KEY_SET = toUniqueLowerKeySet(RESULT_WINDOW_PAGE_PARAM_KEYS);
const FRAMEWORK_PAGE_PARAM_KEY_SET = toUniqueLowerKeySet(FRAMEWORK_PAGE_PARAM_KEYS);

const PAGE_NUMBER_PARAM_CANDIDATES = toUniqueList([
  ...STRONG_PAGE_PARAM_KEYS,
  ...MEDIUM_PAGE_PARAM_KEYS,
  ...RESULT_WINDOW_PAGE_PARAM_KEYS,
  ...FRAMEWORK_PAGE_PARAM_KEYS
]);

function normalizeQueryParamKey(key) {
  return String(key || "").trim();
}

function isStrongPageKey(key) {
  const k = normalizeQueryParamKey(key);
  if (!k) return false;
  const lower = k.toLowerCase();
  return (
    STRONG_PAGE_PARAM_KEY_SET.has(lower) ||
    FRAMEWORK_PAGE_PARAM_KEY_SET.has(lower) ||
    /^page($|[_-]?num|[_-]?number|[_-]?index|[_-]?no)/i.test(k) ||
    /^paged$/i.test(k) ||
    /^sf_paged$/i.test(k) ||
    /^index$/i.test(k) ||
    /^pagination$/i.test(k) ||
    /^_pagination$/i.test(k)
  );
}

function isMediumPageKey(key) {
  const k = normalizeQueryParamKey(key);
  if (!k) return false;
  const lower = k.toLowerCase();
  return (
    MEDIUM_PAGE_PARAM_KEY_SET.has(lower) ||
    RESULT_WINDOW_PAGE_PARAM_KEY_SET.has(lower) ||
    /^result(s)?[_-]?page$/i.test(k) ||
    /^search[_-]?page$/i.test(k) ||
    /^listing[_-]?page$/i.test(k) ||
    /^view[_-]?page$/i.test(k)
  );
}

function isOffsetKey(key) {
  const k = normalizeQueryParamKey(key);
  if (!k) return false;
  const lower = k.toLowerCase();
  return (
    OFFSET_PARAM_KEY_SET.has(lower) ||
    /^offset$/i.test(k) ||
    /^start(index)?$/i.test(k) ||
    /^skip$/i.test(k) ||
    /^cursor$/i.test(k)
  );
}

function isLimitKey(key) {
  const k = normalizeQueryParamKey(key);
  if (!k) return false;
  const lower = k.toLowerCase();
  return (
    LIMIT_PARAM_KEY_SET.has(lower) ||
    /^per[_-]?page$/i.test(k) ||
    /^page[_-]?size$/i.test(k)
  );
}

function getPaginationParamScore(key) {
  if (isStrongPageKey(key)) return 100;
  if (isMediumPageKey(key)) return 80;
  if (isOffsetKey(key)) return 60;
  if (isLimitKey(key)) return 20;
  return 0;
}

function resolveBestExistingPageParamKey(urlObj, options = {}) {
  const u = urlObj;
  if (!u) return null;
  const includeOffset = !!options.includeOffset;

  for (const key of PAGE_NUMBER_PARAM_CANDIDATES) {
    if (!u.searchParams.has(key)) continue;
    if (!includeOffset && isOffsetKey(key)) continue;
    if (isLimitKey(key)) continue;
    return key;
  }

  const minScore = includeOffset ? 60 : 80;
  let bestKey = null;
  let bestScore = 0;
  for (const key of Array.from(u.searchParams.keys())) {
    if (!includeOffset && isOffsetKey(key)) continue;
    if (isLimitKey(key)) continue;
    const score = getPaginationParamScore(key);
    if (score < minScore) continue;
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  return bestKey;
}

function inferPageParamName(currentUrl, nextUrl) {
  try {
    const cur = new URL(currentUrl || window.location.href, window.location.href);
    const nxt = new URL(nextUrl || window.location.href, window.location.href);
    const keys = new Set([
      ...Array.from(cur.searchParams.keys()),
      ...Array.from(nxt.searchParams.keys())
    ]);

    let best = null;
    for (const key of keys) {
      const a = cur.searchParams.get(key);
      const b = nxt.searchParams.get(key);
      const na = Number(a);
      const nb = Number(b);
      if (!Number.isFinite(na) || !Number.isFinite(nb) || na === nb) continue;

      const keyScore = getPaginationParamScore(key);
      if (keyScore < 60) continue;

      const delta = Math.abs(nb - na);
      const deltaBonus =
        keyScore >= 100
          ? (delta === 1 ? 15 : 0)
          : (delta > 1 ? 12 : 0);
      const score = keyScore + deltaBonus;

      if (!best || score > best.score) {
        best = { key, score };
      }
    }
    if (best?.key) return best.key;
  } catch (e) {}
  return null;
}

function parseNumericPageFromElement(el) {
  if (!el) return null;
  const txt = String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  if (!/^\d{1,5}$/.test(txt)) return null;
  const n = Number(txt);
  return Number.isFinite(n) ? n : null;
}

function isPagerControlDisabled(el) {
  if (!el) return true;
  if (el.disabled) return true;
  if (el.getAttribute?.("disabled") != null) return true;
  if ((el.getAttribute?.("aria-disabled") || "").toLowerCase() === "true") return true;
  const cls = (el.className || "").toString().toLowerCase();
  if (/\bdisabled\b|\bis-disabled\b/.test(cls)) return true;
  return false;
}

function safeAbsolutizeUrl(href, baseUrl) {
  if (!href) return "";
  try {
    return new URL(href, baseUrl || window.location.href).toString();
  } catch (e) {
    return "";
  }
}

function removePopupHashFromUrl(urlLike) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    const hash = String(u.hash || "").replace(/^#/, "");
    if (/(popup|mfp|modal)/i.test(hash)) {
      u.hash = "";
    }
    return u.toString();
  } catch (e) {
    return String(urlLike || "");
  }
}

function sanitizePopupHrefAttribute(rawHref) {
  const raw = String(rawHref || "").trim();
  if (!raw) return raw;
  if (/^#(?:popup|mfp|modal)/i.test(raw)) {
    return "#";
  }
  return removePopupHashFromUrl(raw);
}

function sanitizePopupHashForLocation(rootDoc = document) {
  const doc = rootDoc || document;
  const win = doc.defaultView || window;
  try {
    const href = String(win?.location?.href || "");
    const cleaned = removePopupHashFromUrl(href);
    if (cleaned && href && cleaned !== href && win?.history?.replaceState) {
      win.history.replaceState(null, "", cleaned);
      return true;
    }
  } catch (e) {}
  return false;
}

function sanitizePopupPaginationAnchors(rootDoc = document) {
  const doc = rootDoc || document;
  if (!doc?.querySelectorAll) return 0;

  let changed = 0;
  let anchors = [];
  try {
    anchors = Array.from(doc.querySelectorAll("a[href]"));
  } catch (e) {
    anchors = [];
  }

  for (const a of anchors) {
    try {
      const raw = String(a.getAttribute("href") || "").trim();
      if (!raw || /^javascript:/i.test(raw)) continue;
      if (!/#(?:popup|mfp|modal)/i.test(raw)) continue;
      const cleaned = sanitizePopupHrefAttribute(raw);
      if (!cleaned || cleaned === raw) continue;
      a.setAttribute("href", cleaned);
      changed += 1;
    } catch (e) {}
  }

  return changed;
}

function clickPopupCloseCandidate(el) {
  if (!el) return false;
  try { el.scrollIntoView?.({ block: "center", inline: "center" }); } catch (e) {}
  try { el.focus?.(); } catch (e) {}
  try { el.click?.(); } catch (e) {}
  try {
    el.dispatchEvent?.(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  } catch (e) {}
  return true;
}

function closeBlockingPopupsOnce(rootDoc = document) {
  const doc = rootDoc || document;
  const selectors = [
    ".mfp-close",
    ".modal-close",
    ".popup-close",
    "[aria-label='Close']",
    "[aria-label='close']",
    "[data-dismiss='modal']",
    ".close"
  ];

  for (const sel of selectors) {
    try {
      const el = doc.querySelector(sel);
      if (el && isVisible(el)) {
        return clickPopupCloseCandidate(el);
      }
    } catch (e) {}
  }

  let candidates = [];
  try {
    candidates = Array.from(
      doc.querySelectorAll("button, a, [role='button'], span, div, .mfp-close, .modal-close, .popup-close")
    ).filter((el) => isVisible(el));
  } catch (e) {
    candidates = [];
  }

  const closeBtn = candidates.find((el) => {
    const txt = normalizePagerText(el.innerText || el.textContent || "");
    const aria = normalizePagerText(el.getAttribute?.("aria-label") || "");
    const cls = (el.className || "").toString().toLowerCase();
    return (
      txt === "×" ||
      txt === "x" ||
      /\bclose\b|\bdismiss\b/.test(txt) ||
      /\bclose\b|\bdismiss\b/.test(aria) ||
      /\bmfp-close\b|\bmodal-close\b|\bpopup-close\b/.test(cls)
    );
  });

  if (closeBtn) {
    return clickPopupCloseCandidate(closeBtn);
  }

  return false;
}

function ensurePopupHashGuard(rootDoc = document) {
  const doc = rootDoc || document;
  const win = doc.defaultView || window;
  if (!win) return;

  try { sanitizePopupHashForLocation(doc); } catch (e) {}
  try { sanitizePopupPaginationAnchors(doc); } catch (e) {}

  if (win.__lsPopupHashGuardInstalled) return;
  win.__lsPopupHashGuardInstalled = true;

  const sanitizeNow = () => {
    try { sanitizePopupHashForLocation(doc); } catch (e) {}
    try { sanitizePopupPaginationAnchors(doc); } catch (e) {}
    try { closeBlockingPopupsOnce(doc); } catch (e) {}
  };

  try {
    const historyObj = win.history;
    if (historyObj && typeof historyObj.pushState === "function") {
      const originalPushState = historyObj.pushState.bind(historyObj);
      historyObj.pushState = function patchedPushState(state, title, url) {
        let nextUrl = url;
        try {
          if (typeof nextUrl === "string") {
            nextUrl = removePopupHashFromUrl(nextUrl);
          }
        } catch (e) {}
        const out = originalPushState(state, title, nextUrl);
        sanitizeNow();
        return out;
      };
    }
  } catch (e) {}

  try {
    const historyObj = win.history;
    if (historyObj && typeof historyObj.replaceState === "function") {
      const originalReplaceState = historyObj.replaceState.bind(historyObj);
      historyObj.replaceState = function patchedReplaceState(state, title, url) {
        let nextUrl = url;
        try {
          if (typeof nextUrl === "string") {
            nextUrl = removePopupHashFromUrl(nextUrl);
          }
        } catch (e) {}
        const out = originalReplaceState(state, title, nextUrl);
        sanitizeNow();
        return out;
      };
    }
  } catch (e) {}

  try {
    win.addEventListener("hashchange", sanitizeNow, true);
    win.addEventListener("popstate", sanitizeNow, true);
  } catch (e) {}

  try {
    win.addEventListener("click", (event) => {
      try {
        const target = event?.target;
        const anchor = target && typeof target.closest === "function"
          ? target.closest("a[href]")
          : null;
        if (!anchor) return;
        const raw = String(anchor.getAttribute("href") || "").trim();
        if (!raw || /^javascript:/i.test(raw)) return;
        if (!/#(?:popup|mfp|modal)/i.test(raw)) return;
        const cleaned = sanitizePopupHrefAttribute(raw);
        if (cleaned && cleaned !== raw) {
          anchor.setAttribute("href", cleaned);
        }
      } catch (e) {}
    }, true);
  } catch (e) {}

  try {
    if (typeof win.setInterval === "function") {
      win.__lsPopupHashGuardInterval = win.setInterval(sanitizeNow, 250);
    }
  } catch (e) {}

  try {
    if (typeof MutationObserver !== "undefined" && doc?.documentElement) {
      let scheduled = false;
      const scheduleSanitize = () => {
        if (scheduled) return;
        scheduled = true;
        setTimeout(() => {
          scheduled = false;
          sanitizeNow();
        }, 60);
      };
      const observer = new MutationObserver(scheduleSanitize);
      observer.observe(doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "href", "aria-hidden"]
      });
      win.__lsPopupHashGuardObserver = observer;
    }
  } catch (e) {}
}

function normalizeUrlForSet(url) {
  try {
    const cleaned = removePopupHashFromUrl(url);
    const u = new URL(cleaned, window.location.href);
    u.hash = "";
    return u.toString();
  } catch (e) {
    return String(url || "");
  }
}

function buildManualPaginationRecordKey(rec, pageUrl) {
  const source = normalizeUrlForSet(pageUrl || rec?.source_url || window.location.href);
  const name = normalize(rec?.name || "");
  const address = normalize(rec?.address || "");
  const phone = normalize(rec?.phone || "");
  const raw = normalize(rec?.raw_text || "");

  // Keep strong location identity when available.
  if (name && (address || phone)) {
    return [name, address, phone].join("|");
  }

  // For weaker parses, include page URL + raw text so page-2+ rows are not
  // incorrectly collapsed into page-1 keys.
  if (raw) {
    return [source, raw].join("|");
  }

  return [source, recordKey(rec)].join("|");
}

function getRunningScrapeCount(records) {
  if (!Array.isArray(records) || !records.length) return 0;
  try {
    if (typeof cleanAndDedupeRecords === "function") {
      return cleanAndDedupeRecords(records).length;
    }
  } catch (e) {}
  return records.length;
}

let selectModeFrameAccessNoticeShown = false;

function getDocumentLocationHref(rootDoc) {
  try {
    const href = rootDoc?.defaultView?.location?.href;
    if (href) return String(href);
  } catch (e) {}
  return window.location.href;
}

function collectSameOriginDocuments(rootDoc = document) {
  const queue = [rootDoc || document];
  const out = [];
  const seen = new Set();

  while (queue.length) {
    const doc = queue.shift();
    if (!doc || seen.has(doc)) continue;
    seen.add(doc);
    out.push(doc);

    let frames = [];
    try {
      frames = Array.from(doc.querySelectorAll("iframe, frame"));
    } catch (e) {
      frames = [];
    }

    for (const frame of frames) {
      let childDoc = null;
      try {
        childDoc = frame.contentDocument || frame.contentWindow?.document || null;
      } catch (e) {
        childDoc = null;
      }
      if (!childDoc || seen.has(childDoc)) continue;
      queue.push(childDoc);
    }
  }

  return out;
}

function getLiveElementOwnerDocument(ref) {
  const candidates = [
    ref?.liveEl || null,
    ref?.fingerprint?.liveEl || null
  ];
  for (const el of candidates) {
    if (!el || !el.ownerDocument) continue;
    if (el.isConnected === false) continue;
    return el.ownerDocument;
  }
  return null;
}

function scoreSelectModeDocumentEvidence(doc) {
  if (!doc?.body) return -999;

  let score = 0;
  let text = "";
  try {
    text = String(doc.body.innerText || doc.body.textContent || "");
  } catch (e) {
    text = "";
  }

  const normalizedText = normalizePagerText(text);
  const textLength = normalizedText.length;
  if (textLength < 80) score -= 30;
  else if (textLength < 250) score -= 8;
  else if (textLength > 1000) score += 4;

  let locationLikeNodes = 0;
  try {
    locationLikeNodes = doc.querySelectorAll(
      "article, [class*='location'], [class*='facility'], [class*='hospital'], [class*='card'], [data-location], [data-facility], li"
    ).length;
  } catch (e) {
    locationLikeNodes = 0;
  }
  score += Math.min(30, locationLikeNodes);

  let paginationLikeNodes = 0;
  try {
    paginationLikeNodes = doc.querySelectorAll(
      "nav[aria-label*='pagination' i], .pagination, .pager, [aria-current='page'], a[href*='page='], a[href*='paged='], a[href*='_pagination='], a[aria-label*='next' i], button[aria-label*='next' i]"
    ).length;
  } catch (e) {
    paginationLikeNodes = 0;
  }
  score += Math.min(16, paginationLikeNodes * 2);

  if (/\bno locations?\s+found\b/i.test(text)) score -= 22;

  if (doc === document) {
    let iframeCount = 0;
    try {
      iframeCount = doc.querySelectorAll("iframe, frame").length;
    } catch (e) {
      iframeCount = 0;
    }
    if (iframeCount > 0 && /\bno locations?\s+found\b/i.test(text)) score -= 28;
    if (/\biframe\b/i.test(text)) score -= 8;
  } else {
    // Same-origin child docs should win when evidence is similar.
    score += 6;
  }

  return score;
}

function resolveSelectModeRootDocument(recordsContainerSelector, pagerContainerSelector) {
  const liveDoc =
    getLiveElementOwnerDocument(recordsContainerSelector) ||
    getLiveElementOwnerDocument(pagerContainerSelector);
  if (liveDoc?.body) return liveDoc;

  const docs = collectSameOriginDocuments(document);
  if (docs.length <= 1) {
    if (!selectModeFrameAccessNoticeShown) {
      let iframeCount = 0;
      try {
        iframeCount = document.querySelectorAll("iframe, frame").length;
      } catch (e) {
        iframeCount = 0;
      }
      if (iframeCount > 0) {
        log(
          `Detected ${iframeCount} embedded frame(s); scraping will stay on the outer page unless same-origin frame access is available.`
        );
      }
      selectModeFrameAccessNoticeShown = true;
    }
    return document;
  }

  const recordsFingerprint =
    recordsContainerSelector?.fingerprint &&
    typeof recordsContainerSelector.fingerprint === "object"
      ? recordsContainerSelector.fingerprint
      : recordsContainerSelector;
  const recordsSelector =
    recordsContainerSelector?.selector &&
    typeof recordsContainerSelector.selector === "string"
      ? recordsContainerSelector.selector
      : "";

  let bestDoc = document;
  let bestScore = -1;

  for (const doc of docs) {
    let score = scoreSelectModeDocumentEvidence(doc);

    try {
      const recCandidate = resolveElementReference(recordsFingerprint, doc, {
        visibleOnly: true,
        selector: "main, section, div, article, ul, ol, table, tbody",
        minScore: 8
      });
      if (recCandidate) score += 12;
    } catch (e) {}

    if (recordsSelector) {
      try {
        const recBySelector = doc.querySelector(recordsSelector);
        if (recBySelector && isVisible(recBySelector)) score += 9;
      } catch (e) {}
    }

    try {
      const pagerCandidate = resolveElementReference(pagerContainerSelector, doc, {
        visibleOnly: true,
        selector: "nav, [role='navigation'], .pagination, .pager, ul, ol, div, section",
        minScore: 6
      });
      if (pagerCandidate) score += 8;
    } catch (e) {}

    if (score > bestScore) {
      bestScore = score;
      bestDoc = doc;
    }
  }

  return bestDoc || document;
}

function resolveRecordsContainerForSelectMode(recordsContainerSelector, rootDoc) {
  const doc = rootDoc || resolveSelectModeRootDocument(recordsContainerSelector, null);
  const fingerprint =
    recordsContainerSelector?.fingerprint &&
    typeof recordsContainerSelector.fingerprint === "object"
      ? recordsContainerSelector.fingerprint
      : recordsContainerSelector;

  let resolved = resolveElementReference(fingerprint, doc, {
    visibleOnly: true,
    selector: "main, section, div, article, ul, ol, table, tbody",
    minScore: 8
  });
  if (resolved) return resolved;

  const fallbackSelector =
    recordsContainerSelector?.selector &&
    typeof recordsContainerSelector.selector === "string"
      ? recordsContainerSelector.selector
      : "";
  if (fallbackSelector) {
    try {
      resolved = doc.querySelector(fallbackSelector);
      if (resolved && isVisible(resolved)) return resolved;
    } catch (e) {}
  }

  if (recordsContainerSelector?.liveEl && recordsContainerSelector.liveEl.isConnected) {
    return recordsContainerSelector.liveEl;
  }

  return null;
}

function resolvePagerScopeForSelectMode(pagerContainerSelector, recordsContainerSelector, rootDoc) {
  const doc = rootDoc || resolveSelectModeRootDocument(recordsContainerSelector, pagerContainerSelector);
  const explicit = resolveElementReference(pagerContainerSelector, doc, {
    visibleOnly: true,
    selector: "nav, [role='navigation'], .pagination, .pager, ul, ol, div, section",
    minScore: 6
  });
  if (explicit) return explicit;

  const containerEl = resolveRecordsContainerForSelectMode(recordsContainerSelector, doc);
  if (typeof getPaginationScope === "function") {
    try {
      const inferred = getPaginationScope({
        container: containerEl,
        resultsContainer: containerEl,
        pagerContainerSelector: null,
        rootDoc: doc
      });
      if (inferred) return inferred;
    } catch (e) {}
  }

  const fallback =
    doc.querySelector("nav[aria-label*='pagination' i]") ||
    doc.querySelector("[role='navigation'][aria-label*='pagination' i]") ||
    doc.querySelector(".pagination, .pager, .paginationjs");
  return fallback || null;
}

function getCurrentPageNumberFromScope(scope) {
  const root = scope || document;

  const active =
    root.querySelector?.("[aria-current='page']") ||
    root.querySelector?.(".active, .current, .is-active, .selected");
  const activeNum = parseNumericPageFromElement(active);
  if (activeNum != null) return activeNum;

  const candidates = Array.from(root.querySelectorAll("a, button, span, li"));
  for (const el of candidates) {
    const n = parseNumericPageFromElement(el);
    if (n == null) continue;
    const cls = (el.className || "").toString().toLowerCase();
    const parentCls = (el.parentElement?.className || "").toString().toLowerCase();
    if (
      (el.getAttribute?.("aria-current") || "").toLowerCase() === "page" ||
      /\bactive\b|\bcurrent\b|\bis-active\b|\bselected\b/.test(cls + " " + parentCls)
    ) {
      return n;
    }
  }

  for (const candidate of getPaginationTextContextCandidates(root)) {
    const pageInfo = extractPageInfoFromText(candidate?.innerText || candidate?.textContent || "");
    if (pageInfo?.current != null) return pageInfo.current;
  }

  return null;
}

function getCurrentPageLabelFromScope(scope) {
  const num = getCurrentPageNumberFromScope(scope);
  if (num != null) return String(num);
  const rootDoc = scope?.ownerDocument || document;
  const active =
    (scope || rootDoc).querySelector?.("[aria-current='page'], .active, .current, .is-active, .selected");
  if (active) return normalizePagerText(active.innerText || active.textContent || "");
  return "";
}

function getPageNumberFromUrl(urlLike) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    for (const key of PAGE_NUMBER_PARAM_CANDIDATES) {
      const raw = u.searchParams.get(key);
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0 && !isOffsetKey(key) && !isLimitKey(key)) return n;
    }

    let best = null;
    for (const key of Array.from(u.searchParams.keys())) {
      const score = getPaginationParamScore(key);
      if (score < 80) continue;
      const raw = u.searchParams.get(key);
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (!best || score > best.score) {
        best = { n, score };
      }
    }
    if (best) return best.n;
  } catch (e) {}
  return null;
}

function setPageNumberInUrl(urlLike, pageNum, forcedKey) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    let matchedKey = normalizeQueryParamKey(forcedKey);
    if (!matchedKey) matchedKey = resolveBestExistingPageParamKey(u);
    if (!matchedKey) matchedKey = forcedKey || "page";

    u.searchParams.set(matchedKey, String(pageNum));
    u.hash = "";
    return u.toString();
  } catch (e) {
    return "";
  }
}

function getZeroIndexedPageNumberFromUrl(urlLike) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    const candidates = ["page", "Page", "index", "Index", "idx", "pageIndex", "page_index"];
    for (const key of candidates) {
      const raw = u.searchParams.get(key);
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  } catch (e) {}
  return null;
}

function getUiPageNumberFromUrl(urlLike) {
  const zeroIndexed = getZeroIndexedPageNumberFromUrl(urlLike);
  if (zeroIndexed != null) return zeroIndexed + 1;
  return getPageNumberFromUrl(urlLike);
}

function setUiPageNumberInUrl(urlLike, uiPageNum, forcedKey) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    let matchedKey = normalizeQueryParamKey(forcedKey);
    if (!matchedKey) matchedKey = resolveBestExistingPageParamKey(u);
    if (!matchedKey) matchedKey = forcedKey || "page";

    const currentRaw = u.searchParams.get(matchedKey);
    const currentNum = Number(currentRaw);
    const shouldUseZeroIndex =
      Number.isFinite(currentNum) &&
      currentNum === 0 &&
      /^(page|Page|index|Index|idx|pageIndex|page_index)$/.test(matchedKey);

    const nextNum = shouldUseZeroIndex
      ? Math.max(0, Number(uiPageNum) - 1)
      : Number(uiPageNum);

    u.searchParams.set(matchedKey, String(nextNum));
    u.hash = "";
    return u.toString();
  } catch (e) {
    return setPageNumberInUrl(urlLike, uiPageNum, forcedKey);
  }
}

function getNumericQueryParam(urlLike, key) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    const raw = u.searchParams.get(key);
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch (e) {
    return null;
  }
}

function setNumericQueryParamInUrl(urlLike, key, numericValue) {
  try {
    const u = new URL(urlLike || window.location.href, window.location.href);
    u.searchParams.set(key, String(numericValue));
    u.hash = "";
    return u.toString();
  } catch (e) {
    return "";
  }
}

function getMaxPageNumberFromPagerHrefs(scope) {
  const root = scope || document;
  const baseUrl = getDocumentLocationHref(root?.ownerDocument || document);
  const links = Array.from(root.querySelectorAll("a[href], button[data-href], [role='button'][data-href]"));
  let maxPage = null;

  for (const el of links) {
    const href =
      el.getAttribute?.("href") ||
      el.getAttribute?.("data-href") ||
      "";
    if (!href) continue;

    let absUrl = "";
    try {
      absUrl = new URL(href, baseUrl).toString();
    } catch (e) {
      absUrl = "";
    }
    if (!absUrl) continue;

    const uiPage = getUiPageNumberFromUrl(absUrl);
    if (uiPage == null) continue;
    maxPage = maxPage == null ? uiPage : Math.max(maxPage, uiPage);
  }

  return maxPage;
}

function getMaxPageNumberFromScope(scope) {
  const root = scope || document;

  const nums = Array.from(root.querySelectorAll?.("a, button, span, li") || [])
    .map((el) => parseNumericPageFromElement(el))
    .filter((n) => n != null);

  let maxNum = nums.length ? Math.max(...nums) : null;

  for (const candidate of getPaginationTextContextCandidates(root)) {
    const pageInfo = extractPageInfoFromText(candidate?.innerText || candidate?.textContent || "");
    if (pageInfo?.total != null) {
      maxNum = maxNum == null ? pageInfo.total : Math.max(maxNum, pageInfo.total);
    }
  }

  const hrefMax = getMaxPageNumberFromPagerHrefs(root);
  if (hrefMax != null) {
    maxNum = maxNum == null ? hrefMax : Math.max(maxNum, hrefMax);
  }

  return maxNum;
}

function buildPagesFromPagerLinks(scope, currentUrl) {
  const numericTargets = collectNumericPageUrlsFromScope(scope);
  if (!numericTargets.length) return [];

  const normalizedCurrent = normalizeUrlForSet(removePopupHashFromUrl(currentUrl || window.location.href));
  const seen = new Set();
  const pages = [];

  pages.push({
    n: getCurrentPageNumberFromScope(scope) || getUiPageNumberFromUrl(normalizedCurrent) || 1,
    url: normalizedCurrent,
    isCurrent: true
  });
  seen.add(normalizedCurrent);

  for (const target of numericTargets) {
    const normalized = normalizeUrlForSet(removePopupHashFromUrl(target.url));
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    pages.push({
      n: target.n,
      url: normalized,
      isCurrent: normalized === normalizedCurrent
    });
  }

  return pages.sort((a, b) => (a.n || 0) - (b.n || 0));
}

function buildFinitePageTargetsFromScope(scope, currentUrl) {
  const normalizedCurrent = normalizeUrlForSet(removePopupHashFromUrl(currentUrl || window.location.href));
  const currentPage =
    getCurrentPageNumberFromScope(scope) ||
    getUiPageNumberFromUrl(normalizedCurrent) ||
    1;
  const maxPage =
    getMaxPageNumberFromScope(scope) ||
    currentPage;

  const nextControl = findNextPageControlInScope(scope);
  const nextHref = removePopupHashFromUrl(getPaginationHref(nextControl));
  const inferredPageKey = nextHref ? inferPageParamName(normalizedCurrent, nextHref) : null;
  const hasPageInUrl = getUiPageNumberFromUrl(normalizedCurrent) != null || !!inferredPageKey;
  const canSynthesizeByUrl = hasPageInUrl && (getUiPageNumberFromUrl(normalizedCurrent) != null || !!inferredPageKey);
  const pagerRoot = scope || document;
  const hasPageCountText = (() => {
    try {
      for (const candidate of getPaginationTextContextCandidates(scope)) {
        const text = (candidate?.innerText || candidate?.textContent || "").trim();
        if (/\bpage\s+\d+\s+(of|\/)\s+\d+\b/i.test(text)) return true;
      }
    } catch (e) {}
    return false;
  })();
  const hasExplicitLastLikeControl = (() => {
    try {
      const controls = Array.from(scope?.querySelectorAll?.("a, button, [role='button'], li, span") || []);
      return controls.some((el) => {
        const txt = normalizePagerText(el.innerText || el.textContent || "");
        const href = getPaginationHref(el);
        const hrefPage = href ? getUiPageNumberFromUrl(href) : null;
        return (
          /\blast\b|\bfinal\b|\bend\b/.test(txt) ||
          /»»|>>/.test(txt) ||
          (Number.isFinite(hrefPage) && hrefPage >= 15)
        );
      });
    } catch (e) {}
    return false;
  })();
  const likelyCondensedPager =
    !!nextControl &&
    Number.isFinite(Number(maxPage)) &&
    Number(maxPage) >= Number(currentPage || 1) &&
    Number(maxPage) <= 12 &&
    !hasPageCountText &&
    hasExplicitLastLikeControl;
  // Many sites render only a small visible page window (e.g. 1..9) with next/last arrows.
  // In those cases, treat visible max as a lower bound and probe forward until stop signals.
  const planMaxPage = canSynthesizeByUrl && likelyCondensedPager
    ? 120
    : Number(maxPage || currentPage || 1);

  // Some sites use offset-like params (e.g. Index=0,20,40...) instead of
  // simple page numbers. Derive the step from current->next when available.
  const currentParamValue = inferredPageKey
    ? getNumericQueryParam(normalizedCurrent, inferredPageKey)
    : null;
  const nextParamValue = inferredPageKey
    ? getNumericQueryParam(nextHref, inferredPageKey)
    : null;
  let inferredParamStep = 1;
  if (
    Number.isFinite(currentParamValue) &&
    Number.isFinite(nextParamValue) &&
    Number(nextParamValue) !== Number(currentParamValue)
  ) {
    const delta = Number(nextParamValue) - Number(currentParamValue);
    if (delta > 0) inferredParamStep = delta;
  }

  if (hasPageInUrl && planMaxPage >= 2) {
    const pages = [];
    for (let n = 1; n <= Math.min(120, planMaxPage); n++) {
      let rawUrl = "";

      if (
        inferredPageKey &&
        Number.isFinite(currentParamValue) &&
        Number.isFinite(currentPage) &&
        Number.isFinite(inferredParamStep) &&
        inferredParamStep > 0
      ) {
        const targetParamValue =
          Number(currentParamValue) + (Number(n) - Number(currentPage)) * Number(inferredParamStep);
        if (targetParamValue < 0) continue;
        rawUrl = setNumericQueryParamInUrl(normalizedCurrent, inferredPageKey, targetParamValue);
      } else {
        rawUrl = setUiPageNumberInUrl(normalizedCurrent, n, inferredPageKey || undefined);
      }

      const url = normalizeUrlForSet(rawUrl);
      if (!url) continue;
      pages.push({
        n,
        url,
        isCurrent: n === currentPage
      });
    }
    return pages;
  }

  return buildPagesFromPagerLinks(scope, normalizedCurrent);
}

function getPageContentSignatureForSelectMode(recordsContainerSelector, itemSelector, rootDoc) {
  const container = resolveRecordsContainerForSelectMode(recordsContainerSelector, rootDoc);
  if (!container) return "";

  let items = [];
  if (typeof getPaginationItems === "function") {
    try {
      items = getPaginationItems(container, itemSelector);
    } catch (e) {
      items = [];
    }
  }
  if (!items.length) {
    items = Array.from(container.children || []).filter((el) => (el.innerText || "").trim().length > 0);
  }
  if (!items.length) return "";

  return normalize(
    items
      .slice(0, 3)
      .map((el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 250))
      .join(" || ")
  );
}

function getFirstItemSignatureForSelectMode(recordsContainerSelector, itemSelector, rootDoc) {
  return getPageContentSignatureForSelectMode(recordsContainerSelector, itemSelector, rootDoc);
}

function collectRecordsFromResolvedContainer(containerEl, itemSelector, seenKeys, pageUrl) {
  if (!containerEl) return [];
  const pageSeen = new Set();
  let items = [];

  if (typeof getPaginationItems === "function") {
    try {
      items = getPaginationItems(containerEl, itemSelector);
    } catch (e) {
      items = [];
    }
  }
  if (!items.length) {
    items = Array.from(containerEl.children || []).filter((el) => (el.innerText || "").trim().length > 0);
  }

  const out = [];
  for (const item of items) {
    let rec = parseManualRecordFromElement(item) || parseRecordFromElement(item);
    if (!rec) {
      rec = parseOneLineLocationText(item.innerText || item.textContent || "", pageUrl || window.location.href);
    }
    if (!rec && typeof buildFallbackRecordFromElement === "function") {
      rec = buildFallbackRecordFromElement(item, pageUrl || window.location.href);
    }
    if (!rec) continue;
    rec.source_url = rec.source_url || pageUrl || window.location.href;
    const localKey = buildManualPaginationRecordKey(rec, pageUrl || rec.source_url || window.location.href);
    if (pageSeen.has(localKey)) continue;
    pageSeen.add(localKey);
    if (seenKeys && seenKeys.has(localKey)) continue;
    if (seenKeys) seenKeys.add(localKey);
    out.push(rec);
  }
  return out;
}

function getContainerReferenceForCollection(recordsContainerSelector) {
  if (recordsContainerSelector?.fingerprint && typeof recordsContainerSelector.fingerprint === "object") {
    return recordsContainerSelector.fingerprint;
  }
  return recordsContainerSelector;
}

function collectNumericPageUrlsFromScope(scope) {
  if (!scope) return [];
  const links = Array.from(scope.querySelectorAll("a[href]"));
  const map = new Map();
  const baseUrl = getDocumentLocationHref(scope?.ownerDocument || document);
  for (const a of links) {
    const n = parseNumericPageFromElement(a);
    if (n == null) continue;
    const href = a.getAttribute("href");
    if (isBadPaginationHref(href)) continue;
    const abs = safeAbsolutizeUrl(href, baseUrl);
    if (!abs) continue;
    if (!map.has(n)) map.set(n, abs);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([n, url]) => ({ n, url }));
}

function findLoadMoreControl(root = document) {
  const scope = root || document;
  const controls = Array.from(scope.querySelectorAll("button, a, [role='button']"))
    .filter((el) => isVisible(el))
    .filter((el) => !isPagerControlDisabled(el));

  return controls.find((el) => {
    const txt = normalizePagerText(el.innerText || el.textContent || "");
    return /\bload more\b|\bshow more\b|\bmore results\b|\bsee more\b/.test(txt);
  }) || null;
}

function getVisibleResultItemsForLoadMore(recordsContainerSelector, itemSelector, rootDoc) {
  const container = resolveRecordsContainerForSelectMode(recordsContainerSelector, rootDoc);
  if (!container) return [];

  if (typeof getPaginationItems === "function") {
    try {
      const items = getPaginationItems(container, itemSelector);
      if (items && items.length) return items.filter((el) => isVisible(el));
    } catch (e) {}
  }

  let items = [];
  if (itemSelector) {
    try {
      items = Array.from(container.querySelectorAll(itemSelector));
    } catch (e) {
      items = [];
    }
  }

  if (!items.length) {
    items = Array.from(container.children || []);
  }

  return items.filter((el) => isVisible(el) && (el.innerText || "").trim().length > 0);
}

function getLoadMoreContentSignature(recordsContainerSelector, itemSelector, rootDoc) {
  const items = getVisibleResultItemsForLoadMore(recordsContainerSelector, itemSelector, rootDoc);
  if (!items.length) return "";

  return normalize(
    items
      .slice(0, Math.min(5, items.length))
      .map((el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 250))
      .join(" || ")
  );
}

function hasLoadingPlaceholder(root = document) {
  const scope = root || document;
  const txt = normalizePagerText(scope.innerText || scope.textContent || "");
  return /\bloading\b/.test(txt);
}

async function waitForLoadMoreResults(
  oldCount,
  oldSignature,
  recordsContainerSelector,
  itemSelector,
  rootDoc,
  timeoutMs = 15000
) {
  const timeout = Math.max(3000, Number(timeoutMs) || 15000);
  const started = Date.now();

  while (Date.now() - started < timeout) {
    await checkPause();
    const effectiveDoc =
      resolveSelectModeRootDocument(recordsContainerSelector, null) ||
      rootDoc ||
      document;
    closeBlockingPopups(effectiveDoc);
    const newItems = getVisibleResultItemsForLoadMore(recordsContainerSelector, itemSelector, effectiveDoc);
    const newCount = newItems.length;
    const newSignature = getLoadMoreContentSignature(recordsContainerSelector, itemSelector, effectiveDoc);
    const btn = findLoadMoreControl(effectiveDoc);

    const countIncreased = newCount > oldCount;
    const contentChanged = !!(newSignature && oldSignature && newSignature !== oldSignature);
    const loadingGone = !hasLoadingPlaceholder(effectiveDoc);

    if ((countIncreased || contentChanged) && loadingGone) {
      return true;
    }

    if (!btn && loadingGone) {
      return countIncreased || contentChanged;
    }

    await sleep(350);
  }

  return false;
}

function isLoadMorePagerScope(scope) {
  const btn = findLoadMoreControl(scope || document);
  return !!btn;
}

function closeBlockingPopups(rootDoc = document) {
  const doc = rootDoc || document;
  ensurePopupHashGuard(doc);
  let didClose = false;

  try {
    if (sanitizePopupHashForLocation(doc)) didClose = true;
  } catch (e) {}

  // Run multiple quick passes so hash-triggered popup + late-mounted close button
  // both get handled in a single call site.
  for (let i = 0; i < 3; i++) {
    try {
      if (closeBlockingPopupsOnce(doc)) {
        didClose = true;
      }
    } catch (e) {}
  }

  return didClose;
}

function dispatchPaginationClick(el) {
  if (!el) return;
  ensurePopupHashGuard(el?.ownerDocument || document);
  try { el.scrollIntoView?.({ block: "center", inline: "center" }); } catch (e) {}
  try { el.focus?.(); } catch (e) {}

  const anchor =
    el.tagName === "A"
      ? el
      : (typeof el.closest === "function" ? el.closest("a[href]") : null);
  if (anchor) {
    try {
      const anchorHref = String(anchor.getAttribute("href") || "").trim();
      if (anchorHref && !/^javascript:/i.test(anchorHref)) {
        const cleanedHref = sanitizePopupHrefAttribute(anchorHref);
        if (cleanedHref && cleanedHref !== anchorHref) {
          anchor.setAttribute("href", cleanedHref);
        }
      }
    } catch (e) {}
  }
  const rawHref = (anchor?.getAttribute?.("href") || "").trim();
  const javascriptHref = !!rawHref && /^javascript:/i.test(rawHref);

  // Some sites wire pagination via javascript: URLs. Trigger click handlers but
  // block the JS-URL default navigation to avoid CSP violations/noise.
  if (javascriptHref && anchor) {
    const preventJsHrefNav = (event) => {
      try { event.preventDefault(); } catch (e) {}
      try { event.stopPropagation(); } catch (e) {}
    };

    try { anchor.addEventListener("click", preventJsHrefNav, true); } catch (e) {}
    try {
      anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      if (el !== anchor) {
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      }
    } catch (e) {
      try { anchor.click?.(); } catch (e2) {}
    } finally {
      try { anchor.removeEventListener("click", preventJsHrefNav, true); } catch (e) {}
    }
    return;
  }

  try { el.click?.(); } catch (e) {}
}

function getPaginationHref(control) {
  if (!control) return "";
  const anchor =
    control.tagName === "A"
      ? control
      : (typeof control.closest === "function" ? control.closest("a[href]") : null);
  if (!anchor) return "";

  const href = anchor.getAttribute?.("href") || anchor.href || "";
  if (!href || isBadPaginationHref(href)) return "";
  return removePopupHashFromUrl(
    safeAbsolutizeUrl(href, getDocumentLocationHref(anchor.ownerDocument || document))
  );
}

function isNavigationPagerControl(el) {
  const nextHref = getPaginationHref(el);
  if (!nextHref) return false;

  try {
    const nextUrl = new URL(nextHref, window.location.href);
    const currentUrl = new URL(window.location.href);
    nextUrl.hash = "";
    currentUrl.hash = "";
    if (nextUrl.toString() === currentUrl.toString()) return false;

    const sameOrigin = nextUrl.origin === currentUrl.origin;
    const samePath = nextUrl.pathname === currentUrl.pathname;
    const onlySearchChanged = nextUrl.search !== currentUrl.search;

    // For normal same-page query-param pagination, keep live click mode.
    if (sameOrigin && samePath && onlySearchChanged) {
      return false;
    }

    // Use fetch fallback only for real page navigations.
    if (!sameOrigin) return true;
    if (!samePath) return true;

    return false;
  } catch (e) {
    return false;
  }
}

function findNextPageControlInScope(scope) {
  const root = scope || document;

  if (typeof detectPaginationModel === "function") {
    try {
      const model = detectPaginationModel({
        pagerScope: root,
        container: null,
        itemSelector: null
      });
      const control = model?.nextPageEl || model?.nextEl || model?.loadMoreEl || null;
      if (control && !isPagerControlDisabled(control) && isVisible(control)) return control;
    } catch (e) {}
  }

  const controls = Array.from(root.querySelectorAll("a, button, [role='button'], li, span"))
    .filter((el) => isVisible(el))
    .filter((el) => !isPagerControlDisabled(el));

  const currentNum = getCurrentPageNumberFromScope(root);
  if (currentNum != null) {
    const numeric = controls
      .map((el) => ({ el, n: parseNumericPageFromElement(el) }))
      .filter((x) => x.n != null)
      .sort((a, b) => a.n - b.n);
    const nextNumeric = numeric.find((x) => x.n === currentNum + 1);
    if (nextNumeric) return nextNumeric.el;
  }

  const textNext = controls.find((el) => {
    const txt = normalizePagerText(el.innerText || el.textContent || "");
    return /\bnext\b|\bnext page\b/.test(txt);
  });
  if (textNext) return textNext;

  const arrowNext = controls.find((el) => {
    const raw = String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    const txt = normalizePagerText(raw);
    return txt === ">>" || txt === ">" || /[\u00bb\u203a\u2192]/.test(raw);
  });
  if (arrowNext) return arrowNext;

  return null;
}

async function waitForManualPageAdvance(oldPageLabel, oldContentSignature, recordsContainerSelector, itemSelector, timeoutMs) {
  const timeout = Math.max(3000, Number(timeoutMs) || 15000);
  const started = Date.now();

  while (Date.now() - started < timeout) {
    await checkPause();
    const rootDoc = resolveSelectModeRootDocument(recordsContainerSelector, null);
    closeBlockingPopups(rootDoc);
    const scope = resolvePagerScopeForSelectMode(null, recordsContainerSelector, rootDoc);
    const currentPageNum = getCurrentPageNumberFromScope(scope);
    const currentLabel = getCurrentPageLabelFromScope(scope);
    const urlPageNum = getUiPageNumberFromUrl(getDocumentLocationHref(rootDoc));
    const newPageLabel = currentPageNum != null
      ? String(currentPageNum)
      : (currentLabel || (urlPageNum != null ? String(urlPageNum) : ""));

    const newContentSignature = getPageContentSignatureForSelectMode(
      recordsContainerSelector,
      itemSelector,
      rootDoc
    );
    const pageChanged = !!(newPageLabel && oldPageLabel && newPageLabel !== oldPageLabel);
    const contentChanged = !!(newContentSignature && oldContentSignature && newContentSignature !== oldContentSignature);

    if (pageChanged && contentChanged) {
      return true;
    }

    await sleep(350);
  }

  return false;
}

function getResolvedCurrentPage(recordsContainerSelector) {
  const rootDoc = resolveSelectModeRootDocument(recordsContainerSelector, null);
  const scope = resolvePagerScopeForSelectMode(null, recordsContainerSelector, rootDoc);
  const currentPageNum = getCurrentPageNumberFromScope(scope);
  if (currentPageNum != null) return currentPageNum;

  const label = getCurrentPageLabelFromScope(scope);
  const labelNum = Number(label);
  if (Number.isFinite(labelNum)) return labelNum;

  const urlNum = getUiPageNumberFromUrl(getDocumentLocationHref(rootDoc));
  if (urlNum != null) return urlNum;

  return null;
}

async function fetchHtmlDocumentWithRetry(url, attempts = 3, delayMs = 800) {
  let lastErr = null;

  for (let i = 1; i <= attempts; i++) {
    try {
      return await fetchHtmlDocument(url);
    } catch (e) {
      lastErr = e;
      if (i < attempts) await sleep(delayMs * i);
    }
  }

  throw lastErr;
}

async function scrapeSelectModeByLoadMore(recordsContainerSelector, itemSelector, pagerContainerSelector) {
  const seenKeys = new Set();
  const allRecords = [];
  const seenStates = new Set();
  const maxClicks = 200;
  let steps = 0;

  while (steps < maxClicks) {
    await checkPause();
    const rootDoc = resolveSelectModeRootDocument(recordsContainerSelector, pagerContainerSelector);
    closeBlockingPopups(rootDoc);
    const rootHref = removePopupHashFromUrl(getDocumentLocationHref(rootDoc));

    const liveContainer = resolveRecordsContainerForSelectMode(recordsContainerSelector, rootDoc);

    let recs = collectRecordsFromResolvedContainer(
      liveContainer,
      itemSelector,
      null,
      rootHref
    );

    if (!recs.length) {
      const containerRef = getContainerReferenceForCollection(recordsContainerSelector);
      recs = collectRecordsForPage("", new Set(), containerRef, itemSelector, rootDoc, {
        allowManualFallback: true
      });
    }

    const accepted = [];
    for (const rec of recs) {
      rec.source_url = rec.source_url || rootHref;
      const key = buildManualPaginationRecordKey(rec, rec.source_url || rootHref);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      accepted.push(rec);
    }

    allRecords.push(...accepted);
    currentScrapeRecordsRef = allRecords;

    const itemsNow = getVisibleResultItemsForLoadMore(recordsContainerSelector, itemSelector, rootDoc);
    const countNow = itemsNow.length;
    const sigNow = getLoadMoreContentSignature(recordsContainerSelector, itemSelector, rootDoc);
    const stateKey = `${countNow}|${sigNow}`;

    if (seenStates.has(stateKey)) {
      log("Load-more state repeated; stopping to avoid loop.");
      break;
    }
    seenStates.add(stateKey);

    const progress = Math.min(99, ((steps + 1) / maxClicks) * 100);
    const runningCount = getRunningScrapeCount(allRecords);
    updateStatusOverlay(
      progress,
      "Scraping loaded results",
      `Visible cards: ${countNow} | Locations so far: ${runningCount}`
    );
    if (typeof setStatusOverlayLiveDetail === "function") {
      setStatusOverlayLiveDetail(
        `Load more step ${steps + 1} | Visible cards: ${countNow} | Locations so far: ${runningCount}`
      );
    }

    const pagerScope = resolvePagerScopeForSelectMode(pagerContainerSelector, recordsContainerSelector, rootDoc);
    const loadMoreBtn = findLoadMoreControl(pagerScope || rootDoc);
    if (!loadMoreBtn || isPagerControlDisabled(loadMoreBtn)) {
      log("No load-more control found; stopping.");
      return {
        records: allRecords,
        navigated: steps > 0,
        mode: "load_more_complete"
      };
    }

    dispatchPaginationClick(loadMoreBtn);

    const advanced = await waitForLoadMoreResults(
      countNow,
      sigNow,
      recordsContainerSelector,
      itemSelector,
      rootDoc,
      15000
    );
    closeBlockingPopups(rootDoc);

    if (!advanced) {
      log("Load-more did not add visible results; stopping.");
      break;
    }

    steps += 1;
  }

  return {
    records: allRecords,
    navigated: steps > 0,
    mode: "load_more_partial"
  };
}

async function scrapeSelectModeByFiniteFetchPages(
  recordsContainerSelector,
  itemSelector,
  pagerContainerSelector,
  options = {}
) {
  const silent = !!options.silent;
  const rootDoc = resolveSelectModeRootDocument(recordsContainerSelector, pagerContainerSelector);
  const scope = resolvePagerScopeForSelectMode(pagerContainerSelector, recordsContainerSelector, rootDoc);
  if (typeof fetchHtmlDocument !== "function") return null;

  const currentUrl = normalizeUrlForSet(removePopupHashFromUrl(getDocumentLocationHref(rootDoc)));
  let pages = buildFinitePageTargetsFromScope(scope, currentUrl);

  if (!pages || pages.length < 2) return null;

  const seenKeys = new Set();
  const allRecords = [];
  const totalPages = Math.min(120, pages.length);
  let pagesWithRecords = 0;
  let nonFirstPagesWithRecords = 0;
  let attemptedPages = 0;
  let completedPages = 0;
  const failedPages = [];
  let consecutiveNoProgressPages = 0;
  const maxKnownPageNumber = pages.reduce((max, page) => {
    const n = Number(page?.n);
    return Number.isFinite(n) ? Math.max(max, n) : max;
  }, 0);
  if (typeof setStatusOverlayLiveDetail === "function") {
    setStatusOverlayLiveDetail(`Preparing pagination fetch plan (${totalPages} pages)...`);
  }

  for (let i = 0; i < totalPages; i++) {
    await checkPause();
    attemptedPages += 1;
    const p = pages[i];
    const percent = Math.min(99, ((i + 1) / Math.max(1, totalPages)) * 100);
    const urlPageNum = getUiPageNumberFromUrl(p?.url || "");
    const pageDisplay = Number.isFinite(Number(p?.n))
      ? Number(p.n)
      : (urlPageNum != null ? urlPageNum : (i + 1));
    const totalDisplay = maxKnownPageNumber > 0 ? maxKnownPageNumber : totalPages;
    const liveTotalBefore = getRunningScrapeCount(allRecords);
    if (typeof setStatusOverlayLiveDetail === "function") {
      setStatusOverlayLiveDetail(
        `Checking page ${pageDisplay} of ${totalDisplay} | Locations so far: ${liveTotalBefore}`
      );
    }
    if (!silent) {
      updateStatusOverlay(
        percent,
        `Scraping page ${pageDisplay}`,
        `Current page: ${pageDisplay} of ${totalDisplay} | Locations so far: ${liveTotalBefore}`
      );
    }

    let doc = null;
    if (p.isCurrent) {
      closeBlockingPopups(rootDoc);
      doc = rootDoc;
    } else {
      try {
        const cleanPageUrl = removePopupHashFromUrl(p.url);
        doc = await fetchHtmlDocumentWithRetry(cleanPageUrl, 3, 800);
      } catch (e) {
        log(`Fetch page ${pageDisplay} failed after retries: ${e}`);
        failedPages.push(pageDisplay);
        consecutiveNoProgressPages += 1;
        if (typeof setStatusOverlayLiveDetail === "function") {
          setStatusOverlayLiveDetail(
            `Skipping page ${pageDisplay} after retries | Locations so far: ${getRunningScrapeCount(allRecords)}`
          );
        }
        if (!silent) {
          updateStatusOverlay(
            percent,
            `Skipping page ${pageDisplay}`,
            `Current page: ${pageDisplay} of ${totalDisplay} | Locations so far: ${getRunningScrapeCount(allRecords)}`
          );
        }
        if (consecutiveNoProgressPages >= 3) {
          log("Stopping finite-fetch after repeated empty/failed pages.");
          break;
        }
        continue;
      }
    }

    const containerRef = getContainerReferenceForCollection(recordsContainerSelector);
    const recs = collectRecordsForPage("", new Set(), containerRef, itemSelector, doc, {
      allowManualFallback: true
    });
    const accepted = [];
    for (const rec of recs) {
      const cleanSourceUrl = removePopupHashFromUrl(p.url);
      rec.source_url = cleanSourceUrl;
      const key = buildManualPaginationRecordKey(rec, cleanSourceUrl);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      accepted.push(rec);
    }
    if (accepted.length > 0) {
      pagesWithRecords += 1;
      if (i > 0) nonFirstPagesWithRecords += 1;
      consecutiveNoProgressPages = 0;
    } else {
      consecutiveNoProgressPages += 1;
    }
    allRecords.push(...accepted);
    completedPages += 1;
    currentScrapeRecordsRef = allRecords;
    const liveTotalAfter = getRunningScrapeCount(allRecords);
    if (typeof setStatusOverlayLiveDetail === "function") {
      setStatusOverlayLiveDetail(
        `Checked page ${pageDisplay} of ${totalDisplay} | Locations so far: ${liveTotalAfter}`
      );
    }
    if (!silent) {
      updateStatusOverlay(
        percent,
        `Scraping page ${pageDisplay}`,
        `Current page: ${pageDisplay} of ${totalDisplay} | Locations so far: ${liveTotalAfter}`
      );
    }
    if (consecutiveNoProgressPages >= 3) {
      log("Stopping finite-fetch after consecutive pages with no extracted records.");
      break;
    }
    await sleep(250);
  }

  return {
    records: allRecords,
    navigated: totalPages > 1,
    mode: "finite_fetch",
    totalPages,
    attemptedPages,
    completedPages,
    failedPages,
    pagesWithRecords,
    nonFirstPagesWithRecords
  };
}

async function scrapeSelectModeByClickingPager(recordsContainerSelector, itemSelector, pagerContainerSelector) {
  const seenKeys = new Set();
  const allRecords = [];
  const seenPageStates = new Set();
  const maxPages = 120;
  let pagesVisited = 0;
  let shouldFallbackToFetch = false;

  for (let page = 1; page <= maxPages; page++) {
    await checkPause();
    const rootDoc = resolveSelectModeRootDocument(recordsContainerSelector, pagerContainerSelector);
    closeBlockingPopups(rootDoc);
    await sleep(300);
    const rootHref = removePopupHashFromUrl(getDocumentLocationHref(rootDoc));

    const scope = resolvePagerScopeForSelectMode(pagerContainerSelector, recordsContainerSelector, rootDoc);
    const currentPageNum = getCurrentPageNumberFromScope(scope);
    const maxScopePageNum = getMaxPageNumberFromScope(scope);
    const pageLabel = getCurrentPageLabelFromScope(scope);
    const urlPageNum = getUiPageNumberFromUrl(rootHref);
    const actualPage = currentPageNum != null
      ? String(currentPageNum)
      : (pageLabel || (urlPageNum != null ? String(urlPageNum) : String(page)));
    const contentSig = getPageContentSignatureForSelectMode(recordsContainerSelector, itemSelector, rootDoc);
    const pageStateKey = `${actualPage}|${contentSig}`;
    if (seenPageStates.has(pageStateKey)) {
      log("Pagination state repeated; stopping to avoid loop.");
      break;
    }
    seenPageStates.add(pageStateKey);

    const liveContainer = resolveRecordsContainerForSelectMode(recordsContainerSelector, rootDoc);
    let recs = collectRecordsFromResolvedContainer(
      liveContainer,
      itemSelector,
      null,
      rootHref
    );

    if (!recs.length) {
      const containerRef = getContainerReferenceForCollection(recordsContainerSelector);
      recs = collectRecordsForPage("", new Set(), containerRef, itemSelector, rootDoc, {
        allowManualFallback: true
      });
    }

    if (!recs.length && itemSelector) {
      const containerRef = getContainerReferenceForCollection(recordsContainerSelector);
      recs = collectRecordsForPage("", new Set(), containerRef, null, rootDoc, {
        allowManualFallback: true
      });
    }

    if (!recs.length) {
      recs = collectRecordsForPage("", new Set(), null, null, rootDoc, {
        allowManualFallback: true
      });
    }

    const accepted = [];
    for (const rec of recs) {
      rec.source_url = rec.source_url || rootHref;
      const key = buildManualPaginationRecordKey(rec, rec.source_url || rootHref);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      accepted.push(rec);
    }
    allRecords.push(...accepted);

    if (page > 1 && accepted.length === 0) {
      log(`No records extracted on page ${actualPage}; waiting once more before continuing.`);

      await sleep(2000);

      const retryContainer = resolveRecordsContainerForSelectMode(recordsContainerSelector, rootDoc);
      let retryRecs = collectRecordsFromResolvedContainer(
        retryContainer,
        itemSelector,
        null,
        rootHref
      );

      if (!retryRecs.length) {
        const containerRef = getContainerReferenceForCollection(recordsContainerSelector);
        retryRecs = collectRecordsForPage("", new Set(), containerRef, itemSelector, rootDoc, {
          allowManualFallback: true
        });
      }

      const retryAccepted = [];
      for (const rec of retryRecs) {
        rec.source_url = rec.source_url || rootHref;
        const key = buildManualPaginationRecordKey(rec, rec.source_url || rootHref);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        retryAccepted.push(rec);
      }

      if (retryAccepted.length) {
        allRecords.push(...retryAccepted);
        currentScrapeRecordsRef = allRecords;
      } else {
        log(`Still no records on page ${actualPage}; stopping to avoid blind pagination.`);
        break;
      }
    }

    pagesVisited += 1;
    currentScrapeRecordsRef = allRecords;

    const currentTotal = getRunningScrapeCount(allRecords);
    const percent = Math.min(99, (pagesVisited / maxPages) * 100);
    const pageDisplay = actualPage;
    const pageTitle = maxScopePageNum != null
      ? `Scraping page ${pageDisplay}/${maxScopePageNum}`
      : `Scraping page ${pageDisplay}`;
    updateStatusOverlay(
      percent,
      pageTitle,
      `Current page: ${pageDisplay} | Locations so far: ${currentTotal}`
    );
    if (typeof setStatusOverlayLiveDetail === "function") {
      const totalHint = maxScopePageNum != null ? ` of ${maxScopePageNum}` : "";
      setStatusOverlayLiveDetail(
        `Live pagination: page ${pageDisplay}${totalHint} | Locations so far: ${currentTotal}`
      );
    }

    if (!scope) {
      if (typeof setStatusOverlayLiveDetail === "function") {
        setStatusOverlayLiveDetail(`Pagination scope is unavailable after page ${pageDisplay}.`);
      }
      return {
        records: allRecords,
        navigated: pagesVisited > 1,
        mode: "click_partial"
      };
    }

    const nextControl = findNextPageControlInScope(scope);
    if (!nextControl || isPagerControlDisabled(nextControl)) {
      log("No next pagination control found; stopping.");
      if (typeof setStatusOverlayLiveDetail === "function") {
        setStatusOverlayLiveDetail(`Reached the last visible page at ${pageDisplay}.`);
      }
      return {
        records: allRecords,
        navigated: pagesVisited > 1,
        mode: "click_complete"
      };
    }

    if (isNavigationPagerControl(nextControl)) {
      const nextHref = getPaginationHref(nextControl);
      log(
        "Detected URL-based pagination; leaving click mode for fetch mode" +
        (nextHref ? ` (${nextHref})` : ".")
      );
      if (typeof setStatusOverlayLiveDetail === "function") {
        setStatusOverlayLiveDetail(`Switching to URL fetch pagination after page ${pageDisplay}.`);
      }
      shouldFallbackToFetch = true;
      break;
    }

    dispatchPaginationClick(nextControl);
    await sleep(400);
    try {
      const win = rootDoc?.defaultView || window;
      const href = String(win?.location?.href || "");
      if (/^#?popup/i.test(win?.location?.hash || "")) {
        win?.history?.replaceState?.(null, "", removePopupHashFromUrl(href));
      }
    } catch (e) {}
    closeBlockingPopups(rootDoc);
    if (typeof setStatusOverlayLiveDetail === "function") {
      setStatusOverlayLiveDetail(`Clicked next from page ${pageDisplay}; waiting for next page...`);
    }
    if (typeof waitForContainerUpdate === "function" && recordsContainerSelector && rootDoc === document) {
      await waitForContainerUpdate(recordsContainerSelector, 6000);
    }
    const advanced = await waitForManualPageAdvance(
      actualPage,
      contentSig,
      recordsContainerSelector,
      itemSelector,
      15000
    );
    closeBlockingPopups(rootDoc);
    await sleep(300);
    const newPageNum = getResolvedCurrentPage(recordsContainerSelector);
    const oldPageNum = Number(actualPage);

    if (
      Number.isFinite(oldPageNum) &&
      Number.isFinite(newPageNum) &&
      newPageNum > oldPageNum + 1
    ) {
      log(`Detected skipped page jump from ${oldPageNum} to ${newPageNum}; stopping to avoid missing data.`);
      break;
    }

    if (!advanced) {
      log("Page did not advance after click; stopping.");
      if (typeof setStatusOverlayLiveDetail === "function") {
        setStatusOverlayLiveDetail(`Page did not advance after ${pageDisplay}; stopping.`);
      }
      break;
    }
  }

  return {
    records: allRecords,
    navigated: pagesVisited > 1,
    mode: shouldFallbackToFetch ? "needs_fetch_fallback" : "click_partial"
  };
}

function countRecords(result) {
  return Array.isArray(result?.records) ? result.records.length : 0;
}

function pickBetterResult(a, b) {
  return countRecords(b) > countRecords(a) ? b : a;
}

async function scrapeUntilDone_SelectMode(recordsContainerSelector, itemSelector, pagerContainerSelector) {
  let bestResult = { records: [], navigated: false, mode: "none" };
  if (typeof setStatusOverlayLiveDetail === "function") {
    setStatusOverlayLiveDetail("Preparing pagination strategy...");
  }

  const pagerScope = resolvePagerScopeForSelectMode(pagerContainerSelector, recordsContainerSelector);
  if (isLoadMorePagerScope(pagerScope)) {
    const loadMoreResult = await scrapeSelectModeByLoadMore(
      recordsContainerSelector,
      itemSelector,
      pagerContainerSelector
    );
    if (countRecords(loadMoreResult) > 0) {
      if (typeof setStatusOverlayLiveDetail === "function") {
        setStatusOverlayLiveDetail("");
      }
      return loadMoreResult;
    }
  }

  const clickResult = await scrapeSelectModeByClickingPager(
    recordsContainerSelector,
    itemSelector,
    pagerContainerSelector
  );
  if (countRecords(clickResult) > countRecords(bestResult)) {
    bestResult = clickResult;
  }

  const shouldTryFetch =
    !clickResult ||
    countRecords(clickResult) === 0 ||
    clickResult.mode === "needs_fetch_fallback" ||
    clickResult.mode === "click_partial";

  if (shouldTryFetch) {
    if (clickResult?.mode === "needs_fetch_fallback") {
      log("Click mode requested fetch fallback; trying finite-fetch pagination.");
    } else if (!clickResult || countRecords(clickResult) === 0) {
      log("Click mode returned no records; trying finite-fetch pagination.");
    } else {
      log("Click mode was partial; trying finite-fetch pagination for additional coverage.");
    }

    const fetchResult = await scrapeSelectModeByFiniteFetchPages(
      recordsContainerSelector,
      itemSelector,
      pagerContainerSelector,
      { silent: true }
    );
    if (countRecords(fetchResult) > countRecords(bestResult)) {
      bestResult = fetchResult;
    }
  }

  if (typeof setStatusOverlayLiveDetail === "function") {
    setStatusOverlayLiveDetail("");
  }
  return bestResult;
}
