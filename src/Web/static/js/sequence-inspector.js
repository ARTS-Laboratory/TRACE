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
      .filter((payload) => Array.isArray(payload?.skill_context))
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
