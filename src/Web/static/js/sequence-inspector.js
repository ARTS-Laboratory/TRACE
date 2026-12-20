const inspector = document.getElementById("trace-inspector");

const inspectorToggle = document.getElementById("trace-inspector-toggle");

const inspectorClose = document.getElementById("trace-inspector-close");

const inspectorContent = document.getElementById("trace-inspector-content");

const inspectorEmpty = document.getElementById("trace-inspector-empty");

let inspectorOpen = false;
let initialized = false;

let selectedSpanId = null;
let selectionChangeHandler = null;
let selectedMetadataSnapshot = null;
const renderedInspectorSections = new Map();
const inspectorPayloadControllers = new WeakMap();
const inspectorCopyControllers = new WeakMap();

const INSPECTOR_COPY_DURATION = 1500;

const DEFAULT_SECTION_STATES = {
  "Context usage": true,
  "Token statistics": true,
  "Inference speed": true,
  "Model timing": true,
  "Thinking blocks": false,
  "Tool arguments": true,
  "Tool result": true,
  "Skill context": false,
  "Execution timing": false,
  "Execution identity": false,
  "Raw events": false,
};

const sectionPreferences = new Map();

let inspectorResponseKey = null;
let sectionIdCounter = 0;

const CONTEXT_COLOR = "var(--color-accent5)";

const CACHE_COLORS = {
  cached: "var(--color-accent4)",
  uncached: "var(--color-accent2)",
};

const TIMING_COLORS = [
  "var(--color-accent1)",
  "var(--color-accent2)",
  "var(--color-accent3)",
  "var(--color-accent4)",
  "var(--color-accent5)",
  "var(--color-accent6)",
];

// ============================================================
// Inspector tooltip definitions
// ============================================================

const INSPECTOR_TOOLTIPS = {
  "Span duration":
    "The elapsed time between the recorded start and end of an execution span. This may include work outside the reported model or tool execution time.",

  "Tool elapsed time":
    "The execution duration reported directly by the tool instrumentation.",

  Iteration:
    "The position of this model invocation within the agent's execution loop.",

  "Context utilization":
    "The percentage of the model's configured context window currently occupied. Higher utilization leaves less space for additional context.",

  "Prompt tokens":
    "The total number of input tokens supplied to this model iteration, including cached tokens.",

  "Generated tokens":
    "The number of output tokens generated during this model iteration.",

  "Prompt processed":
    "The number of input tokens processed during this iteration rather than reused from the prompt cache.",

  "Cached tokens":
    "Input tokens whose previously computed state was reused, reducing repeated prompt processing work.",

  "Prompt cache hit rate":
    "The percentage of prompt tokens reused from the cache. Calculated as cached tokens divided by total prompt tokens, multiplied by 100. Higher values generally reduce repeated prompt processing work.",

  "Prompt processing speed":
    "The recorded rate at which the model processes input tokens, measured in tokens per second.",

  "Generation speed":
    "The recorded rate at which the model generates output tokens, measured in tokens per second.",

  "Model loading time":
    "The time attributed to loading the model by the inference instrumentation. Zero is a valid recorded measurement.",

  "Thinking time":
    "The time attributed to thinking by the model inference instrumentation.",

  "Generation time":
    "The time attributed to generation by the model inference instrumentation.",

  "Model total":
    "The total execution time reported by the model statistics. This is distinct from span duration, which measures the complete recorded execution interval.",

  "Span ID": "The unique identifier of an individual execution span.",

  "Parent span ID":
    "The identifier of the parent execution span containing this execution.",

  "Agent ID": "The identifier of the agent responsible for this execution.",

  "Agent invocation ID":
    "The unique identifier of a particular invocation of an agent.",

  "Job ID": "The identifier of the execution job containing this span.",

  "Conversation ID":
    "The identifier of the conversation associated with this execution.",

  "Assistant message ID":
    "The identifier of the assistant response associated with this execution.",

  "Tool call ID": "The identifier associated with an individual tool call.",

  "Skill context":
    "The skill metadata associated with the selected execution. An empty collection means no active skills were recorded.",

  "Raw events":
    "The original persisted execution events before metadata extraction and formatting.",
};

const INSPECTOR_TOOLTIP_DELAY = 150;

let inspectorTooltip = null;
let inspectorTooltipAnchor = null;
let inspectorTooltipTimer = null;
let inspectorTooltipInitialized = false;

// ============================================================
// Shared inspector tooltip controller
// ============================================================

function initializeInspectorTooltip() {
  if (inspectorTooltipInitialized) return;

  inspectorTooltipInitialized = true;

  inspectorTooltip = document.createElement("div");

  inspectorTooltip.id = "trace-inspector-tooltip";

  inspectorTooltip.setAttribute("role", "tooltip");

  inspectorTooltip.setAttribute("aria-hidden", "true");

  document.body.appendChild(inspectorTooltip);

  document.addEventListener("scroll", hideInspectorTooltip, true);

  window.addEventListener("resize", hideInspectorTooltip);

  window.addEventListener("blur", hideInspectorTooltip);

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        inspectorTooltipAnchor &&
        !inspectorTooltipAnchor.contains(event.target) &&
        !inspectorTooltip.contains(event.target)
      ) {
        hideInspectorTooltip();
      }
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && inspectorTooltipAnchor) {
        event.preventDefault();

        event.stopImmediatePropagation();

        hideInspectorTooltip();
      }
    },
    true,
  );
}

function positionInspectorTooltip(anchor) {
  if (!inspectorTooltip || !anchor?.isConnected) {
    return;
  }

  const margin = 10;
  const gap = 9;

  const rect = anchor.getBoundingClientRect();

  const width = inspectorTooltip.offsetWidth;
  const height = inspectorTooltip.offsetHeight;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let left = rect.left + rect.width / 2 - width / 2;

  left = Math.max(margin, Math.min(left, viewportWidth - width - margin));

  const above = rect.top - height - gap;

  const below = rect.bottom + gap;

  let top;

  if (above >= margin) {
    top = above;

    inspectorTooltip.dataset.placement = "above";
  } else {
    top = below;

    inspectorTooltip.dataset.placement = "below";
  }

  top = Math.max(margin, Math.min(top, viewportHeight - height - margin));

  inspectorTooltip.style.left = `${left}px`;

  inspectorTooltip.style.top = `${top}px`;
}

function hideInspectorTooltip() {
  clearTimeout(inspectorTooltipTimer);

  inspectorTooltipTimer = null;

  if (inspectorTooltipAnchor) {
    inspectorTooltipAnchor.removeAttribute("aria-describedby");
  }

  inspectorTooltipAnchor = null;

  if (!inspectorTooltip) return;

  inspectorTooltip.classList.remove("is-visible");

  inspectorTooltip.setAttribute("aria-hidden", "true");
}

