// Extracted: State-links helpers (multi-step wizard + fetch)
// State link collection, automatic/manual setup, and scraping pipeline.

    function buildCardPattern(el) {
      if (!el) return null;
      const cardRoot =
        (el.closest &&
          el.closest("tr, article, li, [data-location], .location, .store, .office, .card")) ||
        el;
      return {
        tag: cardRoot.tagName,
        classes: Array.from(cardRoot.classList || []).filter(isStableClass).slice(0, 6),
        fingerprint: getElementFingerprint(cardRoot),
        itemSelector: buildStableItemSelector(cardRoot),
        minTextLength: getElementText(cardRoot, { allowHiddenTextFallback: true }).length || 0
      };
    }

    function buildLinkPattern(el) {
      if (!el) return null;
      const linkRoot =
        (el.closest &&
          el.closest(
            "a[href], [role='link'], button, [onclick], [data-href], [data-url], [data-link], [data-target-url], [data-redirect]"
          )) ||
        el;
      return {
        tag: linkRoot.tagName,
        classes: Array.from(linkRoot.classList || []).filter(isStableClass).slice(0, 6),
        fingerprint: getElementFingerprint(linkRoot)
      };
    }

    function isBadNavText(text) {
      const t = (text || "").toLowerCase().trim();
      if (!t) return false;

      // Use word-boundary tests (\b) for terms that are common substrings of
      // real place names ("map" → Birmingham, "contact" → Contact NM,
      // "press" → Preston, "search" → no real cities but was safe as-is).
      // Whole-string / prefix tests are kept where the substring is unambiguous.
      const WB = (word) => new RegExp("\\b" + word + "\\b", "i").test(t);

      // Exact-inclusion terms safe to use as substrings
      if (t.includes("privacy") || t.includes("terms of") || t.includes("login") ||
          t.includes("sign in") || t.includes("signin") || t.includes("register") ||
          t.includes("facebook") || t.includes("twitter") || t.includes("linkedin") ||
          t.includes("instagram") || t.includes("youtube") || t.includes("tiktok") ||
          t.includes("accessibility") || t.includes("sitemap") || t.includes("cookie")) {
        return true;
      }

      // Word-boundary tests for terms that are substrings of real place names
      if (WB("faq") || WB("careers") || WB("jobs") || WB("news") ||
          WB("blog") || WB("press") || WB("help") || WB("support") ||
          WB("about") || WB("contact") || WB("search")) {
        // But allow compound geographic terms like "near" + place, or "about X miles"
        // Accept if the whole label is clearly a place (geo-like after removing the word)
        const stripped = t.replace(/\b(faq|careers|jobs|news|blog|press|help|support|about|contact|search)\b/gi, "").trim();
        if (!stripped) return true; // pure bad-nav label
        // If what remains after stripping is a place label, keep it
        const remainingWords = stripped.split(/\s+/).filter(Boolean).length;
        if (remainingWords === 0) return true;
      }

      // Whole-phrase matches (safe, no place-name risk)
      if (/\b(nearby locations|store locator|find a location|find a store)\b/i.test(t)) return true;
      if (/\b(view map|show map)\b/i.test(t)) return true;
      if (/\b(cookie policy|cookie settings)\b/i.test(t)) return true;

      return false;
    }

    // =====================
    // GENERIC LINK HELPERS
    // =====================

    // Recognize "link-like" elements beyond <a>.
    // data-state/region/city/slug/path are common in React/Angular SPA directory pages
    // where JS handles navigation instead of standard href attributes.
    const LINKLIKE_SELECTOR = [
      "a[href]",
      "[role='link']",
      "button",
      "[onclick]",
      "[data-href]",
      "[data-url]",
      "[data-link]",
      "[data-target-url]",
      "[data-redirect]",
      "[data-state]",
      "[data-region]",
      "[data-city]",
      "[data-location]",
      "[data-slug]",
      "[data-path]"
    ].join(",");

    function getRawHrefFromElement(el) {
      if (!el) return "";

      // Prefer explicit href
      if (el.tagName === "A") {
        const href = el.getAttribute("href");
        if (href) return href;
      }

      // Common data-* URL-carrier patterns (href variants + SPA routing attributes)
      const dataAttrs = [
        "data-href", "data-url", "data-link", "data-target-url", "data-redirect",
        "data-path", "data-slug", "data-location", "data-city", "data-region", "data-state"
      ];
      for (const attr of dataAttrs) {
        const v = el.getAttribute(attr);
        if (v) {
          // Only use the value if it looks like a navigable path or URL.
          // Plain values like "California" or "active" are not URLs.
          if (/^https?:\/\//i.test(v) || v.startsWith("/") || v.startsWith("./") || v.startsWith("../")) {
            return v;
          }
        }
      }

      // Sometimes URL is stored in aria-label/title (rare, but happens)
      const maybe = (el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
      if (/^https?:\/\//i.test(maybe) || maybe.startsWith("/")) return maybe;

      return "";
    }

    function extractUrlFromOnclick(el) {
      if (!el) return "";

      const oc = (el.getAttribute("onclick") || "").trim();
      if (!oc) return "";

      const m =
        oc.match(/location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i) ||
        oc.match(/location\.assign\(\s*['"]([^'"]+)['"]\s*\)/i) ||
        oc.match(/window\.open\(\s*['"]([^'"]+)['"]/i);

      return m ? m[1] : "";
    }

    function getElementUrl(el) {
      if (!el) return "";

      const linkLike = el.closest ? el.closest(LINKLIKE_SELECTOR) : el;
      if (!linkLike) return "";

      let raw = getRawHrefFromElement(linkLike);
      if (!raw) raw = extractUrlFromOnclick(linkLike);
      if (!raw && linkLike.tagName === "A" && linkLike.href) raw = linkLike.href;

      return (raw || "").trim();
    }

    function normalizeUrl(url, base) {
      try {
        const u = new URL(url, base || window.location.href);

        // drop hash
        u.hash = "";

        // remove common tracking params
        const kill = [
          "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
          "gclid", "fbclid", "yclid", "msclkid"
        ];
        kill.forEach((k) => u.searchParams.delete(k));

        // trim trailing slash (but keep root "/")
        if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");

        return u.href;
      } catch (e) {
        return "";
      }
    }

    function isProbablySamePage(urlA, urlB) {
      try {
        const a = new URL(urlA, window.location.href);
        const b = new URL(urlB, window.location.href);
        a.hash = "";
        b.hash = "";
        return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
      } catch (e) {
        return false;
      }
    }

    function isBadHref(hrefAttr) {
      const h = (hrefAttr || "").trim();
      if (!h) return true;
      if (h === "#") return true;
      if (/^mailto:/i.test(h) || /^tel:/i.test(h) || /^javascript:/i.test(h)) return true;
      return false;
    }

    function looksTooGenericStateLabel(text) {
      const t = (text || "").trim().toLowerCase();
      if (!t) return true;

      if (
        /^(learn more|view details|details|more info|contact us|book now|get directions|directions|schedule|appointments?|call now|visit site)$/.test(t)
      ) {
        return true;
      }

      const words = t.split(/\s+/).filter(Boolean);
      if (words.length > 6) return true;

      return false;
    }

    function samePathDepth(urlA, urlB) {
      try {
        const a = new URL(urlA, window.location.href);
        const b = new URL(urlB, window.location.href);
        const da = a.pathname.split("/").filter(Boolean).length;
        const db = b.pathname.split("/").filter(Boolean).length;
        return da === db;
      } catch (e) {
        return false;
      }
    }

    function stripTrailingDirectoryCount(text) {
      return (text || "")
        .replace(/\s*\(\d+\)\s*$/g, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    function looksLikeGenericDirectoryActionText(text) {
      const t = stripTrailingDirectoryCount(text).toLowerCase();
      if (!t) return true;

      if (
        /^(office info|store info|location info|view details?|details|learn more|more info|get directions|directions|schedule|book( now| online)?|request appointment|appointments?|call( now)?|visit site|website|hours?|show map|map|contact us)$/.test(t)
      ) {
        return true;
      }

      if (
        t.length <= 48 &&
        /(office info|store info|location info|view details?|learn more|more info|get directions|schedule|appointment|book now|request appointment|call now|show map)/.test(t)
      ) {
        return true;
      }

      return false;
    }

    function looksLikeLocaleSwitcherText(text) {
      const t = (text || "").replace(/\s+/g, " ").trim();
      if (!t) return false;
      return /\b(?:english|spanish|espanol|french|francais|deutsch|german|portuguese|italian|nederlands|swedish|magyar|polski|cestina|turkish|russian|bokmal|catalan|japanese|chinese|arabic|korean|thai)\b/i.test(t);
    }

    function looksLikeDirectLocationSummaryText(text) {
      const t = (text || "").replace(/\s+/g, " ").trim();
      if (!t) return false;
      const wordCount = t.split(/\s+/).filter(Boolean).length;

      // Must have opening-hours signal AND address signal together — a label
      // like "New York (45 stores)" has a number but is clearly a directory link.
      const hoursSignal = /\b(?:opening soon|open(?: now)?|closed|closes at|opens at|mon|tue|wed|thu|fri|sat|sun)\b/i.test(t);
      // Require a real address street keyword, not just a digit or city name.
      const streetSignal = ADDRESS_HINT_REGEX.test(t);
      // Multi-field signals: phone + address combination, or very long summary blob.
      const hasPhone = PHONE_REGEX.test(t);

      // A true location-card summary needs at least 2 of: street address, phone,
      // hours — or be an unambiguously long location description.
      const fieldCount = (streetSignal ? 1 : 0) + (hasPhone ? 1 : 0) + (hoursSignal ? 1 : 0);
      if (fieldCount >= 2) return true;

      // Long blobs with city+state are likely inline location cards, not nav links.
      if (t.length >= 120 && hasCityStateSignal(t) && streetSignal) return true;

      // Directory-count suffixes are NOT a location signal ("California (45)" is a nav link).
      // Only treat it as direct if it also has a street address.
      if (streetSignal && wordCount >= 10) return true;

      return false;
    }

    function elementLooksLikeDirectLocationLink(el) {
      if (!el) return false;
      const text = getElementText(el, { allowHiddenTextFallback: true });
      if (looksLikeDirectLocationSummaryText(text)) return true;

      const parsed = parseManualRecordFromElement(el);
      if (parsed && (parsed.address || parsed.phone || hasCityStateSignal(parsed.raw_text || ""))) {
        return true;
      }

      return Math.max(0, locationLikeScore(el)) >= 4 && hasCityStateSignal(text || "");
    }

    function getUrlInfoForComparison(url, base) {
      try {
        const u = new URL(url, base || window.location.href);
        const pathname = (u.pathname || "/").replace(/\/+$/, "") || "/";
        return {
          url: u,
          origin: u.origin,
          pathname,
          segments: pathname.split("/").filter(Boolean)
        };
      } catch (e) {
        return null;
      }
    }

    function getUrlRelationship(baseUrl, candidateUrl) {
      const base = getUrlInfoForComparison(baseUrl, window.location.href);
      const candidate = getUrlInfoForComparison(candidateUrl, baseUrl || window.location.href);

      if (!base || !candidate) {
        return {
          sameOrigin: false,
          samePath: false,
          sameParent: false,
          isChildPath: false,
          isAncestorPath: false,
          depthDelta: 0,
          sharedPrefixCount: 0,
          baseDepth: 0,
          candidateDepth: 0,
          baseParentPath: "",
          candidateParentPath: "",
          baseTailStem: "",
          candidateTailStem: "",
          baseStemPath: "",
          candidateStemPath: "",
          fileToFolderTransition: false,
          candidateLooksDerivedFromBase: false
        };
      }

      const baseParentPath = base.pathname === "/"
        ? "/"
        : base.pathname.replace(/\/[^/]*$/, "") || "/";
      const candidateParentPath = candidate.pathname === "/"
        ? "/"
        : candidate.pathname.replace(/\/[^/]*$/, "") || "/";

      let sharedPrefixCount = 0;
      const max = Math.min(base.segments.length, candidate.segments.length);
      while (
        sharedPrefixCount < max &&
        base.segments[sharedPrefixCount] === candidate.segments[sharedPrefixCount]
      ) {
        sharedPrefixCount++;
      }

      const baseTailStem = ((base.segments[base.segments.length - 1] || "").replace(/\.[a-z0-9]+$/i, "")) || "";
      const candidateTailStem = ((candidate.segments[candidate.segments.length - 1] || "").replace(/\.[a-z0-9]+$/i, "")) || "";
      const baseStemPath = (base.pathname || "/").replace(/\.[a-z0-9]+$/i, "");
      const candidateStemPath = (candidate.pathname || "/").replace(/\.[a-z0-9]+$/i, "");

      const normalizedBaseStemPath = baseStemPath.replace(/\/+$/, "") || "/";
      const fileToFolderTransition =
        !!baseTailStem &&
        candidate.pathname !== base.pathname &&
        (
          candidate.pathname.startsWith(`${normalizedBaseStemPath}/`) ||
          candidate.pathname.includes(`/${baseTailStem}/`) ||
          (candidate.segments.length > 0 && candidate.segments[0] === baseTailStem)
        );

      const candidateLooksDerivedFromBase =
        !!baseTailStem &&
        !!candidateTailStem &&
        (
          candidateTailStem === baseTailStem ||
          candidateTailStem.startsWith(`${baseTailStem}-`) ||
          candidateTailStem.endsWith(`-${baseTailStem}`) ||
          candidateStemPath.includes(`/${baseTailStem}/`)
        );

      return {
        sameOrigin: base.origin === candidate.origin,
        samePath: base.pathname === candidate.pathname && base.url.search === candidate.url.search,
        sameParent: baseParentPath === candidateParentPath,
        isChildPath:
          candidate.pathname !== base.pathname &&
          candidate.pathname.startsWith(base.pathname === "/" ? "/" : `${base.pathname}/`),
        isAncestorPath:
          candidate.pathname !== base.pathname &&
          base.pathname.startsWith(candidate.pathname === "/" ? "/" : `${candidate.pathname}/`),
        depthDelta: candidate.segments.length - base.segments.length,
        sharedPrefixCount,
        baseDepth: base.segments.length,
        candidateDepth: candidate.segments.length,
        baseParentPath,
        candidateParentPath,
        baseTailStem,
        candidateTailStem,
        baseStemPath,
        candidateStemPath,
        fileToFolderTransition,
        candidateLooksDerivedFromBase
      };
    }

    const HCA_HOST_RE = /(^|\.)careers\.hcahealthcare\.com$/i;
    const HCA_STATE_PATH_RE = /^\/pages\/locations-us-[a-z0-9-]+$/i;
    const HCA_ROOT_PATH_RE = /^\/pages\/locations-us$/i;
    const HCA_FACILITY_PATH_RE = /^\/pages\/(?!locations-us(?:$|-))[a-z0-9-]+$/i;

    function getStateLinksUrlInfo(rawUrl, baseUrl) {
      const abs = normalizeUrl(rawUrl || "", baseUrl || window.location.href);
      if (!abs) return null;
      try {
        const u = new URL(abs, baseUrl || window.location.href);
        const path = (u.pathname || "/").replace(/\/+$/, "") || "/";
        const isHcaHost = HCA_HOST_RE.test(u.hostname || "");
        return {
          href: abs,
          host: u.hostname || "",
          path,
          isHcaHost,
          isHcaRoot: isHcaHost && HCA_ROOT_PATH_RE.test(path),
          isHcaState: isHcaHost && HCA_STATE_PATH_RE.test(path),
          isHcaFacility: isHcaHost && HCA_FACILITY_PATH_RE.test(path)
        };
      } catch (e) {
        return null;
      }
    }

    function isHcaLocationsRootUrl(rawUrl, baseUrl) {
      const info = getStateLinksUrlInfo(rawUrl, baseUrl);
      return !!(info && info.isHcaRoot);
    }

    function isHcaStateDirectoryUrl(rawUrl, baseUrl) {
      const info = getStateLinksUrlInfo(rawUrl, baseUrl);
      return !!(info && info.isHcaState);
    }

    function isHcaFacilityDetailUrl(rawUrl, baseUrl) {
      const info = getStateLinksUrlInfo(rawUrl, baseUrl);
      return !!(info && info.isHcaFacility);
    }

    function normalizeStateLinksConfig(cfg) {
      const base = Object.assign({}, cfg || {});
      base.states = normalizeStatesForScrape(base);
      base.sampleStateUrl =
        normalizeUrl(base.sampleStateUrl || "", window.location.href) ||
        (base.states[0] && base.states[0].url) ||
        "";
      base.sampleStateLabel =
        ((base.sampleStateLabel || "").trim()) ||
        ((base.states[0] && base.states[0].label) || base.sampleStateUrl || "");

      // State-links mode is now always recursive.
      base.hasInnerLinks = true;
      base.sampleInnerUrl = normalizeUrl(
        base.sampleInnerUrl || "",
        base.sampleStateUrl || window.location.href
      );
      base.sampleInnerLabel = ((base.sampleInnerLabel || "").trim()) || "";
      base.innerPatternsByDepth = Array.isArray(base.innerPatternsByDepth)
        ? base.innerPatternsByDepth.filter(Boolean)
        : [];
      if (!base.innerPatternsByDepth.length && base.innerPattern) {
        base.innerPatternsByDepth = [base.innerPattern];
      }
      const rawMaxDepth = base.maxDirectoryDepth;
      const parsedMaxDepth = Number(rawMaxDepth);
      const hasExplicitMaxDepth =
        rawMaxDepth !== null &&
        rawMaxDepth !== undefined &&
        rawMaxDepth !== "" &&
        Number.isFinite(parsedMaxDepth);
      const hasSampleInnerUrl = String(base.sampleInnerUrl || "").trim().length > 0;
      // Migration guard for older auto configs where null depth was serialized as 0.
      const looksAutoZeroDepthCompat =
        hasExplicitMaxDepth &&
        parsedMaxDepth === 0 &&
        !base.innerPattern &&
        (!base.innerPatternsByDepth || !base.innerPatternsByDepth.length) &&
        !hasSampleInnerUrl &&
        !base.cardPattern;
      if (hasExplicitMaxDepth && !looksAutoZeroDepthCompat) {
        base.maxDirectoryDepth = Math.max(0, Math.floor(parsedMaxDepth));
      } else if (base.innerPatternsByDepth.length) {
        base.maxDirectoryDepth = base.innerPatternsByDepth.length;
      } else {
        base.maxDirectoryDepth = null;
      }

      return base;
    }

    function ensureSampleInnerFirst(cfg, stateUrl, stateLabel, links) {
      const normalizedCfg = normalizeStateLinksConfig(cfg || {});
      const sampleStateUrl = normalizedCfg.sampleStateUrl || "";
      const sampleInnerUrl = normalizedCfg.sampleInnerUrl || "";
      const merged = [];
      const seen = new Set();

      function pushLink(link) {
        const abs = normalizeUrl(link?.url || "", stateUrl || window.location.href);
        if (!abs || seen.has(abs)) return;
        seen.add(abs);
        merged.push({
          label: ((link?.label || "").trim()) || abs,
          url: abs
        });
      }

      if (
        sampleInnerUrl &&
        sampleStateUrl &&
        isProbablySamePage(sampleStateUrl, stateUrl) &&
        !isProbablySamePage(sampleInnerUrl, stateUrl)
      ) {
        pushLink({
          label:
            normalizedCfg.sampleInnerLabel ||
            normalizedCfg.sampleStateLabel ||
            stateLabel ||
            sampleInnerUrl,
          url: sampleInnerUrl
        });
      }

      for (const link of Array.isArray(links) ? links : []) {
        pushLink(link);
      }

      return merged;
    }



    function collectStateLinksFromPage(clickedEl) {
      const seedUrlRaw = getElementUrl(clickedEl);
      const seedUrl = normalizeUrl(seedUrlRaw, window.location.href);
      const seedRoute = getStateLinksUrlInfo(seedUrl, window.location.href);
      const restrictToHcaStates = !!(seedRoute && (seedRoute.isHcaState || seedRoute.isHcaRoot));
      const seedText = ((getElementText(clickedEl, { allowHiddenTextFallback: true }) || clickedEl.getAttribute?.("aria-label") || "").trim());
      const seedLabel = stripTrailingDirectoryCount(seedText);
      const seedWordCount = seedLabel.split(/\s+/).filter(Boolean).length || 1;
      const seedHasCount = /\(\d+\)\s*$/.test(seedText);
      const linkRoot = clickedEl.closest ? clickedEl.closest(LINKLIKE_SELECTOR) || clickedEl : clickedEl;
      const preferredRoot = linkRoot.closest?.("main, [role='main']") || document.body;
      const hcaStateCardsScope = restrictToHcaStates
        ? document.querySelector(".stack-state-cards")
        : null;

      function isCandidateVisible(el) {
        if (!el) return false;
        if (el.ownerDocument !== document) return true;
        return isVisible(el);
      }

      function scoreCandidate(el) {
        const raw = getElementUrl(el);
        if (isBadHref(raw)) return 0;

        const abs = normalizeUrl(raw, window.location.href);
        if (!abs) return 0;
        if (!isCandidateVisible(el)) return 0;

        // Only exclude site-level chrome nav, not directory-specific <nav> elements
        const inSiteChrome = el.closest("header, footer") ||
          el.closest("nav[aria-label*='breadcrumb' i], nav[class*='breadcrumb' i]") ||
          el.closest("nav[aria-label*='menu' i], nav[class*='site-nav' i], nav[class*='main-nav' i]");
        if (inSiteChrome) return 0;

        if (elementLooksLikeDirectLocationLink(el)) return 0;

        if (restrictToHcaStates) {
          if (!isHcaStateDirectoryUrl(abs, window.location.href)) return 0;
          if (hcaStateCardsScope && !hcaStateCardsScope.contains(el)) return 0;
        }

        const text = ((getElementText(el, { allowHiddenTextFallback: true }) || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim());
        if (!text) return 0;
        if (isBadNavText(text)) return 0;
        if (looksTooGenericStateLabel(text)) return 0;
        if (looksLikeGenericDirectoryActionText(text)) return 0;
        if (looksLikeLocaleSwitcherText(text)) return 0;

        const label = stripTrailingDirectoryCount(text);
        const wordCount = label.split(/\s+/).filter(Boolean).length || 1;
        if (wordCount > 7) return 0;

        let score = 0;
        if (textLooksGeoLike(label)) score += 5;
        if (/\(\d+\)\s*$/.test(text)) score += 3;
        if (seedHasCount && /\(\d+\)\s*$/.test(text)) score += 3;
        if (Math.abs(wordCount - seedWordCount) <= 2) score += 2;
        if (Math.abs(label.length - seedLabel.length) <= 26) score += 1;
        if ((el.tagName || "") === (linkRoot.tagName || "")) score += 2;
        if (restrictToHcaStates && hcaStateCardsScope && hcaStateCardsScope.contains(el)) {
          score += 8;
        }

        const sharedClasses = Array.from(linkRoot.classList || []).filter((cls) => el.classList?.contains(cls)).length;
        if (sharedClasses) score += Math.min(4, 1 + sharedClasses);

        if (seedUrl) {
          const rel = getUrlRelationship(seedUrl, abs);
          if (!rel.sameOrigin || rel.samePath || rel.isAncestorPath) return 0;
          if (rel.sameParent && rel.depthDelta === 0) score += 5;
          else if (rel.sharedPrefixCount >= Math.max(1, rel.baseDepth - 1)) score += 4;
          else if (rel.candidateLooksDerivedFromBase || rel.fileToFolderTransition) score += 3;
          else if (rel.sameOrigin) score += 1;
        }

        // Gap 9: URL-structure alone is sufficient for hierarchical sites
        // (e.g. /stores/region-10, /locations/district-4) where the label is a
        // numeric or coded region name that doesn't trigger textLooksGeoLike.
        // If the link is clearly a sibling of the seed and shares structural signals
        // (same tag, same parent, same depth) lower the bar to 4.
        const isClearSibling = seedUrl && (() => {
          try {
            const rel = getUrlRelationship(seedUrl, abs);
            return rel.sameParent && rel.depthDelta === 0;
          } catch (_) { return false; }
        })();
        const minScore = isClearSibling ? 4 : 6;

        return score >= minScore ? score : 0;
      }

      function collectScoped(scope) {
        const links = Array.from(scope.querySelectorAll(LINKLIKE_SELECTOR));
        const scored = links
          .map((el, idx) => ({ el, idx, score: scoreCandidate(el) }))
          .filter((item) => item.score > 0);

        const topScores = scored
          .map((item) => item.score)
          .sort((a, b) => b - a)
          .slice(0, 12)
          .reduce((sum, value) => sum + value, 0);

        const scopeScore = topScores + Math.min(24, scored.length * 3) - Math.max(0, links.length - 120) * 0.1;
        return { scored, scopeScore };
      }

      let best = { scored: [], scopeScore: -Infinity };
      if (restrictToHcaStates && hcaStateCardsScope) {
        const scoped = collectScoped(hcaStateCardsScope);
        if (scoped.scored.length) {
          best = scoped;
        }
      }
      let node = linkRoot;
      let depth = 0;
      while (node && node !== preferredRoot.parentElement && depth < 8) {
        const current = collectScoped(node);
        if (current.scored.length >= 2 && current.scopeScore > best.scopeScore) {
          best = current;
        }
        if (node === preferredRoot) break;
        node = node.parentElement;
        depth += 1;
      }

      if (best.scored.length < 2) {
        const preferred = collectScoped(preferredRoot);
        if (preferred.scored.length > best.scored.length || preferred.scopeScore > best.scopeScore) {
          best = preferred;
        }
      }

      const seen = new Set();
      const states = [];

      function pushState(label, url) {
        const abs = normalizeUrl(url, window.location.href);
        if (!abs || seen.has(abs)) return;
        if (restrictToHcaStates && !isHcaStateDirectoryUrl(abs, window.location.href)) return;
        seen.add(abs);
        const expectedCount = extractExpectedCountFromText(label || "");
        const cleanLabel = cleanStateLabel(label || abs);
        states.push({
          name: cleanLabel || abs,
          label: cleanLabel || abs,
          href: abs,
          url: abs,
          expectedCount
        });
      }

      if (seedUrl) {
        pushState(seedText || seedUrl, seedUrl);
      }

      best.scored
        .sort((a, b) => a.idx - b.idx)
        .forEach(({ el }) => {
          const raw = getElementUrl(el);
          if (isBadHref(raw)) return;
          const label = ((getElementText(el, { allowHiddenTextFallback: true }) || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim()) || raw;
          pushState(label, raw);
        });

      return states;
    }

    async function confirmCollectedStateLinks(states) {
      const total = (states || []).length;
      const sample = (states || [])
        .slice(0, 8)
        .map((s, i) => `${i + 1}. ${(s.label || "").slice(0, 48)}`)
        .join("\n");
      const more = total > 8 ? `\n+ ${total - 8} more…` : "";

      return await customConfirm(
        `${sample}${more}`,
        {
          eyebrow: "Links found",
          title: `${total} links identified`,
          okText: "Looks good — continue",
          cancelText: "Pick a different link"
        }
      );
    }

    async function fetchTextWithCredentials(url) {
      try {
        const res = await fetch(url, { credentials: "include" });
        if (!res.ok) {
          log(`state-links fetch HTTP ${res.status} for ${url}`);
          return null;
        }
        return await res.text();
      } catch (e) {
      safeConsoleError("[LocationScraper] fetch failed for", url, e);
        return null;
      }
    }

    function findInnerLinksInStateDoc(doc, pattern, stateUrl) {
      const results = [];
      const body = doc.body || doc.documentElement;
      if (!body) return results;
      const stateRoute = getStateLinksUrlInfo(stateUrl, stateUrl);
      if (stateRoute && stateRoute.isHcaFacility) {
        // HCA facility pages are terminal detail pages; do not recurse into nav links.
        return results;
      }

      const tagName = (pattern && pattern.tag) ? pattern.tag.toLowerCase() : null;
      const classes = new Set(pattern && pattern.classes ? pattern.classes : []);
      const scopedCandidates = [];
      const seenCandidateEls = new Set();

      function pushScopeCandidates(scopeEl, scopeType) {
        if (!scopeEl) return;
        const nodes = Array.from(scopeEl.querySelectorAll(LINKLIKE_SELECTOR));
        for (const node of nodes) {
          if (seenCandidateEls.has(node)) continue;
          seenCandidateEls.add(node);
          scopedCandidates.push({ el: node, scopeType });
        }
      }

      const hcaFacilityScope = body.querySelector(".stack-facility-cards");
      const hcaStateScope = body.querySelector(".stack-state-cards");

      if (stateRoute && stateRoute.isHcaState && hcaFacilityScope) {
        pushScopeCandidates(hcaFacilityScope, "hca_facility_scope");
      } else if (stateRoute && stateRoute.isHcaRoot && hcaStateScope) {
        pushScopeCandidates(hcaStateScope, "hca_state_scope");
      }

      if (!scopedCandidates.length) {
        pushScopeCandidates(body, "global");
      }

      for (const candidate of scopedCandidates) {
        const el = candidate.el;
        const scopeType = candidate.scopeType || "global";

        // Gap 7: Don't skip <nav> unconditionally — many directory sites use
        // <nav class="directory-nav"> for their state/region index.  Only skip
        // global chrome nav (site header, site footer, breadcrumb).
        const inSiteChrome = el.closest("header, footer") ||
          el.closest("nav[aria-label*='breadcrumb' i], nav[class*='breadcrumb' i]") ||
          el.closest("nav[aria-label*='menu' i], nav[class*='site-nav' i], nav[class*='main-nav' i]");
        if (inSiteChrome) continue;

        const raw = getElementUrl(el);
        if (isBadHref(raw)) continue;

        const absUrl = normalizeUrl(raw, stateUrl);
        if (!absUrl || isProbablySamePage(absUrl, stateUrl)) continue;
        const candidateRoute = getStateLinksUrlInfo(absUrl, stateUrl);
        if (stateRoute && stateRoute.isHcaState) {
          if (!(candidateRoute && candidateRoute.isHcaFacility)) continue;
        } else if (stateRoute && stateRoute.isHcaRoot) {
          if (!(candidateRoute && candidateRoute.isHcaState)) continue;
        }

        const text = ((getElementText(el, { allowHiddenTextFallback: true }) || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim());
        if (!text) continue;
        if (isBadNavText(text)) continue;
        if (looksLikeGenericDirectoryActionText(text)) continue;
        if (looksLikeLocaleSwitcherText(text)) continue;

        // Gap 5: Only skip when the element is CLEARLY a full location record
        // (has address + phone, or is a long location-summary blob).
        // Don't skip links to state/region index pages that merely *mention* a city.
        const rel = getUrlRelationship(stateUrl, absUrl);
        const isNavigationDepthLink = rel.isChildPath || rel.fileToFolderTransition ||
          (rel.depthDelta > 0 && rel.sharedPrefixCount >= Math.max(1, rel.baseDepth - 1));
        if (!isNavigationDepthLink) {
          // Only apply the direct-location filter to same-level/sibling links where
          // a location card could genuinely be mistaken for a directory nav link.
          if (elementLooksLikeDirectLocationLink(el)) continue;
        }

        if (!rel.sameOrigin || rel.samePath || rel.isAncestorPath) continue;

        let score = 0;
        let patternScore = 0;
        if (scopeType === "hca_facility_scope") {
          score += 7;
          patternScore += 2;
        } else if (scopeType === "hca_state_scope") {
          score += 6;
          patternScore += 2;
        }

        if (tagName && el.tagName.toLowerCase() === tagName) {
          score += 3;
          patternScore += 3;
        }

        if (classes.size) {
          const cls = Array.from(el.classList || []);
          const shared = cls.filter((c) => classes.has(c)).length;
          if (shared) {
            const add = 3 + Math.min(3, shared);
            score += add;
            patternScore += add;
          }
        }

        if (pattern && pattern.fingerprint) {
          const fpScore = Math.max(0, scoreElementAgainstFingerprint(el, pattern.fingerprint));
          if (fpScore > 0) {
            const add = Math.min(8, fpScore);
            score += add;
            patternScore += add;
          }
        }

        const geoLike = textLooksGeoLike(text);
        if (geoLike) score += 3;
        if (/\(\d+\)\s*$/.test(text)) score += 2;
        if (hasCityStateSignal(text)) score += 2;

        if (stateRoute && stateRoute.isHcaState && candidateRoute && candidateRoute.isHcaFacility) {
          score += 8;
          if (rel.sameParent && rel.depthDelta === 0) score += 3;
        } else if (rel.isChildPath || rel.fileToFolderTransition) {
          score += 5;
        } else if (
          rel.depthDelta > 0 &&
          rel.sharedPrefixCount >= Math.max(1, rel.baseDepth - 1)
        ) {
          score += 4;
        } else if (rel.candidateLooksDerivedFromBase) {
          score += 3;
        } else if (rel.sameParent && rel.depthDelta === 0) {
          if (patternScore >= 4 && geoLike) score += 2;
          else if (geoLike) score += 1;
          else score -= 5;
        } else if (rel.sharedPrefixCount >= Math.max(1, rel.baseDepth - 2)) {
          score += 2;
        } else {
          score -= 3;
        }

        if (!geoLike && patternScore === 0 && !hasCityStateSignal(text)) score -= 2;

        // Gap 6: Lower threshold for child-path links — URL structure alone is
        // strong enough evidence on hierarchical directory sites (Nike, Starbucks,
        // McDonalds, etc.) where labels are plain city/state names that don't
        // trigger the geo-like scorer.
        let threshold = patternScore >= 4 ? 4 : 6;
        if (isNavigationDepthLink) threshold = Math.min(threshold, 5);
        if (stateRoute && stateRoute.isHcaState) threshold = Math.min(threshold, 3);
        if (stateRoute && stateRoute.isHcaRoot) threshold = Math.min(threshold, 4);

        if (score >= threshold) {
          results.push({
            label: stripTrailingDirectoryCount(text) || text,
            url: absUrl,
            _score: score,
            _patternScore: patternScore
          });
        }
      }

      // Recovery pass: if strict scoring yields no links, run a relaxed URL-structure pass.
      if (!results.length) {
        for (const candidate of scopedCandidates) {
          const el = candidate.el;
          // Same selective nav exclusion as above
          const inSiteChrome = el.closest("header, footer") ||
            el.closest("nav[aria-label*='breadcrumb' i], nav[class*='breadcrumb' i]") ||
            el.closest("nav[aria-label*='menu' i], nav[class*='site-nav' i], nav[class*='main-nav' i]");
          if (inSiteChrome) continue;

          const raw = getElementUrl(el);
          if (isBadHref(raw)) continue;
          const absUrl = normalizeUrl(raw, stateUrl);
          if (!absUrl || isProbablySamePage(absUrl, stateUrl)) continue;

          const rel = getUrlRelationship(stateUrl, absUrl);
          if (!rel.sameOrigin || rel.samePath || rel.isAncestorPath) continue;

          const candidateRoute = getStateLinksUrlInfo(absUrl, stateUrl);
          if (stateRoute && stateRoute.isHcaState) {
            if (!(candidateRoute && candidateRoute.isHcaFacility)) continue;
          } else if (stateRoute && stateRoute.isHcaRoot) {
            if (!(candidateRoute && candidateRoute.isHcaState)) continue;
          }

          const text = ((getElementText(el, { allowHiddenTextFallback: true }) || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim());
          if (!text) continue;
          if (isBadNavText(text)) continue;
          if (looksLikeGenericDirectoryActionText(text)) continue;
          if (looksLikeLocaleSwitcherText(text)) continue;

          let relaxedScore = 0;
          if (rel.isChildPath || rel.fileToFolderTransition) relaxedScore += 3;
          if (rel.sameParent) relaxedScore += 2;
          if (rel.candidateLooksDerivedFromBase) relaxedScore += 2;
          if (textLooksGeoLike(text)) relaxedScore += 2;
          if (/\(\d+\)\s*$/.test(text)) relaxedScore += 1;
          if (hasCityStateSignal(text)) relaxedScore += 1;

          if (relaxedScore >= 3) {
            results.push({
              label: stripTrailingDirectoryCount(text) || text,
              url: absUrl,
              _score: relaxedScore,
              _patternScore: 0
            });
          }
        }
      }

      results.sort((a, b) => (b._score || 0) - (a._score || 0));

      const seen = new Set();
      return results.filter((x) => {
        if (!x.url || seen.has(x.url)) return false;
        seen.add(x.url);
        return true;
      }).map(({ _score, _patternScore, ...rest }) => rest);
    }

    function textLooksGeoLike(text) {
      const t = stripTrailingDirectoryCount(text);
      if (!t) return false;

      if (looksTooGenericStateLabel(t)) return false;
      if (looksLikeGenericDirectoryActionText(t)) return false;

      // Preserve Unicode letters so non-Latin geo names work:
      // München, São Paulo, Île-de-France, 北京, العراق, etc.
      const cleaned = t
        .replace(/[^\p{L}\p{M}'.&\-\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned) return false;

      // Only reject strings that are purely numeric (zip codes, IDs).
      // Mixed labels like "District 4" or "Route 66 region" are valid geo labels.
      const digitOnlyRun = /^\d+$/.test(cleaned.replace(/\s+/g, ""));
      if (digitOnlyRun) return false;

      // short geo-like labels are common for states/cities/regions
      const words = cleaned.split(/\s+/).filter(Boolean);
      if (words.length < 1 || words.length > 6) return false;
      if (words.some((word) => word.length > 24)) return false;

      // Need at least 2 Unicode letters total
      const letters = (cleaned.match(/\p{L}/gu) || []).length;
      if (letters < 2) return false;

      return true;
    }

    function scoreInnerLinksOnPage(doc, stateUrl, pattern) {
      const body = doc.body || doc.documentElement;
      if (!body) return { score: 0, links: [] };

      const links = findInnerLinksInStateDoc(doc, pattern || null, stateUrl);

      let score = 0;

      for (const link of links) {
        const label = (link.label || "").trim();
        const url = (link.url || "").trim();
        if (!label || !url) continue;

        if (textLooksGeoLike(label)) score += 2;

        try {
          const su = new URL(stateUrl, window.location.href);
          const lu = new URL(url, stateUrl);
          if (lu.origin === su.origin) score += 1;
          if (lu.pathname !== su.pathname) score += 1;
          if (lu.pathname.startsWith(su.pathname.replace(/\/+$/, ""))) score += 1;
        } catch (e) {}

        if (/\(\d+\)/.test(label)) score += 2;
      }

      // repeated links matter more than one stray link
      if (links.length >= 2) score += 4;
      if (links.length >= 4) score += 4;
      if (links.length >= 8) score += 4;

      return { score, links };
    }

    function scoreDirectLocationsOnPage(doc, filterLabel) {
      const seen = new Set();
      const recs = extractRecordsHeuristicFromDoc(doc, filterLabel, seen);

      let score = 0;

      for (const rec of recs) {
        if (rec.address) score += 2;
        if (rec.phone) score += 2;
        if (rec.name) score += 1;
      }

      if (recs.length >= 1) score += 3;
      if (recs.length >= 3) score += 4;
      if (recs.length >= 8) score += 4;

      return { score, records: recs };
    }

    function detectPageBranch(doc, pageUrl, stateLabel, innerPattern, options) {
      const opts = options || {};
      const allowInner = opts.allowInner !== false;
      const inner = allowInner
        ? scoreInnerLinksOnPage(doc, pageUrl, innerPattern)
        : { score: 0, links: [] };
      const direct = scoreDirectLocationsOnPage(doc, stateLabel);

      // Gap 6: lowered from 8 → 6 so pages with 2-3 clear directory links are
      // recognised as "inner" even when they lack geo-labelled count annotations.
      const hasInner = inner.score >= 6;
      const hasDirect = direct.score >= 8;

      let branch = "unknown";
      if (hasInner && hasDirect) branch = "both";
      else if (hasInner) branch = "inner";
      else if (hasDirect) branch = "direct";

      return {
        branch,
        innerLinks: inner.links,
        directRecords: direct.records,
        innerScore: inner.score,
        directScore: direct.score
      };
    }

    const STATE_LINKS_MAX_DEPTH = 8;
    const STATE_LINKS_MAX_TARGETS_PER_STATE = 1200;

    function normalizeStateLinksTarget(target, baseUrl) {
      const abs = normalizeUrl(target?.url || "", baseUrl || window.location.href);
      if (!abs) return null;

      return {
        label: ((target?.label || "").trim()) || abs,
        url: abs,
        depth: Math.max(0, Number(target?.depth) || 0),
        parentUrl: normalizeUrl(target?.parentUrl || "", baseUrl || window.location.href) || ""
      };
    }

    function dedupeStateLinksTargets(targets, baseUrl) {
      const seen = new Set();
      const finalTargets = [];

      for (const rawTarget of Array.isArray(targets) ? targets : []) {
        const target = normalizeStateLinksTarget(rawTarget, baseUrl);
        if (!target || seen.has(target.url)) continue;
        seen.add(target.url);
        finalTargets.push(target);
      }

      return finalTargets;
    }

    function pushStateLinksTarget(queue, knownUrls, target, baseUrl) {
      const normalizedTarget = normalizeStateLinksTarget(target, baseUrl);
      if (!normalizedTarget) return false;
      if (knownUrls.has(normalizedTarget.url)) return false;

      knownUrls.add(normalizedTarget.url);
      queue.push(normalizedTarget);
      return true;
    }

    function collectNestedStateLinkTargetsFromDoc(doc, pageUrl, stateLabel, currentTarget, cfg) {
      const target = normalizeStateLinksTarget(
        currentTarget || { url: pageUrl, label: stateLabel || pageUrl, depth: 0 },
        pageUrl
      ) || {
        label: stateLabel || pageUrl,
        url: normalizeUrl(pageUrl, window.location.href) || pageUrl,
        depth: 0,
        parentUrl: ""
      };

      const depthPatterns = Array.isArray(cfg?.innerPatternsByDepth)
        ? cfg.innerPatternsByDepth
        : [];
      const depthPattern =
        depthPatterns[target.depth] ||
        cfg?.innerPattern ||
        null;

      const inner = scoreInnerLinksOnPage(doc, pageUrl, depthPattern);
      const direct = scoreDirectLocationsOnPage(doc, stateLabel);
      const rawMaxDepth = cfg?.maxDirectoryDepth;
      const hasExplicitMaxDepth =
        rawMaxDepth !== null &&
        rawMaxDepth !== undefined &&
        rawMaxDepth !== "" &&
        Number.isFinite(Number(rawMaxDepth));
      const configuredMaxDepth = hasExplicitMaxDepth
        ? Math.max(0, Math.floor(Number(rawMaxDepth)))
        : STATE_LINKS_MAX_DEPTH;

      let allowFollow =
        Array.isArray(inner.links) &&
        inner.links.length > 0 &&
        target.depth < configuredMaxDepth;
      if (allowFollow) {
        const directCount = Array.isArray(direct.records) ? direct.records.length : 0;
        const innerCount = Array.isArray(inner.links) ? inner.links.length : 0;

        // Store-detail pages sometimes contain a few "nearby" links. Favor the direct record
        // unless the page clearly behaves like another directory layer.
        if (directCount === 1 && innerCount <= 3 && direct.score >= inner.score) {
          allowFollow = false;
        } else if (directCount > 0 && innerCount <= 2 && direct.score >= inner.score + 2) {
          allowFollow = false;
        }
      }

      const childTargets = allowFollow
        ? dedupeStateLinksTargets(
            (inner.links || []).map((link) => ({
              label: link.label || link.url,
              url: link.url,
              depth: target.depth + 1,
              parentUrl: pageUrl
            })),
            pageUrl
          ).filter((link) => !isProbablySamePage(link.url, pageUrl))
        : [];

      return {
        allowFollow,
        childTargets,
        innerScore: inner.score,
        directScore: direct.score,
        directRecords: Array.isArray(direct.records) ? direct.records : [],
        innerLinks: Array.isArray(inner.links) ? inner.links : []
      };
    }

    function ensureStateLinksRuntimeCollections(runtime) {
      if (!runtime) return;
      runtime.pendingTargets = dedupeStateLinksTargets(
        runtime.pendingTargets || [],
        runtime.currentStateUrl || window.location.href
      );
      runtime.visitedTargetUrls = Array.from(
        new Set(
          (runtime.visitedTargetUrls || [])
            .map((url) => normalizeUrl(url, runtime.currentStateUrl || window.location.href))
            .filter(Boolean)
        )
      );
      runtime.currentTargetDepth = Math.max(0, Number(runtime.currentTargetDepth) || 0);
    }

    function makeStateLinksConfigSnapshot(cfg) {
      const normalizedCfg = normalizeStateLinksConfig(cfg || {});
      return {
        states: Array.isArray(normalizedCfg.states) ? normalizedCfg.states : [],
        sampleStateUrl: normalizedCfg.sampleStateUrl || "",
        sampleStateLabel: normalizedCfg.sampleStateLabel || "",
        hasInnerLinks: !!normalizedCfg.hasInnerLinks,
        innerPattern: normalizedCfg.innerPattern || null,
        innerPatternsByDepth: Array.isArray(normalizedCfg.innerPatternsByDepth)
          ? normalizedCfg.innerPatternsByDepth
          : [],
        maxDirectoryDepth:
          normalizedCfg.maxDirectoryDepth !== null &&
          normalizedCfg.maxDirectoryDepth !== undefined &&
          normalizedCfg.maxDirectoryDepth !== "" &&
          Number.isFinite(Number(normalizedCfg.maxDirectoryDepth))
            ? Number(normalizedCfg.maxDirectoryDepth)
            : null,
        cardPattern: normalizedCfg.cardPattern || null,
        sampleInnerUrl: normalizedCfg.sampleInnerUrl || "",
        sampleInnerLabel: normalizedCfg.sampleInnerLabel || ""
      };
    }

    function normalizeStatesForScrape(cfg) {
      const rawStates = Array.isArray(cfg?.states) ? cfg.states : [];
      const seen = new Set();
      const finalStates = [];

      const sampleUrl = normalizeUrl(cfg?.sampleStateUrl || "", window.location.href);
      const sampleLabel = ((cfg?.sampleStateLabel || "").trim()) || sampleUrl;

      if (sampleUrl) {
        seen.add(sampleUrl);
        finalStates.push({
          name: sampleLabel || sampleUrl,
          label: sampleLabel || sampleUrl,
          href: sampleUrl,
          url: sampleUrl,
          expectedCount: extractExpectedCountFromText(sampleLabel || "")
        });
      }

      for (const st of rawStates) {
        const abs = normalizeUrl(st?.url || "", window.location.href);
        if (!abs || seen.has(abs)) continue;

        seen.add(abs);
        finalStates.push({
          name: cleanStateLabel(((st?.name || st?.label || "").trim()) || abs),
          label: cleanStateLabel(((st?.label || st?.name || "").trim()) || abs),
          href: abs,
          url: abs,
          expectedCount: Number.isFinite(st?.expectedCount)
            ? Number(st.expectedCount)
            : extractExpectedCountFromText(st?.label || st?.name || "")
        });
      }

      return finalStates;
    }

    // chrome.storage.local key for crash-safe runtime backup.
    // sessionStorage is wiped on tab crash, extension reload, or mobile eviction.
    // chrome.storage.local survives all of those.
    const STATE_LINKS_RUNTIME_BACKUP_KEY = "__ls_sl_runtime_backup";

    function saveStateLinksRuntime(runtime) {
      if (!runtime) return;
      try {
        runtime.updatedAt = Date.now();
        const serialized = JSON.stringify(runtime);
        sessionStorage.setItem(STATE_LINKS_RUNTIME_KEY, serialized);
        // Write a durable backup; failure is non-fatal.
        try {
          if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({ [STATE_LINKS_RUNTIME_BACKUP_KEY]: serialized }).catch(() => {});
          }
        } catch (_) { /* backup write failure is silently ignored */ }
      } catch (e) {
        log(`state-links runtime save skipped (${e?.message || "unknown"})`);
      }
    }

    function loadStateLinksRuntime() {
      try {
        const raw = sessionStorage.getItem(STATE_LINKS_RUNTIME_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.cfg && Array.isArray(parsed.cfg.states)) {
            ensureStateLinksRuntimeCollections(parsed);
            return parsed;
          }
        }
      } catch (e) { /* fall through to return null */ }
      return null;
    }

    // Async variant — checks chrome.storage.local backup when sessionStorage is empty.
    // Used only in resumeStateLinksWizardIfNeeded() where an await is safe.
    async function loadStateLinksRuntimeAsync() {
      const sync = loadStateLinksRuntime();
      if (sync) return sync;
      try {
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
          const result = await chrome.storage.local.get(STATE_LINKS_RUNTIME_BACKUP_KEY);
          const raw = result && result[STATE_LINKS_RUNTIME_BACKUP_KEY];
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.cfg && Array.isArray(parsed.cfg.states)) {
              ensureStateLinksRuntimeCollections(parsed);
              try { sessionStorage.setItem(STATE_LINKS_RUNTIME_KEY, raw); } catch (_) {}
              log("state-links: runtime restored from chrome.storage.local backup");
              return parsed;
            }
          }
        }
      } catch (_) { /* backup read failed */ }
      return null;
    }

    function clearStateLinksRuntime() {
      try { sessionStorage.removeItem(STATE_LINKS_RUNTIME_KEY); } catch (_) {}
      try {
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
          chrome.storage.local.remove(STATE_LINKS_RUNTIME_BACKUP_KEY).catch(() => {});
        }
      } catch (_) {}
    }

    function clearStateLinksArtifacts() {
      clearStateLinksRuntime();
      try {
        sessionStorage.removeItem(STATE_LINKS_CONFIG_KEY);
      } catch (e) { }
      clearStateLinksManualSetup();
    }

    function saveStateLinksManualSetup(setup) {
      if (!setup) return;
      try {
        setup.updatedAt = Date.now();
        sessionStorage.setItem(STATE_LINKS_MANUAL_SETUP_KEY, JSON.stringify(setup));
        if (String(setup.mode || "").toLowerCase() === "manual") {
          setSidebarModeHint("state_links");
        }
      } catch (e) {
        log(`state-links manual setup save skipped (${e?.message || "unknown"})`);
      }
    }

    function loadStateLinksManualSetup() {
      try {
        const raw = sessionStorage.getItem(STATE_LINKS_MANUAL_SETUP_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.mode !== "manual") return null;
        return parsed;
      } catch (e) {
        return null;
      }
    }

    function clearStateLinksManualSetup() {
      try {
        sessionStorage.removeItem(STATE_LINKS_MANUAL_SETUP_KEY);
      } catch (e) { }
    }

    function rebuildSeenKeysFromRecords(records) {
      const seen = new Set();
      for (const rec of records || []) {
        try {
          seen.add(recordKey(rec));
        } catch (e) { }
      }
      return seen;
    }

    function annotateRecordsForState(records, stateLabel, sourceUrl) {
      return (records || []).map((rec) => {
        const clone = Object.assign({}, rec || {});
        if (stateLabel && !clone.state) clone.state = stateLabel;
        if (sourceUrl) clone.source_url = sourceUrl;
        return clone;
      });
    }

    function getStateLinksRuntimePercent(runtime) {
      const states = Array.isArray(runtime?.cfg?.states) ? runtime.cfg.states : [];
      const totalStates = states.length || 1;
      const stateIndex = Math.max(0, Number(runtime?.stateIndex) || 0);
      let percent = (stateIndex / totalStates) * 100;

      const visitedTargets = Array.isArray(runtime?.visitedTargetUrls) ? runtime.visitedTargetUrls.length : 0;
      const pendingTargets = Array.isArray(runtime?.pendingTargets) ? runtime.pendingTargets.length : 0;

      if (visitedTargets || pendingTargets || runtime?.currentTargetUrl) {
        const totalTargetsForState = Math.max(1, visitedTargets + pendingTargets + 1);
        percent += (visitedTargets / totalTargetsForState) * (100 / totalStates);
      }

      if (Array.isArray(runtime?.innerLinks) && runtime.innerLinks.length) {
        percent +=
          ((Math.max(0, Number(runtime?.innerIndex) || 0)) / runtime.innerLinks.length) *
          (100 / totalStates);
      }

      return Math.max(0, Math.min(99, percent));
    }

    function getStateLinksCurrentTargetLabel(runtime) {
      if (!runtime) return "";
      if (runtime.currentTargetLabel) return runtime.currentTargetLabel;
      if (Array.isArray(runtime.pendingTargets) && runtime.pendingTargets[0]) {
        return runtime.pendingTargets[0].label || runtime.currentStateLabel || "";
      }
      if (Array.isArray(runtime.innerLinks) && runtime.innerLinks[runtime.innerIndex]) {
        return runtime.innerLinks[runtime.innerIndex].label || runtime.currentStateLabel || "";
      }
      return runtime.currentStateLabel || "";
    }

    function fetchedDocLikelyIncomplete(doc) {
      const body = doc && (doc.body || doc.documentElement);
      if (!body) return true;

      const text = normalize(getElementText(body, { forceTextContent: true, allowHiddenTextFallback: true }));
      const textLen = text.length;
      const scriptCount = doc.querySelectorAll ? doc.querySelectorAll("script").length : 0;

      // Use precise SPA app-shell selectors — avoid [id*='app']/[class*='app'] which
      // matches far too broadly (e.g. .apply-btn, .appointment, #app-banner on
      // server-rendered pages). Instead target known SPA root mount points.
      const appShell = docHasSpaMarkers(doc);

      let evidence = 0;
      if (PHONE_REGEX.test(text)) evidence += 2;
      if (ADDRESS_HINT_REGEX.test(text)) evidence += 2;
      if (hasCityStateSignal(text)) evidence += 2;
      if (doc.querySelector?.("a[href^='tel:'], address, .address, [class*='address']")) evidence += 3;
      if (doc.querySelector?.("main, [role='main'], article, section")) evidence += 1;
      // If there are ≥ 5 in-origin links, the page is probably server-rendered
      const linkCount = doc.querySelectorAll ? doc.querySelectorAll("a[href]").length : 0;
      if (linkCount >= 5) evidence += 3;

      if (textLen < 120 && (scriptCount >= 4 || appShell)) return true;
      if (textLen < 300 && evidence < 2 && (scriptCount >= 6 || appShell)) return true;
      return false;
    }

    // Returns true if the document contains a recognisable SPA root mount point.
    // Used as a stronger signal than fetchedDocLikelyIncomplete — it tolerates
    // pages that include large amounts of shared site navigation but whose actual
    // content area is a React/Vue/Angular container that renders client-side.
    function docHasSpaMarkers(doc) {
      if (!doc || typeof doc.querySelector !== "function") return false;
      return !!doc.querySelector(
        "#__next, #__nuxt, [data-reactroot], [ng-version], [data-v-app], " +
        "#app:empty, #root:empty, #react-root, #vue-app, " +
        // Nike-specific: the site uses a custom element with the "content-nav-bar"
        // pattern wrapping a mount-point.  These further-common SPA attribute
        // hints let us recognise client-rendered content regions without matching
        // every <div> with "app" in its class.
        "div[id^='Nike-']:empty, div[data-qa='store-list-container']:empty, " +
        "[data-testid='app-root'], [data-app-root], [data-react-app]"
      );
    }

    function scoreStateLinksCardCandidate(el, pattern) {
      if (!el) return -999;
      if (document === el.ownerDocument && !isVisible(el)) return -999;

      const txt = getElementText(el, { allowHiddenTextFallback: true }).trim();
      if (!txt || txt.length < 10) return -999;

      let score = Math.max(0, locationLikeScore(el)) * 5;
      if (parseManualRecordFromElement(el)) score += 18;
      else if (parseRecordFromElement(el)) score += 10;
      score += Math.min(8, txt.length / 120);

      if (pattern) {
        if (pattern.fingerprint) score += Math.max(0, scoreElementAgainstFingerprint(el, pattern.fingerprint));
        if (pattern.tag && (el.tagName || "").toLowerCase() === String(pattern.tag).toLowerCase()) score += 8;
        for (const cls of Array.from(pattern.classes || [])) {
          if (el.classList?.contains(cls)) score += 6;
        }
      }

      return score;
    }

    function deriveContainerFromRepeatedItems(items) {
      const rows = Array.isArray(items) ? items.filter(Boolean) : [];
      if (!rows.length) return null;
      const first = rows[0];
      const parent = first.parentElement;
      if (!parent) return null;
      const sameParent = rows.every((el) => el.parentElement === parent);
      if (!sameParent) return null;
      return {
        containerEl: parent,
        itemSelector: buildSharedItemSelector(first, parent) || first.tagName.toLowerCase()
      };
    }

    function inferStateLinksContainerFromDom(pattern) {
      const directRef = pattern && pattern.fingerprint
        ? resolveElementReference(pattern.fingerprint, document, {
            visibleOnly: true,
            selector: pattern.tag ? String(pattern.tag).toLowerCase() : "article, li, section, div, tr",
            minScore: 6,
            scoreFn: (el) => scoreStateLinksCardCandidate(el, pattern)
          })
        : null;

      if (directRef) {
        const best = findBestCardsContainerFromClick(directRef);
        if (best && best.containerEl) {
          const validation = validatePickedContainer(best.containerEl, best.itemSelector);
          if (validation.count >= 1) return best;
        }
      }

      let bestElement = null;
      let bestScore = -999;
      const selector = pattern && pattern.tag ? String(pattern.tag).toLowerCase() : "article, li, section, div, tr";
      let candidates = [];
      try {
        candidates = Array.from(document.querySelectorAll(selector));
      } catch (e) {
        candidates = Array.from(document.querySelectorAll("article, li, section, div, tr"));
      }

      for (const el of candidates.slice(0, 1200)) {
        const score = scoreStateLinksCardCandidate(el, pattern);
        if (score > bestScore) {
          bestScore = score;
          bestElement = el;
        }
      }

      if (bestElement) {
        const best = findBestCardsContainerFromClick(bestElement);
        if (best && best.containerEl) {
          const validation = validatePickedContainer(best.containerEl, best.itemSelector);
          if (validation.count >= 1) return best;
        }
      }

      const discovered = discoverRepeatingCards(document.body);
      if (discovered && discovered.length >= 2) {
        const derived = deriveContainerFromRepeatedItems(discovered);
        if (derived && derived.containerEl) {
          const validation = validatePickedContainer(derived.containerEl, derived.itemSelector);
          if (validation.count >= 1) return derived;
        }
      }

      return null;
    }

    async function waitForStateLinksLiveContainer(pattern, stateLabel) {
      const started = Date.now();
      let best = null;
      let tick = 0;
      while (Date.now() - started < 12000) {
        await checkPause();
        best = inferStateLinksContainerFromDom(pattern);
        if (best && best.containerEl) return best;

        const quickRecords = extractRecordsHeuristicFromDoc(document, stateLabel, new Set());
        if (quickRecords.length) return { heuristicOnly: true };

        const loading = findLikelyLoadingElement(document.body || document.documentElement);
        // Update the overlay so the user knows the scraper is still active —
        // without this the UI appears frozen for the full 12 seconds.
        tick += 1;
        const elapsed = Math.round((Date.now() - started) / 1000);
        updateStatusOverlay(
          null,
          `${stateLabel || "Page"} — waiting for content\u2026`,
          `${loading ? "Page loading" : "Detecting location cards"} (${elapsed}s)`
        );
        await sleep(loading ? 700 : 350);
      }
      return best;
    }

    function resetStateLinksTargetProgress(runtime) {
      runtime.domSteps = 0;
      runtime.domSeenPageSignatures = [];
      runtime.domSeenPageUrls = [];
      runtime.domContainerSelector = null;
      runtime.domItemSelector = null;
      runtime.domPagerSelector = null;
    }

    function makeStateLinksRuntime(cfg, allRecords, stateIndex, stage, extra) {
      const normalizedCfg = normalizeStateLinksConfig(cfg || {});
      const states = Array.isArray(normalizedCfg.states) ? normalizedCfg.states : [];
      const state = states[stateIndex] || {};
      const extras = extra || {};
      const currentStateUrl = extras.currentStateUrl || state.url || normalizedCfg.sampleStateUrl || "";
      return {
        cfg: makeStateLinksConfigSnapshot(normalizedCfg),
        records: Array.isArray(allRecords) ? allRecords : [],
        stateIndex: Math.max(0, Number(stateIndex) || 0),
        stage: stage || "statePage",
        currentStateUrl,
        currentStateLabel:
          extras.currentStateLabel || state.label || normalizedCfg.sampleStateLabel || "",
        innerLinks: Array.isArray(extras.innerLinks) ? extras.innerLinks : [],
        innerIndex: Math.max(0, Number(extras.innerIndex) || 0),
        currentTargetUrl:
          extras.currentTargetUrl || state.url || normalizedCfg.sampleStateUrl || "",
        currentTargetLabel:
          extras.currentTargetLabel || state.label || normalizedCfg.sampleStateLabel || "",
        currentTargetDepth: Math.max(0, Number(extras.currentTargetDepth) || 0),
        pendingTargets: dedupeStateLinksTargets(extras.pendingTargets || [], currentStateUrl || window.location.href),
        visitedTargetUrls: Array.from(
          new Set(
            (extras.visitedTargetUrls || [])
              .map((url) => normalizeUrl(url, currentStateUrl || window.location.href))
              .filter(Boolean)
          )
        ),
        fallbackReason: extras.fallbackReason || "",
        domSteps: Math.max(0, Number(extras.domSteps) || 0),
        domSeenPageSignatures: Array.isArray(extras.domSeenPageSignatures)
          ? extras.domSeenPageSignatures
          : [],
        domSeenPageUrls: Array.isArray(extras.domSeenPageUrls) ? extras.domSeenPageUrls : [],
        domContainerSelector: extras.domContainerSelector || null,
        domItemSelector: extras.domItemSelector || null,
        domPagerSelector: extras.domPagerSelector || null,
        updatedAt: Date.now()
      };
    }

    function saveStateLinksDomCheckpoint(runtime, payload) {
      if (!runtime || !payload) return;
      runtime.records = Array.isArray(payload.allRecords) ? payload.allRecords : runtime.records;
      runtime.domSteps = Math.max(0, Number(payload.steps) || 0);
      runtime.domSeenPageSignatures = Array.from(payload.seenPageSignatures || []);
      runtime.domSeenPageUrls = Array.from(payload.seenPageUrls || []);
      runtime.domContainerSelector = payload.containerSelector || runtime.domContainerSelector || null;
      runtime.domItemSelector = payload.itemSelector || runtime.domItemSelector || null;
      runtime.domPagerSelector = payload.pagerSelector || runtime.domPagerSelector || null;
      currentScrapeRecordsRef = runtime.records;
      saveStateLinksRuntime(runtime);
    }

    function pageHasUnparsedLocationSignals(doc, pageUrl) {
      const body = doc && (doc.body || doc.documentElement);
      if (!body) return false;

      let score = 0;
      const pageText = getElementText(body, { forceTextContent: true, allowHiddenTextFallback: true });
      if (ADDRESS_HINT_REGEX.test(pageText)) score += 2;
      if (hasCityStateSignal(pageText)) score += 3;

      try {
        const repeated = discoverRepeatingCards(body) || [];
        const parseableRepeated = repeated.slice(0, 8).filter((el) => {
          return !!parseManualRecordFromElement(el) || Math.max(0, locationLikeScore(el)) >= 3;
        }).length;
        if (parseableRepeated >= 2) score += 5;
      } catch (e) {}

      const linkCandidates = Array.from(body.querySelectorAll("a[href]")).slice(0, 250);
      let geoLinks = 0;
      for (const el of linkCandidates) {
        const href = normalizeUrl(el.getAttribute("href") || "", pageUrl);
        if (!href || isProbablySamePage(href, pageUrl)) continue;
        const rel = getUrlRelationship(pageUrl, href);
        if (!rel.sameOrigin || rel.isAncestorPath) continue;

        const text = stripTrailingDirectoryCount(getElementText(el, { allowHiddenTextFallback: true }));
        if (!text) continue;
        if (textLooksGeoLike(text) || hasCityStateSignal(text) || ADDRESS_HINT_REGEX.test(text)) {
          geoLinks += 1;
        }
      }
      if (geoLinks >= 2) score += 4;
      if (geoLinks >= 6) score += 2;

      return score >= 6;
    }

    function extractHcaFacilityDetailRecordsFromDoc(doc, pageUrl, stateLabel) {
      if (!isHcaFacilityDetailUrl(pageUrl, pageUrl)) return [];
      const body = doc && (doc.body || doc.documentElement);
      if (!body) return [];

      const nameCandidates = [];
      const addressCandidates = [];
      let scriptName = "";
      let scriptAddress = "";

      function pushName(value) {
        const cleaned = normalizeStoreName(cleanInlineWhitespace(value || ""));
        if (!cleaned || looksLikeJunkName(cleaned)) return;
        if (!nameCandidates.includes(cleaned)) nameCandidates.push(cleaned);
      }

      function pushAddress(value) {
        let cleaned = cleanInlineWhitespace(value || "");
        if (!cleaned) return;
        cleaned = cleaned
          .replace(/^location details[:\s]*/i, "")
          .replace(/^address[:\s]*/i, "")
          .replace(/\bphone:.*$/i, "")
          .replace(/\s*--\s*/g, ", ")
          .replace(/\s+,/g, ",")
          .trim();
        if (!cleaned) return;
        if (!hasAddressSignal(cleaned) && !hasCityStateSignal(cleaned)) return;
        if (!addressCandidates.includes(cleaned)) addressCandidates.push(cleaned);
      }

      [
        "h1 strong",
        "h1",
        ".banner__copy-location h1 strong",
        ".banner__copy-location h1",
        "input#search-form__facility"
      ].forEach((selector) => {
        try {
          const node = body.querySelector(selector);
          if (!node) return;
          const value = node.value || node.getAttribute?.("value") || getElementText(node, { allowHiddenTextFallback: true });
          pushName(value);
        } catch (e) {}
      });

      [
        ".save-jobs-inner .neu-text--caption",
        ".banner__copy-location .neu-text--caption",
        ".banner__copy-location-contact",
        ".location-details .neu-text--caption",
        "address",
        "[class*='address']"
      ].forEach((selector) => {
        try {
          const nodes = Array.from(body.querySelectorAll(selector));
          for (const node of nodes) {
            const text = getElementText(node, { allowHiddenTextFallback: true });
            if (!text) continue;
            const lines = text
              .split(/\n+/)
              .map((line) => cleanInlineWhitespace(line))
              .filter(Boolean);
            lines.forEach(pushAddress);
            pushAddress(text);
          }
        } catch (e) {}
      });

      try {
        const html = body.innerHTML || "";
        const match = html.match(/savefacility\('([^']+)'\s*,\s*'\/pages\/[^']*'/i);
        if (match && match[1]) {
          const parts = match[1].split(";");
          scriptName = cleanInlineWhitespace(parts[1] || "");
          scriptAddress = cleanInlineWhitespace((parts[2] || "").replace(/\s*--\s*/g, ", "));
        }
      } catch (e) {}

      if (scriptName) pushName(scriptName);
      if (scriptAddress) pushAddress(scriptAddress);

      const name = normalizeStoreName(nameCandidates[0] || scriptName || "");
      const address = cleanInlineWhitespace(addressCandidates[0] || scriptAddress || "");
      if (!name || !address || looksLikeJunkName(name)) return [];

      const split = splitNameAndAddress(name, address, `${name} ${address}`);
      const finalName = normalizeStoreName(split.name || name);
      const finalAddress = cleanInlineWhitespace(split.address || address);
      if (!finalName || !finalAddress) return [];
      if (!hasAddressSignal(finalAddress) && !hasCityStateSignal(finalAddress)) return [];

      return [{
        name: finalName,
        address: finalAddress,
        state: cleanInlineWhitespace(stateLabel || ""),
        source_url: cleanInlineWhitespace(pageUrl || ""),
        raw_text: cleanInlineWhitespace(`${finalName} ${finalAddress}`)
      }];
    }

    function extractStateLinksDetailRecordsFromDoc(doc, pageUrl, stateLabel) {
      // 1. HCA-specific extractor (hard-coded selectors for HCA sites).
      const hcaRecords = extractHcaFacilityDetailRecordsFromDoc(doc, pageUrl, stateLabel);
      if (hcaRecords.length) return hcaRecords;

      // 2. Generic fallback for non-HCA detail pages — mirrors what the DOM
      // scrape path does for single-location pages.
      const body = doc && (doc.body || doc.documentElement);
      if (!body) return [];

      // Try the full body as a single card (common on individual detail pages).
      const bodyRec = parseManualRecordFromElement(body);
      if (
        bodyRec &&
        (bodyRec.address || bodyRec.phone) &&
        (hasAddressSignal(bodyRec.address || "") || hasCityStateSignal(bodyRec.address || "") || bodyRec.phone)
      ) {
        const rec = Object.assign({}, bodyRec);
        if (stateLabel && !rec.state) rec.state = stateLabel;
        rec.source_url = pageUrl;
        return [rec];
      }

      // Try specific container selectors that commonly wrap a single location.
      const DETAIL_SELECTORS = [
        "main", "article", "[role='main']",
        ".location-detail", ".store-detail", ".office-detail",
        "[class*='location']", "[class*='store']", "[class*='office']"
      ];
      for (const sel of DETAIL_SELECTORS) {
        let nodes = [];
        try { nodes = Array.from(body.querySelectorAll(sel)); } catch (_) { continue; }
        for (const node of nodes) {
          const rec = parseManualRecordFromElement(node);
          if (
            rec && rec.name && (rec.address || rec.phone) &&
            (hasAddressSignal(rec.address || "") || hasCityStateSignal(rec.address || ""))
          ) {
            const out = Object.assign({}, rec);
            if (stateLabel && !out.state) out.state = stateLabel;
            out.source_url = pageUrl;
            return [out];
          }
        }
      }

      // Last resort: buildFallbackRecordFromElement on the body.
      const fallbackRec = buildFallbackRecordFromElement(body, pageUrl);
      if (
        fallbackRec && fallbackRec.address &&
        (hasAddressSignal(fallbackRec.address) || hasCityStateSignal(fallbackRec.address))
      ) {
        if (stateLabel && !fallbackRec.state) fallbackRec.state = stateLabel;
        return [fallbackRec];
      }

      return [];
    }

    function getStateLinksManualCurrentLevel(setup) {
      const levels = Array.isArray(setup?.levels) ? setup.levels : [];
      return Math.max(1, levels.length || 1);
    }

    function getStateLinksManualStageLabel(setup) {
      const step = String(setup?.step || "");
      const currentLevel = getStateLinksManualCurrentLevel(setup);
      const nextLevel = currentLevel + 1;
      if (step === "pickLevel1") {
        return "Level 1 link selection";
      }
      if (step === "pickDeeper") {
        return `Level ${nextLevel} link check`;
      }
      if (step === "pickLocationCard") {
        return `Level ${currentLevel} location card setup`;
      }
      if (step === "previewReady") {
        return `Level ${currentLevel} preview ready`;
      }
      if (step === "scraping") {
        return "Scraping started";
      }
      return "Setup in progress";
    }

    function stateLinksManualRelativeSelector(card, target) {
      if (!card || !target) return "";
      if (card === target) return ":scope";
      if (!card.contains(target)) return "";

      const parts = [];
      let current = target;
      let guard = 0;
      while (current && current !== card && guard < 6) {
        let part = (current.tagName || "").toLowerCase();
        if (!part) break;
        const classes = getClassTokens(current).slice(0, 2);
        if (classes.length) {
          part += "." + classes.join(".");
        } else if (current.parentElement) {
          const siblings = Array.from(current.parentElement.children || []).filter((node) => node.tagName === current.tagName);
          const index = siblings.indexOf(current);
          if (index >= 0) {
            part += `:nth-of-type(${index + 1})`;
          }
        }
        parts.unshift(part);
        current = current.parentElement;
        guard += 1;
      }
      return parts.join(" > ") || ":scope";
    }

    function stateLinksManualResolveFieldElement(card, field) {
      if (!card || !field || !field.selector) return null;
      if (field.selector === ":scope") return card;
      try {
        return card.querySelector(field.selector);
      } catch (e) {
        return null;
      }
    }

    function stateLinksManualExtractFieldValue(card, field) {
      const el = stateLinksManualResolveFieldElement(card, field);
      if (!el) return "";
      return cleanInlineWhitespace(getElementText(el, { allowHiddenTextFallback: true }) || "");
    }

    function stateLinksManualSuggestFieldName(target, index, existingFields) {
      const existing = new Set(
        (existingFields || [])
          .map((field) => cleanInlineWhitespace(field?.name || "").toLowerCase())
          .filter(Boolean)
      );
      const cls = getClassTokens(target);
      let base = "";
      if (cls.length) {
        base = cls[0].replace(/[^a-zA-Z0-9]+/g, "_").toLowerCase();
      }
      if (!base) {
        const tag = (target?.tagName || "field").toLowerCase();
        base = tag === "a" ? "link" : tag;
      }
      if (!base) {
        base = "field";
      }
      let candidate = base;
      let suffix = 2;
      while (existing.has(candidate.toLowerCase())) {
        candidate = `${base}_${suffix}`;
        suffix += 1;
      }
      return candidate || `field_${index}`;
    }

    function stateLinksManualCollectPreviewSource(setup, clickedElement) {
      let containerEl = null;
      let itemSelector = null;

      if (clickedElement) {
        const guessed = findBestCardsContainerFromClick(clickedElement);
        if (guessed && guessed.containerEl) {
          containerEl = guessed.containerEl;
          itemSelector = guessed.itemSelector || null;
        } else if (clickedElement.parentElement) {
          containerEl = clickedElement.parentElement;
        }
      }

      if (!containerEl && setup?.preview?.containerFingerprint) {
        containerEl = resolveElementReference(setup.preview.containerFingerprint, document, {
          visibleOnly: true,
          selector: "article, li, section, div, tr",
          minScore: 4
        });
        itemSelector = setup?.preview?.itemSelector || null;
      }

      if (!containerEl && setup?.cardPattern) {
        const inferred = inferStateLinksContainerFromDom(setup.cardPattern);
        if (inferred && inferred.containerEl) {
          containerEl = inferred.containerEl;
          itemSelector = inferred.itemSelector || itemSelector;
        }
      }

      let cards = [];
      if (containerEl) {
        const validation = validatePickedContainer(containerEl, itemSelector);
        cards = Array.isArray(validation?.items) ? validation.items.slice() : [];
      }
      if (!cards.length && clickedElement) {
        cards = [clickedElement];
      }

      return {
        containerEl,
        itemSelector,
        cards
      };
    }

    function stateLinksManualBuildPreviewRows(cards, extraFields) {
      const fields = Array.isArray(extraFields) ? extraFields : [];
      return (cards || []).slice(0, 100).map((card) => {
        const rec =
          parseManualRecordFromElement(card) ||
          buildFallbackRecordFromElement(card, window.location.href) ||
          {};
        const row = {
          name: cleanInlineWhitespace(rec.name || ""),
          address: cleanInlineWhitespace(rec.address || "")
        };
        fields.forEach((field) => {
          if (!field || !field.name) return;
          row[field.name] = stateLinksManualExtractFieldValue(card, field);
        });
        return row;
      });
    }

    function stateLinksManualBuildPreviewPayload(setup, options) {
      const opts = options || {};
      const source = stateLinksManualCollectPreviewSource(setup, opts.clickedElement || null);
      const existingExtraFields = Array.isArray(opts.extraFields)
        ? opts.extraFields
        : (Array.isArray(setup?.preview?.extraFields) ? setup.preview.extraFields : []);
      const sanitizedExtraFields = existingExtraFields
        .filter((field) => field && typeof field.selector === "string" && field.selector && typeof field.name === "string" && field.name)
        .map((field, index) => ({
          id: field.id || `field_${index + 1}`,
          name: cleanInlineWhitespace(field.name || `field_${index + 1}`) || `field_${index + 1}`,
          selector: String(field.selector || ""),
          type: field.type || "text",
          builtin: false
        }));
      const sampleRows = stateLinksManualBuildPreviewRows(source.cards, sanitizedExtraFields);
      const previewFields = [
        { id: "name", name: "name", selector: "", type: "text", builtin: true },
        { id: "address", name: "address", selector: "", type: "text", builtin: true }
      ].concat(sanitizedExtraFields);
      return {
        containerFingerprint: source.containerEl ? getElementFingerprint(source.containerEl) : null,
        containerSelector: source.containerEl ? buildCssSelector(source.containerEl) : "",
        itemSelector: source.itemSelector || null,
        cardsFound: Math.max(0, Number(source.cards.length) || 0),
        fields: previewFields,
        extraFields: sanitizedExtraFields,
        sampleRows: sampleRows
      };
    }

    function stateLinksManualPublishSetupUi(setup, options) {
      if (!shouldUseSidebarHostedSessionUi() || !setup || setup.mode !== "manual") {
        return Promise.resolve();
      }
      const opts = options || {};
      const preview = setup.preview && typeof setup.preview === "object" ? setup.preview : {};
      const linksIdentified = Array.isArray(setup.states) ? setup.states.length : 0;
      const cardsFound = Math.max(0, Number(preview.cardsFound) || 0);
      const levels = Array.isArray(setup.levels) ? setup.levels : [];
      const currentLevel = Math.max(1, levels.length || 1);
      const nextLevel = currentLevel + 1;
      const runStep = Math.max(3, levels.length + 2);
      let flowStep = 1;
      if (setup.step === "pickDeeper" || setup.step === "pickLocationCard") {
        flowStep = Math.max(2, levels.length + 1);
      } else if (setup.step === "previewReady" || setup.step === "scraping") {
        flowStep = runStep;
      }
      const stageLabel = getStateLinksManualStageLabel(setup);
      let mainLine = "Manual setup in progress.";
      if (setup.step === "pickLevel1") {
        mainLine = "Select one level 1 state/region link.";
      } else if (setup.step === "pickDeeper") {
        mainLine = "Choose whether another directory level exists.";
      } else if (setup.step === "pickLocationCard") {
        mainLine = "Select one sample location card.";
      } else if (setup.step === "previewReady") {
        mainLine = "Preview is ready. Add fields or click Done to continue.";
      } else if (setup.step === "scraping") {
        mainLine = "Manual setup complete. Starting scrape...";
      }

      const statusPatch = {
        badge: String(opts.badge || (setup.step === "scraping" ? "Starting" : "Setup")),
        progressPct: Number.isFinite(Number(opts.progressPct)) ? Number(opts.progressPct) : 0,
        mainLine: mainLine,
        subLine: stageLabel,
        liveDetail: "",
        isPaused: false,
        linksIdentified: linksIdentified,
        locationsCollected: Array.isArray(currentScrapeRecordsRef) ? currentScrapeRecordsRef.length : 0
      };

      return publishSidebarSessionPatch({
        status: statusPatch,
        controls: {
          canPause: false,
          canCancel: true,
          canDownload: false,
          hasRows: false
        },
        manualSetup: {
          phase: String(setup.step || ""),
          stageLabel: stageLabel,
          linksIdentified: linksIdentified,
          cardsFound: cardsFound,
          currentLevel: currentLevel,
          nextLevel: nextLevel,
          flowStep: flowStep,
          runStep: runStep,
          fields: Array.isArray(preview.fields) ? preview.fields : [],
          sampleRows: Array.isArray(preview.sampleRows) ? preview.sampleRows.slice(0, 100) : []
        }
      });
    }

    function stateLinksManualNavigateWithFallback(href, reason) {
      const normalizedHref = normalizeUrl(href, window.location.href);
      if (!normalizedHref) return;
      const currentUrl = normalizeUrl(window.location.href, window.location.href) || window.location.href;
      markExpectedNavigation({
        mode: "stateLinksManualSetup",
        url: normalizedHref,
        reason: reason || "state_links_manual_navigation"
      });
      // Fire the primary navigation immediately rather than only in a setTimeout.
      // The setTimeout was the sole caller before, which meant a 180ms race window
      // where a hash change or scroll could update window.location.href enough to
      // pass the urlLooselyMatches guard a second time, firing two assign() calls.
      let primaryFired = false;
      try {
        window.location.assign(normalizedHref);
        primaryFired = true;
      } catch (_) {
        // assign() can throw in sandboxed iframes; fall through to the timeout.
      }
      // Only set the timeout fallback when the primary failed outright.
      if (!primaryFired) {
        setTimeout(() => {
          const now = normalizeUrl(window.location.href, window.location.href) || window.location.href;
          if (!urlLooselyMatches(now, currentUrl)) return;
          if (urlLooselyMatches(normalizedHref, now)) return;
          try {
            window.location.assign(normalizedHref);
          } catch (_) {
            // ignore fallback navigation errors
          }
        }, 180);
      }
    }

    function buildStateLinksManualScrapeConfig(setup, cardPattern) {
      const levels = Array.isArray(setup?.levels) ? setup.levels : [];
      const levelOne = levels[0] || {};
      const states = Array.isArray(setup?.states) ? setup.states : [];
      const innerPatternsByDepth = levels
        .slice(1)
        .map((entry) => entry?.linkPattern || null)
        .filter(Boolean);
      const maxDirectoryDepth = Math.max(0, levels.length - 1);

      return normalizeStateLinksConfig({
        states,
        sampleStateUrl:
          levelOne.sampleUrl ||
          (states[0] && states[0].url) ||
          "",
        sampleStateLabel:
          levelOne.sampleLabel ||
          (states[0] && states[0].label) ||
          "",
        step: "scraping",
        hasInnerLinks: true,
        innerPattern: innerPatternsByDepth[0] || null,
        innerPatternsByDepth,
        sampleInnerUrl: (levels[1] && levels[1].sampleUrl) || "",
        sampleInnerLabel: (levels[1] && levels[1].sampleLabel) || "",
        cardPattern: cardPattern || setup?.cardPattern || null,
        maxDirectoryDepth
      });
    }

    function promptStateLinksManualPickLocationCard(setup) {
      const currentSetup = setup && setup.mode === "manual"
        ? setup
        : loadStateLinksManualSetup();
      if (!currentSetup || currentSetup.mode !== "manual") {
        return;
      }

      const nextSetup = {
        ...(currentSetup || {}),
        step: "pickLocationCard",
        currentUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href
      };
      saveStateLinksManualSetup(nextSetup);
      stateLinksManualPublishSetupUi(nextSetup, { badge: "Setup" }).catch(() => {});

      startSinglePick(
        "Manual state-links setup:\nClick ONE sample location card on this page.",
        async ({ element }) => {
          const latestSetup = loadStateLinksManualSetup() || nextSetup;
          const cardPattern = buildCardPattern(element);
          const preview = stateLinksManualBuildPreviewPayload(latestSetup, {
            clickedElement: element,
            extraFields: []
          });

          if (!preview.cardsFound) {
            alertOnce("Could not detect location cards from that selection. Please try another card.", { tone: "warning" });
            return promptStateLinksManualPickLocationCard(latestSetup);
          }

          const previewReadySetup = {
            ...(latestSetup || {}),
            mode: "manual",
            cardPattern: cardPattern || latestSetup?.cardPattern || null,
            step: "previewReady",
            currentUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href,
            preview: preview
          };
          saveStateLinksManualSetup(previewReadySetup);
          await stateLinksManualPublishSetupUi(previewReadySetup, { badge: "Ready" }).catch(() => {});
          alertOnce("Preview ready. Review rows in the sidebar, then click Done to continue.");
        },
        { allowPageClick: false }
      );
    }

    function promptStateLinksManualPickNextLevel(setup, nextLevel) {
      const latestSetup = setup && setup.mode === "manual" ? setup : loadStateLinksManualSetup();
      if (!latestSetup || latestSetup.mode !== "manual") {
        return;
      }
      const pendingSetup = {
        ...(latestSetup || {}),
        step: "pickDeeper",
        currentUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href
      };
      saveStateLinksManualSetup(pendingSetup);
      stateLinksManualPublishSetupUi(pendingSetup, { badge: "Setup" }).catch(() => {});

      startSinglePick(
        `Manual state-links setup:\nClick ONE level ${nextLevel} directory link.`,
        async ({ element }) => {
          const raw = getElementUrl(element);
          const href = normalizeUrl(raw, window.location.href);

          if (!href) {
            alertOnce(
              `That element does not look like a level ${nextLevel} link. Please click a real directory link.`,
              { tone: "warning" }
            );
            return promptStateLinksManualPickNextLevel(pendingSetup, nextLevel);
          }

          const label =
            cleanInlineWhitespace(
              element.innerText ||
              element.textContent ||
              element.getAttribute?.("aria-label") ||
              element.getAttribute?.("title") ||
              ""
            ) || href;

          const linkPattern = buildLinkPattern(element);
          const levels = Array.isArray(pendingSetup.levels) ? pendingSetup.levels.slice() : [];
          levels.push({
            level: nextLevel,
            sampleUrl: href,
            sampleLabel: label,
            linkPattern
          });

          const nextSetup = {
            ...(pendingSetup || {}),
            mode: "manual",
            levels,
            step: "pickDeeper",
            currentUrl: href
          };
          saveStateLinksManualSetup(nextSetup);
          stateLinksManualPublishSetupUi(nextSetup, { badge: "Setup" }).catch(() => {});
          stateLinksManualNavigateWithFallback(href, `state_links_manual_level_${nextLevel}`);
        },
        { allowPageClick: true }
      );
    }

    async function continueStateLinksManualSetup(setup) {
      if (!setup || setup.mode !== "manual") return false;

      const levels = Array.isArray(setup.levels) ? setup.levels : [];
      const currentLevel = Math.max(1, levels.length || 1);
      const nextLevel = currentLevel + 1;

      if (setup.step === "pickLevel1") {
        startStateLinksManualSetupWizard();
        return true;
      }

      if (setup.step === "pickLocationCard") {
        promptStateLinksManualPickLocationCard(setup);
        return true;
      }

      if (setup.step === "previewReady") {
        stateLinksManualPublishSetupUi(setup, { badge: "Ready" }).catch(() => {});
        return true;
      }

      if (setup.step !== "pickDeeper") return false;

      stateLinksManualPublishSetupUi(setup, { badge: "Setup" }).catch(() => {});
      startSidebarSessionControlLoop();
      return true;
    }

    async function stateLinksManualAddFieldFromSidebar() {
      const setup = loadStateLinksManualSetup();
      if (!setup || setup.mode !== "manual" || setup.step !== "previewReady") {
        throw new Error("Preview is not ready. Select a location card first.");
      }

      startSinglePick(
        "Manual state-links setup:\nClick one detail field inside a sample location card.",
        async ({ element }) => {
          const latestSetup = loadStateLinksManualSetup() || setup;
          if (!latestSetup || latestSetup.mode !== "manual" || latestSetup.step !== "previewReady") {
            return;
          }
          const source = stateLinksManualCollectPreviewSource(latestSetup, null);
          const cards = Array.isArray(source.cards) ? source.cards : [];
          const hostCard = cards.find((card) => card && card.contains(element)) || cards[0] || null;
          if (!hostCard) {
            alertOnce("Could not map that field to a detected location card. Try again.", { tone: "warning" });
            return;
          }
          const selector = stateLinksManualRelativeSelector(hostCard, element);
          if (!selector) {
            alertOnce("Could not map that field. Please select a different field.", { tone: "warning" });
            return;
          }
          const currentExtraFields = Array.isArray(latestSetup?.preview?.extraFields)
            ? latestSetup.preview.extraFields.slice()
            : [];
          if (currentExtraFields.some((field) => field && field.selector === selector)) {
            alertOnce("That field is already added.", { tone: "warning" });
            return;
          }
          const nextIndex = currentExtraFields.length + 1;
          const nextField = {
            id: `field_${nextIndex}`,
            name: stateLinksManualSuggestFieldName(element, nextIndex, currentExtraFields),
            selector: selector,
            type: "text",
            builtin: false
          };
          const nextExtraFields = currentExtraFields.concat(nextField);
          const preview = stateLinksManualBuildPreviewPayload(latestSetup, { extraFields: nextExtraFields });
          const nextSetup = {
            ...(latestSetup || {}),
            step: "previewReady",
            preview: preview
          };
          saveStateLinksManualSetup(nextSetup);
          await stateLinksManualPublishSetupUi(nextSetup, { badge: "Ready" }).catch(() => {});
        },
        { allowPageClick: false }
      );
    }

    async function stateLinksManualResetPreviewFromSidebar() {
      const setup = loadStateLinksManualSetup();
      if (!setup || setup.mode !== "manual" || setup.step !== "previewReady") {
        throw new Error("Preview is not ready. Select a location card first.");
      }
      const nextSetup = {
        ...(setup || {}),
        step: "pickLocationCard",
        cardPattern: null,
        preview: null,
        currentUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href
      };
      saveStateLinksManualSetup(nextSetup);
      promptStateLinksManualPickLocationCard(nextSetup);
    }

    async function stateLinksManualPickNextLevelFromSidebar() {
      const setup = loadStateLinksManualSetup();
      if (!setup || setup.mode !== "manual" || setup.step !== "pickDeeper") {
        throw new Error("Level decision is not ready. Select a level 1 link first.");
      }
      const nextLevel = getStateLinksManualCurrentLevel(setup) + 1;
      promptStateLinksManualPickNextLevel(setup, nextLevel);
    }

    async function stateLinksManualLocationVisibleFromSidebar() {
      const setup = loadStateLinksManualSetup();
      if (!setup || setup.mode !== "manual" || setup.step !== "pickDeeper") {
        throw new Error("Level decision is not ready. Select a level 1 link first.");
      }
      const nextSetup = {
        ...(setup || {}),
        step: "pickLocationCard",
        currentUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href
      };
      saveStateLinksManualSetup(nextSetup);
      promptStateLinksManualPickLocationCard(nextSetup);
    }

    async function stateLinksManualDonePreviewFromSidebar() {
      const setup = loadStateLinksManualSetup();
      if (!setup || setup.mode !== "manual" || setup.step !== "previewReady") {
        throw new Error("Preview is not ready. Select a location card first.");
      }
      if (!setup.cardPattern) {
        throw new Error("Location card pattern is missing. Please reset and select a location card again.");
      }

      const scrapingSetup = {
        ...(setup || {}),
        step: "scraping"
      };
      saveStateLinksManualSetup(scrapingSetup);
      await stateLinksManualPublishSetupUi(scrapingSetup, { badge: "Starting" }).catch(() => {});
      const cfg = buildStateLinksManualScrapeConfig(scrapingSetup, scrapingSetup.cardPattern);
      saveStateLinksConfig(cfg);
      clearStateLinksManualSetup();
      beginStateLinksScrape(cfg);
    }

    function startStateLinksManualSetupWizard() {
      clearStateLinksManualSetup();

      const initialSetup = {
        mode: "manual",
        rootUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href,
        states: [],
        levels: [],
        cardPattern: null,
        preview: null,
        step: "pickLevel1",
        createdAt: Date.now()
      };
      saveStateLinksManualSetup(initialSetup);
      stateLinksManualPublishSetupUi(initialSetup, { badge: "Setup" }).catch(() => {});

      startSinglePick(
        "Manual state-links setup:\nClick ONE level 1 state/region link.",
        async ({ element }) => {
          const raw = getElementUrl(element);
          const href = normalizeUrl(raw, window.location.href);

          if (!href) {
            alertOnce(
              "That element doesn't look like a level 1 navigational link. Please pick a real state/region link.",
              { tone: "warning" }
            );
            return startStateLinksManualSetupWizard();
          }

          const states = collectStateLinksFromPage(element);
          if (!states.length) {
            alertOnce(
              "I couldn't find sibling level 1 links from that example. Please pick another level 1 link.",
              { tone: "warning" }
            );
            return startStateLinksManualSetupWizard();
          }

          // Let the user verify the detected links before we navigate away.
          // Publish the pickDeeper setup state to the sidebar BEFORE showing the
          // confirm dialog — this way, when the user clicks Continue and the prompt
          // clears, the sidebar already has phase="pickDeeper" and never flashes
          // back to Step 1 (which happened when phase was still "pickLevel1").
          const preConfirmSetup = {
            mode: "manual",
            rootUrl: normalizeUrl(window.location.href, window.location.href) || window.location.href,
            states,
            levels: [
              {
                level: 1,
                sampleUrl: href,
                sampleLabel: cleanInlineWhitespace(
                  element.innerText ||
                  element.textContent ||
                  element.getAttribute?.("aria-label") ||
                  element.getAttribute?.("title") ||
                  ""
                ) || href,
                linkPattern: buildLinkPattern(element)
              }
            ],
            cardPattern: null,
            preview: null,
            step: "pickDeeper",
            currentUrl: href,
            createdAt: Date.now()
          };
          saveStateLinksManualSetup(preConfirmSetup);
          stateLinksManualPublishSetupUi(preConfirmSetup, { badge: "Setup" }).catch(() => {});

          const confirmed = await confirmCollectedStateLinks(states).catch(() => false);
          if (!confirmed) {
            // User wants to pick a different link — reset back to pickLevel1.
            alertOnce(
              "No problem — please click a different level 1 link and we will re-detect.",
              { tone: "info" }
            );
            return startStateLinksManualSetupWizard();
          }

          // Setup is already saved; navigate to the level-1 URL.
          stateLinksManualNavigateWithFallback(href, "state_links_manual_level_1");
        },
        { allowPageClick: true }
      );
    }

    function makeRunReport() {
      return {
        startedAt: new Date().toISOString(),
        statesVisited: 0,
        statesWithRecords: 0,
        statesWithInnerLinks: 0,
        innerPagesVisited: 0,
        fetchFallbacks: [],
        zeroRecordStates: [],
        totalRecords: 0
      };
    }

    async function processStateByFetch(st, cfg, seenKeys, allRecords, progress) {
      const normalizedCfg = normalizeStateLinksConfig(cfg || {});
      const stateRunContext = progress?.stateRunContext || {
        stateName: cleanStateLabel(st?.name || st?.label || st?.url || ""),
        expectedCount: Number.isFinite(st?.expectedCount) ? Number(st.expectedCount) : null,
        collected: []
      };
      const queue = [];
      const knownTargetUrls = new Set();
      const visitedTargetUrls = new Set();

      pushStateLinksTarget(
        queue,
        knownTargetUrls,
        { url: st.url, label: st.label || st.url, depth: 0, parentUrl: "" },
        st.url
      );

      let totalAdded = 0;
      let innerLinksCount = 0;
      let innerPagesVisited = 0;

      while (queue.length && visitedTargetUrls.size < STATE_LINKS_MAX_TARGETS_PER_STATE) {
        await checkPauseAndCancel();

        const target = queue.shift();
        if (!target || !target.url || visitedTargetUrls.has(target.url)) continue;

        const stateBasePercent =
          (progress.stateIndex / Math.max(progress.totalStates, 1)) * 100;
        const stateWorkTotal = Math.max(1, visitedTargetUrls.size + queue.length + 1);
        const stateWorkPercent =
          (visitedTargetUrls.size / stateWorkTotal) * (100 / Math.max(progress.totalStates, 1));

        updateStatusOverlay(
          Math.min(99, stateBasePercent + stateWorkPercent),
          `State ${progress.stateIndex + 1}/${progress.totalStates}: ${st.label}`,
          `${target.label || target.url} | Level ${target.depth + 1} | Pending ${queue.length} | Locations so far: ${getSyncedStatusCount(allRecords, seenKeys.size)}`
        );

        let startDoc = null;
        try {
          startDoc = await fetchHtmlDocument(target.url);
        } catch (e) {
          startDoc = null;
        }

        if (!startDoc || fetchedDocLikelyIncomplete(startDoc)) {
          // When the root state page (depth 0) returns a JS app-shell, flag it so
          // the caller can warn the user. Nested pages that are incomplete are
          // almost certainly dead or redirect links; we skip those silently.
          if (startDoc && fetchedDocLikelyIncomplete(startDoc) && target.depth === 0) {
            visitedTargetUrls.add(target.url);
            return {
              useDomFallback: true,
              reason: "js_rendered_page",
              added: totalAdded,
              innerLinksCount,
              innerPagesVisited
            };
          }
          visitedTargetUrls.add(target.url);
          continue;
        }

        let startDiscovery = collectNestedStateLinkTargetsFromDoc(
          startDoc,
          target.url,
          st.label,
          target,
          normalizedCfg
        );
        const startDetailFallbackRecords = annotateRecordsForState(
          extractStateLinksDetailRecordsFromDoc(startDoc, target.url, stateRunContext.stateName || st.label),
          stateRunContext.stateName || st.label,
          target.url
        );
        if (startDetailFallbackRecords.length) {
          startDiscovery = {
            ...startDiscovery,
            directRecords: (startDiscovery.directRecords || []).concat(startDetailFallbackRecords)
          };
        }

        // Output-based SPA detection.  Nike (and similar React/Next.js sites)
        // return large HTML containing only global site navigation — no actual
        // store directory.  The byte-count based fetchedDocLikelyIncomplete
        // check above cannot detect this because textLen >> 300 from the nav.
        // Instead, we check the FETCH OUTPUT: if we extracted zero child directory
        // links AND zero location records AND the page has SPA root markers,
        // the real content is client-rendered and we must switch to DOM mode.
        const fetchProducedNoOutput =
          (!startDiscovery.childTargets || startDiscovery.childTargets.length === 0) &&
          (!startDiscovery.directRecords || startDiscovery.directRecords.length === 0);
        if (fetchProducedNoOutput && target.depth === 0 && docHasSpaMarkers(startDoc)) {
          visitedTargetUrls.add(target.url);
          log(`state-links: no directory output from ${target.url} despite SPA markers — switching to DOM mode`);
          return {
            useDomFallback: true,
            reason: "js_rendered_no_output",
            added: totalAdded,
            innerLinksCount,
            innerPagesVisited
          };
        }

        if (
          !startDiscovery.childTargets.length &&
          !startDiscovery.directRecords.length &&
          pageHasUnparsedLocationSignals(startDoc, target.url) &&
          !isHcaFacilityDetailUrl(target.url, target.url)
        ) {
          visitedTargetUrls.add(target.url);
          continue;
        }

        const shouldFetchPagination =
          startDiscovery.childTargets.length > 0 || startDiscovery.directRecords.length >= 2;

        const pageDocs = shouldFetchPagination
          ? await collectPaginatedDocumentsByFetching({
              startDoc,
              startUrl: target.url,
              maxPages: target.depth === 0 ? 35 : 25
            })
          : [{ page: 1, url: target.url, doc: startDoc }];

        innerPagesVisited += pageDocs.length;

        for (const page of pageDocs) {
          await checkPauseAndCancel();

          const pageTarget = {
            url: page.url,
            label: target.label || page.url,
            depth: target.depth,
            parentUrl: target.parentUrl || ""
          };

          const discovery =
            page.url === target.url && pageDocs.length === 1
              ? startDiscovery
              : collectNestedStateLinkTargetsFromDoc(page.doc, page.url, stateRunContext.stateName || st.label, pageTarget, normalizedCfg);

          let recs = annotateRecordsForState(
            extractRecordsHeuristicFromDoc(page.doc, stateRunContext.stateName || st.label, seenKeys),
            stateRunContext.stateName || st.label,
            page.url
          );
          if (!recs.length && discovery.directRecords.length) {
            const directRecords = annotateRecordsForState(
              discovery.directRecords,
              stateRunContext.stateName || st.label,
              page.url
            );
            recs = [];
            for (const rec of directRecords) {
              const key = recordKey(rec);
              if (seenKeys.has(key)) continue;
              seenKeys.add(key);
              recs.push(rec);
            }
          }
          if (!recs.length) {
            const detailRecords = annotateRecordsForState(
              extractStateLinksDetailRecordsFromDoc(page.doc, page.url, stateRunContext.stateName || st.label),
              stateRunContext.stateName || st.label,
              page.url
            );
            if (detailRecords.length) {
              recs = [];
              for (const rec of detailRecords) {
                const key = recordKey(rec);
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);
                recs.push(rec);
              }
            }
          }

          if (recs.length) {
            for (const rec of recs) {
              rec.state = rec.state || stateRunContext.stateName || "";
              rec.source_url = rec.source_url || page.url;
              stateRunContext.collected.push(rec);
            }
            allRecords.push(...recs);
            totalAdded += recs.length;
            currentScrapeRecordsRef = allRecords;
          }

          for (const childTarget of discovery.childTargets) {
            if (knownTargetUrls.size >= STATE_LINKS_MAX_TARGETS_PER_STATE) break;
            if (pushStateLinksTarget(queue, knownTargetUrls, childTarget, page.url)) {
              innerLinksCount += 1;
            }
          }

          const cleanedStateRecords = cleanAndDedupeRecords(stateRunContext.collected);
          if (
            stateRunContext.expectedCount &&
            cleanedStateRecords.length >= stateRunContext.expectedCount
          ) {
            return {
              doneForState: true,
              useDomFallback: false,
              records: cleanedStateRecords.slice(0, stateRunContext.expectedCount),
              added: totalAdded,
              innerLinksCount,
              innerPagesVisited
            };
          }

          const innerLinksFound = discovery.childTargets.length > 0;
          const cardsFound = discovery.directRecords.length > 0 || recs.length > 0;
          // Keep automatic state-links scrape fetch-only; do not switch to live-DOM fallback.
          void innerLinksFound;
          void cardsFound;
        }

        visitedTargetUrls.add(target.url);
      }

      return {
        useDomFallback: false,
        added: totalAdded,
        innerLinksCount,
        innerPagesVisited
      };
    }

    async function advanceStateLinksRuntimeRecursive(runtime) {
      const states = Array.isArray(runtime?.cfg?.states) ? runtime.cfg.states : [];
      currentScrapeRecordsRef = Array.isArray(runtime?.records) ? runtime.records : [];
      ensureStateLinksRuntimeCollections(runtime);

      const currentUrl = normalizeUrl(runtime.currentTargetUrl || "", runtime.currentStateUrl || window.location.href);
      if (currentUrl && !runtime.visitedTargetUrls.includes(currentUrl)) {
        runtime.visitedTargetUrls.push(currentUrl);
      }

      runtime.pendingTargets = dedupeStateLinksTargets(
        (runtime.pendingTargets || []).filter((target) => {
          const normalizedTarget = normalizeStateLinksTarget(target, runtime.currentStateUrl || window.location.href);
          return normalizedTarget && !runtime.visitedTargetUrls.includes(normalizedTarget.url);
        }),
        runtime.currentStateUrl || window.location.href
      );

      if (runtime.pendingTargets.length) {
        const nextTarget = runtime.pendingTargets.shift();
        runtime.stage = "recursivePage";
        runtime.currentTargetUrl = nextTarget.url;
        runtime.currentTargetLabel = nextTarget.label || runtime.currentStateLabel || "";
        runtime.currentTargetDepth = Math.max(0, Number(nextTarget.depth) || 0);
        resetStateLinksTargetProgress(runtime);
        saveStateLinksRuntime(runtime);

        updateStatusOverlay(
          Math.min(99, getStateLinksRuntimePercent(runtime)),
          `Opening ${runtime.currentStateLabel}`,
          `Next page: ${runtime.currentTargetLabel || runtime.currentTargetUrl} | Pending ${runtime.pendingTargets.length}`
        );

        await checkPause();
        await sleep(250);
        markExpectedNavigation({ mode: "stateLinks", url: runtime.currentTargetUrl, reason: "state_links_recursive_target" });
        window.location.assign(runtime.currentTargetUrl);
        return true;
      }

      const nextStateIndex = (Number(runtime.stateIndex) || 0) + 1;
      if (nextStateIndex < states.length) {
        const nextState = states[nextStateIndex] || {};
        runtime.stateIndex = nextStateIndex;
        runtime.stage = "recursivePage";
        runtime.currentStateUrl = nextState.url || "";
        runtime.currentStateLabel = nextState.label || "";
        runtime.currentTargetUrl = nextState.url || "";
        runtime.currentTargetLabel = nextState.label || "";
        runtime.currentTargetDepth = 0;
        runtime.pendingTargets = [];
        runtime.visitedTargetUrls = [];
        resetStateLinksTargetProgress(runtime);
        saveStateLinksRuntime(runtime);

        updateStatusOverlay(
          Math.min(99, getStateLinksRuntimePercent(runtime)),
          `Opening state ${nextStateIndex + 1} of ${states.length}`,
          `${runtime.currentStateLabel} | Locations so far: ${getSyncedStatusCount(runtime.records || [], (runtime.records || []).length)}`
        );

        await checkPause();
        await sleep(250);
        markExpectedNavigation({ mode: "stateLinks", url: runtime.currentStateUrl, reason: "state_links_next_state" });
        window.location.assign(runtime.currentStateUrl);
        return true;
      }

      clearStateLinksArtifacts();
      await finishExtraction(runtime.records || []);
      return false;
    }

    async function continueStateLinksRuntimeRecursive(runtime) {
      if (!runtime || !runtime.cfg) return;

      ensureStateLinksRuntimeCollections(runtime);
      stateLinksCardPattern = runtime.cfg.cardPattern || null;
      stateLinksInnerLinkPattern = runtime.cfg.innerPattern || null;
      stateLinksHasInnerLinks = true;
      currentScrapeRecordsRef = Array.isArray(runtime.records) ? runtime.records : [];

      const states = Array.isArray(runtime.cfg.states) ? runtime.cfg.states : [];
      const target = normalizeStateLinksTarget(
        {
          url: runtime.currentTargetUrl || runtime.currentStateUrl || window.location.href,
          label: runtime.currentTargetLabel || runtime.currentStateLabel || window.location.href,
          depth: runtime.currentTargetDepth || 0,
          parentUrl: runtime.currentStateUrl || ""
        },
        runtime.currentStateUrl || window.location.href
      ) || {
        url: runtime.currentTargetUrl || runtime.currentStateUrl || window.location.href,
        label: runtime.currentTargetLabel || runtime.currentStateLabel || window.location.href,
        depth: Math.max(0, Number(runtime.currentTargetDepth) || 0),
        parentUrl: runtime.currentStateUrl || ""
      };

      runtime.currentTargetUrl = target.url;
      runtime.currentTargetLabel = target.label;
      runtime.currentTargetDepth = target.depth;

      if (!isProbablySamePage(window.location.href, target.url)) {
        saveStateLinksRuntime(runtime);
        await checkPause();
        markExpectedNavigation({ mode: "stateLinks", url: target.url, reason: "state_links_runtime_target" });
        window.location.assign(target.url);
        return;
      }

      updateStatusOverlay(
        Math.min(99, getStateLinksRuntimePercent(runtime)),
        `DOM crawl | ${runtime.currentStateLabel}`,
        `${target.label || target.url} | Level ${target.depth + 1} | Pending ${(runtime.pendingTargets || []).length} | Locations so far: ${getSyncedStatusCount(runtime.records || [], (runtime.records || []).length)}`
      );

      await sleep(600);

      const seenKeys = rebuildSeenKeysFromRecords(runtime.records || []);
      const discovery = collectNestedStateLinkTargetsFromDoc(
        document,
        window.location.href,
        runtime.currentStateLabel || "",
        target,
        runtime.cfg
      );

      const knownUrls = new Set([
        ...(runtime.visitedTargetUrls || []),
        target.url,
        ...((runtime.pendingTargets || []).map((item) => normalizeStateLinksTarget(item, target.url)?.url).filter(Boolean))
      ]);

      let queuedChildren = 0;
      for (const childTarget of discovery.childTargets) {
        if (knownUrls.size >= STATE_LINKS_MAX_TARGETS_PER_STATE) break;
        if (pushStateLinksTarget(runtime.pendingTargets, knownUrls, childTarget, target.url)) {
          queuedChildren += 1;
        }
      }

      saveStateLinksRuntime(runtime);

      const directProbe = scoreDirectLocationsOnPage(document, runtime.currentStateLabel || "");
      let addedOnPage = 0;
      const shouldAttemptLiveContainer =
        directProbe.records.length > 1 ||
        (directProbe.records.length === 0 && discovery.childTargets.length === 0);

      let containerEl = runtime.domContainerSelector
        ? resolveElementReference(runtime.domContainerSelector, document, {
            visibleOnly: true,
            selector: "main, section, div, article, ul, ol, table, tbody",
            minScore: 8
          })
        : null;
      let itemSelector = runtime.domItemSelector || null;

      if (shouldAttemptLiveContainer && !containerEl) {
        const inferred = await waitForStateLinksLiveContainer(runtime.cfg.cardPattern || null, runtime.currentStateLabel || "");
        if (inferred && inferred.containerEl) {
          containerEl = inferred.containerEl;
          itemSelector = inferred.itemSelector || null;
          runtime.domContainerSelector = getElementFingerprint(containerEl);
          runtime.domItemSelector = itemSelector || null;
          runtime.domPagerSelector = null;
          if (!runtime.cfg.cardPattern) {
            const sampleCard = itemSelector ? containerEl.querySelector(itemSelector) : containerEl.firstElementChild;
            if (sampleCard) runtime.cfg.cardPattern = buildCardPattern(sampleCard);
          }
          saveStateLinksRuntime(runtime);
        }
      }

      if (containerEl) {
        runtime.domContainerSelector = getElementFingerprint(containerEl);
        runtime.domItemSelector = itemSelector || null;
        saveStateLinksRuntime(runtime);

        const result = await scrapePaginatedResultsDom({
          filterLabel: runtime.currentStateLabel || "",
          seenKeys,
          allRecords: Array.isArray(runtime.records) ? runtime.records : [],
          containerSelector: runtime.domContainerSelector,
          itemSelector: runtime.domItemSelector || null,
          pagerSelector: runtime.domPagerSelector || null,
          navigationMode: "stateLinks",
          maxPages: 150,
          allowManualFallback: true,
          startStep: Math.max(0, Number(runtime.domSteps) || 0),
          seenPageSignatures: new Set(runtime.domSeenPageSignatures || []),
          seenPageUrls: new Set(runtime.domSeenPageUrls || []),
          progressPrefix: `State ${runtime.stateIndex + 1}/${states.length || 1} | ${runtime.currentStateLabel}`,
          checkpoint: (payload) => saveStateLinksDomCheckpoint(runtime, payload)
        });

        const beforeCount = Array.isArray(runtime.records) ? runtime.records.length : 0;
        runtime.records = result.records || runtime.records || [];
        addedOnPage = Math.max(0, (runtime.records || []).length - beforeCount);
        currentScrapeRecordsRef = runtime.records;
      } else {
        const recs = annotateRecordsForState(
          extractRecordsHeuristicFromDoc(document, runtime.currentStateLabel || "", seenKeys),
          runtime.currentStateLabel || "",
          window.location.href
        );

        if (recs.length) {
          runtime.records = (runtime.records || []).concat(recs);
          addedOnPage = recs.length;
          currentScrapeRecordsRef = runtime.records;
        }
      }

      resetStateLinksTargetProgress(runtime);
      saveStateLinksRuntime(runtime);

      updateStatusOverlay(
        Math.min(99, getStateLinksRuntimePercent(runtime)),
        `DOM crawl | ${runtime.currentStateLabel}`,
        `${target.label || target.url} | +${addedOnPage} new | Queued ${queuedChildren} deeper links | Total ${(runtime.records || []).length}`
      );

      await advanceStateLinksRuntimeRecursive(runtime);
    }

    async function advanceStateLinksRuntime(runtime) {
      const states = Array.isArray(runtime?.cfg?.states) ? runtime.cfg.states : [];
      currentScrapeRecordsRef = Array.isArray(runtime?.records) ? runtime.records : [];

      if (Array.isArray(runtime.innerLinks) && runtime.innerIndex + 1 < runtime.innerLinks.length) {
        runtime.innerIndex += 1;
        runtime.stage = "locationPage";
        runtime.currentTargetUrl = runtime.innerLinks[runtime.innerIndex].url;
        runtime.currentTargetLabel = runtime.innerLinks[runtime.innerIndex].label || runtime.currentStateLabel || "";
        resetStateLinksTargetProgress(runtime);
        saveStateLinksRuntime(runtime);
        updateStatusOverlay(
          Math.min(99, getStateLinksRuntimePercent(runtime)),
          `Opening ${runtime.currentStateLabel}`,
          `Next live page: ${runtime.currentTargetLabel || runtime.currentTargetUrl}`
        );
        await checkPause();
        await sleep(250);
        markExpectedNavigation({ mode: "stateLinks", url: runtime.currentTargetUrl, reason: "state_links_recursive_target" });
        window.location.assign(runtime.currentTargetUrl);
        return true;
      }

      const nextStateIndex = (Number(runtime.stateIndex) || 0) + 1;
      if (nextStateIndex < states.length) {
        const nextState = states[nextStateIndex] || {};
        runtime.stateIndex = nextStateIndex;
        runtime.stage = "statePage";
        runtime.currentStateUrl = nextState.url || "";
        runtime.currentStateLabel = nextState.label || "";
        runtime.currentTargetUrl = nextState.url || "";
        runtime.currentTargetLabel = nextState.label || "";
        runtime.innerLinks = [];
        runtime.innerIndex = 0;
        resetStateLinksTargetProgress(runtime);
        saveStateLinksRuntime(runtime);
        updateStatusOverlay(
          Math.min(99, getStateLinksRuntimePercent(runtime)),
          `Opening state ${nextStateIndex + 1} of ${states.length}`,
          `${runtime.currentStateLabel} | Locations so far: ${getSyncedStatusCount(runtime.records || [], (runtime.records || []).length)}`
        );
        await checkPause();
        await sleep(250);
        markExpectedNavigation({ mode: "stateLinks", url: runtime.currentStateUrl, reason: "state_links_next_state" });
        window.location.assign(runtime.currentStateUrl);
        return true;
      }

      clearStateLinksArtifacts();
      await finishExtraction(runtime.records || []);
      return false;
    }

    async function continueStateLinksRuntimeOnStatePage(runtime) {
      if (!runtime || !runtime.cfg) return;
      stateLinksCardPattern = runtime.cfg.cardPattern || null;
      stateLinksInnerLinkPattern = runtime.cfg.innerPattern || null;
      stateLinksHasInnerLinks = !!runtime.cfg.hasInnerLinks;
      currentScrapeRecordsRef = Array.isArray(runtime.records) ? runtime.records : [];

      const states = Array.isArray(runtime.cfg.states) ? runtime.cfg.states : [];
      const currentState = states[runtime.stateIndex] || {
        label: runtime.currentStateLabel,
        url: runtime.currentStateUrl
      };

      runtime.currentStateLabel = currentState.label || runtime.currentStateLabel || "";
      runtime.currentStateUrl = currentState.url || runtime.currentStateUrl || window.location.href;

      updateStatusOverlay(
        Math.min(99, getStateLinksRuntimePercent(runtime)),
        `DOM fallback | state ${runtime.stateIndex + 1} of ${states.length || 1}`,
        `${runtime.currentStateLabel} | Preparing live page` +
          (runtime.fallbackReason ? ` | Reason: ${runtime.fallbackReason.replace(/_/g, " ")}` : "")
      );

      if (!isProbablySamePage(window.location.href, runtime.currentStateUrl)) {
        saveStateLinksRuntime(runtime);
        await checkPause();
        markExpectedNavigation({ mode: "stateLinks", url: runtime.currentStateUrl, reason: "state_links_next_state" });
        window.location.assign(runtime.currentStateUrl);
        return;
      }

      await sleep(600);

      let innerLinks = [];
      const branchInfo = detectPageBranch(
        document,
        window.location.href,
        runtime.currentStateLabel || "",
        runtime.cfg.innerPattern || null,
        { allowInner: !!runtime.cfg.hasInnerLinks }
      );
      if (branchInfo.branch === "inner" || branchInfo.branch === "both") {
        innerLinks = ensureSampleInnerFirst(
          runtime.cfg,
          runtime.currentStateUrl,
          runtime.currentStateLabel || "",
          Array.isArray(branchInfo.innerLinks) ? branchInfo.innerLinks : []
        );
      }

      if (innerLinks.length) {
        const directLocationsAlsoVisible = branchInfo.branch === "both";
        runtime.innerLinks = directLocationsAlsoVisible
          ? [{
              url: runtime.currentStateUrl,
              label: runtime.currentStateLabel || runtime.currentStateUrl
            }].concat(
              innerLinks.filter((link) => !isProbablySamePage(link.url, runtime.currentStateUrl))
            )
          : innerLinks;
        runtime.innerIndex = 0;
        runtime.stage = "locationPage";
        runtime.currentTargetUrl = directLocationsAlsoVisible
          ? runtime.currentStateUrl
          : innerLinks[0].url;
        runtime.currentTargetLabel = directLocationsAlsoVisible
          ? runtime.currentStateLabel || runtime.currentStateUrl
          : (innerLinks[0].label || runtime.currentStateLabel || "");
        resetStateLinksTargetProgress(runtime);
        saveStateLinksRuntime(runtime);

        updateStatusOverlay(
          Math.min(99, getStateLinksRuntimePercent(runtime)),
          `DOM fallback | ${runtime.currentStateLabel}`,
          directLocationsAlsoVisible
            ? `Direct locations are visible here too. Scraping this page first, then ${innerLinks.length} inner links.`
            : `Found ${innerLinks.length} inner links. Opening the first live results page.`
        );

        if (!isProbablySamePage(window.location.href, runtime.currentTargetUrl)) {
          await checkPause();
          await sleep(250);
          markExpectedNavigation({ mode: "stateLinks", url: runtime.currentTargetUrl, reason: "state_links_recursive_target" });
          window.location.assign(runtime.currentTargetUrl);
          return;
        }
      } else {
        runtime.innerLinks = [];
        runtime.innerIndex = 0;
        runtime.stage = "locationPage";
        runtime.currentTargetUrl = runtime.currentStateUrl;
        runtime.currentTargetLabel = runtime.currentStateLabel;
        resetStateLinksTargetProgress(runtime);
        saveStateLinksRuntime(runtime);
      }

      await continueStateLinksRuntimeOnLocationPage(runtime);
    }

    async function continueStateLinksRuntimeOnLocationPage(runtime) {
      if (!runtime || !runtime.cfg) return;
      stateLinksCardPattern = runtime.cfg.cardPattern || null;
      stateLinksInnerLinkPattern = runtime.cfg.innerPattern || null;
      stateLinksHasInnerLinks = !!runtime.cfg.hasInnerLinks;
      currentScrapeRecordsRef = Array.isArray(runtime.records) ? runtime.records : [];

      const targetUrl = runtime.currentTargetUrl || window.location.href;
      const targetLabel = getStateLinksCurrentTargetLabel(runtime);
      const states = Array.isArray(runtime.cfg.states) ? runtime.cfg.states : [];

      if (!isProbablySamePage(window.location.href, targetUrl)) {
        saveStateLinksRuntime(runtime);
        await checkPause();
        markExpectedNavigation({ mode: "stateLinks", url: targetUrl, reason: "state_links_location_target" });
        window.location.assign(targetUrl);
        return;
      }

      updateStatusOverlay(
        Math.min(99, getStateLinksRuntimePercent(runtime)),
        `DOM scraping | ${runtime.currentStateLabel}`,
        `${targetLabel || targetUrl} | Locations so far: ${getSyncedStatusCount(runtime.records || [], (runtime.records || []).length)}`
      );

      const seenKeys = rebuildSeenKeysFromRecords(runtime.records || []);
      let containerEl = runtime.domContainerSelector
        ? resolveElementReference(runtime.domContainerSelector, document, {
            visibleOnly: true,
            selector: "main, section, div, article, ul, ol, table, tbody",
            minScore: 8
          })
        : null;
      let itemSelector = runtime.domItemSelector || null;

      if (!containerEl) {
        const inferred = await waitForStateLinksLiveContainer(runtime.cfg.cardPattern || null, runtime.currentStateLabel || "");
        if (inferred && inferred.containerEl) {
          containerEl = inferred.containerEl;
          itemSelector = inferred.itemSelector || null;
          runtime.domContainerSelector = getElementFingerprint(containerEl);
          runtime.domItemSelector = itemSelector || null;
          runtime.domPagerSelector = null;
          saveStateLinksRuntime(runtime);
        }
      }

      if (!containerEl) {
        const recs = annotateRecordsForState(
          extractRecordsHeuristicFromDoc(document, runtime.currentStateLabel || "", seenKeys),
          runtime.currentStateLabel || "",
          window.location.href
        );
        if (recs.length) {
          runtime.records = (runtime.records || []).concat(recs);
          currentScrapeRecordsRef = runtime.records;
          saveStateLinksRuntime(runtime);
        }

        updateStatusOverlay(
          Math.min(99, getStateLinksRuntimePercent(runtime)),
          `DOM scraping | ${runtime.currentStateLabel}`,
          recs.length
            ? `Used page-level fallback on ${targetLabel || targetUrl} | +${recs.length} new | Total: ${runtime.records.length}`
            : `No live card container found on ${targetLabel || targetUrl}. Moving on.`
        );

        await advanceStateLinksRuntime(runtime);
        return;
      }

      runtime.domContainerSelector = getElementFingerprint(containerEl);
      runtime.domItemSelector = itemSelector || null;
      saveStateLinksRuntime(runtime);

      const result = await scrapePaginatedResultsDom({
        filterLabel: runtime.currentStateLabel || "",
        seenKeys,
        allRecords: Array.isArray(runtime.records) ? runtime.records : [],
        containerSelector: runtime.domContainerSelector,
        itemSelector: runtime.domItemSelector || null,
        pagerSelector: runtime.domPagerSelector || null,
        navigationMode: "stateLinks",
        maxPages: 150,
        allowManualFallback: true,
        startStep: Math.max(0, Number(runtime.domSteps) || 0),
        seenPageSignatures: new Set(runtime.domSeenPageSignatures || []),
        seenPageUrls: new Set(runtime.domSeenPageUrls || []),
        progressPrefix: `State ${runtime.stateIndex + 1}/${states.length || 1} | ${runtime.currentStateLabel}`,
        checkpoint: (payload) => saveStateLinksDomCheckpoint(runtime, payload)
      });

      runtime.records = result.records || runtime.records || [];
      currentScrapeRecordsRef = runtime.records;
      resetStateLinksTargetProgress(runtime);
      saveStateLinksRuntime(runtime);

      await advanceStateLinksRuntime(runtime);
    }

    async function beginStateLinksScrape(cfg) {
      // Activate popup blocker for all scraping modes
      if (typeof window.__lsActivatePopupBlocker === "function") {
        try { window.__lsActivatePopupBlocker(); } catch(e) {}
      }
      const normalizedCfg = normalizeStateLinksConfig(cfg || {});
      clearStateLinksRuntime();
      saveStateLinksConfig(normalizedCfg);
      if (shouldUseSidebarHostedSessionUi()) {
        publishSidebarSessionPatch({
          manualSetup: null,
          dropdownSetup: null
        }).catch(() => {});
      }

      const states = Array.isArray(normalizedCfg.states)
        ? normalizedCfg.states.filter((s) => s && s.url)
        : [];
      if (!states.length) {
        alertOnce("No state links found.");
        return;
      }

      scraping = true;
      scrapedData = [];
      currentScrapeRecordsRef = [];
      showStatusOverlay();
      // Establish a sidebar session so the Cancel / Pause buttons in the sidebar
      // panel can reach this scrape via requestModeSessionControl().  Without this
      // call, sidebarSessionId stays null and every cancel attempt fails with
      // "Control session is not ready yet."
      if (shouldUseSidebarHostedSessionUi()) {
        beginSidebarSession("State Links");
      }
      updateStatusOverlay(0, "Starting state-links scrape...", `States found: ${states.length}`);

      stateLinksCardPattern = normalizedCfg.cardPattern || null;
      stateLinksInnerLinkPattern = normalizedCfg.innerPattern || null;
      stateLinksHasInnerLinks = !!normalizedCfg.hasInnerLinks;

      const seenKeys = new Set();
      const allRecords = [];
      currentScrapeRecordsRef = allRecords;
      const runReport = makeRunReport();

      try {
        for (let i = 0; i < states.length; i++) {
          await checkPauseAndCancel();
          runReport.statesVisited += 1;

          const st = states[i];
          const basePercent = (i / Math.max(states.length, 1)) * 100;
          const recordsBeforeState = allRecords.length;

          // Patch 4: per-state run context with expected count from label
          const stateRunContext = {
            stateName: cleanStateLabel(st.name || st.label || st.url),
            expectedCount: Number.isFinite(st.expectedCount) ? Number(st.expectedCount) : null,
            collected: []
          };

          updateStatusOverlay(
            basePercent,
            `State ${i + 1}/${states.length}: ${stateRunContext.stateName}`,
            `Locations so far: ${getSyncedStatusCount(allRecords, seenKeys.size)}${
              stateRunContext.expectedCount ? ` (expect ~${stateRunContext.expectedCount})` : ""
            }`
          );

          let result = null;
          try {
            result = await processStateByFetch(
              st,
              normalizedCfg,
              seenKeys,
              allRecords,
              { stateIndex: i, totalStates: states.length, stateRunContext }
            );
          } catch (err) {
            log(`state-links fetch pass failed for ${st.url}: ${err?.message || "unknown"}`);
            result = { useDomFallback: false, reason: "fetch_processing_failed" };
          }

          currentScrapeRecordsRef = allRecords;

          if (result && result.doneForState && Array.isArray(result.records)) {
            const nonState = allRecords.filter((rec) => cleanInlineWhitespace(rec?.state || "") !== stateRunContext.stateName);
            // splice() is atomic: avoids the momentary empty-array window that
            // .length = 0 followed by .push() creates when currentScrapeRecordsRef
            // is read by concurrent async code between those two statements.
            allRecords.splice(0, allRecords.length, ...nonState, ...result.records);
            currentScrapeRecordsRef = allRecords;
          }

          // Patch 9: log per-state count message after each state
          const addedForState = allRecords.length - recordsBeforeState;
          const stateActualCount = addedForState;
          console.log(buildStateCountMessage(
            stateRunContext.stateName,
            stateRunContext.expectedCount,
            stateActualCount
          ));

          // Expected-count validation — the label "Argentina (2)" advertises 2
          // locations.  If we collected substantially fewer than advertised, flag
          // the state so the user can verify (and we can use the info to decide
          // whether to switch to DOM mode on subsequent states).
          const expected = Number(stateRunContext.expectedCount);
          if (Number.isFinite(expected) && expected > 0) {
            // "Substantially fewer" = less than half of advertised, minimum shortfall of 2.
            const threshold = Math.max(1, Math.floor(expected * 0.5));
            if (addedForState < threshold) {
              if (!Array.isArray(runReport.underScrapedStates)) runReport.underScrapedStates = [];
              runReport.underScrapedStates.push({
                state: st.label || st.url,
                url: st.url,
                expected: expected,
                actual: addedForState
              });
              log(`state-links: ${stateRunContext.stateName} expected ~${expected} but collected ${addedForState}`);
            }
          }

          if (addedForState > 0) {
            runReport.statesWithRecords += 1;
          } else {
            runReport.zeroRecordStates.push({
              state: st.label || st.url,
              url: st.url
            });
          }
          if ((result?.innerLinksCount || 0) > 0) runReport.statesWithInnerLinks += 1;
          runReport.innerPagesVisited += Number(result?.innerPagesVisited || 0);

          if (result && result.useDomFallback) {
            runReport.fetchFallbacks.push({
              state: st.label || st.url,
              url: st.url,
              reason: result.reason || "fallback_disabled"
            });

            // The page is JavaScript-rendered (SPA / React / Next.js etc.) —
            // fetch() only gets the app-shell with no actual directory links.
            // Hand off all remaining states to the DOM-navigation path, which
            // navigates to each page in the real browser tab and waits for JS
            // to render before extracting links and location records.
            const remainingStates = states.slice(i);
            if (remainingStates.length > 0) {
              const firstRemaining = remainingStates[0];
              // Build a runtime snapshot that the DOM path can resume from.
              // Include every record already collected by the fetch pass so
              // nothing is lost when we switch modes mid-loop.
              const domRuntime = makeStateLinksRuntime(
                Object.assign({}, normalizedCfg, { states: remainingStates }),
                allRecords.slice(),
                0,
                "recursivePage",
                {
                  currentStateUrl: firstRemaining.url,
                  currentStateLabel: firstRemaining.label || firstRemaining.url,
                  currentTargetUrl: firstRemaining.url,
                  currentTargetLabel: firstRemaining.label || firstRemaining.url,
                  currentTargetDepth: 0,
                  pendingTargets: [],
                  visitedTargetUrls: [],
                  fallbackReason: result.reason || "js_rendered_page"
                }
              );
              saveStateLinksRuntime(domRuntime);
              currentScrapeRecordsRef = allRecords;

              updateStatusOverlay(
                Math.min(99, basePercent),
                "Switching to live-DOM mode — page requires JavaScript",
                `${firstRemaining.label || firstRemaining.url} | Navigating now...`
              );

              scraping = false;
              markExpectedNavigation({
                mode: "stateLinks",
                url: firstRemaining.url,
                reason: "state_links_dom_fallback_switch"
              });
              await sleep(400);
              window.location.assign(firstRemaining.url);
              return; // DOM-navigation path takes over; fetch loop ends here
            }
          }
        }

        runReport.totalRecords = allRecords.length;
        console.log("[LocationScraper] state-links run report", runReport);
        currentScrapeRecordsRef = allRecords;
        clearStateLinksArtifacts();
        await finishExtraction(allRecords);
      } catch (err) {
        // A cancel error means the user deliberately stopped the run — don't
        // show an error overlay or re-throw; just clean up quietly.
        if (err && err.isCancelError) {
          currentScrapeRecordsRef = allRecords;
          clearStateLinksArtifacts();
          return;
        }
    safeConsoleError("State-links scrape failed:", err);
        runReport.totalRecords = allRecords.length;
        console.log("[LocationScraper] state-links run report", runReport);
        currentScrapeRecordsRef = allRecords;
        scrapedData = allRecords;
        scraping = false;
        clearStateLinksArtifacts();
        updateStatusOverlay(100, "State-links scrape failed", err?.message || "Unknown error");
        throw err;
      }
    }

    function saveStateLinksConfig(cfg) {
      try {
        sessionStorage.setItem(STATE_LINKS_CONFIG_KEY, JSON.stringify(cfg));
      } catch (e) {
        log(`state-links config save skipped (${e?.message || "unknown"})`);
      }
    }

    function loadStateLinksConfig() {
      try {
        const raw = sessionStorage.getItem(STATE_LINKS_CONFIG_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
      } catch (e) {
        return null;
      }
    }

    async function runStateLinksPhaseOnStatePage(cfg) {
      if (!cfg) return;

      cfg = normalizeStateLinksConfig({
        ...cfg,
        hasInnerLinks: true,
        innerPattern: null,
        sampleInnerUrl: null,
        sampleInnerLabel: "",
        cardPattern: null,
        step: "scraping"
      });
      saveStateLinksConfig(cfg);

      alertOnce(
        "State links mode now crawls nested directory links automatically and extracts location cards without extra setup. Starting scrape now."
      );
      beginStateLinksScrape(cfg);
    }

    async function runStateLinksPhaseOnLocationPage(cfg) {
      if (!cfg) return;

      cfg = normalizeStateLinksConfig({
        ...cfg,
        hasInnerLinks: true,
        innerPattern: null,
        sampleInnerUrl: null,
        sampleInnerLabel: "",
        cardPattern: null,
        step: "scraping"
      });
      saveStateLinksConfig(cfg);

      alertOnce(
        "Automatically detecting nested directory pages and location cards. Starting scrape now."
      );
      beginStateLinksScrape(cfg);
    }

    async function resumeStateLinksManualSetupIfNeeded() {
      const setup = loadStateLinksManualSetup();
      if (!setup || setup.mode !== "manual") return false;
      setSidebarModeHint("state_links");

      const shouldResumeViaIntent = consumeExpectedNavigation(
        "stateLinksManualSetup",
        window.location.href
      );
      const setupUrl = normalizeUrl(setup.currentUrl || "", window.location.href);
      const matchesSetupUrl = setupUrl
        ? urlLooselyMatches(setupUrl, window.location.href)
        : false;

      if (!shouldResumeViaIntent && !matchesSetupUrl) return false;

      await continueStateLinksManualSetup(setup);
      return true;
    }

    async function resumeStateLinksWizardIfNeeded() {
      const resumedManualSetup = await resumeStateLinksManualSetupIfNeeded();
      if (resumedManualSetup) return;

      // Use the async loader so we can recover from chrome.storage.local when
      // sessionStorage was wiped by a tab crash, extension reload, or mobile eviction.
      const runtime = await loadStateLinksRuntimeAsync();
      const cfg = loadStateLinksConfig();
      if (!runtime && !cfg) return;

      const shouldResume = consumeExpectedNavigation("stateLinks", window.location.href);
      if (!shouldResume) {
        clearStateLinksArtifacts();
        return;
      }

      if (runtime && runtime.stage) {
        if (runtime.stage === "recursivePage") {
          await continueStateLinksRuntimeRecursive(runtime);
          return;
        }
        if (runtime.stage === "statePage") {
          await continueStateLinksRuntimeOnStatePage(runtime);
          return;
        }
        if (runtime.stage === "locationPage") {
          await continueStateLinksRuntimeOnLocationPage(runtime);
          return;
        }
      }

      if (!cfg || !cfg.step) return;

      if (cfg.step === "onStatePage") {
        runStateLinksPhaseOnStatePage(cfg);
      } else if (cfg.step === "onLocationPage") {
        runStateLinksPhaseOnLocationPage(cfg);
      } else if (cfg.step === "scraping") {
        beginStateLinksScrape(cfg);
      }
    }
    // When the script loads, check if we just navigated as part of the wizard
    resumeStateLinksWizardIfNeeded();

