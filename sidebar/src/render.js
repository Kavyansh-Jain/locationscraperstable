// Extracted: All render functions
// Includes: renderStepStatus, renderModeSelector, renderHomeCards, renderStateLinksWorkflow,
// renderDataSetup, renderPagination, renderScrapeControls, renderAll, etc.

	function renderStepStatus() {
		const steps = currentState && currentState.wizardSteps ? currentState.wizardSteps : DEFAULT_STEPS;
		const dataSetupDone = steps.dataSetup === "done";
		const paginationDone = steps.paginationScroll === "done";
		const scrapeDone = steps.scrape === "done";

		STEP_ORDER.forEach(function(stepId) {
			const stepEl = document.querySelector(".step[data-step='" + stepId + "']");
			const rawStatus = steps[stepId] || "not_started";
			const labelEl = byId("state-" + stepId);
			let label = STEP_LABELS[rawStatus] || STEP_LABELS.not_started;

			if (stepEl) {
				stepEl.classList.remove("done", "in-progress", "step-muted", "seed-done");
			}

			if (selectedMode !== MODE_MANUAL) {
				if (stepEl) {
					stepEl.classList.add("step-muted");
					stepEl.classList.remove("open");
				}
			} else if (!dataSetupDone) {
				if (stepId === "dataSetup") {
					if (stepEl) {
						stepEl.classList.add("in-progress", "open");
					}
					label = STEP_LABELS.in_progress;
				} else {
					if (stepEl) {
						stepEl.classList.add("step-muted");
						stepEl.classList.remove("open");
					}
				}
			} else if (!paginationDone) {
				if (stepId === "dataSetup") {
					if (stepEl) {
						stepEl.classList.add("done");
					}
					label = STEP_LABELS.done;
				} else if (stepId === "paginationScroll") {
					if (stepEl) {
						stepEl.classList.add("in-progress", "open");
					}
					label = STEP_LABELS.in_progress;
				} else {
					if (stepEl) {
						stepEl.classList.add("step-muted");
						stepEl.classList.remove("open");
					}
				}
			} else {
				if (stepId === "dataSetup" || stepId === "paginationScroll") {
					if (stepEl) {
						stepEl.classList.add("done");
					}
					label = STEP_LABELS.done;
				} else {
					if (scrapeDone) {
						if (stepEl) {
							stepEl.classList.add("done");
						}
						label = STEP_LABELS.done;
					} else {
						if (stepEl) {
							stepEl.classList.add("in-progress");
						}
						label = STEP_LABELS.in_progress;
					}
					if (rawStatus === "in_progress" && stepEl) {
						stepEl.classList.add("in-progress");
					}
				}
			}

			if (labelEl) {
				labelEl.textContent = label;
			}
		});

		if (selectedMode === MODE_MANUAL) {
			const hasOpenUnlockedStep = STEP_ORDER.some(function(stepId) {
				const stepEl = document.querySelector(".step[data-step='" + stepId + "']");
				return !!(stepEl && stepEl.classList.contains("open") && !stepEl.classList.contains("step-muted"));
			});
			if (!hasOpenUnlockedStep) {
				let fallbackOpenStep = "dataSetup";
				if (dataSetupDone && !paginationDone) {
					fallbackOpenStep = "paginationScroll";
				} else if (paginationDone && !scrapeDone) {
					fallbackOpenStep = "scrape";
				} else if (scrapeDone) {
					fallbackOpenStep = "scrape";
				}
				const fallbackStepEl = document.querySelector(".step[data-step='" + fallbackOpenStep + "']");
				if (fallbackStepEl && !fallbackStepEl.classList.contains("step-muted")) {
					fallbackStepEl.classList.add("open");
				}
			}
		}
	}

	function hasManualProgress() {
		if (!currentState) {
			return false;
		}
		const steps = currentState.wizardSteps || {};
		const model = currentState.wizardModel || {};
		const pagination = model.pagination || {};
		const hasStepProgress = STEP_ORDER.some(function(stepId) {
			return (steps[stepId] || "not_started") !== "not_started";
		});
		const cardsFound = Number(model.cardsFound || 0);
		const fieldCount = Array.isArray(model.fields) ? model.fields.length : 0;
		const sampleCount = Array.isArray(model.sampleRows) ? model.sampleRows.length : 0;
		const hasPaginationSelection = !!(
			pagination.preferredStrategy ||
			pagination.assistStrategy ||
			pagination.assistRef ||
			pagination.noPagination ||
			pagination.testConfirmed
		);
		return hasStepProgress || cardsFound > 0 || fieldCount > 0 || sampleCount > 0 || hasPaginationSelection;
	}

	function normalizeMode(mode) {
		if (mode === MODE_MANUAL || mode === MODE_STATE_LINKS || mode === MODE_DROP_LINKS) {
			return mode;
		}
		return null;
	}

	function getModeTitle(mode) {
		return MODE_LABELS[mode] || "Mode";
	}

	function getRunnerHintForMode(mode) {
		if (mode === MODE_STATE_LINKS) {
			return "This mode follows state, city, or location links automatically and collects rows from each destination page.";
		}
		if (mode === MODE_DROP_LINKS) {
			return "This mode works through dropdown filters for you, then runs the same clean extraction flow on the results.";
		}
		return "";
	}

	function syncSelectedModeFromState() {
		const fromState = normalizeMode(currentState && currentState.activeMode ? currentState.activeMode : null);
		if (fromState) {
			selectedMode = fromState;
			return;
		}
		if (!normalizeMode(selectedMode)) {
			selectedMode = MODE_MANUAL;
		}
	}

	function renderModeSelector() {
		document.querySelectorAll(".mode-chip").forEach(function(chip) {
			chip.classList.toggle("active", chip.dataset.mode === selectedMode);
			chip.setAttribute("aria-pressed", chip.dataset.mode === selectedMode ? "true" : "false");
		});
	}

	function renderHomeCards() {
		document.querySelectorAll(".home-mode-card").forEach(function(card) {
			const mode = card.dataset.homeMode || "";
			card.classList.toggle("is-selected", mode === selectedMode);
		});
	}

	function getStateLinksSetupMode() {
		return normalizeStateLinksSetupMode(currentState && currentState.stateLinksSetupMode);
	}

	function getStateLinksSetupModeFromUi() {
		const activeTab = document.querySelector(".state-links-setup-tab.active") ||
			document.querySelector('.state-links-setup-tab[aria-selected="true"]');
		if (activeTab && activeTab.dataset && activeTab.dataset.stateLinksSetupMode) {
			return normalizeStateLinksSetupMode(activeTab.dataset.stateLinksSetupMode);
		}
		return getStateLinksSetupMode();
	}

	function isStateLinksFocusedDetailView() {
		return sidebarViewMode === VIEW_MODE_DETAIL && selectedMode === MODE_STATE_LINKS;
	}

	function getHomeTargetHostname() {
		const rawUrl = currentState && currentState.url ? String(currentState.url).trim() : "";
		if (!rawUrl) {
			return "No active website";
		}
		try {
			const parsed = new URL(rawUrl);
			if (parsed.hostname) {
				return parsed.hostname;
			}
		} catch (e) {
			// continue with fallback parsing
		}
		const fallbackHost = rawUrl
			.replace(/^[a-z]+:\/\//i, "")
			.split(/[/?#]/)[0]
			.trim();
		return fallbackHost || "No active website";
	}

	function renderHomeTarget() {
		const hostEl = byId("homeTargetHost");
		if (!hostEl) {
			return;
		}
		const hostname = getHomeTargetHostname();
		hostEl.textContent = hostname;
		hostEl.title = hostname;
	}

	function setCardSelectionArmed(isArmed) {
		isCardSelectionArmed = !!isArmed;
		const selectCardBtn = byId("selectCardBtn");
		if (!selectCardBtn) {
			return;
		}
		selectCardBtn.classList.toggle("is-armed", isCardSelectionArmed);
		selectCardBtn.textContent = isCardSelectionArmed ? "Selecting on page..." : "Select location card";
	}

	function setPaginationSelectionArmed(isArmed) {
		isPaginationSelectionArmed = !!isArmed;
		const selectPaginationBtn = byId("selectPaginationBtn");
		if (!selectPaginationBtn) {
			return;
		}
		selectPaginationBtn.classList.toggle("is-armed", isPaginationSelectionArmed);
		selectPaginationBtn.textContent = isPaginationSelectionArmed ? "Selecting on page..." : "Select from page";
	}

	function setStateLinksSelectionArmed(isArmed) {
		isStateLinksSelectionArmed = !!isArmed;
		const selectBtn = byId("stateLinksSelectBtn");
		if (!selectBtn || selectedMode !== MODE_STATE_LINKS) {
			return;
		}
		if (isStateLinksSelectionArmed) {
			selectBtn.classList.add("is-armed");
			selectBtn.classList.remove("is-running");
			selectBtn.textContent = "Selecting links...";
			return;
		}
		selectBtn.classList.remove("is-armed");
		selectBtn.textContent = "Select Link";
	}

	function setDropdownSelectionArmed(isArmed) {
		isDropdownSelectionArmed = !!isArmed;
		const selectBtn = byId("stateLinksSelectBtn");
		if (!selectBtn || selectedMode !== MODE_DROP_LINKS) {
			return;
		}
		if (isDropdownSelectionArmed) {
			selectBtn.classList.add("is-armed");
			selectBtn.classList.remove("is-running");
			selectBtn.textContent = "Selecting dropdowns...";
			return;
		}
		selectBtn.classList.remove("is-armed");
		selectBtn.textContent = "Select Link";
	}

	function setManualDecisionArmedAction(action) {
		const normalized = String(action || "");
		if (normalized === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL ||
			normalized === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE) {
			manualDecisionArmedAction = normalized;
			return;
		}
		manualDecisionArmedAction = null;
	}

	function renderModeGuides() {
		const showDetail = sidebarViewMode === VIEW_MODE_DETAIL;
		const stateGuide = byId("stateLinksGuide");
		const dropdownGuide = byId("dropdownGuide");
		if (stateGuide) {
			stateGuide.classList.toggle("hidden", !(showDetail && (selectedMode === MODE_STATE_LINKS || selectedMode === MODE_DROP_LINKS)));
		}
		if (dropdownGuide) {
			dropdownGuide.classList.add("hidden");
		}
	}

	function renderStateLinksFocusedChrome() {
		const setupTabs = byId("stateLinksSetupTabs");
		const autoTab = byId("stateLinksTabAutomatic");
		const manualTab = byId("stateLinksTabManual");
		const isFocused = isStateLinksFocusedDetailView();
		const setupMode = getStateLinksSetupMode();
		if (setupTabs) {
			setupTabs.classList.toggle("hidden", !isFocused);
		}

		if (autoTab) {
			const isActive = isFocused && setupMode === STATE_LINKS_SETUP_AUTOMATIC;
			autoTab.classList.toggle("active", isActive);
			autoTab.setAttribute("aria-selected", isActive ? "true" : "false");
		}
		if (manualTab) {
			const isActive = isFocused && setupMode === STATE_LINKS_SETUP_MANUAL;
			manualTab.classList.toggle("active", isActive);
			manualTab.setAttribute("aria-selected", isActive ? "true" : "false");
		}
	}

	function toSafeNonNegativeInt(value) {
		const numeric = Number(value);
		if (!Number.isFinite(numeric)) {
			return null;
		}
		return Math.max(0, Math.floor(numeric));
	}

	function collectStateLinksStatusLines(status) {
		return [
			status && status.mainLine ? status.mainLine : "",
			status && status.subLine ? status.subLine : "",
			status && status.liveDetail ? status.liveDetail : ""
		].filter(function(line) {
			return !!String(line || "").trim();
		});
	}

	function extractCountFromLines(lines, patterns) {
		for (let pIndex = 0; pIndex < patterns.length; pIndex += 1) {
			const pattern = patterns[pIndex];
			for (let i = 0; i < lines.length; i += 1) {
				const line = String(lines[i] || "");
				const match = line.match(pattern);
				if (!match || typeof match[1] === "undefined") {
					continue;
				}
				const parsed = toSafeNonNegativeInt(match[1]);
				if (parsed != null) {
					return parsed;
				}
			}
		}
		return 0;
	}

	function deriveStateLinksIdentifiedCount(status) {
		const explicitCount = toSafeNonNegativeInt(status && status.linksIdentified);
		if (explicitCount != null) {
			return explicitCount;
		}
		const lines = collectStateLinksStatusLines(status);
		return extractCountFromLines(lines, [
			/found\s+(\d+)\s+top[-\s]?level\s+links?/i,
			/\bstate\s+\d+\s*\/\s*(\d+)\b/i,
			/\b(\d+)\s+top[-\s]?level\s+links?/i
		]);
	}

	function deriveStateLinksLocationsCount(status) {
		const explicitCount = toSafeNonNegativeInt(status && status.locationsCollected);
		if (explicitCount != null) {
			return explicitCount;
		}
		const lines = collectStateLinksStatusLines(status);
		return extractCountFromLines(lines, [
			/locations?\s*(?:so\s*far|collected)?\s*[:=]\s*(\d+)/i,
			/\b(\d+)\s+locations?\b/i
		]);
	}

	function stripLocationsSoFarFragment(text) {
		const raw = String(text || "").trim();
		if (!raw) {
			return "";
		}
		const cleaned = raw
			.replace(/\s*\|\s*Locations\s+so\s+far\s*:\s*\d+\s*/gi, " ")
			.replace(/Locations\s+so\s+far\s*:\s*\d+\s*/gi, " ")
			.replace(/\s*\|\s*\|\s*/g, " | ")
			.replace(/\s{2,}/g, " ")
			.replace(/^\s*\|\s*/, "")
			.replace(/\s*\|\s*$/, "")
			.trim();
		return cleaned;
	}

	function deriveStateLinksManualNextLevel(manualSetup) {
		if (!manualSetup || typeof manualSetup !== "object") {
			return 2;
		}
		const stageLabel = String(manualSetup.stageLabel || "");
		const stageMatch = stageLabel.match(/level\s+(\d+)\s+link\s+check/i);
		if (stageMatch && Number.isFinite(Number(stageMatch[1]))) {
			return Math.max(2, Math.floor(Number(stageMatch[1])));
		}
		const explicit = toSafeNonNegativeInt(manualSetup.nextLevel);
		if (explicit != null && explicit >= 2) {
			return explicit;
		}
		return 2;
	}

	function deriveStateLinksManualCurrentLevel(manualSetup) {
		if (!manualSetup || typeof manualSetup !== "object") {
			return 1;
		}
		const explicit = toSafeNonNegativeInt(manualSetup.currentLevel);
		if (explicit != null && explicit >= 1) {
			return explicit;
		}
		const stageLabel = String(manualSetup.stageLabel || "");
		const stageMatch = stageLabel.match(/level\s+(\d+)/i);
		if (stageMatch && Number.isFinite(Number(stageMatch[1]))) {
			return Math.max(1, Math.floor(Number(stageMatch[1])));
		}
		return Math.max(1, deriveStateLinksManualNextLevel(manualSetup) - 1);
	}

	function deriveStateLinksManualRunStep(manualSetup) {
		if (!manualSetup || typeof manualSetup !== "object") {
			return 3;
		}
		const explicit = toSafeNonNegativeInt(manualSetup.runStep);
		if (explicit != null && explicit >= 3) {
			return explicit;
		}
		const currentLevel = deriveStateLinksManualCurrentLevel(manualSetup);
		return Math.max(3, currentLevel + 2);
	}

	function deriveStateLinksManualFlowStep(manualSetup) {
		if (!manualSetup || typeof manualSetup !== "object") {
			return 1;
		}
		const explicit = toSafeNonNegativeInt(manualSetup.flowStep);
		if (explicit != null && explicit >= 1) {
			return explicit;
		}
		const phase = String(manualSetup.phase || "");
		const currentLevel = deriveStateLinksManualCurrentLevel(manualSetup);
		if (phase === "pickLevel1") {
			return 1;
		}
		if (phase === "pickDeeper" || phase === "pickLocationCard") {
			return Math.max(2, currentLevel + 1);
		}
		if (phase === "previewReady" || phase === "scraping") {
			return deriveStateLinksManualRunStep(manualSetup);
		}
		return 1;
	}

	function renderStateLinksFlowSteps(container, steps) {
		if (!container) {
			return;
		}
		container.innerHTML = "";
		const safeSteps = Array.isArray(steps) ? steps : [];
		if (!safeSteps.length) {
			container.classList.add("hidden");
			return;
		}
		safeSteps.forEach(function(step) {
			const row = document.createElement("div");
			row.className = "state-links-flow-step";
			const state = String(step && step.state ? step.state : "locked");
			if (state === "done") {
				row.classList.add("is-done");
			} else if (state === "current") {
				row.classList.add("is-current");
			} else {
				row.classList.add("is-locked");
			}

			const indexChip = document.createElement("span");
			indexChip.className = "state-links-flow-step-index";
			indexChip.textContent = String(step && step.index != null ? step.index : "");

			const title = document.createElement("span");
			title.className = "state-links-flow-step-title";
			title.textContent = String(step && step.title ? step.title : "");

			row.appendChild(indexChip);
			row.appendChild(title);
			container.appendChild(row);
		});
		container.classList.remove("hidden");
	}

	function normalizeFlowStepState(value) {
		const raw = String(value || "").toLowerCase();
		if (raw === "done" || raw === "current" || raw === "locked") {
			return raw;
		}
		return "locked";
	}

	function deriveDropdownFallbackFlowSteps(dropdownSetup, isRunningCurrent, isCancelingCurrent, instructionText) {
		const setup = dropdownSetup && typeof dropdownSetup === "object" ? dropdownSetup : {};
		const phase = String(setup.phase || "");
		const dropdownCount = Math.max(0, Number(setup.dropdownCount) || 0);
		const needsSubmitButton = setup.needsSubmitButton === true ? true : (setup.needsSubmitButton === false ? false : null);
		const hasPagination = setup.hasPagination === true ? true : (setup.hasPagination === false ? false : null);
		const phaseOrder = [
			"pickDropdown",
			"confirmAddDropdown",
			"confirmSubmitNeed",
			"pickSubmitButton",
			"previewCheck",
			"pickLocationCard",
			"paginationCheck",
			"pickPagination",
			"scraping",
			"completed"
		];
		const phaseIndex = phaseOrder.indexOf(phase);
		const reached = function(targetPhase) {
			const targetIndex = phaseOrder.indexOf(targetPhase);
			if (targetIndex < 0 || phaseIndex < 0) {
				return false;
			}
			return phaseIndex >= targetIndex;
		};
		const steps = [];
		const hasSetupSignal = dropdownCount > 0 || !!phase || isRunningCurrent || isCancelingCurrent || !!instructionText;
		if (!hasSetupSignal) {
			return [
				{ index: 1, title: "Select Dropdown 1", state: "current" },
				{ index: 2, title: "Run & Scrape", state: "locked" }
			];
		}

		const activePickIndex = Math.max(1, dropdownCount + (phase === "pickDropdown" ? 1 : 0));
		for (let index = 1; index <= activePickIndex; index += 1) {
			let stateValue = "locked";
			if (phase === "pickDropdown") {
				if (index < activePickIndex) {
					stateValue = "done";
				} else if (index === activePickIndex) {
					stateValue = "current";
				}
			} else if (index <= dropdownCount) {
				stateValue = "done";
			}
			steps.push({
				index: steps.length + 1,
				title: "Select Dropdown " + index,
				state: stateValue
			});
		}

		const isSetupDecisionPhase = phase === "confirmAddDropdown" || phase === "confirmSubmitNeed";
		steps.push({
			index: steps.length + 1,
			title: "Confirm Dropdown Setup",
			state: isSetupDecisionPhase ? "current" : (reached("pickSubmitButton") || reached("previewCheck") ? "done" : "locked")
		});

		const shouldShowPickSubmitStep = needsSubmitButton === true || phase === "pickSubmitButton" || reached("previewCheck");
		if (shouldShowPickSubmitStep) {
			steps.push({
				index: steps.length + 1,
				title: "Select GO/Search Button",
				state: phase === "pickSubmitButton" ? "current" : (reached("previewCheck") ? "done" : "locked")
			});
		}

		steps.push({
			index: steps.length + 1,
			title: "Preview Check",
			state: phase === "previewCheck" ? "current" : (reached("pickLocationCard") ? "done" : "locked")
		});
		steps.push({
			index: steps.length + 1,
			title: "Select Location Card",
			state: phase === "pickLocationCard" ? "current" : (reached("paginationCheck") ? "done" : "locked")
		});
		steps.push({
			index: steps.length + 1,
			title: "Confirm Pagination",
			state: phase === "paginationCheck" ? "current" : (reached("scraping") || reached("completed") ? "done" : "locked")
		});

		const shouldShowPickPaginationStep = hasPagination === true || phase === "pickPagination" || reached("scraping");
		if (shouldShowPickPaginationStep) {
			steps.push({
				index: steps.length + 1,
				title: "Select Pagination Controls",
				state: phase === "pickPagination" ? "current" : (reached("scraping") || reached("completed") ? "done" : "locked")
			});
		}

		steps.push({
			index: steps.length + 1,
			title: "Run & Scrape",
			state: phase === "completed" ? "done" : ((phase === "scraping" || isRunningCurrent || isCancelingCurrent) ? "current" : "locked")
		});

		if (!steps.some(function(step) { return step.state === "current"; })) {
			const firstLocked = steps.findIndex(function(step) {
				return step.state === "locked";
			});
			if (firstLocked >= 0) {
				steps[firstLocked].state = "current";
			} else if (steps.length) {
				steps[steps.length - 1].state = "current";
			}
		}
		return steps;
	}

	function deriveDropdownFlowSteps(dropdownSetup, isRunningCurrent, isCancelingCurrent, instructionText) {
		const setup = dropdownSetup && typeof dropdownSetup === "object" ? dropdownSetup : null;
		if (setup && Array.isArray(setup.steps) && setup.steps.length) {
			const normalized = setup.steps.map(function(step, index) {
				const stepObj = step && typeof step === "object" ? step : {};
				return {
					index: Number.isFinite(Number(stepObj.index)) ? Math.max(1, Math.floor(Number(stepObj.index))) : (index + 1),
					title: String(stepObj.title || ""),
					state: normalizeFlowStepState(stepObj.state)
				};
			});
			if (!normalized.some(function(step) { return step.state === "current"; }) && normalized.length) {
				const firstLocked = normalized.findIndex(function(step) {
					return step.state === "locked";
				});
				if (firstLocked >= 0) {
					normalized[firstLocked].state = "current";
				}
			}
			return normalized;
		}
		return deriveDropdownFallbackFlowSteps(dropdownSetup, isRunningCurrent, isCancelingCurrent, instructionText);
	}

	function renderStateLinksWorkflow() {
		const workflowGuide = byId("stateLinksGuide");
		const sourceLabel = byId("stateLinksSourceLabel");
		const sourceCopy = document.querySelector(".state-links-source-copy");
		const selectBtn = byId("stateLinksSelectBtn");
		const stepOneSection = byId("stateLinksStepOneSection");
		const stepOneTitleEl = byId("stateLinksStepOneTitle");
		const stepTwoTitleEl = byId("stateLinksStepTwoTitle");
		const flowStepsEl = byId("stateLinksFlowSteps");
		const statusCard = document.querySelector(".state-links-status-card");
		const statusEyebrow = byId("stateLinksStatusEyebrow");
		const stageText = byId("stateLinksStageText");
		const manualDecisionBlock = byId("stateLinksManualDecisionBlock");
		const manualDecisionQuestion = byId("stateLinksManualDecisionQuestion");
		const manualNextLevelBtn = byId("stateLinksManualNextLevelBtn");
		const manualLocationVisibleBtn = byId("stateLinksManualLocationVisibleBtn");
		const dropdownInlinePromptBlock = byId("dropdownInlinePromptBlock");
		const dropdownInlinePromptEyebrow = byId("dropdownInlinePromptEyebrow");
		const dropdownInlinePromptTitle = byId("dropdownInlinePromptTitle");
		const dropdownInlinePromptMessage = byId("dropdownInlinePromptMessage");
		const dropdownInlinePromptCancelBtn = byId("dropdownInlinePromptCancelBtn");
		const dropdownInlinePromptOkBtn = byId("dropdownInlinePromptOkBtn");
		const metricLabelPrimary = byId("stateLinksMetricLabelPrimary");
		const metricLabelSecondary = byId("stateLinksMetricLabelSecondary");
		const linksCountEl = byId("stateLinksLinksCount");
		const progressFill = byId("stateLinksProgressFill");
		const locationsCountEl = byId("stateLinksLocationsCount");
		const statusMain = byId("stateLinksStatusMain");
		const statusSub = byId("stateLinksStatusSub");
		const statusLive = byId("stateLinksStatusLive");
		const manualPreviewBox = byId("stateLinksManualPreview");
		const previewCountLabel = byId("stateLinksPreviewCountLabel");
		const addFieldBtn = byId("stateLinksAddFieldBtn");
		const previewResetBtn = byId("stateLinksPreviewTryAgainBtn");
		const previewDoneBtn = byId("stateLinksPreviewDoneBtn");
		const pauseResumeBtn = byId("stateLinksPauseResumeBtn");
		const cancelBtn = byId("stateLinksCancelBtn");
		const statusActions = statusCard ? statusCard.querySelector(".state-links-status-actions") : null;
		const downloadActions = byId("stateLinksDownloadActions");
		const downloadCsvBtn = byId("stateLinksDownloadCsvBtn");
		const downloadXlsxBtn = byId("stateLinksDownloadXlsxBtn");
		if (!sourceCopy || !selectBtn || !statusCard || !statusEyebrow || !stageText || !manualDecisionBlock ||
			!manualDecisionQuestion || !manualNextLevelBtn || !manualLocationVisibleBtn || !linksCountEl ||
			!progressFill || !locationsCountEl || !statusMain || !statusSub || !statusLive || !manualPreviewBox ||
			!previewCountLabel || !addFieldBtn || !previewResetBtn || !previewDoneBtn || !pauseResumeBtn ||
			!cancelBtn || !statusActions || !downloadActions || !downloadCsvBtn || !downloadXlsxBtn ||
			!dropdownInlinePromptBlock || !dropdownInlinePromptEyebrow || !dropdownInlinePromptTitle ||
			!dropdownInlinePromptMessage || !dropdownInlinePromptCancelBtn || !dropdownInlinePromptOkBtn) {
			return;
		}

		const isWorkflowMode = selectedMode === MODE_STATE_LINKS || selectedMode === MODE_DROP_LINKS;
		if (workflowGuide) {
			workflowGuide.classList.toggle("hidden", !(sidebarViewMode === VIEW_MODE_DETAIL && isWorkflowMode));
		}
		if (!isWorkflowMode) {
			return;
		}

		const isDropdownMode = selectedMode === MODE_DROP_LINKS;
		const state = currentState || {};
		const isRunningCurrent = state.modeRunStatus === "running" && state.activeMode === selectedMode;
		const isCancelingCurrent = state.modeRunStatus === "canceling" && state.activeMode === selectedMode;
		const hasError = state.modeRunStatus === "error" && state.activeMode === selectedMode && !!state.modeLastError;
		const setupMode = getStateLinksSetupMode();
		const modeSessionUi = getModeSessionUi();
		const sessionStatus = modeSessionUi && modeSessionUi.status ? modeSessionUi.status : {};
		const sessionControls = modeSessionUi && modeSessionUi.controls ? modeSessionUi.controls : {};
		const manualSetup = modeSessionUi && modeSessionUi.manualSetup ? modeSessionUi.manualSetup : null;
		const dropdownSetup = modeSessionUi && modeSessionUi.dropdownSetup ? modeSessionUi.dropdownSetup : null;
		const instructionText = modeSessionUi && modeSessionUi.instructionText
			? String(modeSessionUi.instructionText || "").trim()
			: "";
		const pendingPrompt = currentState && currentState.modePrompt ? currentState.modePrompt : null;
		const showInlineDropdownPrompt = isDropdownMode && !!(pendingPrompt && pendingPrompt.status === "pending");
		const manualPhase = manualSetup && manualSetup.phase ? String(manualSetup.phase) : "";
		const dropdownPhase = dropdownSetup && dropdownSetup.phase ? String(dropdownSetup.phase) : "";
		const dropdownCount = dropdownSetup ? Math.max(0, Number(dropdownSetup.dropdownCount) || 0) : 0;
		const isManualPickPhase = setupMode === STATE_LINKS_SETUP_MANUAL &&
			(manualPhase === "pickLevel1" || manualPhase === "pickDeeper" || manualPhase === "pickLocationCard");
		let hasPendingRequest = modeControlRequestInFlight(modeSessionUi);
		if (modeSessionUi && modeSessionUi.controlAck && modeSessionUi.controlAck.requestId === pendingModeControlRequestId) {
			clearPendingModeControl();
			hasPendingRequest = false;
		}

		if (sourceLabel) {
			sourceLabel.textContent = isDropdownMode ? "Setup Action" : "Source Identifier";
		}
		sourceCopy.textContent = isDropdownMode
			? "Manual dropdown setup: select filters, confirm visibility, then run scrape."
			: (setupMode === STATE_LINKS_SETUP_MANUAL
				? "Manual setup: steps unlock as you progress through level links and sample location card selection."
				: "Identify the parent container holding the geographic state directory links.");
		const stageLabel = setupMode === STATE_LINKS_SETUP_MANUAL && manualSetup && manualSetup.stageLabel
			? String(manualSetup.stageLabel)
			: "";
		stageText.textContent = isDropdownMode ? "" : stageLabel;
		stageText.classList.toggle("hidden", isDropdownMode || !stageLabel);
		const showManualDepthDecision = !isDropdownMode && setupMode === STATE_LINKS_SETUP_MANUAL &&
			manualSetup &&
			manualSetup.phase === "pickDeeper";
		manualDecisionBlock.classList.toggle("hidden", !showManualDepthDecision);
		if (showManualDepthDecision) {
			const nextLevel = deriveStateLinksManualNextLevel(manualSetup);
			manualDecisionQuestion.textContent = "Are level " + nextLevel + " links visible, or are location cards visible now?";
		}

		dropdownInlinePromptBlock.classList.toggle("hidden", !showInlineDropdownPrompt);
		if (showInlineDropdownPrompt) {
			dropdownInlinePromptEyebrow.textContent = pendingPrompt.eyebrow || "Dropdown mode";
			dropdownInlinePromptTitle.textContent = pendingPrompt.title || "Please confirm";
			dropdownInlinePromptMessage.textContent = pendingPrompt.message || "";
			dropdownInlinePromptCancelBtn.textContent = pendingPrompt.cancelText || "Cancel";
			dropdownInlinePromptOkBtn.textContent = pendingPrompt.okText || "Continue";
			dropdownInlinePromptCancelBtn.disabled = modePromptActionInFlight;
			dropdownInlinePromptOkBtn.disabled = modePromptActionInFlight;
		}

		statusCard.classList.toggle("is-manual-setup", isManualPickPhase);

		let badgeText = String(sessionStatus.badge || "").trim();
		if (!badgeText) {
			if (isCancelingCurrent) {
				badgeText = "Stopping";
			} else if (isRunningCurrent) {
				badgeText = "Running";
			} else if (hasError) {
				badgeText = "Needs attention";
			} else {
				badgeText = "Ready";
			}
		}
		const badgeSlug = badgeText.toLowerCase();
		statusEyebrow.textContent = badgeText;
		statusCard.classList.remove("is-ready", "is-running", "is-paused", "is-warning", "is-completed", "is-danger");
		if (badgeSlug.indexOf("pause") >= 0) {
			statusCard.classList.add("is-paused");
		} else if (badgeSlug.indexOf("complete") >= 0) {
			statusCard.classList.add("is-completed");
		} else if (badgeSlug.indexOf("stop") >= 0) {
			statusCard.classList.add("is-warning");
		} else if (badgeSlug.indexOf("danger") >= 0 || badgeSlug.indexOf("error") >= 0 || badgeSlug.indexOf("attention") >= 0) {
			statusCard.classList.add("is-danger");
		} else if (badgeSlug.indexOf("run") >= 0) {
			statusCard.classList.add("is-running");
		} else {
			statusCard.classList.add("is-ready");
		}

		if (metricLabelPrimary) {
			metricLabelPrimary.textContent = isDropdownMode ? "Dropdowns selected" : "Links identified";
		}
		if (metricLabelSecondary) {
			metricLabelSecondary.textContent = "Locations collected";
		}

		const linksIdentifiedCount = isDropdownMode
			? dropdownCount
			: (setupMode === STATE_LINKS_SETUP_MANUAL && manualSetup && toSafeNonNegativeInt(manualSetup.linksIdentified) != null
				? toSafeNonNegativeInt(manualSetup.linksIdentified)
				: deriveStateLinksIdentifiedCount(sessionStatus));
		const locationsCollectedCount = deriveStateLinksLocationsCount(sessionStatus);
		const progressPct = Number.isFinite(Number(sessionStatus.progressPct))
			? Math.max(0, Math.min(100, Number(sessionStatus.progressPct)))
			: 0;
		linksCountEl.textContent = String(linksIdentifiedCount);
		locationsCountEl.textContent = String(locationsCollectedCount);
		progressFill.style.width = progressPct.toFixed(1) + "%";
		const hasInitialLinkSelected = isDropdownMode
			? (dropdownCount > 0 || (dropdownPhase && dropdownPhase !== "pickDropdown"))
			: (setupMode === STATE_LINKS_SETUP_MANUAL
				? !!(manualSetup && manualPhase && manualPhase !== "pickLevel1")
				: (
					linksIdentifiedCount > 0 ||
					locationsCollectedCount > 0 ||
					(isRunningCurrent && !instructionText && isStateLinksSelectionArmed) ||
					(isRunningCurrent &&
						!instructionText &&
						(progressPct > 0 ||
							/\b(opening|discover|crawl|scrap|running|state\s+\d+\/\d+)\b/i.test(String(sessionStatus.mainLine || ""))))
				));
		if (stepOneSection) {
			stepOneSection.classList.toggle("hidden", hasInitialLinkSelected);
		}
		if (hasInitialLinkSelected) {
			if (isDropdownMode) {
				isDropdownSelectionArmed = false;
			} else {
				isStateLinksSelectionArmed = false;
			}
		}

		const flowSteps = [];
		if (isDropdownMode) {
			const dropdownFlowSteps = deriveDropdownFlowSteps(dropdownSetup, isRunningCurrent, isCancelingCurrent, instructionText);
			dropdownFlowSteps.forEach(function(step) {
				flowSteps.push(step);
			});
			if (stepOneTitleEl) {
				const firstStep = flowSteps[0] || null;
				stepOneTitleEl.textContent = firstStep
					? (String(firstStep.index) + ". " + String(firstStep.title || "Select Dropdown 1"))
					: "1. Select Dropdown 1";
			}
			if (stepTwoTitleEl) {
				const headingStep = flowSteps.find(function(step) {
					return step.state === "current" && step.index >= 2;
				}) || flowSteps.find(function(step) {
					return step.index >= 2;
				}) || flowSteps[0] || null;
				if (headingStep) {
					stepTwoTitleEl.textContent = String(headingStep.index) + ". " + String(headingStep.title || "");
				}
			}
		} else if (setupMode === STATE_LINKS_SETUP_MANUAL) {
			const flowStep = deriveStateLinksManualFlowStep(manualSetup);
			const runStep = deriveStateLinksManualRunStep(manualSetup);
			const currentStep = Math.max(1, Math.min(runStep, flowStep));
			for (let index = 1; index <= runStep; index += 1) {
				let title = "";
				if (index === 1) {
					title = "Select Level 1 Links";
				} else if (index === runStep) {
					title = "Run & Scrape";
				} else if (index === 2) {
					title = "Select Inner Links / Location Card";
				} else {
					title = "Select Level " + index + " Links / Location Card";
				}
				const stateValue = index < currentStep ? "done" : (index === currentStep ? "current" : "locked");
				flowSteps.push({
					index: index,
					title: title,
					state: stateValue
				});
			}
			if (stepOneTitleEl) {
				stepOneTitleEl.textContent = "1. Select Level 1 Links";
			}
			if (stepTwoTitleEl) {
				const headingStepIndex = Math.max(2, Math.min(runStep, currentStep));
				const headingStep = flowSteps.find(function(step) {
					return step.index === headingStepIndex;
				}) || flowSteps[Math.min(flowSteps.length - 1, 1)] || null;
				if (headingStep) {
					stepTwoTitleEl.textContent = String(headingStep.index) + ". " + String(headingStep.title || "");
				}
			}
		} else {
			const hasStarted = isRunningCurrent || isCancelingCurrent || linksIdentifiedCount > 0 || !!instructionText;
			const currentStep = (!hasStarted || isStateLinksSelectionArmed || !!instructionText) ? 1 : 2;
			flowSteps.push({
				index: 1,
				title: "Select Links",
				state: currentStep > 1 ? "done" : "current"
			});
			flowSteps.push({
				index: 2,
				title: "Run & Scrape",
				state: currentStep === 2 ? "current" : "locked"
			});
			if (stepOneTitleEl) {
				stepOneTitleEl.textContent = "1. Select Links";
			}
			if (stepTwoTitleEl) {
				stepTwoTitleEl.textContent = "2. Run & Scrape";
			}
		}
		renderStateLinksFlowSteps(flowStepsEl, flowSteps);

		if (sessionStatus.mainLine) {
			statusMain.textContent = sessionStatus.mainLine;
		} else if (isDropdownMode && isRunningCurrent) {
			statusMain.textContent = "Configuring dropdown filters and scraping location results.";
		} else if (isDropdownMode && isCancelingCurrent) {
			statusMain.textContent = "Stopping current dropdown run...";
		} else if (isDropdownMode && hasError) {
			statusMain.textContent = state.modeLastError || "Dropdown run ended with an error.";
		} else if (isDropdownMode) {
			statusMain.textContent = "Select Link to start dropdown setup.";
		} else if (setupMode === STATE_LINKS_SETUP_MANUAL && manualSetup && manualSetup.phase === "previewReady") {
			statusMain.textContent = "Location card selected. Review preview, then click Done.";
		} else if (isRunningCurrent) {
			statusMain.textContent = "Discovering and following links on this page.";
		} else if (isCancelingCurrent) {
			statusMain.textContent = "Stopping current run...";
		} else if (hasError) {
			statusMain.textContent = state.modeLastError || "Run ended with an error.";
		} else {
			statusMain.textContent = "Select Link to begin state link discovery.";
		}
		const cleanedSub = stripLocationsSoFarFragment(sessionStatus.subLine || "");
		if (cleanedSub) {
			statusSub.textContent = cleanedSub;
			statusSub.classList.remove("hidden");
		} else if (!isDropdownMode && stageLabel) {
			statusSub.textContent = stageLabel;
			statusSub.classList.remove("hidden");
		} else if (!isRunningCurrent && !isCancelingCurrent && !hasError) {
			if (isDropdownMode) {
				statusSub.textContent = "Dropdown setup guides each step in the sidebar workflow.";
			} else {
				statusSub.textContent = setupMode === STATE_LINKS_SETUP_MANUAL
					? "Manual setup will guide each level after selection."
					: "Automatic setup will crawl nested levels after selection.";
			}
			statusSub.classList.remove("hidden");
		} else {
			statusSub.textContent = "";
			statusSub.classList.add("hidden");
		}
		if (sessionStatus.liveDetail) {
			const cleanedLive = stripLocationsSoFarFragment(sessionStatus.liveDetail);
			statusLive.textContent = cleanedLive;
			statusLive.classList.toggle("hidden", !cleanedLive);
		} else {
			statusLive.textContent = "";
			statusLive.classList.add("hidden");
		}
		const showManualPreview = !isDropdownMode && setupMode === STATE_LINKS_SETUP_MANUAL &&
			manualSetup &&
			manualSetup.phase === "previewReady";
		const previewRows = showManualPreview && Array.isArray(manualSetup.sampleRows)
			? manualSetup.sampleRows.slice(0, PREVIEW_LIMIT)
			: [];
		const previewCardsFound = showManualPreview
			? Math.max(0, Number(manualSetup.cardsFound) || previewRows.length)
			: 0;
		manualPreviewBox.classList.toggle("hidden", !showManualPreview);
		const hideStatusActionsForManualSetup = !isDropdownMode && setupMode === STATE_LINKS_SETUP_MANUAL &&
			(manualPhase === "pickLevel1" || manualPhase === "pickDeeper" || manualPhase === "pickLocationCard");
		const hideStatusActionsForInlinePrompt = isDropdownMode && showInlineDropdownPrompt;
		statusActions.classList.toggle("hidden", !!showManualPreview || hideStatusActionsForManualSetup || hideStatusActionsForInlinePrompt);
		if (showManualPreview) {
			previewCountLabel.textContent = getPreviewCountText(previewCardsFound);
			renderPreviewTableInto(
				"stateLinksPreviewHead",
				"stateLinksPreviewBody",
				previewRows,
				"No preview rows yet. Select a sample location card again."
			);
		}

		const canPause = sessionControls.canPause === true;
		const canCancel = sessionControls.canCancel === true;
		const canDownload = sessionControls.canDownload === true && sessionControls.hasRows === true;
		pauseResumeBtn.textContent = sessionStatus.isPaused ? "Resume" : "Pause";
		pauseResumeBtn.disabled = !canPause || hasPendingRequest;
		cancelBtn.disabled = !canCancel || hasPendingRequest;
		downloadActions.classList.toggle("hidden", !canDownload || !!showManualPreview);
		downloadCsvBtn.disabled = !canDownload || hasPendingRequest;
		downloadXlsxBtn.disabled = !canDownload || hasPendingRequest;
		addFieldBtn.disabled = !showManualPreview || hasPendingRequest;
		previewResetBtn.disabled = !showManualPreview || hasPendingRequest;
		previewDoneBtn.disabled = !showManualPreview || hasPendingRequest;
		const disableManualDecisionActions = !showManualDepthDecision || hasPendingRequest || isCancelingCurrent;
		manualNextLevelBtn.disabled = disableManualDecisionActions;
		manualLocationVisibleBtn.disabled = disableManualDecisionActions;
		if (!isDropdownMode) {
			if (manualDecisionArmedAction === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL) {
				const keepNextLevelArmed = manualPhase === "pickDeeper" && (hasPendingRequest || !!instructionText);
				if (!keepNextLevelArmed) {
					manualDecisionArmedAction = null;
				}
			} else if (manualDecisionArmedAction === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE) {
				const keepLocationArmed = manualPhase === "pickDeeper" && hasPendingRequest;
				if (!keepLocationArmed) {
					manualDecisionArmedAction = null;
				}
			}
		} else {
			manualDecisionArmedAction = null;
		}
		const nextLevelArmed = manualDecisionArmedAction === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL ||
			(hasPendingRequest && pendingModeControlAction === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_PICK_NEXT_LEVEL);
		const locationVisibleArmed = manualDecisionArmedAction === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE ||
			(hasPendingRequest && pendingModeControlAction === MODE_CONTROL_ACTION_STATE_LINKS_MANUAL_LOCATION_VISIBLE);
		manualNextLevelBtn.classList.toggle("is-armed", nextLevelArmed);
		manualLocationVisibleBtn.classList.toggle("is-armed", locationVisibleArmed);

		let currentSelectionArmed = isDropdownMode ? isDropdownSelectionArmed : isStateLinksSelectionArmed;
		const shouldKeepArmed = !!instructionText || (isDropdownMode ? (dropdownPhase === "pickDropdown") : isManualPickPhase) || hasPendingRequest;
		const shouldClearArmedForProgress = isRunningCurrent && !shouldKeepArmed &&
			(progressPct > 0.5 || linksIdentifiedCount > 0 || /\b(opening|scraping|discovering|crawl|running)\b/i.test(String(sessionStatus.mainLine || "")));
		if (isCancelingCurrent || shouldClearArmedForProgress || (!isRunningCurrent && !shouldKeepArmed && !showManualPreview)) {
			if (isDropdownMode) {
				isDropdownSelectionArmed = false;
			} else {
				isStateLinksSelectionArmed = false;
			}
			currentSelectionArmed = false;
		}
		selectBtn.disabled = isRunningCurrent || isCancelingCurrent;
		selectBtn.classList.toggle("is-running", isRunningCurrent && !currentSelectionArmed);
		selectBtn.classList.toggle("is-armed", !isCancelingCurrent && currentSelectionArmed);
		if (currentSelectionArmed) {
			selectBtn.textContent = isDropdownMode ? "Selecting dropdowns..." : "Selecting links...";
		} else if (isRunningCurrent) {
			selectBtn.textContent = "Running...";
		} else {
			selectBtn.textContent = "Select Link";
		}
	}

	function renderSidebarViewMode() {
		const home = byId("homeScreen");
		const detail = byId("detailView");
		const shell = document.querySelector(".app-shell");
		const isDetail = sidebarViewMode === VIEW_MODE_DETAIL;
		if (home) {
			home.classList.toggle("hidden", isDetail);
		}
		if (detail) {
			detail.classList.toggle("hidden", !isDetail);
		}
		if (shell) {
			shell.classList.toggle("view-home", !isDetail);
			shell.classList.toggle("view-detail", isDetail);
		}
		renderHomeCards();
		renderModeGuides();
		renderStateLinksFocusedChrome();
	}

	function renderModeRunnerPanel() {
		const panel = byId("autoModePanel");
		const title = byId("autoModeTitle");
		const hint = byId("modeRunnerHint");
		const status = byId("modeRunnerStatus");
		const badge = byId("modeRunnerBadge");
		const dropdownRunControls = byId("dropdownRunControls");
		const dropdownRunBtn = byId("dropdownRunBtn");
		const dropdownStopBtn = byId("dropdownStopBtn");
		const manualRoot = byId("manualWizardRoot");
		const state = currentState || {};
		const isRunningCurrent = state.modeRunStatus === "running" && state.activeMode === selectedMode;
		const isCancelingCurrent = state.modeRunStatus === "canceling" && state.activeMode === selectedMode;
		const hasError = state.modeRunStatus === "error" && state.activeMode === selectedMode && !!state.modeLastError;
		const showAutoPanel = selectedMode !== MODE_MANUAL &&
			selectedMode !== MODE_STATE_LINKS &&
			selectedMode !== MODE_DROP_LINKS;

		if (manualRoot) {
			manualRoot.classList.toggle("hidden", selectedMode !== MODE_MANUAL);
		}
		if (panel) {
			panel.classList.toggle("hidden", !showAutoPanel);
		}

		if (selectedMode === MODE_MANUAL) {
			clearPendingModeControl();
			return;
		}

	if (dropdownRunControls) {
		dropdownRunControls.classList.toggle("hidden", !showAutoPanel);
	}
	if (!showAutoPanel) {
		return;
	}

		if (title) {
			title.textContent = getModeTitle(selectedMode) + " mode";
		}
		if (hint) {
			hint.textContent = getRunnerHintForMode(selectedMode);
		}
	if (status) {
		if (isRunningCurrent) {
			status.textContent = "Working on this tab now.";
		} else if (isCancelingCurrent) {
			status.textContent = "Stopping the current run...";
		} else if (hasError) {
			status.textContent = state.modeLastError;
		} else {
			status.textContent = "Ready to run on the current page.";
		}
		const modeSessionUi = getModeSessionUi();
			if (modeSessionUi && modeSessionUi.controlAck && modeSessionUi.controlAck.ok === false) {
				status.textContent = modeSessionUi.controlAck.error || "Could not complete the requested action.";
			}
		}
		if (badge) {
			badge.className = "mode-runner-badge";
			if (isRunningCurrent) {
				badge.textContent = "Running";
				badge.classList.add("is-running");
			} else if (isCancelingCurrent) {
				badge.textContent = "Stopping";
				badge.classList.add("is-warning");
			} else if (hasError) {
				badge.textContent = "Needs attention";
				badge.classList.add("is-danger");
			} else {
				badge.textContent = "Ready";
			}
	}
	if (dropdownRunBtn) {
		const idleLabel = "Run Scraper";
		dropdownRunBtn.textContent = (isRunningCurrent || isCancelingCurrent) ? "Running..." : idleLabel;
		dropdownRunBtn.disabled = isRunningCurrent || isCancelingCurrent;
	}
		if (dropdownStopBtn) {
			dropdownStopBtn.textContent = isCancelingCurrent ? "Stopping..." : "Stop Run";
			dropdownStopBtn.disabled = !(isRunningCurrent || isCancelingCurrent);
		}
		renderModeSessionUi();
	}

	function renderModePrompt() {
		const card = byId("modePromptCard");
		const eyebrow = byId("modePromptEyebrow");
		const title = byId("modePromptTitle");
		const message = byId("modePromptMessage");
		const cancelBtn = byId("modePromptCancelBtn");
		const okBtn = byId("modePromptOkBtn");
		const prompt = currentState && currentState.modePrompt ? currentState.modePrompt : null;
		const isPending = !!(prompt && prompt.status === "pending");
		const suppressTopPrompt = sidebarViewMode === VIEW_MODE_DETAIL && selectedMode === MODE_DROP_LINKS;

		if (card) {
			card.classList.toggle("hidden", !isPending || suppressTopPrompt);
		}
		if (!isPending) {
			modePromptActionInFlight = false;
			return;
		}
		if (suppressTopPrompt) {
			return;
		}

		if (eyebrow) {
			eyebrow.textContent = prompt.eyebrow || "Location Scraper";
		}
		if (title) {
			title.textContent = prompt.title || "Please confirm";
		}
		if (message) {
			message.textContent = prompt.message || "";
		}
		if (cancelBtn) {
			cancelBtn.textContent = prompt.cancelText || "Cancel";
			cancelBtn.disabled = modePromptActionInFlight;
		}
		if (okBtn) {
			okBtn.textContent = prompt.okText || "Continue";
			okBtn.disabled = modePromptActionInFlight;
		}
	}

	async function resolveModePrompt(choice) {
		if (modePromptActionInFlight || !currentState || !currentState.modePrompt || currentState.modePrompt.status !== "pending") {
			return;
		}
		const prompt = currentState.modePrompt;
		modePromptActionInFlight = true;
		renderAll();
		try {
			const response = await sendMessage({
				sidebar_update_state: true,
				statePatch: {
					modePrompt: Object.assign({}, prompt, {
						status: "resolved",
						choice: !!choice,
						resolvedAt: new Date().toISOString()
					})
				}
			});
			if (response && response.state) {
				const nextState = ensureStateShape(response.state);
				const nextPrompt = nextState.modePrompt;
				if (!nextPrompt || nextPrompt.id === prompt.id || nextPrompt.status === "resolved") {
					currentState = nextState;
				}
			}
		} finally {
			modePromptActionInFlight = false;
			renderAll();
		}
	}

	function getModeSessionUi() {
		return currentState && currentState.modeSessionUi ? currentState.modeSessionUi : null;
	}

	function clearPendingModeControl() {
		pendingModeControlRequestId = null;
		pendingModeControlSessionId = null;
		pendingModeControlAction = null;
	}

	function modeControlRequestInFlight(modeSessionUi) {
		if (!pendingModeControlRequestId || !pendingModeControlSessionId) {
			return false;
		}
		if (!modeSessionUi || modeSessionUi.sessionId !== pendingModeControlSessionId) {
			clearPendingModeControl();
			return false;
		}
		if (modeSessionUi.controlAck && modeSessionUi.controlAck.requestId === pendingModeControlRequestId) {
			clearPendingModeControl();
			return false;
		}
		return true;
	}

	async function requestModeSessionControl(action) {
		let modeSessionUi = getModeSessionUi();
		if (!modeSessionUi || !modeSessionUi.sessionId) {
			try {
				await refreshSidebarState();
			} catch (e) {
				// ignore refresh errors and report a single control-session message below
			}
			modeSessionUi = getModeSessionUi();
		}
		if (!modeSessionUi || !modeSessionUi.sessionId) {
			throw new Error("Control session is not ready yet. Click Select Link and try again.");
		}
		if (modeControlRequestInFlight(modeSessionUi)) {
			return;
		}
		const requestId = "ctrl_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
		pendingModeControlRequestId = requestId;
		pendingModeControlSessionId = modeSessionUi.sessionId;
		pendingModeControlAction = action;
		renderAll();
		try {
			const response = await sendMessage({
				sidebar_update_state: true,
				statePatch: {
					modeSessionUi: {
						sessionId: modeSessionUi.sessionId,
						controlRequest: {
							requestId: requestId,
							action: action,
							requestedAt: new Date().toISOString()
						},
						controlAck: null
					}
				}
			});
			if (response && response.state) {
				currentState = ensureStateShape(response.state);
			}
		} catch (e) {
			clearPendingModeControl();
			renderAll();
			throw e;
		}
	}

	function renderModeSessionUi() {
		const modeSessionUi = getModeSessionUi();
		const instructionCard = byId("modeInstructionCard");
		const instructionText = byId("modeInstructionText");
		const statusCard = byId("modeStatusCard");
		const statusBadge = byId("modeSessionBadge");
		const statusProgress = byId("modeSessionProgress");
		const statusMain = byId("modeSessionMain");
		const statusSub = byId("modeSessionSub");
		const statusLive = byId("modeSessionLive");
		const actionRow = byId("modeSessionActionRow");
		const pauseBtn = byId("modePauseBtn");
		const cancelBtn = byId("modeCancelBtn");
		const downloadBox = byId("modeDownloadActions");
		const downloadCsvBtn = byId("modeDownloadCsvBtn");
		const downloadXlsxBtn = byId("modeDownloadXlsxBtn");
		const noticeCard = byId("modeNoticeCard");
		const noticeText = byId("modeNoticeText");
		let hasPendingRequest = modeControlRequestInFlight(modeSessionUi);

		if (!modeSessionUi) {
			if (instructionCard) instructionCard.classList.add("hidden");
			if (statusCard) statusCard.classList.add("hidden");
			if (noticeCard) noticeCard.classList.add("hidden");
			return;
		}

		if (modeSessionUi.controlAck && modeSessionUi.controlAck.requestId === pendingModeControlRequestId) {
			clearPendingModeControl();
			hasPendingRequest = false;
		}

		const instruction = modeSessionUi.instructionText || "";
		if (instructionCard) {
			instructionCard.classList.toggle("hidden", !instruction);
		}
		if (instructionText) {
			instructionText.textContent = instruction;
		}

		const status = modeSessionUi.status || {};
		const hasStatus = !!(
			status.mainLine ||
			status.subLine ||
			status.liveDetail ||
			(status.progressPct != null)
		);
		if (statusCard) {
			statusCard.classList.toggle("hidden", !hasStatus);
		}
		if (statusBadge) {
			const badgeText = status.badge || (status.isPaused ? "Paused" : "Running");
			statusBadge.textContent = badgeText;
			statusBadge.classList.remove("is-paused", "is-completed");
			if (badgeText.toLowerCase() === "paused") {
				statusBadge.classList.add("is-paused");
			}
			if (badgeText.toLowerCase() === "completed") {
				statusBadge.classList.add("is-completed");
			}
		}
		if (statusProgress) {
			const pct = Number.isFinite(Number(status.progressPct)) ? Math.max(0, Math.min(100, Number(status.progressPct))) : 0;
			statusProgress.style.width = pct.toFixed(1) + "%";
		}
		if (statusMain) {
			statusMain.textContent = status.mainLine || "Working...";
		}
		if (statusSub) {
			statusSub.textContent = status.subLine || "";
		}
		if (statusLive) {
			statusLive.textContent = status.liveDetail || "";
		}

		const controls = modeSessionUi.controls || {};
		const canPause = controls.canPause === true;
		const canCancel = controls.canCancel === true;
		const showPause = hasStatus && canPause;
		const showCancel = hasStatus && canCancel;
		if (actionRow) {
			actionRow.classList.toggle("hidden", !showPause && !showCancel);
		}
		if (pauseBtn) {
			pauseBtn.classList.toggle("hidden", !showPause);
			pauseBtn.textContent = status.isPaused ? "Resume" : "Pause";
			pauseBtn.disabled = !showPause || hasPendingRequest;
		}
		if (cancelBtn) {
			cancelBtn.classList.toggle("hidden", !showCancel);
			cancelBtn.disabled = !showCancel || hasPendingRequest;
		}

		const showDownloads = controls.canDownload === true && controls.hasRows === true;
		if (downloadBox) {
			downloadBox.classList.toggle("hidden", !showDownloads);
		}
		if (downloadCsvBtn) {
			downloadCsvBtn.disabled = !showDownloads || hasPendingRequest;
		}
		if (downloadXlsxBtn) {
			downloadXlsxBtn.disabled = !showDownloads || hasPendingRequest;
		}

		const notice = modeSessionUi.notice || {};
		const noticeMsg = notice.text || "";
		if (noticeCard) {
			noticeCard.classList.toggle("hidden", !noticeMsg);
			noticeCard.classList.remove("notice-warning", "notice-danger");
			if (notice.tone === "warning") {
				noticeCard.classList.add("notice-warning");
			}
			if (notice.tone === "danger") {
				noticeCard.classList.add("notice-danger");
			}
		}
		if (noticeText) {
			noticeText.textContent = noticeMsg;
		}
	}

	async function persistModeSelection(mode) {
		const normalized = normalizeMode(mode) || MODE_MANUAL;
		selectedMode = normalized;
		const patch = {
			activeMode: normalized,
			modeRunStatus: "idle",
			modeLastError: null,
			modePrompt: null,
			modeSessionUi: null
		};
		const response = await sendMessage({
			sidebar_update_state: true,
			statePatch: patch
		});
		if (response && response.state) {
			currentState = ensureStateShape(response.state);
		} else if (currentState) {
			currentState.activeMode = normalized;
			currentState.modeRunStatus = "idle";
			currentState.modeLastError = null;
		}
	}

	async function clearManualSelectionSurface() {
		try {
			await sendMessage({
				selection_clear: true
			});
		} catch (e) {
			// ignore clear failures during mode switches
		}
	}

	async function switchMode(mode, options) {
		const config = options || {};
		const targetMode = normalizeMode(mode);
		if (!targetMode) {
			return;
		}
		const persistedActiveMode = normalizeMode(currentState && currentState.activeMode ? currentState.activeMode : null);
		if (targetMode === selectedMode && persistedActiveMode === targetMode) {
			return;
		}
		const state = currentState || {};
		const isDifferentRunningMode = state.modeRunStatus === "running" &&
			state.activeMode &&
			state.activeMode !== targetMode;
		if (isDifferentRunningMode) {
			const shouldSwitch = window.confirm("Stop current run and switch mode?");
			if (!shouldSwitch) {
				return;
			}
			await cancelSelectedModeRun();
		}
		if (targetMode !== MODE_MANUAL) {
			setCardSelectionArmed(false);
			setPaginationSelectionArmed(false);
			await clearManualSelectionSurface();
			stopSelectionPolling();
			clearPaginationMoveConfirmation();
		}
		if (targetMode !== MODE_STATE_LINKS) {
			setStateLinksSelectionArmed(false);
			setManualDecisionArmedAction(null);
		}
		if (targetMode !== MODE_DROP_LINKS) {
			setDropdownSelectionArmed(false);
		}
		await persistModeSelection(targetMode);
		if (!config.skipRender) {
			renderAll();
		}
	}

	async function openDetailForMode(mode) {
		const targetMode = normalizeMode(mode);
		if (!targetMode) {
			return;
		}
		const persistedActiveMode = normalizeMode(currentState && currentState.activeMode ? currentState.activeMode : null);
		const previousViewMode = sidebarViewMode;
		sidebarViewMode = VIEW_MODE_DETAIL;
		try {
			if (targetMode !== selectedMode || persistedActiveMode !== targetMode) {
				await switchMode(targetMode, { skipRender: true });
			}
			renderAll();
		} catch (error) {
			sidebarViewMode = previousViewMode;
			renderAll();
			throw error;
		}
	}

	async function startSelectedModeRun() {
		if (selectedMode === MODE_MANUAL) {
			renderScrapeHint("Manual mode is selected. Use Run Scraper to start collection.");
			renderAll();
			return;
		}
		if (selectedMode !== MODE_STATE_LINKS) {
			setStateLinksSelectionArmed(false);
		}
		if (selectedMode !== MODE_DROP_LINKS) {
			setDropdownSelectionArmed(false);
		}
		const stateLinksSetupMode = selectedMode === MODE_STATE_LINKS
			? getStateLinksSetupModeFromUi()
			: null;
		if (selectedMode === MODE_STATE_LINKS) {
			await persistStateLinksSetupMode(stateLinksSetupMode);
		}
		await clearManualSelectionSurface();
		const response = await sendMessage({
			mode_start: true,
			mode: selectedMode,
			stateLinksSetupMode: stateLinksSetupMode,
			tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
		});
		if (!response || response.ok === false) {
			throw new Error(response && response.error ? response.error : "Could not start this mode.");
		}
		if (response.state) {
			currentState = ensureStateShape(response.state);
		} else {
			currentState.activeMode = selectedMode;
			currentState.modeRunStatus = "running";
			currentState.modeLastError = null;
		}
		renderAll();
	}

	async function cancelSelectedModeRun() {
		setStateLinksSelectionArmed(false);
		setDropdownSelectionArmed(false);
		const response = await sendMessage({
			mode_cancel: true,
			tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
		});
		if (!response || response.ok === false) {
			throw new Error(response && response.error ? response.error : "Could not cancel current mode.");
		}
		if (response.state) {
			currentState = ensureStateShape(response.state);
		} else {
			currentState.activeMode = selectedMode;
			currentState.modeRunStatus = "idle";
			currentState.modeLastError = null;
		}
		renderAll();
	}

	async function persistStateLinksSetupMode(nextMode) {
		const normalized = normalizeStateLinksSetupMode(nextMode);
		if (!currentState) {
			return;
		}
		currentState.stateLinksSetupMode = normalized;
		const response = await sendMessage({
			sidebar_update_state: true,
			statePatch: {
				stateLinksSetupMode: normalized
			}
		});
		if (response && response.state) {
			currentState = ensureStateShape(response.state);
		}
	}

	async function refreshSidebarState() {
		const response = await sendMessage({
			sidebar_get_state: true
		});
		if (!response || response.ok === false) {
			throw new Error(response && response.error ? response.error : "Could not refresh sidebar state.");
		}
		if (response.state) {
			currentState = ensureStateShape(response.state);
		}
	}

	async function persistWizardState(extraPatch) {
		if (!currentState) {
			return;
		}
		const patch = Object.assign({
			wizardSteps: currentState.wizardSteps,
			wizardModel: currentState.wizardModel,
			lastPreviewData: { rows: currentState.wizardModel.sampleRows || [] }
		}, extraPatch || {});

		try {
			const response = await sendMessage({
				sidebar_update_state: true,
				statePatch: patch
			});
			if (response && response.state) {
				currentState = ensureStateShape(response.state);
			}
		} catch (e) {
			// keep local state only
		}
	}

	function renderPreviewTableInto(headerId, bodyId, rows, emptyText) {
		const header = byId(headerId);
		const body = byId(bodyId);
		if (!header || !body) {
			return;
		}
		header.innerHTML = "";
		body.innerHTML = "";

		if (!rows || !rows.length) {
			const tr = document.createElement("tr");
			const td = document.createElement("td");
			td.textContent = emptyText || "No preview yet. Select one location card to preview name and address.";
			td.colSpan = 1;
			tr.appendChild(td);
			body.appendChild(tr);
			return;
		}

		const columns = Object.keys(rows[0] || {});
		const headRow = document.createElement("tr");
		columns.forEach(function(col) {
			const th = document.createElement("th");
			th.textContent = col;
			headRow.appendChild(th);
		});
		header.appendChild(headRow);

		rows.forEach(function(row) {
			const tr = document.createElement("tr");
			columns.forEach(function(col) {
				const td = document.createElement("td");
				td.textContent = row[col] == null ? "" : String(row[col]);
				tr.appendChild(td);
			});
			body.appendChild(tr);
		});
	}

	function renderPreviewTable(rows, emptyText) {
		renderPreviewTableInto("previewHead", "previewBody", rows, emptyText);
	}

	function renderDataSetup() {
		const model = currentState.wizardModel;
		const cardsFound = model.cardsFound || 0;
		const fields = model.fields || [];
		const hint = model.selectionHint || "Select one location card.";
		const hasCards = cardsFound > 0;
		const dataPrompt = byId("dataPrompt");
		const previewWrap = byId("previewWrap");
		const previewCountLabel = byId("previewCountLabel");
		const dataSetupActions = byId("dataSetupActions");
		const dataSetupStartRow = byId("dataSetupStartRow");

		if (dataPrompt) {
			dataPrompt.textContent = hint;
			dataPrompt.classList.toggle("hidden", hint === "Select one location card.");
		}
		if (hasCards) {
			setCardSelectionArmed(false);
		} else {
			setCardSelectionArmed(isCardSelectionArmed);
		}
		byId("cardsFoundText").textContent = hasCards
			? "Pattern detected. Review preview, then click Done to continue."
			: (isCardSelectionArmed
				? "Selection mode is active. Click one location card on the page."
				: "Hover over the element you want to extract as a repeating pattern.");

		if (previewWrap) {
			previewWrap.classList.toggle("hidden", !hasCards);
		}
		if (dataSetupActions) {
			dataSetupActions.classList.toggle("hidden", !hasCards);
		}
		if (dataSetupStartRow) {
			dataSetupStartRow.classList.toggle("hidden", hasCards);
		}
		if (previewCountLabel) {
			previewCountLabel.textContent = getPreviewCountText(cardsFound);
		}

		byId("addFieldBtn").disabled = !hasCards;
		byId("doneSelectingBtn").disabled = !hasCards;

		const previewEmptyText = cardsFound > 0 && fields.length === 0
			? ("We found " + cardsFound + " similar items. We will preview default name and address.")
			: "No preview yet. Select one location card to preview name and address.";
		renderPreviewTable(model.sampleRows || [], previewEmptyText);
	}

	function renderPagination() {
		const model = currentState.wizardModel;
		const pagination = model.pagination || {};
		const hasAssist = !!(pagination.assistRef && pagination.assistRef.selector);
		const decision = pagination.noPagination
			? "no"
			: ((pagination.decisionChoice === "yes" || hasAssist) ? "yes" : null);
		const confirmBox = byId("paginationMoveConfirmBox");
		const selectionPanel = byId("paginationSelectionPanel");
		const noState = byId("paginationNoState");
		const yesBtn = byId("paginationYesBtn");
		const noBtn = byId("paginationNoBtn");
		const prompt = byId("paginationPrompt");
		const assistBox = byId("assistBox");
		const assistHint = byId("assistHint");
		const recordedBox = byId("paginationRecordedBox");
		const typeText = byId("paginationTypeText");
		const advancedPanel = byId("paginationAdvancedPanel");
		const preferred = normalizePaginationStrategy(
			selectedPaginationStrategy || (model.pagination ? model.pagination.preferredStrategy : null)
		);
		document.querySelectorAll(".chip[data-strategy]").forEach(function(chip) {
			chip.classList.toggle("active", chip.dataset.strategy === preferred);
		});

		if (yesBtn) {
			yesBtn.classList.toggle("is-selected", decision === "yes");
		}
		if (noBtn) {
			noBtn.classList.toggle("is-selected", decision === "no");
		}
		if (decision !== "yes") {
			setPaginationSelectionArmed(false);
		}

		if (selectionPanel) {
			selectionPanel.classList.toggle("hidden", decision !== "yes");
		}
		if (noState) {
			noState.classList.toggle("hidden", decision !== "no");
		}
		if (pagination.noPagination) {
			if (prompt) {
				prompt.textContent = "No pagination selected.";
			}
			setPaginationHint("No pagination selected. You can start scraping.");
			if (assistBox) {
				assistBox.classList.add("hidden");
			}
			if (recordedBox) {
				recordedBox.classList.add("hidden");
			}
		} else if (hasAssist) {
			if (prompt) {
				prompt.textContent = "Select pagination button";
			}
			setPaginationHint("Pagination recorded. Click Test and continue.");
			if (assistBox) {
				assistBox.classList.add("hidden");
			}
			if (recordedBox) {
				recordedBox.classList.remove("hidden");
			}
			if (typeText) {
				const strategy = pagination.assistStrategy || pagination.preferredStrategy || preferred;
				typeText.textContent = "Pagination recorded.\nType: " + getPaginationStrategyLabel(strategy);
			}
		} else if (decision === "yes") {
			if (prompt) {
				prompt.textContent = "Select pagination button";
			}
			setPaginationHint(isPaginationSelectionArmed
				? "Click the pagination element once on the page to record it."
				: "Click Select from page to start picking the pagination element.");
			if (assistBox) {
				assistBox.classList.remove("hidden");
			}
			if (assistHint) {
				assistHint.textContent = isPaginationSelectionArmed
					? "Selection mode is active. Click Next or Load more once."
					: "Click the button below, then select the pagination element once.";
			}
			if (recordedBox) {
				recordedBox.classList.add("hidden");
			}
		} else {
			if (prompt) {
				prompt.textContent = "Select Yes if this page has Next/page links.";
			}
			setPaginationHint("Choose Yes or No to continue.");
			if (assistBox) {
				assistBox.classList.add("hidden");
			}
			if (recordedBox) {
				recordedBox.classList.add("hidden");
			}
			if (advancedPanel) {
				advancedPanel.open = false;
			}
		}
		if (confirmBox) {
			confirmBox.classList.toggle("hidden", !pendingPaginationTest || pagination.noPagination);
			confirmBox.dataset.attemptId = pendingPaginationTest && pendingPaginationTest.attemptId
				? String(pendingPaginationTest.attemptId)
				: "";
		}
	}

	function renderScrapeHint(text) {
		byId("scrapeHint").textContent = text;
	}

	function getExportUrlToken() {
		const rawUrl = currentState && currentState.url ? String(currentState.url) : "";
		if (!rawUrl) {
			return "website";
		}
		try {
			const parsed = new URL(rawUrl);
			const source = (parsed.hostname || "") + (parsed.pathname || "");
			const token = source
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "_")
				.replace(/^_+|_+$/g, "");
			return (token || "website").slice(0, 90);
		} catch (e) {
			const fallback = rawUrl
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "_")
				.replace(/^_+|_+$/g, "");
			return (fallback || "website").slice(0, 90);
		}
	}

	function buildExportFilename(ext, rowCount) {
		const count = Number.isFinite(rowCount) ? rowCount : 0;
		return getExportUrlToken() + "_locations_" + count + "." + ext;
	}

	function downloadBlob(blob, filename) {
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = filename;
		link.style.display = "none";
		document.body.appendChild(link);
		link.click();
		setTimeout(function() {
			URL.revokeObjectURL(url);
			link.remove();
		}, 0);
	}

	function buildExportColumns(rows) {
		const discovered = [];
		rows.forEach(function(row) {
			Object.keys(row || {}).forEach(function(key) {
				if (discovered.indexOf(key) < 0) {
					discovered.push(key);
				}
			});
		});
		if (!discovered.length) {
			return [];
		}
		const ordered = [];
		const lowerIndexByKey = {};
		discovered.forEach(function(key) {
			lowerIndexByKey[String(key).toLowerCase()] = key;
		});
		["name", "address"].forEach(function(priorityKey) {
			const exactKey = lowerIndexByKey[priorityKey];
			if (exactKey && ordered.indexOf(exactKey) < 0) {
				ordered.push(exactKey);
			}
		});
		discovered.forEach(function(key) {
			if (ordered.indexOf(key) < 0) {
				ordered.push(key);
			}
		});
		return ordered;
	}

	function normalizeRowsForExport(rows, columns) {
		const normalizedColumns = Array.isArray(columns) && columns.length ? columns.slice() : buildExportColumns(rows);
		const normalizedRows = rows.map(function(row) {
			const source = row || {};
			const next = {};
			normalizedColumns.forEach(function(column) {
				next[column] = source[column];
			});
			return next;
		});
		return {
			columns: normalizedColumns,
			rows: normalizedRows
		};
	}

	function rowsToCsv(rows, columns) {
		const resolvedColumns = Array.isArray(columns) && columns.length ? columns.slice() : buildExportColumns(rows);
		const normalizedRows = normalizeRowsForExport(rows, resolvedColumns).rows;
		if (!resolvedColumns.length) {
			return "\ufeff";
		}

		const escapeCell = function(value) {
			const raw = value == null ? "" : String(value);
			return "\"" + raw.replace(/"/g, "\"\"") + "\"";
		};

		const lines = [];
		lines.push(resolvedColumns.map(escapeCell).join(","));
		normalizedRows.forEach(function(row) {
			lines.push(resolvedColumns.map(function(column) {
				return escapeCell(row ? row[column] : "");
			}).join(","));
		});
		return "\ufeff" + lines.join("\r\n");
	}

	function getPreferredExportRunId() {
		if (activeWizardRunId && activeWizardRunStatus === "paused") {
			return activeWizardRunId;
		}
		return lastExportRunId;
	}

	async function fetchPartialRowsForExport() {
		const preferredRunId = getPreferredExportRunId();
		const response = await sendMessage({
			scrape_get_partial_rows: true,
			runId: preferredRunId,
			tabId: currentState && typeof currentState.tabId === "number" ? currentState.tabId : null
		});
		const payload = response && response.response ? response.response : response;
		if (!payload || payload.ok === false) {
			throw new Error(payload && payload.error ? payload.error : "Could not read partial rows.");
		}
		return Array.isArray(payload.rows) ? payload.rows : [];
	}

	async function exportPartialRowsCsv() {
		const rows = await fetchPartialRowsForExport();
		if (!rows.length) {
			renderScrapeHint("No partial rows are available yet.");
			return;
		}
		const exportData = normalizeRowsForExport(rows);
		const csv = rowsToCsv(exportData.rows, exportData.columns);
		const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
		downloadBlob(blob, buildExportFilename("csv", exportData.rows.length));
		renderScrapeHint("CSV export started with " + rows.length + " rows.");
	}

	async function exportPartialRowsXlsx() {
		if (typeof XLSX === "undefined" || !XLSX.utils) {
			throw new Error("XLSX export is not available.");
		}
		const rows = await fetchPartialRowsForExport();
		if (!rows.length) {
			renderScrapeHint("No partial rows are available yet.");
			return;
		}

		const exportData = normalizeRowsForExport(rows);
		const worksheet = XLSX.utils.json_to_sheet(exportData.rows, {
			header: exportData.columns
		});
		const columns = exportData.columns;
		columns.forEach(function(_, columnIndex) {
			const cellRef = XLSX.utils.encode_cell({ r: 0, c: columnIndex });
			if (worksheet[cellRef]) {
				worksheet[cellRef].s = Object.assign({}, worksheet[cellRef].s || {}, {
					font: Object.assign({}, (worksheet[cellRef].s && worksheet[cellRef].s.font) || {}, { bold: true })
				});
			}
		});
		if (worksheet["!ref"]) {
			worksheet["!autofilter"] = { ref: worksheet["!ref"] };
		}
		const workbook = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(workbook, worksheet, "Data");
		const workbookBytes = XLSX.write(workbook, {
			bookType: "xlsx",
			type: "array"
		});
		const blob = new Blob([workbookBytes], {
			type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
		});
		downloadBlob(blob, buildExportFilename("xlsx", exportData.rows.length));
		renderScrapeHint("XLSX export started with " + rows.length + " rows.");
	}

	function renderScrapeControls() {
		const controls = byId("scrapeRunControls");
		const exportControls = byId("scrapeExportControls");
		const pauseBtn = byId("scrapePauseBtn");
		const resumeBtn = byId("scrapeResumeBtn");
		const cancelBtn = byId("scrapeCancelBtn");
		const exportCsvBtn = byId("exportCsvBtn");
		const exportXlsxBtn = byId("exportXlsxBtn");
		const runStatus = byId("scrapeRunStatus");
		const startScrapeBtn = byId("startScrapeBtn");
		const progressFill = byId("scrapeProgressFill");
		const locationsProgressFill = byId("scrapeLocationsProgressFill");
		const pagesText = byId("scrapePagesText");
		const locationsText = byId("scrapeLocationsText");
		const etaText = byId("scrapeEtaText");
		const status = activeWizardRunStatus || "";
		const hasActiveRun = !!activeWizardRunId && (status === "running" || status === "paused" || scrapeAllInFlight);
		const pausedRows = status === "paused" ? (activeWizardRunProgress.rowsCollected || 0) : 0;
		const hasLatestRows = lastExportRowCount > 0;
		const canExportPartials = pausedRows > 0 || (!hasActiveRun && hasLatestRows);
		const scrapeStepDone = !!(currentState && currentState.wizardSteps && currentState.wizardSteps.scrape === "done");
		const showCompletedState = !hasActiveRun && hasLatestRows && scrapeStepDone && Number.isFinite(lastCompletedDurationSeconds);
		const maxPages = getScrapeProgressMaxPages();
		const pagesScraped = hasActiveRun ? (activeWizardRunProgress.pagesScraped || 0) : (lastRunPagesScraped || 0);
		const locationsScraped = hasActiveRun ? (activeWizardRunProgress.rowsCollected || 0) : (lastExportRowCount || 0);
		const cardsPerPage = Number(currentState && currentState.wizardModel ? currentState.wizardModel.cardsFound || 0 : 0);
		const estimatedLocationsTarget = (cardsPerPage > 0 && maxPages > 0)
			? cardsPerPage * maxPages
			: Math.max(lastExportRowCount || 0, locationsScraped || 0);
		const normalizedPages = Math.max(0, pagesScraped);
		const progressPercent = maxPages > 0
			? Math.min(100, (normalizedPages / maxPages) * 100)
			: 0;
		const locationProgressPercent = estimatedLocationsTarget > 0
			? Math.min(100, (Math.max(0, locationsScraped) / estimatedLocationsTarget) * 100)
			: 0;

		if (controls) {
			controls.classList.toggle("hidden", !hasActiveRun);
		}
		if (exportControls) {
			exportControls.classList.remove("hidden");
		}
		if (pauseBtn) {
			pauseBtn.classList.toggle("hidden", status !== "running");
			pauseBtn.disabled = !hasActiveRun || status !== "running";
		}
		if (resumeBtn) {
			resumeBtn.classList.toggle("hidden", status !== "paused");
			resumeBtn.disabled = !hasActiveRun || status !== "paused";
		}
		if (cancelBtn) {
			cancelBtn.disabled = !hasActiveRun || status === "canceled";
		}
		if (exportCsvBtn) {
			exportCsvBtn.disabled = !canExportPartials || exportInFlight;
		}
		if (exportXlsxBtn) {
			exportXlsxBtn.disabled = !canExportPartials || exportInFlight;
		}
		if (startScrapeBtn) {
			startScrapeBtn.disabled = hasActiveRun;
			startScrapeBtn.textContent = showCompletedState ? "Completed" : "Start collection";
		}
		if (progressFill) {
			progressFill.style.width = progressPercent.toFixed(1) + "%";
		}
		if (locationsProgressFill) {
			locationsProgressFill.style.width = locationProgressPercent.toFixed(1) + "%";
		}
		if (pagesText) {
			pagesText.textContent = normalizedPages + " / " + maxPages;
		}
		if (locationsText) {
			locationsText.textContent = String(locationsScraped);
		}
		if (etaText) {
			if (hasActiveRun && status === "paused") {
				etaText.textContent = "Estimated time remaining: Paused";
			} else if (hasActiveRun && normalizedPages > 0 && maxPages > normalizedPages) {
				const remainingPages = Math.max(0, maxPages - normalizedPages);
				const estSeconds = remainingPages * 6;
				const minutes = Math.floor(estSeconds / 60);
				const seconds = estSeconds % 60;
				etaText.textContent = "Estimated time remaining: " + minutes + "m " + String(seconds).padStart(2, "0") + "s";
			} else if (hasActiveRun) {
				etaText.textContent = "Estimated time remaining: Calculating...";
			} else if (hasLatestRows) {
				const secs = Number.isFinite(lastCompletedDurationSeconds)
					? Math.max(1, Math.round(lastCompletedDurationSeconds))
					: null;
				etaText.textContent = secs === null
					? "Time completed: --"
					: ("Time completed: " + secs + " seconds");
			} else {
				etaText.textContent = "Estimated time remaining: --";
			}
		}

		if (runStatus) {
			if (hasActiveRun) {
				const label = status === "paused" ? "Paused" : "Running";
				const pages = activeWizardRunProgress.pagesScraped || 0;
				const rows = activeWizardRunProgress.rowsCollected || 0;
				runStatus.textContent = label + ": " + pages + " pages, " + rows + " locations.";
			} else if (hasLatestRows) {
				runStatus.textContent = "Ready to export " + lastExportRowCount + " locations.";
			} else {
				runStatus.textContent = "";
			}
		}

		if (!hasActiveRun && !hasLatestRows) {
			const pagination = currentState && currentState.wizardModel ? (currentState.wizardModel.pagination || {}) : {};
			if (pagination.noPagination) {
				renderScrapeHint("No pagination: Start scrape will scrape this page.");
			} else if (hasPaginationConfigured()) {
				renderScrapeHint("Pagination saved: Start scrape will scrape all pages.");
			} else {
				renderScrapeHint("Ready when you are.");
			}
		}
	}

	function renderAll() {