function showInspectorTooltip(
  anchor,
  title,
  description,
  delay = INSPECTOR_TOOLTIP_DELAY,
) {
  initializeInspectorTooltip();

  if (inspectorTooltipAnchor === anchor) {
    return;
  }

  hideInspectorTooltip();

  inspectorTooltipAnchor = anchor;

  inspectorTooltipTimer = setTimeout(() => {
    inspectorTooltipTimer = null;

    if (
      inspectorTooltipAnchor !== anchor ||
      !anchor.isConnected ||
      !inspectorOpen ||
      anchor.closest("[inert]")
    ) {
      hideInspectorTooltip();

      return;
    }

    const heading = document.createElement("strong");

    heading.className = "trace-inspector-tooltip-title";

    heading.textContent = title;

    const content = document.createElement("div");

    content.className = "trace-inspector-tooltip-description";

    content.textContent = description;

    inspectorTooltip.replaceChildren(heading, content);

    positionInspectorTooltip(anchor);

    anchor.setAttribute("aria-describedby", inspectorTooltip.id);

    inspectorTooltip.setAttribute("aria-hidden", "false");

    inspectorTooltip.classList.add("is-visible");
  }, delay);
}

const INSPECTOR_INFO_ICON = `
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <circle cx="8" cy="8" r="6.3"/>
    <path d="M8 7V11"/>
    <circle
      cx="8"
      cy="4.8"
      r="0.5"
      fill="currentColor"
    />
  </svg>
`;

function createInspectorInfoButton(key) {
  const description = INSPECTOR_TOOLTIPS[key];

  if (!description) return null;

  const button = document.createElement("button");

  button.dataset.focusKey = `info:${key}`;

  button.type = "button";

  button.className = "trace-inspector-info";

  button.innerHTML = INSPECTOR_INFO_ICON;

  button.setAttribute("aria-label", `About ${key}`);

  button.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;

    showInspectorTooltip(button, key, description);
  });

  button.addEventListener("pointerleave", () => {
    if (
      inspectorTooltipAnchor === button &&
      document.activeElement !== button
    ) {
      hideInspectorTooltip();
    }
  });

  button.addEventListener("focus", () => {
    if (button.matches(":focus-visible")) {
      showInspectorTooltip(button, key, description);
    }
  });

  button.addEventListener("blur", () => {
    if (inspectorTooltipAnchor === button) {
      hideInspectorTooltip();
    }
  });

  button.addEventListener("click", (event) => {
    event.stopPropagation();

    if (inspectorTooltipAnchor === button) {
      hideInspectorTooltip();
    } else {
      showInspectorTooltip(button, key, description, 0);
    }
  });

  return button;
}

function appendInspectorInfo(element, tooltipKey) {
  const button = createInspectorInfoButton(tooltipKey);

  if (!button) return;

  element.classList.add("trace-inspector-label-with-info");

  element.appendChild(button);
}

// ============================================================
// Inspector state
// ============================================================

export function isSequenceInspectorOpen() {
  return inspectorOpen;
}

export function getSelectedSpanId() {
  return selectedSpanId;
}

export function setSequenceInspectorOpen(open) {
  if (!inspector || !inspectorToggle) {
    return;
  }

  inspectorOpen = Boolean(open);

  if (!inspectorOpen && inspector.contains(document.activeElement)) {
    inspectorToggle.focus({
      preventScroll: true,
    });
  }

  inspector.classList.toggle("is-open", inspectorOpen);

  inspectorToggle.setAttribute("aria-expanded", String(inspectorOpen));

  inspector.setAttribute("aria-hidden", String(!inspectorOpen));

  inspector.inert = !inspectorOpen;

  if (!inspectorOpen) {
    clearInspectorSelection();
  }
}

export function openSequenceInspector() {
  setSequenceInspectorOpen(true);
}

export function closeSequenceInspector() {
  setSequenceInspectorOpen(false);
}

export function toggleSequenceInspector() {
  setSequenceInspectorOpen(!inspectorOpen);
}

// ============================================================
// Execution selection
// ============================================================

function synchronizeSectionPreferences(span) {
  const responseKey = JSON.stringify([
    span.conversationId ?? null,
    span.assistantMessageId ?? span.jobId ?? null,
  ]);

  if (responseKey !== inspectorResponseKey) {
    sectionPreferences.clear();

    inspectorResponseKey = responseKey;
  }
}

export function resetInspectorSectionPreferences() {
  sectionPreferences.clear();

  inspectorResponseKey = null;
}

function getSectionPreference(title) {
  return (
    sectionPreferences.get(title) ?? DEFAULT_SECTION_STATES[title] ?? false
  );
}

export function selectInspectorSpan(span) {
  if (!span?.spanId || !inspectorContent) {
    return;
  }

  synchronizeSectionPreferences(span);
  selectedSpanId = span.spanId;

  openSequenceInspector();

  renderInspectorSelection(span);

  selectionChangeHandler?.();
}

export function clearInspectorSelection() {
  hideInspectorTooltip();
  const hadSelection = selectedSpanId !== null;

  selectedSpanId = null;
  selectedMetadataSnapshot = null;
  disposeAllInspectorSections();
  renderedInspectorSections.clear();

  if (inspectorContent && inspectorEmpty) {
    inspectorContent.replaceChildren(inspectorEmpty);
  }

  if (hadSelection) {
    selectionChangeHandler?.();
  }
}

export function refreshInspectorSpan(span) {
  if (
    !inspectorOpen ||
    !inspectorContent ||
    !selectedSpanId ||
    span?.spanId !== selectedSpanId
  ) {
    return false;
  }

  const metadata = extractExecutionMetadata(span);

  if (!metadata) {
    return false;
  }

  const snapshot = JSON.stringify(metadata);

  if (snapshot === selectedMetadataSnapshot) {
    return false;
  }

  const previousScrollTop = inspectorContent.scrollTop;

  updateInspectorSections(metadata);

  selectedMetadataSnapshot = snapshot;

  if (inspectorContent.scrollTop !== previousScrollTop) {
    inspectorContent.scrollTop = previousScrollTop;
  }

  if (inspectorTooltipAnchor) {
    if (
      inspectorTooltipAnchor.isConnected &&
      !inspectorTooltipAnchor.closest("[inert]")
    ) {
      positionInspectorTooltip(inspectorTooltipAnchor);
    } else {
      hideInspectorTooltip();
    }
  }

  return true;
}

// ============================================================
// Basic execution overview
// ============================================================

function formatInspectorNumber(value, digits = 0) {
  if (!Number.isFinite(value)) {
    return "—";
  }

  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatInspectorDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }

  if (seconds === 0) {
    return "0 ms";
  }

  if (seconds < 0.001) {
    return `${formatInspectorNumber(seconds * 1_000_000, 2)} µs`;
  }

  if (seconds < 1) {
    return `${formatInspectorNumber(seconds * 1000, 2)} ms`;
  }

  return `${formatInspectorNumber(seconds, 3)} s`;
}

function formatInspectorTimestamp(value) {
  if (typeof value !== "string" || !value) {
    return "—";
  }

  return value.replace("T", " ").replace(/(?:\+00:00|Z)$/, " UTC");
}

// ============================================================
// Inspector clipboard controls
// ============================================================

