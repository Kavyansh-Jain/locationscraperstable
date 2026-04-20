// Extracted: Sidebar state management, constants, helpers
// Includes: shared constants import, local state vars, normalization helpers, step logic.

(function() {
	// â”€â”€ Import shared constants from window.LSConstants (loaded via shared/constants.js) â”€â”€
	var _C = window.LSConstants || {};
	var STEP_ORDER = _C.STEP_ORDER;
	var STEP_LABELS = _C.STEP_LABELS;
	var DEFAULT_STEPS = _C.DEFAULT_WIZARD_STEPS;
	var MODE_MANUAL = _C.MODE_MANUAL;
	var MODE_STATE_LINKS = _C.MODE_STATE_LINKS;
	var MODE_DROP_LINKS = _C.MODE_DROP_LINKS;
	var STATE_LINKS_SETUP_AUTOMATIC = _C.STATE_LINKS_SETUP_AUTOMATIC;
	var STATE_LINKS_SETUP_MANUAL = _C.STATE_LINKS_SETUP_MANUAL;
	var MODE_LABELS = _C.MODE_LABELS;
	var VIEW_MODE_HOME = _C.VIEW_MODE_HOME;
	var VIEW_MODE_DETAIL = _C.VIEW_MODE_DETAIL;
	var MODE_CONTROL_ACTION_PAUSE_RESUME = _C.MODE_CONTROL_ACTION_PAUSE_RESUME;
	var MODE_CONTROL_ACTION_CANCEL = _C.MODE_CONTROL_ACTION_CANCEL;
	var MODE_CONTROL_ACTION_DOWNLOAD_CSV = _C.MODE_CONTROL_ACTION_DOWNLOAD_CSV;
	var MODE_CONTROL_ACTION_DOWNLOAD_XLSX = _C.MODE_CONTROL_ACTION_DOWNLOAD_XLSX;
	var MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_ADD_FIELD = _C.MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_ADD_FIELD;
	var MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_RESET_PREVIEW = _C.MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_RESET_PREVIEW;
	var MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_DONE_PREVIEW = _C.MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_DONE_PREVIEW;
	var MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL = _C.MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL;
	var MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE = _C.MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE;
	var PAGINATION_STRATEGIES = _C.PAGINATION_STRATEGIES;
	var PREVIEW_LIMIT = _C.PREVIEW_LIMIT;
	var MANUAL_RUN_MAX_PAGES = _C.MANUAL_RUN_MAX_PAGES;
	var normalizePaginationStrategy = _C.normalizePaginationStrategy;
	var normalizeStateLinksSetupMode = _C.normalizeStateLinksSetupMode;
	var defaultWizardModel = _C.buildDefaultWizardModel;

	let currentState = null;
	let selectedPaginationStrategy = null;
	let selectionPollTimer = null;
	let lastPolledFieldCount = 0;
	let currentPollPurpose = null;
	let paginationAssistBaselineSelector = null;
	let scrapeRunPollTimer = null;
	let activeWizardRunId = null;
	let activeWizardRunStatus = null;
	let activeWizardRunProgress = {
		pagesScraped: 0,
		rowsCollected: 0
	};
	let scrapeAllInFlight = false;
	let exportInFlight = false;
	let lastExportRunId = null;
	let lastExportRowCount = 0;
	let lastRunPagesScraped = 0;
	let lastCompletedDurationSeconds = null;
	let paginationTestAttemptSeq = 0;
	let pendingPaginationTest = null;
	let selectedMode = MODE_MANUAL;
	let modePromptActionInFlight = false;
	let pendingModeControlRequestId = null;
	let pendingModeControlSessionId = null;
	let pendingModeControlAction = null;
	let manualDecisionArmedAction = null;
	let sidebarViewMode = VIEW_MODE_HOME;
	let isCardSelectionArmed = false;
	let isPaginationSelectionArmed = false;
	let isStateLinksSelectionArmed = false;
	let isDropdownSelectionArmed = false;

	function byId(id) {
		return document.getElementById(id);
	}

	function sendMessage(payload) {
		return new Promise(function(resolve, reject) {
			chrome.runtime.sendMessage(payload, function(response) {
				if (chrome.runtime.lastError) {
					reject(new Error(chrome.runtime.lastError.message));
					return;
				}
				resolve(response);
			});
		});
	}

	function delay(ms) {
		return new Promise(function(resolve) {
			setTimeout(resolve, ms);
		});
	}

	function normalizeModePrompt(prompt) {
		if (!prompt || typeof prompt !== "object") {
			return null;
		}
		if (!prompt.id || typeof prompt.id !== "string") {
			return null;
		}
		return {
			id: prompt.id,
			status: prompt.status === "resolved" ? "resolved" : "pending",
			eyebrow: String(prompt.eyebrow || "Location Scraper"),
			title: String(prompt.title || "Please confirm"),
			message: String(prompt.message || ""),
			okText: String(prompt.okText || "Continue"),
			cancelText: String(prompt.cancelText || "Cancel"),
			choice: prompt.choice === true,
			createdAt: prompt.createdAt || null,
			resolvedAt: prompt.resolvedAt || null
		};
	}

	function normalizeModeSessionUi(modeSessionUi) {
		if (!modeSessionUi || typeof modeSessionUi !== "object") {
			return null;
		}
		const status = modeSessionUi.status && typeof modeSessionUi.status === "object"
			? modeSessionUi.status
			: {};
		const notice = modeSessionUi.notice && typeof modeSessionUi.notice === "object"
			? modeSessionUi.notice
			: {};
		const controls = modeSessionUi.controls && typeof modeSessionUi.controls === "object"
			? modeSessionUi.controls
			: {};
		const controlRequest = modeSessionUi.controlRequest && typeof modeSessionUi.controlRequest === "object"
			? modeSessionUi.controlRequest
			: null;
		const controlAck = modeSessionUi.controlAck && typeof modeSessionUi.controlAck === "object"
			? modeSessionUi.controlAck
			: null;
		const manualSetup = modeSessionUi.manualSetup && typeof modeSessionUi.manualSetup === "object"
			? modeSessionUi.manualSetup
			: null;
		const manualSetupFields = manualSetup && Array.isArray(manualSetup.fields)
			? manualSetup.fields
			: [];
		const manualSetupRows = manualSetup && Array.isArray(manualSetup.sampleRows)
			? manualSetup.sampleRows
			: [];
  const dropdownSetup = modeSessionUi.dropdownSetup && typeof modeSessionUi.dropdownSetup === "object"
    ? modeSessionUi.dropdownSetup
    : null;
  const dropdownSetupSteps = dropdownSetup && Array.isArray(dropdownSetup.steps)
    ? dropdownSetup.steps
    : [];

		return {
			sessionId: typeof modeSessionUi.sessionId === "string" ? modeSessionUi.sessionId : null,
			instructionText: typeof modeSessionUi.instructionText === "string" ? modeSessionUi.instructionText : "",
			status: {
				badge: typeof status.badge === "string" ? status.badge : "",
				progressPct: Number.isFinite(Number(status.progressPct)) ? Number(status.progressPct) : null,
				mainLine: typeof status.mainLine === "string" ? status.mainLine : "",
				subLine: typeof status.subLine === "string" ? status.subLine : "",
				liveDetail: typeof status.liveDetail === "string" ? status.liveDetail : "",
				isPaused: status.isPaused === true,
				linksIdentified: Number.isFinite(Number(status.linksIdentified)) ? Math.max(0, Math.floor(Number(status.linksIdentified))) : null,
				locationsCollected: Number.isFinite(Number(status.locationsCollected)) ? Math.max(0, Math.floor(Number(status.locationsCollected))) : null
			},
			notice: {
				tone: typeof notice.tone === "string" ? notice.tone : "",
				text: typeof notice.text === "string" ? notice.text : "",
				at: notice.at || null
			},
			controls: {
				canPause: controls.canPause === true,
				canCancel: controls.canCancel === true,
				canDownload: controls.canDownload === true,
				hasRows: controls.hasRows === true
			},
			controlRequest: controlRequest ? {
				requestId: typeof controlRequest.requestId === "string" ? controlRequest.requestId : null,
				action: typeof controlRequest.action === "string" ? controlRequest.action : "",
				requestedAt: controlRequest.requestedAt || null
			} : null,
			controlAck: controlAck ? {
				requestId: typeof controlAck.requestId === "string" ? controlAck.requestId : null,
				action: typeof controlAck.action === "string" ? controlAck.action : "",
				ok: controlAck.ok !== false,
				error: typeof controlAck.error === "string" ? controlAck.error : "",
				at: controlAck.at || null
			} : null,
			manualSetup: manualSetup ? {
				phase: typeof manualSetup.phase === "string" ? manualSetup.phase : "",
				stageLabel: typeof manualSetup.stageLabel === "string" ? manualSetup.stageLabel : "",
				linksIdentified: Number.isFinite(Number(manualSetup.linksIdentified)) ? Math.max(0, Math.floor(Number(manualSetup.linksIdentified))) : null,
				cardsFound: Number.isFinite(Number(manualSetup.cardsFound)) ? Math.max(0, Math.floor(Number(manualSetup.cardsFound))) : 0,
				currentLevel: Number.isFinite(Number(manualSetup.currentLevel)) ? Math.max(1, Math.floor(Number(manualSetup.currentLevel))) : null,
				nextLevel: Number.isFinite(Number(manualSetup.nextLevel)) ? Math.max(2, Math.floor(Number(manualSetup.nextLevel))) : null,
				flowStep: Number.isFinite(Number(manualSetup.flowStep)) ? Math.max(1, Math.floor(Number(manualSetup.flowStep))) : null,
				runStep: Number.isFinite(Number(manualSetup.runStep)) ? Math.max(3, Math.floor(Number(manualSetup.runStep))) : null,
				fields: manualSetupFields.map(function(field, index) {
					const fieldObj = field && typeof field === "object" ? field : {};
					const fallbackId = "field_" + (index + 1);
					return {
						id: typeof fieldObj.id === "string" ? fieldObj.id : fallbackId,
						name: typeof fieldObj.name === "string" && fieldObj.name.trim() ? fieldObj.name.trim() : fallbackId,
						selector: typeof fieldObj.selector === "string" ? fieldObj.selector : "",
						type: typeof fieldObj.type === "string" ? fieldObj.type : "text",
						builtin: fieldObj.builtin === true
					};
				}),
				sampleRows: manualSetupRows.slice(0, PREVIEW_LIMIT).map(function(row) {
					return row && typeof row === "object" ? row : {};
				})
			} : null,
    dropdownSetup: dropdownSetup ? {
      phase: typeof dropdownSetup.phase === "string" ? dropdownSetup.phase : "",
      dropdownCount: Number.isFinite(Number(dropdownSetup.dropdownCount)) ? Math.max(0, Math.floor(Number(dropdownSetup.dropdownCount))) : 0,
      needsSubmitButton: dropdownSetup.needsSubmitButton === true ? true : (dropdownSetup.needsSubmitButton === false ? false : null),
      hasPagination: dropdownSetup.hasPagination === true ? true : (dropdownSetup.hasPagination === false ? false : null),
				steps: dropdownSetupSteps.map(function(step, index) {
					const stepObj = step && typeof step === "object" ? step : {};
					const rawState = String(stepObj.state || "").toLowerCase();
					let stateValue = "locked";
					if (rawState === "done" || rawState === "current" || rawState === "locked") {
						stateValue = rawState;
					}
					return {
						index: Number.isFinite(Number(stepObj.index)) ? Math.max(1, Math.floor(Number(stepObj.index))) : (index + 1),
						title: typeof stepObj.title === "string" ? stepObj.title : "",
          state: stateValue
        };
      })
    } : null
  };
}

	function ensureStateShape(state) {
		const next = Object.assign({}, state || {});
		if (typeof next.activeMode === "undefined") {
			next.activeMode = null;
		}
		if (!next.modeRunStatus) {
			next.modeRunStatus = "idle";
		}
		if (typeof next.modeLastError === "undefined") {
			next.modeLastError = null;
		}
		next.wizardSteps = Object.assign({}, DEFAULT_STEPS, next.wizardSteps || {});
		next.wizardModel = Object.assign(defaultWizardModel(), next.wizardModel || {});
		next.wizardModel.pagination = Object.assign(defaultWizardModel().pagination, (next.wizardModel && next.wizardModel.pagination) || {});
		if (!Array.isArray(next.wizardModel.fields)) {
			next.wizardModel.fields = [];
		}
		if (!Array.isArray(next.wizardModel.sampleRows)) {
			next.wizardModel.sampleRows = [];
		}
		next.modePrompt = normalizeModePrompt(next.modePrompt);
		next.modeSessionUi = normalizeModeSessionUi(next.modeSessionUi);
		next.stateLinksSetupMode = normalizeStateLinksSetupMode(next.stateLinksSetupMode);
		return next;
	}

	function openStep(stepId) {
		if (selectedMode !== MODE_MANUAL) {
			return;
		}
		const targetStep = document.querySelector(".step[data-step='" + stepId + "']");
		if (targetStep && targetStep.classList.contains("step-muted")) {
			return;
		}
		document.querySelectorAll(".step").forEach(function(stepEl) {
			stepEl.classList.toggle("open", stepEl.dataset.step === stepId);
		});
	}

	function getAssistSelector(model) {
		const source = model || (currentState && currentState.wizardModel) || {};
		const pagination = source.pagination || {};
		return pagination.assistRef && pagination.assistRef.selector ? pagination.assistRef.selector : null;
	}

	function cloneJsonSafe(value) {
		if (value == null) {
			return value;
		}
		try {
			return JSON.parse(JSON.stringify(value));
		} catch (e) {
			return value;
		}
	}

	function buildPaginationSnapshotFromModel(model) {
		const pagination = model && model.pagination ? model.pagination : {};
		return {
			assistRef: cloneJsonSafe(pagination.assistRef || null),
			assistPagerRef: cloneJsonSafe(pagination.assistPagerRef || null),
			assistStrategy: pagination.assistStrategy || null,
			preferredStrategy: pagination.preferredStrategy || null,
			assistLocked: !!pagination.assistLocked,
			noPagination: !!pagination.noPagination,
			testConfirmed: !!pagination.testConfirmed,
			lastPageNumber: pagination.lastPageNumber == null ? null : pagination.lastPageNumber,
			maxPageNumber: pagination.maxPageNumber == null ? null : pagination.maxPageNumber
		};
	}

	function applyPaginationSnapshot(snapshot, options) {
		if (!snapshot || !currentState || !currentState.wizardModel || !currentState.wizardModel.pagination) {
			return false;
		}
		const config = options || {};
		const pagination = currentState.wizardModel.pagination;
		pagination.assistRef = cloneJsonSafe(snapshot.assistRef || null);
		pagination.assistPagerRef = cloneJsonSafe(snapshot.assistPagerRef || null);
		pagination.assistStrategy = snapshot.assistStrategy || null;
		pagination.preferredStrategy = snapshot.preferredStrategy || null;
		pagination.assistLocked = !!snapshot.assistLocked;
		pagination.noPagination = !!snapshot.noPagination;
		pagination.testConfirmed = !!snapshot.testConfirmed;
		pagination.lastPageNumber = config.resetLastPageNumber ? null : (snapshot.lastPageNumber == null ? null : snapshot.lastPageNumber);
		pagination.maxPageNumber = snapshot.maxPageNumber == null ? null : snapshot.maxPageNumber;
		selectedPaginationStrategy = normalizePaginationStrategy(pagination.preferredStrategy || pagination.assistStrategy || null);
		return true;
	}

	function clearPaginationAssistLocalState(keepPreferredStrategy) {
		if (!currentState || !currentState.wizardModel || !currentState.wizardModel.pagination) {
			return;
		}
		setPaginationSelectionArmed(false);
		const pagination = currentState.wizardModel.pagination;
		pagination.assistRef = null;
		pagination.assistStrategy = null;
		pagination.assistPagerRef = null;
		pagination.assistLocked = false;
		pagination.lastPageNumber = null;
		pagination.maxPageNumber = null;
		pagination.noPagination = false;
		pagination.testConfirmed = false;
		if (!keepPreferredStrategy) {
			pagination.preferredStrategy = null;
		}
	}

	function resolveEffectivePaginationStrategy(testContext) {
		const pagination = currentState && currentState.wizardModel ? (currentState.wizardModel.pagination || {}) : {};
		const lastPayload = testContext && testContext.lastTestPayload ? testContext.lastTestPayload : {};
		const ordered = [
			pagination.assistStrategy || null,
			pagination.preferredStrategy || null,
			selectedPaginationStrategy || null,
			lastPayload.strategy || null,
			lastPayload && lastPayload.detection ? (lastPayload.detection.strategy || null) : null
		];
		for (let i = 0; i < ordered.length; i += 1) {
			const normalized = normalizePaginationStrategy(ordered[i]);
			if (normalized) {
				return normalized;
			}
		}
		return null;
	}

	function isNonRewindPaginationStrategy(strategy) {
		return strategy === "clickMore";
	}

	function getPaginationStrategyLabel(strategy) {
		if (strategy === "nextLink") {
			return "Next Link";
		}
		if (strategy === "clickMore") {
			return "Click More";
		}
		if (strategy === "numbered") {
			return "Numbered";
		}
		return "Unknown";
	}

	function getPreviewCountText(cardsFound) {
		const total = Number(cardsFound || 0);
		if (total <= 0) {
			return "Showing 0 records";
		}
		if (total > PREVIEW_LIMIT) {
			return "Showing " + PREVIEW_LIMIT + " of " + total + " records";
		}
		return "Showing " + total + " records";
	}

	function getScrapeProgressMaxPages() {
		const pagination = currentState && currentState.wizardModel ? (currentState.wizardModel.pagination || {}) : {};
		if (pagination.noPagination) {
			return 1;
		}
		const detectedMax = Number(pagination.maxPageNumber);
		if (Number.isFinite(detectedMax) && detectedMax > 0) {
			return detectedMax;
		}
		return MANUAL_RUN_MAX_PAGES;
	}

	function stepAfter(stepId) {
		const index = STEP_ORDER.indexOf(stepId);
		if (index < 0 || index + 1 >= STEP_ORDER.length) {
			return null;
		}
		return STEP_ORDER[index + 1];
	}

	function setStepStatus(stepId, status) {
		if (!currentState) {
			return;
		}
		currentState.wizardSteps[stepId] = status;
		renderStepStatus();
	}

