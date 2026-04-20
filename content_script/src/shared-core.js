// Imported from location_scraper_v1_8_0/content.js for state_links/drop_links modes only.
// content.js - Location Scraper (guided modes + state-links multi-step)

if (!window.__locationScraperGuided) {
  window.__locationScraperGuided = true;

  (function () {
      // ---------- Constants & globals ----------

    let isScrapePaused = false;
    let scrapePauseResolver = null;
    let currentScrapeRecordsRef = [];
    let statusOverlayMode = "running";
    let statusOverlayLiveDetail = "";

    async function checkPause() {
      if (!isScrapePaused) return;
      return new Promise(resolve => {
        scrapePauseResolver = resolve;
      });
    }

    // Throws a named error when cancelCurrentScrape() has set scraping=false.
    // Call this at every loop boundary in long-running scrape loops so that a
    // cancel request actually stops the loop instead of being silently ignored.
    function checkCancel() {
      if (!scraping) {
        const err = new Error("Scrape cancelled.");
        err.isCancelError = true;
        throw err;
      }
    }

    // Combined pause + cancel check — use this inside scrape loops.
    async function checkPauseAndCancel() {
      checkCancel();
      await checkPause();
      checkCancel(); // re-check after unpausing in case cancel arrived while paused
    }

    function togglePause() {
      if (statusOverlayMode === "completed") {
        hideStatusOverlay();
        return;
      }

      isScrapePaused = !isScrapePaused;
      if (!isScrapePaused && scrapePauseResolver) {
        const resolve = scrapePauseResolver;
        scrapePauseResolver = null;
        resolve();
      }
      syncStatusOverlayControls();
    }

    function getWebsiteNameForFilename() {
      try {
        const host = new URL(window.location.href).hostname || "website";
        const withoutWww = host.replace(/^www\./i, "");
        const parts = withoutWww.split(".").filter(Boolean);
        let base = withoutWww;
        if (parts.length >= 2) {
          const last = (parts[parts.length - 1] || "").toLowerCase();
          const secondLast = (parts[parts.length - 2] || "").toLowerCase();
          const commonSecondLevel = new Set(["co", "com", "org", "net", "gov", "edu", "ac"]);
          if (parts.length >= 3 && last.length === 2 && commonSecondLevel.has(secondLast)) {
            base = parts[parts.length - 3] || parts[0];
          } else {
            base = parts[parts.length - 2] || parts[0];
          }
        }
        const safe = base
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "");
        return safe || "website";
      } catch (e) {
        return "website";
      }
    }

    function makeExportFilename(ext, count) {
      const websiteName = getWebsiteNameForFilename();
      const total = Number.isFinite(Number(count)) ? Number(count) : 0;
      return `${websiteName}_locations_${total}.${ext}`;
    }

    function uint8ToBase64(bytes) {
      const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      let binary = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < arr.length; i += chunkSize) {
        const end = Math.min(i + chunkSize, arr.length);
        let chunk = "";
        for (let j = i; j < end; j++) chunk += String.fromCharCode(arr[j]);
        binary += chunk;
      }
      return btoa(binary);
    }

    function textToBase64(text) {
      const value = String(text || "");
      if (typeof TextEncoder !== "undefined") {
        try {
          return uint8ToBase64(new TextEncoder().encode(value));
        } catch (e) {}
      }
      try {
        return btoa(unescape(encodeURIComponent(value)));
      } catch (e) {
        return "";
      }
    }

    function arrayBufferToBase64(buffer) {
      try {
        return uint8ToBase64(new Uint8Array(buffer || new ArrayBuffer(0)));
      } catch (e) {
        return "";
      }
    }

    async function tryExtensionDownloadBase64(filename, mimeType, base64Payload) {
      if (!base64Payload) return false;
      if (
        typeof chrome === "undefined" ||
        !chrome.runtime ||
        typeof chrome.runtime.sendMessage !== "function"
      ) {
        return false;
      }

      try {
        const response = await new Promise((resolve) => {
          let settled = false;
          const timeoutId = setTimeout(() => {
            if (settled) return;
            settled = true;
            resolve({ ok: false, error: "timeout" });
          }, 15000);

          chrome.runtime.sendMessage(
            {
              type: "lsDownloadFile",
              filename,
              mimeType,
              payload: base64Payload
            },
            (res) => {
              if (settled) return;
              settled = true;
              clearTimeout(timeoutId);
              if (chrome.runtime && chrome.runtime.lastError) {
                resolve({ ok: false, error: chrome.runtime.lastError.message || "runtime_error" });
                return;
              }
              resolve(res || { ok: false, error: "empty_response" });
            }
          );
        });

        return !!(response && response.ok);
      } catch (e) {
        return false;
      }
    }

    async function downloadRecordsAsCSV(records) {
      const cleanedRows = buildCleanExportRows(records);
      if (!cleanedRows || !cleanedRows.length) {
        alertOnce("Finished but no locations were found to download.");
        return;
      }
      const keys = EXPORT_COLUMNS;
      const csv = [
        keys.map(k => `"${k.replace(/"/g, '""')}"`).join(","),
        ...cleanedRows.map(row =>
          keys.map(k => {
            let val = row[k] === null || row[k] === undefined ? "" : String(row[k]);
            return `"${val.replace(/"/g, '""')}"`;
          }).join(",")
        )
      ].join("\n");

      const filename = makeExportFilename("csv", cleanedRows.length);
      const downloadedByExtension = await tryExtensionDownloadBase64(
        filename,
        "text/csv;charset=utf-8",
        textToBase64(csv)
      );
      if (downloadedByExtension) return;

      alertOnce("CSV download failed in secure extension mode. Please try again.", { tone: "warning" });
    }

    function syncStatusOverlayControls() {
      if (shouldUseSidebarHostedSessionUi()) {
        startSidebarSessionControlLoop();
        publishSidebarControlsOnly().catch(() => {});
        return;
      }
      if (!statusOverlay || !statusOverlay.pauseBtn || !statusOverlay.dlGroup || !statusOverlay.cancelBtn) return;

      if (statusOverlayMode === "completed") {
        statusOverlay.pauseBtn.innerText = "Close";
        statusOverlay.pauseBtn.onclick = () => hideStatusOverlay();
        statusOverlay.cancelBtn.style.display = "none";
        statusOverlay.dlGroup.style.display = currentScrapeRecordsRef && currentScrapeRecordsRef.length ? "flex" : "none";
        return;
      }

      statusOverlay.cancelBtn.style.display = "inline-flex";
      statusOverlay.cancelBtn.innerText = "Cancel";
      statusOverlay.cancelBtn.onclick = () => cancelCurrentScrape();
      statusOverlay.pauseBtn.innerText = isScrapePaused ? "Resume" : "Pause";
      statusOverlay.pauseBtn.onclick = togglePause;
      statusOverlay.dlGroup.style.display = isScrapePaused ? "flex" : "none";
    }

    function setStatusOverlayCompleted(isCompleted) {
      statusOverlayMode = isCompleted ? "completed" : "running";
      syncStatusOverlayControls();
    }


    const UNICODE_LETTER_RE = /[\p{L}]/u;
    const UNICODE_DIGIT_RE = /[\p{N}]/u;
    const PHONE_REGEX = /\+?[\p{N}][\p{N}\-\s().]{6,}[\p{N}]/u;
    const ADDRESS_HINT_REGEX =
      /(street|st\.?|road|rd\.?|ave\.?|avenue|suite|blvd|lane|ln\.?|zip|postal|pincode|drive|dr\.?|way|court|ct\.?|place|pl\.?|square|sq\.?|boulevard|highway|hwy|pike|bldg|building|floor|fl\.?|ste\.?|unit|turnpike|tpke|parkway|pkwy|expressway|freeway|fwy|route|rte|circle|cir|block|sector|phase|colony|nagar|district|near|opposite|locality|village|township|estate|complex)\b/i;

    // Keep names for compatibility; internals are region-neutral.
    const CITY_STATE_RE = /,\s*[\p{L}][\p{L}\p{M} .'-]{1,40}(?:,\s*[\p{L}][\p{L}\p{M} .'-]{1,40}){0,4}(?:\s+[\p{L}\p{N}][\p{L}\p{N}\- ]{2,10})?(?:\b|$)/u;
    const CITY_STATE_FULL_RE = CITY_STATE_RE;
    const POSTAL_CODE_RE = /\b(?=[\p{L}\p{N}\- ]{4,10}\b)(?=.*[\p{N}])[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+){0,2}\b/iu;
    const INTERNATIONAL_LOCALITY_RE = CITY_STATE_RE;
    const EXTRA_ADDRESS_HINT_RE =
      /\b(nagar|colony|sector|phase|block|opp\.?|opposite|near|district|taluk|tehsil|taluka|locality|ward|prefecture|province|county)\b/i;
    const ADDRESS_NUMBER_RE = /\b(?:[\p{L}]\s*[-/]?\s*)?[\p{N}]{1,6}(?:[-/][\p{N}]{1,6})?\b/u;

    function hasLetter(text) {
      return UNICODE_LETTER_RE.test((text || "").toString());
    }

    function hasDigit(text) {
      return UNICODE_DIGIT_RE.test((text || "").toString());
    }

    function hasPostalLikeToken(text) {
      const t = (text || "").toString();
      if (!t) return false;
      const tokens = t.match(/\b[\p{L}\p{N}][\p{L}\p{N}\- ]{2,11}[\p{L}\p{N}]\b/gu) || [];
      return tokens.some((token) => {
        const compact = token.replace(/[\s-]/g, "");
        if (compact.length < 4 || compact.length > 10) return false;
        if (/^\d{1,2}(?:am|pm)$/i.test(compact)) return false;
        const digits = (compact.match(/[\p{N}]/gu) || []).length;
        const letters = (compact.match(/[\p{L}]/gu) || []).length;
        if (!digits) return false;
        if (!letters) return digits >= 4 && digits <= 8;
        if (digits <= 2) return false;
        return compact.length >= 5 && compact.length <= 8;
      });
    }

    function hasAddressNumberContext(text) {
      const t = (text || "").toString();
      if (!t || !ADDRESS_NUMBER_RE.test(t)) return false;
      return ADDRESS_HINT_REGEX.test(t) || EXTRA_ADDRESS_HINT_RE.test(t) || /,/.test(t);
    }

    function looksLikeLocalityChain(text) {
      const t = (text || "").toString().replace(/\s+/g, " ").trim();
      if (!t || !t.includes(",") || !hasLetter(t)) return false;
      const parts = t.split(",").map((part) => part.trim()).filter(Boolean);
      if (parts.length < 2 || parts.length > 6) return false;
      let localityParts = 0;
      let postalParts = 0;
      parts.forEach((part) => {
        if (!part) return;
        if (hasPostalLikeToken(part) && !hasLetter(part)) {
          postalParts += 1;
          return;
        }
        if (!hasLetter(part)) return;
        if (part.length < 2 || part.length > 56) return;
        const words = part.split(/\s+/).filter(Boolean);
        if (words.length < 1 || words.length > 9) return;
        if (words.some((word) => /^[\p{N}]+$/u.test(word))) return;
        localityParts += 1;
      });
      return localityParts >= 2 || (localityParts >= 1 && postalParts >= 1);
    }

    function hasPhoneLikeSignal(text) {
      const t = (text || "").toString();
      if (!t) return false;
      if (/\b(phone|tel|fax|mobile|mob|whatsapp|call)\b/i.test(t)) return true;
      const match = t.match(PHONE_REGEX);
      if (!match) return false;
      const digits = (String(match[0] || "").match(/[\p{N}]/gu) || []).length;
      return digits >= 7 && digits <= 15;
    }

    function hasCityStateSignal(text) {
      const t = (text || "").toString().replace(/\s+/g, " ").trim();
      if (!t) return false;
      return CITY_STATE_RE.test(t) || CITY_STATE_FULL_RE.test(t) || looksLikeLocalityChain(t);
    }

    function hasAddressSignal(text) {
      const t = (text || "").toString().replace(/\s+/g, " ").trim();
      if (!t) return false;

      const keywordSignal = ADDRESS_HINT_REGEX.test(t) || EXTRA_ADDRESS_HINT_RE.test(t);
      const localitySignal = hasCityStateSignal(t) || INTERNATIONAL_LOCALITY_RE.test(t);
      const postalSignal = hasPostalLikeToken(t) || POSTAL_CODE_RE.test(t);
      const numberSignal = hasAddressNumberContext(t);

      if (keywordSignal) return true;
      if (localitySignal && (postalSignal || numberSignal || /,/.test(t))) return true;
      if (postalSignal && (/,/.test(t) || numberSignal || (hasLetter(t) && !hasPhoneLikeSignal(t)))) return true;
      if (numberSignal && hasLetter(t) && !hasPhoneLikeSignal(t)) return true;
      return false;
    }


    const TEXT_BREAK_TAGS = new Set([
      "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BR", "CAPTION", "DD", "DIV", "DL", "DT",
      "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6",
      "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "TD",
      "TFOOT", "TH", "THEAD", "TR", "UL"
    ]);

    function normalizeTextPreservingBreaks(text) {
      return (text || "")
        .replace(/\r/g, "")
        .replace(/\u00a0/g, " ")
        .replace(/[ \t\f\v]+\n/g, "\n")
        .replace(/\n[ \t\f\v]+/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/[ \t\f\v]{2,}/g, " ")
        .trim();
    }

    function buildElementTextFromNodes(root) {
      if (!root) return "";

      const parts = [];
      function pushBreak() {
        if (!parts.length || parts[parts.length - 1] === "\n") return;
        parts.push("\n");
      }

      function walk(node) {
        if (!node) return;
        const nodeType = Number(node.nodeType) || 0;

        if (nodeType === 3) {
          const value = String(node.nodeValue || "").replace(/\s+/g, " ").trim();
          if (value) parts.push(value);
          return;
        }

        if (nodeType !== 1) return;

        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE") return;
        if (tag === "BR") {
          pushBreak();
          return;
        }

        const isBlock = TEXT_BREAK_TAGS.has(tag);
        if (isBlock) pushBreak();

        for (const child of Array.from(node.childNodes || [])) {
          walk(child);
        }

        if (isBlock) pushBreak();
      }

      walk(root);
      return normalizeTextPreservingBreaks(parts.join(" "));
    }

    function getElementText(el, options) {
      const opts = options || {};
      if (!el) return "";

      const preferred = !opts.forceTextContent && typeof el.innerText === "string"
        ? normalizeTextPreservingBreaks(el.innerText)
        : "";
      if (preferred) return preferred;

      const ownerDoc = el.ownerDocument || null;
      const isLiveElement =
        !opts.forceTextContent &&
        ownerDoc &&
        ownerDoc === document &&
        document.documentElement &&
        document.documentElement.contains(el);

      if (isLiveElement) {
        const fallback = normalizeTextPreservingBreaks(String(el.textContent || ""));
        return opts.allowHiddenTextFallback ? fallback : "";
      }

      const built = buildElementTextFromNodes(el);
      if (built) return built;
      return normalizeTextPreservingBreaks(String(el.textContent || ""));
    }

    function getElementTextLines(el, options) {
      return getElementText(el, options)
        .split(/\n+/)
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean);
    }



    // ---------- Card/container detection helpers (NEW) ----------

    // Escape for CSS selectors (fallback if CSS.escape not available)
    function cssEscape(s) {
      if (window.CSS && CSS.escape) return CSS.escape(s);
      return String(s).replace(/([^\w-])/g, "\\$1");
    }

    // Builds a *stable* "item selector" (NO nth-of-type) for sibling matching.
    // IMPORTANT: skip state/interaction classes (active, selected, hover, etc.) that
    // may only apply to the *clicked* card — using them would produce a selector that
    // matches only 1 card instead of all siblings.
    const STATE_CLASS_RE = /^(active|selected|current|checked|open|expanded|focused|hover|hovered|highlighted|visible|show|shown|in|disabled|enabled|is-active|is-selected|is-current|is-open|is-expanded|is-visible|is-checked|is-disabled|is-focused|is-hover)$/i;

    function isStableClass(c) {
      return !!(
        c &&
        !STATE_CLASS_RE.test(c) &&
        !/^(css-|sc-|jsx-|Mui|chakra-|ant-|ng-tns-)/i.test(c) &&
        !/^[a-f0-9]{6,}$/i.test(c)
      );
    }

    function getElementFingerprint(el) {
      return {
        tag: (el?.tagName || "").toLowerCase(),
        id: el?.id || "",
        role: el?.getAttribute?.("role") || "",
        aria: el?.getAttribute?.("aria-label") || "",
        title: el?.getAttribute?.("title") || "",
        classes: Array.from(el?.classList || []).filter(isStableClass).slice(0, 4),
        selector: buildCssSelector(el)
      };
    }

    function scoreElementAgainstFingerprint(el, fp) {
      if (!el || !fp) return -999;
      let score = 0;
      if (fp.tag && (el.tagName || "").toLowerCase() === fp.tag) score += 6;
      if (fp.id && el.id === fp.id) score += 80;
      if (fp.role && (el.getAttribute?.("role") || "") === fp.role) score += 12;
      if (fp.aria && (el.getAttribute?.("aria-label") || "") === fp.aria) score += 14;
      if (fp.title && (el.getAttribute?.("title") || "") === fp.title) score += 8;
      if (fp.classes && fp.classes.length) {
        for (const c of fp.classes) {
          if (el.classList?.contains(c)) score += 8;
        }
      }
      return score;
    }

    function findBestElementByFingerprint(rootDoc, fp, opts) {
      const doc = rootDoc || document;
      if (!fp) return null;
      if (fp.id) {
        const byId = doc.getElementById?.(fp.id);
        if (byId) return byId;
      }

      const options = opts || {};
      const selector = options.selector || (fp.tag ? fp.tag : "*");
      let candidates = [];
      try {
        candidates = Array.from(doc.querySelectorAll(selector));
      } catch (e) {
        candidates = Array.from(doc.querySelectorAll("*"));
      }

      let best = null;
      let bestScore = -999;
      for (const el of candidates) {
        if (doc === document && options.visibleOnly && !isVisible(el)) continue;
        let score = scoreElementAgainstFingerprint(el, fp);
        if (typeof options.scoreFn === "function") score += options.scoreFn(el) || 0;
        if (score > bestScore) {
          best = el;
          bestScore = score;
        }
      }
      return bestScore >= (options.minScore || 10) ? best : null;
    }

    function resolveElementReference(ref, rootDoc, opts) {
      const doc = rootDoc || document;
      const options = opts || {};
      if (!ref) return null;
      if (typeof ref === "string") {
        try { return doc.querySelector(ref); } catch (e) { return null; }
      }
      if (ref && typeof ref === "object" && ref.tag) {
        if (ref.selector) {
          try {
            const bySelector = doc.querySelector(ref.selector);
            if (bySelector && (!options.visibleOnly || doc !== document || isVisible(bySelector))) {
              return bySelector;
            }
          } catch (e) { }
        }
        return findBestElementByFingerprint(doc, ref, opts);
      }
      return null;
    }

    function resolveElementsReference(ref, rootDoc, opts) {
      const doc = rootDoc || document;
      if (!ref) return [];
      if (typeof ref === "string") {
        try { return Array.from(doc.querySelectorAll(ref)); } catch (e) { return []; }
      }
      if (ref && typeof ref === "object" && ref.tag) {
        const single = resolveElementReference(ref, doc, opts);
        return single ? [single] : [];
      }
      return [];
    }

    function buildSharedItemSelector(item, parent) {
      if (!item || !parent) return item?.tagName?.toLowerCase() || "";
      const siblings = Array.from(parent.children || [])
        .filter((el) => (el.tagName || "") === (item.tagName || ""))
        .filter((el) => (parent.ownerDocument || document) !== document || isVisible(el));

      const freq = new Map();
      for (const sib of siblings) {
        for (const c of Array.from(sib.classList || []).filter(isStableClass)) {
          freq.set(c, (freq.get(c) || 0) + 1);
        }
      }

      const shared = Array.from(freq.entries())
        .filter(([, n]) => n >= Math.max(2, Math.ceil(Math.max(1, siblings.length) * 0.6)))
        .sort((a, b) => b[1] - a[1])
        .map(([c]) => c)
        .slice(0, 2);

      const tag = item.tagName.toLowerCase();
      return `${tag}${shared.map((c) => "." + cssEscape(c)).join("")}`;
    }

    function buildSpecificItemSelector(item) {
      if (!item || !item.tagName) return "";

      const tag = item.tagName.toLowerCase();
      let selector = tag;
      const stableClasses = Array.from(item.classList || []).filter(isStableClass).slice(0, 2);
      if (stableClasses.length) {
        selector += stableClasses.map((c) => "." + cssEscape(c)).join("");
        return selector;
      }

      const role = item.getAttribute?.("role");
      if (role) {
        selector += `[role="${String(role).replace(/"/g, '\"')}"]`;
        return selector;
      }

      const dataAttr = Array.from(item.attributes || []).find(
        (attr) => /^data-/.test(attr.name) && attr.value && attr.value.length < 80
      );
      if (dataAttr) {
        selector += `[${dataAttr.name}="${String(dataAttr.value).replace(/"/g, '\"')}"]`;
        return selector;
      }

      const aria = item.getAttribute?.("aria-label");
      if (aria && aria.length < 80) {
        selector += `[aria-label="${String(aria).replace(/"/g, '\"')}"]`;
      }

      return selector;
    }

    function buildStableItemSelector(el) {
      const shared = buildSharedItemSelector(el, el?.parentElement);
      const tag = el?.tagName?.toLowerCase() || "";
      if (!shared || shared === tag) {
        const specific = buildSpecificItemSelector(el);
        return specific || shared || tag;
      }
      return shared;
    }

    function getDirectMatchingChildren(containerEl, itemSelector) {
      const kids = Array.from(containerEl?.children || []).filter(
        (ch) => getElementText(ch, { allowHiddenTextFallback: true }).length > 0
      );
      if (!itemSelector) return kids;

      if (typeof itemSelector === "string") {
        const selector = itemSelector.trim();
        if (!selector) return kids;

        const matched = kids.filter((ch) => {
          try {
            return ch.matches(selector);
          } catch (e) {
            return false;
          }
        });
        if (matched.length) return matched;

        // If direct-child matching fails but selector is specific, allow a scoped
        // descendant match. This helps layouts where each row contains a small
        // subset of cards (e.g. 2-column rows) and the real list spans many rows.
        const isSpecificSelector = /[.#\[]/.test(selector);
        if (isSpecificSelector && containerEl?.querySelectorAll) {
          let deepMatched = [];
          try {
            deepMatched = Array.from(containerEl.querySelectorAll(selector)).filter(
              (el) =>
                el &&
                el !== containerEl &&
                getElementText(el, { allowHiddenTextFallback: true }).length > 0
            );
          } catch (e) {
            deepMatched = [];
          }

          if (deepMatched.length >= 2) {
            deepMatched = filterNestedCandidateElements(deepMatched);
            const probe = deepMatched.slice(0, Math.min(12, deepMatched.length));
            const evidence = probe.filter((el) => {
              if (parseManualRecordFromElement(el)) return true;
              return Math.max(0, locationLikeScore(el)) >= 2;
            }).length;
            if (evidence >= Math.max(1, Math.ceil(probe.length * 0.25))) {
              return deepMatched;
            }
          }
        }

        const tagOnly = selector.split(/[\.\[:\s#]/)[0] || "";
        if (tagOnly && tagOnly !== "*") {
          return kids.filter(
            (ch) => (ch.tagName || "").toLowerCase() === tagOnly.toLowerCase()
          );
        }
        return [];
      }

      if (itemSelector && typeof itemSelector === "object" && itemSelector.tag) {
        const matched = kids.filter((ch) => scoreElementAgainstFingerprint(ch, itemSelector) >= 10);
        if (matched.length) return matched;
        return kids.filter(
          (ch) => (ch.tagName || "").toLowerCase() === (itemSelector.tag || "").toLowerCase()
        );
      }

      return kids;
    }

    // Quick "looks like a location card" heuristic
    function locationLikeScore(el) {
      if (!el || el.nodeType !== 1) return 0;
      const t = getElementText(el, { allowHiddenTextFallback: true }).trim();
      if (t.length < 10) return 0;

      let score = 0;
      if (PHONE_REGEX.test(t)) score += 3;
      if (hasAddressSignal(t)) score += 2;
      if (POSTAL_CODE_RE.test(t)) score += 1;

      const lines = getElementTextLines(el, { allowHiddenTextFallback: true });
      if (lines.length >= 2) score += 1;
      else if (lines.length === 1 && el.querySelectorAll("span, div, p").length >= 3) score += 1;

      const uiControlCount = el.querySelectorAll(
        "select, input, button, textarea, option, [role='combobox'], [role='listbox'], [role='button']"
      ).length;
      if (uiControlCount && !PHONE_REGEX.test(t) && !hasAddressSignal(t)) {
        score -= Math.min(8, uiControlCount * 2);
      }
      if (
        /select\s+(market|country|state|province|city|location)|click map|search\s+(stores?|locations?)|\bgo\b/i.test(t) &&
        !PHONE_REGEX.test(t) &&
        !hasAddressSignal(t)
      ) {
        score -= 6;
      }
      if (
        el.querySelector("svg, canvas, iframe") &&
        lines.length <= 4 &&
        !PHONE_REGEX.test(t) &&
        !hasAddressSignal(t)
      ) {
        score -= 4;
      }

      const justButtons =
        lines.length <= 2 &&
        /find out more|book online|learn more|details/i.test(t) &&
        !hasAddressSignal(t) &&
        !PHONE_REGEX.test(t) &&
        !POSTAL_CODE_RE.test(t);
      if (justButtons) score -= 5;

      const firstLine = lines.find(l => l.length > 3) || "";
      if (NON_DATA_LINE_RE.test(firstLine) && lines.length <= 6) score -= 4;

      return score;
    }

    /**
     * Find best repeating "cards container" from a clicked element.
     * Returns:
     *  - containerEl: element that contains many card siblings
     *  - itemSelector: stable selector to select card items under container (":scope > ...")
     */
    function findBestCardsContainerFromClick(clickedEl) {
      if (!clickedEl) return null;

      // Special-case tables: if the user clicked inside a cell, treat the row as the “card”.
      const clickedRow = clickedEl.closest && clickedEl.closest("tr");
      if (clickedRow) {
        // Prefer the immediate row-group container (tbody) when present.
        const rowGroup = clickedRow.parentElement;
        if (rowGroup && rowGroup.nodeName && /TBODY|THEAD|TFOOT/i.test(rowGroup.nodeName)) {
          return { containerEl: rowGroup, itemSelector: "tr" };
        }
        // Fallback to table element.
        const table = clickedRow.closest && clickedRow.closest("table");
        if (table) return { containerEl: table, itemSelector: "tr" };
        return { containerEl: clickedRow.parentElement, itemSelector: "tr" };
      }

      // Prefer a “card root” if click was deep inside.
      const cardRoot =
        clickedEl.closest(
          "article, li, .location, .store, .office, .card, [data-location], [data-store], [data-office], [class*='location'], [class*='store'], [class*='office']"
        ) || clickedEl;

      // Walk ancestors; for each, evaluate the sibling group that contains cardRoot.
      let best = null;
      let singleBest = null;

      let node = cardRoot;
      for (let up = 0; up < 10 && node; up++) {
        const parent = node.parentElement;
        if (!parent) break;

        // Skip page-level wrappers that are never a good card container
        const parentTag = (parent.tagName || "").toLowerCase();
        if (parentTag === "body" || parentTag === "html") {
          break;
        }

        const item = node;
        const sharedSelector = buildSharedItemSelector(item, parent);
        const stableSelector = buildStableItemSelector(item);
        const tagOnly = item.nodeName ? item.nodeName.toLowerCase() : "";

        let itemSelector = sharedSelector || stableSelector || tagOnly;
        if (!itemSelector) {
          node = parent;
          continue;
        }

        let siblings = getDirectMatchingChildren(parent, itemSelector);

        // If the shared selector is too generic (often just "div"), prefer a more specific one.
        if ((itemSelector === tagOnly || siblings.length <= 1) && stableSelector && stableSelector !== itemSelector) {
          const specificSiblings = getDirectMatchingChildren(parent, stableSelector);
          if (specificSiblings.length >= siblings.length) {
            siblings = specificSiblings;
            itemSelector = stableSelector;
          }
        }

        if (siblings.length < 2 && tagOnly) {
          const tagSibs = Array.from(parent.children).filter(
            (ch) => (ch.nodeName || "").toLowerCase() === tagOnly
          );
          if (tagSibs.length > siblings.length) {
            siblings = tagSibs;
            itemSelector = tagOnly;
          }
        }

        let nonEmpty = siblings.filter((s) => (s.innerText || "").trim().length > 0);
        let count = nonEmpty.length;

        if (count >= 2) {
          const avgLike =
            nonEmpty.reduce((sum, s) => sum + Math.max(0, locationLikeScore(s)), 0) / count;
          const parseProbe = nonEmpty.slice(0, Math.min(24, nonEmpty.length));
          const parseableCount = parseProbe.filter((s) => parseManualRecordFromElement(s) != null).length;
          const parseRate = parseProbe.length ? (parseableCount / parseProbe.length) : 0;

          // Reject: one child holds >70% of all text (wrapper, not a list)
          const totalTextLen = nonEmpty.reduce((s, el) => s + (el.innerText || "").trim().length, 0);
          const maxChildLen = Math.max(...nonEmpty.map((el) => (el.innerText || "").trim().length));
          if (totalTextLen > 0 && maxChildLen / totalTextLen > 0.7 && count <= 3) {
            node = parent;
            continue;
          }

          // Reject: container is mostly buttons/links with no address/phone density
          const linkOnlyCount = nonEmpty.filter((el) => {
            const t = (el.innerText || "").trim();
            return t.length < 40 && !PHONE_REGEX.test(t) && !ADDRESS_HINT_REGEX.test(t);
          }).length;
          if (linkOnlyCount > count * 0.8 && avgLike < 1) {
            node = parent;
            continue;
          }

          // Require 4+ siblings, OR 2-3 with strong location evidence
          const accepted =
            (count >= 4 && (avgLike >= 0.8 || parseableCount >= 2 || parseRate >= 0.25)) ||
            (count >= 2 && (avgLike >= 2 || parseableCount >= 2 || parseRate >= 0.6));
          if (!accepted) {
            node = parent;
            continue;
          }

          // Score: cap count bonus to prevent huge wrappers from dominating,
          // and weight location-likeness density heavily.
          const cappedCount = Math.min(count, 60);
          const totalScore = cappedCount * 2 + avgLike * 15;

          // Penalize containers where most children don't look like location cards
          const likelyCards = nonEmpty.filter((s) => locationLikeScore(s) >= 2).length;
          const cardDensity = count > 0 ? likelyCards / count : 0;
          const densityPenalty = cardDensity < 0.3 ? -40 : (cardDensity < 0.5 ? -15 : 0);

          // Penalize section-wrapper containers: children start with a section heading
          // (e.g. "EM Physician Jobs"), not actual location data
          const headingChildren = nonEmpty.filter((s) => {
            const firstLine = cleanMeaningfulLines(((s.innerText || "").split("\n")))[0] || "";
            return NON_DATA_LINE_RE.test(firstLine);
          }).length;
          const sectionHeadingPenalty = headingChildren > count * 0.4 ? -60 : 0;

          // Penalize super-generic tag-only selectors so we don't widen to all nested divs later.
          const selectorPenalty = itemSelector === tagOnly ? 18 : 0;
          const parseBonus = parseableCount * 10 + parseRate * 30;
          const parsePenalty = parseRate < 0.1 ? -60 : (parseRate < 0.2 ? -25 : 0);
          const finalScore =
            totalScore +
            densityPenalty +
            sectionHeadingPenalty -
            selectorPenalty +
            parseBonus +
            parsePenalty;

          if (!best || finalScore > best.totalScore) {
            best = { parent, itemSelector, totalScore: finalScore, count, avgLike };
          }
        } else if (count === 1 && nonEmpty[0] === item) {
          // Single visible card/row preview. Accept it when the picked item itself looks like
          // a location card and the selector is specific enough. This avoids climbing up to a
          // page-level wrapper when the current filter only shows 1 result.
          const only = nonEmpty[0];
          const parseable = parseManualRecordFromElement(only);
          const like = Math.max(0, locationLikeScore(only));
          const itemTextLen = (only.innerText || "").trim().length;
          const parentTextLen = (parent.innerText || "").trim().length;
          const textShare = itemTextLen / Math.max(1, parentTextLen);
          const parentChildren = Array.from(parent.children || []).filter(
            (ch) => (ch.innerText || "").trim().length > 0
          ).length;
          const parentControlCount = parent.querySelectorAll(
            "select, input, button, textarea, [role='combobox'], [role='listbox'], [role='button']"
          ).length;
          const specificSelector = stableSelector || itemSelector || tagOnly;
          const selectorPenalty = (!specificSelector || specificSelector === tagOnly) ? 12 : 0;
          const bigWrapperPenalty = parentChildren > 8 ? 12 : 0;
          const controlPenalty = parentControlCount > 4 ? 8 : parentControlCount * 1.5;

          const reasonable =
            (parseable || like >= 2) &&
            itemTextLen >= 24 &&
            textShare >= 0.2 &&
            (specificSelector !== tagOnly || parentChildren <= 2);

          if (reasonable) {
            const score = like * 15 + (parseable ? 14 : 0) + Math.min(10, Math.floor(itemTextLen / 40)) - selectorPenalty - bigWrapperPenalty - controlPenalty;
            if (!singleBest || score > singleBest.totalScore) {
              singleBest = { parent, itemSelector: specificSelector, totalScore: score };
            }
          }
        }

        node = parent;
      }

      if (best) {
        // Row-trap escape hatch: if the local group is tiny but the same selector
        // appears many times across the page with location-like evidence, widen.
        if (
          best.count <= 3 &&
          typeof best.itemSelector === "string" &&
          /[.#\[]/.test(best.itemSelector)
        ) {
          try {
            const globalMatches = filterNestedCandidateElements(
              Array.from(document.querySelectorAll(best.itemSelector))
                .filter((el) => isVisible(el))
                .filter((el) => getElementText(el, { allowHiddenTextFallback: false }).length > 0)
            );
            const probe = globalMatches.slice(0, Math.min(12, globalMatches.length));
            const evidence = probe.filter((el) => {
              if (parseManualRecordFromElement(el)) return true;
              return Math.max(0, locationLikeScore(el)) >= 2;
            }).length;
            const hasStrongGlobalPattern =
              globalMatches.length >= best.count + 4 &&
              evidence >= Math.max(2, Math.ceil(probe.length * 0.25));

            if (hasStrongGlobalPattern) {
              return { containerEl: document.body, itemSelector: best.itemSelector };
            }
          } catch (e) {}
        }
        try {
          const widened = broadenToDocumentWideItemsIfSinglePage(
            best.parent,
            best.itemSelector,
            document
          );
          if (widened) return widened;
        } catch (e) {}

        // ── Sibling-container merge ──────────────────────────────────────
        // Many CMS layouts (WordPress Gutenberg, Wix sections, Squarespace
        // blocks) split a single logical list of cards across multiple
        // sibling wrapper elements. When the detected container holds fewer
        // items than expected, check if the parent's siblings also hold
        // parseable location cards using the same item selector. If so,
        // promote to the grandparent so all cards are captured.
        try {
          const mergedResult = tryMergeSiblingCardContainers(
            best.parent, best.itemSelector, best.count
          );
          if (mergedResult) return mergedResult;
        } catch (e) {}

        return { containerEl: best.parent, itemSelector: best.itemSelector };
      }
      if (singleBest) return { containerEl: singleBest.parent, itemSelector: singleBest.itemSelector, single: true };
      return null;
    }

    /**
     * Checks if sibling elements of a detected container also hold parseable
     * location cards. This handles CMS layouts (WordPress Gutenberg blocks,
     * Wix sections, Squarespace blocks, etc.) that split a logical card list
     * across multiple sibling wrapper elements.
     *
     * Returns {containerEl, itemSelector} using the grandparent if siblings
     * contain additional cards, or null if no merging is needed.
     */
    function tryMergeSiblingCardContainers(containerEl, itemSelector, knownCount) {
      if (!containerEl) return null;
      const grandparent = containerEl.parentElement;
      if (!grandparent) return null;

      // Don't merge at body/html level
      const gpTag = (grandparent.tagName || "").toLowerCase();
      if (gpTag === "body" || gpTag === "html") return null;

      const containerTag = (containerEl.tagName || "").toLowerCase();
      const siblings = Array.from(grandparent.children || []).filter((el) => {
        if (!el || el === containerEl) return false;
        // Must be same tag type (both divs, both sections, etc.)
        if ((el.tagName || "").toLowerCase() !== containerTag) return false;
        // Must have visible content
        const text = (el.innerText || el.textContent || "").trim();
        return text.length > 20;
      });

      if (!siblings.length) return null;

      // Check how many siblings also contain parseable location items
      let siblingCardCount = 0;
      let siblingsParseable = 0;

      for (const sib of siblings) {
        // Try the same itemSelector inside each sibling
        let items = [];
        if (itemSelector) {
          try {
            items = getDirectMatchingChildren(sib, itemSelector);
          } catch (_) {}
        }
        if (!items.length) {
          items = Array.from(sib.children || []).filter(
            (ch) => (ch.innerText || "").trim().length > 20
          );
        }

        const probe = items.slice(0, Math.min(6, items.length));
        const evidence = probe.filter((el) => {
          if (parseManualRecordFromElement(el)) return true;
          return Math.max(0, locationLikeScore(el)) >= 2;
        }).length;

        if (evidence >= 1) {
          siblingsParseable++;
          siblingCardCount += items.length;
        }
      }

      // Only merge if at least 1 sibling has parseable cards and the total
      // would be meaningfully larger than what we already found
      if (siblingsParseable < 1) return null;
      if (siblingCardCount < 2) return null;

      // Use the grandparent as the container. The itemSelector needs to be
      // adjusted to work at grandparent depth — try descendant matching.
      // If itemSelector is specific enough, use querySelectorAll. Otherwise,
      // gather all items from each child container.
      const isSpecificSelector = typeof itemSelector === "string" && /[.#\[]/.test(itemSelector);

      if (isSpecificSelector) {
        try {
          const globalItems = Array.from(grandparent.querySelectorAll(itemSelector))
            .filter((el) => isVisible(el))
            .filter((el) => (el.innerText || "").trim().length > 0);
          const deduped = filterNestedCandidateElements(globalItems);
          if (deduped.length > knownCount + 2) {
            log(`Sibling-container merge: promoted to grandparent (${deduped.length} items via ${itemSelector} vs ${knownCount} local).`);
            return { containerEl: grandparent, itemSelector };
          }
        } catch (_) {}
      }

      // For generic selectors (just "div", "li", etc.), use the grandparent
      // with the same itemSelector — extractRecordsFromContainer will find
      // items in each direct child wrapper.
      const totalExpected = knownCount + siblingCardCount;
      if (totalExpected > knownCount * 1.3) {
        log(`Sibling-container merge: promoted to grandparent (${knownCount} local + ~${siblingCardCount} in ${siblingsParseable} siblings).`);
        return { containerEl: grandparent, itemSelector };
      }

      return null;
    }

    function validatePickedContainer(containerEl, itemSelector) {
      if (!containerEl) return { valid: false, count: 0, parsed: 0, items: [], reason: "no_container" };

      let items = getDirectMatchingChildren(containerEl, itemSelector);
      if (!items.length) items = Array.from(containerEl.children || []);
      items = items.filter((el) => (el.innerText || "").trim().length > 0);

      if (items.length === 1) {
        const only = items[0];
        const singleParsed = parseManualRecordFromElement(only);
        const singleLike = Math.max(0, locationLikeScore(only));
        if (!singleParsed && singleLike < 2) {
          const discovered = discoverRepeatingCards(only);
          if (discovered && discovered.length >= 2) {
            items = discovered;
          }
        }
      }

      items = filterNestedCandidateElements(items);

      const parsedRecords = items
        .map((el) => parseManualRecordFromElement(el))
        .filter(Boolean);
      const parsed = parsedRecords.length;
      const parseRate = items.length ? parsed / items.length : 0;

      let valid = false;
      let reason = "";
      if (items.length === 1 && parsed === 1) {
        const rec = parsedRecords[0] || {};
        const hasAddress = hasAddressSignal(rec.raw_text || "");
        if (rec.phone || rec.address || rec.email || hasAddress) {
          valid = true;
        } else {
          reason = "single_item_low_evidence";
        }
      } else if (items.length >= 4 && parsed >= 3) {
        valid = true;
      } else if (items.length >= 2 && parseRate >= 0.6 && parsed >= 2) {
        valid = true;
      } else if (parsed >= 3) {
        const sampleText = items.slice(0, 6).map((el) => (el.innerText || "").trim()).join(" ");
        const hasPhone = PHONE_REGEX.test(sampleText);
        const hasAddr = hasAddressSignal(sampleText);
        if (hasPhone || hasAddr) valid = true;
        else reason = "low_structure_evidence";
      } else if (items.length >= 2 && parsed >= 1) {
        if (parseRate >= 0.5) valid = true;
        else reason = "low_parse_rate";
      } else {
        reason = parsed === 0 ? "no_parseable_items" : "too_few_items";
      }

      const previewNames = [];
      const previewItems = items.length <= 6 ? items : [...items.slice(0, 3), ...items.slice(-3)];
      for (const el of previewItems) {
        const rec =
          parseManualRecordFromElement(el) ||
          buildFallbackRecordFromElement(el, window.location.href);
        if (rec) previewNames.push((rec.name || rec.raw_text || "").slice(0, 60));
      }

      return { valid, count: items.length, parsed, parseRate, items, previewNames, reason };
    }


    let lastRecordsContainer = null;


    // ---------- Resume state (select mode) ----------
    const LS_KEY = "location_scraper_resume_state_v2";

    function saveState(state) {
      try { sessionStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { }
    }

    function loadState() {
      try {
        const raw = sessionStorage.getItem(LS_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }

    function clearState() {
      try { sessionStorage.removeItem(LS_KEY); } catch (e) { }
    }

    // State-links config key in sessionStorage
    const STATE_LINKS_CONFIG_KEY = "__ls_state_links_cfg";
    const STATE_LINKS_RUNTIME_KEY = "__ls_state_links_runtime_v1";
    const STATE_LINKS_MANUAL_SETUP_KEY = "__ls_state_links_manual_setup";

    // state-links runtime globals
    let stateLinksCardPattern = null;      // { tag, classes[] }
    let stateLinksInnerLinkPattern = null; // { tag, classes[] }
    let stateLinksHasInnerLinks = false;

    // ---------- Basic helpers ----------

    async function sleep(ms) {
      const total = Math.max(0, Number(ms) || 0);
      const started = Date.now();
      while (Date.now() - started < total) {
        await checkPause();
        const remaining = total - (Date.now() - started);
        await new Promise((resolve) => setTimeout(resolve, Math.min(200, Math.max(0, remaining))));
      }
    }

    function isVisible(el) {
      if (!el) return false;

      const ownerDoc = el.ownerDocument || null;
      const isLiveElement =
        ownerDoc === document &&
        !!document.documentElement &&
        document.documentElement.contains(el);

      // Fetched / detached documents do not have layout metrics. Treat them as visible
      // so heuristics can still evaluate pagination, link groups, and cards.
      if (!isLiveElement) return true;

      if (el.offsetParent === null) return false;
      const r = el.getBoundingClientRect?.();
      if (r && (r.width === 0 || r.height === 0)) return false;
      const style = window.getComputedStyle(el);
      return (
        style.visibility !== "hidden" &&
        style.display !== "none" &&
        style.opacity !== "0"
      );
    }

    function isDisabled(el) {
      if (!el) return true;
      if (el.disabled) return true;
      if (el.getAttribute?.("disabled") != null) return true;
      const aria = (el.getAttribute?.("aria-disabled") || "").toLowerCase();
      if (aria === "true") return true;
      const cls = (el.className || "").toString();
      if (/(disabled|is-disabled|coveo-disabled)/i.test(cls)) return true;
      const style = window.getComputedStyle(el);
      if (style.pointerEvents === "none") return true;
      return false;
    }

    function normalize(str) {
      return (str || "").toLowerCase().replace(/\s+/g, " ").trim();
    }

    function recordKey(rec) {
      const name = normalize(rec.name);
      const address = normalize(rec.address);
      const phone = normalize(rec.phone);
      // When we have at least address OR phone, the standard key is unique enough.
      if (address || phone) {
        return [name, address, phone].join("|");
      }
      // Fallback: if only a name was parsed (no contact info), use the full raw text
      // so cards that merely share a name are NOT incorrectly collapsed into one record.
      return normalize(rec.raw_text || name);
    }

    // ==== CLEAN EXPORT HELPERS ====

    const JUNK_NAME_PATTERNS = [
      /\bfaq\b/i,
      /\bfrequently asked questions?\b/i,
      /\bprivacy\b/i,
      /\bterms\b/i,
      /\bcookie\b/i,
      /\bhelp\b/i,
      /\bsupport\b/i,
      /\baccessibility\b/i,
      /\bnearby stores?\b/i,
      /\bview all stores?\b/i,
      /\bstore details?\b/i,
      /\bdirections?\b/i,
      /\bget directions?\b/i,
      /\bopen until\b/i,
      /\bclosed\b/i,
      /\bhours?\b/i,
      /\bfacebook\b/i,
      /\brecent reviews?\b/i,
      /\breviews?\b/i,
      /\bexplore\b/i,
      /\bexplore more\b/i,
      /^share$/i,
      /^share this location$/i,
      /^share location$/i
    ];

    const ADDRESS_HINT_RE =
      /\b(?:[\p{N}]{1,6}(?:[-/][\p{N}]{1,6})?\s+)?[\p{L}\p{N}.'#/\-]+(?:\s+[\p{L}\p{N}.'#/\-]+){0,10}\s+(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|way|court|ct|circle|cir|highway|hwy|parkway|pkwy|place|pl|suite|ste|unit|floor|fl|block|sector|phase|colony|nagar|district|locality|estate|complex)\b/iu;

    const CITY_STATE_ZIP_RE =
      /,\s*[\p{L}][\p{L}\p{M} .'-]{1,40}(?:,\s*[\p{L}][\p{L}\p{M} .'-]{1,40}){0,4}(?:\s+[\p{L}\p{N}][\p{L}\p{N}\- ]{2,10})?(?:\b|$)/u;

    function cleanInlineWhitespace(value) {
      return String(value || "").replace(/\s+/g, " ").trim();
    }

    function normalizeStoreName(value) {
      let s = cleanInlineWhitespace(value);
      s = s.replace(/\s*\([^)]*\)\s*$/g, "").trim(); // remove trailing counts like (22)
      s = s.replace(/\s*[-|]\s*(directions|hours|store details|view store)\s*$/i, "").trim();
      return s;
    }

    function looksLikeJunkName(value) {
      const s = cleanInlineWhitespace(value);
      if (!s) return true;
      if (s.length < 2) return true;
      return JUNK_NAME_PATTERNS.some((re) => re.test(s));
    }

    function looksLikeAddressOnlyName(name) {
      const s = cleanInlineWhitespace(name);
      if (!s) return false;
      if (!hasDigit(s)) return false;
      const hasStreetHint = ADDRESS_HINT_RE.test(s) || ADDRESS_HINT_REGEX.test(s);
      const hasPostal = hasPostalLikeToken(s);
      const hasStateZip = CITY_STATE_ZIP_RE.test(s) || hasCityStateSignal(s);
      const hasNumberContext = hasAddressNumberContext(s);
      return hasStreetHint || (hasPostal && hasStateZip) || (hasNumberContext && (hasPostal || hasStateZip));
    }

    function splitNameAndAddress(rawName, rawAddress, rawText) {
      let name = cleanInlineWhitespace(rawName);
      let address = cleanInlineWhitespace(rawAddress);

      const combined = cleanInlineWhitespace(
        [name, address, rawText || ""].filter(Boolean).join(" ")
      );

      // If address already looks good, just clean the name.
      if (address && (hasAddressSignal(address) || ADDRESS_HINT_RE.test(address) || CITY_STATE_ZIP_RE.test(address))) {
        name = normalizeStoreName(name.replace(address, " "));
        return { name, address };
      }

      // Address leaked into name: split at first street-like token.
      const addrMatch = name.match(ADDRESS_HINT_RE);
      if (addrMatch) {
        const idx = addrMatch.index || 0;
        const extracted = name.slice(idx).trim();
        const left = name.slice(0, idx).trim();
        if (left) name = left;
        if (!address) address = extracted;
      }

      // Fill from combined raw text when missing.
      if (!address) {
        const addrCandidates = combined
          .split(/\s*\|\s*|;\s*/)
          .map((part) => cleanInlineWhitespace(part))
          .filter((part) => part && part.length >= 8 && part.length <= 180 && hasAddressSignal(part));
        if (addrCandidates.length) address = addrCandidates[0];
      }

      // Remove address from name again if still duplicated.
      if (address) {
        const escaped = address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        name = cleanInlineWhitespace(name.replace(new RegExp(escaped, "i"), " "));
      }

      name = normalizeStoreName(name);

      return { name, address };
    }

    function canonicalAddress(value) {
      return cleanInlineWhitespace(value);
    }

    function canonicalKey(rec) {
      const name = normalizeStoreName(rec.name || "").toLowerCase();
      const address = canonicalAddress(rec.address || "").toLowerCase();
      return [name, address].join("|");
    }

    function likelyValidRecord(rec) {
      if (!rec) return false;
      const name = normalizeStoreName(rec.name || "");
      if (looksLikeJunkName(name)) return false;
      if (looksLikeAddressOnlyName(name)) return false;
      if (!name) return false;
      if (name.length > 180) return false;
      return true;
    }

    function cleanAndDedupeRecords(records) {
      const out = [];
      const seen = new Set();

      for (const item of records || []) {
        const rec = { ...(item || {}) };

        // remove phone permanently
        delete rec.phone;
        delete rec.telephone;
        delete rec.tel;
        delete rec.contact;

        const rawText = cleanInlineWhitespace(
          rec.raw_text || rec.text || rec.card_text || ""
        );

        const originalAddress = cleanInlineWhitespace(rec.address || "");
        const split = splitNameAndAddress(rec.name, originalAddress, rawText);
        rec.name = split.name;
        // Keep explicit address as-is (aside from whitespace cleanup). Only backfill if missing.
        rec.address = originalAddress || cleanInlineWhitespace(split.address || "");

        rec.state = cleanInlineWhitespace(rec.state || "");
        rec.source_url = cleanInlineWhitespace(rec.source_url || rec.page_url || rec.url || "");

        if (!likelyValidRecord(rec)) continue;

        const key = canonicalKey(rec);
        if (seen.has(key)) continue;
        seen.add(key);

        out.push({
          name: rec.name,
          address: rec.address,
          state: rec.state,
          source_url: rec.source_url
        });
      }

      return out;
    }

    function toExportRow(rec) {
      return {
        name: rec.name || "",
        address: rec.address || "",
        state: rec.state || "",
        source_url: rec.source_url || ""
      };
    }

    function buildCleanExportRows(records) {
      return cleanAndDedupeRecords(records).map((r) => toExportRow(r));
    }

    const EXPORT_COLUMNS = ["name", "address", "state", "source_url"];

    function sanitizeRecordsForExport(records) {
      // Compatibility wrapper delegates to cleanAndDedupeRecords
      // but also passes through records that have no address (for backward compat with
      // simple manual-picker mode which may not always have addresses).
      const list = Array.isArray(records) ? records : [];
      const seen = new Set();
      const finalRecords = [];

      for (const rec of list) {
        if (!rec) continue;
        const name = normalize(rec.name);
        const raw = normalize(rec.raw_text);
        const address = normalize(rec.address);
        const hasCityState = hasCityStateSignal(rec.raw_text || "");

        if (!name && !address && !hasCityState) continue;

        if (
          /^(faq|faqs|help|help center|customer service|support|contact us|about us|about|privacy policy|privacy|terms|terms of use|terms and conditions|learn more|view details|details|more info|get directions|directions|book now|schedule|appointments?|visit site|facebook|recent reviews?|reviews?|explore|explore more)$/.test(name)
        ) {
          continue;
        }

        if (
          /(faq|frequently asked questions|privacy policy|terms and conditions|customer service|help center|support center)/.test(raw) &&
          !address &&
          !hasCityState
        ) {
          continue;
        }

        // Dedup by name + address (patch 6)
        const dedupeKey = `${normalizeStoreName(rec.name || "").toLowerCase()}|${canonicalAddress(rec.address || "").toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        finalRecords.push(rec);
      }

      return finalRecords;
    }

    const EXCEL_MAX_CELL_TEXT = 32767;

    function truncateForExcelCell(value) {
      const text = value == null ? "" : String(value);
      if (text.length <= EXCEL_MAX_CELL_TEXT) return text;
      return text.slice(0, EXCEL_MAX_CELL_TEXT);
    }

    function sanitizeRecordsForExcel(records) {
      const list = Array.isArray(records) ? records : [];
      return list.map((rec) => {
        const out = {};
        for (const key of Object.keys(rec || {})) {
          const val = rec[key];
          if (val == null) {
            out[key] = val;
            continue;
          }
          if (typeof val === "string") {
            out[key] = truncateForExcelCell(val);
            continue;
          }
          if (typeof val === "number" || typeof val === "boolean") {
            out[key] = val;
            continue;
          }
          try {
            out[key] = truncateForExcelCell(JSON.stringify(val));
          } catch (e) {
            out[key] = truncateForExcelCell(val);
          }
        }
        return out;
      });
    }

    function safeConsoleCall(method, ...args) {
      try {
        if (typeof console === "undefined" || !console) return;
        const fn = console[method];
        if (typeof fn !== "function") return;
        fn.apply(console, args);
      } catch (e) {}
    }

    function log(msg) {
      safeConsoleCall("log", "[LocationScraper]", msg);
    }

    function safeConsoleError(...args) {
      safeConsoleCall("log", "[LocationScraper caught]", ...args);
    }

    let scraping = false;
    let scrapedData = [];

    const LS_UI_STYLE_ID = "location-scraper-ui-styles";
    const LS_TOAST_STACK_ID = "location-scraper-toast-stack";
    const LS_NAV_INTENT_KEY = "__ls_resume_navigation_intent_v2";
    const LS_NAV_INTENT_TTL_MS = 120000;

    function ensureUiStyles() {
      if (document.getElementById(LS_UI_STYLE_ID)) return;
      const style = document.createElement("style");
      style.id = LS_UI_STYLE_ID;
      style.textContent = `
        .ls-ui-host, .ls-ui-host *, .ls-ui-host *::before, .ls-ui-host *::after { box-sizing: border-box !important; }
        .ls-ui-host {
          font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
          color: #0f172a !important;
          text-transform: none !important;
          letter-spacing: normal !important;
          font-style: normal !important;
          -webkit-font-smoothing: antialiased;
          text-rendering: optimizeLegibility;
        }
        .ls-ui-modal, .ls-ui-modal *,
        .ls-ui-toast, .ls-ui-toast *,
        .ls-status-overlay, .ls-status-overlay *,
        .ls-pick-hud, .ls-pick-hud * {
          font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
        }
        .ls-ui-backdrop {
          position: fixed;
          inset: 0;
          z-index: 2147483646;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
          background: rgba(15, 23, 42, 0.56);
          backdrop-filter: blur(6px);
        }
        .ls-ui-modal {
          width: min(520px, calc(100vw - 32px));
          border-radius: 22px;
          background: linear-gradient(180deg, rgba(255,255,255,0.98), rgba(248,250,252,0.98));
          border: 1px solid rgba(148, 163, 184, 0.24);
          box-shadow: 0 28px 90px rgba(15, 23, 42, 0.28);
          overflow: hidden;
          color: #0f172a !important;
        }
        .ls-ui-modal__header {
          padding: 18px 20px 10px;
          background: linear-gradient(135deg, #eff6ff 0%, #ffffff 100%);
          border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        }
        .ls-ui-modal__eyebrow {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 10px;
          border-radius: 999px;
          background: #dbeafe;
          color: #1d4ed8;
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
        .ls-ui-modal__title {
          margin: 12px 0 0;
          font-size: 20px;
          line-height: 1.2;
          font-weight: 800;
          letter-spacing: -0.03em;
          color: #0f172a !important;
        }
        .ls-ui-modal__body {
          padding: 18px 20px 20px;
        }
        .ls-ui-modal__text {
          margin: 0;
          white-space: pre-wrap;
          color: #334155;
          font-size: 14px;
          line-height: 1.65;
          font-weight: 600;
          text-transform: none !important;
        }
        .ls-ui-modal__actions {
          display: flex;
          gap: 12px;
          margin-top: 18px;
        }
        .ls-ui-btn {
          appearance: none;
          border: none;
          border-radius: 14px;
          padding: 12px 16px;
          font-size: 14px;
          font-weight: 800;
          line-height: 1.2;
          text-transform: none !important;
          letter-spacing: normal !important;
          font-style: normal !important;
          cursor: pointer;
          transition: transform 120ms ease, box-shadow 120ms ease, opacity 120ms ease;
        }
        .ls-ui-btn:hover { transform: translateY(-1px); }
        .ls-ui-btn:active { transform: translateY(0); }
        .ls-ui-btn--primary {
          flex: 1;
          background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
          color: #fff !important;
          box-shadow: 0 16px 30px rgba(37, 99, 235, 0.24);
        }
        .ls-ui-btn--secondary {
          flex: 1;
          background: #eef2ff;
          color: #1e3a8a !important;
          border: 1px solid rgba(99, 102, 241, 0.18);
        }
        .ls-ui-toast-stack {
          position: fixed;
          top: 18px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          flex-direction: column;
          gap: 10px;
          width: min(520px, calc(100vw - 28px));
          z-index: 2147483647;
          pointer-events: none;
        }
        .ls-ui-toast {
          pointer-events: none;
          padding: 14px 16px;
          border-radius: 18px;
          color: #eff6ff;
          background: linear-gradient(135deg, rgba(15,23,42,0.98), rgba(30,41,59,0.98));
          box-shadow: 0 20px 40px rgba(15, 23, 42, 0.2);
          border: 1px solid rgba(148, 163, 184, 0.15);
          opacity: 0;
          transform: translateY(-6px);
          transition: opacity 180ms ease, transform 180ms ease;
          white-space: pre-wrap;
          line-height: 1.5;
          font-size: 13px;
        }
        .ls-ui-toast.is-visible { opacity: 1; transform: translateY(0); }
        .ls-ui-toast--success { background: linear-gradient(135deg, rgba(5,150,105,0.98), rgba(4,120,87,0.98)); }
        .ls-ui-toast--warning { background: linear-gradient(135deg, rgba(180,83,9,0.98), rgba(146,64,14,0.98)); }
        .ls-ui-toast--danger { background: linear-gradient(135deg, rgba(185,28,28,0.98), rgba(153,27,27,0.98)); }
        .ls-status-overlay {
          position: fixed;
          right: 18px;
          bottom: 18px;
          z-index: 2147483645;
          width: min(360px, calc(100vw - 24px));
          border-radius: 20px;
          padding: 16px;
          color: #e2e8f0;
          background: linear-gradient(180deg, rgba(15,23,42,0.98), rgba(30,41,59,0.98));
          border: 1px solid rgba(148, 163, 184, 0.16);
          box-shadow: 0 24px 60px rgba(15, 23, 42, 0.35);
          pointer-events: auto;
        }
        .ls-status-overlay__top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 10px;
        }
        .ls-status-overlay__title {
          font-size: 14px;
          font-weight: 800;
          letter-spacing: -0.02em;
        }
        .ls-status-overlay__pill {
          display: inline-flex;
          align-items: center;
          padding: 5px 8px;
          border-radius: 999px;
          background: rgba(37, 99, 235, 0.18);
          color: #bfdbfe;
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
        .ls-status-overlay__bar {
          height: 8px;
          border-radius: 999px;
          background: rgba(148, 163, 184, 0.2);
          overflow: hidden;
        }
        .ls-status-overlay__bar > span {
          display: block;
          height: 100%;
          width: 0%;
          border-radius: 999px;
          background: linear-gradient(135deg, #22c55e 0%, #14b8a6 100%);
          transition: width 220ms ease;
        }
        .ls-status-overlay__text {
          margin-top: 12px;
          color: #cbd5e1;
          font-size: 12.5px;
          line-height: 1.5;
        }
        .ls-status-overlay__main {
          color: #f8fafc;
          font-weight: 700;
          margin-bottom: 2px;
        }
        .ls-status-overlay__sub { opacity: 0.88; }
        .ls-status-overlay__live {
          margin-top: 4px;
          color: rgba(203, 213, 225, 0.72);
          font-size: 11px;
          line-height: 1.35;
          font-weight: 500;
          letter-spacing: 0.01em;
        }
        .ls-status-overlay__controls {
          display: flex;
          gap: 8px;
          margin-top: 14px;
        }
        .ls-status-overlay__controls button {
          appearance: none;
          border: none;
          border-radius: 12px;
          padding: 10px 12px;
          cursor: pointer;
          font-size: 12px;
          font-weight: 800;
          text-transform: none !important;
          letter-spacing: normal !important;
          font-style: normal !important;
        }
        .ls-status-overlay__cancel {
          flex: 1;
          background: #ef4444;
          color: #fff !important;
        }
        .ls-status-overlay__pause { flex: 1; background: #facc15; color: #111827 !important; }
        .ls-status-overlay__downloads {
          flex: 1.45;
          display: flex;
          gap: 8px;
        }
        .ls-status-overlay__downloads button:first-child { flex: 1; background: #2563eb; color: #fff !important; }
        .ls-status-overlay__downloads button:last-child { flex: 1; background: #10b981; color: #fff !important; }
        .ls-pick-hud {
          position: fixed;
          top: 18px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 2147483647;
          width: min(620px, calc(100vw - 24px));
          border-radius: 22px;
          background: linear-gradient(135deg, rgba(15,23,42,0.98), rgba(30,41,59,0.98));
          color: #e2e8f0;
          border: 1px solid rgba(148, 163, 184, 0.16);
          box-shadow: 0 26px 70px rgba(15, 23, 42, 0.34);
          padding: 16px;
          pointer-events: none;
        }
        .ls-pick-hud__eyebrow {
          display: inline-flex;
          align-items: center;
          padding: 6px 10px;
          border-radius: 999px;
          background: rgba(34, 197, 94, 0.14);
          color: #86efac;
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
        .ls-pick-hud__title {
          margin: 10px 0 6px;
          color: #f8fafc;
          font-size: 18px;
          font-weight: 800;
          letter-spacing: -0.03em;
        }
        .ls-pick-hud__body {
          margin: 0;
          white-space: pre-wrap;
          color: #cbd5e1;
          font-size: 13.5px;
          line-height: 1.6;
        }
        .ls-pick-hud__tip {
          margin-top: 12px;
          padding-top: 12px;
          border-top: 1px solid rgba(148, 163, 184, 0.14);
          color: #93c5fd;
          font-size: 12px;
          font-weight: 700;
        }
        /* Notion consistency override */
        .ls-ui-modal {
          border-radius: 12px;
          background: #ffffff;
          border: 1px solid #e8e6e2;
          box-shadow: 0 12px 34px -26px rgba(15, 15, 15, 0.3);
          color: #191919 !important;
        }
        .ls-ui-modal__header {
          background: #f7f7f5;
          border-bottom: 1px solid #ecebe8;
        }
        .ls-ui-modal__eyebrow {
          background: #edf3ff;
          color: #3566cc;
          letter-spacing: 0;
          text-transform: none;
          font-weight: 700;
        }
        .ls-ui-modal__title {
          color: #111111 !important;
          font-size: 18px;
          letter-spacing: -0.02em;
          font-weight: 700;
        }
        .ls-ui-modal__text {
          color: #5f5b54;
          font-size: 13px;
          line-height: 1.55;
          font-weight: 500;
        }
        .ls-ui-btn {
          border-radius: 8px;
          font-weight: 700;
          padding: 10px 14px;
        }
        .ls-ui-btn--primary {
          background: #111111;
          color: #ffffff !important;
          box-shadow: none;
        }
        .ls-ui-btn--secondary {
          background: #ffffff;
          color: #242424 !important;
          border: 1px solid #dddad3;
        }
        .ls-ui-toast {
          border-radius: 10px;
          background: #ffffff;
          color: #232323;
          border: 1px solid #e8e6e2;
          box-shadow: 0 12px 24px -20px rgba(15, 15, 15, 0.22);
          font-size: 12.5px;
          line-height: 1.5;
        }
        .ls-ui-toast--success,
        .ls-ui-toast--warning,
        .ls-ui-toast--danger {
          background: #ffffff;
          color: #232323;
        }
        .ls-status-overlay {
          border-radius: 12px;
          background: #ffffff;
          color: #2a2926;
          border: 1px solid #e8e6e2;
          box-shadow: 0 12px 34px -24px rgba(15, 15, 15, 0.24);
        }
        .ls-status-overlay__title,
        .ls-status-overlay__main {
          color: #171717;
          letter-spacing: -0.01em;
        }
        .ls-status-overlay__pill {
          background: #f7f7f5;
          color: #5f5b54;
          border: 1px solid #e4e2dd;
          letter-spacing: 0;
          text-transform: none;
          font-weight: 700;
        }
        .ls-status-overlay__bar {
          background: #ecebe8;
        }
        .ls-status-overlay__bar > span {
          background: #111111;
        }
        .ls-status-overlay__text,
        .ls-status-overlay__sub,
        .ls-status-overlay__live {
          color: #646059;
          opacity: 1;
          letter-spacing: 0;
        }
        .ls-status-overlay__controls button {
          border-radius: 8px;
          font-weight: 700;
        }
        .ls-status-overlay__cancel,
        .ls-status-overlay__pause,
        .ls-status-overlay__downloads button:first-child,
        .ls-status-overlay__downloads button:last-child {
          background: #111111;
          color: #ffffff !important;
          border: 1px solid #111111;
        }
        .ls-pick-hud {
          border-radius: 12px;
          background: #ffffff;
          color: #2a2926;
          border: 1px solid #e8e6e2;
          box-shadow: 0 12px 34px -24px rgba(15, 15, 15, 0.24);
        }
        .ls-pick-hud__eyebrow {
          background: #f7f7f5;
          color: #5f5b54;
          letter-spacing: 0;
          text-transform: none;
          font-weight: 700;
        }
        .ls-pick-hud__title {
          color: #171717;
          font-size: 16px;
          letter-spacing: -0.01em;
        }
        .ls-pick-hud__body,
        .ls-pick-hud__tip {
          color: #646059;
        }
      `;
      (document.head || document.documentElement || document.body).appendChild(style);
    }

    function ensureToastStack() {
      ensureUiStyles();
      let stack = document.getElementById(LS_TOAST_STACK_ID);
      if (stack && document.body.contains(stack)) return stack;
      stack = document.createElement("div");
      stack.id = LS_TOAST_STACK_ID;
      stack.className = "ls-ui-host ls-ui-toast-stack";
      (document.body || document.documentElement).appendChild(stack);
      return stack;
    }

    function alertOnce(msg, options) {
      log(msg);
      const opts = options || {};
      if (shouldUseSidebarHostedSessionUi()) {
        startSidebarSessionControlLoop();
        publishSidebarNotice(msg, opts.tone || "info").catch(() => {});
        return;
      }
      if (!document.body) return;

      const stack = ensureToastStack();
      const toast = document.createElement("div");
      const tone = opts.tone || "success";
      toast.className = `ls-ui-host ls-ui-toast ls-ui-toast--${tone}`;
      toast.textContent = String(msg || "");
      stack.appendChild(toast);

      requestAnimationFrame(() => toast.classList.add("is-visible"));

      const visibleMs = Math.max(2200, Number(opts.durationMs) || 5200);
      setTimeout(() => {
        toast.classList.remove("is-visible");
        setTimeout(() => toast.remove(), 220);
      }, visibleMs);
    }

    const SIDEBAR_PROMPT_POLL_MS = 280;
    const SIDEBAR_SESSION_CONTROL_POLL_MS = 420;
    let sidebarPromptSequence = 0;
    let sidebarPromptQueue = Promise.resolve();
    let sidebarSessionSequence = 0;
    let sidebarSessionId = null;
    let sidebarSessionPatchQueue = Promise.resolve();
    let sidebarSessionControlTimer = null;
    let sidebarSessionControlBusy = false;
    let sidebarSessionLastHandledControlId = null;
    let cachedSidebarActiveMode = null;
    const SIDEBAR_MODE_HINT_KEY = "__ls_sidebar_mode_hint";
    const sidebarSessionStatus = {
      progressPct: 0,
      mainLine: "",
      subLine: "",
      linksIdentified: null,
      locationsCollected: null
    };

    function getSidebarPromptModeContext() {
      let hintedMode = "";
      try {
        hintedMode = String(sessionStorage.getItem(SIDEBAR_MODE_HINT_KEY) || "").toLowerCase();
      } catch (e) {
        hintedMode = "";
      }
      const workerMode = String(cachedSidebarActiveMode || "").toLowerCase();
      const activeMode = String(window.__SCRAPER_ACTIVE_MODE__ || "").toLowerCase();
      return {
        activeMode,
        workerMode,
        hintedMode
      };
    }

    function hasSessionStorageKey(key) {
      if (!key) return false;
      try {
        return !!sessionStorage.getItem(key);
      } catch (e) {
        return false;
      }
    }

    function setSidebarModeHint(mode) {
      const normalized = String(mode || "").toLowerCase();
      if (normalized !== "state_links" && normalized !== "drop_links") {
        return;
      }
      try {
        sessionStorage.setItem(SIDEBAR_MODE_HINT_KEY, normalized);
      } catch (e) {}
    }

    function isStateLinksPromptContext() {
      const modeContext = getSidebarPromptModeContext();
      if (modeContext.activeMode === "state_links") return true;
      if (modeContext.workerMode === "state_links") return true;
      if (modeContext.hintedMode === "state_links") return true;
      if (hasSessionStorageKey(STATE_LINKS_RUNTIME_KEY)) return true;
      if (hasSessionStorageKey(STATE_LINKS_CONFIG_KEY)) return true;
      if (hasSessionStorageKey(STATE_LINKS_MANUAL_SETUP_KEY)) return true;
      return false;
    }

    function shouldUseSidebarHostedPrompt() {
      if (isStateLinksPromptContext()) {
        return true;
      }
      const modeContext = getSidebarPromptModeContext();
      if (modeContext.activeMode === "drop_links") {
        return true;
      }
      if (modeContext.workerMode && modeContext.workerMode !== "drop_links") {
        return false;
      }
      if (modeContext.workerMode === "drop_links") {
        return true;
      }
      if (modeContext.hintedMode === "drop_links") {
        return true;
      }
      return false;
    }

    function shouldUseSidebarHostedSessionUi() {
      return shouldUseSidebarHostedPrompt();
    }

    function buildSidebarPromptId() {
      sidebarPromptSequence += 1;
      return "sidebar_prompt_" + Date.now().toString(36) + "_" + sidebarPromptSequence.toString(36);
    }

    function buildSidebarSessionId() {
      sidebarSessionSequence += 1;
      return "mode_session_" + Date.now().toString(36) + "_" + sidebarSessionSequence.toString(36);
    }

    function sendRuntimeMessageSafe(payload) {
      return new Promise((resolve) => {
        if (
          typeof chrome === "undefined" ||
          !chrome.runtime ||
          typeof chrome.runtime.sendMessage !== "function"
        ) {
          resolve({ ok: false, error: "runtime_unavailable" });
          return;
        }
        try {
          chrome.runtime.sendMessage(payload, (response) => {
            if (chrome.runtime && chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message || "runtime_error" });
              return;
            }
            resolve(response || { ok: false, error: "empty_response" });
          });
        } catch (e) {
          resolve({ ok: false, error: e && e.message ? e.message : String(e) });
        }
      });
    }

    sendRuntimeMessageSafe({ sidebar_get_state: true }).then((response) => {
      if (response && response.ok && response.state && response.state.activeMode) {
        cachedSidebarActiveMode = String(response.state.activeMode || "").toLowerCase();
      }
    }).catch(() => {});

    async function getPreferredStateLinksSetupMode() {
      const response = await sendRuntimeMessageSafe({ sidebar_get_state: true });
      if (!response || response.ok === false || !response.state) {
        return null;
      }
      const preferred = String(response.state.stateLinksSetupMode || "").toLowerCase();
      if (preferred === "automatic" || preferred === "manual") {
        return preferred;
      }
      return null;
    }

    function enqueueSidebarPrompt(task) {
      const run = sidebarPromptQueue.then(task, task);
      sidebarPromptQueue = run.then(() => null, () => null);
      return run;
    }

    function enqueueSidebarSessionPatch(task) {
      const run = sidebarSessionPatchQueue.then(task, task);
      sidebarSessionPatchQueue = run.then(() => null, () => null);
      return run;
    }

    function ensureSidebarSessionId() {
      if (!sidebarSessionId) {
        sidebarSessionId = buildSidebarSessionId();
      }
      return sidebarSessionId;
    }

    function getSessionBadgeText() {
      if (statusOverlayMode === "completed") {
        return "Completed";
      }
      return isScrapePaused ? "Paused" : "Running";
    }

    function getSidebarSessionControlsState() {
      const hasRows = Array.isArray(currentScrapeRecordsRef) && currentScrapeRecordsRef.length > 0;
      const canPause = statusOverlayMode !== "completed";
      const canCancel = statusOverlayMode !== "completed";
      const canDownload = hasRows && (isScrapePaused || statusOverlayMode === "completed");
      return {
        canPause: canPause,
        canCancel: canCancel,
        canDownload: canDownload,
        hasRows: hasRows
      };
    }

    function toSidebarStatusCount(value) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return null;
      return Math.max(0, Math.floor(numeric));
    }

    function extractSidebarCountFromLines(lines, patterns) {
      const safeLines = Array.isArray(lines) ? lines : [];
      for (let p = 0; p < patterns.length; p += 1) {
        const pattern = patterns[p];
        for (let i = 0; i < safeLines.length; i += 1) {
          const line = String(safeLines[i] || "");
          const match = line.match(pattern);
          if (!match || typeof match[1] === "undefined") continue;
          const parsed = toSidebarStatusCount(match[1]);
          if (parsed != null) return parsed;
        }
      }
      return null;
    }

    function deriveLinksIdentifiedFromStatus(mainLine, subLine, liveDetail, explicitValue) {
      const explicitCount = toSidebarStatusCount(explicitValue);
      if (explicitCount != null) return explicitCount;
      const parsed = extractSidebarCountFromLines([mainLine, subLine, liveDetail], [
        /found\s+(\d+)\s+top[-\s]?level\s+links?/i,
        /\bstate\s+\d+\s*\/\s*(\d+)\b/i,
        /\b(\d+)\s+top[-\s]?level\s+links?/i
      ]);
      return parsed != null ? parsed : null;
    }

    function deriveLocationsCollectedFromStatus(mainLine, subLine, liveDetail, explicitValue) {
      const explicitCount = toSidebarStatusCount(explicitValue);
      if (explicitCount != null) return explicitCount;
      const parsed = extractSidebarCountFromLines([mainLine, subLine, liveDetail], [
        /locations?\s*(?:so\s*far|collected)?\s*[:=]\s*(\d+)/i,
        /\b(\d+)\s+locations?\b/i
      ]);
      return parsed != null ? parsed : null;
    }

    function publishSidebarSessionPatch(patch, options) {
      const opts = options || {};
      return enqueueSidebarSessionPatch(async () => {
        const modeSessionPatch = Object.assign({}, patch || {}, {
          sessionId: opts.sessionId || ensureSidebarSessionId(),
          updatedAt: new Date().toISOString()
        });
        await sendRuntimeMessageSafe({
          sidebar_update_state: true,
          statePatch: {
            modeSessionUi: modeSessionPatch
          }
        });
      });
    }

    function clearSidebarSessionUi() {
      return enqueueSidebarSessionPatch(async () => {
        stopSidebarSessionControlLoop();
        sidebarSessionId = null;
        sidebarSessionLastHandledControlId = null;
        sidebarSessionStatus.progressPct = 0;
        sidebarSessionStatus.mainLine = "";
        sidebarSessionStatus.subLine = "";
        sidebarSessionStatus.linksIdentified = null;
        sidebarSessionStatus.locationsCollected = null;
        try {
          sessionStorage.removeItem(SIDEBAR_MODE_HINT_KEY);
        } catch (e) {}
        await sendRuntimeMessageSafe({
          sidebar_update_state: true,
          statePatch: {
            modeSessionUi: null,
            modePrompt: null
          }
        });
      });
    }

    function publishSidebarStatus(mainLine, subLine, percent, options) {
      const opts = options || {};
      const maybePct = Number(percent);
      if (Number.isFinite(maybePct)) {
        sidebarSessionStatus.progressPct = Math.max(0, Math.min(100, maybePct));
      }
      if (typeof mainLine === "string") {
        sidebarSessionStatus.mainLine = mainLine;
      }
      if (typeof subLine === "string") {
        sidebarSessionStatus.subLine = subLine;
      }
      const nextLiveDetail = statusOverlayLiveDetail || "";
      const derivedLinksIdentified = deriveLinksIdentifiedFromStatus(
        sidebarSessionStatus.mainLine,
        sidebarSessionStatus.subLine,
        nextLiveDetail,
        opts.linksIdentified
      );
      const derivedLocationsCollected = deriveLocationsCollectedFromStatus(
        sidebarSessionStatus.mainLine,
        sidebarSessionStatus.subLine,
        nextLiveDetail,
        opts.locationsCollected
      );
      if (derivedLinksIdentified != null) {
        sidebarSessionStatus.linksIdentified = derivedLinksIdentified;
      }
      if (derivedLocationsCollected != null) {
        sidebarSessionStatus.locationsCollected = derivedLocationsCollected;
      }
      const statusPatch = {
        badge: getSessionBadgeText(),
        progressPct: sidebarSessionStatus.progressPct,
        mainLine: sidebarSessionStatus.mainLine || "",
        subLine: sidebarSessionStatus.subLine || "",
        liveDetail: nextLiveDetail,
        isPaused: isScrapePaused,
        linksIdentified: sidebarSessionStatus.linksIdentified,
        locationsCollected: sidebarSessionStatus.locationsCollected
      };
      const sessionPatch = {
        status: statusPatch,
        controls: getSidebarSessionControlsState()
      };
      if (opts.clearNotice) {
        sessionPatch.notice = null;
      }
      return publishSidebarSessionPatch(sessionPatch);
    }

    function publishSidebarNotice(msg, tone) {
      return publishSidebarSessionPatch({
        notice: {
          tone: tone || "info",
          text: String(msg || ""),
          at: new Date().toISOString()
        }
      });
    }

    function publishSidebarInstruction(instructionText) {
      return publishSidebarSessionPatch({
        instructionText: String(instructionText || "")
      });
    }

    function publishSidebarControlsOnly() {
      return publishSidebarSessionPatch({
        status: {
          badge: getSessionBadgeText(),
          liveDetail: statusOverlayLiveDetail || "",
          isPaused: isScrapePaused,
          linksIdentified: sidebarSessionStatus.linksIdentified,
          locationsCollected: sidebarSessionStatus.locationsCollected
        },
        controls: getSidebarSessionControlsState()
      });
    }

    async function handleSidebarSessionControlAction(request) {
      const action = request && request.action ? String(request.action) : "";
      if (!action) {
        throw new Error("Missing control action");
      }
      if (action === "state_links_manual_add_field") {
        await stateLinksManualAddFieldFromSidebar();
        return;
      }
      if (action === "state_links_manual_reset_preview") {
        await stateLinksManualResetPreviewFromSidebar();
        return;
      }
      if (action === "state_links_manual_done_preview") {
        await stateLinksManualDonePreviewFromSidebar();
        return;
      }
      if (action === "state_links_manual_pick_next_level") {
        await stateLinksManualPickNextLevelFromSidebar();
        return;
      }
      if (action === "state_links_manual_location_visible") {
        await stateLinksManualLocationVisibleFromSidebar();
        return;
      }
      if (action === "pause_resume") {
        togglePause();
        return;
      }
      if (action === "cancel") {
        cancelCurrentScrape();
        return;
      }
      if (action === "download_csv") {
        await downloadRecordsAsCSV(currentScrapeRecordsRef || []);
        return;
      }
      if (action === "download_xlsx") {
        await downloadRecordsAsExcel(currentScrapeRecordsRef || []);
        return;
      }
      throw new Error("Unsupported control action: " + action);
    }

    async function pollSidebarSessionControls() {
      if (sidebarSessionControlBusy) {
        return;
      }
      if (!shouldUseSidebarHostedSessionUi()) {
        return;
      }
      if (!sidebarSessionId) {
        return;
      }
      sidebarSessionControlBusy = true;
      try {
        const stateResp = await sendRuntimeMessageSafe({ sidebar_get_state: true });
        if (!stateResp || stateResp.ok === false) {
          return;
        }
        const state = stateResp.state || {};
        cachedSidebarActiveMode = String(state.activeMode || "").toLowerCase();
        const modeSessionUi = state.modeSessionUi || null;
        if (!modeSessionUi || modeSessionUi.sessionId !== sidebarSessionId) {
          return;
        }
        const request = modeSessionUi.controlRequest || null;
        if (!request || !request.requestId || !request.action) {
          return;
        }
        if (request.requestId === sidebarSessionLastHandledControlId) {
          return;
        }
        sidebarSessionLastHandledControlId = request.requestId;
        let ok = true;
        let errorText = "";
        try {
          await handleSidebarSessionControlAction(request);
        } catch (e) {
          ok = false;
          errorText = e && e.message ? e.message : String(e);
        }
        const postActionControls = request.action === "cancel"
          ? {
              canPause: false,
              canCancel: false,
              canDownload: false,
              hasRows: Array.isArray(currentScrapeRecordsRef) && currentScrapeRecordsRef.length > 0
            }
          : getSidebarSessionControlsState();
        await publishSidebarSessionPatch({
          controlRequest: null,
          controlAck: {
            requestId: request.requestId,
            action: request.action,
            ok: ok,
            error: errorText,
            at: new Date().toISOString()
          },
          controls: postActionControls
        });
      } finally {
        sidebarSessionControlBusy = false;
      }
    }

    function startSidebarSessionControlLoop() {
      if (!shouldUseSidebarHostedSessionUi()) {
        return;
      }
      if (sidebarSessionControlTimer) {
        return;
      }
      sidebarSessionControlTimer = setInterval(() => {
        pollSidebarSessionControls().catch(() => {});
      }, SIDEBAR_SESSION_CONTROL_POLL_MS);
    }

    function stopSidebarSessionControlLoop() {
      if (sidebarSessionControlTimer) {
        clearInterval(sidebarSessionControlTimer);
      }
      sidebarSessionControlTimer = null;
      sidebarSessionControlBusy = false;
    }

    function beginSidebarSession(modeLabel) {
      if (!shouldUseSidebarHostedSessionUi()) {
        return;
      }
      try {
        const activeMode = String(window.__SCRAPER_ACTIVE_MODE__ || "").toLowerCase();
        if (activeMode === "state_links" || activeMode === "drop_links") {
          sessionStorage.setItem(SIDEBAR_MODE_HINT_KEY, activeMode);
        }
      } catch (e) {}
      sidebarSessionId = buildSidebarSessionId();
      sidebarSessionLastHandledControlId = null;
      sidebarSessionStatus.progressPct = 0;
      sidebarSessionStatus.mainLine = "";
      sidebarSessionStatus.subLine = "";
      sidebarSessionStatus.linksIdentified = null;
      sidebarSessionStatus.locationsCollected = null;
      statusOverlayLiveDetail = "";
      startSidebarSessionControlLoop();
      publishSidebarSessionPatch({
        mode: modeLabel || "",
        instructionText: "",
        status: {
          badge: getSessionBadgeText(),
          progressPct: 0,
          mainLine: "",
          subLine: "",
          liveDetail: "",
          isPaused: isScrapePaused,
          linksIdentified: 0,
          locationsCollected: 0
        },
        notice: null,
        manualSetup: null,
        dropdownSetup: null,
        controls: getSidebarSessionControlsState(),
        controlRequest: null,
        controlAck: null
      }, { sessionId: sidebarSessionId }).catch(() => {});
    }

    async function clearSidebarPromptIfCurrent(promptId) {
      const stateResp = await sendRuntimeMessageSafe({ sidebar_get_state: true });
      if (!stateResp || stateResp.ok === false) return;
      const state = stateResp.state || {};
      const modePrompt = state.modePrompt || null;
      if (modePrompt && modePrompt.id === promptId) {
        await sendRuntimeMessageSafe({
          sidebar_update_state: true,
          statePatch: { modePrompt: null }
        });
      }
    }

    function clearSidebarPromptState() {
      return sendRuntimeMessageSafe({
        sidebar_update_state: true,
        statePatch: { modePrompt: null }
      });
    }

    async function runSidebarPromptConfirm(msg, options) {
      const opts = options || {};
      const promptId = buildSidebarPromptId();
      const promptPayload = {
        id: promptId,
        status: "pending",
        createdAt: new Date().toISOString(),
        eyebrow: String(opts.eyebrow || "Location Scraper"),
        title: String(opts.title || "Please confirm"),
        message: String(msg || ""),
        okText: String(opts.okText || "Continue"),
        cancelText: String(opts.cancelText || "Cancel"),
        choice: null
      };

      const patchResp = await sendRuntimeMessageSafe({
        sidebar_update_state: true,
        statePatch: {
          modePrompt: promptPayload
        }
      });

      if (!patchResp || patchResp.ok === false) {
        alertOnce("Could not open the sidebar prompt. Please keep the sidebar open and try again.", {
          tone: "warning"
        });
        return false;
      }

      while (true) {
        await sleep(SIDEBAR_PROMPT_POLL_MS);
        const stateResp = await sendRuntimeMessageSafe({ sidebar_get_state: true });
        if (!stateResp || stateResp.ok === false) {
          continue;
        }

        const state = stateResp.state || {};
        const activeMode = String(state.activeMode || "").toLowerCase();
        const modePrompt = state.modePrompt || null;

        if (activeMode !== "state_links" && activeMode !== "drop_links") {
          await clearSidebarPromptIfCurrent(promptId);
          return false;
        }

        if (!modePrompt || modePrompt.id !== promptId) {
          continue;
        }

        if (modePrompt.status === "resolved") {
          const choice = modePrompt.choice === true;
          await sendRuntimeMessageSafe({
            sidebar_update_state: true,
            statePatch: { modePrompt: null }
          });
          return choice;
        }
      }
    }

    function customConfirm(msg, options) {
      if (isStateLinksPromptContext()) {
        return enqueueSidebarPrompt(() => runSidebarPromptConfirm(msg, options));
      }
      if (shouldUseSidebarHostedPrompt()) {
        return enqueueSidebarPrompt(() => runSidebarPromptConfirm(msg, options));
      }
      return new Promise((resolve) => {
        if (!document.body) {
          resolve(confirm(msg));
          return;
        }

        ensureUiStyles();
        const opts = options || {};
        const bg = document.createElement("div");
        bg.id = "location-scraper-confirm-bg";
        bg.className = "ls-ui-host ls-ui-backdrop";

        const box = document.createElement("div");
        box.className = "ls-ui-modal";
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-modal", "true");

        const header = document.createElement("div");
        header.className = "ls-ui-modal__header";

        const eyebrow = document.createElement("div");
        eyebrow.className = "ls-ui-modal__eyebrow";
        eyebrow.textContent = opts.eyebrow || "Location Scraper";

        const title = document.createElement("h2");
        title.className = "ls-ui-modal__title";
        title.textContent = opts.title || "Please confirm";

        header.appendChild(eyebrow);
        header.appendChild(title);

        const body = document.createElement("div");
        body.className = "ls-ui-modal__body";

        const text = document.createElement("p");
        text.className = "ls-ui-modal__text";
        text.textContent = String(msg || "");

        const btnContainer = document.createElement("div");
        btnContainer.className = "ls-ui-modal__actions";

        const cancelBtn = document.createElement("button");
        cancelBtn.className = "ls-ui-btn ls-ui-btn--secondary";
        cancelBtn.textContent = opts.cancelText || "Cancel";

        const okBtn = document.createElement("button");
        okBtn.className = "ls-ui-btn ls-ui-btn--primary";
        okBtn.textContent = opts.okText || "Continue";

        const cleanup = (result) => {
          document.removeEventListener("keydown", onKeydown, true);
          bg.remove();
          resolve(result);
        };

        const onKeydown = (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cleanup(false);
          } else if (event.key === "Enter") {
            event.preventDefault();
            cleanup(true);
          }
        };

        cancelBtn.onclick = () => cleanup(false);
        okBtn.onclick = () => cleanup(true);
        bg.addEventListener("click", (event) => {
          if (event.target === bg) cleanup(false);
        });

        btnContainer.appendChild(cancelBtn);
        btnContainer.appendChild(okBtn);
        body.appendChild(text);
        body.appendChild(btnContainer);
        box.appendChild(header);
        box.appendChild(body);
        bg.appendChild(box);
        document.body.appendChild(bg);
        document.addEventListener("keydown", onKeydown, true);
        setTimeout(() => okBtn.focus(), 0);
      });
    }

    function getNavigationIntentSnapshot() {
      try {
        const raw = sessionStorage.getItem(LS_NAV_INTENT_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    }

    function clearExpectedNavigation(mode) {
      try {
        const existing = getNavigationIntentSnapshot();
        if (mode && existing && existing.mode && existing.mode !== mode) return;
        sessionStorage.removeItem(LS_NAV_INTENT_KEY);
      } catch (e) { }
    }

    function urlLooselyMatches(expectedUrl, currentUrl) {
      if (!expectedUrl) return true;
      try {
        const expected = new URL(expectedUrl, window.location.href);
        const current = new URL(currentUrl || window.location.href, window.location.href);
        const normalizePath = (pathname) => (pathname || "/").replace(/\/+$/g, "") || "/";
        return (
          expected.origin === current.origin &&
          normalizePath(expected.pathname) === normalizePath(current.pathname)
        );
      } catch (e) {
        return false;
      }
    }

    function markExpectedNavigation(meta) {
      const info = meta || {};
      const payload = {
        mode: info.mode || "unknown",
        url: info.url ? normalizeUrl(info.url, window.location.href) : "",
        reason: info.reason || "",
        createdAt: Date.now(),
        expiresAt: Date.now() + Math.max(5000, Number(info.ttlMs) || LS_NAV_INTENT_TTL_MS)
      };
      try {
        sessionStorage.setItem(LS_NAV_INTENT_KEY, JSON.stringify(payload));
      } catch (e) {
        log(`navigation intent save skipped (${e?.message || "unknown"})`);
      }
    }

    function consumeExpectedNavigation(mode, currentUrl) {
      const payload = getNavigationIntentSnapshot();
      if (!payload) return false;
      if (payload.expiresAt && Date.now() > payload.expiresAt) {
        clearExpectedNavigation();
        return false;
      }
      if (mode && payload.mode && payload.mode !== mode) {
        return false;
      }
      if (!urlLooselyMatches(payload.url || "", currentUrl || window.location.href)) {
        return false;
      }
      clearExpectedNavigation();
      return true;
    }

    function cancelCurrentScrape(options) {
      const opts = options || {};
      clearExpectedNavigation();
      clearState();
      try { clearStateLinksArtifacts(); } catch (e) { }
      if (shouldUseSidebarHostedPrompt()) {
        clearSidebarPromptState().catch(() => {});
      }
      if (shouldUseSidebarHostedSessionUi()) {
        publishSidebarSessionPatch({
          instructionText: "",
          manualSetup: null,
          dropdownSetup: null
        }).catch(() => {});
      }
      hideStatusOverlay();
      stopSinglePick(true);
      currentScrapeRecordsRef = Array.isArray(scrapedData) ? scrapedData : [];
      scraping = false;
      scrapedData = Array.isArray(scrapedData) ? scrapedData : [];
      if (!opts.silent) {
        alertOnce(opts.message || "Cancelled the current run.", { tone: "warning", durationMs: 3200 });
      }
    }

    // ---------- Status overlay ----------

    let statusOverlay = null;

    function ensureStatusOverlay() {
      if (
        statusOverlay &&
        statusOverlay.wrapper &&
        document.body.contains(statusOverlay.wrapper)
      ) {
        return statusOverlay;
      }

      ensureUiStyles();
      const wrapper = document.createElement("div");
      wrapper.id = "location-scraper-status-overlay";
      wrapper.className = "ls-ui-host ls-status-overlay";

      const top = document.createElement("div");
      top.className = "ls-status-overlay__top";

      const title = document.createElement("div");
      title.className = "ls-status-overlay__title";
      title.textContent = "Location Scraper";

      const pill = document.createElement("div");
      pill.className = "ls-status-overlay__pill";
      pill.textContent = "Running";

      top.appendChild(title);
      top.appendChild(pill);

      const barOuter = document.createElement("div");
      barOuter.className = "ls-status-overlay__bar";

      const barInner = document.createElement("span");
      barOuter.appendChild(barInner);

      const text = document.createElement("div");
      text.className = "ls-status-overlay__text";

      const controlsRow = document.createElement("div");
      controlsRow.className = "ls-status-overlay__controls";

      const cancelBtn = document.createElement("button");
      cancelBtn.id = "ls-cancel-btn";
      cancelBtn.className = "ls-status-overlay__cancel";
      cancelBtn.textContent = "Cancel";
      cancelBtn.onclick = () => cancelCurrentScrape();

      const pauseBtn = document.createElement("button");
      pauseBtn.id = "ls-pause-btn";
      pauseBtn.className = "ls-status-overlay__pause";
      pauseBtn.textContent = isScrapePaused ? "Resume" : "Pause";
      pauseBtn.onclick = togglePause;

      const dlGroup = document.createElement("div");
      dlGroup.id = "ls-dl-group";
      dlGroup.className = "ls-status-overlay__downloads";
      dlGroup.style.display = isScrapePaused ? "flex" : "none";

      const csvBtn = document.createElement("button");
      csvBtn.textContent = "CSV";
      csvBtn.onclick = () => { void downloadRecordsAsCSV(currentScrapeRecordsRef); };

      const xlsxBtn = document.createElement("button");
      xlsxBtn.textContent = "XLSX";
      xlsxBtn.onclick = () => {
        if (typeof window.XLSX !== "undefined" || typeof XLSX !== "undefined") {
          void downloadRecordsAsExcel(currentScrapeRecordsRef);
        } else {
          alertOnce("XLSX library not found. Please use CSV instead.", { tone: "warning" });
        }
      };

      dlGroup.appendChild(csvBtn);
      dlGroup.appendChild(xlsxBtn);
      controlsRow.appendChild(pauseBtn);
      controlsRow.appendChild(cancelBtn);
      controlsRow.appendChild(dlGroup);

      wrapper.appendChild(top);
      wrapper.appendChild(barOuter);
      wrapper.appendChild(text);
      wrapper.appendChild(controlsRow);

      document.body.appendChild(wrapper);

      statusOverlay = {
        wrapper,
        bar: barInner,
        text,
        cancelBtn,
        pauseBtn,
        dlGroup,
        pill
      };
      syncStatusOverlayControls();
      return statusOverlay;
    }

    function setStatusOverlayLiveDetail(detailLine) {
      const nextText = String(detailLine || "").trim();
      statusOverlayLiveDetail = nextText;
      if (shouldUseSidebarHostedSessionUi()) {
        startSidebarSessionControlLoop();
        publishSidebarStatus(undefined, undefined, undefined).catch(() => {});
        return;
      }
      if (!statusOverlay || !statusOverlay.text) return;

      let live = statusOverlay.text.querySelector(".ls-status-overlay__live");
      if (!nextText) {
        if (live && live.parentNode) live.parentNode.removeChild(live);
        return;
      }

      if (!live) {
        live = document.createElement("div");
        live.className = "ls-status-overlay__live";
        statusOverlay.text.appendChild(live);
      }
      live.textContent = nextText;
    }

    function updateStatusOverlay(percent, mainLine, subLine) {
      if (shouldUseSidebarHostedSessionUi()) {
        startSidebarSessionControlLoop();
        publishSidebarStatus(mainLine, subLine, percent).catch(() => {});
        return;
      }
      const ov = ensureStatusOverlay();
      if (typeof percent === "number" && isFinite(percent)) {
        const clamped = Math.max(0, Math.min(100, percent));
        ov.bar.style.width = clamped.toFixed(1) + "%";
      }

      ov.text.innerHTML = "";
      if (mainLine) {
        const main = document.createElement("div");
        main.className = "ls-status-overlay__main";
        main.textContent = mainLine;
        ov.text.appendChild(main);
      }
      if (subLine) {
        const sub = document.createElement("div");
        sub.className = "ls-status-overlay__sub";
        sub.textContent = subLine;
        ov.text.appendChild(sub);
      }
      if (statusOverlayLiveDetail) {
        const live = document.createElement("div");
        live.className = "ls-status-overlay__live";
        live.textContent = statusOverlayLiveDetail;
        ov.text.appendChild(live);
      }

      ov.pill.textContent = statusOverlayMode === "completed" ? "Completed" : (isScrapePaused ? "Paused" : "Running");
      syncStatusOverlayControls();
    }

    function showStatusOverlay() {
      if (shouldUseSidebarHostedSessionUi()) {
        startSidebarSessionControlLoop();
        publishSidebarStatus(undefined, undefined, undefined).catch(() => {});
        return;
      }
      ensureStatusOverlay();
      syncStatusOverlayControls();
    }

    function hideStatusOverlay() {
      if (shouldUseSidebarHostedSessionUi()) {
        if (sidebarSessionId) {
          publishSidebarSessionPatch({
            instructionText: "",
            status: {
              badge: "",
              progressPct: 0,
              mainLine: "",
              subLine: "",
              liveDetail: "",
              isPaused: false
            },
            controls: {
              canPause: false,
              canCancel: false,
              canDownload: false,
              hasRows: Array.isArray(currentScrapeRecordsRef) && currentScrapeRecordsRef.length > 0
            }
          }).catch(() => {});
        }
      }
      if (
        statusOverlay &&
        statusOverlay.wrapper &&
        statusOverlay.wrapper.parentNode
      ) {
        statusOverlay.wrapper.parentNode.removeChild(statusOverlay.wrapper);
      }
      statusOverlay = null;
      statusOverlayMode = "running";
      statusOverlayLiveDetail = "";
      sidebarSessionStatus.progressPct = 0;
      sidebarSessionStatus.mainLine = "";
      sidebarSessionStatus.subLine = "";
      sidebarSessionStatus.linksIdentified = null;
      sidebarSessionStatus.locationsCollected = null;
      if (isScrapePaused) {
        isScrapePaused = false;
        if (scrapePauseResolver) {
          const resolve = scrapePauseResolver;
          scrapePauseResolver = null;
          resolve();
        }
      }
    }

    // ---------- Element picking (hover + click) ----------

    let pickActive = false;
    let pickCallback = null;
    let pickOptions = null;
    let highlightEl = null;
    let moveListener = null;
    let clickListener = null;
    let keyListener = null;
    let pointerDownListener = null;
    let mouseDownListener = null;
    let touchStartListener = null;
    let pickBanner = null;

    function clearHighlight() {
      if (highlightEl) {
        highlightEl.style.outline = "";
        highlightEl.style.boxShadow = "";
        highlightEl = null;
      }
    }

    function stopSinglePick(silent) {
      if (!pickActive && !pickBanner) {
        if (shouldUseSidebarHostedSessionUi()) {
          publishSidebarInstruction("").catch(() => {});
        }
        return;
      }
      pickActive = false;
      document.removeEventListener("mousemove", moveListener, true);
      document.removeEventListener("click", clickListener, true);
      document.removeEventListener("keydown", keyListener, true);
      document.removeEventListener("pointerdown", pointerDownListener, true);
      document.removeEventListener("mousedown", mouseDownListener, true);
      document.removeEventListener("touchstart", touchStartListener, true);
      clearHighlight();
      if (pickBanner && pickBanner.parentNode) pickBanner.parentNode.removeChild(pickBanner);
      pickBanner = null;
      moveListener = null;
      clickListener = null;
      keyListener = null;
      pointerDownListener = null;
      mouseDownListener = null;
      touchStartListener = null;
      pickCallback = null;
      pickOptions = null;
      if (shouldUseSidebarHostedSessionUi()) {
        publishSidebarInstruction("").catch(() => {});
      }
      if (!silent) {
        alertOnce("Selection cancelled.", { tone: "warning", durationMs: 2600 });
      }
    }

    function buildCssSelector(el) {
      if (!el || el.nodeType !== 1) return "";
      if (el.id) {
        if (window.CSS && CSS.escape) {
          return "#" + CSS.escape(el.id);
        }
        return "#" + el.id.replace(/([^\\w-])/g, "\\$1");
      }

      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 4) {
        let selector = node.nodeName.toLowerCase();

        let usedClass = "";
        if (node.classList && node.classList.length) {
          const clsArr = Array.from(node.classList).filter(c => !STATE_CLASS_RE.test(c));
          if (clsArr.length > 0) {
            usedClass = clsArr[0];
            if (window.CSS && CSS.escape) {
              selector += "." + CSS.escape(usedClass);
            } else {
              selector += "." + usedClass.replace(/([^\w-])/g, "\\$1");
            }
          }
        }

        if (node.parentElement) {
          const siblings = Array.from(node.parentElement.children);
          const sameSelector = siblings.filter((n) => {
            try { return n.matches(selector); } catch (e) { return false; }
          });

          if (sameSelector.length > 1) {
            const sameTag = siblings.filter((n) => n.nodeName === node.nodeName);
            const idx = sameTag.indexOf(node) + 1;
            if (idx > 0) selector += `:nth-of-type(${idx})`;
          }
        }
        parts.unshift(selector);
        node = node.parentElement;
      }
      return parts.join(" > ");
    }

    /**
     * options:
     *  - allowPageClick: if false, we preventDefault/stopPropagation
     */
    function startSinglePick(instructionText, onPicked, options) {
      stopSinglePick(true);
      ensureUiStyles();

      pickActive = true;
      pickCallback = onPicked || null;
      pickOptions = options || {};
      const useSidebarUi = shouldUseSidebarHostedSessionUi();
      if (useSidebarUi) {
        startSidebarSessionControlLoop();
        publishSidebarInstruction(instructionText || "").catch(() => {});
      }

      if (!useSidebarUi) {
        pickBanner = document.createElement("div");
        pickBanner.id = "location-scraper-pick-banner";
        pickBanner.className = "ls-ui-host ls-pick-hud";

        const eyebrow = document.createElement("div");
        eyebrow.className = "ls-pick-hud__eyebrow";
        eyebrow.textContent = "Pick a sample element";

        const title = document.createElement("div");
        title.className = "ls-pick-hud__title";
        title.textContent = "Move your mouse, then click once";

        const body = document.createElement("p");
        body.className = "ls-pick-hud__body";
        body.textContent = instructionText;

        const tip = document.createElement("div");
        tip.className = "ls-pick-hud__tip";
        tip.textContent = "Press Esc to cancel. The page will not be clicked unless this mode needs it.";

        pickBanner.appendChild(eyebrow);
        pickBanner.appendChild(title);
        pickBanner.appendChild(body);
        pickBanner.appendChild(tip);
        document.body.appendChild(pickBanner);
      }

      // ── Overlay-piercing element detection ──────────────────────────
      // Only check the element ITSELF, never walk ancestors. The results
      // panel is often INSIDE a container with "map" in its id/class.

      function isDirectMapBlocker(el) {
        if (!el || el.nodeType !== 1) return false;
        const tag = (el.tagName || "").toLowerCase();
        if (tag === "canvas" || tag === "iframe") return true;
        const cls = (el.className || "").toString();
        if (/\bgm-style\b/.test(cls) || /\bgm-style-pbc\b/.test(cls)) return true;
        if (el.parentElement && /\bgm-style\b/.test((el.parentElement.className || "").toString())) {
          const text = (el.innerText || el.textContent || "").trim();
          if (text.length < 10) return true;
        }
        if (/\bleaflet-(?:tile-pane|overlay-pane|map-pane|proxy)\b/.test(cls)) return true;
        if (/\bmapboxgl-canvas-container\b/.test(cls) || /\bmapboxgl-canvas\b/.test(cls)) return true;
        return false;
      }

      function isOurPickerUi(el) {
        if (!el) return false;
        try {
          return !!el.closest("#location-scraper-pick-banner, .ls-ui-host, #location-scraper-status-overlay, #location-scraper-toast-stack, #location-scraper-confirm-bg");
        } catch (_) {}
        return false;
      }

      function pierceAtPoint(x, y) {
        const hidden = [];
        let result = null;
        try {
          for (let i = 0; i < 6; i++) {
            const el = document.elementFromPoint(x, y);
            if (!el) break;
            if (isOurPickerUi(el)) { el.style.pointerEvents = "none"; hidden.push(el); continue; }
            if (isDirectMapBlocker(el)) { el.style.pointerEvents = "none"; hidden.push(el); continue; }
            result = el;
            break;
          }
        } finally {
          for (const h of hidden) { try { h.style.pointerEvents = ""; } catch (_) {} }
        }
        return result;
      }

      moveListener = function (e) {
        if (!pickActive) return;
        let el = document.elementFromPoint(e.clientX, e.clientY);
        if (el && (isOurPickerUi(el) || isDirectMapBlocker(el))) {
          el = pierceAtPoint(e.clientX, e.clientY) || el;
        }
        if (el && el !== highlightEl) {
          clearHighlight();
          highlightEl = el;
          highlightEl.style.outline = "2px solid #22c55e";
          highlightEl.style.boxShadow = "0 0 0 4px rgba(34,197,94,0.18)";
        }
      };

      clickListener = function (e) {
        if (!pickActive) return;
        const allow = !!(pickOptions && pickOptions.allowPageClick);
        if (!allow) {
          try { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); } catch (err) { }
        }
        let el = e.target;
        if (el && (isOurPickerUi(el) || isDirectMapBlocker(el))) {
          el = highlightEl || pierceAtPoint(e.clientX, e.clientY) || el;
        }
        if (!el) el = highlightEl;

        const selector = buildCssSelector(el);
        const preview = ((getElementText(el, { allowHiddenTextFallback: true }) || "").trim()).slice(0, 120);

        stopSinglePick(true);

        if (!el) {
          alertOnce("Could not detect the clicked element. Please try again.", { tone: "danger" });
          return;
        }

        log("Picked element: " + selector + " | " + preview);

        if (typeof onPicked === "function") {
          onPicked({ element: el, selector, preview });
        }
      };

      keyListener = function (e) {
        if (!pickActive) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          stopSinglePick(false);
        }
      };

      const suppressInteraction = function (e) {
        if (!pickActive) return;
        const allow = !!(pickOptions && pickOptions.allowPageClick);
        if (allow) return;
        try {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        } catch (err) { }
      };
      pointerDownListener = suppressInteraction;
      mouseDownListener = suppressInteraction;
      touchStartListener = suppressInteraction;

      document.addEventListener("mousemove", moveListener, true);
      document.addEventListener("click", clickListener, true);
      document.addEventListener("keydown", keyListener, true);
      document.addEventListener("pointerdown", pointerDownListener, true);
      document.addEventListener("mousedown", mouseDownListener, true);
      document.addEventListener("touchstart", touchStartListener, { capture: true, passive: false });
    }




    // ---------- Parsing helpers ----------

    const NON_DATA_LINE_RE = /^(closed( today)?|open( today| now)?|office info|schedule|book( now| online)?|request appointment|get directions|view details|call now|hours?|directions?|map|website|visit website|share( this location)?|[\w\s]+ (physician|provider|clinician|nurse|np|pa|md|do|advanced practice)s? jobs?|[\w\s]+ jobs?|apply( to .+)?|inquire( about .+)?|\d+ selected|0 selected|all filters?|ed visits?|acep accreditation|em residency|fm residency|facility type|annual ed visits?|residency program|learn more|view (profile|listing|location|details?))$/i;

    function isNoiseLine(line) {
      const txt = (line || "").replace(/\s+/g, " ").trim();
      if (!txt) return true;
      if (NON_DATA_LINE_RE.test(txt)) return true;
      if (txt.length <= 2) return true;
      return false;
    }

    function cleanMeaningfulLines(lines) {
      return (lines || [])
        .map((l) => (l || "").replace(/\s+/g, " ").trim())
        .filter((l) => l && !isNoiseLine(l));
    }

    function looksLikeCommaSeparatedServiceName(text) {
      const txt = cleanInlineWhitespace(text);
      if (!txt || txt.length < 4) return false;
      if (!txt.includes(",")) return false;
      if (hasDigit(txt)) return false;
      if (hasCityStateSignal(txt)) return false;
      if (ADDRESS_HINT_REGEX.test(txt)) return false;

      const parts = txt
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length < 2 || parts.length > 4) return false;

      for (const part of parts) {
        if (!hasLetter(part)) return false;
        if (part.split(/\s+/).length > 8) return false;
      }

      return true;
    }

    function looksLikeAddressOnlyText(value) {
      const txt = cleanInlineWhitespace(value);
      if (!txt) return false;

      if (hasAddressSignal(txt)) return true;
      if (hasCityStateSignal(txt)) return true;
      if (ADDRESS_NUMBER_RE.test(txt) && (ADDRESS_HINT_REGEX.test(txt) || /,/.test(txt))) return true;
      if (hasPostalLikeToken(txt) && hasLetter(txt)) return true;

      const addrHints =
        txt.match(/\b(street|st\.?|road|rd\.?|ave\.?|avenue|suite|ste\.?|blvd|lane|ln\.?|drive|dr\.?|way|court|ct\.?|place|pl\.?|boulevard|highway|hwy|parkway|pkwy|route|rte|circle|cir|floor|fl\.?|building|bldg|block|sector|phase|colony|nagar|district|locality)\b/ig) || [];
      if (addrHints.length >= 2) return true;
      if (addrHints.length >= 1 && hasDigit(txt)) return true;

      return false;
    }

    function isLikelyNameValue(value) {
      const txt = cleanInlineWhitespace(value);
      if (!txt) return false;
      if (txt.length < 2) return false;
      if (NON_DATA_LINE_RE.test(txt)) return false;
      if (looksLikeJunkName(txt)) return false;
      if (PHONE_REGEX.test(txt)) return false;
      if (looksLikeAddressOnlyText(txt) && !looksLikeCommaSeparatedServiceName(txt)) return false;
      if (!hasLetter(txt)) return false;
      return true;
    }

    function pickBestNameCandidateFromElement(el) {
      if (!el) return "";
      const selectors = [
        "h1, h2, h3, h4, h5, h6",
        "[itemprop='name']",
        "a[href][class*='name']",
        "a[href][class*='title']",
        "[class*='name']",
        "[class*='title']",
        "a[href]"
      ];
      const seen = new Set();

      for (const selector of selectors) {
        const nodes = Array.from(el.querySelectorAll(selector));
        for (const node of nodes) {
          const text = cleanInlineWhitespace(
            getElementText(node, { allowHiddenTextFallback: true })
          );
          const key = normalize(text);
          if (!text || seen.has(key)) continue;
          seen.add(key);
          if (isLikelyNameValue(text)) return text;
        }
      }
      return "";
    }

    function splitInlineLocationSummary(text) {
      const raw = (text || "").replace(/\s+/g, " ").trim();
      if (!raw || raw.length < 16) return null;

      const statusMatch = raw.match(/\b(?:opening soon|open(?: now)?|closed|closes at|opens at|hours?)\b/i);
      const trimmed = statusMatch && Number.isFinite(statusMatch.index)
        ? raw.slice(0, statusMatch.index).trim()
        : raw;

      const firstNumber = trimmed.match(/\b\d{1,6}(?:-\d{1,6})?\b/);
      if (!firstNumber || !Number.isFinite(firstNumber.index)) return null;

      const name = trimmed.slice(0, firstNumber.index).replace(/[\s,;|\-–—]+$/g, "").trim();
      const address = trimmed.slice(firstNumber.index).replace(/^[\s,;|\-–—]+/g, "").trim();

      if (!name || !address) return null;
      if (!hasAddressSignal(address)) return null;
      if (name.length < 3 || address.length < 8) return null;

      return { name, address };
    }

    function chooseBestWebsiteLink(el) {
      const links = Array.from(el.querySelectorAll("a[href]"));
      if (!links.length) return "";

      const scored = links
        .map((a) => {
          const href = (a.getAttribute("href") || "").trim();
          const text = (a.innerText || a.textContent || "").replace(/\s+/g, " ").trim();
          if (!href || /^javascript:/i.test(href) || /^mailto:/i.test(href) || /^tel:/i.test(href) || href === "#") {
            return null;
          }

          let score = 0;
          if (/office info|details|location|office/i.test(text)) score += 8;
          if (/schedule|appointment|book/i.test(text)) score -= 4;
          if (/^https?:/i.test(href)) score += 2;
          if (/^\//.test(href)) score += 1;
          if (text) score += 1;
          return { href, score };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);

      return scored.length ? scored[0].href : "";
    }

    function filterNestedCandidateElements(items) {
      const filtered = [];
      const sorted = Array.from(new Set(items)).sort((a, b) => {
        const aLen = getElementText(a, { allowHiddenTextFallback: true }).length;
        const bLen = getElementText(b, { allowHiddenTextFallback: true }).length;
        return bLen - aLen;
      });

      for (const item of sorted) {
        if (!item || !item.isConnected) continue;
        if (filtered.some((kept) => kept.contains(item))) continue;
        filtered.push(item);
      }

      // Keep extraction order aligned with visual/document order on the page.
      return filtered.sort((a, b) => {
        if (a === b) return 0;
        try {
          const pos = a.compareDocumentPosition(b);
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
          if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
        } catch (e) {}

        try {
          const ra = a.getBoundingClientRect?.();
          const rb = b.getBoundingClientRect?.();
          if (ra && rb) {
            if (Math.abs(ra.top - rb.top) > 1) return ra.top - rb.top;
            if (Math.abs(ra.left - rb.left) > 1) return ra.left - rb.left;
          }
        } catch (e) {}
        return 0;
      });
    }

    function parseRecordFromElement(el) {
      if (!el) return null;
      if (isJunkContainer(el)) return null;

      const heading = el.querySelector?.("h1, h2, h3, h4, h5, h6");
      const headingText = cleanInlineWhitespace(heading?.innerText || heading?.textContent || "");
      if (/(nearby stores|recommended|you may also like)/i.test(headingText)) return null;

      const rawLines = getElementTextLines(el, { allowHiddenTextFallback: true });
      if (!rawLines.length && !el.querySelector("a[href^='tel:']")) {
        return null;
      }

      const lines = cleanMeaningfulLines(rawLines);
      if (!lines.length) return null;

      let name = "";
      let phone = "";
      let email = "";
      let website = "";
      const addressLines = [];

      name = pickBestNameCandidateFromElement(el);

      const phoneEl = el.querySelector("a[href^='tel:'], .phone, [class*='phone']");
      if (phoneEl) {
        const txt = (getElementText(phoneEl, { allowHiddenTextFallback: true }) || phoneEl.getAttribute("href") || "").trim();
        const m = txt.match(PHONE_REGEX);
        if (m) phone = m[0];
        else if (/^tel:/i.test(txt)) phone = txt.replace(/^tel:/i, "").trim();
      }

      const addrEls = Array.from(el.querySelectorAll("address, .address, [class*='address'], [itemprop*='address']"));
      for (const addrEl of addrEls) {
        addressLines.push(...cleanMeaningfulLines(getElementTextLines(addrEl, { allowHiddenTextFallback: true })));
      }

      const mailtoEl = el.querySelector("a[href^='mailto:']");
      if (mailtoEl) {
        email = (mailtoEl.getAttribute("href") || "").replace(/^mailto:/i, "").split("?")[0].trim();
      }

      website = chooseBestWebsiteLink(el);

      for (const line of lines) {
        if (!phone && PHONE_REGEX.test(line)) {
          const m = line.match(PHONE_REGEX);
          if (m) {
            phone = m[0];
            continue;
          }
        }

        if (!name && isLikelyNameValue(line)) {
          name = line;
          continue;
        }

        if (line !== name && !NON_DATA_LINE_RE.test(line)) {
          if (hasAddressSignal(line) || hasAddressNumberContext(line)) {
            addressLines.push(line);
          }
        }
      }

      const dedupedAddressLines = Array.from(new Set(addressLines.filter((l) => l && l !== name && l !== phone)));
      let address = dedupedAddressLines.join(", ");
      const rawText = lines.join(" | ");

      if (!address) {
        const inlineParts = splitInlineLocationSummary(rawText.replace(/\s*\|\s*/g, " "));
        if (inlineParts && !name) name = inlineParts.name;
        if (inlineParts && inlineParts.address) address = inlineParts.address;
      }

      if (!name && address) {
        name = lines.find((line) => line !== address && isLikelyNameValue(line)) || "";
      }

      const split = splitNameAndAddress(name, address, rawText);
      name = split.name;
      address = split.address;

      if (!isLikelyNameValue(name)) {
        const recovered = lines.find((line) => line !== address && isLikelyNameValue(line));
        if (recovered) name = recovered;
      }

      const hasAddressEvidence = hasAddressSignal(rawText);
      if (!isLikelyNameValue(name) || (!address && !hasAddressEvidence)) {
        return null;
      }

      const res = {
        name: split.name,
        address: split.address,
        state: "",
        website: website || "",
        email: email || "",
        source_url: window.location.href,
        raw_text: rawText
      };

      return res;
    }

    function parseOneLineLocationText(line, pageUrl = "") {
      const text = cleanInlineWhitespace(line);
      if (!text) return null;

      const normalized = text.replace(/[|\u2022\u00B7]/g, "|");
      const pipeParts = normalized.split(/\s*\|\s*/).map((part) => cleanInlineWhitespace(part)).filter(Boolean);
      if (pipeParts.length >= 2) {
        const candidateName = normalizeStoreName(pipeParts[0]);
        const candidateAddress = cleanInlineWhitespace(pipeParts.slice(1).join(", "));
        if (candidateName && candidateAddress && hasAddressSignal(candidateAddress) && !looksLikeJunkName(candidateName)) {
          return {
            name: candidateName,
            address: candidateAddress,
            state: "",
            website: "",
            email: "",
            source_url: pageUrl || "",
            raw_text: text
          };
        }
      }

      const numberStart = text.search(/\b(?:[\p{L}]\s*[-/]?\s*)?[\p{N}]{1,6}(?:[-/][\p{N}]{1,6})?\s+/u);
      if (numberStart > 1) {
        const candidateName = normalizeStoreName(text.slice(0, numberStart));
        const candidateAddress = cleanInlineWhitespace(text.slice(numberStart));
        if (candidateName && candidateAddress && hasAddressSignal(candidateAddress) && !looksLikeJunkName(candidateName)) {
          return {
            name: candidateName,
            address: candidateAddress,
            state: "",
            website: "",
            email: "",
            source_url: pageUrl || "",
            raw_text: text
          };
        }
      }

      const bestSplit = [];
      for (let idx = 1; idx < pipeParts.length; idx += 1) {
        const left = normalizeStoreName(pipeParts.slice(0, idx).join(" "));
        const right = cleanInlineWhitespace(pipeParts.slice(idx).join(", "));
        if (!left || !right) continue;
        if (!hasAddressSignal(right) || looksLikeJunkName(left)) continue;
        bestSplit.push({ name: left, address: right });
      }
      if (bestSplit.length) {
        const top = bestSplit.sort((a, b) => a.address.length - b.address.length)[0];
        return {
          name: top.name,
          address: top.address,
          state: "",
          website: "",
          email: "",
          source_url: pageUrl || "",
          raw_text: text
        };
      }

      return null;
    }

    function parseManualRecordFromElement(el) {
      const rec = parseRecordFromElement(el);
      if (rec) return rec;

      const rawLines = cleanMeaningfulLines(getElementTextLines(el, { allowHiddenTextFallback: true }));
      const raw = rawLines.join(" | ");
      if (!raw || raw.length < 8) return null;

      let name = "";
      name = pickBestNameCandidateFromElement(el);

      if (!name) {
        name = rawLines.find((line) => isLikelyNameValue(line)) || "";
      }
      if (!name) {
        name = (raw.split("|")[0] || "").trim();
      }
      if (!isLikelyNameValue(name)) {
        // Try one-line parse as a last resort
        const oneLineFull = (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
        const oneLineParsed = parseOneLineLocationText(oneLineFull, window.location.href);
        if (oneLineParsed) return oneLineParsed;
        return null;
      }

      const addressParts = rawLines.filter((line) => {
        if (!line || line === name) return false;
        return hasAddressSignal(line) || hasAddressNumberContext(line);
      });
      let address = Array.from(new Set(addressParts)).join(", ");
      if (!address) {
        const inlineParts = splitInlineLocationSummary(raw.replace(/\s*\|\s*/g, " "));
        if (inlineParts) {
          if (!name || name === raw || name === rawLines[0]) name = inlineParts.name;
          address = inlineParts.address || address;
        }
      }

      // Try one-line parse if still no address
      if (!address) {
        const oneLineFull = (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
        const oneLineParsed = parseOneLineLocationText(oneLineFull, window.location.href);
        if (oneLineParsed) return oneLineParsed;
      }

      const hasAddressEvidence = hasAddressSignal(raw);

      const mailtoEl = el?.querySelector?.("a[href^='mailto:']");
      const email = mailtoEl
        ? (mailtoEl.getAttribute("href") || "").replace(/^mailto:/i, "").split("?")[0].trim()
        : "";
      const website = chooseBestWebsiteLink(el);

      const split = splitNameAndAddress(name, address, raw);
      name = split.name;
      address = split.address;

      if (!isLikelyNameValue(name)) {
        const recovered = rawLines.find((line) => isLikelyNameValue(line));
        if (recovered) name = recovered;
      }

      // Keep profile-style cards (name + profile link) even when there is no
      // postal address/phone signal on the card itself.
      if (!address && !hasAddressEvidence && !email && !website) {
        return null;
      }

      const result = {
        name,
        address,
        state: "",
        website: website || "",
        email: email || "",
        raw_text: raw,
        source_url: window.location.href
      };

      return result;
    }

    // Patch 5: isJunkContainer – filters out FAQ/nearby-store/related-location sections
    function buildFallbackRecordFromElement(el, sourceUrl) {
      if (!el) return null;

      const rawLines = cleanMeaningfulLines(
        getElementTextLines(el, { allowHiddenTextFallback: true })
      );
      const raw = rawLines.join(" | ");
      if (!raw || raw.length < 8) return null;

      let name = pickBestNameCandidateFromElement(el);
      if (!name) {
        name = rawLines.find((line) => isLikelyNameValue(line)) || rawLines[0] || "";
      }
      name = normalizeStoreName(name);

      if (!isLikelyNameValue(name) && locationLikeScore(el) < 2) {
        return null;
      }

      const addressParts = rawLines.filter((line) => {
        if (!line || line === name) return false;
        return (
          hasAddressSignal(line) ||
          hasAddressNumberContext(line)
        );
      });
      let address = Array.from(new Set(addressParts)).join(", ");
      if (!address) {
        const inlineParts = splitInlineLocationSummary(raw.replace(/\s*\|\s*/g, " "));
        if (inlineParts?.address) address = inlineParts.address;
      }

      const mailtoEl = el?.querySelector?.("a[href^='mailto:']");
      const email = mailtoEl
        ? (mailtoEl.getAttribute("href") || "").replace(/^mailto:/i, "").split("?")[0].trim()
        : "";
      const website = chooseBestWebsiteLink(el);

      if (!isLikelyNameValue(name)) {
        return null;
      }

      if (!address && !hasAddressSignal(raw) && !email && !website && locationLikeScore(el) < 3) {
        return null;
      }

      return {
        name,
        address,
        state: "",
        website: website || "",
        email: email || "",
        raw_text: raw,
        source_url: sourceUrl || window.location.href
      };
    }

    function isJunkContainer(el) {
      const text = cleanInlineWhitespace(el?.innerText || el?.textContent || "");
      if (!text) return true;
      const headingText = cleanInlineWhitespace(
        el?.querySelector?.("h1, h2, h3, h4, h5, h6, [role='heading']")?.innerText ||
        el?.querySelector?.("h1, h2, h3, h4, h5, h6, [role='heading']")?.textContent ||
        ""
      );
      const basis = headingText || text;

      if (el?.closest?.("header, footer, nav")) return true;
      if (/frequently asked questions?/i.test(basis)) return true;
      if (/nearby stores?/i.test(basis)) return true;
      if (/related locations?/i.test(basis)) return true;
      if (/you may also like|recommended/i.test(basis)) return true;
      if (/privacy|terms|cookie|accessibility|help|support/i.test(basis)) return true;

      // Allow real location cards that include CTA copy like "Get Directions".
      // Only apply generic junk patterns for very short, utility-like blocks.
      if (text.length <= 72 && JUNK_NAME_PATTERNS.some((re) => re.test(text))) return true;
      return false;
    }


    function discoverRepeatingCards(root) {
      if (!root) return [];

      // Prefer obvious table rows
      const tbody = root.querySelector?.("tbody");
      if (tbody) {
        try {
          const rows = Array.from(tbody.querySelectorAll(":scope > tr"));
          if (rows.length >= 2) return rows;
        } catch (e) {
          const rowsFallback = Array.from(tbody.querySelectorAll("tr"));
          if (rowsFallback.length >= 2) return rowsFallback;
        }
      }

      // Candidate parents: nodes where many siblings share the same tag
      const parents = Array.from(root.querySelectorAll("*"))
        .filter((p) => p.children && p.children.length >= 2)
        .slice(0, 800); // safety cap

      let bestItems = [];
      let bestScore = 0;

      for (const p of parents) {
        const kids = Array.from(p.children);
        if (kids.length < 2) continue;

        // group by tagName
        const byTag = new Map();
        for (const k of kids) {
          const tag = k.tagName;
          byTag.set(tag, (byTag.get(tag) || 0) + 1);
        }

        // choose most common tag among children
        let commonTag = null;
        let commonCount = 0;
        for (const [tag, count] of byTag.entries()) {
          if (count > commonCount) {
            commonTag = tag;
            commonCount = count;
          }
        }
        if (!commonTag || commonCount < 2) continue;

        const candidate = kids.filter((k) => k.tagName === commonTag);
        let score = 0;
        try {
          score = scoreCandidateItems(candidate);
        } catch (e) {
          score = 0;
        }

        if (score > bestScore) {
          bestScore = score;
          bestItems = candidate;
        }
      }

      return bestItems || [];
    }

    function scoreCandidateItems(items) {
      if (!items || items.length < 2) return 0;

      let richness = 0;
      let parseBonus = 0;
      let uiPenalty = 0;

      for (const el of items.slice(0, 12)) {
        const text = getElementText(el, { allowHiddenTextFallback: true }).trim();
        if (!text) continue;

        const lines = getElementTextLines(el, { allowHiddenTextFallback: true });
        const len = text.length;
        richness += Math.min(10, lines.length) + Math.min(20, Math.floor(len / 40));

        if (parseManualRecordFromElement(el)) parseBonus += 14;
        const controls = el.querySelectorAll(
          "select, input, button, textarea, [role='combobox'], [role='listbox'], [role='button']"
        ).length;
        if (controls) uiPenalty += Math.min(8, controls * 2);
      }

      const sizeFactor = Math.min(30, items.length);
      return richness + sizeFactor + parseBonus - uiPenalty;
    }

    function getStableContainerClassSignature(el) {
      if (!el) return [];
      return Array.from(el.classList || [])
        .filter(isStableClass)
        .slice(0, 3)
        .sort();
    }

    function containersShareStableSignature(a, b) {
      if (!a || !b) return false;
      if ((a.tagName || "").toLowerCase() !== (b.tagName || "").toLowerCase()) return false;
      const aSig = getStableContainerClassSignature(a);
      const bSig = getStableContainerClassSignature(b);
      if (!aSig.length || !bSig.length) return false;
      return aSig.every((cls) => bSig.includes(cls));
    }

    function containerHasItemsForSelector(container, itemSelector) {
      if (!container) return false;

      let items = [];
      if (itemSelector) {
        try {
          items = getDirectMatchingChildren(container, itemSelector);
        } catch (e) {
          items = [];
        }
      }

      if (!items.length) {
        items = Array.from(container.children || []);
      }

      items = items.filter((el) => {
        const text = getElementText(el, { allowHiddenTextFallback: true }).trim();
        return text.length > 0;
      });

      if (!items.length) return false;

      const probe = items.slice(0, Math.min(6, items.length));
      const evidence = probe.filter((el) => {
        if (parseManualRecordFromElement(el)) return true;
        if (locationLikeScore(el) >= 2) return true;
        return false;
      }).length;

      return evidence >= 1;
    }

    function broadenToDocumentWideItemsIfSinglePage(containerEl, itemSelector, rootDoc) {
      const doc = rootDoc || containerEl?.ownerDocument || document;
      if (!containerEl || !itemSelector || !doc || typeof doc.querySelectorAll !== "function") return null;

      let pagerScope = null;
      try {
        pagerScope = typeof resolvePagerScopeForSelectMode === "function"
          ? resolvePagerScopeForSelectMode(null, null, doc)
          : null;
      } catch (e) {
        pagerScope = null;
      }

      let hasPagination = false;
      try {
        const scope = pagerScope || doc;
        const hasLoadMore =
          typeof findLoadMoreControl === "function" &&
          !!findLoadMoreControl(scope);
        const hasNext =
          typeof findNextPageControlInScope === "function" &&
          !!findNextPageControlInScope(scope);
        const maxPage =
          typeof getMaxPageNumberFromScope === "function"
            ? Number(getMaxPageNumberFromScope(scope) || 0)
            : 0;
        hasPagination = hasLoadMore || hasNext || maxPage > 1;
      } catch (e) {
        hasPagination = false;
      }
      if (hasPagination) return null;

      let localItems = [];
      try {
        localItems = getDirectMatchingChildren(containerEl, itemSelector);
      } catch (e) {
        localItems = [];
      }
      localItems = filterNestedCandidateElements(localItems);

      let globalItems = [];
      try {
        globalItems = Array.from(doc.querySelectorAll(itemSelector))
          .filter((el) => (doc !== document || isVisible(el)))
          .filter((el) => getElementText(el, { allowHiddenTextFallback: doc !== document }).trim().length > 0);
      } catch (e) {
        globalItems = [];
      }
      globalItems = filterNestedCandidateElements(globalItems);

      if (globalItems.length <= localItems.length + 2) return null;

      const probe = globalItems.slice(0, Math.min(20, globalItems.length));
      const parseable = probe.filter((el) => parseManualRecordFromElement(el)).length;
      const parseRate = probe.length ? parseable / probe.length : 0;

      if (parseable >= 3 || parseRate >= 0.35) {
        return {
          containerEl: doc.body || doc.documentElement || containerEl,
          itemSelector
        };
      }

      return null;
    }

    function expandContainersBySiblingPattern(containers, itemSelector, doc) {
      if (!Array.isArray(containers) || containers.length !== 1) return containers;
      const base = containers[0];
      if (!base) return containers;

      const parent = base.parentElement;
      if (!parent) return containers;

      // Strategy 1: Match by stable class signature (original approach)
      let siblingMatches = Array.from(parent.children || [])
        .filter((el) => el && el !== base)
        .filter((el) => containersShareStableSignature(base, el))
        .filter((el) => containerHasItemsForSelector(el, itemSelector));

      // Strategy 2: If class signature matching found nothing, try
      // content-based matching — siblings with same tag that also contain
      // parseable location items. This handles CMS layouts (WordPress
      // Gutenberg blocks, Wix sections) where wrappers don't share stable
      // class names but all contain the same type of content.
      if (!siblingMatches.length) {
        const baseTag = (base.tagName || "").toLowerCase();
        siblingMatches = Array.from(parent.children || [])
          .filter((el) => el && el !== base)
          .filter((el) => (el.tagName || "").toLowerCase() === baseTag)
          .filter((el) => {
            // Must have meaningful text content
            const text = (el.innerText || el.textContent || "").trim();
            if (text.length < 30) return false;
            return containerHasItemsForSelector(el, itemSelector);
          });
      }

      if (!siblingMatches.length) return containers;

      const merged = [base, ...siblingMatches];
      const deduped = [];
      const seen = new Set();
      for (const el of merged) {
        if (!el || seen.has(el)) continue;
        seen.add(el);
        deduped.push(el);
      }

      log(
        `Expanded records container from 1 to ${deduped.length} sibling groups (same section pattern).`
      );
      return deduped;
    }

    function extractRecordsFromContainer(containerSelector, itemSelector, rootDoc, options) {
      const doc = rootDoc || document;
      const opts = options || {};
      let containers = resolveElementsReference(containerSelector, doc, {
        visibleOnly: doc === document,
        selector: "main, section, div, article, ul, ol, table, tbody",
        minScore: 8,
        scoreFn: (el) => {
          const kids = Array.from(el.children || []).filter(
            (ch) => getElementText(ch, { allowHiddenTextFallback: doc !== document }).length > 0
          );
          return Math.min(20, kids.length);
        }
      });

      containers = expandContainersBySiblingPattern(containers, itemSelector, doc);

      if (!containers.length) {
        log("Records container not found for selector: " + containerSelector);
        return [];
      }

      if (!rootDoc) lastRecordsContainer = containers[0];

      const allRecords = [];

      for (const container of containers) {
        let items = [];

        if (itemSelector) {
          try {
            items = getDirectMatchingChildren(container, itemSelector);

            const tagOnly = typeof itemSelector === "string"
              ? ((itemSelector || "").trim().split(/[\.\[:\s#]/)[0] || "")
              : ((itemSelector && itemSelector.tag) || "");

            if (!items.length && tagOnly && tagOnly !== "*") {
              items = Array.from(container.children || []).filter(
                (ch) => (ch.tagName || "").toLowerCase() === tagOnly.toLowerCase()
              );
            }

            if (!items.length) {
              items = Array.from(container.children || []);
            }

            let currentParseable = items.filter((el) => parseManualRecordFromElement(el) != null).length;

            // ── Split-wrapper unwrap ─────────────────────────────────────
            // CMS layouts (WordPress Gutenberg, Wix, Squarespace) often wrap
            // cards in intermediate section/group divs. If our items are
            // wrappers (not parseable themselves) but each contains parseable
            // location cards, unwrap them to get the actual card elements.
            if (items.length >= 2 && currentParseable === 0) {
              const unwrapped = [];
              let unwrappedParseable = 0;
              for (const wrapper of items) {
                const wrapperItems = getDirectMatchingChildren(wrapper, itemSelector);
                const candidates = wrapperItems.length ? wrapperItems : Array.from(wrapper.children || []).filter(
                  (ch) => (ch.innerText || "").trim().length > 20
                );
                for (const candidate of candidates) {
                  if (parseManualRecordFromElement(candidate)) {
                    unwrapped.push(candidate);
                    unwrappedParseable++;
                  } else if (Math.max(0, locationLikeScore(candidate)) >= 2) {
                    unwrapped.push(candidate);
                  }
                }
              }
              if (unwrapped.length > items.length && unwrappedParseable >= 2) {
                items = unwrapped;
                currentParseable = unwrappedParseable;
                log(`Split-wrapper unwrap: found ${items.length} cards inside ${containers.length > 1 ? "multiple" : "single"} wrapper(s).`);
              }
            }

            if (items.length === 1) {
              const wrapper = items[0];
              const parsedSingle = parseManualRecordFromElement(wrapper);
              const singleLike = Math.max(0, locationLikeScore(wrapper));
              if (!parsedSingle && singleLike < 2) {
                const discovered = discoverRepeatingCards(wrapper);
                if (discovered && discovered.length >= 2) {
                  items = discovered;
                  currentParseable = items.filter((el) => parseManualRecordFromElement(el) != null).length;
                }
              }
            }

            if (items.length < 10) {
              const discovered = discoverRepeatingCards(container);
              if (discovered && discovered.length > items.length) {
                const discoveredParseable = discovered.filter((el) => parseManualRecordFromElement(el) != null).length;
                const shouldBroaden =
                  !items.length ||
                  (currentParseable === 0 && discoveredParseable > 0) ||
                  (items.length < 3 && currentParseable < Math.ceil(items.length / 2) && discoveredParseable > currentParseable) ||
                  (items.length >= 2 && discovered.length > items.length * 1.5 && discoveredParseable >= currentParseable + 2);

                if (shouldBroaden) {
                  items = discovered;
                }
              }
            }
          } catch (e) {
            items = Array.from(container.children || []);
          }
        }

        if (!items.length && (container.tagName || "").toUpperCase() === "TABLE") {
          items = Array.from(container.querySelectorAll("tbody tr"));
        }

        if (!items.length) items = Array.from(container.children || []);

        items = filterNestedCandidateElements(
          items.filter((ch) => getElementText(ch, { allowHiddenTextFallback: doc !== document }).length > 0)
        );

        const pageSeen = new Set();
        for (const item of items) {
          let rec = opts.allowManualFallback ? parseManualRecordFromElement(item) : parseRecordFromElement(item);
          if (!rec) {
            const oneLineParsed = parseOneLineLocationText(
              item.innerText || item.textContent || "",
              doc === document ? window.location.href : (doc.URL || "")
            );
            if (oneLineParsed) {
              rec = oneLineParsed;
            }
          }
          if (!rec && opts.allowManualFallback) {
            rec = buildFallbackRecordFromElement(
              item,
              doc === document ? window.location.href : (doc.URL || "")
            );
          }
          if (!rec) continue;
          const key = recordKey(rec);
          if (pageSeen.has(key)) continue;
          pageSeen.add(key);
          allRecords.push(rec);
        }
      }

      return allRecords;
    }


    function extractRecordsHeuristic() {
      const candidates = Array.from(
        document.querySelectorAll("table, ul, ol, div, section, article")
      );

      let best = null;
      let bestScore = -1;

      for (const el of candidates) {
        const children = Array.from(el.children).filter(
          (ch) => getElementText(ch).length > 0
        );
        if (children.length < 3) continue;

        let score = 0;
        for (const ch of children) {
          const text = getElementText(ch);
          if (PHONE_REGEX.test(text)) score += 2;
          if (ADDRESS_HINT_REGEX.test(text)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          best = el;
        }
      }

      if (!best) return [];

      lastRecordsContainer = best;

      const records = [];
      const pageSeen = new Set();
      for (const child of filterNestedCandidateElements(Array.from(best.children))) {
        const rec = parseRecordFromElement(child);
        if (!rec) continue;
        const key = recordKey(rec);
        if (pageSeen.has(key)) continue;
        pageSeen.add(key);
        records.push(rec);
      }
      return records;
    }


    function collectRecordsForPage(filterLabel, seenKeys, containerSelector, itemSelector, rootDoc, options) {
      const pageRecords = containerSelector
        ? extractRecordsFromContainer(containerSelector, itemSelector, rootDoc, options)
        : extractRecordsHeuristic(); // heuristic is for live page only

      const newRecords = [];
      for (const rec of pageRecords) {
        if (filterLabel && !rec.state) rec.state = filterLabel;

        const key = recordKey(rec);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          newRecords.push(rec);
        }
      }
      return newRecords;
    }

    // Wait until the results container changes (new cards appear) or timeout elapses.
    // Falls back gracefully if the container doesn't exist yet.
    function waitForContainerUpdate(containerSelector, timeoutMs) {
      return new Promise((resolve) => {
        const timeout = timeoutMs || 5000;

        function getContainer() {
          try { return resolveElementReference(containerSelector, document); } catch (e) { return null; }
        }

        function getSnapshot(el) {
          if (!el) return "";
          try {
            const snap = getCardsSnapshot(el, null, null);
            return [snap.count, snap.head, snap.tail, snap.scrollHeight].join("|");
          } catch (e) {
            return el.innerHTML.length + "|" + (el.innerText || "").trim().slice(0, 300);
          }
        }

        const initialEl = getContainer();
        const initial = getSnapshot(initialEl);

        if (!initialEl || !initial) {
          setTimeout(resolve, timeout);
          return;
        }

        let done = false;
        let bodyObs;
        let containerObs;

        const check = () => {
          if (done) return;
          const currentEl = getContainer();
          if (!currentEl) return;
          if (getSnapshot(currentEl) !== initial) {
            done = true;
            cleanup();
            resolve();
          }
        };

        try {
          containerObs = new MutationObserver(check);
          containerObs.observe(initialEl, { childList: true, subtree: true, characterData: true, attributes: true });
        } catch (e) { }

        if (initialEl !== document.body) {
          try {
            bodyObs = new MutationObserver(check);
            bodyObs.observe(document.body, { childList: true, subtree: true, characterData: true });
          } catch (e) { }
        }

        const iv = setInterval(check, 200);
        const to = setTimeout(() => {
          if (!done) { done = true; cleanup(); resolve(); }
        }, timeout);

        function cleanup() {
          try { containerObs && containerObs.disconnect(); } catch (e) { }
          try { bodyObs && bodyObs.disconnect(); } catch (e) { }
          clearInterval(iv);
          clearTimeout(to);
        }

        check();
      });
    }


    async function scrapeAllPagesForCurrentFilter(
      filterLabel,
      seenKeys,
      containerSelector,
      itemSelector,
      paginationSelector,
      maxPages,
      options
    ) {
      const runOpts = options || {};
      const container = resolveElementReference(containerSelector, document, {
        visibleOnly: true,
        selector: "main, section, div, article, ul, ol, table, tbody",
        minScore: 8
      });
      const pagerScope = getLikelyPaginationScope(container, paginationSelector, document);
      const fetchNextUrl = paginationSelector
        ? findNextPageHrefInDoc(document, window.location.href, paginationSelector, containerSelector)
        : null;

      const liveRecords = collectRecordsForPage(
        filterLabel,
        seenKeys,
        containerSelector,
        itemSelector,
        document,
        runOpts
      );

      if (!paginationSelector) {
        return liveRecords;
      }

      // #6: Only use fetch mode when the URL is clearly trustworthy
      let useFetch = false;
      if (fetchNextUrl) {
        try {
          const nextUrlObj = new URL(fetchNextUrl, window.location.href);
          const isSameOrigin = nextUrlObj.origin === window.location.origin;
          const isRealHref = /^https?:/.test(nextUrlObj.protocol) && fetchNextUrl !== "#" && !/^javascript:/i.test(fetchNextUrl);
          // Check if pager uses anchor-based navigation (not JS-only buttons).
          // Handle the case where the picked pager scope is itself an <a>.
          const pagerHasAnchors = pagerScope
            ? (
              ((pagerScope.tagName || "").toUpperCase() === "A" &&
                pagerScope.hasAttribute?.("href") &&
                !isBadPaginationHref(pagerScope.getAttribute("href")))
              ||
              Array.from(pagerScope.querySelectorAll?.("a[href]") || [])
                .filter((a) => !isBadPaginationHref(a.getAttribute("href"))).length >= 1
            )
            : false;

          if (isSameOrigin && isRealHref && pagerHasAnchors) {
            // Trial fetch: verify the fetched DOM actually produces parseable records
            try {
              const trialDoc = await fetchHtmlDocument(fetchNextUrl);
              const trialRecords = extractRecordsFromContainer(containerSelector, itemSelector, trialDoc, runOpts);
              if (trialRecords.length >= 1) {
                useFetch = true;
              } else {
                log("Fetch trial produced 0 records — falling back to live DOM pagination.");
              }
            } catch (e) {
              log("Fetch trial failed — falling back to live DOM pagination: " + e);
            }
          } else {
            log("Fetch URL not trustworthy (sameOrigin=" + isSameOrigin + ", realHref=" + isRealHref + ", pagerAnchors=" + pagerHasAnchors + ") — using live DOM.");
          }
        } catch (e) {
          log("Fetch URL parse error — using live DOM: " + e);
        }
      }

      if (useFetch && fetchNextUrl) {
        const fetchedRecords = await scrapeAllPagesByFetching({
          filterLabel: filterLabel || "",
          seenKeys,
          containerSelector,
          itemSelector,
          maxPages: maxPages || 200,
          startAtPage: 2,
          pagerSelector: paginationSelector,
          containerRef: containerSelector,
          parseMode: runOpts.allowManualFallback ? "manual" : "default"
        });
        return [...liveRecords, ...fetchedRecords];
      }

      const result = await scrapePaginatedResultsDom({
        filterLabel: filterLabel || "",
        seenKeys,
        allRecords: [...liveRecords],
        containerSelector,
        itemSelector,
        pagerSelector: paginationSelector,
        maxPages: maxPages || 200,
        progressPrefix: "Scraping filtered results",
        allowManualFallback: !!runOpts.allowManualFallback
      });

      return result.records.length ? result.records : liveRecords;
    }

    function scorePagerAncestor(el) {
      if (!el || !el.tagName) return -999;
      let score = 0;
      const tag = (el.tagName || "").toLowerCase();
      const role = (el.getAttribute?.("role") || "").toLowerCase();
      const aria = (el.getAttribute?.("aria-label") || "").toLowerCase();
      const cls = (el.className || "").toString().toLowerCase();

      if (tag === "nav" || role === "navigation") score += 12;
      if (/pagination|pager/.test(aria) || /pagination|pager/.test(cls)) score += 15;

      // Check for real pagination signals inside
      if (el.querySelector?.("a[rel='next']")) score += 15;
      if (el.querySelector?.("[aria-current='page']")) score += 12;
      const numericEls = Array.from(el.querySelectorAll?.("a, button, span") || []).filter((c) => parseVisiblePageNumber(c) != null);
      if (numericEls.length >= 2) score += 15;
      const innerText = paginationNorm(el.innerText || el.textContent || "");
      if (/\b(next|load more|show more|previous|prev)\b/.test(innerText)) score += 8;

      // Penalize huge wrappers
      const childCount = el.children ? el.children.length : 0;
      if (childCount > 40) score -= 15;
      if (tag === "body" || tag === "html" || tag === "main") score -= 50;
      if (tag === "header" || tag === "footer") score -= 10;

      return score;
    }

    function findBestPagerAncestor(clickedEl) {
      let best = null;
      let bestScore = -999;
      let node = clickedEl;
      for (let hop = 0; hop < 8 && node; hop++) {
        const score = scorePagerAncestor(node);
        if (score > bestScore) {
          bestScore = score;
          best = node;
        }
        node = node.parentElement;
      }
      // Require a minimum score of 10 to accept (must have real pagination signals)
      return bestScore >= 10 ? best : null;
    }

    async function askForPaginationSelector(onDone, options) {
      const hooks = options && typeof options === "object" ? options : {};
      const wants = await customConfirm(
        "Does this results list have pagination (page numbers, Next/Prev, or Load More)?\n\n" +
        "Select OK to identify the pagination controls, or Cancel if all results are on one page."
      );

      if (!wants) {
        if (typeof hooks.onDecision === "function") {
          try { hooks.onDecision(false); } catch (e) {}
        }
        return onDone(null);
      }
      if (typeof hooks.onDecision === "function") {
        try { hooks.onDecision(true); } catch (e) {}
      }

      startSinglePick(
        "Click anywhere inside the pagination controls area (page numbers, Next/Prev, or Load More).\n\n" +
        "This is only to identify the pagination container.",
        async ({ element }) => {
          // Walk up ancestors, score each for real pagination signals
          let pager = findBestPagerAncestor(element);

          if (!pager) {
            // No good scope found — ask user to click the next control directly
            const retry = await customConfirm(
              "I couldn't detect a clear pagination area around that element.\n\n" +
              "Would you like to try clicking the Next button (or a page number) directly instead?"
            );
            if (retry) {
              return askForPaginationSelector(onDone, hooks);
            }
            return onDone(null);
          }

          const model = detectPaginationModel({ pagerScope: pager, container: lastRecordsContainer, itemSelector: null });
          const nextControl = model.nextPageEl || model.nextEl || model.loadMoreEl ||
            findBestPaginationControl(pager, "page_number", { currentPage: model.currentPage || 1 });

          // Highlight the pager scope
          const prevPagerOutline = pager.style.outline;
          pager.style.outline = "3px dashed #3b82f6";

          // Highlight the inferred next control
          let prevControlOutline = "";
          if (nextControl) {
            prevControlOutline = nextControl.style.outline;
            nextControl.style.outline = "3px solid #f43f5e";
            try { nextControl.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { }
          }

          const modelLabel = (model.type || "unknown").replace(/_/g, " ");
          const controlText = nextControl ? (nextControl.innerText || nextControl.textContent || "").trim().slice(0, 40) : "none";
          const confirmMsg = `Pagination area highlighted in blue dashes.` +
            (nextControl ? `\nNext action (pink): "${controlText}" (${modelLabel}).` : `\nNo next control found.`) +
            `\n\nDoes this look correct?`;

          const isCorrect = await customConfirm(confirmMsg);
          pager.style.outline = prevPagerOutline;
          if (nextControl) nextControl.style.outline = prevControlOutline;

          if (!isCorrect) {
            alertOnce("Please try picking the pagination area again, or Cancel if there isn't one.");
            return askForPaginationSelector(onDone, hooks);
          }

          const fingerprint = getElementFingerprint(pager);
          if (typeof hooks.onPicked === "function") {
            try { hooks.onPicked(fingerprint); } catch (e) {}
          }
          onDone(fingerprint);
        },
        { allowPageClick: false }
      );
    }

    // ---------- XLSX export ----------

    async function downloadRecordsAsExcel(records, options) {
      const opts = options || {};
      const cleanedRows = buildCleanExportRows(records);
      const excelRecords = sanitizeRecordsForExcel(cleanedRows);
      if (!cleanedRows || !cleanedRows.length) {
        alertOnce("Finished but no locations were found to download.");
        updateStatusOverlay(100, "Scraping finished.", "No locations were found to export.");
        setStatusOverlayCompleted(false);
        return;
      }

      if (typeof XLSX === "undefined" && typeof window.XLSX === "undefined") {
        alertOnce(
          "XLSX library not loaded. Please make sure xlsx.full.min.js is included."
        );
        updateStatusOverlay(100, "Scraping finished.", "XLSX export is unavailable. Use CSV below.");
        setStatusOverlayCompleted(true);
        return;
      }

      try {
        const wb = XLSX.utils.book_new();
        // Use explicit column order via header option
        const ws = XLSX.utils.json_to_sheet(excelRecords, { header: EXPORT_COLUMNS });

        // Enable auto-filters on the header row for all exported columns.
        if (ws["!ref"]) {
          ws["!autofilter"] = { ref: ws["!ref"] };
        }

        // Best-effort bold header styling (works when style-capable XLSX build is present).
        try {
          for (let c = 0; c < EXPORT_COLUMNS.length; c++) {
            const ref = XLSX.utils.encode_cell({ r: 0, c });
            if (!ws[ref]) ws[ref] = { t: "s", v: EXPORT_COLUMNS[c] };
            ws[ref].s = ws[ref].s || {};
            ws[ref].s.font = Object.assign({}, ws[ref].s.font || {}, { bold: true });
          }
        } catch (e) {}

        XLSX.utils.book_append_sheet(wb, ws, "Locations");

        const wbout = XLSX.write(wb, {
          bookType: "xlsx",
          type: "array",
          cellStyles: true
        });

        const filename = makeExportFilename("xlsx", cleanedRows.length);
        const mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        const downloadedByExtension = await tryExtensionDownloadBase64(
          filename,
          mimeType,
          arrayBufferToBase64(wbout)
        );
        if (!downloadedByExtension) {
          throw new Error("secure_extension_download_failed");
        }
      } catch (e) {
          safeConsoleError("XLSX export failed:", e);
        alertOnce("XLSX export failed. Please use CSV download.");
        updateStatusOverlay(100, "Scraping finished.", "XLSX export failed. Use CSV below.");
        setStatusOverlayCompleted(true);
        return;
      }

      currentScrapeRecordsRef = cleanedRows;
      setStatusOverlayCompleted(true);
      updateStatusOverlay(
        100,
        "Scraping finished.",
        opts.message || "Excel file downloaded. You can also use the CSV/XLSX buttons below."
      );

      if (opts.hideAfterMs > 0) {
        setTimeout(hideStatusOverlay, opts.hideAfterMs);
      }
    }

    async function finishExtraction(records) {
      const cleanedRows = buildCleanExportRows(records);
      currentScrapeRecordsRef = Array.isArray(cleanedRows) ? cleanedRows : [];

      if (!cleanedRows || !cleanedRows.length) {
        alertOnce(
          "Finished scraping, but I could not find any locations in the page layout."
        );
        updateStatusOverlay(100, "Scraping finished.", "No locations were found to export.");
        setStatusOverlayCompleted(false);
        return;
      }

      setStatusOverlayCompleted(true);
      updateStatusOverlay(
        100,
        "Scraping finished.",
        `Total locations: ${cleanedRows.length}. XLSX will download automatically. CSV/XLSX buttons remain available below.`
      );

      alertOnce(
        "Done! I found " +
        cleanedRows.length +
        " locations. The XLSX file will download now."
      );

      await downloadRecordsAsExcel(records, {
        message: `Total locations: ${cleanedRows.length}. Auto-downloaded XLSX. CSV/XLSX buttons remain available below.`
      });
    }
    // ---------- Shared pagination core ----------

    function paginationNorm(s) {
      return (s || "").toString().toLowerCase().replace(/\s+/g, " ").trim();
    }

    function absolutizeUrl(href, baseUrl) {
      try {
        return new URL(href, baseUrl || window.location.href).toString();
      } catch (e) {
        return href || "";
      }
    }

    function getPageNumberFromUrl(url) {
      try {
        const u = new URL(url, window.location.href);
        const raw =
          u.searchParams.get("page") ||
          u.searchParams.get("p") ||
          u.searchParams.get("pg") ||
          u.searchParams.get("paged");
        const n = raw ? parseInt(raw, 10) : NaN;
        if (Number.isFinite(n) && n >= 0) return n;
      } catch (e) { }
      const m =
        String(url || "").match(/[?&](?:page|p|pg|paged)=(\d{1,6})/i) ||
        String(url || "").match(/\/page\/(\d{1,6})(?:\/|$)/i);
      return m ? parseInt(m[1], 10) : null;
    }

    function isBadPaginationHref(href) {
      const h = (href || "").trim();
      if (!h) return true;
      if (h === "#") return true;
      if (/^javascript:/i.test(h)) return true;
      if (/^mailto:/i.test(h) || /^tel:/i.test(h)) return true;
      return false;
    }

    function isNextLikePaginationText(text) {
      const t = paginationNorm(text);
      if (!t) return false;
      if (/\b(next|next page|go to next|older|more pages|forward)\b/.test(t)) return true;
      if (/[\u203a\u00bb›»]/.test(t)) return true;
      if (/(^|\s)(>>|>)(\s|$)/.test(t)) return true;
      return false;
    }

    function isPrevLikePaginationText(text) {
      const t = paginationNorm(text);
      if (!t) return false;
      if (/\b(prev|previous|back)\b/.test(t)) return true;
      if (/[\u2039\u00ab]/.test(t)) return true;
      if (/(^|\s)(<<|<)(\s|$)/.test(t)) return true;
      return false;
    }

    function scorePaginationScope(el, rootDoc) {
      if (!el || !isVisible(el)) return -999;
      if (isPaginationNoiseContext(el)) return -50;

      let score = 0;
      const tag = (el.tagName || "").toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      const aria = (el.getAttribute("aria-label") || "").toLowerCase();
      const cls = (el.className || "").toString().toLowerCase();

      if (tag === "nav" || role === "navigation") score += 5;
      if (aria.includes("pagination") || aria.includes("pager")) score += 10;
      if (/\b(pagination|pager|paging|page-link|page-item|paginationjs|pager-next)\b/.test(cls) || /pager__item--next/.test(cls)) score += 10;

      const buttons = Array.from(
        el.querySelectorAll("a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [data-num], [data-page], [data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next")
      );
      const numericButtons = buttons.filter((b) => parseVisibleOnlyPageNumber(b) != null);
      if (numericButtons.length >= 2) score += 15;
      if (numericButtons.length >= 5) score += 5;

      const hasNext = buttons.some((b) => {
        const txt = [
          b.innerText || b.textContent || "",
          b.getAttribute?.("aria-label") || "",
          b.getAttribute?.("title") || ""
        ].join(" ");
        const clsTxt = paginationNorm((b.className || "") + " " + (b.parentElement?.className || ""));
        return (
          /\b(load more|show more)\b/i.test(txt) ||
          isNextLikePaginationText(txt) ||
          /\bgo to next page\b/i.test(txt) ||
          /\bpager__item--next|pager-next|paginationjs-next\b/.test(clsTxt)
        );
      });
      if (hasNext) score += 10;

      if (el.querySelector("[aria-current='page'], .current, .active")) score += 10;

      // Penalties structural
      if (tag === "header" || tag === "footer") score -= 20;
      if (el.closest("header, footer")) score -= 20;

      return score;
    }

    function getPaginationScopeCandidates(container, rootDoc) {
      const doc = rootDoc || document;
      const results = new Set();

      // Look ascending from container
      let node = container || null;
      for (let hop = 0; node && hop < 6; hop++, node = node.parentElement) {
        if (node.tagName && !/^(TR|TD|TBODY|THEAD|TFOOT|TABLE)$/i.test(node.tagName)) {
          results.add(node);
        }
      }

      // Look globally for common hints
      const hints = [
        "nav[aria-label*='pagination' i]",
        "[role='navigation'][aria-label*='pagination' i]",
        ".pagination",
        ".pager",
        ".page-link",
        "[class*='page-link']",
        ".paginationjs",
        "[class*='paginationjs']",
        ".pager__item--next",
        ".pager-next",
        "a[rel='next']",
        "a[title*='next page' i]"
      ];
      for (const sel of hints) {
        try {
          doc.querySelectorAll(sel).forEach((el) => {
            if (el.matches?.("a, button, span, li")) {
              results.add(el.closest("nav, ul, ol, div, section, article") || el.parentElement || el);
            } else {
              results.add(el);
            }
          });
        } catch (e) { }
      }

      return Array.from(results);
    }

    function getLikelyPaginationScope(container, explicitSelector, rootDoc) {
      const doc = rootDoc || document;
      const explicit = resolveElementReference(explicitSelector, doc, {
        visibleOnly: doc === document,
        selector: "nav, [role='navigation'], .pagination, .pager, div, section",
        minScore: 6,
        scoreFn: (el) => {
          // Prefer elements that actually contain pagination signals
          return Math.max(0, scorePaginationScope(el, doc));
        }
      });
      if (explicit) return explicit;

      const candidates = getPaginationScopeCandidates(container, doc);
      let best = null;
      let bestScore = 0;

      for (const el of candidates) {
        const score = scorePaginationScope(el, doc);
        
        // Proximity bonus
        let proximityBonus = 0;
        if (container) {
          if (container.contains(el)) proximityBonus = 5;
          else if (el.parentElement === container.parentElement) proximityBonus = 8;
          else if (container.parentElement && el.parentElement === container.parentElement.parentElement) proximityBonus = 4;
        }

        let totalScore = score + proximityBonus;

        // Massive override if this element matches the explicit selector provided by user
        if (typeof explicitSelector === "string" && explicitSelector && el.matches?.(explicitSelector)) {
          totalScore += 1000;
        }

        if (totalScore >= 10 && (!best || totalScore > bestScore)) {
          best = el;
          bestScore = totalScore;
        }
      }

      return best;
    }

    function getPaginationScope(opts) {
      const options = opts || {};
      return getLikelyPaginationScope(
        options.resultsContainer || options.container || null,
        options.pagerContainerSelector || options.explicitSelector || null,
        options.rootDoc || document
      );
    }

    function getPaginationItems(container, itemSelector) {
      if (!container) return [];

      let items = [];
      if (itemSelector) {
        try { items = Array.from(container.querySelectorAll(itemSelector)); } catch (e) { }

        const tagOnly = (itemSelector || "").trim().split(/[\.\[:\s#]/)[0] || "";
        if ((items.length < 2 || items.length < 10) && tagOnly && tagOnly !== "*") {
          let tagItems = [];
          try {
            tagItems = Array.from(container.querySelectorAll(`:scope > ${tagOnly}`));
          } catch (e) {
            tagItems = Array.from(container.children).filter(
              (ch) => (ch.tagName || "").toLowerCase() === tagOnly.toLowerCase()
            );
          }
          if (tagItems.length > items.length) items = tagItems;
        }
      }

      if (!items.length) items = Array.from(container.children || []);

      if (items.length === 1) {
        const discovered = discoverRepeatingCards(items[0]);
        if (discovered && discovered.length >= 2) items = discovered;
      }

      if (items.length < 10) {
        const discovered = discoverRepeatingCards(container);
        if (discovered && discovered.length > items.length) items = discovered;
      }

      items = filterNestedCandidateElements(
        items.filter((el) => el && (el.innerText || "").trim().length > 0)
      );

      return items;
    }

    function getStableItemFingerprint(el) {
      if (!el) return "";
      try {
        const rec = parseRecordFromElement(el);
        if (rec) return recordKey(rec);
      } catch (e) { }
      const raw = cleanMeaningfulLines(((el.innerText || el.textContent || "") + "").split("\n")).join(" | ");
      return normalize(raw).slice(0, 300);
    }

    function getActivePageText(scope) {
      const root = scope || document;
      const active =
        root.querySelector?.("[aria-current='page']") ||
        root.querySelector?.(".is-active, .active, .current, .selected");
      return paginationNorm(active ? (active.innerText || active.textContent || "") : "");
    }

    function getCardsSnapshot(container, itemSelector, pagerScope) {
      if (!container) {
        return {
          count: 0,
          head: "",
          tail: "",
          scrollHeight: 0,
          activePage: getActivePageText(pagerScope),
          url: location.href
        };
      }

      const items = getPaginationItems(container, itemSelector);
      const keys = items.map(getStableItemFingerprint).filter(Boolean);
      const head = keys.slice(0, 3).join("|");
      const tail = keys.slice(-3).join("|");

      return {
        count: items.length,
        head,
        tail,
        scrollHeight: container.scrollHeight || 0,
        activePage: getActivePageText(pagerScope),
        url: location.href
      };
    }

    function getPageSignature(opts) {
      const options = opts || {};
      const container = options.container || null;
      const itemSelector = options.itemSelector || null;
      const pagerScope = options.pagerScope || null;
      const snap = getCardsSnapshot(container, itemSelector, pagerScope);
      // Incorporate head and tail keys into the signature to prevent loops where
      // the DOM looks new but the actual extracted data items are repeating.
      return JSON.stringify({
        url: snap.url,
        activePage: snap.activePage,
        count: snap.count,
        head: snap.head,
        tail: snap.tail
      });
    }

    function parsePageNumberSmart(el) {
      if (!el) return null;
      const host =
        el.closest?.("[data-num], [data-page], [data-pagenumber], li[class*='paginationjs']") ||
        el.parentElement ||
        null;
      const samples = [
        el.getAttribute?.("data-num"),
        el.getAttribute?.("data-page"),
        el.getAttribute?.("data-pagenumber"),
        host?.getAttribute?.("data-num"),
        host?.getAttribute?.("data-page"),
        host?.getAttribute?.("data-pagenumber"),
        el.getAttribute?.("aria-label"),
        el.getAttribute?.("title"),
        host?.getAttribute?.("aria-label"),
        host?.getAttribute?.("title"),
        el.innerText,
        el.textContent,
        host?.innerText,
        host?.textContent
      ].filter(Boolean).map(paginationNorm);

      for (const raw of samples) {
        if (/^\d{1,6}$/.test(raw)) return Number(raw);
        const m = raw.match(/(?:page|go to page)\s*(\d{1,6})/i);
        if (m) return Number(m[1]);
      }

      const href = (el.getAttribute?.("href") || "").trim();
      const hm =
        href.match(/[?&](?:page|p|pg|paged)=(\d{1,6})/i) ||
        href.match(/\/page\/(\d{1,6})(?:\/|$)/i);
      return hm ? Number(hm[1]) : null;
    }

    function parseVisiblePageNumber(el) {
      return parsePageNumberSmart(el);
    }

    function parseVisibleOnlyPageNumber(el) {
      // Like parsePageNumberSmart but does NOT fall back to href.
      // Used to count VISIBLE numeric page buttons (1, 2, 3...) for pagination type detection.
      // This prevents Previous/Next links with href=/page/2/ from being misclassified as page number buttons.
      if (!el) return null;
      const host =
        el.closest?.("[data-num], [data-page], [data-pagenumber], li[class*='paginationjs']") ||
        el.parentElement ||
        null;
      const samples = [
        el.getAttribute?.("data-num"),
        el.getAttribute?.("data-page"),
        el.getAttribute?.("data-pagenumber"),
        host?.getAttribute?.("data-num"),
        host?.getAttribute?.("data-page"),
        host?.getAttribute?.("data-pagenumber"),
        el.getAttribute?.("aria-label"),
        el.getAttribute?.("title"),
        host?.getAttribute?.("aria-label"),
        host?.getAttribute?.("title"),
        el.innerText,
        el.textContent,
        host?.innerText,
        host?.textContent
      ].filter(Boolean).map(paginationNorm);

      for (const raw of samples) {
        if (/^\d{1,6}$/.test(raw)) return Number(raw);
        const tokens = raw.match(/\d{1,4}/g) || [];
        if (tokens.length === 1) return Number(tokens[0]);
      }
      return null;
    }

    function parsePageNumberFromElement(el) {
      return parsePageNumberSmart(el);
    }

    function isPaginationNoiseContext(el) {
      return !!el?.closest?.(
        ".carousel, .slider, .gallery, .reviews, .review, .testimonial, .photo, .image-gallery, .swiper, .slick-slider"
      );
    }

    const CARD_ACTION_CONTROL_RE =
      /\b(make an appointment|appointment|book( now| online)?|schedule|directions?|get directions|call( now)?|contact|visit site|view profile|store details?|office details?|location details?)\b/i;

    function looksLikeCardActionControl(el) {
      if (!el) return false;
      const host = el.parentElement || null;
      const text = paginationNorm((el.innerText || el.textContent || "") + " " + (host?.innerText || host?.textContent || ""));
      const aria = paginationNorm((el.getAttribute?.("aria-label") || "") + " " + (host?.getAttribute?.("aria-label") || ""));
      const title = paginationNorm((el.getAttribute?.("title") || "") + " " + (host?.getAttribute?.("title") || ""));
      const cls = paginationNorm((el.className || "") + " " + (host?.className || ""));
      const rel = paginationNorm(el.getAttribute?.("rel") || "");
      const href = ((el.getAttribute?.("href") || host?.getAttribute?.("href") || "") + "").toLowerCase().trim();
      const combo = [text, aria, title, cls, rel].join(" ");
      const hasPaginationSignal =
        isNextLikePaginationText(combo) ||
        /\b(load more|show more|more results|page|pagination|pager|page-link|page-item|paginationjs|pager-next|pager__item--next)\b/.test(combo) ||
        parseVisiblePageNumber(el) != null ||
        /[?&](page|p|pg|paged|offset|cursor|after)=|\/page\/\d+/i.test(href) ||
        rel === "next";

      if (hasPaginationSignal) return false;
      return CARD_ACTION_CONTROL_RE.test(combo);
    }

    function isUnsafePaginationTarget(target, opts) {
      const options = opts || {};
      const container = options.container || null;
      const pagerScope = options.pagerScope || null;
      const strictNoUnsafeClicks = !!options.strictNoUnsafeClicks;
      const hasExplicitPager = !!options.hasExplicitPager;

      if (!target) return true;
      if (looksLikeCardActionControl(target)) return true;
      if (container && container.contains(target) && (!pagerScope || !pagerScope.contains(target))) {
        return true;
      }
      if (strictNoUnsafeClicks) {
        if (!hasExplicitPager) return true;
        if (!pagerScope || pagerScope === document) return true;
        if (!pagerScope.contains(target)) return true;
      }
      return false;
    }

    function scorePaginationCandidate(el, scope, kind) {
      if (!el || !isVisible(el) || isDisabled(el)) return -999;
      if (isPaginationNoiseContext(el)) return -50;
      if (looksLikeCardActionControl(el)) return -60;

      const host =
        el.closest?.("[data-num], [data-page], [data-pagenumber], li[class*='paginationjs'], [class*='pagination']") ||
        el.parentElement ||
        null;
      const text = paginationNorm((el.innerText || el.textContent || "") + " " + (host?.innerText || host?.textContent || ""));
      const aria = paginationNorm((el.getAttribute?.("aria-label") || "") + " " + (host?.getAttribute?.("aria-label") || ""));
      const title = paginationNorm((el.getAttribute?.("title") || "") + " " + (host?.getAttribute?.("title") || ""));
      const rel = paginationNorm(el.getAttribute?.("rel") || "");
      const cls = paginationNorm((el.className || "") + " " + (host?.className || ""));
      const combo = [text, aria, title, rel, cls].join(" ");
      const ownText = paginationNorm(el.innerText || el.textContent || "");
      const ownAria = paginationNorm(el.getAttribute?.("aria-label") || "");
      const ownTitle = paginationNorm(el.getAttribute?.("title") || "");
      const ownCls = paginationNorm(el.className || "");
      const ownCombo = [ownText, ownAria, ownTitle, rel, ownCls].join(" ");
      const isCurrent = !!(
        el.matches?.("[aria-current='page'], .is-active, .active, .current, .selected") ||
        host?.matches?.("[aria-current='page'], .is-active, .active, .current, .selected") ||
        el.closest?.("[aria-current='page']")
      );
      const dataPageRaw =
        el.getAttribute?.("data-num") ||
        el.getAttribute?.("data-page") ||
        el.getAttribute?.("data-pagenumber") ||
        host?.getAttribute?.("data-num") ||
        host?.getAttribute?.("data-page") ||
        host?.getAttribute?.("data-pagenumber") ||
        "";
      const dataPage = /^\d{1,6}$/.test(String(dataPageRaw).trim()) ? Number(dataPageRaw) : null;

      let score = 0;

      if (scope && (el.closest("nav, [role='navigation'], .pagination, .pager, .paginationjs, .pager__item--next, .pager-next") || scope === el || scope.contains(el))) {
        score += 2;
      } else if (scope && scope !== document) {
        score -= 8;
      }
      if (/pagination|pager|paginationjs/.test(cls)) score += 3;
      if (/\bpager__item--next|pager-next\b/.test(cls)) score += 6;
      if (/\b(page-link|page-item)\b/.test(cls)) score += 6;
      if (/\bpaginationjs\b/.test(cls)) score += 8;

      if (kind === "load_more") {
        if (/\b(load more|show more|more results|view more|more locations|see more)\b/.test(ownCombo)) score += 12;
        if (isNextLikePaginationText(ownCombo)) score -= 3;
        if (/\bnext\b/.test(ownCombo) || /[\u203a\u00bb]/.test(ownText)) score -= 3;
      }

      if (kind === "next") {
        if (el.matches?.("a[rel='next'], a[title*='next page' i], .pager__item--next a, .pager-next a")) score += 15;
        if (isNextLikePaginationText(ownCombo)) score += 10;
        if (/\b(next|next page|go to next|go to next page|older|more pages)\b/.test(ownCombo)) score += 10;
        if (/[\u203a\u00bb]/.test(ownText)) score += 6;
        if (/\b(load more|show more)\b/.test(ownCombo)) score -= 4;
        if (/\bpaginationjs-next\b/.test(cls)) score += 18;
        if (/\bpager__item--next|pager-next\b/.test(cls)) score += 15;
      }

      const num = parseVisiblePageNumber(el);
      if (kind === "page_number" && num != null) score += 10 + Math.max(0, 4 - Math.abs(num));
      if (kind === "page_number" && dataPage != null) score += 8;
      if (kind !== "page_number" && num != null) score -= 5;
      if (kind === "page_number" && isCurrent) score -= 30;
      if (kind === "next" && isCurrent && num != null) score -= 30;

      if (/review|article|photo|gallery|slide|carousel|image/.test(combo)) score -= 10;
      if (/prev|previous/.test(combo) && kind !== "prev") score -= 3;
      if (kind === "next" && /\bpaginationjs-prev\b/.test(cls)) score -= 25;

      // Href pattern scoring
      const href = (el.getAttribute?.("href") || host?.getAttribute?.("href") || "").toLowerCase();
      if (href && !isBadPaginationHref(href)) {
        if (/[?&](page|p|offset|start|cursor|after)=/.test(href)) score += 15;
        if (/\/page\/\d+/i.test(href)) score += 15;
        if (kind === "page_number" && /[?&](page|p|pg|paged)=|\/page\/\d+/i.test(href)) score += 8;
      } else if ((kind === "page_number" || kind === "next") && el.tagName && el.tagName.toLowerCase() === "a") {
        score -= 10;
        const jsDrivenPageControl =
          dataPage != null ||
          /\b(page-link|page-item|paginationjs-page|paginationjs-next)\b/.test(cls) ||
          isNextLikePaginationText(ownCombo);
        if (jsDrivenPageControl) score += 8; // net anchor penalty becomes -2 for JS-driven pagers
      }

      return score;
    }

    function getPreferredPaginationChild(el) {
      if (!el || !el.querySelectorAll) return null;
      const children = Array.from(
        el.querySelectorAll("a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [role='link']")
      );
      for (const child of children) {
        if (isVisible(child) && !isDisabled(child)) return child;
      }
      return null;
    }

    function resolvePaginationActionTarget(el) {
      if (!el) return null;
      if (el.matches?.("li[data-num], li[data-page], li[data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next")) {
        return getPreferredPaginationChild(el) || el;
      }
      if (el.matches?.("a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [role='link'], [data-num], [data-page], [data-pagenumber]")) return el;
      const nested = el.querySelector?.("li[data-num], li[data-page], li[data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next, a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [role='link'], [data-num], [data-page], [data-pagenumber]");
      if (!nested) return el;
      if (nested.matches?.("li[data-num], li[data-page], li[data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next")) {
        return getPreferredPaginationChild(nested) || nested;
      }
      return nested;
    }

    function getPaginationCandidates(scope, rootDoc) {
      const root = scope || document;
      const seen = new Set();
      const out = [];
      const raws = Array.from(
        root.querySelectorAll("a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [role='link'], [data-num], [data-page], [data-pagenumber], [aria-current='page'], li, span, div")
      );
      if (root.matches?.("a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [role='link'], [data-num], [data-page], [data-pagenumber]")) {
        raws.unshift(root);
      }
      for (const raw of raws) {
        const el = resolvePaginationActionTarget(raw);
        if (!el || seen.has(el)) continue;
        seen.add(el);
        if ((rootDoc || document) === document && !isVisible(el)) continue;
        out.push(el);
      }
      return out;
    }

    function findPaginationCandidates(scope) {
      return getPaginationCandidates(scope, document);
    }

    function findBestPaginationControl(scope, kind, opts) {
      const options = opts || {};
      const currentPage = Number.isFinite(options.currentPage) ? options.currentPage : null;
      const candidates = findPaginationCandidates(scope);
      const scored = [];

      for (const el of candidates) {
        let score = scorePaginationCandidate(el, scope, kind);
        if (kind === "page_number") {
          const num = parseVisiblePageNumber(el);
          if (num == null) continue;
          if (currentPage != null) {
            if (num === currentPage + 1) score += 50; // overwhelming preference for exactly NEXT logically
            else if (num > currentPage) score += Math.max(0, 8 - Math.abs(num - currentPage));
            else score -= 50; // penalize previous pages heavily
            if (num > currentPage + 1) {
              score -= Math.min(80, (num - (currentPage + 1)) * 20); // avoid big jumps like 1 -> 5
            }
          }
        }
        if (score > -20) scored.push({ el, score });
      }

      scored.sort((a, b) => b.score - a.score);
      return scored.length && scored[0].score >= 3 ? scored[0].el : null;
    }

    function estimateTotalPages(opts) {
      const options = opts || {};
      const pagerScope = options.pagerScope || null;
      const container = options.container || null;
      const itemSelector = options.itemSelector || null;
      const currentPage = options.currentPage || 1;
      const text = paginationNorm(pagerScope ? pagerScope.innerText || pagerScope.textContent || "" : "");

      const pageOfMatch = text.match(/page\s+(\d{1,6})\s+of\s+(\d{1,6})/i);
      if (pageOfMatch) {
        return { exact: parseInt(pageOfMatch[2], 10), estimate: null, source: "page_of_y" };
      }

      const itemsPerPage = Math.max(1, getPaginationItems(container, itemSelector).length || 1);
      const showingMatch = text.match(/(?:showing|displaying)\s*(\d{1,6})\s*(?:-|to)\s*(\d{1,6})\s*(?:of|out of)\s*(\d{1,6})/i);
      if (showingMatch) {
        const total = parseInt(showingMatch[3], 10);
        if (Number.isFinite(total) && total > 0) {
          return {
            exact: null,
            estimate: Math.ceil(total / itemsPerPage),
            source: "results_count"
          };
        }
      }

      if (pagerScope) {
        const nums = Array.from(pagerScope.querySelectorAll("a, button, span, li"))
          .map(parseVisiblePageNumber)
          .filter((n) => Number.isFinite(n));
        if (nums.length) {
          const maxNum = Math.max(...nums);
          const hasEllipsis = /\.\.\.|\u2026/.test(pagerScope.innerText || pagerScope.textContent || "");
          if (!hasEllipsis && nums.includes(1) && maxNum >= currentPage) {
            return { exact: maxNum, estimate: null, source: "visible_numbers" };
          }
          return { exact: null, estimate: maxNum, source: "visible_numbers" };
        }
      }

      return { exact: null, estimate: null, source: "traverse_until_end" };
    }

    function detectInfiniteScrollPotential(opts) {
      const options = opts || {};
      const container = options.container || null;
      const pagerScope = options.pagerScope || null;
      if (!container || pagerScope) return { likely: false, score: 0, scrollEl: null };

      const scrollEl = findScrollableAncestor(container) || document.scrollingElement || document.documentElement;
      let score = 0;
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 100) score += 5;

      const textBlob = paginationNorm((container.innerText || "").slice(-400));
      if (/loading|load more|show more|more results|infinite/.test(textBlob)) score += 5;
      if (container.querySelector?.(".loading, .loader, .spinner, [aria-busy='true'], [data-loading='true'], .is-loading")) score += 5;

      return { likely: score >= 6, score, scrollEl };
    }

    function detectPaginationModel(opts) {
      const options = opts || {};
      const container = options.container || null;
      const itemSelector = options.itemSelector || null;
      const pagerScope = options.pagerScope || null;

      let currentPage = 1;
      const pageEls = [];
      if (pagerScope) {
        for (const el of Array.from(pagerScope.querySelectorAll("a, button, span, li"))) {
          // Only count elements with VISIBLE page numbers (text/aria/title).
          // Do NOT use href-based page numbers here — that would misclassify
          // Previous/Next links (e.g. href=/page/2/) as numbered page buttons.
          const n = parseVisibleOnlyPageNumber(el);
          if (n != null) pageEls.push(el);
        }

        const activeText = getActivePageText(pagerScope);
        const activeNum = parseInt(activeText, 10);
        if (Number.isFinite(activeNum)) currentPage = activeNum;
        else {
          const currentEl = pagerScope.querySelector?.("[aria-current='page'], .is-active, .active, .current, .selected");
          const inferred = parseVisiblePageNumber(currentEl);
          if (inferred != null) currentPage = inferred;
          else {
            // Fall back to URL-based current page — critical for Next-only pagination
            // where there is no active indicator in the DOM (e.g. quotes.toscrape.com /page/3/)
            const fromUrl = getPageNumberFromUrl(location.href);
            if (fromUrl != null && fromUrl >= 0) currentPage = fromUrl;
          }
        }
      }

      const nextPageEl = pagerScope ? findBestPaginationControl(pagerScope, "page_number", { currentPage }) : null;
      const nextEl = pagerScope ? findBestPaginationControl(pagerScope, "next", { currentPage }) : null;
      const loadMoreEl = pagerScope ? findBestPaginationControl(pagerScope, "load_more", { currentPage }) : null;
      const infinite = detectInfiniteScrollPotential({ container, pagerScope, itemSelector });

      let type = "unknown";
      if (pageEls.length >= 2 && (nextPageEl || nextEl || pageEls.length >= 3)) type = "numbered";
      else if (loadMoreEl && nextEl) type = "hybrid";
      else if (loadMoreEl) type = "load_more";
      else if (nextEl) type = "next";
      else if (infinite.likely) type = "infinite_scroll";


      const totals = estimateTotalPages({ pagerScope, container, itemSelector, currentPage });

      let confidence = "Low";
      let hints = 0;
      if (pageEls.length > 0) hints += 2;
      if (nextEl) hints += 1;
      if (loadMoreEl) hints += 1;
      if (pagerScope && pagerScope.matches?.("nav, [role='navigation'], .pagination")) hints += 2;
      
      if (hints >= 3) confidence = "High";
      else if (hints === 2) confidence = "Medium";

      return {
        type,
        confidence,
        scope: pagerScope,
        nextPageEl,
        nextEl,
        loadMoreEl,
        pageEls,
        currentPage,
        scrollEl: infinite.scrollEl,
        totalPagesExact: totals.exact,
        totalPagesEstimate: totals.estimate,
        totalPagesSource: totals.source
      };
    }

    function reacquireElementInScope(el, scope, kind) {
      if (!el) return null;
      if (el.isConnected && document.contains(el)) return el;
      const root = scope || document;
      const candidates = getPaginationCandidates(root, document);
      if (!candidates.length) return null;
      const fp = getElementFingerprint(el);
      const wantedNumber = parsePageNumberFromElement(el);
      const currentPage = parsePageNumberFromElement(root.querySelector?.("[aria-current='page'], .is-active, .active, .current, .selected"));
      let best = null;
      let bestScore = -999;

      for (const cand of candidates) {
        let score = scoreElementAgainstFingerprint(cand, fp) + scorePaginationCandidate(cand, root, kind || "next");
        const candNum = parsePageNumberFromElement(cand);
        if (kind === "page_number") {
          if (Number.isFinite(wantedNumber) && candNum === wantedNumber) score += 60;
          if (Number.isFinite(currentPage) && candNum === currentPage + 1) score += 40;
        }
        if (score > bestScore) {
          best = cand;
          bestScore = score;
        }
      }
      return bestScore >= 6 ? best : null;
    }

    function resolveClickablePaginationElement(el) {
      if (!el) return null;
      if (el.matches?.("li[data-num], li[data-page], li[data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next")) {
        return getPreferredPaginationChild(el) || el;
      }
      if (el.matches?.("a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [data-num], [data-page], [data-pagenumber], input[type='button'], input[type='submit']")) return el;
      const nested = el.querySelector?.("li[data-num], li[data-page], li[data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next, a[href], a.page-link, a[onclick], a[rel='next'], a[title*='next page' i], button, [role='button'], [data-num], [data-page], [data-pagenumber], input[type='button'], input[type='submit']");
      if (!nested) return el;
      if (nested.matches?.("li[data-num], li[data-page], li[data-pagenumber], li[class*='paginationjs'], li.pager__item--next, li.pager-next")) {
        return getPreferredPaginationChild(nested) || nested;
      }
      return nested;
    }

    function getDirectNavigationHref(el, baseUrl) {
      if (!el || !el.getAttribute) return null;
      const href = (el.getAttribute("href") || "").trim();
      if (!href || isBadPaginationHref(href)) return null;
      return absolutizeUrl(href, baseUrl || location.href);
    }

    function findHardNextControl(scope) {
      const root = scope || document;
      const sels = [
        "a[rel='next']",
        "a[title='Go to next page']",
        "a[title*='next page' i]",
        ".paginationjs-next a",
        "li.paginationjs-next",
        ".pager__item--next a",
        ".pager-next a",
        "li.next a",
        "a.next",
        ".next > a",
        ".next"
      ];
      const seen = new Set();
      const out = [];
      for (const sel of sels) {
        try {
          root.querySelectorAll(sel).forEach((el) => {
            if (!el || seen.has(el)) return;
            seen.add(el);
            out.push(el);
          });
        } catch (e) { }
      }
      if (!out.length) return null;

      let best = null;
      let bestScore = -999;
      for (const el of out) {
        let score = 0;
        const host = el.closest?.("li, a, button") || el;
        const combo = paginationNorm(
          (el.innerText || el.textContent || "") + " " +
          (el.getAttribute?.("aria-label") || "") + " " +
          (el.getAttribute?.("title") || "") + " " +
          ((el.className || "").toString()) + " " +
          ((host.className || "").toString())
        );
        if (isVisible(el) || isVisible(host)) score += 10;
        if (/\b(next|next page|go to next page|older|forward)\b/.test(combo)) score += 20;
        if (/\bpaginationjs-next|pager__item--next|pager-next|\bnext\b/.test(combo)) score += 15;
        if (isDisabled(el) || isDisabled(host)) score -= 50;
        if (score > bestScore) {
          best = el;
          bestScore = score;
        }
      }
      return bestScore >= 8 ? best : null;
    }

    async function robustHumanClick(el, scope, kind) {
      let target = reacquireElementInScope(el, scope, kind) || el;
      target = resolveClickablePaginationElement(target);
      if (!target || !isVisible(target) || isDisabled(target)) return false;

      const alternateTarget =
        target.matches?.("li, div, span") &&
          !target.matches?.("a, button, input[type='button'], input[type='submit']")
          ? (target.querySelector?.("a[href], a.page-link, a[onclick], button, [role='button'], [role='link']") || null)
          : null;

      try {
        target.scrollIntoView({ block: "center", inline: "center", behavior: "auto" });
      } catch (e) {
        try { target.scrollIntoView({ block: "center", inline: "center" }); } catch (e2) { }
      }

      try { target.focus?.({ preventScroll: true }); } catch (e) { }
      await sleep(80);

      const rect = target.getBoundingClientRect?.();
      const cx = rect ? Math.max(2, Math.min(rect.width - 2, rect.width / 2)) + rect.left : 10;
      const cy = rect ? Math.max(2, Math.min(rect.height - 2, rect.height / 2)) + rect.top : 10;
      const opts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy };

      const events = ["pointerover", "mouseover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"];
      for (const type of events) {
        try {
          const ev = type.startsWith("pointer")
            ? new PointerEvent(type, { ...opts, pointerId: 1, pointerType: "mouse" })
            : new MouseEvent(type, opts);
          target.dispatchEvent(ev);
        } catch (e) { }
      }

      try { target.click(); } catch (e) { }
      if (alternateTarget && alternateTarget !== target && !isDisabled(alternateTarget)) {
        try { alternateTarget.focus?.({ preventScroll: true }); } catch (e) { }
        try { alternateTarget.click(); } catch (e) { }
      }
      return true;
    }

    function findScrollableAncestor(el, maxHops = 12) {
      let node = el;
      for (let i = 0; i < maxHops && node; i++) {
        const st = getComputedStyle(node);
        const oy = st.overflowY;
        const canScroll = (oy === "auto" || oy === "scroll") && node.scrollHeight > node.clientHeight + 20;
        if (canScroll) return node;
        node = node.parentElement;
      }
      return null;
    }

    async function scrollForMore(container, itemSelector, scrollElOverride) {
      const scrollEl = scrollElOverride || findScrollableAncestor(container);
      const before = getCardsSnapshot(container, itemSelector, null);

      if (scrollEl) {
        for (let i = 0; i < 6; i++) {
          scrollEl.scrollTop = scrollEl.scrollHeight;
          await sleep(250);
        }
      } else {
        const startY = window.scrollY;
        for (let i = 0; i < 5; i++) {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "auto" });
          await sleep(250);
        }
        if (window.scrollY === startY) {
          window.scrollTo(0, document.documentElement.scrollHeight);
          await sleep(250);
        }
      }

      const after = getCardsSnapshot(container, itemSelector, null);
      return after.count !== before.count || after.head !== before.head || after.tail !== before.tail || after.scrollHeight > before.scrollHeight + 20;
    }

    function findLikelyLoadingElement(root) {
      const scope = root || document;
      return scope.querySelector?.(
        ".loading, .loader, .spinner, [aria-busy='true'], [data-loading='true'], .is-loading"
      ) || null;
    }

    function getElementActionFingerprint(el) {
      if (!el) return "";
      const text = paginationNorm(el.innerText || el.textContent || "");
      const aria = paginationNorm(el.getAttribute?.("aria-label") || "");
      const title = paginationNorm(el.getAttribute?.("title") || "");
      const rel = paginationNorm(el.getAttribute?.("rel") || "");
      const href = (el.getAttribute?.("href") || "").trim();
      return [el.tagName || "", href, text.slice(0, 80), aria.slice(0, 80), title.slice(0, 80), rel].join("|");
    }

    function waitForPaginationTransition(opts) {
      const options = opts || {};
      const getContainer = options.getContainer || (() => null);
      const getPagerScope = options.getPagerScope || (() => null);
      const itemSelector = options.itemSelector || null;
      const timeoutMs = options.timeoutMs || 25000;
      const beforeUrl = options.beforeUrl || location.href;
      const beforePager = getPagerScope();
      const beforeContainer = getContainer();
      const beforeSnap = getCardsSnapshot(beforeContainer, itemSelector, beforePager);
      const beforeActiveText = options.beforeActiveText || beforeSnap.activePage || "";
      const beforeSignature = options.beforeSignature || getPageSignature({
        container: beforeContainer,
        itemSelector,
        pagerScope: beforePager
      });
      const hadSpinner = !!findLikelyLoadingElement(beforeContainer || beforePager || document.body);

      return new Promise((resolve) => {
        let done = false;
        let sawMutation = false;
        let sawLoading = false;
        let stabilityTimer = null;
        const cleanupFns = [];

        const finish = (changed, reason) => {
          if (done) return;
          done = true;
          cleanup();
          resolve({ changed, reason: reason || "timeout" });
        };

        const attemptVerify = (reason) => {
          if (stabilityTimer) clearTimeout(stabilityTimer);
          stabilityTimer = setTimeout(() => {
            if (done) return;
            finish(true, reason);
          }, 1500); // 1.5 second stability window for React/Vue/Drupal
        };

        const observeNode = (node) => {
          if (!node || !node.nodeType) return;
          try {
            const obs = new MutationObserver(() => {
              sawMutation = true;
              if (stabilityTimer) clearTimeout(stabilityTimer);
              check();
            });
            obs.observe(node, { childList: true, subtree: true, characterData: true, attributes: true });
            cleanupFns.push(() => obs.disconnect());
          } catch (e) { }
        };

        const check = () => {
          if (done) return;
          const container = getContainer();
          const pagerScope = getPagerScope();
          const afterSnap = getCardsSnapshot(container, itemSelector, pagerScope);
          const activeChanged = !!(afterSnap.activePage && afterSnap.activePage !== beforeActiveText);
          const hasSpinner = !!findLikelyLoadingElement(container || pagerScope || document.body);
          if (hasSpinner) sawLoading = true;

          // DO NOT treat URL change as completion for SPA routing.
          if (afterSnap.head !== beforeSnap.head || afterSnap.tail !== beforeSnap.tail) return attemptVerify("items_changed");
          if (activeChanged || afterSnap.activePage !== beforeSnap.activePage) return attemptVerify("active_page_changed");
          if (hadSpinner && !hasSpinner && sawLoading) return attemptVerify("spinner_finished");
        };

        observeNode(beforeContainer);
        observeNode(beforePager);
        if (!cleanupFns.length) observeNode(document.body);

        const iv = setInterval(check, 250);
        const to = setTimeout(() => finish(false, "timeout"), timeoutMs);
        cleanupFns.push(() => clearInterval(iv));
        cleanupFns.push(() => clearTimeout(to));

        function cleanup() {
          cleanupFns.forEach((fn) => {
            try { fn(); } catch (e) { }
          });
          cleanupFns.length = 0;
          if (stabilityTimer) clearTimeout(stabilityTimer);
        }

        check();
      });
    }

    async function goToNextPageByModel(opts) {
      const options = opts || {};
      const model = options.model || { type: "unknown" };
      const pagerScope = options.pagerScope || model.scope || null;
      const container = options.container || null;
      const itemSelector = options.itemSelector || null;
      const currentPage = model.currentPage || 1;
      const navigationMode = options.navigationMode || "select";
      const strictNoUnsafeClicks = !!options.strictNoUnsafeClicks;
      const hasExplicitPager = !!options.hasExplicitPager;

      let target = null;
      let action = "none";

      if (model.type === "numbered") {
        target = findBestPaginationControl(pagerScope, "page_number", { currentPage }) || model.nextPageEl || model.nextEl;
        action = target && parseVisiblePageNumber(target) != null ? "page_number" : "next";
      } else if (model.type === "next") {
        target = model.nextEl;
        action = "next";
      } else if (model.type === "load_more") {
        target = model.loadMoreEl;
        action = "load_more";
      } else if (model.type === "hybrid") {
        // #4: Prefer numeric next page when visible page numbers exist
        const numericNext = findBestPaginationControl(pagerScope, "page_number", { currentPage });
        if (numericNext && model.pageEls && model.pageEls.length >= 2) {
          // Numbered pages are present — prefer exact numeric click
          target = numericNext;
          action = "page_number";
        } else if (model.loadMoreEl) {
          // No numbered pages or cumulative mode — use load-more
          target = model.loadMoreEl;
          action = "load_more";
        } else {
          target = model.nextPageEl || model.nextEl;
          action = target === model.nextEl ? "next" : "page_number";
        }
      } else if (model.type === "infinite_scroll") {
        // #8: Enhanced infinite-scroll: scroll ? check load-more ? scroll again
        const scrolled = await scrollForMore(container, itemSelector, model.scrollEl);
        if (scrolled) return { success: true, action: "scroll" };
        // After scroll, check if a load-more button appeared
        const postScrollModel = detectPaginationModel({ pagerScope, container, itemSelector });
        if (postScrollModel.loadMoreEl) {
          const clicked = await robustHumanClick(postScrollModel.loadMoreEl, pagerScope, "load_more");
          if (clicked) return { success: true, action: "scroll_then_load_more", target: postScrollModel.loadMoreEl };
        }
        return { success: false, action: "none" };
      } else {
        if (!strictNoUnsafeClicks) {
          target = findBestPaginationControl(pagerScope || document, "load_more", { currentPage }) ||
            findBestPaginationControl(pagerScope || document, "next", { currentPage }) ||
            findBestPaginationControl(pagerScope || document, "page_number", { currentPage });
          action = target ? "fallback_click" : "none";
        } else {
          target = null;
          action = "none";
        }
      }

      // If scoped search found nothing, try a document-wide fallback before scrolling.
      // This handles cases where pagerScope resolved to the wrong element.
      if (!target && !strictNoUnsafeClicks && pagerScope && pagerScope !== document) {
        target = findBestPaginationControl(document, "page_number", { currentPage }) ||
          findBestPaginationControl(document, "next", { currentPage }) ||
          findBestPaginationControl(document, "load_more", { currentPage });
        if (target) action = "fallback_global";
      }

      function getSemanticNext(scope) {
        const candidates = Array.from((scope || document).querySelectorAll("a, button, [role='button'], li, span"));
        for (const el of candidates) {
          if (!isVisible(el) || isDisabled(el)) continue;
          const txt = (el.innerText || "").toLowerCase().trim();
          const aria = (el.getAttribute("aria-label") || "").toLowerCase().trim();
          if (["next", "next page", "›", "»", ">"].includes(txt) || aria.includes("next")) {
            return el;
          }
        }
        return null;
      }

      if (target && action === "page_number") {
        const semanticTarget = getSemanticNext((strictNoUnsafeClicks ? pagerScope : (pagerScope || document)) || document);
        if (semanticTarget && semanticTarget !== target) {
          console.log("[Scraper Fix] Overriding structural page number with semantic Next button.");
          target = semanticTarget;
          action = "next";
        }
      }

      if (target && action === "page_number") {
        const targetNum = parseVisiblePageNumber(target);
        if (Number.isFinite(currentPage) && Number.isFinite(targetNum) && targetNum > currentPage + 1) {
          const nextLike =
            getSemanticNext(pagerScope || document) ||
            findBestPaginationControl((strictNoUnsafeClicks ? pagerScope : (pagerScope || document)) || document, "next", { currentPage }) ||
            (!strictNoUnsafeClicks ? findBestPaginationControl(document, "next", { currentPage }) : null);
          if (nextLike) {
            console.log("[Scraper Fix] Preventing page jump " + currentPage + " -> " + targetNum + "; using Next-like control.");
            target = nextLike;
            action = "next";
          }
        }
      }

      if (!target) {
        // #8: Before giving up, try scroll ? load-more sequence
        const scrolled = await scrollForMore(container, itemSelector);
        if (scrolled) return { success: true, action: "scroll_fallback" };
        // Check if load-more appeared after scroll
        const postScrollModel = detectPaginationModel({ pagerScope, container, itemSelector });
        if (postScrollModel.loadMoreEl) {
          const clicked = await robustHumanClick(postScrollModel.loadMoreEl, pagerScope, "load_more");
          if (clicked) return { success: true, action: "scroll_then_load_more", target: postScrollModel.loadMoreEl };
        }
        return { success: false, action: "none" };
      }

      // 1. Mandatory re-acquiring: check if element is attached
      const actionKind =
        action === "page_number" ? "page_number" :
          action === "load_more" ? "load_more" :
            "next";
      const possibleScope = getPaginationScope({
        rootDoc: document,
        resultsContainer: container,
        pagerContainerSelector: pagerScope || model.scope || null
      }) || pagerScope || model.scope || (strictNoUnsafeClicks ? null : document);
      if (!possibleScope) {
        return { success: false, action: "no_pagination_scope" };
      }
      const actualTarget = reacquireElementInScope(target, possibleScope, actionKind) || target;
      const clickableTarget = resolveClickablePaginationElement(actualTarget) || actualTarget;
      if (isUnsafePaginationTarget(clickableTarget, {
        container,
        pagerScope: possibleScope,
        strictNoUnsafeClicks,
        hasExplicitPager
      })) {
        return { success: false, action: "unsafe_target_rejected", target: clickableTarget };
      }
      const clickedHref = getDirectNavigationHref(clickableTarget, location.href);

      markExpectedNavigation({
        mode: navigationMode,
        url: clickedHref || "",
        reason: `pagination_${actionKind}`
      });

      let unloading = false;
      const onUnload = () => { unloading = true; };
      window.addEventListener("beforeunload", onUnload);
      window.addEventListener("unload", onUnload);

      const success = document.body.contains(clickableTarget)
        ? await robustHumanClick(clickableTarget, possibleScope, actionKind)
        : false;

      if (success) {
        await sleep(1500);
      }

      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("unload", onUnload);

      const navigated = unloading;
      return { success, action, target: clickableTarget, navigated, href: clickedHref || null };
    }

    function getFetchedDocSignature(doc, url, pagerSelector, containerRef) {
      const resultsContainer = resolveElementReference(containerRef, doc, { selector: "main, section, div, article, ul, ol, table, tbody", minScore: 6 });
      const pagerScope = getLikelyPaginationScope(resultsContainer, pagerSelector, doc);
      const activePage = getActivePageText(pagerScope || doc);
      const bodyNode = doc?.body || doc?.documentElement || null;
      const bodyText = paginationNorm(getElementText(bodyNode, { forceTextContent: true, allowHiddenTextFallback: true })).slice(0, 1500);
      return JSON.stringify({ url: url || "", activePage, bodyText });
    }

    function findNextPageHrefInDoc(rootDoc, baseUrl, pagerSelector, resultsContainerRef, opts) {
      const options = opts || {};
      const strictNoUnsafeClicks = !!options.strictNoUnsafeClicks;
      const hasExplicitPager = !!options.hasExplicitPager;
      if (strictNoUnsafeClicks && !hasExplicitPager) return null;
      const doc = rootDoc || document;
      const resultsContainer = resolveElementReference(resultsContainerRef, doc, {
        selector: "main, section, div, article, ul, ol, table, tbody",
        minScore: 6,
        scoreFn: (el) => {
          const kids = Array.from(el.children || []).filter((ch) => (ch.innerText || "").trim().length > 0);
          return Math.min(20, kids.length);
        }
      });
      const explicitPager = getLikelyPaginationScope(resultsContainer, pagerSelector, doc);
      const relNext = doc.querySelector?.("a[rel='next'][href], .pager__item--next a[href], .pager-next a[href], a[title='Go to next page'][href], a[title*='next page' i][href]");
      const pagerScope = explicitPager || doc;

      if (relNext) {
        const relHref = relNext.getAttribute("href");
        if (!isBadPaginationHref(relHref)) return absolutizeUrl(relHref, baseUrl);
      }

      const activeEl = pagerScope.querySelector?.("[aria-current='page'], .is-active, .active, .current, .selected");
      const currentPage = parseVisiblePageNumber(activeEl) || getPageNumberFromUrl(baseUrl) || 1;

      const anchorsInScope = Array.from((pagerScope || doc).querySelectorAll("a[href]"))
        .filter((a) => !isBadPaginationHref(a.getAttribute("href")))
        .filter((a) => !looksLikeCardActionControl(a));

      const numericNext = anchorsInScope
        .map((a) => ({ a, num: parseVisiblePageNumber(a), score: scorePaginationCandidate(a, pagerScope, "page_number") }))
        .filter((x) => x.num != null && x.num > currentPage)
        .sort((a, b) => (a.num - b.num) || (b.score - a.score));
      if (numericNext.length && numericNext[0].num === currentPage + 1) {
        return absolutizeUrl(numericNext[0].a.getAttribute("href"), baseUrl);
      }

      const scored = anchorsInScope
        .map((a) => ({ a, score: scorePaginationCandidate(a, pagerScope, "next") }))
        .filter((x) => x.score >= 3)
        .sort((a, b) => b.score - a.score);

      if (scored.length) {
        const href = scored[0].a.getAttribute("href");
        const abs = absolutizeUrl(href, baseUrl);
        if (abs && abs !== baseUrl) return abs;
      }

      if (numericNext.length) {
        return absolutizeUrl(numericNext[0].a.getAttribute("href"), baseUrl);
      }

      const canUseGlobalFallback = !pagerSelector && !strictNoUnsafeClicks && !hasExplicitPager;
      if (canUseGlobalFallback) {
        const allAnchors = Array.from(doc.querySelectorAll("a[href]"))
          .filter((a) => !isBadPaginationHref(a.getAttribute("href")))
          .filter((a) => !looksLikeCardActionControl(a))
          .map((a) => {
            let score = scorePaginationCandidate(a, pagerScope, "next");
            if (resultsContainer) {
              const inSameParent = a.parentElement && resultsContainer.parentElement && a.parentElement === resultsContainer.parentElement;
              if (inSameParent) score += 8;
              if (resultsContainer.contains(a) || a.contains(resultsContainer)) score += 6;
              const relPos = resultsContainer.compareDocumentPosition(a);
              if (relPos & Node.DOCUMENT_POSITION_FOLLOWING) score += 5;
              if (relPos & Node.DOCUMENT_POSITION_PRECEDING) score -= 10;
            }
            return { a, score };
          })
          .filter((x) => x.score >= 10)
          .sort((a, b) => b.score - a.score);

        if (allAnchors.length) {
          return absolutizeUrl(allAnchors[0].a.getAttribute("href"), baseUrl);
        }
      }

      // Final fallback for standard numbered pagination:
      // search the whole document for page-param links and prefer exactly current+1.
      if (canUseGlobalFallback) {
        const globalNumericNext = Array.from(doc.querySelectorAll("a[href]"))
          .filter((a) => !isBadPaginationHref(a.getAttribute("href")))
          .map((a) => {
            const num = parseVisiblePageNumber(a);
            if (num == null || num <= currentPage) return null;
            let score = scorePaginationCandidate(a, doc, "page_number");
            if (resultsContainer) {
              const inSameParent = a.parentElement && resultsContainer.parentElement && a.parentElement === resultsContainer.parentElement;
              if (inSameParent) score += 10;
              const relPos = resultsContainer.compareDocumentPosition(a);
              if (relPos & Node.DOCUMENT_POSITION_FOLLOWING) score += 6;
              if (relPos & Node.DOCUMENT_POSITION_PRECEDING) score -= 10;
            }
            const href = a.getAttribute("href") || "";
            if (/[?&](?:page|p|pg|paged)=/i.test(href) || /\/page\/\d+/i.test(href)) score += 20;
            if (num === currentPage + 1) score += 50;
            return { a, num, score };
          })
          .filter(Boolean)
          .sort((a, b) => (b.score - a.score) || (a.num - b.num));

        if (globalNumericNext.length && globalNumericNext[0].score >= 20) {
          return absolutizeUrl(globalNumericNext[0].a.getAttribute("href"), baseUrl);
        }
      }

      return null;
    }

    async function collectPaginatedDocumentsByFetching(opts) {
      const options = opts || {};
      let currentUrl = options.startUrl || window.location.href;
      let doc = options.startDoc || document;
      const pagerSelector = options.pagerSelector || null;
      const containerRef = options.containerRef || null;
      const maxPages = options.maxPages || 40;
      const docs = [];
      const seen = new Set();
      const seenUrls = new Set();

      for (let page = 1; page <= maxPages; page++) {
        const signature = getFetchedDocSignature(doc, currentUrl, pagerSelector, containerRef);
        if (seen.has(signature) || seenUrls.has(currentUrl)) break;
        seen.add(signature);
        seenUrls.add(currentUrl);
        docs.push({ page, url: currentUrl, doc });

        const nextUrl = findNextPageHrefInDoc(doc, currentUrl, pagerSelector, containerRef);
        if (!nextUrl || nextUrl === currentUrl || seenUrls.has(nextUrl)) break;

        try {
          doc = await fetchHtmlDocument(nextUrl);
          currentUrl = nextUrl;
          await sleep(120);
        } catch (e) {
          break;
        }
      }

      return docs;
    }

    async function scrapePaginatedResultsDom(opts) {
      const options = opts || {};
      const filterLabel = options.filterLabel || "";
      const seenKeys = options.seenKeys || new Set();
      const allRecords = Array.isArray(options.allRecords) ? options.allRecords : [];
      const containerSelector = options.containerSelector;
      const itemSelector = options.itemSelector || null;
      const navigationMode = options.navigationMode || "select";
      const strictNoUnsafeClicks = !!options.strictNoUnsafeClicks;

      let pagerSelector = options.pagerSelector || null;
      function cleanSelector(sel) {
        if (!sel) return null;
        let cleaned = sel.replace(/(>|\s)*[a-zA-Z0-9_\-\.]*:(nth-child|nth-of-type|first-child|last-child)(\(\d+\))?.*$/i, "").trim();
        return (cleaned === "*" || cleaned === "") ? null : cleaned;
      }

      if (pagerSelector) {
        if (typeof pagerSelector === "string") {
          pagerSelector = cleanSelector(pagerSelector);
        } else if (typeof pagerSelector === "object" && pagerSelector.selector) {
          pagerSelector = { ...pagerSelector, selector: cleanSelector(pagerSelector.selector) };
          if (!pagerSelector.selector) pagerSelector = null;
        }
      }
      const hasExplicitPager = !!pagerSelector;
      const maxPages = options.maxPages || 200;
      let steps = options.startStep || 0;
      const seenPageSignatures = options.seenPageSignatures || new Set();
      const seenPageUrls = options.seenPageUrls || new Set();
      const checkpoint = typeof options.checkpoint === "function" ? options.checkpoint : null;
      const progressPrefix = options.progressPrefix || "Scraping";
      const allowManualFallback = !!options.allowManualFallback;

      let failedTransitions = 0;
      let zeroGainLoops = 0;
      let lastActionHref = null;
      let lastActionSignature = null;
      let lastActionTargetId = null;

      for (let loop = 0; loop < maxPages; loop++) {
        currentScrapeRecordsRef = allRecords;
        await checkPause();

        const containerResolveOpts = {
          visibleOnly: true,
          selector: "main, section, div, article, ul, ol, table, tbody",
          minScore: 6,
          scoreFn: (el) => {
            const kids = Array.from(el.children || []).filter((ch) => (ch.innerText || "").trim().length > 0);
            return Math.min(20, kids.length);
          }
        };
        const container = resolveElementReference(containerSelector, document, containerResolveOpts);
        if (!container) break;

        const pagerScope = getPaginationScope({
          rootDoc: document,
          resultsContainer: container,
          pagerContainerSelector: pagerSelector
        });
        const pageSignature = getPageSignature({ container, itemSelector, pagerScope });
        if (seenPageSignatures.has(pageSignature)) {
          console.log("Repeated page signature detected. Stopping pagination.");
          break;
        }

        seenPageSignatures.add(pageSignature);
        seenPageUrls.add(location.href);

        const beforeCount = seenKeys.size;
        const newRecords = collectRecordsForPage(filterLabel, seenKeys, containerSelector, itemSelector, document, { allowManualFallback });
        allRecords.push(...newRecords);
        const gained = seenKeys.size - beforeCount;

        // If page 1 has no records, avoid expensive next-page probing loops.
        if (steps === 0 && gained === 0 && allRecords.length === 0) {
          log("No records found on the first page. Skipping pagination for this filter combination.");
          break;
        }

        const model = detectPaginationModel({ pagerScope, container, itemSelector });
        const totals = estimateTotalPages({ pagerScope, container, itemSelector, currentPage: model.currentPage });

        if (checkpoint) {
          checkpoint({
            phase: "collected",
            steps,
            gained,
            seenKeys,
            allRecords,
            seenPageSignatures,
            seenPageUrls,
            containerSelector,
            itemSelector,
            pagerSelector,
            model,
            totals
          });
        }

        const totalLabel = totals.exact || totals.estimate || "?";
        const modelLabel = (model.type || "unknown").replace(/_/g, " ");
        updateStatusOverlay(
          Math.min(99, ((steps + 1) / Math.max(1, maxPages)) * 100),
          `${progressPrefix} • page ${steps + 1}`,
          `Mode: ${modelLabel} • Pages: ${totalLabel} • +${gained} new • Total: ${seenKeys.size}`
        );

        if (gained === 0) {
          zeroGainLoops++;
          if (zeroGainLoops >= 2) {
            console.log("Zero new records found for 2 consecutive loops. Continuing because pagination change detection will prevent loops.");
          }
        } else {
          zeroGainLoops = 0;
        }

        const beforeSignature = pageSignature;

        if (checkpoint) {
          checkpoint({
            phase: "beforeNavigate",
            steps: steps + 1,
            gained,
            seenKeys,
            allRecords,
            seenPageSignatures,
            seenPageUrls,
            containerSelector,
            itemSelector,
            pagerSelector,
            model,
            totals
          });
        }

        const beforeUrl = location.href;
        const beforeActiveText = getActivePageText(pagerScope);
        const action = await goToNextPageByModel({
          model,
          pagerScope,
          container,
          itemSelector,
          navigationMode,
          strictNoUnsafeClicks,
          hasExplicitPager
        });


        if (action.navigated) {
          await sleep(30000);
          return { records: allRecords, steps, seenPageSignatures, seenPageUrls, navigated: true };
        }

        // Helper: try direct URL navigation as a last resort
        const tryDirectNavigation = () => {
          const nextHref = findNextPageHrefInDoc(document, location.href, pagerSelector, containerSelector, {
            strictNoUnsafeClicks,
            hasExplicitPager
          });
          if (nextHref && nextHref !== location.href && !seenPageUrls.has(nextHref)) {
            console.log("Falling back to direct URL navigation: " + nextHref);
            markExpectedNavigation({ mode: navigationMode, url: nextHref, reason: "pagination_direct_navigation" });
            // State was already saved at "beforeNavigate" checkpoint — auto-resume will continue
            window.location.assign(nextHref);
            // Return true to signal we're navigating (JS context will be destroyed)
            return true;
          }
          return false;
        };

        if (!action.success) {
          // Click-based pagination failed — try direct URL navigation
          if (tryDirectNavigation()) {
            // Page is navigating — return what we have; auto-resume picks up on new page
            await sleep(30000); // keep alive until page unloads
            return { records: allRecords, steps, seenPageSignatures, seenPageUrls, navigated: true };
          }
          clearExpectedNavigation(navigationMode);
          break;
        }

        if (action.target) {
          const rawActionHref = (action.target.getAttribute?.("href") || "").trim();
          const actionHref =
            rawActionHref && !isBadPaginationHref(rawActionHref)
              ? absolutizeUrl(rawActionHref, location.href)
              : null;
          const actionTargetId = action.target.id || action.target.className || action.target.tagName;
          
          if (
            actionHref && actionHref === lastActionHref ||
            (lastActionTargetId === actionTargetId && lastActionSignature === beforeSignature)
          ) {
            console.log("Repeated action pattern detected. Stopping pagination to prevent loop.");
            break;
          }
          lastActionHref = actionHref;
          lastActionSignature = beforeSignature;
          lastActionTargetId = actionTargetId;
        }

        const transition = await waitForPaginationTransition({
          getContainer: () => resolveElementReference(containerSelector, document, containerResolveOpts),
          getPagerScope: () => getPaginationScope({
            rootDoc: document,
            resultsContainer: resolveElementReference(containerSelector, document, containerResolveOpts),
            pagerContainerSelector: pagerSelector
          }),
          itemSelector,
          beforeUrl,
          beforeActiveText,
          beforeSignature,
          timeoutMs: 25000
        });

        if (!transition.changed) {
          failedTransitions++;
          if (failedTransitions >= 2) {
            // Transition failed twice — try direct URL navigation as last resort
            if (tryDirectNavigation()) {
              await sleep(30000);
              return { records: allRecords, steps, seenPageSignatures, seenPageUrls, navigated: true };
            }
            clearExpectedNavigation(navigationMode);
            break;
          }
        } else {
          failedTransitions = 0;
          clearExpectedNavigation(navigationMode);
        }

        steps += 1;
      }

      clearExpectedNavigation(navigationMode);
      return {
        records: allRecords,
        steps,
        seenPageSignatures,
        seenPageUrls
      };
    }

    function findNextCandidate(scope) {
      const root = scope || document;
      const model = detectPaginationModel({ pagerScope: root, container: lastRecordsContainer, itemSelector: null });
      return model.loadMoreEl || model.nextEl || findBestPaginationControl(root, "page_number", { currentPage: model.currentPage || 1 }) || null;
    }
    // ---------- Guided: select locations (no filters) ----------


    // ---------- Fetch-based pagination (no clicks, no reload) ----------

    async function fetchHtmlDocument(url) {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(`Fetch failed ${res.status} for ${url}`);
      const html = await res.text();
      return new DOMParser().parseFromString(html, "text/html");
    }

    async function scrapeAllPagesByFetching({
      filterLabel,
      seenKeys,
      containerSelector,
      itemSelector,
      maxPages,
      startAtPage = 1,
      pagerSelector = null,
      startUrl = ""
    }) {
      const allRecords = [];
      const limit = maxPages || 200;

      const normalizedStartUrl =
        (typeof normalizeUrl === "function"
          ? normalizeUrl(startUrl || "", window.location.href)
          : "") || window.location.href;

      let currentUrl = normalizedStartUrl;
      let doc = document;
      if (normalizedStartUrl !== window.location.href) {
        doc = await fetchHtmlDocument(normalizedStartUrl);
      }

      for (let page = 1; page < startAtPage; page++) {
        const nextUrl = findNextPageHrefInDoc(doc, currentUrl, pagerSelector, containerSelector);
        if (!nextUrl || nextUrl === currentUrl) return allRecords;
        currentUrl = nextUrl;
        doc = await fetchHtmlDocument(currentUrl);
        await sleep(250);
      }

      for (let page = startAtPage; page <= limit; page++) {
        currentScrapeRecordsRef = allRecords;
        await checkPause();
        updateStatusOverlay(
          Math.min(99, (page / limit) * 100),
          `Scraping… page ${page}`,
          `URL: ${currentUrl}`
        );

        const newRecs = collectRecordsForPage(filterLabel, seenKeys, containerSelector, itemSelector, doc, {
          allowManualFallback: true
        });

        // Set source_url to the page we fetched (very important)
        for (const r of newRecs) r.source_url = currentUrl;

        allRecords.push(...newRecs);

        const nextUrl = findNextPageHrefInDoc(doc, currentUrl, pagerSelector, containerSelector);
        if (!nextUrl) {
          log("No next page link found. Stopping.");
          break;
        }

        // Prevent infinite loops if "next" returns same URL
        if (nextUrl === currentUrl) {
          log("Next URL equals current URL. Stopping.");
          break;
        }

        // Fetch next page HTML instead of clicking
        currentUrl = nextUrl;
        doc = await fetchHtmlDocument(currentUrl);

        await sleep(250); // small polite delay
      }

      return allRecords;
    }

    async function runGuidedSelectLocations(recordsContainerSelector, itemSelector, paginationSelector) {
      const seenKeys = new Set();

      updateStatusOverlay(0, "Starting scraping…", "Fetching pages without clicking pagination.");

      const records = await scrapeAllPagesByFetching({
        filterLabel: "",
        seenKeys,
        containerSelector: recordsContainerSelector,
        itemSelector,
        maxPages: 200,
        pagerSelector: paginationSelector
      });

      const finalCount =
        typeof cleanAndDedupeRecords === "function"
          ? cleanAndDedupeRecords(records).length
          : records.length;
      updateStatusOverlay(100, "Scraping finished.", `Total locations: ${finalCount}`);

      return records;
    }
    // ---------- Shared heuristics for state-links parsing ----------

    function isLikelyLocationRecord(rec) {
      if (!rec) return false;

      const rawText = rec.raw_text || "";
      const raw = rawText.toLowerCase();
      const hasPhone = !!rec.phone;
      const hasAddress = !!rec.address;
      const hasCityState = hasCityStateSignal(rawText);
      const hasMeaningfulName = !!(rec.name && rec.name.trim().length >= 3);

      if (!hasMeaningfulName) return false;
      if (/(learn more|view details|book now|get directions|schedule appointment)/i.test(raw) && !hasPhone && !hasAddress && !hasCityState) {
        return false;
      }

      return hasPhone || hasAddress || hasCityState;
    }

    // ---------- Patch 3: state-count helpers ----------

    function extractExpectedCountFromText(text) {
      const m = String(text || "").match(/\((\d{1,5})\)\s*$/);
      return m ? Number(m[1]) : null;
    }

    function cleanStateLabel(text) {
      return String(text || "").replace(/\(\d{1,5}\)\s*$/, "").trim();
    }

    function collectSiblingStateLinksFromPickedAnchor(pickedAnchor) {
      if (!pickedAnchor) return [];
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      const pickedHref = new URL(pickedAnchor.href, location.href).href;

      const siblingCandidates = anchors.filter((a) => {
        const href = a.href ? new URL(a.href, location.href).href : "";
        if (!href) return false;
        if (a.closest("header, footer, nav")) return false;

        const txt = cleanInlineWhitespace(a.innerText || a.textContent || "");
        if (!txt) return false;

        // keep same visual cluster / similar URL depth
      return hasLetter(txt);
      });

      const pickedPathParts = new URL(pickedHref).pathname.split("/").filter(Boolean).length;

      return siblingCandidates
        .map((a) => {
          const href = new URL(a.href, location.href).href;
          const txt = cleanInlineWhitespace(a.innerText || a.textContent || "");
          const url = new URL(href);
          const depth = url.pathname.split("/").filter(Boolean).length;
          const expectedCount = extractExpectedCountFromText(txt);
          const name = cleanStateLabel(txt);

          return {
            name,
            href,
            expectedCount,
            depth,
            isPicked: href === pickedHref,
            label: name || href,
            url: href
          };
        })
        .filter((x) => Math.abs(x.depth - pickedPathParts) <= 1)
        .filter((x) => x.name && !looksLikeJunkName(x.name))
        .filter((x, i, arr) => arr.findIndex((y) => y.href === x.href) === i);
    }

    function buildStateCountMessage(stateName, expectedCount, actualCount) {
      if (!expectedCount) return `${stateName}: scraped ${actualCount}`;
      if (expectedCount === actualCount) return `${stateName}: matched expected ${expectedCount}`;
      if (actualCount < expectedCount) return `${stateName}: scraped ${actualCount}/${expectedCount} (undercount)`;
      return `${stateName}: scraped ${actualCount}/${expectedCount} (overcount trimmed/needs review)`;
    }

    function shouldForceDomFallback(expectedCount, currentCount, foundInnerLinks, foundCards) {
      if (!expectedCount) return !foundInnerLinks && !foundCards;
      if (currentCount === 0) return true;
      if (currentCount < expectedCount && !foundInnerLinks) return true;
      if (currentCount < Math.max(1, Math.floor(expectedCount * 0.65))) return true;
      return false;
    }

    function getSyncedStatusCount(records, fallbackCount) {
      try {
        if (Array.isArray(records)) {
          if (typeof cleanAndDedupeRecords === "function") {
            return cleanAndDedupeRecords(records).length;
          }
          return records.length;
        }
      } catch (e) {}
      return Number(fallbackCount) || 0;
    }

    // ---------- End Patch 3 ----------

    function extractRecordsHeuristicFromDoc(doc, filterLabel, seenKeys) {
      const results = [];
      const body = doc.body || doc.documentElement;
      if (!body) return results;

      function addRecordFromElement(el) {
        let rec = parseRecordFromElement(el);
        if (!rec) {
          rec = parseOneLineLocationText(el.innerText || el.textContent || "", doc.URL || window.location.href);
        }
        if (!rec) return;
        if (!isLikelyLocationRecord(rec)) return;
        if (filterLabel && !rec.state) rec.state = filterLabel;
        const key = recordKey(rec);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          results.push(rec);
        }
      }

      const CLASS_HINT =
        /(location|locations|office|clinic|practice|store|center|centre|result|listing|card|item)/i;

      if (stateLinksCardPattern && stateLinksCardPattern.tag) {
        try {
          const pat = stateLinksCardPattern;
          const tagName = (pat.tag || "DIV").toLowerCase();
          const patternClasses = Array.from(pat.classes || []);
          const classSet = new Set(patternClasses);
          const candidates = Array.from(body.querySelectorAll(tagName));

          const matched = candidates.filter((el) => {
            let score = 0;
            const cls = Array.from(el.classList || []);
            if (patternClasses.length && cls.some((c) => classSet.has(c))) score += 6;
            if (pat.fingerprint) score += Math.max(0, scoreElementAgainstFingerprint(el, pat.fingerprint));
            score += Math.max(0, locationLikeScore(el)) * 2;
            if (parseManualRecordFromElement(el)) score += 10;
            return score >= 8;
          });

          matched.forEach(addRecordFromElement);
        } catch (e) {
          log(`state-links: user card pattern skipped (${e?.message || "unknown"})`);
        }
      }

      try {
        const repeatedItems = discoverRepeatingCards(body);
        if (repeatedItems && repeatedItems.length >= 2) {
          filterNestedCandidateElements(repeatedItems).forEach(addRecordFromElement);
        }
      } catch (e) {
        log(`state-links: repeated-card discovery skipped (${e?.message || "unknown"})`);
      }

      const classCardSet = new Set();
      Array.from(body.querySelectorAll("div, li, article, section"))
        .filter((el) => !isJunkContainer(el))
        .forEach((el) => {
          const cls = (el.className || "").toString();
          if (CLASS_HINT.test(cls)) {
            const txt = getElementText(el, { allowHiddenTextFallback: true }).trim();
            if (txt.length > 20) {
              classCardSet.add(el);
            }
          }
        });
      classCardSet.forEach(addRecordFromElement);

      const anchorCardSet = new Set();
      Array.from(body.querySelectorAll("a[href]")).slice(0, 1800).forEach((el) => {
        if (el.closest("header, footer, nav")) return;
        if (isJunkContainer(el)) return;
        const text = getElementText(el, { allowHiddenTextFallback: true });
        if (!text || text.length < 24 || text.length > 900) return;
        const parsed = parseManualRecordFromElement(el);
        const score = (parsed ? 6 : 0) + Math.max(0, locationLikeScore(el));
        if (score >= 4) {
          anchorCardSet.add(el);
        }
      });
      anchorCardSet.forEach(addRecordFromElement);

      if (results.length < 2) {
        const genericCandidates = [];
        const elements = Array.from(body.querySelectorAll("a[href], li, article, section, div"))
          .filter((el) => !isJunkContainer(el))
          .slice(0, 2500);

        for (const el of elements) {
          if (el.closest("header, footer, nav")) continue;
          const text = getElementText(el, { allowHiddenTextFallback: true });
          if (text.length < 18 || text.length > 900) continue;

          const manual = parseManualRecordFromElement(el);
          const score = (manual ? 8 : 0) + Math.max(0, locationLikeScore(el));
          if (!manual && score < 3) continue;

          const childParseable = Array.from(el.children || []).some((child) => {
            const childText = getElementText(child, { allowHiddenTextFallback: true });
            if (!childText || childText.length < 10 || childText.length >= text.length) return false;
            return !!parseManualRecordFromElement(child) || Math.max(0, locationLikeScore(child)) >= 3;
          });
          if (childParseable) continue;

          genericCandidates.push({
            el,
            score: score + Math.min(8, Math.floor(text.length / 80))
          });
        }

        genericCandidates
          .sort((a, b) => (b.score || 0) - (a.score || 0))
          .slice(0, 250)
          .forEach(({ el }) => addRecordFromElement(el));
      }

      const allEls = Array.from(body.querySelectorAll("*"));
      const phoneEls = allEls.filter((el) => {
        const text = getElementText(el, { allowHiddenTextFallback: true });
        if (PHONE_REGEX.test(text)) return true;
        if (el.querySelector && el.querySelector("a[href^='tel:']")) return true;
        return false;
      });

      const phoneCardSet = new Set();

      phoneEls.forEach((el) => {
        let node = el;
        let depth = 0;

        while (node && node !== body && depth < 6) {
          if (classCardSet.has(node)) {
            phoneCardSet.add(node);
            break;
          }
          const tag = node.tagName;
          const cls = (node.className || "").toString().toLowerCase();
          if (tag === "LI" || tag === "ARTICLE" || CLASS_HINT.test(cls)) {
            phoneCardSet.add(node);
            break;
          }
          node = node.parentElement;
          depth++;
        }

        if (!phoneCardSet.has(node)) {
          node = el.parentElement;
          depth = 0;
          while (node && node !== body && depth < 4) {
            if (/^(DIV|SECTION|ARTICLE|LI)$/.test(node.tagName)) {
              phoneCardSet.add(node);
              break;
            }
            node = node.parentElement;
            depth++;
          }
        }
      });

      phoneCardSet.forEach(addRecordFromElement);

      const containerCandidates = Array.from(
        body.querySelectorAll("table, ul, ol, div, section, article")
      );

      let best = null;
      let bestScore = -1;

      for (const el of containerCandidates) {
        const children = Array.from(el.children).filter(
          (ch) => getElementText(ch, { allowHiddenTextFallback: true }).length > 0
        );

        let score = 0;

        if (children.length) {
          for (const ch of children) {
            const text = getElementText(ch, { allowHiddenTextFallback: true });
            if (PHONE_REGEX.test(text)) score += 2;
            if (ADDRESS_HINT_REGEX.test(text)) score += 1;
            if (hasCityStateSignal(text)) score += 1;
            if (parseManualRecordFromElement(ch)) score += 4;
          }
        } else {
          const text = getElementText(el, { allowHiddenTextFallback: true });
          if (PHONE_REGEX.test(text)) score += 1;
          if (ADDRESS_HINT_REGEX.test(text)) score += 0.5;
        }

        if (score > bestScore) {
          bestScore = score;
          best = el;
        }
      }

      if (best && bestScore > 0) {
        const children = Array.from(best.children).filter(
          (ch) => getElementText(ch, { allowHiddenTextFallback: true }).length > 0
        );

        if (children.length >= 2) {
          children.forEach(addRecordFromElement);
        } else {
          addRecordFromElement(best);
        }
      }

      if (!results.length) {
        const rec = parseRecordFromElement(body);
        if (rec && (rec.address || hasCityStateSignal(rec.raw_text || ""))) {
          if (filterLabel && !rec.state) rec.state = filterLabel;
          const key = recordKey(rec);
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            results.push(rec);
          }
        }
      }

      return results;
    }