async function copyInspectorText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);

      return true;
    } catch {
      // Attempt the legacy fallback below.
    }
  }

  const previousFocus = document.activeElement;

  const selection = window.getSelection();

  const ranges = [];

  if (selection) {
    for (let index = 0; index < selection.rangeCount; index++) {
      ranges.push(selection.getRangeAt(index).cloneRange());
    }
  }

  const textarea = document.createElement("textarea");

  textarea.value = text;

  textarea.setAttribute("readonly", "");

  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  textarea.style.opacity = "0";

  document.body.appendChild(textarea);

  let copied = false;

  try {
    textarea.focus({
      preventScroll: true,
    });

    textarea.select();

    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();

    previousFocus?.focus?.({
      preventScroll: true,
    });

    if (selection) {
      selection.removeAllRanges();

      for (const range of ranges) {
        selection.addRange(range);
      }
    }
  }

  return copied;
}

const INSPECTOR_COPY_ICON = `
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect
      x="8"
      y="8"
      width="12"
      height="12"
      rx="2"
    />
    <path
      d="M16 8V6a2 2 0 0 0-2-2H6
         a2 2 0 0 0-2 2v8
         a2 2 0 0 0 2 2h2"
    />
  </svg>
`;

const INSPECTOR_CHECK_ICON = `
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="m5 12 4 4L19 6"/>
  </svg>
`;

const INSPECTOR_COPY_ERROR_ICON = `
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="m6 6 12 12M18 6 6 18"/>
  </svg>
`;

function createInspectorCopyButton(text, label = "Copy content") {
  const button = document.createElement("button");

  button.type = "button";

  button.className = "trace-payload-copy trace-inspector-copy";

  button.dataset.focusKey = `copy:${label}`;

  button.innerHTML = INSPECTOR_COPY_ICON;

  button.setAttribute("aria-label", label);

  const announcement = document.createElement("span");

  announcement.className = "trace-inspector-copy-announcement";

  announcement.setAttribute("role", "status");
  announcement.setAttribute("aria-live", "polite");

  const copyText = String(text);

  let resetTimer = null;
  let copying = false;
  let confirmation = null;
  let expiresAt = 0;

  function resetConfirmation() {
    clearTimeout(resetTimer);

    confirmation = null;
    expiresAt = 0;

    button.classList.remove("trace-copy-success", "trace-copy-error");

    button.innerHTML = INSPECTOR_COPY_ICON;

    button.setAttribute("aria-label", label);

    announcement.textContent = "";
  }

  function showConfirmation(
    copied,
    duration = INSPECTOR_COPY_DURATION,
    announce = true,
  ) {
    clearTimeout(resetTimer);

    confirmation = copied;
    expiresAt = performance.now() + duration;

    button.classList.toggle("trace-copy-success", copied);

    button.classList.toggle("trace-copy-error", !copied);

    button.innerHTML = copied
      ? INSPECTOR_CHECK_ICON
      : INSPECTOR_COPY_ERROR_ICON;

    button.setAttribute("aria-label", copied ? "Copied" : "Copy failed");

    announcement.textContent = announce
      ? copied
        ? "Copied to clipboard."
        : "Copy failed."
      : "";

    resetTimer = setTimeout(resetConfirmation, duration);
  }

  button.addEventListener("click", async (event) => {
    event.stopPropagation();

    if (copying) return;

    copying = true;

    resetConfirmation();

    let copied = false;

    try {
      copied = await copyInspectorText(copyText);
    } catch {
      copied = false;
    } finally {
      copying = false;
    }

    if (!button.isConnected) return;

    showConfirmation(copied);
  });

  inspectorCopyControllers.set(button, {
    capture() {
      return {
        text: copyText,
        confirmation,
        expiresAt,
      };
    },

    dispose() {
      clearTimeout(resetTimer);

      resetTimer = null;
    },

    restore(state) {
      if (!state || state.text !== copyText || state.confirmation === null) {
        return;
      }

      const remaining = state.expiresAt - performance.now();

      if (remaining > 0) {
        showConfirmation(state.confirmation, remaining, false);
      }
    },
  });

  const wrapper = document.createElement("span");

  wrapper.className = "trace-inspector-copy-wrapper";

  wrapper.append(button, announcement);

  return wrapper;
}

function createInspectorField(label, value, { copyValue = value } = {}) {
  const field = document.createElement("div");

  field.className = "trace-inspector-field";

  const heading = document.createElement("div");

  heading.className = "trace-inspector-field-heading";

  const title = document.createElement("strong");

  title.textContent = label;
  appendInspectorInfo(title, label);

  heading.appendChild(title);

  if (copyValue !== null && copyValue !== undefined && copyValue !== "—") {
    heading.appendChild(createInspectorCopyButton(copyValue, `Copy ${label}`));
  }

  const content = document.createElement("div");

  content.className = "trace-inspector-value";

  content.textContent = String(value ?? "—");

  field.append(heading, content);

  return field;
}

function createInspectorSection(title = null) {
  const section = document.createElement("section");

  section.className = "trace-inspector-section";

  if (title) {
    const heading = document.createElement("h4");

    heading.className = "trace-inspector-section-title";

    heading.textContent = title;

    section.appendChild(heading);
  }

  return section;
}

// ============================================================
// Collapsible inspector sections
// ============================================================

function setInspectorSectionOpen(section, open) {
  const toggle = section.querySelector(".trace-inspector-section-toggle");

  const body = section.querySelector(".trace-inspector-section-body");

  if (!toggle || !body) return;

  open = Boolean(open);

  if (inspectorTooltipAnchor && section.contains(inspectorTooltipAnchor)) {
    hideInspectorTooltip();
  }

  if (!open && body.contains(document.activeElement)) {
    toggle.focus({
      preventScroll: true,
    });
  }

  section.classList.toggle("is-open", open);

  toggle.setAttribute("aria-expanded", String(open));

  body.inert = !open;

  body.setAttribute("aria-hidden", String(!open));

  sectionPreferences.set(section.dataset.sectionTitle, open);
}

function makeInspectorSectionCollapsible(section) {
  const heading = section.querySelector(".trace-inspector-section-title");

  // Sections without headings remain non-collapsible.
  if (!heading) return section;

  const title = heading.textContent;

  const contentNodes = [...section.childNodes].filter(
    (node) => node !== heading,
  );

  section.classList.add("trace-inspector-collapsible");

  section.dataset.sectionTitle = title;

  const toggle = document.createElement("button");

  toggle.type = "button";

  toggle.dataset.focusKey = "section-toggle";

  toggle.className = "trace-inspector-section-toggle";

  const label = document.createElement("span");

  label.textContent = title;

  const chevron = document.createElement("span");

  chevron.className = "trace-inspector-section-chevron";

  chevron.setAttribute("aria-hidden", "true");

  toggle.append(label, chevron);

  const body = document.createElement("div");

  body.className = "trace-inspector-section-body";

  body.id = `trace-inspector-section-${++sectionIdCounter}`;

  toggle.setAttribute("aria-controls", body.id);

  const inner = document.createElement("div");

  inner.className = "trace-inspector-section-inner";

  const content = document.createElement("div");

  content.className = "trace-inspector-section-content";

  content.append(...contentNodes);

  inner.appendChild(content);

  body.appendChild(inner);

  heading.replaceChildren(toggle);

  const info = createInspectorInfoButton(title);

  if (info) {
    heading.classList.add("trace-inspector-section-title-with-info");

    heading.appendChild(info);
  }

  section.replaceChildren(heading, body);

  toggle.addEventListener("click", () => {
    setInspectorSectionOpen(section, !section.classList.contains("is-open"));
  });

  setInspectorSectionOpen(section, getSectionPreference(title));

  return section;
}

