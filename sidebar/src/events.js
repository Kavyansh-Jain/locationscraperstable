// Extracted: Event handlers, wiring, initialization, polling, message handling
// Includes: wireStepHeaders, wireActions, startScrapeRunPolling, loadState,
// chrome.runtime.onMessage listener, and all event handler functions.

		syncSelectedModeFromState();
		renderModeSelector();
		renderHomeCards();
		renderHomeTarget();
		renderModePrompt();
		renderSidebarViewMode();
		renderStateLinksWorkflow();
		renderModeRunnerPanel();
		renderStepStatus();
		renderDataSetup();
		renderPagination();
		renderScrapeControls();
	}

	function stopSelectionPolling() {
		const previousPurpose = currentPollPurpose;
		if (selectionPollTimer) {
			clearInterval(selectionPollTimer);
			selectionPollTimer = null;
			currentPollPurpose = null;
			paginationAssistBaselineSelector = null;
		}
		if (previousPurpose === "paginationAssist") {
			setPaginationSelectionArmed(false);
		}
	}

	function applyWizardPayload(payload) {
		if (!payload) {
			return;
		}
		if (payload.wizardModel) {
			currentState.wizardModel = ensureStateShape({ wizardModel: payload.wizardModel }).wizardModel;
		}
		if (payload.lastPreviewData && payload.lastPreviewData.rows) {
			currentState.wizardModel.sampleRows = payload.lastPreviewData.rows;
		}
		if (
			payload.detection &&
			payload.detection.strategy &&
			(!currentState.wizardModel.pagination || !currentState.wizardModel.pagination.assistLocked)
		) {
			selectedPaginationStrategy = normalizePaginationStrategy(payload.detection.strategy);
		}
		renderAll();
	}

	async function pollSelectionState() {
		try {
			const response = await sendMessage({ selection_pick: true });
			const payload = response && response.response ? response.response : response;
			applyWizardPayload(payload);

			const model = currentState.wizardModel;
			const fieldCount = model.fields.length;

			if (currentPollPurpose === "card" && model.cardsFound > 0) {
				setCardSelectionArmed(false);
				stopSelectionPolling();
			}
			if (currentPollPurpose === "field" && fieldCount > lastPolledFieldCount) {
				stopSelectionPolling();
			}
			if (currentPollPurpose === "paginationAssist" && model.pagination && model.pagination.assistRef) {
				const currentAssistSelector = getAssistSelector(model);
				const isNewSelection = !!currentAssistSelector && currentAssistSelector !== paginationAssistBaselineSelector;
				if (!isNewSelection) {
					lastPolledFieldCount = fieldCount;
					return;
				}
				setPaginationSelectionArmed(false);
				byId("assistBox").classList.add("hidden");
				setPaginationHint("Pagination recorded. Click Test and continue.");
				stopSelectionPolling();
			}

			lastPolledFieldCount = fieldCount;
		} catch (e) {
			// ignore temporary polling error
		}
	}

	function startSelectionPolling(purpose) {
		stopSelectionPolling();
		currentPollPurpose = purpose;
		lastPolledFieldCount = currentState.wizardModel.fields.length;
		paginationAssistBaselineSelector = purpose === "paginationAssist" ? getAssistSelector(currentState.wizardModel) : null;
		selectionPollTimer = setInterval(pollSelectionState, 700);
	}

	function unwrapActionResponse(response, fallbackMessage) {
		if (!response) {
			throw new Error(fallbackMessage || "No response received.");
		}
		if (response.ok === false) {
			throw new Error(response.error || fallbackMessage || "Request failed.");
		}
		const payload = response && response.response ? response.response : response;
		if (payload && typeof payload === "object" && payload.ok === false) {
			throw new Error(payload.error || fallbackMessage || "Request failed.");
		}
		return payload;
	}

	async function clearStaleAutoModeIfPresent() {
		const cancelResponse = await sendMessage({
			mode_cancel: true,
			tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
		});
		if (cancelResponse && cancelResponse.ok === false) {
			throw new Error(cancelResponse.error || "Could not clear previous mode state.");
		}
		if (cancelResponse && cancelResponse.state) {
			currentState = ensureStateShape(cancelResponse.state);
			renderAll();
		}
	}

	async function startSelectionMode(mode, options) {
		ensureManualModeSelected();
		try {
			const stepId = mode === "paginationAssist" ? "paginationScroll" : "dataSetup";
			if (mode !== "paginationAssist") {
				setPaginationSelectionArmed(false);
			}
			if (mode === "paginationAssist") {
				setPaginationSelectionArmed(true);
			}
			if (mode === "card") {
				setCardSelectionArmed(true);
			}
			if (mode === "paginationAssist") {
				currentState.wizardModel.pagination.decisionChoice = "yes";
				clearPaginationMoveConfirmation();
			}
			setStepStatus(stepId, "in_progress");
			await persistWizardState();
			const config = options || {};
			const selectionStartRequest = {
				selection_start: true,
				selectionMode: mode,
				resetPaginationAssist: !!config.resetPaginationAssist
			};
			let response = await sendMessage(selectionStartRequest);
			let rawErrorMessage = "";
			try {
				const responsePayload = response && response.response ? response.response : response;
				rawErrorMessage = String((response && response.error) || (responsePayload && responsePayload.error) || "");
			} catch (e) {
				rawErrorMessage = "";
			}
			const shouldAttemptRecovery = /another mode is active/i.test(rawErrorMessage);
			if (shouldAttemptRecovery) {
				await clearStaleAutoModeIfPresent();
				response = await sendMessage(selectionStartRequest);
			}
			const payload = unwrapActionResponse(response, "Could not start selection mode.");
			applyWizardPayload(payload);
			startSelectionPolling(mode);
		} catch (error) {
			stopSelectionPolling();
			if (mode === "paginationAssist") {
				setPaginationSelectionArmed(false);
			}
			throw error;
		}
	}

	function needsPaginationAssist() {
		if (!currentState || !currentState.wizardModel || !currentState.wizardModel.pagination) {
			return false;
		}
		const pagination = currentState.wizardModel.pagination;
		return pagination.userFirstSelection !== false && !pagination.noPagination && !pagination.assistRef;
	}

	function ensureManualModeSelected() {
		if (selectedMode !== MODE_MANUAL) {
			throw new Error("Switch to Manual Picker mode to use this action.");
		}
	}

	async function syncSelectionSnapshotOnce() {
		const response = await sendMessage({ selection_pick: true });
		const payload = unwrapActionResponse(response, "Could not read selection state.");
		applyWizardPayload(payload);
		return payload;
	}

	async function ensurePaginationAssistSelection() {
		if (!needsPaginationAssist()) {
			return;
		}
		currentState.wizardModel.pagination.decisionChoice = "yes";
		currentState.wizardModel.pagination.noPagination = false;
		setPaginationSelectionArmed(false);
		setPaginationHint("Click Select from page, then choose the pagination element once.");
		await persistWizardState();
		renderPagination();
	}

	function buildWizardRunId() {
		return "wizard_run_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
	}

	function pickActiveWizardRun(activeScrapes) {
		const tabId = currentState && typeof currentState.tabId === "number" ? currentState.tabId : null;
		let selected = null;
		Object.keys(activeScrapes || {}).forEach(function(runId) {
			const run = activeScrapes[runId];
			if (!run || run.requestKey !== "wizard_scrape_all") {
				return;
			}
			if (tabId !== null && run.tabId !== tabId) {
				return;
			}
			if (!selected) {
				selected = run;
				return;
			}
			const selectedTs = new Date(selected.startedAt || 0).getTime();
			const runTs = new Date(run.startedAt || 0).getTime();
			if (runTs >= selectedTs) {
				selected = run;
			}
		});
		return selected;
	}

	async function refreshScrapeStatusFromWorker() {
		const response = await sendMessage({ scrape_status: true });
		const payload = response && response.response ? response.response : response;
		const activeRun = pickActiveWizardRun((payload && payload.activeScrapes) || {});
		if (activeRun) {
			activeWizardRunId = activeRun.runId || activeWizardRunId;
			activeWizardRunStatus = activeRun.runStatus || "running";
			activeWizardRunProgress = {
				pagesScraped: activeRun.pagesScraped || 0,
				rowsCollected: activeRun.rowsCollected || 0
			};
			lastRunPagesScraped = activeWizardRunProgress.pagesScraped || lastRunPagesScraped;
			renderScrapeControls();
			return;
		}

		if (!scrapeAllInFlight) {
			if (activeWizardRunProgress.pagesScraped > 0) {
				lastRunPagesScraped = activeWizardRunProgress.pagesScraped;
			}
			const partialResponse = await sendMessage({
				scrape_get_partial_rows: true,
				tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
			});
			const partialPayload = partialResponse && partialResponse.response ? partialResponse.response : partialResponse;
			lastExportRunId = partialPayload && partialPayload.runId ? partialPayload.runId : null;
			lastExportRowCount = partialPayload && typeof partialPayload.rowCount === "number" ? partialPayload.rowCount : 0;
			if (lastExportRowCount === 0) {
				lastRunPagesScraped = 0;
			}
			activeWizardRunId = null;
			activeWizardRunStatus = null;
			activeWizardRunProgress = {
				pagesScraped: 0,
				rowsCollected: 0
			};
			renderScrapeControls();
		}
	}

	function startScrapeRunPolling() {
		if (scrapeRunPollTimer) {
			return;
		}
		var pollInterval = 1000;
		var MAX_POLL_INTERVAL = 10000;
		function schedulePoll() {
			scrapeRunPollTimer = setTimeout(function() {
				refreshScrapeStatusFromWorker().catch(function(e) {
					console.debug("[LS] Scrape poll failed:", e && e.message ? e.message : String(e));
				}).finally(function() {
					if (scrapeRunPollTimer !== null) {
						pollInterval = Math.min(pollInterval * 2, MAX_POLL_INTERVAL);
						schedulePoll();
					}
				});
			}, pollInterval);
		}
		schedulePoll();
	}

	function stopScrapeRunPolling() {
		if (scrapeRunPollTimer) {
			clearTimeout(scrapeRunPollTimer);
			scrapeRunPollTimer = null;
		}
	}

	function setPaginationHint(text) {
		byId("paginationHint").textContent = text;
	}

	function clearPaginationMoveConfirmation() {
		pendingPaginationTest = null;
		const box = byId("paginationMoveConfirmBox");
		if (box) {
			box.classList.add("hidden");
			box.dataset.attemptId = "";
		}
	}

	function showPaginationMoveConfirmation(testContext) {
		pendingPaginationTest = Object.assign({}, testContext || {});
		const box = byId("paginationMoveConfirmBox");
		const text = byId("paginationMoveConfirmText");
		if (box) {
			box.classList.remove("hidden");
			box.dataset.attemptId = String(pendingPaginationTest.attemptId || "");
		}
		if (text) {
			text.textContent = "Did the page move to the next page?";
		}
	}

	function isLatestPaginationAttempt(attemptId) {
		return !!(
			pendingPaginationTest &&
			pendingPaginationTest.attemptId &&
			pendingPaginationTest.attemptId === attemptId
		);
	}

	function hasPaginationConfigured() {
		const pagination = currentState && currentState.wizardModel ? (currentState.wizardModel.pagination || {}) : {};
		const hasSavedAssist = !!(pagination.assistRef && pagination.assistRef.selector);
		const testConfirmed = pagination.testConfirmed === true;
		return !pagination.noPagination && hasSavedAssist && testConfirmed;
	}

	function requiresPaginationRepickBeforeScrape() {
		if (!currentState || !currentState.wizardModel || !currentState.wizardSteps) {
			return false;
		}
		const pagination = currentState.wizardModel.pagination || {};
		const paginationStepDone = currentState.wizardSteps.paginationScroll === "done";
		return paginationStepDone && !pagination.noPagination && !hasPaginationConfigured();
	}

	async function refreshStateFromWorker() {
		const response = await sendMessage({
			sidebar_get_state: true,
			tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
		});
		if (response && response.state) {
			currentState = ensureStateShape(response.state);
			selectedPaginationStrategy = normalizePaginationStrategy(currentState.wizardModel.pagination.preferredStrategy) || selectedPaginationStrategy;
			renderAll();
		}
	}

	async function restorePaginationTestOrigin(originUrl) {
		if (!originUrl) {
			return { ok: true, restoredUrl: null };
		}
		let lastPayload = null;
		for (let attempt = 1; attempt <= 2; attempt += 1) {
			const response = await sendMessage({
				wizard_restore_test_page: true,
				url: originUrl,
				tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
			});
			const payload = response && response.response ? response.response : response;
			lastPayload = payload || null;
			if (payload && payload.ok !== false && payload.pageRestored !== false) {
				await refreshStateFromWorker();
				return {
					ok: true,
					restoredUrl: payload.restoredUrl || originUrl
				};
			}
			if (attempt < 2) {
				await delay(1200);
			}
		}
		return {
			ok: false,
			error: lastPayload && (lastPayload.error || lastPayload.restoreReason)
				? (lastPayload.error || lastPayload.restoreReason)
				: "Could not return to the first page."
		};
	}

	async function detectPagination() {
		ensureManualModeSelected();
		setStepStatus("paginationScroll", "in_progress");
		clearPaginationMoveConfirmation();
		if (currentState.wizardModel.pagination.noPagination) {
			currentState.wizardModel.pagination.noPagination = false;
		}
		await persistWizardState();
		const response = await sendMessage({
			pagination_detect: true,
			strategy: selectedPaginationStrategy || null
		});
		const payload = response && response.response ? response.response : response;
		applyWizardPayload(payload);
		if (payload && payload.detection) {
			const suggestion = payload.detection.suggestionLabel || "none";
			const confidence = payload.detection.confidence || "low";
			setPaginationHint("Suggested: " + suggestion.replace(/([A-Z])/g, " $1").trim() + " (" + confidence + " confidence)");
			if (payload.detection.needsAssistance) {
				byId("assistBox").classList.remove("hidden");
				byId("assistHint").textContent = "Click the pagination button once.";
			}
		}
		await persistWizardState();
	}

	async function testPaginationAndContinue() {
		ensureManualModeSelected();
		setStepStatus("paginationScroll", "in_progress");
		setPaginationHint("Testing pagination...");
		clearPaginationMoveConfirmation();
		await persistWizardState();
		try {
			await syncSelectionSnapshotOnce();
		} catch (e) {
			// ignore sync hiccup and continue with local state
		}
		const testOriginUrl = currentState && currentState.url ? currentState.url : null;
		if (currentState.wizardModel.pagination.noPagination) {
			setStepStatus("paginationScroll", "done");
			const nextNoPagination = stepAfter("paginationScroll");
			if (nextNoPagination) {
				openStep(nextNoPagination);
			}
			setPaginationHint("We will scrape this page only.");
			await persistWizardState();
			return;
		}

		if (needsPaginationAssist()) {
			await ensurePaginationAssistSelection();
			return;
		}
		const preTestPaginationSnapshot = buildPaginationSnapshotFromModel(currentState.wizardModel);

		const response = await sendMessage({
			pagination_advance: true,
			strategy: selectedPaginationStrategy || null
		});
		const payload = response && response.response ? response.response : response;
		applyWizardPayload(payload);

		if (payload && payload.stopReason === "no_pagination") {
			clearPaginationMoveConfirmation();
			setStepStatus("paginationScroll", "done");
			const nextNoPagination = stepAfter("paginationScroll");
			if (nextNoPagination) {
				openStep(nextNoPagination);
			}
			setPaginationHint("We will scrape this page only.");
			await persistWizardState();
			return;
		}
		if (payload && payload.stopReason === "last_page_reached") {
			clearPaginationMoveConfirmation();
			setStepStatus("paginationScroll", "done");
			const nextLastPage = stepAfter("paginationScroll");
			if (nextLastPage) {
				openStep(nextLastPage);
			}
			setPaginationHint("Pagination is already at the last page.");
			await persistWizardState();
			return;
		}

		if (payload && payload.needsCardRepick) {
			clearPaginationMoveConfirmation();
			setPaginationHint("Card match was weak on new pages. Please re-pick one card.");
			setStepStatus("dataSetup", "in_progress");
			openStep("dataSetup");
			await persistWizardState();
			return;
		}

		paginationTestAttemptSeq += 1;
		showPaginationMoveConfirmation({
			attemptId: paginationTestAttemptSeq,
			testOriginUrl: testOriginUrl,
			paginationSnapshot: preTestPaginationSnapshot,
			lastTestPayload: payload || null,
			lastTestAt: Date.now()
		});
		setPaginationHint("Did the page move to the next page?");
		await persistWizardState();
	}

	async function confirmPaginationMoveYes() {
		if (!pendingPaginationTest || !pendingPaginationTest.attemptId) {
			return;
		}
		const attemptId = pendingPaginationTest.attemptId;
		if (!isLatestPaginationAttempt(attemptId)) {
			return;
		}
		const testContext = Object.assign({}, pendingPaginationTest || {});
		const testOriginUrl = testContext.testOriginUrl || null;
		const snapshot = testContext.paginationSnapshot || null;
		const effectiveStrategy = resolveEffectivePaginationStrategy(testContext);
		clearPaginationMoveConfirmation();
		if (snapshot) {
			applyPaginationSnapshot(snapshot, { resetLastPageNumber: true });
			await persistWizardState();
		}
		if (isNonRewindPaginationStrategy(effectiveStrategy)) {
			if (snapshot) {
				applyPaginationSnapshot(snapshot, { resetLastPageNumber: false });
			}
			currentState.wizardModel.pagination.testConfirmed = true;
			if (!hasPaginationConfigured()) {
				setStepStatus("paginationScroll", "in_progress");
				openStep("paginationScroll");
				setPaginationHint("Please click the pagination button once, then Test and continue.");
				await persistWizardState();
				await ensurePaginationAssistSelection();
				return;
			}
			setStepStatus("paginationScroll", "done");
			const nextLoadMore = stepAfter("paginationScroll");
			if (nextLoadMore) {
				openStep(nextLoadMore);
			}
			setPaginationHint("Great. Load more is saved. Start scrape will continue from this list and load more automatically.");
			await persistWizardState();
			return;
		}
		setPaginationHint("Great. Returning to the first page. This may take a few seconds on slow websites.");
		const restoreResult = await restorePaginationTestOrigin(testOriginUrl);
		if (!restoreResult.ok) {
			setStepStatus("paginationScroll", "in_progress");
			openStep("paginationScroll");
			setPaginationHint("We could not return to page 1. Please click pagination button again and test.");
			await persistWizardState();
			return;
		}
		if (snapshot) {
			applyPaginationSnapshot(snapshot, { resetLastPageNumber: true });
			currentState.wizardModel.pagination.testConfirmed = true;
			await persistWizardState();
		}
		if (!hasPaginationConfigured()) {
			setStepStatus("paginationScroll", "in_progress");
			openStep("paginationScroll");
			setPaginationHint("Please click the pagination button once, then Test and continue.");
			await persistWizardState();
			await ensurePaginationAssistSelection();
			return;
		}
		setStepStatus("paginationScroll", "done");
		const next = stepAfter("paginationScroll");
		if (next) {
			openStep(next);
		}
		setPaginationHint("Pagination saved: Start scrape will scrape all pages.");
		await persistWizardState();
	}

	async function confirmPaginationMoveNo() {
		if (!pendingPaginationTest || !pendingPaginationTest.attemptId) {
			return;
		}
		const attemptId = pendingPaginationTest.attemptId;
		if (!isLatestPaginationAttempt(attemptId)) {
			return;
		}
		clearPaginationMoveConfirmation();
		clearPaginationAssistLocalState(true);
		setStepStatus("paginationScroll", "in_progress");
		await persistWizardState();
		setPaginationSelectionArmed(false);
		setPaginationHint("Try again: click Select from page and choose the pagination element once.");
		const advancedPanel = byId("paginationAdvancedPanel");
		if (advancedPanel) {
			advancedPanel.open = true;
		}
		renderPagination();
	}

	async function chooseNoPagination() {
		clearPaginationMoveConfirmation();
		clearPaginationAssistLocalState(false);
		setPaginationSelectionArmed(false);
		currentState.wizardModel.pagination.decisionChoice = "no";
		currentState.wizardModel.pagination.noPagination = true;
		currentState.wizardModel.pagination.testConfirmed = false;
		selectedPaginationStrategy = null;
		setStepStatus("paginationScroll", "done");
		byId("assistBox").classList.add("hidden");
		setPaginationHint("We will scrape this page only.");
		await persistWizardState();
		renderPagination();
		const next = stepAfter("paginationScroll");
		if (next) {
			openStep(next);
		}
	}

	async function scrapeThisPage() {
		const runStartedAt = Date.now();
		lastCompletedDurationSeconds = null;
		ensureManualModeSelected();
		setStepStatus("scrape", "in_progress");
		await persistWizardState();
		const response = await sendMessage({ wizard_scrape_page: true });
		const payload = response && response.response ? response.response : response;
		applyWizardPayload(payload);
		const rows = payload && Array.isArray(payload.rows) ? payload.rows : [];
		const rowCount = rows.length;
		lastExportRunId = payload && payload.runId ? payload.runId : lastExportRunId;
		lastExportRowCount = rowCount;
		lastRunPagesScraped = rowCount > 0 ? 1 : 0;
		currentState.wizardModel.sampleRows = rows.slice(0, PREVIEW_LIMIT);
		renderPreviewTable(currentState.wizardModel.sampleRows);

		if (payload && payload.extractionMode === "no_cards") {
			lastCompletedDurationSeconds = null;
			renderScrapeHint("No items matched on this page. Please go back to Data Setup and select one location card again.");
			setStepStatus("dataSetup", "in_progress");
			openStep("dataSetup");
			await persistWizardState();
			return;
		}

		if (payload && payload.autoDefaultUsed) {
			renderScrapeHint("Done. Collected " + rowCount + " rows using automatic name and address fields.");
		} else {
			renderScrapeHint("Done. Collected " + rowCount + " rows from this page.");
		}
		setStepStatus("scrape", "done");
		lastCompletedDurationSeconds = Math.max(1, Math.round((Date.now() - runStartedAt) / 1000));
		renderScrapeControls();
		await persistWizardState();
	}

	async function scrapeAllPages() {
		const runStartedAt = Date.now();
		lastCompletedDurationSeconds = null;
		ensureManualModeSelected();
		setStepStatus("scrape", "in_progress");
		await persistWizardState();
		const runId = buildWizardRunId();
		activeWizardRunId = runId;
		activeWizardRunStatus = "running";
		activeWizardRunProgress = {
			pagesScraped: 0,
			rowsCollected: 0
		};
		scrapeAllInFlight = true;
		renderScrapeHint("Scraping started...");
		renderScrapeControls();
		startScrapeRunPolling();

		try {
			const response = await sendMessage({
				wizard_scrape_all: true,
				runId: runId,
				strategy: selectedPaginationStrategy || null,
				maxPages: MANUAL_RUN_MAX_PAGES
			});
			const payload = response && response.response ? response.response : response;
			const rows = payload && Array.isArray(payload.rows) ? payload.rows : [];
			const pages = payload && payload.pagesScraped ? payload.pagesScraped : 0;
			const stopReason = payload && payload.stopReason ? payload.stopReason : "completed";
			lastExportRunId = payload && payload.runId ? payload.runId : lastExportRunId;
			lastExportRowCount = rows.length;
			lastRunPagesScraped = pages;

			renderPreviewTable(rows.slice(0, PREVIEW_LIMIT));
			currentState.wizardModel.sampleRows = rows.slice(0, PREVIEW_LIMIT);

			if (stopReason === "canceled") {
				renderScrapeHint("Canceled. Kept " + rows.length + " rows across " + pages + " pages.");
			} else if (stopReason === "last_page_reached") {
				renderScrapeHint("Done. Reached the last page and collected " + rows.length + " rows across " + pages + " pages.");
			} else if (stopReason === "pagination_loop_detected") {
				renderScrapeHint("Stopped to avoid a page loop. Kept " + rows.length + " rows across " + pages + " pages.");
			} else if (stopReason === "pagination_out_of_sequence") {
				renderScrapeHint("Stopped because page order was not sequential. Please re-pick the pagination button and test again.");
				setStepStatus("paginationScroll", "in_progress");
				openStep("paginationScroll");
			} else if (stopReason === "tab_navigation_reset") {
				renderScrapeHint("Run stopped because the page was refreshed or changed.");
			} else if (stopReason === "no_cards") {
				renderScrapeHint("Stopped because no items matched. Please go back to Data Setup and select one location card again.");
				setStepStatus("dataSetup", "in_progress");
				openStep("dataSetup");
				await persistWizardState();
				return;
			} else if (payload && payload.autoDefaultUsed) {
				renderScrapeHint("Done. Collected " + rows.length + " rows across " + pages + " pages using automatic name and address fields.");
			} else {
				renderScrapeHint("Done. Collected " + rows.length + " rows across " + pages + " pages.");
			}
			setStepStatus("scrape", "done");
			const isCompletedRun = stopReason !== "canceled" &&
				stopReason !== "tab_navigation_reset" &&
				stopReason !== "no_cards" &&
				stopReason !== "pagination_loop_detected" &&
				stopReason !== "pagination_out_of_sequence";
			lastCompletedDurationSeconds = isCompletedRun
				? Math.max(1, Math.round((Date.now() - runStartedAt) / 1000))
				: null;
			renderScrapeControls();
			await persistWizardState();
		} finally {
			scrapeAllInFlight = false;
			stopScrapeRunPolling();
			activeWizardRunId = null;
			activeWizardRunStatus = null;
			activeWizardRunProgress = {
				pagesScraped: 0,
				rowsCollected: 0
			};
			renderScrapeControls();
		}
	}

	async function startScrape() {
		ensureManualModeSelected();
		if (requiresPaginationRepickBeforeScrape()) {
			setStepStatus("paginationScroll", "in_progress");
			openStep("paginationScroll");
			setPaginationHint("Please click the pagination button once, then Test and continue.");
			await persistWizardState();
			await ensurePaginationAssistSelection();
			return;
		}
		if (hasPaginationConfigured()) {
			await scrapeAllPages();
			return;
		}
		await scrapeThisPage();
	}

	async function pauseScrapeRun() {
		if (!activeWizardRunId) {
			return;
		}
		const response = await sendMessage({
			scrape_pause: true,
			runId: activeWizardRunId
		});
		if (response && response.ok) {
			activeWizardRunStatus = "paused";
			renderScrapeHint("Scraping paused.");
			renderScrapeControls();
		}
	}

	async function resumeScrapeRun() {
		if (!activeWizardRunId) {
			return;
		}
		const response = await sendMessage({
			scrape_resume: true,
			runId: activeWizardRunId
		});
		if (response && response.ok) {
			activeWizardRunStatus = "running";
			renderScrapeHint("Scraping resumed.");
			renderScrapeControls();
		}
	}

	async function cancelScrapeRun() {
		if (!activeWizardRunId) {
			return;
		}
		const response = await sendMessage({
			scrape_cancel: true,
			runId: activeWizardRunId
		});
		if (response && response.ok) {
			activeWizardRunStatus = "canceled";
			renderScrapeHint("Cancel requested. Finishing current page...");
			renderScrapeControls();
		}
	}

	async function tryAgainDataSetup() {
		stopSelectionPolling();
		await sendMessage({
			selection_clear: true,
			resetWizard: true
		});
		setCardSelectionArmed(false);
		setPaginationSelectionArmed(false);
		lastExportRunId = null;
		lastExportRowCount = 0;
		lastRunPagesScraped = 0;
		lastCompletedDurationSeconds = null;
		currentState.wizardModel = defaultWizardModel();
		setStepStatus("dataSetup", "in_progress");
		await persistWizardState();
		renderAll();
	}

	function wireStepHeaders() {
		document.querySelectorAll(".step-head").forEach(function(button) {
			button.addEventListener("click", function() {
				openStep(button.dataset.open);
			});
		});
	}

	function wireActions() {
		function openOptionsPageIntoStatus() {
			chrome.runtime.openOptionsPage(function() {
				if (chrome.runtime.lastError) {
					const message = "Could not open settings: " + chrome.runtime.lastError.message;
					const runnerStatus = byId("modeRunnerStatus");
					if (runnerStatus) {
						runnerStatus.textContent = message;
					} else {
						renderScrapeHint(message);
					}
				}
			});
		}

		byId("homeHelpBtn").addEventListener("click", function() {
			openOptionsPageIntoStatus();
		});

		byId("detailHelpBtn").addEventListener("click", function() {
			openOptionsPageIntoStatus();
		});

		document.querySelectorAll(".state-links-setup-tab").forEach(function(tab) {
			tab.addEventListener("click", function() {
				const setupMode = normalizeStateLinksSetupMode(tab.dataset.stateLinksSetupMode);
				if (currentState) {
					currentState.stateLinksSetupMode = setupMode;
				}
				renderAll();
				persistStateLinksSetupMode(setupMode).catch(function(error) {
					const runnerStatus = byId("modeRunnerStatus");
					if (runnerStatus) {
						runnerStatus.textContent = "Could not switch setup mode: " + error.message;
					}
				});
			});
		});

		document.querySelectorAll(".mode-chip").forEach(function(chip) {
			chip.addEventListener("click", function() {
				sidebarViewMode = VIEW_MODE_DETAIL;
				switchMode(chip.dataset.mode || MODE_MANUAL).catch(function(error) {
					const runnerStatus = byId("modeRunnerStatus");
					if (runnerStatus) {
						runnerStatus.textContent = error.message;
					}
				});
			});
		});

		document.querySelectorAll(".home-mode-card").forEach(function(card) {
			card.addEventListener("click", function() {
				openDetailForMode(card.dataset.homeMode || MODE_MANUAL).catch(function(error) {
					renderScrapeHint("Could not open mode details: " + error.message);
				});
			});
		});

		byId("backHomeBtn").addEventListener("click", function() {
			sidebarViewMode = VIEW_MODE_HOME;
			renderAll();
		});

		byId("modePromptCancelBtn").addEventListener("click", function() {
			resolveModePrompt(false).catch(function(error) {
				renderScrapeHint("Could not respond to prompt: " + error.message);
			});
		});

		byId("modePromptOkBtn").addEventListener("click", function() {
			resolveModePrompt(true).catch(function(error) {
				renderScrapeHint("Could not respond to prompt: " + error.message);
			});
		});

		byId("dropdownInlinePromptCancelBtn").addEventListener("click", function() {
			resolveModePrompt(false).catch(function(error) {
				const statusSub = byId("stateLinksStatusSub");
				if (statusSub) {
					statusSub.textContent = "Could not respond to prompt: " + error.message;
					statusSub.classList.remove("hidden");
				}
			});
		});

		byId("dropdownInlinePromptOkBtn").addEventListener("click", function() {
			resolveModePrompt(true).catch(function(error) {
				const statusSub = byId("stateLinksStatusSub");
				if (statusSub) {
					statusSub.textContent = "Could not respond to prompt: " + error.message;
					statusSub.classList.remove("hidden");
				}
			});
		});

		byId("modePauseBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_PAUSE_RESUME).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not update pause state: " + error.message;
				}
			});
		});

		byId("modeCancelBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_CANCEL).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not cancel from sidebar: " + error.message;
				}
			});
		});

		byId("modeDownloadCsvBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_DOWNLOAD_CSV).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not download CSV: " + error.message;
				}
			});
		});

		byId("modeDownloadXlsxBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_DOWNLOAD_XLSX).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not download Excel: " + error.message;
				}
			});
		});

		byId("stateLinksSelectBtn").addEventListener("click", function() {
			setManualDecisionArmedAction(null);
			if (selectedMode === MODE_DROP_LINKS) {
				setStateLinksSelectionArmed(false);
				setDropdownSelectionArmed(true);
			} else {
				setDropdownSelectionArmed(false);
				setStateLinksSelectionArmed(true);
			}
			startSelectedModeRun().catch(function(error) {
				setStateLinksSelectionArmed(false);
				setDropdownSelectionArmed(false);
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = error.message;
				}
			});
		});

		byId("stateLinksPauseResumeBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_PAUSE_RESUME).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not update pause state: " + error.message;
				}
			});
		});

		byId("stateLinksCancelBtn").addEventListener("click", function() {
			setManualDecisionArmedAction(null);
			setStateLinksSelectionArmed(false);
			setDropdownSelectionArmed(false);
			requestModeSessionControl(MODE_CONTROL_ACTION_CANCEL).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not cancel from sidebar: " + error.message;
				}
			});
		});

		byId("stateLinksDownloadCsvBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_DOWNLOAD_CSV).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not download CSV: " + error.message;
				}
			});
		});

		byId("stateLinksDownloadXlsxBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_DOWNLOAD_XLSX).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not download Excel: " + error.message;
				}
			});
		});

		byId("stateLinksAddFieldBtn").addEventListener("click", function() {
			requestModeSessionControl(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_ADD_FIELD).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not add field: " + error.message;
				}
			});
		});

		byId("stateLinksPreviewTryAgainBtn").addEventListener("click", function() {
			setManualDecisionArmedAction(null);
			requestModeSessionControl(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_RESET_PREVIEW).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not reset preview: " + error.message;
				}
			});
		});

		byId("stateLinksPreviewDoneBtn").addEventListener("click", function() {
			setManualDecisionArmedAction(null);
			requestModeSessionControl(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_DONE_PREVIEW).catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = "Could not continue setup: " + error.message;
				}
			});
		});

		byId("stateLinksManualNextLevelBtn").addEventListener("click", function() {
			setManualDecisionArmedAction(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL);
			renderAll();
			requestModeSessionControl(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL).catch(function(error) {
				setManualDecisionArmedAction(null);
				renderAll();
				const statusSub = byId("stateLinksStatusSub");
				if (statusSub) {
					statusSub.textContent = "Could not start next level selection: " + error.message;
					statusSub.classList.remove("hidden");
				}
			});
		});

		byId("stateLinksManualLocationVisibleBtn").addEventListener("click", function() {
			setManualDecisionArmedAction(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE);
			renderAll();
			requestModeSessionControl(MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE).catch(function(error) {
				setManualDecisionArmedAction(null);
				renderAll();
				const statusSub = byId("stateLinksStatusSub");
				if (statusSub) {
					statusSub.textContent = "Could not continue to location setup: " + error.message;
					statusSub.classList.remove("hidden");
				}
			});
		});

		byId("dropdownRunBtn").addEventListener("click", function() {
			startSelectedModeRun().catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = error.message;
				}
			});
		});

		byId("dropdownStopBtn").addEventListener("click", function() {
			cancelSelectedModeRun().catch(function(error) {
				const runnerStatus = byId("modeRunnerStatus");
				if (runnerStatus) {
					runnerStatus.textContent = error.message;
				}
			});
		});

		byId("selectCardBtn").addEventListener("click", function() {
			startSelectionMode("card").catch(function(error) {
				setCardSelectionArmed(false);
				const prompt = byId("dataPrompt");
				prompt.textContent = "Could not start card selection: " + error.message;
				prompt.classList.remove("hidden");
			});
		});

		byId("addFieldBtn").addEventListener("click", function() {
			startSelectionMode("field").catch(function(error) {
				const prompt = byId("dataPrompt");
				prompt.textContent = "Could not start field selection: " + error.message;
				prompt.classList.remove("hidden");
			});
		});

		byId("doneSelectingBtn").addEventListener("click", function() {
			stopSelectionPolling();
			setStepStatus("dataSetup", "done");
			persistWizardState().catch(function() {});
			const next = stepAfter("dataSetup");
			if (next) {
				openStep(next);
			}
		});

		byId("tryAgainBtn").addEventListener("click", function() {
			tryAgainDataSetup().catch(function(error) {
				const prompt = byId("dataPrompt");
				prompt.textContent = "Could not reset: " + error.message;
				prompt.classList.remove("hidden");
			});
		});

		byId("paginationYesBtn").addEventListener("click", function() {
			currentState.wizardModel.pagination.decisionChoice = "yes";
			currentState.wizardModel.pagination.noPagination = false;
			clearPaginationMoveConfirmation();
			setPaginationSelectionArmed(false);
			setStepStatus("paginationScroll", "in_progress");
			persistWizardState().then(function() {
				renderPagination();
			}).catch(function(error) {
				setPaginationHint("Could not update pagination state: " + error.message);
			});
		});

		byId("paginationNoBtn").addEventListener("click", function() {
			chooseNoPagination().catch(function(error) {
				setPaginationHint("Could not set no pagination: " + error.message);
			});
		});

		byId("changePaginationTypeBtn").addEventListener("click", function() {
			const advancedPanel = byId("paginationAdvancedPanel");
			if (advancedPanel) {
				advancedPanel.open = true;
			}
			setPaginationHint("Choose a type in Advanced, then test again.");
		});

		byId("selectPaginationBtn").addEventListener("click", function() {
			startSelectionMode("paginationAssist", { resetPaginationAssist: true }).catch(function(error) {
				setPaginationSelectionArmed(false);
				setPaginationHint("Could not start pagination selection: " + error.message);
				renderPagination();
			});
		});

		document.querySelectorAll(".chip[data-strategy]").forEach(function(chip) {
			chip.addEventListener("click", function() {
				const nextStrategy = chip.dataset.strategy || null;
				const currentStrategy = selectedPaginationStrategy;
				const pagination = currentState.wizardModel.pagination || {};
				selectedPaginationStrategy = nextStrategy;
				currentState.wizardModel.pagination.preferredStrategy = nextStrategy;
				currentState.wizardModel.pagination.noPagination = false;
				renderPagination();
				const changed = currentStrategy !== nextStrategy;
				const hasSavedAssist = !!pagination.assistRef || !!pagination.assistLocked;
				if (changed && hasSavedAssist) {
					clearPaginationAssistLocalState(true);
					persistWizardState().then(function() {
						setPaginationSelectionArmed(false);
						setPaginationHint("Strategy changed. Click Select from page to record the pagination button again.");
						renderPagination();
					}).catch(function(error) {
						setPaginationHint("Could not update strategy: " + error.message);
					});
					return;
				}
				persistWizardState().catch(function() {});
			});
		});

		byId("testPaginationBtn").addEventListener("click", function() {
			testPaginationAndContinue().catch(function(error) {
				setPaginationHint("Could not test pagination: " + error.message);
			});
		});

		byId("paginationMoveYesBtn").addEventListener("click", function() {
			confirmPaginationMoveYes().catch(function(error) {
				setPaginationHint("Could not confirm page movement: " + error.message);
			});
		});

		byId("paginationMoveNoBtn").addEventListener("click", function() {
			confirmPaginationMoveNo().catch(function(error) {
				setPaginationHint("Could not restart pagination selection: " + error.message);
			});
		});

		byId("startScrapeBtn").addEventListener("click", function() {
			startScrape().catch(function(error) {
				renderScrapeHint("Could not start scraping: " + error.message);
				scrapeAllInFlight = false;
				stopScrapeRunPolling();
				activeWizardRunId = null;
				activeWizardRunStatus = null;
				activeWizardRunProgress = {
					pagesScraped: 0,
					rowsCollected: 0
				};
				renderScrapeControls();
			});
		});

		byId("scrapePauseBtn").addEventListener("click", function() {
			pauseScrapeRun().catch(function(error) {
				renderScrapeHint("Could not pause scraping: " + error.message);
			});
		});

		byId("scrapeResumeBtn").addEventListener("click", function() {
			resumeScrapeRun().catch(function(error) {
				renderScrapeHint("Could not resume scraping: " + error.message);
			});
		});

		byId("scrapeCancelBtn").addEventListener("click", function() {
			cancelScrapeRun().catch(function(error) {
				renderScrapeHint("Could not cancel scraping: " + error.message);
			});
		});

		byId("exportCsvBtn").addEventListener("click", function() {
			exportInFlight = true;
			renderScrapeControls();
			exportPartialRowsCsv().catch(function(error) {
				renderScrapeHint("Could not export CSV: " + error.message);
			}).finally(function() {
				exportInFlight = false;
				renderScrapeControls();
			});
		});

		byId("exportXlsxBtn").addEventListener("click", function() {
			exportInFlight = true;
			renderScrapeControls();
			exportPartialRowsXlsx().catch(function(error) {
				renderScrapeHint("Could not export XLSX: " + error.message);
			}).finally(function() {
				exportInFlight = false;
				renderScrapeControls();
			});
		});
	}

	async function loadState() {
		const response = await sendMessage({ sidebar_init: true });
		currentState = ensureStateShape(response && response.state ? response.state : null);
		selectedPaginationStrategy = normalizePaginationStrategy(currentState.wizardModel.pagination.preferredStrategy || null);
		clearPaginationMoveConfirmation();
		renderAll();
		await refreshScrapeStatusFromWorker().catch(function() {});
		if (activeWizardRunId) {
			startScrapeRunPolling();
		}
	}

	chrome.runtime.onMessage.addListener(function(message) {
		if (!message) {
			return false;
		}

		// Push-based scrape status updates from the service worker
		if (message.__ls_scrape_status) {
			if (currentState && typeof currentState.tabId === "number" && typeof message.tabId === "number" && currentState.tabId !== message.tabId) {
				return false;
			}
			var status = message.status || {};
			if (status.runId && status.runId === activeWizardRunId) {
				if (typeof status.pagesScraped === "number") {
					activeWizardRunProgress.pagesScraped = status.pagesScraped;
				}
				if (typeof status.rowsCollected === "number") {
					activeWizardRunProgress.rowsCollected = status.rowsCollected;
				}
				if (status.status) {
					activeWizardRunStatus = status.status;
				}
				renderScrapeControls();
			}
			return false;
		}

		if (!message.__ls_state_changed) {
			return false;
		}
		if (currentState && typeof currentState.tabId === "number" && typeof message.tabId === "number" && currentState.tabId !== message.tabId) {
			return false;
		}
		if (message.source === "tab_navigation_reset" || message.source === "worker_init") {
			clearPaginationMoveConfirmation();
			setStateLinksSelectionArmed(false);
			setDropdownSelectionArmed(false);
			setManualDecisionArmedAction(null);
		}
		currentState = ensureStateShape(message.state || currentState);
		if (!normalizeMode(selectedMode)) {
			selectedMode = MODE_MANUAL;
		}
		const modeSessionUi = currentState && currentState.modeSessionUi ? currentState.modeSessionUi : null;
		const hasInstructionText = !!(modeSessionUi && modeSessionUi.instructionText);
		const dropdownSetup = modeSessionUi && modeSessionUi.dropdownSetup ? modeSessionUi.dropdownSetup : null;
		const dropdownPhase = dropdownSetup && dropdownSetup.phase ? String(dropdownSetup.phase) : "";
		if (!(currentState.modeRunStatus === "running" && currentState.activeMode === MODE_STATE_LINKS) &&
			!hasInstructionText) {
			isStateLinksSelectionArmed = false;
		}
		if (!(currentState.modeRunStatus === "running" && currentState.activeMode === MODE_DROP_LINKS) &&
			!hasInstructionText &&
			dropdownPhase !== "pickDropdown") {
			isDropdownSelectionArmed = false;
		}
		if (dropdownPhase && dropdownPhase !== "pickDropdown") {
			isDropdownSelectionArmed = false;
		}
		selectedPaginationStrategy = normalizePaginationStrategy(currentState.wizardModel.pagination.preferredStrategy) || selectedPaginationStrategy;
		renderAll();
		return false;
	});

	wireStepHeaders();
	wireActions();
	loadState().catch(function(error) {
		renderScrapeHint("We could not load the panel: " + error.message);
	});
})();

