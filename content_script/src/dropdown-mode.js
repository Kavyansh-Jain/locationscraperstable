// ============================================================================
// Dropdown Mode — Production-grade guided dropdown extraction
// ============================================================================
// This module orchestrates a multi-step wizard that:
//   1. Lets the user pick one or more dropdown controls (native <select> or
//      custom widgets like Ant Design, React-Select, Select2, Chosen, etc.)
//   2. Optionally captures a GO/Search submit button
//   3. Previews the first filter combination to verify cards appear
//   4. Lets the user click a sample location card to identify the container
//   5. Optionally captures pagination controls
//   6. Iterates every dropdown combination, scraping locations from each
//
// Architecture: receives all external dependencies via the `deps` object so
// the module is self-contained. Functions from the parent IIFE closure that
// are referenced here MUST be listed in the deps contract below.
// ============================================================================

function createDropdownMode(deps) {
  // ── Dependency extraction with validation ──────────────────────────────
  const {
    // Required — will throw if missing
    sleep,
    log,
    alertOnce,
    customConfirm,
    updateStatusOverlay,
    setStatusOverlayLiveDetail,
    scrapeAllPagesForCurrentFilter,
    waitForContainerUpdate,
    buildCssSelector,
    startSinglePick,
    askForPaginationSelector,
    finishExtraction,
    hideStatusOverlay,

    // Closure-scope references that the module needs at runtime.
    // These were previously accessed as implicit closure vars (bug).
    // Now they are explicitly required in the deps contract.
    shouldUseSidebarHostedSessionUi,
    publishSidebarSessionPatch,
    getSidebarSessionControlsState,
    getElementFingerprint,
    resolveElementReference,
    findBestCardsContainerFromClick,
    parseManualRecordFromElement,
    cleanAndDedupeRecords,
    scrapeAllPagesByFetching,
    safeConsoleError,

    // Mutable shared state references — passed as getter/setter pairs
    // so we don't hold stale references.
    getCurrentScrapeRecords,
    setCurrentScrapeRecords,
    getIsScrapePaused,
  } = deps;

  // Safe fallback for customConfirm
  const customConfirmFn =
    typeof customConfirm === "function"
      ? customConfirm
      : async (msg) => !!window.confirm(msg);

  // ── Named timing constants ─────────────────────────────────────────────
  const SELECT_OPTION_TIMEOUT_MS = 5000;
  const MAX_OPTIONS_PER_DROPDOWN = 500;
  const MAX_COMBINATIONS = 3000;
  const FIRST_OPTION_MAX_WAIT_MS = 7000;
  const DEPENDENT_OPTIONS_WAIT_MS = 1800;
  const PREVIEW_RESULTS_WAIT_MS = 9000;
  const OPEN_RETRY_MAX_ATTEMPTS = 8;
  const SUBMIT_ENABLE_WAIT_MS = 7000;
  const POST_OPTION_SELECT_DELAY_MS = 120;
  const POST_SUBMIT_CLICK_DELAY_MS = 180;
  const POST_NATIVE_FOCUS_DELAY_MS = 120;
  const POST_ANT_CLICK_DELAY_MS = 180;
  const POST_GENERIC_CLICK_DELAY_MS = 150;
  const POST_POINTER_DELAY_MS = 150;
  const POST_KEYBOARD_DELAY_MS = 200;
  const CONTAINER_POLL_INTERVAL_MS = 120;
  const PREVIEW_POLL_INTERVAL_MS = 250;
  const INTER_DROPDOWN_DELAY_MS = 500;
  const PREVIEW_INTER_DROPDOWN_DELAY_MS = 1000;
  const EMPTY_FILTER_WARNING_THRESHOLD_PCT = 30;


  // =========================================================================
  // V1 CORE ENGINE — Fast, synchronous, native <select> operations
  // =========================================================================

  /** Returns an array of {value, text} for non-placeholder <option> elements. */
  function v1_getUsableOptions(selectEl) {
    const opts = Array.from(selectEl.options || []);
    return opts
      .map((o) => ({
        value: o.value,
        text: (o.text || "").trim(),
      }))
      .filter((o) => o.value && o.text && !/^select\b/i.test(o.text));
  }

  /**
   * Sets a native <select> to the given value/text and fires input+change.
   * Returns {value, text} on success, null on failure.
   */
  function v1_setSelectToOption(selectEl, value, text) {
    if (!selectEl) return null;

    const options = Array.from(selectEl.options || []);
    if (!options.length) return null;

    let target =
      (value && options.find((o) => o.value === value)) ||
      (text && options.find((o) => normalizeSpaces(o.text) === normalizeSpaces(text)));

    if (!target && (value || text)) return null;

    // If neither value nor text given, pick the first option with real content
    if (!target) {
      target = options.find((o) => o.value && normalizeSpaces(o.text));
    }
    if (!target) return null;

    const idx = options.indexOf(target);
    const alreadySelected =
      selectEl.selectedIndex === idx ||
      normalizeSpaces(selectEl.value) === normalizeSpaces(target.value);

    if (!alreadySelected) {
      selectEl.focus();
      selectEl.selectedIndex = idx;
      target.selected = true;
      selectEl.value = target.value;
    }
    emitInputAndChange(selectEl);

    return {
      value: target.value,
      text: (target.text || "").trim(),
    };
  }


  // =========================================================================
  // SHARED UTILITIES
  // =========================================================================

  /** Checks whether an element is visually rendered and not hidden. */
  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect?.();
    if (!r) return false;
    const style = window.getComputedStyle(el);
    const opacity = Number(style.opacity || "1");
    return (
      r.width > 0 &&
      r.height > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      opacity > 0.01
    );
  }

  /** Collapses all whitespace to single spaces and trims. */
  function normalizeSpaces(s) {
    return (s || "").toString().replace(/\s+/g, " ").trim();
  }

  /** Dispatches both 'input' and 'change' events on an element. */
  function emitInputAndChange(el) {
    if (!el) return;
    ["input", "change"].forEach((type) => {
      try {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
      } catch (_ignored) { /* DOM event dispatch can throw in edge cases */ }
    });
  }

  /** Updates the live detail line in the sidebar status overlay. */
  function setDropdownLiveDetail(line) {
    if (typeof setStatusOverlayLiveDetail !== "function") return;
    setStatusOverlayLiveDetail(String(line || "").trim());
  }


  // ── Wizard step-tracker state ──────────────────────────────────────────
  const dropdownSetupRuntime = {
    phase: "pickDropdown",
    dropdownCount: 0,
    needsSubmitButton: null,
    hasPagination: null,
  };

  /** Phase ordering for the wizard stepper UI. */
  const PHASE_ORDER = [
    "pickDropdown",
    "confirmAddDropdown",
    "confirmSubmitNeed",
    "pickSubmitButton",
    "previewCheck",
    "pickLocationCard",
    "paginationCheck",
    "pickPagination",
    "scraping",
    "completed",
  ];

  /**
   * Builds the step array for the sidebar wizard stepper.
   * Each step has {index, title, state: "done"|"current"|"locked"}.
   */
  function buildDropdownSetupSteps(setup) {
    const phase = String(setup?.phase || "");
    const dropdownCount = Math.max(0, Number(setup?.dropdownCount) || 0);
    const needsSubmitButton = setup?.needsSubmitButton === true ? true : (setup?.needsSubmitButton === false ? false : null);
    const hasPagination = setup?.hasPagination === true ? true : (setup?.hasPagination === false ? false : null);

    const phaseIndex = PHASE_ORDER.indexOf(phase);
    const reached = (targetPhase) => {
      const targetIndex = PHASE_ORDER.indexOf(targetPhase);
      if (targetIndex < 0 || phaseIndex < 0) return false;
      return phaseIndex >= targetIndex;
    };

    const steps = [];

    // Dynamic "Select Dropdown N" steps
    const activePickIndex = Math.max(1, dropdownCount + (phase === "pickDropdown" ? 1 : 0));
    for (let index = 1; index <= activePickIndex; index += 1) {
      let stateValue = "locked";
      if (phase === "pickDropdown") {
        stateValue = index < activePickIndex ? "done" : (index === activePickIndex ? "current" : "locked");
      } else if (index <= dropdownCount) {
        stateValue = "done";
      }
      steps.push({
        index: steps.length + 1,
        title: `Select Dropdown ${index}`,
        state: stateValue,
      });
    }

    // Confirm Dropdown Setup
    const isSetupDecisionPhase = phase === "confirmAddDropdown" || phase === "confirmSubmitNeed";
    steps.push({
      index: steps.length + 1,
      title: "Confirm Dropdown Setup",
      state: isSetupDecisionPhase ? "current" : (reached("pickSubmitButton") || reached("previewCheck") ? "done" : "locked"),
    });

    // Select GO/Search Button (conditional)
    const shouldShowPickSubmitStep = needsSubmitButton === true || phase === "pickSubmitButton" || reached("previewCheck");
    if (shouldShowPickSubmitStep) {
      steps.push({
        index: steps.length + 1,
        title: "Select GO/Search Button",
        state: phase === "pickSubmitButton" ? "current" : (reached("previewCheck") ? "done" : "locked"),
      });
    }

    // Preview Check
    steps.push({
      index: steps.length + 1,
      title: "Preview Check",
      state: phase === "previewCheck" ? "current" : (reached("pickLocationCard") ? "done" : "locked"),
    });

    // Select Location Card
    steps.push({
      index: steps.length + 1,
      title: "Select Location Card",
      state: phase === "pickLocationCard" ? "current" : (reached("paginationCheck") ? "done" : "locked"),
    });

    // Confirm Pagination
    steps.push({
      index: steps.length + 1,
      title: "Confirm Pagination",
      state: phase === "paginationCheck" ? "current" : (reached("scraping") || reached("completed") ? "done" : "locked"),
    });

    // Select Pagination Controls (conditional)
    const shouldShowPickPaginationStep = hasPagination === true || phase === "pickPagination" || reached("scraping");
    if (shouldShowPickPaginationStep) {
      steps.push({
        index: steps.length + 1,
        title: "Select Pagination Controls",
        state: phase === "pickPagination" ? "current" : (reached("scraping") || reached("completed") ? "done" : "locked"),
      });
    }

    // Run & Scrape
    steps.push({
      index: steps.length + 1,
      title: "Run & Scrape",
      state: phase === "completed" ? "done" : (phase === "scraping" ? "current" : "locked"),
    });

    // Ensure at least one step is marked current
    if (!steps.some((step) => step.state === "current")) {
      const firstLocked = steps.findIndex((step) => step.state === "locked");
      if (firstLocked >= 0) {
        steps[firstLocked].state = "current";
      } else if (steps.length) {
        steps[steps.length - 1].state = "current";
      }
    }
    return steps;
  }

  /** Returns a human-readable main status line for the given phase. */
  function getDropdownSetupMainLine(phase, dropdownCount) {
    const lines = {
      pickDropdown: `Select dropdown ${Math.max(1, dropdownCount + 1)} on the page.`,
      confirmAddDropdown: `Dropdown ${Math.max(1, dropdownCount)} selected. Decide whether to add another dropdown.`,
      confirmSubmitNeed: "Confirm whether GO/Search button is required.",
      pickSubmitButton: "Select GO/Search button.",
      previewCheck: "Preview filters and confirm cards visibility.",
      pickLocationCard: "Select one sample location card.",
      paginationCheck: "Confirm whether pagination controls are present.",
      pickPagination: "Select pagination controls.",
      scraping: "Dropdown setup complete. Running scrape\u2026",
      completed: "Dropdown extraction completed.",
    };
    return lines[phase] || "Dropdown setup in progress.";
  }

  /**
   * Publishes the current dropdown wizard state to the sidebar session UI.
   * Integrates live scrape controls (pause/download) from the parent runtime.
   */
  function publishDropdownSetupState(phase, patch) {
    if (typeof shouldUseSidebarHostedSessionUi !== "function" || !shouldUseSidebarHostedSessionUi()) {
      return;
    }
    const updates = patch && typeof patch === "object" ? patch : {};

    // Update local runtime tracker
    if (typeof phase === "string" && phase) {
      dropdownSetupRuntime.phase = phase;
    }
    if (Object.prototype.hasOwnProperty.call(updates, "dropdownCount")) {
      dropdownSetupRuntime.dropdownCount = Math.max(0, Number(updates.dropdownCount) || 0);
    }
    if (Object.prototype.hasOwnProperty.call(updates, "needsSubmitButton")) {
      dropdownSetupRuntime.needsSubmitButton =
        updates.needsSubmitButton === true ? true : (updates.needsSubmitButton === false ? false : null);
    }
    if (Object.prototype.hasOwnProperty.call(updates, "hasPagination")) {
      dropdownSetupRuntime.hasPagination =
        updates.hasPagination === true ? true : (updates.hasPagination === false ? false : null);
    }

    const safePhase = String(dropdownSetupRuntime.phase || "pickDropdown");
    const safeCount = Math.max(0, Number(dropdownSetupRuntime.dropdownCount) || 0);

    // Use live scrape state for pause/download visibility
    const currentRecords = typeof getCurrentScrapeRecords === "function" ? getCurrentScrapeRecords() : [];
    const hasRowsNow = Array.isArray(currentRecords) && currentRecords.length > 0;
    const isPaused = typeof getIsScrapePaused === "function" ? getIsScrapePaused() : false;
    const liveControls = typeof getSidebarSessionControlsState === "function"
      ? getSidebarSessionControlsState()
      : { canPause: false, canCancel: true, canDownload: false, hasRows: false };

    const statusPatch = Object.assign({
      badge: safePhase === "completed" ? "Completed" : (isPaused ? "Paused" : (safePhase === "scraping" ? "Running" : "Setup")),
      progressPct: safePhase === "completed" ? 100 : (safePhase === "scraping" ? 5 : 0),
      mainLine: getDropdownSetupMainLine(safePhase, safeCount),
      subLine: `Dropdowns selected: ${safeCount}`,
      liveDetail: "",
      isPaused: isPaused,
    }, updates.status && typeof updates.status === "object" ? updates.status : {});

    const controlsPatch = Object.assign({
      canPause: safePhase === "scraping",
      canCancel: safePhase !== "completed",
      canDownload: liveControls.canDownload,
      hasRows: hasRowsNow,
    }, updates.controls && typeof updates.controls === "object" ? updates.controls : {});

    if (typeof publishSidebarSessionPatch === "function") {
      publishSidebarSessionPatch({
        manualSetup: null,
        dropdownSetup: {
          phase: safePhase,
          dropdownCount: safeCount,
          needsSubmitButton: dropdownSetupRuntime.needsSubmitButton,
          hasPagination: dropdownSetupRuntime.hasPagination,
          steps: buildDropdownSetupSteps(dropdownSetupRuntime),
        },
        status: statusPatch,
        controls: controlsPatch,
      }).catch(() => {});
    }
  }


  // =========================================================================
  // DOM INTERACTION HELPERS
  // =========================================================================

  /** Checks if a computed cursor style suggests the element is interactive. */
  function styleLooksClickable(el) {
    const style = window.getComputedStyle(el);
    return style.cursor === "pointer" || style.cursor === "default";
  }

  /** Programmatically clicks an element with focus, click, MouseEvent. */
  function clickElement(el) {
    if (!el) return;
    try { el.focus?.(); } catch (_) {}
    try { el.click?.(); } catch (_) {}
    try {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    } catch (_) {}
  }

  /** Removes the extension's toast notification stack from the DOM. */
  function dismissActiveToasts() {
    const stack = document.getElementById("location-scraper-toast-stack");
    if (!stack) return;
    try { stack.remove(); } catch (_) {
      try { stack.innerHTML = ""; } catch (__) {}
    }
  }

  /**
   * Given a user-clicked element, walks up/down to find the actual
   * submit-capable control (button, input[type=submit], etc.).
   */
  function coerceSubmitControl(el) {
    if (!el) return null;
    const SUBMIT_SELECTOR = "button, a, [role='button'], input[type='submit'], input[type='button'], input[type='image']";
    if (el.matches?.(SUBMIT_SELECTOR)) return el;
    const up = el.closest?.(SUBMIT_SELECTOR);
    if (up) return up;
    const down = el.querySelector?.(SUBMIT_SELECTOR);
    if (down) return down;
    return null;
  }

  /**
   * Resolves a previously-captured submit button reference back to a live
   * DOM element, trying multiple strategies (live ref, fingerprint, selector).
   */
  function resolveSubmitElement(submitRef) {
    if (!submitRef) return null;

    // Strategy 1: Cached live element reference
    if (submitRef?.liveEl && submitRef.liveEl.isConnected) {
      const liveControl = coerceSubmitControl(submitRef.liveEl) || submitRef.liveEl;
      if (liveControl && isVisible(liveControl)) return liveControl;
    }

    // Strategy 2: Fingerprint-based resolution
    const fingerprint = submitRef?.fingerprint && typeof submitRef.fingerprint === "object"
      ? submitRef.fingerprint : submitRef;

    if (typeof resolveElementReference === "function") {
      try {
        const resolved = resolveElementReference(fingerprint, document, {
          visibleOnly: true,
          selector: "button, input, a, [role='button'], [type='submit']",
          minScore: 8,
        });
        if (resolved) {
          const submitControl = coerceSubmitControl(resolved) || resolved;
          if (submitControl) return submitControl;
        }
      } catch (e) {
        log(`resolveSubmitElement: fingerprint resolution failed \u2014 ${e?.message || "unknown"}`);
      }
    }

    // Strategy 3: CSS selector from wrapper object
    if (typeof submitRef === "object" && submitRef?.selector && typeof submitRef.selector === "string") {
      try {
        const byWrappedSelector = document.querySelector(submitRef.selector);
        if (byWrappedSelector) {
          return coerceSubmitControl(byWrappedSelector) || byWrappedSelector;
        }
      } catch (e) {
        log(`resolveSubmitElement: selector "${submitRef.selector}" failed \u2014 ${e?.message || "unknown"}`);
      }
    }

    // Strategy 4: Plain string selector
    if (typeof submitRef === "string") {
      try {
        const bySelector = document.querySelector(submitRef);
        return coerceSubmitControl(bySelector) || bySelector;
      } catch (_) { return null; }
    }
    return null;
  }

  /** Checks if a control is disabled via property, ARIA, or CSS class. */
  function isDisabledControl(el) {
    if (!el) return true;
    if (el.disabled) return true;
    if (normalizeSpaces(el.getAttribute?.("aria-disabled") || "").toLowerCase() === "true") return true;
    if (/\bdisabled\b/.test(normalizeSpaces(el.className || "").toLowerCase())) return true;
    return false;
  }

  /** Polls until the submit element is visible and enabled, or times out. */
  async function waitForEnabledSubmitElement(submitRef, timeoutMs = SUBMIT_ENABLE_WAIT_MS) {
    const deadline = Date.now() + Math.max(1200, Number(timeoutMs) || SUBMIT_ENABLE_WAIT_MS);
    while (Date.now() < deadline) {
      const submitEl = resolveSubmitElement(submitRef);
      if (submitEl && isVisible(submitEl) && !isDisabledControl(submitEl)) return submitEl;
      await sleep(150);
    }
    return null;
  }

  /**
   * Clicks a submit button for preview purposes, intercepting form submission
   * to prevent full-page navigation on GET forms.
   */
  async function clickSubmitForPreview(submitEl) {
    if (!submitEl) return { clicked: false, preventedNavigation: false };

    try { submitEl.scrollIntoView?.({ block: "center", inline: "center" }); } catch (_) {}
    try { submitEl.focus?.(); } catch (_) {}

    const form = submitEl.form || submitEl.closest?.("form");
    const method = normalizeSpaces(form?.getAttribute?.("method") || form?.method || "get").toLowerCase();
    const canNavigateByForm = !!form && (!method || method === "get");

    if (canNavigateByForm) {
      let prevented = false;
      const onSubmitCapture = (event) => {
        prevented = true;
        try { event.preventDefault(); } catch (_) {}
        try { event.stopPropagation(); } catch (_) {}
      };

      try { form.addEventListener("submit", onSubmitCapture, true); } catch (_) {}
      try { submitEl.click?.(); } catch (_) {}
      await sleep(POST_OPTION_SELECT_DELAY_MS);
      try { form.removeEventListener("submit", onSubmitCapture, true); } catch (_) {}
      return { clicked: true, preventedNavigation: prevented };
    }

    try { submitEl.click?.(); } catch (_) {}
    return { clicked: true, preventedNavigation: false };
  }


  // =========================================================================
  // PREVIEW RESULT DETECTION
  // =========================================================================

  /** Scans the page for visible location result cards using common selectors. */
  function getVisiblePreviewResultCards() {
    const selectors = [
      "#sales-rep-locator-results .result",
      "#results-list .result",
      "#results-list > ul > li",
      "[id*='results'] .result",
      "[class*='results'] .result",
      "[class*='location-card']",
      "[class*='store-card']",
      "[data-location]",
      "[data-store]",
    ];

    const seen = new Set();
    const cards = [];
    for (const selector of selectors) {
      let nodes = [];
      try { nodes = Array.from(document.querySelectorAll(selector)); } catch (_) { continue; }
      for (const node of nodes) {
        if (!node || seen.has(node)) continue;
        seen.add(node);
        if (!isVisible(node)) continue;
        const text = normalizeSpaces(node.innerText || node.textContent || "");
        if (text.length < 20) continue;

        let parseable = false;
        if (typeof parseManualRecordFromElement === "function") {
          try { parseable = !!parseManualRecordFromElement(node); } catch (_) {}
        }

        if (!parseable) {
          const hasSignal =
            /\b(phone|fax|email|address|suite|street|road|avenue|ave|blvd|drive|dr|zip)\b/i.test(text) ||
            /\d{3}/.test(text);
          if (!hasSignal) continue;
        }

        cards.push(node);
      }
    }
    return cards;
  }

  /** Checks if the page shows a "no results" state. */
  function hasVisibleNoResultsState() {
    const selectors = [
      "#results-count",
      "#sales-rep-locator-results",
      "[id*='results']",
      "[class*='results']",
      "[class*='locator-results']",
    ];
    const noResultsRe =
      /\bno results?\b|\b0 results?\b|\bnothing found\b|\bno locations?\b|\bno records?\b|\bno reps?\b/i;

    for (const selector of selectors) {
      let nodes = [];
      try { nodes = Array.from(document.querySelectorAll(selector)); } catch (_) { continue; }
      for (const node of nodes) {
        if (!node || !isVisible(node)) continue;
        const text = normalizeSpaces(node.innerText || node.textContent || "");
        if (text && noResultsRe.test(text)) return true;
      }
    }
    return false;
  }

  /** Waits for preview result cards or a "no results" state. */
  async function waitForPreviewResultState(timeoutMs = PREVIEW_RESULTS_WAIT_MS) {
    const deadline = Date.now() + Math.max(2500, Number(timeoutMs) || PREVIEW_RESULTS_WAIT_MS);
    while (Date.now() < deadline) {
      const cards = getVisiblePreviewResultCards();
      if (cards.length) return { state: "cards", cardCount: cards.length };
      if (hasVisibleNoResultsState()) return { state: "empty", cardCount: 0 };
      await sleep(PREVIEW_POLL_INTERVAL_MS);
    }
    return { state: "timeout", cardCount: 0 };
  }


  // =========================================================================
  // ADAPTER OPTION SELECTION WITH TIMEOUT GUARD
  // =========================================================================

  async function selectOptionWithTimeout(adapter, value, text, timeoutMs, contextLabel) {
    if (!adapter || typeof adapter.selectOption !== "function") {
      return { applied: null, timedOut: false, failed: true };
    }

    const waitMs = Math.max(1000, Number(timeoutMs) || SELECT_OPTION_TIMEOUT_MS);
    let timer = null;
    const TIMEOUT_SENTINEL = { __timeout: true };
    const label = contextLabel || "Dropdown";

    const guardedSelection = Promise.resolve()
      .then(() => adapter.selectOption(value, text))
      .then((applied) => ({ ok: true, applied }))
      .catch((err) => ({ ok: false, err }));

    try {
      const winner = await Promise.race([
        guardedSelection,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(TIMEOUT_SENTINEL), waitMs);
        }),
      ]);

      if (winner === TIMEOUT_SENTINEL) {
        log(`${label}: option selection exceeded ${waitMs}ms. Treating as no-op.`);
        return { applied: null, timedOut: true, failed: true };
      }

      if (!winner.ok) {
        log(`${label}: option selection failed \u2014 ${winner.err?.message || "unknown"}`);
        return { applied: null, timedOut: false, failed: true, error: winner.err };
      }

      return { applied: winner.applied || null, timedOut: false, failed: !winner.applied };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }


  // =========================================================================
  // ADAPTER 1: NATIVE <select>
  // =========================================================================

  function makeNativeSelectAdapter(selectEl, selector) {
    function getUsableOptions() {
      return v1_getUsableOptions(selectEl);
    }

    function selectOption(value, text) {
      return v1_setSelectToOption(selectEl, value, text);
    }

    function selectOptionSilently(value, text) {
      if (!selectEl) return null;
      const options = Array.from(selectEl.options || []);
      if (!options.length) return null;

      let target =
        (value && options.find((o) => o.value === value)) ||
        (text && options.find((o) => normalizeSpaces(o.text) === normalizeSpaces(text)));
      if (!target) target = options.find((o) => o.value && normalizeSpaces(o.text));
      if (!target) return null;

      const idx = options.indexOf(target);
      try { selectEl.focus?.(); } catch (_) {}
      selectEl.selectedIndex = idx;
      target.selected = true;
      selectEl.value = target.value;
      return { value: target.value, text: (target.text || "").trim() };
    }

    function summarize(index) {
      const texts = getUsableOptions().map((o) => o.text);
      const sample = texts.slice(0, 8);
      let msg =
        `Dropdown #${index} selected.\nType: native dropdown\n` +
        `I found ${texts.length} usable options.\n\nExample values:\n` +
        (sample.length ? sample.join(", ") : "(no visible options)");
      if (texts.length > sample.length) msg += `\n\u2026 and ${texts.length - sample.length} more.`;
      alertOnce(msg);
      return true;
    }

    return {
      kind: "native",
      selector,
      rootEl: selectEl,
      summarize,
      getUsableOptions,
      selectOption,
      selectOptionSilently,
    };
  }


  // =========================================================================
  // ADAPTER 2: CUSTOM WIDGETS (Ant Design, React-Select, Select2, etc.)
  // =========================================================================

  function isProbablyCustomDropdown(el) {
    if (!el) return false;
    if (el.tagName === "SELECT") return false;

    const role = (el.getAttribute?.("role") || "").toLowerCase();
    const ariaHaspopup = (el.getAttribute?.("aria-haspopup") || "").toLowerCase();
    const ariaExpanded = el.getAttribute?.("aria-expanded");
    const cls = (el.className || "").toString().toLowerCase();

    if (role === "combobox" || role === "listbox") return true;
    if (ariaHaspopup === "listbox" || ariaHaspopup === "menu") return true;
    if (ariaExpanded === "true" || ariaExpanded === "false") return true;
    if (cls.includes("react-select") || cls.includes("select2") || cls.includes("dropdown") || cls.includes("multiselect") || cls.includes("chosen")) return true;

    const tag = el.tagName;
    if (tag === "BUTTON") return true;
    if ((tag === "DIV" || tag === "SPAN") && styleLooksClickable(el)) return true;
    if (tag === "INPUT") return true;
    return false;
  }

  function isAntSelectElement(el) {
    if (!el) return false;
    if (el.closest?.(".ant-select")) return true;
    if ((el.className || "").toString().toLowerCase().includes("ant-select")) return true;
    const controls = (el.getAttribute?.("aria-controls") || "").toLowerCase();
    const owns = (el.getAttribute?.("aria-owns") || "").toLowerCase();
    return /rc_select_/.test(controls) || /rc_select_/.test(owns);
  }

  function resolveCustomDropdownTrigger(el) {
    if (!el) return null;
    const antRoot = el.closest?.(".ant-select");
    if (antRoot) return antRoot.querySelector?.(".ant-select-selector") || antRoot;

    if ((el.getAttribute?.("role") || "").toLowerCase() === "combobox") {
      const host = el.closest?.("[class*='select'], [class*='dropdown'], [role='combobox']");
      if (host) return host;
    }
    return el;
  }

  function getDropdownControlIds(triggerEl, actionEl) {
    const ids = new Set();
    for (const root of [triggerEl, actionEl].filter(Boolean)) {
      const candidates = [root].concat(Array.from(root.querySelectorAll?.("[role='combobox'], input[aria-controls], input[aria-owns]") || []));
      for (const node of candidates) {
        const controls = (node.getAttribute?.("aria-controls") || "").trim();
        const owns = (node.getAttribute?.("aria-owns") || "").trim();
        if (controls) ids.add(controls);
        if (owns) ids.add(owns);
      }
    }
    return Array.from(ids);
  }

  function findOpenOptionsContainer(triggerEl, actionEl) {
    for (const id of getDropdownControlIds(triggerEl, actionEl)) {
      const c = document.getElementById(id);
      if (c && isVisible(c)) return c;
    }

    const visibleListbox = Array.from(document.querySelectorAll('[role="listbox"]')).find(isVisible);
    if (visibleListbox) return visibleListbox;

    const libraryCandidates = [
      ".select2-container--open .select2-results__options", ".select2-dropdown",
      ".react-select__menu", ".react-select__menu-list",
      ".ant-select-dropdown:not(.ant-select-dropdown-hidden)", ".ant-select-dropdown",
      ".dropdown-menu.show", ".dropdown-menu[style*='display: block']",
      ".chosen-container .chosen-drop", ".chosen-container-active .chosen-drop",
    ];
    for (const sel of libraryCandidates) {
      try { const el = document.querySelector(sel); if (el && isVisible(el)) return el; } catch (_) {}
    }

    const panels = Array.from(document.querySelectorAll("ul, div, section"))
      .filter(isVisible)
      .filter((n) => {
        const role = (n.getAttribute?.("role") || "").toLowerCase();
        if (role === "listbox" || role === "menu") return true;
        const cls = (n.className || "").toString().toLowerCase();
        return cls.includes("menu") || cls.includes("dropdown") || cls.includes("options");
      });

    if (!panels.length) return null;
    const tr = (actionEl || triggerEl).getBoundingClientRect?.();
    if (!tr) return panels[0];

    panels.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (Math.abs(ra.top - tr.bottom) + Math.abs(ra.left - tr.left)) -
             (Math.abs(rb.top - tr.bottom) + Math.abs(rb.left - tr.left));
    });
    return panels[0] || null;
  }

  function isDropdownAlreadyOpen(triggerEl, actionEl) {
    return !!findOpenOptionsContainer(triggerEl, actionEl);
  }

  function getVisibleAntDropdownRoots() {
    return Array.from(document.querySelectorAll(".ant-select-dropdown")).filter((el) => {
      if (!el) return false;
      if (el.classList?.contains("ant-select-dropdown-hidden")) return false;
      return isVisible(el) || !!normalizeSpaces(el.innerText || el.textContent || "");
    });
  }

  function extractOptionsFromContainer(container) {
    if (!container) return [];

    const isAntContainer =
      container.closest?.(".ant-select-dropdown") ||
      (container.className || "").toString().toLowerCase().includes("ant-select") ||
      /^rc_select_/i.test(container.id || "");

    let optionEls = [];
    if (isAntContainer) {
      optionEls = Array.from(container.querySelectorAll(".ant-select-item-option, .ant-select-item-option-content"));
      if (!optionEls.length) {
        for (const root of getVisibleAntDropdownRoots()) {
          optionEls.push(...Array.from(root.querySelectorAll(".ant-select-item-option, .ant-select-item-option-content")));
        }
      }
    }
    if (!optionEls.length) optionEls = Array.from(container.querySelectorAll('[role="option"]'));
    if (!optionEls.length) optionEls = Array.from(container.querySelectorAll("li, [data-value], [data-testid*='option']"));

    const opts = optionEls
      .map((el) => {
        const host = el.closest?.("[role='option'], .ant-select-item-option") || el;
        const text = normalizeSpaces(host.innerText || host.textContent || el.innerText || el.textContent || "");
        const value = host.getAttribute?.("data-value") || host.getAttribute?.("data-id") || host.getAttribute?.("value") || text;
        const disabled = host.getAttribute?.("aria-disabled") === "true" || (host.className || "").toString().toLowerCase().includes("disabled");
        const inVisibleAntDropdown = !!host.closest?.(".ant-select-dropdown:not(.ant-select-dropdown-hidden)") || !!el.closest?.(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
        const visible = isVisible(host) || isVisible(el) || inVisibleAntDropdown;
        return { el: host, text, value, disabled, visible };
      })
      .filter((o) => o.text && !/^select\b/i.test(o.text) && o.visible && !o.disabled);

    const seen = new Set();
    const deduped = [];
    for (const o of opts) {
      const key = `${o.value}::${o.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(o);
    }
    return deduped;
  }

  function makeCustomWidgetAdapter(triggerEl, selector) {
    const actionEl = resolveCustomDropdownTrigger(triggerEl) || triggerEl;
    const isAntSelect = isAntSelectElement(triggerEl) || isAntSelectElement(actionEl);
    let lastNoOptionsState = false;
    let lastBlankState = false;

    function dispatchPointerSequence(el) {
      if (!el) return;
      const r = el.getBoundingClientRect?.();
      const x = r ? r.left + r.width / 2 : 10;
      const y = r ? r.top + r.height / 2 : 10;
      const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
      try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
      try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
      try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
      try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
      try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
    }

    function dispatchKeyboardOpen(el) {
      if (!el) return;
      try { el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true })); } catch (_) {}
    }

    function inspectNoOptionsState(container) {
      const raw = normalizeSpaces(container?.innerText || container?.textContent || "");
      const explicitNoOptions =
        /\bno options?\b|\bno results?\b|\bnothing found\b|\bnot found\b|\bno data\b|\bempty\b/.test(raw.toLowerCase()) ||
        !!container?.querySelector?.(".ant-select-item-empty, .select2-results__message, .no-options, .no-results, [class*='no-option'], [class*='no-result'], [class*='empty']");
      return { explicitNoOptions: !!explicitNoOptions, blankState: raw.length === 0 };
    }

    async function getOptionsContainer(maxWaitMs = 1400) {
      const deadline = Date.now() + Math.max(240, Number(maxWaitMs) || 1400);
      while (Date.now() < deadline) {
        const c = findOpenOptionsContainer(triggerEl, actionEl);
        if (c) {
          if (extractOptionsFromContainer(c).length) return c;
          const noState = inspectNoOptionsState(c);
          if (noState.explicitNoOptions || noState.blankState) return c;
          for (const antRoot of getVisibleAntDropdownRoots()) {
            if (extractOptionsFromContainer(antRoot).length) return antRoot;
            const antNoState = inspectNoOptionsState(antRoot);
            if (antNoState.explicitNoOptions || antNoState.blankState) return antRoot;
          }
        }
        await sleep(CONTAINER_POLL_INTERVAL_MS);
      }
      return null;
    }

    async function openUntilOptionsVisible(timeoutMs = SELECT_OPTION_TIMEOUT_MS) {
      const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || SELECT_OPTION_TIMEOUT_MS);

      if (isDropdownAlreadyOpen(triggerEl, actionEl)) {
        const existing = await getOptionsContainer(Math.min(1200, Math.max(240, deadline - Date.now())));
        if (existing) return existing;
      }

      for (let attempt = 0; attempt < OPEN_RETRY_MAX_ATTEMPTS && Date.now() < deadline; attempt++) {
        try { actionEl.scrollIntoView?.({ block: "center", inline: "center" }); } catch (_) {}
        try { actionEl.focus?.(); } catch (_) {}

        if (isAntSelect) {
          clickElement(actionEl);
          await sleep(POST_ANT_CLICK_DELAY_MS);
          dispatchKeyboardOpen(actionEl);
          await sleep(POST_ANT_CLICK_DELAY_MS);
        } else {
          clickElement(actionEl);
          await sleep(POST_GENERIC_CLICK_DELAY_MS);
          dispatchPointerSequence(actionEl);
          await sleep(POST_POINTER_DELAY_MS);
          dispatchKeyboardOpen(actionEl);
          await sleep(POST_KEYBOARD_DELAY_MS);
        }

        const container = await getOptionsContainer(Math.min(1400, Math.max(240, deadline - Date.now())));
        if (container) {
          if (extractOptionsFromContainer(container).length) return container;
          const noState = inspectNoOptionsState(container);
          if (noState.explicitNoOptions || noState.blankState) return container;
        }
        await sleep(250);
      }
      return null;
    }

    async function getUsableOptionsAsync(timeoutMs = SELECT_OPTION_TIMEOUT_MS) {
      lastNoOptionsState = false;
      lastBlankState = false;
      const container = await openUntilOptionsVisible(timeoutMs);
      if (!container) return [];
      const opts = extractOptionsFromContainer(container);
      if (!opts.length) {
        const state = inspectNoOptionsState(container);
        lastNoOptionsState = !!state.explicitNoOptions;
        lastBlankState = !!state.blankState;
      }
      return opts.map((o) => ({ value: o.value, text: o.text }));
    }

    async function selectOption(value, text) {
      const container = await openUntilOptionsVisible();
      if (!container) return null;
      const opts = extractOptionsFromContainer(container);
      if (!opts.length) return null;

      let target =
        (value && opts.find((o) => o.value === value)) ||
        (text && opts.find((o) => normalizeSpaces(o.text) === normalizeSpaces(text)));
      if (!target && (value || text)) return null;
      if (!target) target = opts[0];
      if (!target) return null;

      try { target.el.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
      dispatchPointerSequence(target.el);
      await sleep(POST_OPTION_SELECT_DELAY_MS);
      try { triggerEl.dispatchEvent(new Event("change", { bubbles: true })); } catch (_) {}
      try { actionEl.dispatchEvent(new Event("change", { bubbles: true })); } catch (_) {}
      return { value: target.value, text: target.text };
    }

    async function summarize(index) {
      const opts = await getUsableOptionsAsync();
      const texts = opts.map((o) => o.text);
      const sample = texts.slice(0, 8);
      let msg =
        `Dropdown #${index} selected.\nType: ${isAntSelect ? "Ant Design Select" : "custom widget"}\n` +
        `I found ${texts.length} usable options.\n\nExample values:\n` +
        (sample.length ? sample.join(", ") : "(no visible options)");
      if (texts.length > sample.length) msg += `\n\u2026 and ${texts.length - sample.length} more.`;
      alertOnce(msg);
      return true;
    }

    return {
      kind: isAntSelect ? "ant-select" : "custom",
      selector,
      rootEl: actionEl,
      summarize,
      getUsableOptionsAsync,
      hasNoOptionsState: () => lastNoOptionsState,
      hasBlankOptionsState: () => lastBlankState,
      selectOption,
    };
  }


  // =========================================================================
  // MAIN WIZARD & SCRAPING LOGIC
  // =========================================================================

  async function buildDropdownAdapterFromPick({ element, selector }, indexForUX) {
    if (!element) return null;
    if (element.tagName === "SELECT") {
      const adapter = makeNativeSelectAdapter(element, selector);
      adapter.summarize(indexForUX);
      return adapter;
    }
    if (isProbablyCustomDropdown(element)) {
      const adapter = makeCustomWidgetAdapter(element, selector);
      await adapter.summarize(indexForUX);
      return adapter;
    }
    alertOnce("That element doesn't look like a supported dropdown.");
    return null;
  }

  /**
   * CORE EXTRACTION ENGINE
   * Iterates all dropdown filter combinations, scraping locations from each.
   */
  async function runGuidedDropdownExtractionMulti(
    dropdownAdapters, recordsContainerSelector, recordsItemSelector, submitSelector, paginationSelector
  ) {
    if (!dropdownAdapters.length) {
      alertOnce("No dropdowns were selected.");
      return [];
    }

    const optionCapWarningShown = new Set();

    function getSyncedStatusCount(records, fallbackCount) {
      try {
        if (Array.isArray(records)) {
          return typeof cleanAndDedupeRecords === "function" ? cleanAndDedupeRecords(records).length : records.length;
        }
      } catch (_) {}
      return Number(fallbackCount) || 0;
    }

    function normalizeOptionSet(options, max = MAX_OPTIONS_PER_DROPDOWN) {
      const list = Array.isArray(options) ? options : [];
      const seen = new Set();
      const out = [];
      for (const opt of list) {
        if (!opt) continue;
        const value = normalizeSpaces(opt.value);
        const text = normalizeSpaces(opt.text);
        if (!value && !text) continue;
        const key = `${value}::${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ value: opt.value, text: opt.text });
      }
      return { options: out.slice(0, max), totalUnique: out.length, truncated: out.length > max };
    }

    async function getOptionsForAdapter(adapter, level, timeoutMs) {
      if (!adapter) return [];
      const raw = adapter.kind === "native" ? adapter.getUsableOptions() : await adapter.getUsableOptionsAsync(timeoutMs);
      const normalized = normalizeOptionSet(raw, MAX_OPTIONS_PER_DROPDOWN);
      if (normalized.truncated) {
        const levelNum = Number.isFinite(Number(level)) ? Number(level) + 1 : 1;
        const warnKey = `${adapter.selector || adapter.kind || "dropdown"}::${levelNum}`;
        if (!optionCapWarningShown.has(warnKey)) {
          optionCapWarningShown.add(warnKey);
          alertOnce(`Dropdown level ${levelNum} has ${normalized.totalUnique} options. Using first ${MAX_OPTIONS_PER_DROPDOWN}.`);
        }
      }
      return normalized.options;
    }

    async function getOptionsForAdapterWithRetry(adapter, level) {
      const waitBudgetMs = level > 0 ? DEPENDENT_OPTIONS_WAIT_MS : SELECT_OPTION_TIMEOUT_MS;
      const deadline = Date.now() + waitBudgetMs;
      let options = await getOptionsForAdapter(adapter, level, waitBudgetMs);
      if (options.length) return options;
      if (adapter?.hasNoOptionsState?.() || adapter?.hasBlankOptionsState?.()) return [];

      while (Date.now() < deadline) {
        await sleep(220);
        options = await getOptionsForAdapter(adapter, level, Math.min(900, Math.max(220, deadline - Date.now())));
        if (options.length) return options;
        if (adapter?.hasNoOptionsState?.() || adapter?.hasBlankOptionsState?.()) return [];
      }
      log(`Dropdown level ${level + 1}: options remained empty after waiting.`);
      return options;
    }

    function areAllDropdownAdaptersNative(dds) {
      const list = Array.isArray(dds) ? dds : [];
      return list.length > 0 && list.every((d) => d?.adapter?.kind === "native");
    }

    function buildGetFormSubmitUrl(submitSelectorRef) {
      if (!submitSelectorRef) return "";
      const submitEl = resolveSubmitElement(submitSelectorRef);
      if (!submitEl) return "";
      const form = submitEl.form || submitEl.closest?.("form");
      if (!form) return "";
      const method = normalizeSpaces(form.getAttribute?.("method") || form.method || "get").toLowerCase();
      if (method && method !== "get") return "";
      let targetUrl;
      try { targetUrl = new URL(form.getAttribute?.("action") || form.action || window.location.href, window.location.href); } catch (_) { return ""; }
      if (!targetUrl) return "";
      targetUrl.search = "";
      let formData;
      try { formData = new FormData(form); } catch (_) { return ""; }
      for (const pair of formData.entries()) {
        const key = normalizeSpaces(pair?.[0]);
        const value = normalizeSpaces(pair?.[1]);
        if (key && value) targetUrl.searchParams.set(key, value);
      }
      return targetUrl.href;
    }

    async function clickSubmitWithoutNavigation(submitSelectorRef) {
      if (!submitSelectorRef) return false;
      const submitEl = resolveSubmitElement(submitSelectorRef);
      if (!submitEl) return false;
      const form = submitEl.form || submitEl.closest?.("form");
      let submitBlocked = false;
      const onSubmitCapture = (event) => {
        submitBlocked = true;
        try { event.preventDefault(); } catch (_) {}
        try { event.stopPropagation(); } catch (_) {}
      };
      if (form) { try { form.addEventListener("submit", onSubmitCapture, true); } catch (_) {} }
      try { clickElement(submitEl); await sleep(POST_SUBMIT_CLICK_DELAY_MS); } finally {
        if (form) { try { form.removeEventListener("submit", onSubmitCapture, true); } catch (_) {} }
      }
      return submitBlocked || !!form;
    }

    // Build dropdown-option mapping
    const dropdowns = [];
    for (let i = 0; i < dropdownAdapters.length; i++) {
      dropdowns.push({ adapter: dropdownAdapters[i], initialOptions: await getOptionsForAdapter(dropdownAdapters[i], i) });
    }

    if (!dropdowns.length || !dropdowns[0].initialOptions.length) {
      alertOnce("No usable dropdown options were found.");
      return [];
    }

    let totalCombosRaw = 1;
    dropdowns.forEach((d) => (totalCombosRaw *= Math.max(1, d.initialOptions.length || 0)));
    const totalCombos = Math.max(1, Math.min(totalCombosRaw, MAX_COMBINATIONS));
    let combosVisited = 0;
    const seenKeys = new Set();
    const allRecords = [];
    const processedCombinationKeys = new Set();
    let emptyFilterCount = 0;
    let skippedFilterCount = 0;

    // GAP 1: Warn user if combinations exceed cap
    if (totalCombosRaw > MAX_COMBINATIONS) {
      alertOnce(
        `This search has ${totalCombosRaw.toLocaleString()} filter combinations. ` +
        `The scraper will cover the first ${MAX_COMBINATIONS.toLocaleString()} automatically. ` +
        `To scrape more, narrow the dropdowns or run multiple sessions.`,
        { tone: "warning", durationMs: 7000 }
      );
    }

    // GAP 2: Note pre-skipped adapters
    const preSkippedAdapters = dropdownAdapters.filter((ad) => !!ad?.skipForNow);
    if (preSkippedAdapters.length) {
      setDropdownLiveDetail(`Note: ${preSkippedAdapters.length} dropdown(s) skipped from setup. Will retry after main scrape.`);
    }

    updateStatusOverlay(0, "Starting dropdown scrape\u2026",
      `Dropdowns: ${dropdowns.length} | Planned filters: ${totalCombos} | Locations so far: 0`);
    setDropdownLiveDetail(`Preparing filter combinations | Dropdowns: ${dropdowns.length} | Planned: ${totalCombos}`);

    // GAP 4+5: Incremental sync so pause/cancel show partial results
    function syncPartialRecords() {
      try {
        const cleaned = typeof cleanAndDedupeRecords === "function" ? cleanAndDedupeRecords(allRecords) : allRecords.slice();
        if (typeof setCurrentScrapeRecords === "function") setCurrentScrapeRecords(Array.isArray(cleaned) ? cleaned : allRecords.slice());
      } catch (_) {
        if (typeof setCurrentScrapeRecords === "function") setCurrentScrapeRecords(allRecords.slice());
      }
    }

    async function traverse(level, labels) {
      if (level >= dropdowns.length) {
        if (combosVisited >= MAX_COMBINATIONS) return;
        const label = labels.join(" / ") || "filter";
        const comboKey = normalizeSpaces(label).toLowerCase();
        if (comboKey && processedCombinationKeys.has(comboKey)) return;
        if (comboKey) processedCombinationKeys.add(comboKey);

        combosVisited++;
        const currentTotal = getSyncedStatusCount(allRecords, seenKeys.size);
        const pendingFilters = Math.max(0, totalCombos - combosVisited);
        updateStatusOverlay((combosVisited / totalCombos) * 100,
          `Scraping filter ${combosVisited} of ${totalCombos}`,
          `Current filter: ${label} | Locations so far: ${currentTotal}`);
        setDropdownLiveDetail(`Checked ${combosVisited}/${totalCombos} | Pending ${pendingFilters} | Locations: ${currentTotal}`);

        // Submit button handling
        let fetchStartUrl = "";
        const canUseGetFormFetch = !!submitSelector && areAllDropdownAdaptersNative(dropdowns) && typeof scrapeAllPagesByFetching === "function";

        if (submitSelector) {
          setDropdownLiveDetail(`Applying filter ${combosVisited}/${totalCombos} via GO/Search\u2026`);
          if (canUseGetFormFetch) {
            await clickSubmitWithoutNavigation(submitSelector);
            fetchStartUrl = buildGetFormSubmitUrl(submitSelector);
          }
          if (!fetchStartUrl) {
            const btn = resolveSubmitElement(submitSelector);
            if (btn) {
              clickElement(btn);
              if (typeof waitForContainerUpdate === "function") await waitForContainerUpdate(recordsContainerSelector, 5000);
              await sleep(500);
            } else {
              await sleep(2000);
            }
          }
        } else {
          if (typeof waitForContainerUpdate === "function") await waitForContainerUpdate(recordsContainerSelector, 4000);
          else await sleep(1600);
        }

        // Scrape current filter
        if (fetchStartUrl) {
          try {
            const recs = await scrapeAllPagesByFetching({
              filterLabel: label, seenKeys, containerSelector: recordsContainerSelector,
              itemSelector: recordsItemSelector, maxPages: 200, pagerSelector: paginationSelector, startUrl: fetchStartUrl,
            });
            allRecords.push(...recs);
            if (!recs || recs.length === 0) emptyFilterCount++;
            syncPartialRecords();
            return;
          } catch (e) {
            log(`Dropdown filter "${label}": fetch failed (${e?.message || "unknown"}). Falling back to DOM.`);
          }
        }

        try {
          const recs = await scrapeAllPagesForCurrentFilter(
            label, seenKeys, recordsContainerSelector, recordsItemSelector, paginationSelector, 200, { allowManualFallback: true }
          );
          allRecords.push(...recs);
          if (!recs || recs.length === 0) emptyFilterCount++;
        } catch (e) {
          log(`Dropdown filter "${label}": scrape failed (${e?.message || "unknown"}).`);
          emptyFilterCount++;
        }
        syncPartialRecords();
        return;
      }

      const d = dropdowns[level];
      const levelOptions = level === 0 ? d.initialOptions : await getOptionsForAdapterWithRetry(d.adapter, level);

      if (!levelOptions.length) {
        if (level > 0 && labels.length) await traverse(dropdowns.length, labels);
        return;
      }

      for (const opt of levelOptions) {
        if (combosVisited >= MAX_COMBINATIONS) return;
        const currentPath = labels.concat(opt.text).join(" / ");
        updateStatusOverlay(Math.min(99, (combosVisited / totalCombos) * 100), "Selecting filters\u2026",
          `Current: ${currentPath} | Locations: ${getSyncedStatusCount(allRecords, seenKeys.size)}`);

        const selection = await selectOptionWithTimeout(d.adapter, opt.value, opt.text, SELECT_OPTION_TIMEOUT_MS, `Level ${level + 1} (${opt.text})`);
        if (selection.timedOut) { await traverse(dropdowns.length, labels.concat(opt.text)); continue; }
        if (!selection.applied) continue;

        if (typeof waitForContainerUpdate === "function" && recordsContainerSelector) await waitForContainerUpdate(recordsContainerSelector, 3000);
        else await sleep(1400);

        await traverse(level + 1, labels.concat(selection.applied.text || opt.text));
      }
    }

    await traverse(0, []);

    // GAP 2: Retry previously-skipped dropdowns
    const skippedAdapters = dropdownAdapters.filter((ad) => !!ad?.skipForNow);
    if (skippedAdapters.length) {
      setDropdownLiveDetail(`Retrying ${skippedAdapters.length} previously-skipped dropdown(s)\u2026`);
      for (let si = 0; si < skippedAdapters.length; si++) {
        const ad = skippedAdapters[si];
        let retryOpts = [];
        try {
          retryOpts = ad.kind === "native"
            ? (ad.getUsableOptions ? ad.getUsableOptions() : [])
            : await (ad.getUsableOptionsAsync ? ad.getUsableOptionsAsync(FIRST_OPTION_MAX_WAIT_MS) : []);
        } catch (_) {}
        if (retryOpts && retryOpts.length) {
          ad.skipForNow = false;
          ad.skipReason = "";
          setDropdownLiveDetail(`Retry succeeded for dropdown ${si + 1}: ${retryOpts.length} options. Re-scraping\u2026`);
          const savedDropdowns = dropdowns.splice(0, dropdowns.length, { adapter: ad, initialOptions: retryOpts });
          try { await traverse(0, [`retry-${si + 1}`]); } catch (_) {}
          dropdowns.splice(0, dropdowns.length, ...savedDropdowns);
          syncPartialRecords();
        } else {
          setDropdownLiveDetail(`Retry failed for dropdown ${si + 1}: still no options.`);
          skippedFilterCount++;
        }
      }
    }

    // GAP 3: Warn if many filters returned empty
    if (emptyFilterCount > 0 && combosVisited > 0) {
      const pct = Math.round((emptyFilterCount / combosVisited) * 100);
      if (pct >= EMPTY_FILTER_WARNING_THRESHOLD_PCT) {
        alertOnce(
          `${emptyFilterCount} of ${combosVisited} filters returned no results (${pct}%). ` +
          `Check your GO/Search button or results container setup.`,
          { tone: "warning", durationMs: 7000 }
        );
      }
    }

    const finalCount = typeof cleanAndDedupeRecords === "function" ? cleanAndDedupeRecords(allRecords).length : allRecords.length;
    updateStatusOverlay(100, "Dropdown scrape finished.",
      `Checked ${Math.min(combosVisited, totalCombos)}/${totalCombos} filters | Total locations: ${finalCount}`);
    setDropdownLiveDetail(`Completed | Filters: ${Math.min(combosVisited, totalCombos)}/${totalCombos} | Locations: ${finalCount}`);
    return allRecords;
  }


  // =========================================================================
  // WIZARD ENTRY POINT
  // =========================================================================

  function startDropdownWizard() {
    const dropdownAdapters = [];
    let recordsContainerSelector = null;
    let recordsItemSelector = null;
    let dropdownSubmitSelector = null;
    let paginationSelector = null;

    dropdownSetupRuntime.phase = "pickDropdown";
    dropdownSetupRuntime.dropdownCount = 0;
    dropdownSetupRuntime.needsSubmitButton = null;
    dropdownSetupRuntime.hasPagination = null;
    publishDropdownSetupState("pickDropdown", { dropdownCount: 0, needsSubmitButton: null, hasPagination: null });

    function markDropdownTemporarilySkipped(adapter, index, reason) {
      if (!adapter) return;
      adapter.skipForNow = true;
      adapter.skipReason = reason || `No options within ${Math.round(FIRST_OPTION_MAX_WAIT_MS / 1000)}s`;
      updateStatusOverlay?.(Math.min(92, 8 + index * 5), `Dropdown #${index} configured`, `Skipped: ${adapter.skipReason}`);
      setDropdownLiveDetail(`Dropdown #${index} skipped | ${adapter.skipReason}`);
    }

    function hasUsableNativeSelection(adapter) {
      const selectEl = adapter?.rootEl;
      if (!selectEl || adapter?.kind !== "native") return false;
      const selectedOption = selectEl.options?.[selectEl.selectedIndex] || null;
      const value = normalizeSpaces(selectEl.value || selectedOption?.value || "");
      const text = normalizeSpaces(selectedOption?.text || "");
      return !!(value && text && !/\bselect\b|\bchoose\b|\bplease select\b/i.test(text));
    }

    async function ensureNativeSelectionCommitted(adapter, index) {
      if (!adapter || adapter.kind !== "native") return true;
      if (hasUsableNativeSelection(adapter)) { emitInputAndChange(adapter.rootEl); return true; }
      const usable = adapter.getUsableOptions ? adapter.getUsableOptions() : [];
      const firstOpt = usable?.[0];
      if (!firstOpt) { markDropdownTemporarilySkipped(adapter, index, "No usable options right now"); return false; }
      const selection = await selectOptionWithTimeout(adapter, firstOpt.value, firstOpt.text, SELECT_OPTION_TIMEOUT_MS, `Dropdown #${index} re-apply`);
      if (selection?.applied) { emitInputAndChange(adapter.rootEl); return true; }
      if (typeof adapter.selectOptionSilently === "function") {
        const fallback = adapter.selectOptionSilently(firstOpt.value, firstOpt.text);
        if (fallback) { emitInputAndChange(adapter.rootEl); return true; }
      }
      return false;
    }

    async function autoSelectFirstOptionImmediately(adapter, index) {
      if (!adapter) return null;
      let firstOpt = null;
      try {
        if (adapter.kind === "native") {
          const usable = adapter.getUsableOptions?.() || [];
          firstOpt = usable[0] || null;
        } else {
          const opts = await (adapter.getUsableOptionsAsync?.(FIRST_OPTION_MAX_WAIT_MS) || []);
          firstOpt = opts[0] || null;
        }
      } catch (_) { firstOpt = null; }

      if (!firstOpt) {
        const reason = adapter.hasNoOptionsState?.() ? "No options available" : (adapter.hasBlankOptionsState?.() ? "Options blank" : `No options within ${Math.round(FIRST_OPTION_MAX_WAIT_MS / 1000)}s`);
        markDropdownTemporarilySkipped(adapter, index, reason);
        return null;
      }

      try {
        if (adapter.kind !== "native" && adapter.getUsableOptionsAsync) { await adapter.getUsableOptionsAsync(); await sleep(450); }
        else if (adapter.kind === "native" && adapter.rootEl) { try { adapter.rootEl.focus?.(); adapter.rootEl.click?.(); } catch (_) {} await sleep(POST_NATIVE_FOCUS_DELAY_MS); }

        const selection = await selectOptionWithTimeout(adapter, firstOpt.value, firstOpt.text, SELECT_OPTION_TIMEOUT_MS, `Dropdown #${index}`);
        let applied = selection.applied || (selection.timedOut ? { value: firstOpt.value, text: firstOpt.text } : null);
        if (!applied && adapter.kind === "native" && typeof adapter.selectOptionSilently === "function") applied = adapter.selectOptionSilently(firstOpt.value, firstOpt.text);
        if (applied && adapter.kind === "native") emitInputAndChange(adapter.rootEl);
        if (applied) {
          updateStatusOverlay?.(Math.min(90, 8 + index * 5), `Dropdown #${index} configured`,
            selection.timedOut ? `Continued with ${applied.text || firstOpt.text}` : `Selected: ${applied.text || firstOpt.text}`);
          setDropdownLiveDetail(`Dropdown #${index} | ${applied.text || firstOpt.text}`);
          await sleep(INTER_DROPDOWN_DELAY_MS);
          return applied;
        }
      } catch (_) {}
      return null;
    }

    function startExtraction() {
      const activeDropdowns = dropdownAdapters.filter((ad) => !ad?.skipForNow);
      publishDropdownSetupState("scraping", { dropdownCount: dropdownAdapters.length, controls: { canPause: true, canCancel: true, canDownload: false, hasRows: false } });
      setDropdownLiveDetail(`Starting extraction | Active: ${activeDropdowns.length}/${dropdownAdapters.length}`);

      runGuidedDropdownExtractionMulti(activeDropdowns, recordsContainerSelector, recordsItemSelector, dropdownSubmitSelector, paginationSelector)
        .then(async (records) => {
          await finishExtraction(records);
          const currentRecords = typeof getCurrentScrapeRecords === "function" ? getCurrentScrapeRecords() : [];
          const hasRows = Array.isArray(currentRecords) && currentRecords.length > 0;
          publishDropdownSetupState("completed", {
            dropdownCount: dropdownAdapters.length,
            status: { badge: "Completed", progressPct: 100, mainLine: "Dropdown extraction completed." },
            controls: { canPause: false, canCancel: false, canDownload: hasRows, hasRows },
          });
        })
        .catch((err) => {
          if (typeof safeConsoleError === "function") safeConsoleError(err);
          else try { console.error("[dropdown-mode]", err); } catch (_) {}
          const msg = err?.message || String(err || "Unknown error");
          alertOnce("Error: " + msg);
          setDropdownLiveDetail("Dropdown extraction failed.");
          const currentRecords = typeof getCurrentScrapeRecords === "function" ? getCurrentScrapeRecords() : [];
          const hasRows = Array.isArray(currentRecords) && currentRecords.length > 0;
          publishDropdownSetupState("scraping", {
            dropdownCount: dropdownAdapters.length,
            status: { badge: "Needs attention", mainLine: "Extraction failed.", subLine: msg },
            controls: { canPause: false, canCancel: false, canDownload: hasRows, hasRows },
          });
          hideStatusOverlay?.();
        });
    }

    async function previewFirstOptionsThenContinue() {
      if (!dropdownAdapters.length) return;
      publishDropdownSetupState("previewCheck", { dropdownCount: dropdownAdapters.length });
      updateStatusOverlay?.(0, "Preparing preview\u2026", "Selecting first option in each dropdown\u2026");

      const chosen = [];
      for (let i = 0; i < dropdownAdapters.length; i++) {
        const ad = dropdownAdapters[i];
        setDropdownLiveDetail(`Preview | Dropdown ${i + 1}/${dropdownAdapters.length}`);
        if (ad?.skipForNow) { chosen.push(`(skipped: ${ad.skipReason || "no options"})`); continue; }

        let firstOpt = null;
        if (ad.kind === "native") { firstOpt = (ad.getUsableOptions() || [])[0] || null; }
        else { firstOpt = (await ad.getUsableOptionsAsync(FIRST_OPTION_MAX_WAIT_MS) || [])[0] || null; }

        if (firstOpt) {
          const sel = await selectOptionWithTimeout(ad, firstOpt.value, firstOpt.text, SELECT_OPTION_TIMEOUT_MS, `Preview #${i + 1}`);
          if (sel.timedOut) { chosen.push(`${firstOpt.text} (timeout)`); }
          else if (sel.applied) { if (ad.kind === "native") emitInputAndChange(ad.rootEl); chosen.push(sel.applied.text || firstOpt.text); }
          else if (ad.kind === "native" && typeof ad.selectOptionSilently === "function") {
            const fb = ad.selectOptionSilently(firstOpt.value, firstOpt.text);
            if (fb) { emitInputAndChange(ad.rootEl); chosen.push(fb.text || firstOpt.text); } else chosen.push("(skipped)");
          } else { chosen.push("(skipped)"); }
          await sleep(PREVIEW_INTER_DROPDOWN_DELAY_MS);
        } else {
          const reason = ad.hasNoOptionsState?.() ? "No options" : (ad.hasBlankOptionsState?.() ? "Options blank" : `No options within ${Math.round(FIRST_OPTION_MAX_WAIT_MS / 1000)}s`);
          markDropdownTemporarilySkipped(ad, i + 1, reason);
          chosen.push(`(skipped: ${reason})`);
        }
      }

      // Verify native selections committed
      for (let i = 0; i < dropdownAdapters.length; i++) {
        const ad = dropdownAdapters[i];
        if (!ad || ad.skipForNow || ad.kind !== "native") continue;
        await ensureNativeSelectionCommitted(ad, i + 1);
      }
      await sleep(200);

      // Preview helpers
      const applyPreviewOptionToAdapter = async (adapter, option, contextLabel) => {
        if (!adapter || !option) return null;
        const sel = await selectOptionWithTimeout(adapter, option.value, option.text, SELECT_OPTION_TIMEOUT_MS, contextLabel);
        let applied = sel?.applied || null;
        if (!applied && adapter.kind === "native" && typeof adapter.selectOptionSilently === "function") applied = adapter.selectOptionSilently(option.value, option.text);
        if (applied && adapter.kind === "native") emitInputAndChange(adapter.rootEl);
        return applied;
      };

      const getLastActiveDropdownInfo = async () => {
        for (let i = dropdownAdapters.length - 1; i >= 0; i--) {
          const ad = dropdownAdapters[i];
          if (!ad || ad.skipForNow) continue;
          const options = ad.kind === "native" ? (ad.getUsableOptions?.() || []) : (await ad.getUsableOptionsAsync?.(FIRST_OPTION_MAX_WAIT_MS) || []);
          if (options.length) return { dropdownIndex: i, adapter: ad, options, currentOptionIndex: 0 };
        }
        return null;
      };

      const runPreviewAttempt = async (reasonLabel) => {
        let state = { state: "unknown", cardCount: 0 };
        if (dropdownSubmitSelector) {
          const previewSubmit = await waitForEnabledSubmitElement(dropdownSubmitSelector, SUBMIT_ENABLE_WAIT_MS);
          if (previewSubmit) {
            await clickSubmitForPreview(previewSubmit);
            state = await waitForPreviewResultState(PREVIEW_RESULTS_WAIT_MS);
          }
        } else {
          state = await waitForPreviewResultState(PREVIEW_RESULTS_WAIT_MS);
        }
        setDropdownLiveDetail(state.state === "cards" ? `Preview: ${state.cardCount} cards visible` : (state.state === "empty" ? "Preview: no results" : "Preview: timeout"));
        return state;
      };

      let previewResultState = await runPreviewAttempt("initial");
      const lastDropdownInfo = await getLastActiveDropdownInfo();

      // Preview retry loop
      while (true) {
        const stateHint = previewResultState.state === "cards" ? `Detected cards: ${previewResultState.cardCount}` : (previewResultState.state === "empty" ? "No results" : "Loading/timeout");
        const visibleNow = await customConfirmFn(
          `Are location cards visible now?\n\n${stateHint}\nPreview: ${chosen.join(" / ")}\n\nOK = cards visible\nCancel = try next option`,
          { title: "Preview Check", eyebrow: "Dropdown mode", okText: "Yes, cards visible", cancelText: "No, try next option" }
        );
        if (visibleNow) break;

        if (!lastDropdownInfo?.adapter) {
          alertOnce("No configurable dropdown for auto-retry.\nPlease adjust filters manually, then click a sample card.");
          break;
        }

        const nextOptionIndex = Number(lastDropdownInfo.currentOptionIndex || 0) + 1;
        if (nextOptionIndex >= lastDropdownInfo.options.length) {
          const manualContinue = await customConfirmFn(
            "No more options in the last dropdown.\nManually change filters until cards are visible.\n\nOK = re-check, Cancel = continue anyway",
            { title: "Preview Check", eyebrow: "Dropdown mode", okText: "Re-check now", cancelText: "Continue anyway" }
          );
          if (!manualContinue) break;
          previewResultState = await runPreviewAttempt("manual-recheck");
          continue;
        }

        const nextOption = lastDropdownInfo.options[nextOptionIndex];
        const appliedNext = await applyPreviewOptionToAdapter(lastDropdownInfo.adapter, nextOption, `Preview retry #${lastDropdownInfo.dropdownIndex + 1}`);
        lastDropdownInfo.currentOptionIndex = nextOptionIndex;
        if (appliedNext) {
          chosen[lastDropdownInfo.dropdownIndex] = appliedNext.text || nextOption.text || chosen[lastDropdownInfo.dropdownIndex];
          for (let i = 0; i < dropdownAdapters.length; i++) {
            const ad = dropdownAdapters[i];
            if (!ad || ad.skipForNow || ad.kind !== "native") continue;
            await ensureNativeSelectionCommitted(ad, i + 1);
          }
          await sleep(220);
        }
        previewResultState = await runPreviewAttempt(`retry-${nextOptionIndex + 1}`);
      }

      // Transition to location card pick
      publishDropdownSetupState("pickLocationCard", { dropdownCount: dropdownAdapters.length });
      updateStatusOverlay?.(100, "Preview ready.", `Preview: ${chosen.join(" / ")}`);
      setDropdownLiveDetail("Waiting for sample location card click.");

      startSinglePick("Click one location card in the results.", ({ element }) => {
        let containerEl = element?.parentElement || element;
        let inferredItemSelector = null;
        if (typeof findBestCardsContainerFromClick === "function") {
          try {
            const best = findBestCardsContainerFromClick(element);
            if (best?.containerEl) { containerEl = best.containerEl; inferredItemSelector = best.itemSelector || null; }
          } catch (e) { log(`findBestCardsContainerFromClick: ${e?.message || "unknown"}`); }
        }
        recordsContainerSelector = typeof getElementFingerprint === "function" ? getElementFingerprint(containerEl) : buildCssSelector(containerEl);
        recordsItemSelector = inferredItemSelector;

        if (typeof askForPaginationSelector === "function") {
          publishDropdownSetupState("paginationCheck", { dropdownCount: dropdownAdapters.length });
          askForPaginationSelector((sel) => {
            paginationSelector = sel;
            publishDropdownSetupState("scraping", { dropdownCount: dropdownAdapters.length, hasPagination: !!sel });
            startExtraction();
          }, {
            onDecision: (needsPick) => {
              if (needsPick) publishDropdownSetupState("pickPagination", { dropdownCount: dropdownAdapters.length, hasPagination: true });
            },
          });
        } else {
          publishDropdownSetupState("scraping", { dropdownCount: dropdownAdapters.length, hasPagination: false });
          startExtraction();
        }
      }, { allowPageClick: false });
    }

    async function askForSubmitButtonThenContinue() {
      publishDropdownSetupState("confirmSubmitNeed", { dropdownCount: dropdownAdapters.length });
      const wants = await customConfirmFn(
        "Do you need to click a GO/Search button after changing dropdowns?\n\nOK = pick it now, Cancel = results update automatically"
      );
      if (!wants) {
        publishDropdownSetupState("previewCheck", { dropdownCount: dropdownAdapters.length, needsSubmitButton: false });
        previewFirstOptionsThenContinue();
        return;
      }
      publishDropdownSetupState("pickSubmitButton", { dropdownCount: dropdownAdapters.length, needsSubmitButton: true });
      startSinglePick("Hover over the GO/Search button and click it.", ({ element, selector }) => {
        const pickedControl = coerceSubmitControl(element) || element;
        dropdownSubmitSelector = pickedControl && typeof getElementFingerprint === "function"
          ? { liveEl: pickedControl, fingerprint: getElementFingerprint(pickedControl), selector: buildCssSelector(pickedControl) }
          : selector;
        publishDropdownSetupState("previewCheck", { dropdownCount: dropdownAdapters.length, needsSubmitButton: true });
        previewFirstOptionsThenContinue();
      }, { allowPageClick: false });
    }

    function pickNextDropdown(message) {
      dismissActiveToasts();
      publishDropdownSetupState("pickDropdown", { dropdownCount: dropdownAdapters.length });
      setDropdownLiveDetail(`Setup | ${normalizeSpaces(message)}`);
      startSinglePick(message, ({ element, selector }) => {
        (async () => {
          const adapter = await buildDropdownAdapterFromPick({ element, selector }, dropdownAdapters.length + 1);
          if (!adapter) { pickNextDropdown("Hover over a dropdown control and click it."); return; }
          dropdownAdapters.push(adapter);
          publishDropdownSetupState("confirmAddDropdown", { dropdownCount: dropdownAdapters.length });
          await autoSelectFirstOptionImmediately(adapter, dropdownAdapters.length);
          if (await customConfirmFn("Add another dropdown?")) {
            pickNextDropdown("Hover over the NEXT dropdown and click it.");
          } else {
            askForSubmitButtonThenContinue();
          }
        })();
      }, { allowPageClick: false });
    }

    pickNextDropdown("Hover over the FIRST dropdown control (native or custom widget) and click it.");
  }

  // ── Public API ──
  return {
    getUsableOptions: (el) => v1_getUsableOptions(el),
    setSelectToOption: (el, v, t) => v1_setSelectToOption(el, v, t),
    runGuidedDropdownExtractionMulti,
    startDropdownWizard,
  };
}