function createInspectorSectionControls() {
  const toolbar = document.createElement("div");

  toolbar.className = "trace-inspector-section-controls";

  const expand = document.createElement("button");

  expand.type = "button";
  expand.textContent = "Expand all";

  const collapse = document.createElement("button");

  collapse.type = "button";
  collapse.textContent = "Collapse all";

  function setAllSections(open) {
    hideInspectorTooltip();

    const sections = inspectorContent.querySelectorAll(
      ".trace-inspector-collapsible",
    );

    for (const section of sections) {
      setInspectorSectionOpen(section, open);
    }
  }

  expand.addEventListener("click", () => {
    setAllSections(true);
  });

  collapse.addEventListener("click", () => {
    setAllSections(false);
  });

  toolbar.append(expand, collapse);

  return toolbar;
}

function createInspectorGrid(...fields) {
  const grid = document.createElement("div");

  grid.className = "trace-inspector-grid";

  grid.append(...fields);

  return grid;
}

function createInspectorMetric(label, value, { tooltipKey = label } = {}) {
  const metric = document.createElement("div");

  metric.className = "trace-inspector-metric";

  const heading = document.createElement("div");

  heading.className = "trace-inspector-metric-label";

  heading.textContent = label;

  appendInspectorInfo(heading, tooltipKey);

  const content = document.createElement("div");

  content.className = "trace-inspector-metric-value";

  content.textContent = String(value ?? "—");

  metric.append(heading, content);

  return metric;
}

function formatInspectorPercentage(value) {
  return Number.isFinite(value) ? `${formatInspectorNumber(value, 2)}%` : "—";
}

function formatInspectorSpeed(value) {
  return Number.isFinite(value) && value >= 0
    ? `${formatInspectorNumber(value, 2)} tok/s`
    : "—";
}

function createInspectorNote(text) {
  const note = document.createElement("div");

  note.className = "trace-inspector-note";

  note.textContent = text;

  return note;
}

function createInspectorProgressBar(percentage, color, label) {
  const bar = document.createElement("div");

  bar.className = "trace-inspector-chart-bar";

  const valid =
    Number.isFinite(percentage) && percentage >= 0 && percentage <= 100;

  if (!valid) {
    bar.dataset.available = "false";

    bar.setAttribute("aria-label", `${label}: unavailable`);

    return bar;
  }

  bar.setAttribute("role", "progressbar");

  bar.setAttribute("aria-label", label);

  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");

  bar.setAttribute("aria-valuenow", String(percentage));

  const fill = document.createElement("div");

  fill.className = "trace-inspector-chart-segment";

  fill.style.width = `${percentage}%`;

  fill.style.backgroundColor = color;

  bar.appendChild(fill);

  return bar;
}

function createInspectorStackedBar(segments, label) {
  const bar = document.createElement("div");

  bar.className = "trace-inspector-chart-bar";

  bar.setAttribute("role", "img");

  const valid = segments.every(
    (segment) => Number.isFinite(segment.value) && segment.value >= 0,
  );

  const total = valid
    ? segments.reduce((sum, segment) => sum + segment.value, 0)
    : null;

  if (!Number.isFinite(total) || total <= 0) {
    bar.dataset.available = "false";

    bar.setAttribute(
      "aria-label",
      `${label}: no proportional breakdown available`,
    );

    return bar;
  }

  const description = segments.map(
    (segment) =>
      `${segment.label}: ${formatInspectorPercentage(
        (segment.value / total) * 100,
      )}`,
  );

  bar.setAttribute("aria-label", `${label}. ${description.join(", ")}`);

  for (const segment of segments) {
    if (segment.value === 0) {
      continue;
    }

    const fill = document.createElement("div");

    fill.className = "trace-inspector-chart-segment";

    fill.style.width = `${(segment.value / total) * 100}%`;

    fill.style.backgroundColor = segment.color;

    bar.appendChild(fill);
  }

  return bar;
}

function createInspectorLegend(segments, formatter) {
  const legend = document.createElement("div");

  legend.className = "trace-inspector-legend";

  for (const segment of segments) {
    const row = document.createElement("div");

    row.className = "trace-inspector-legend-row";

    const swatch = document.createElement("span");

    swatch.className = "trace-inspector-legend-swatch";

    swatch.style.backgroundColor = segment.color;

    const label = document.createElement("span");

    label.className = "trace-inspector-legend-label";

    label.textContent = segment.label;
    if (segment.tooltipKey) {
      appendInspectorInfo(label, segment.tooltipKey);
    }

    const value = document.createElement("span");

    value.className = "trace-inspector-legend-value";

    value.textContent = formatter(segment.value);

    row.append(swatch, label, value);

    legend.appendChild(row);
  }

  return legend;
}

function renderInspectorHeader(metadata) {
  const { execution, model, tool, identity } = metadata;

  const section = createInspectorSection();

  const typeNames = {
    job: "Job execution",
    agent: "Agent execution",
    model_iteration: "Model iteration",
    tool_execution: "Tool execution",
  };

  const type = document.createElement("div");

  type.className = "trace-inspector-type";

  type.textContent = typeNames[execution.type] ?? execution.type;

  const title = document.createElement("h3");

  title.className = "trace-inspector-execution-title";

  if (model) {
    title.textContent =
      model.iteration !== null
        ? `Inference ${model.iteration}`
        : "Model inference";
  } else if (tool) {
    title.textContent = tool.name ?? "Tool execution";
  } else if (execution.type === "agent") {
    title.textContent =
      execution.name ??
      (identity.agentId === "glorp-cat-agent"
        ? "GlorpCat"
        : (identity.agentId ?? "Agent"));
  } else {
    title.textContent = execution.name ?? type.textContent;
  }

  section.append(type, title);

  if (model?.name) {
    const subtitle = document.createElement("div");

    subtitle.className = "trace-inspector-model-name";

    subtitle.textContent = model.name;

    section.appendChild(subtitle);
  }

  const status = document.createElement("div");

  status.className = "trace-inspector-status";

  status.dataset.status = execution.status ?? "unknown";

  status.textContent = execution.status ?? "Unknown";

  section.appendChild(status);

  const metrics = createInspectorGrid(
    createInspectorMetric(
      "Span duration",
      formatInspectorDuration(execution.duration),
    ),
  );

  if (model) {
    metrics.appendChild(
      createInspectorMetric(
        "Iteration",
        formatInspectorNumber(model.iteration),
      ),
    );
  }

  if (tool) {
    metrics.appendChild(
      createInspectorMetric(
        "Tool elapsed time",
        formatInspectorDuration(tool.elapsed),
      ),
    );
  }

  metrics.classList.add("trace-inspector-header-metrics");

  section.appendChild(metrics);

  return section;
}

