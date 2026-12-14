const inspector = document.getElementById("trace-inspector");

const inspectorToggle = document.getElementById("trace-inspector-toggle");

const inspectorClose = document.getElementById("trace-inspector-close");

const inspectorContent = document.getElementById("trace-inspector-content");

const inspectorEmpty = document.getElementById("trace-inspector-empty");

let inspectorOpen = false;
let initialized = false;

let selectedSpanId = null;
let selectionChangeHandler = null;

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

export function selectInspectorSpan(span) {
  if (!span?.spanId || !inspectorContent) {
    return;
  }

  selectedSpanId = span.spanId;

  openSequenceInspector();

  renderInspectorSelection(span);

  selectionChangeHandler?.();
}

export function clearInspectorSelection() {
  const hadSelection = selectedSpanId !== null;

  selectedSpanId = null;

  if (inspectorContent && inspectorEmpty) {
    inspectorContent.replaceChildren(inspectorEmpty);
  }

  if (hadSelection) {
    selectionChangeHandler?.();
  }
}

// ============================================================
// Basic execution overview
// ============================================================

function createInspectorField(label, value) {
  const field = document.createElement("div");

  field.className = "trace-inspector-field";

  const heading = document.createElement("strong");

  heading.textContent = label;

  const content = document.createElement("div");

  content.className = "trace-inspector-value";

  content.textContent = String(value ?? "—");

  field.append(heading, content);

  return field;
}

function renderInspectorSelection(span) {
  if (!inspectorContent) return;

  const section = document.createElement("section");

  section.className = "trace-inspector-section";

  const type = document.createElement("div");

  type.className = "trace-inspector-type";

  const typeNames = {
    agent: "Agent execution",
    model_iteration: "Model iteration",
    tool_execution: "Tool execution",
  };

  type.textContent = typeNames[span.spanType] ?? span.spanType;

  const title = document.createElement("h3");

  title.className = "trace-inspector-execution-title";

  title.textContent =
    span.name ||
    (span.spanType === "model_iteration"
      ? `Inference ${span.modelIteration ?? ""}`
      : type.textContent);

  const status = document.createElement("div");

  status.className = "trace-inspector-status";

  status.dataset.status = span.status;

  status.textContent = span.status;

  section.append(type, title, status);

  const overview = document.createElement("section");

  overview.className = "trace-inspector-section";

  const heading = document.createElement("h4");

  heading.className = "trace-inspector-section-title";

  heading.textContent = "Execution overview";

  overview.append(
    heading,
    createInspectorField("Span ID", span.spanId),
    createInspectorField("Parent span", span.parentSpanId),
    createInspectorField("Agent ID", span.agentId),
    createInspectorField("Job ID", span.jobId),
  );

  inspectorContent.replaceChildren(section, overview);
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

  inspectorToggle.addEventListener("click", toggleSequenceInspector);

  inspectorClose.addEventListener("click", closeSequenceInspector);

  setSequenceInspectorOpen(false);
}