function renderInspectorTiming(metadata) {
  const { execution } = metadata;

  const section = createInspectorSection("Execution timing");

  section.append(
    createInspectorField(
      "Started at",
      formatInspectorTimestamp(execution.startedAt),
      {
        copyValue: execution.startedAt,
      },
    ),

    createInspectorField(
      "Ended at",
      formatInspectorTimestamp(execution.endedAt),
      {
        copyValue: execution.endedAt,
      },
    ),
  );

  return section;
}

function renderInspectorIdentity(metadata) {
  const { identity } = metadata;

  const section = createInspectorSection("Execution identity");

  const fields = [
    ["Span ID", identity.spanId],

    ["Parent span ID", identity.parentSpanId],

    ["Agent ID", identity.agentId],

    ["Agent invocation ID", identity.agentInvocationId],

    ["Job ID", identity.jobId],

    ["Conversation ID", identity.conversationId],

    ["Assistant message ID", identity.assistantMessageId],

    ["Tool call ID", identity.toolCallId],
  ];

  for (const [label, value] of fields) {
    if (value === null || value === undefined) {
      continue;
    }

    section.appendChild(createInspectorField(label, value));
  }

  return section;
}

// ============================================================
// Model statistics rendering
// ============================================================

function renderModelContext(metadata) {
  const context = metadata.model.context;

  const section = createInspectorSection("Context usage");

  if (!context) {
    section.appendChild(
      createInspectorNote("Context statistics are unavailable."),
    );

    return section;
  }

  const used = context.context_used;
  const length = context.context_length;
  const usage = context.context_usage;

  const summary = document.createElement("div");

  summary.className = "trace-inspector-chart-summary";

  const percentage = document.createElement("div");

  percentage.className = "trace-inspector-chart-percentage";

  percentage.textContent = formatInspectorPercentage(usage);

  const counts = document.createElement("div");

  counts.className = "trace-inspector-chart-counts";

  counts.textContent = `${formatInspectorNumber(used)} / ${formatInspectorNumber(
    length,
  )}`;

  appendInspectorInfo(counts, "Context utilization");

  summary.append(percentage, counts);

  section.append(
    summary,

    createInspectorProgressBar(usage, CONTEXT_COLOR, "Context utilization"),
  );

  if (
    Number.isFinite(used) &&
    Number.isFinite(length) &&
    used >= 0 &&
    length > 0 &&
    used <= length
  ) {
    section.appendChild(
      createInspectorNote(
        `${formatInspectorNumber(length - used)} tokens remaining`,
      ),
    );
  }

  return section;
}

function renderModelTokens(metadata) {
  const { tokens, cacheHitRate } = metadata.model;

  const section = createInspectorSection("Token statistics");

  if (!tokens) {
    section.appendChild(
      createInspectorNote("Token statistics are unavailable."),
    );

    return section;
  }

  section.appendChild(
    createInspectorGrid(
      createInspectorMetric(
        "Prompt tokens",
        formatInspectorNumber(tokens.prompt),
      ),

      createInspectorMetric(
        "Generated tokens",
        formatInspectorNumber(tokens.generated),
      ),

      createInspectorMetric(
        "Prompt processed",
        formatInspectorNumber(tokens.prompt_processed),
      ),

      createInspectorMetric(
        "Cached tokens",
        formatInspectorNumber(tokens.cached),
      ),
    ),
  );

  const cache = document.createElement("div");

  cache.className = "trace-inspector-chart-group";

  const summary = document.createElement("div");

  summary.className = "trace-inspector-chart-summary";

  const label = document.createElement("div");

  label.className = "trace-inspector-chart-label";

  label.textContent = "Prompt cache hit rate";

  appendInspectorInfo(label, "Prompt cache hit rate");

  const value = document.createElement("div");

  value.className = "trace-inspector-cache-percentage";

  value.textContent = formatInspectorPercentage(cacheHitRate);

  summary.append(label, value);

  cache.appendChild(summary);

  if (
    Number.isFinite(cacheHitRate) &&
    cacheHitRate >= 0 &&
    cacheHitRate <= 100
  ) {
    const segments = [
      {
        label: "Cached",
        value: tokens.cached,
        color: CACHE_COLORS.cached,
      },
      {
        label: "Uncached",
        value: tokens.prompt - tokens.cached,
        color: CACHE_COLORS.uncached,
      },
    ];

    cache.append(
      createInspectorStackedBar(segments, "Prompt cache breakdown"),

      createInspectorLegend(segments, formatInspectorNumber),
    );
  } else {
    cache.appendChild(
      createInspectorNote("Prompt cache statistics are unavailable."),
    );
  }

  section.appendChild(cache);

  return section;
}

function renderModelSpeed(metadata) {
  const speed = metadata.model.speed;

  const section = createInspectorSection("Inference speed");

  if (!speed) {
    section.appendChild(
      createInspectorNote("Inference speed statistics are unavailable."),
    );

    return section;
  }

  section.appendChild(
    createInspectorGrid(
      createInspectorMetric(
        "Prompt processing",
        formatInspectorSpeed(speed.prompt),
        {
          tooltipKey: "Prompt processing speed",
        },
      ),

      createInspectorMetric(
        "Generation",
        formatInspectorSpeed(speed.generation),
        {
          tooltipKey: "Generation speed",
        },
      ),
    ),
  );

  return section;
}

function renderModelTiming(metadata) {
  const timing = metadata.model.timing;

  const section = createInspectorSection("Model timing");

  if (!timing) {
    section.appendChild(
      createInspectorNote("Model timing statistics are unavailable."),
    );

    return section;
  }

  const labels = {
    load: "Loading",
    thinking: "Thinking",
    generation: "Generation",
  };

  const tooltipKeys = {
    load: "Model loading time",
    thinking: "Thinking time",
    generation: "Generation time",
  };

  const knownKeys = ["load", "thinking", "generation"];

  const additionalKeys = Object.keys(timing).filter(
    (key) => key !== "model_total" && !knownKeys.includes(key),
  );

  const keys = [...knownKeys, ...additionalKeys];

  const segments = keys.map((key, index) => ({
    label: labels[key] ?? key.replaceAll("_", " "),

    value: timing[key] ?? null,

    color: TIMING_COLORS[index % TIMING_COLORS.length],

    tooltipKey: tooltipKeys[key] ?? null,
  }));

  const chartSegments = segments.filter(
    (segment) => Number.isFinite(segment.value) && segment.value >= 0,
  );

  const componentTotal = chartSegments.reduce(
    (sum, segment) => sum + segment.value,
    0,
  );

  if (componentTotal > 0) {
    section.appendChild(
      createInspectorStackedBar(
        chartSegments,
        "Recorded model timing components",
      ),
    );
  } else {
    section.appendChild(
      createInspectorNote("No proportional timing breakdown available."),
    );
  }

  section.appendChild(createInspectorLegend(segments, formatInspectorDuration));

  const total = document.createElement("div");

  total.className = "trace-inspector-timing-total";

  const label = document.createElement("strong");

  label.textContent = "Model total";
  appendInspectorInfo(label, "Model total");

  const value = document.createElement("span");

  value.textContent = formatInspectorDuration(timing.model_total);

  total.append(label, value);

  section.appendChild(total);

  if (chartSegments.length !== segments.length) {
    section.appendChild(
      createInspectorNote("Some timing components are unavailable."),
    );
  }

  if (
    Number.isFinite(timing.model_total) &&
    Math.abs(componentTotal - timing.model_total) > 0.001
  ) {
    section.appendChild(
      createInspectorNote(
        "The recorded components differ from the reported model total.",
      ),
    );
  }

  return section;
}

function renderModelThinking(metadata) {
  const blocks = metadata.model.thinkingBlocks ?? [];

  const section = createInspectorSection("Thinking blocks");

  if (blocks.length === 0) {
    section.appendChild(createInspectorNote("No thinking blocks recorded."));

    return section;
  }

  const container = document.createElement("div");

  container.className = "trace-inspector-thinking-blocks";

  blocks.forEach((text, index) => {
    const block = document.createElement("div");

    block.className = "trace-inspector-thinking-block";

    if (blocks.length > 1) {
      const label = document.createElement("div");

      label.className = "trace-inspector-thinking-label";

      label.textContent = `Thinking block ${index + 1}`;

      block.appendChild(label);
    }

    block.appendChild(
      createInspectorPayload(text, {
        plainText: true,
        key: `thinking-${index}`,
      }),
    );

    container.appendChild(block);
  });

  section.appendChild(container);

  return section;
}

// ============================================================
// Structured payload rendering
// ============================================================

function createHighlightedJSON(value) {
  const code = document.createElement("code");

  const json = JSON.stringify(value, null, 2);

  if (json === undefined) {
    code.textContent = "Unavailable";
    return code;
  }

  const pattern =
    /"(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;

  let previousIndex = 0;

  for (const match of json.matchAll(pattern)) {
    const token = match[0];
    const index = match.index;

    if (index > previousIndex) {
      code.appendChild(
        document.createTextNode(json.slice(previousIndex, index)),
      );
    }

    const span = document.createElement("span");

    if (token.startsWith('"')) {
      span.className = token.endsWith(":")
        ? "trace-json-key"
        : "trace-json-string";
    } else if (token === "true" || token === "false") {
      span.className = "trace-json-boolean";
    } else if (token === "null") {
      span.className = "trace-json-null";
    } else {
      span.className = "trace-json-number";
    }

    span.textContent = token;

    code.appendChild(span);

    previousIndex = index + token.length;
  }

  if (previousIndex < json.length) {
    code.appendChild(document.createTextNode(json.slice(previousIndex)));
  }

  return code;
}

function createInspectorPayload(
  value,
  { plainText = false, key = "payload" } = {},
) {
  const container = document.createElement("div");

  container.className = "trace-inspector-payload";
  container.dataset.payloadKey = key;

  const box = document.createElement("pre");

  box.className = "trace-payload-box trace-inspector-payload-box";

  if (plainText) {
    const code = document.createElement("code");

    code.textContent = String(value ?? "");

    box.appendChild(code);
  } else {
    box.appendChild(createHighlightedJSON(value));
  }

  const toggle = document.createElement("button");

  toggle.type = "button";

  toggle.className = "trace-payload-more trace-inspector-payload-toggle";

  toggle.textContent = "Show more";

  toggle.setAttribute("aria-expanded", "false");

  toggle.hidden = true;

  toggle.dataset.focusKey = "payload-toggle";
  box.dataset.focusKey = "payload-box";

  let expanded = false;

  function updateToggleVisibility() {
    toggle.hidden = !expanded && box.scrollHeight <= box.clientHeight + 1;
  }

  function setExpanded(open) {
    expanded = Boolean(open);

    box.classList.toggle("is-expanded", expanded);

    toggle.textContent = expanded ? "Show less" : "Show more";

    toggle.setAttribute("aria-expanded", String(expanded));

    if (expanded) {
      box.setAttribute("tabindex", "0");
    } else {
      box.scrollTop = 0;
      box.removeAttribute("tabindex");
    }
  }

  toggle.addEventListener("click", () => {
    setExpanded(!expanded);
  });

  inspectorPayloadControllers.set(container, {
    box,
    toggle,

    getExpanded: () => expanded,

    setExpanded,

    updateToggleVisibility,
  });

  const actions = document.createElement("div");

  actions.className = "trace-inspector-payload-actions";

  const copy = createInspectorCopyButton(
    box.textContent,
    "Copy complete payload",
  );

  actions.append(toggle, copy);

  container.append(box, actions);

  requestAnimationFrame(() => {
    if (!container.isConnected) return;

    updateToggleVisibility();
  });

  return container;
}

// ============================================================
// Tool metadata rendering
// ============================================================

function renderToolArguments(metadata) {
  const section = createInspectorSection("Tool arguments");

  const args = metadata.tool.arguments;

  if (args === null || args === undefined) {
    section.appendChild(createInspectorNote("Tool arguments are unavailable."));

    return section;
  }

  section.appendChild(createInspectorPayload(args));

  return section;
}

function renderToolResult(metadata) {
  const section = createInspectorSection("Tool result");

  const result = metadata.tool.result;

  if (result === null || result === undefined) {
    const message =
      metadata.execution.status === "running"
        ? "Waiting for tool result."
        : "No tool result recorded.";

    section.appendChild(createInspectorNote(message));

    return section;
  }

  section.appendChild(createInspectorPayload(result));

  return section;
}

// ============================================================
// Shared skill context rendering
// ============================================================

function renderInspectorSkillContext(metadata) {
  const section = createInspectorSection("Skill context");

  const context = metadata.skillContext;

  if (context === null || context === undefined) {
    section.appendChild(createInspectorNote("Skill context is unavailable."));

    return section;
  }

  if (Array.isArray(context) && context.length === 0) {
    section.appendChild(createInspectorNote("No active skills recorded."));

    return section;
  }

  if (Array.isArray(context)) {
    const summary = document.createElement("div");

    summary.className = "trace-inspector-skill-summary";

    summary.textContent = `${context.length} recorded skill ${
      context.length === 1 ? "entry" : "entries"
    }`;

    section.appendChild(summary);
  }

  section.appendChild(createInspectorPayload(context));

  return section;
}

// ============================================================
// Raw execution event rendering
// ============================================================

function createInspectorRawEvent(label, event, key) {
  const field = document.createElement("div");

  field.className = "trace-inspector-raw-event";

  const heading = document.createElement("strong");

  heading.className = "trace-inspector-raw-event-label";

  heading.textContent = label;

  field.appendChild(heading);

  if (event === null || event === undefined) {
    field.appendChild(createInspectorNote("Event not recorded."));

    return field;
  }

  field.appendChild(createInspectorPayload(event, { key }));

  return field;
}

function renderInspectorRawEvents(metadata) {
  const section = createInspectorSection("Raw events");

  const { start, terminal, related } = metadata.rawEvents;

  section.append(
    createInspectorRawEvent("Start event", start, "start"),

    createInspectorRawEvent("Terminal event", terminal, "terminal"),
  );

  if (related.length > 0) {
    section.appendChild(
      createInspectorRawEvent(
        `Related events (${related.length})`,
        related,
        "related",
      ),
    );
  }

  return section;
}

// ============================================================
// Selective inspector rendering
// ============================================================

function getInspectorSectionDefinitions(metadata) {
  const { execution, identity, model, tool } = metadata;

  const definitions = [];

  function add(key, data, render, collapsible = true) {
    definitions.push({
      key,
      snapshot: JSON.stringify(data),
      render,
      collapsible,
    });
  }

  // Execution overview
  add(
    "header",
    {
      type: execution.type,
      name: execution.name,
      status: execution.status,
      duration: execution.duration,
      agentId: identity.agentId,
      modelName: model?.name,
      iteration: model?.iteration,
      toolName: tool?.name,
      toolElapsed: tool?.elapsed,
    },
    renderInspectorHeader,
    false,
  );

  // Model-specific sections
  if (model) {
    add("model-context", model.context, renderModelContext);

    add(
      "model-tokens",
      {
        tokens: model.tokens,
        cacheHitRate: model.cacheHitRate,
      },
      renderModelTokens,
    );

    add("model-speed", model.speed, renderModelSpeed);

    add("model-timing", model.timing, renderModelTiming);

    add("model-thinking", model.thinkingBlocks, renderModelThinking);
  }

  // Tool-specific sections
  if (tool) {
    add("tool-arguments", tool.arguments, renderToolArguments);

    add(
      "tool-result",
      {
        result: tool.result,
        waiting: tool.result == null && execution.status === "running",
      },
      renderToolResult,
    );
  }

  // Shared skill context
  if (model || tool || metadata.skillContext !== null) {
    add("skill-context", metadata.skillContext, renderInspectorSkillContext);
  }

  // Shared execution metadata
  add(
    "execution-timing",
    {
      startedAt: execution.startedAt,
      endedAt: execution.endedAt,
    },
    renderInspectorTiming,
  );

  add("execution-identity", identity, renderInspectorIdentity);

  add("raw-events", metadata.rawEvents, renderInspectorRawEvents);

  return definitions;
}

function createTrackedInspectorSection(definition, metadata) {
  let element = definition.render(metadata);

  if (definition.collapsible) {
    element = makeInspectorSectionCollapsible(element);
  }

  element.dataset.sectionKey = definition.key;

  return {
    key: definition.key,
    snapshot: definition.snapshot,
    element,
  };
}

// ============================================================
// Inspector interaction state preservation
// ============================================================

function captureInspectorPayloadStates(section) {
  const states = new Map();

  const payloads = section.querySelectorAll(".trace-inspector-payload");

  for (const payload of payloads) {
    const controller = inspectorPayloadControllers.get(payload);

    if (!controller) continue;

    states.set(payload.dataset.payloadKey, {
      expanded: controller.getExpanded(),
      scrollTop: controller.box.scrollTop,
    });
  }

  return states;
}

function restoreInspectorPayloadStates(section, states) {
  const payloads = section.querySelectorAll(".trace-inspector-payload");

  for (const payload of payloads) {
    const state = states.get(payload.dataset.payloadKey);

    const controller = inspectorPayloadControllers.get(payload);

    if (!state || !controller) continue;

    controller.setExpanded(state.expanded);
    controller.updateToggleVisibility();

    const maxScroll = Math.max(
      0,
      controller.box.scrollHeight - controller.box.clientHeight,
    );

    controller.box.scrollTop = Math.min(state.scrollTop, maxScroll);
  }
}

function captureInspectorFocus(section) {
  const active = document.activeElement;

  if (!active || !section.contains(active)) {
    return null;
  }

  const key = active.dataset.focusKey;

  if (!key) return null;

  const payload = active.closest(".trace-inspector-payload");

  return {
    key,
    payloadKey: payload?.dataset.payloadKey ?? null,
  };
}

function findInspectorControl(section, state) {
  if (!state) return null;

  let scope = section;

  if (state.payloadKey !== null) {
    scope = [...section.querySelectorAll(".trace-inspector-payload")].find(
      (payload) => payload.dataset.payloadKey === state.payloadKey,
    );

    if (!scope) return null;
  }

  return (
    [...scope.querySelectorAll("[data-focus-key]")].find(
      (element) =>
        element.dataset.focusKey === state.key &&
        (state.payloadKey !== null ||
          !element.closest(".trace-inspector-payload")),
    ) ?? null
  );
}

function restoreInspectorFocus(section, state) {
  if (!state) return;

  let target = findInspectorControl(section, state);

  if (
    !target ||
    target.hidden ||
    target.closest("[inert]") ||
    target.tabIndex < 0
  ) {
    target = section.querySelector(".trace-inspector-section-toggle");
  }

  if (target && !target.closest("[inert]")) {
    target.focus({
      preventScroll: true,
    });
  }
}

function captureInspectorCopyStates(section) {
  const states = [];

  const buttons = section.querySelectorAll(".trace-inspector-copy");

  for (const button of buttons) {
    const controller = inspectorCopyControllers.get(button);

    if (!controller) continue;

    const payload = button.closest(".trace-inspector-payload");

    states.push({
      key: button.dataset.focusKey,

      payloadKey: payload?.dataset.payloadKey ?? null,

      confirmation: controller.capture(),
    });
  }

  return states;
}

function restoreInspectorCopyStates(section, states) {
  for (const state of states) {
    const button = findInspectorControl(section, state);

    if (!button) continue;

    inspectorCopyControllers.get(button)?.restore(state.confirmation);
  }
}

function captureInspectorTooltipState(section) {
  const anchor = inspectorTooltipAnchor;

  if (!anchor || !section.contains(anchor)) {
    return null;
  }

  return {
    key: anchor.dataset.focusKey,

    payloadKey: null,

    visible: inspectorTooltip?.classList.contains("is-visible") ?? false,
  };
}

function restoreInspectorTooltipState(section, state) {
  if (!state) return;

  const anchor = findInspectorControl(section, state);

  if (
    !anchor ||
    anchor.closest("[inert]") ||
    (!anchor.matches(":hover") && document.activeElement !== anchor)
  ) {
    return;
  }

  const key = state.key?.replace(/^info:/, "");

  const description = INSPECTOR_TOOLTIPS[key];

  if (!description) return;

  showInspectorTooltip(
    anchor,
    key,
    description,
    state.visible ? 0 : INSPECTOR_TOOLTIP_DELAY,
  );
}

function captureInspectorSectionState(section) {
  return {
    payloads: captureInspectorPayloadStates(section),

    focus: captureInspectorFocus(section),

    copies: captureInspectorCopyStates(section),

    tooltip: captureInspectorTooltipState(section),
  };
}

function restoreInspectorSectionState(section, state) {
  restoreInspectorPayloadStates(section, state.payloads);

  restoreInspectorCopyStates(section, state.copies);

  restoreInspectorFocus(section, state.focus);

  restoreInspectorTooltipState(section, state.tooltip);
}

function disposeInspectorSection(section) {
  const buttons = section.querySelectorAll(".trace-inspector-copy");

  for (const button of buttons) {
    inspectorCopyControllers.get(button)?.dispose();
  }
}

function disposeAllInspectorSections() {
  for (const tracked of renderedInspectorSections.values()) {
    disposeInspectorSection(tracked.element);
  }
}

function updateInspectorSections(metadata) {
  const definitions = getInspectorSectionDefinitions(metadata);

  const desiredKeys = new Set(definitions.map((definition) => definition.key));

  // Remove sections that are no longer applicable.
  for (const [key, tracked] of renderedInspectorSections) {
    if (desiredKeys.has(key)) continue;

    if (
      inspectorTooltipAnchor &&
      tracked.element.contains(inspectorTooltipAnchor)
    ) {
      hideInspectorTooltip();
    }

    disposeInspectorSection(tracked.element);
    tracked.element.remove();

    renderedInspectorSections.delete(key);
  }

  // Update changed sections and create new sections.
  for (const definition of definitions) {
    const existing = renderedInspectorSections.get(definition.key);

    if (existing && existing.snapshot === definition.snapshot) {
      continue;
    }

    const replacement = createTrackedInspectorSection(definition, metadata);

    if (existing) {
      const interactionState = captureInspectorSectionState(existing.element);

      if (
        inspectorTooltipAnchor &&
        existing.element.contains(inspectorTooltipAnchor)
      ) {
        hideInspectorTooltip();
      }

      disposeInspectorSection(existing.element);
      existing.element.replaceWith(replacement.element);

      restoreInspectorSectionState(replacement.element, interactionState);
    }

    renderedInspectorSections.set(definition.key, replacement);
  }

  // Keep sections in their intended display order.
  const toolbar = inspectorContent.querySelector(
    ".trace-inspector-section-controls",
  );

  const header = renderedInspectorSections.get("header")?.element;

  if (header && inspectorContent.firstElementChild !== header) {
    inspectorContent.prepend(header);
  }

  let previous = toolbar ?? header;

  for (const definition of definitions) {
    if (definition.key === "header") continue;

    const element = renderedInspectorSections.get(definition.key).element;

    if (previous.nextElementSibling !== element) {
      previous.after(element);
    }

    previous = element;
  }
}

function renderInspectorSelection(span) {
  if (!inspectorContent) return;

  hideInspectorTooltip();

  disposeAllInspectorSections();
  renderedInspectorSections.clear();

  const metadata = extractExecutionMetadata(span);

  selectedMetadataSnapshot = metadata ? JSON.stringify(metadata) : null;

  if (!metadata) {
    if (inspectorEmpty) {
      inspectorContent.replaceChildren(inspectorEmpty);
    }

    return;
  }

  const definitions = getInspectorSectionDefinitions(metadata);

  const sections = definitions.map((definition) => {
    const tracked = createTrackedInspectorSection(definition, metadata);

    renderedInspectorSections.set(definition.key, tracked);

    return tracked.element;
  });

  const [header, ...details] = sections;

  const controls = createInspectorSectionControls();

  inspectorContent.replaceChildren(header, controls, ...details);

  inspectorContent.scrollTop = 0;
}

// ============================================================
// Initialization
// ============================================================

export function initializeSequenceInspector(onSelectionChange = null) {
  selectionChangeHandler = onSelectionChange;

  if (initialized || !inspector || !inspectorToggle || !inspectorClose) {
    return;
  }

  initialized = true;
  initializeInspectorTooltip();

  inspectorToggle.addEventListener("click", toggleSequenceInspector);

  inspectorClose.addEventListener("click", closeSequenceInspector);

  setSequenceInspectorOpen(false);
}

// ============================================================
// Execution metadata extraction
// ============================================================

function parseEventPayload(event) {
  if (!event) return null;

  const payload = event.data_json ?? event.data;

  if (payload === null || payload === undefined) {
    return null;
  }

  try {
    const parsed = typeof payload === "string" ? JSON.parse(payload) : payload;

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function calculateCacheHitRate(tokens) {
  const prompt = tokens?.prompt;
  const cached = tokens?.cached;

  if (
    !Number.isFinite(prompt) ||
    !Number.isFinite(cached) ||
    prompt <= 0 ||
    cached < 0 ||
    cached > prompt
  ) {
    return null;
  }

  return (cached / prompt) * 100;
}

export function extractExecutionMetadata(span) {
  if (!span?.spanId) return null;

  const start = parseEventPayload(span.startEvent);

  const terminal = parseEventPayload(span.terminalEvent);

  const related = (span.relatedEvents ?? []).map((event) => ({
    type: event.event_type,
    payload: parseEventPayload(event),
  }));

  const metadata = {
    identity: {
      spanId: span.spanId,
      parentSpanId: span.parentSpanId ?? null,
      jobId: span.jobId ?? null,
      agentId: span.agentId ?? null,
      agentInvocationId: span.agentInvocationId ?? null,
      conversationId: span.conversationId ?? null,
      assistantMessageId: span.assistantMessageId ?? null,
      toolCallId: span.toolCallId ?? null,
    },

    execution: {
      type: span.spanType,
      name: span.name ?? null,
      status: span.status,
      startedAt: span.startedAt ?? null,
      endedAt: span.endedAt ?? null,
      duration: span.duration ?? null,
    },

    model: null,

    tool: null,

    skillContext: null,

    rawEvents: {
      start: span.startEvent ?? null,
      terminal: span.terminalEvent ?? null,
      related: span.relatedEvents ?? [],
    },
  };

  // ==========================================================
  // Model iteration metadata
  // ==========================================================

  if (span.spanType === "model_iteration") {
    const statistics = terminal?.statistics;

    const contextEvents = related.filter(
      (event) => event.type === "model_response_context",
    );

    const thinkingBlocks = related
      .filter((event) => event.type === "thinking_block")
      .map((event) => event.payload?.text)
      .filter((text) => typeof text === "string");

    metadata.model = {
      name: terminal?.model_name ?? start?.model_name ?? span.name ?? null,

      iteration:
        span.modelIteration ??
        start?.model_iteration ??
        terminal?.model_iteration ??
        null,

      context: statistics?.model ?? null,

      tokens: statistics?.tokens ?? null,

      speed: statistics?.speed ?? null,

      timing: statistics?.timing ?? null,

      cacheHitRate: calculateCacheHitRate(statistics?.tokens),

      thinkingBlocks,
    };

    const context = contextEvents
      .map((event) => event.payload)
      .filter(
        (payload) =>
          payload?.skill_context !== null &&
          payload?.skill_context !== undefined,
      )
      .at(-1);

    metadata.skillContext = context?.skill_context ?? null;
  }

  // ==========================================================
  // Tool execution metadata
  // ==========================================================

  if (span.spanType === "tool_execution") {
    metadata.tool = {
      name: start?.name ?? terminal?.name ?? span.name ?? null,

      arguments: start?.arguments ?? null,

      result: terminal?.result ?? null,

      elapsed: terminal?.elapsed ?? null,
    };

    metadata.skillContext =
      terminal?.skill_context ?? start?.skill_context ?? null;
  }

  // ==========================================================
  // Agent execution metadata
  // ==========================================================

  if (span.spanType === "agent") {
    metadata.skillContext =
      terminal?.skill_context ?? start?.skill_context ?? null;
  }

  return structuredClone(metadata);
}
