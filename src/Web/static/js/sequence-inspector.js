const inspector = document.getElementById("trace-inspector");

const inspectorToggle = document.getElementById("trace-inspector-toggle");

const inspectorClose = document.getElementById("trace-inspector-close");

const inspectorContent = document.getElementById("trace-inspector-content");

const inspectorEmpty = document.getElementById("trace-inspector-empty");

let inspectorOpen = false;
let initialized = false;

let selectedSpanId = null;
let selectionChangeHandler = null;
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

function createInspectorGrid(...fields) {
  const grid = document.createElement("div");

  grid.className = "trace-inspector-grid";

  grid.append(...fields);

  return grid;
}

function createInspectorMetric(label, value) {
  const metric = document.createElement("div");

  metric.className = "trace-inspector-metric";

  const heading = document.createElement("div");

  heading.className = "trace-inspector-metric-label";

  heading.textContent = label;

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
    ),

    createInspectorField(
      "Ended at",
      formatInspectorTimestamp(execution.endedAt),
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
      ),

      createInspectorMetric(
        "Generation",
        formatInspectorSpeed(speed.generation),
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

  const knownKeys = ["load", "thinking", "generation"];

  const additionalKeys = Object.keys(timing).filter(
    (key) => key !== "model_total" && !knownKeys.includes(key),
  );

  const keys = [...knownKeys, ...additionalKeys];

  const segments = keys.map((key, index) => ({
    label: labels[key] ?? key.replaceAll("_", " "),

    value: timing[key] ?? null,

    color: TIMING_COLORS[index % TIMING_COLORS.length],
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

function createInspectorPayload(value, { plainText = false } = {}) {
  const container = document.createElement("div");

  container.className = "trace-inspector-payload";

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

  let expanded = false;

  toggle.addEventListener("click", () => {
    expanded = !expanded;

    box.classList.toggle("is-expanded", expanded);

    toggle.textContent = expanded ? "Show less" : "Show more";

    toggle.setAttribute("aria-expanded", String(expanded));

    if (expanded) {
      box.setAttribute("tabindex", "0");
    } else {
      box.scrollTop = 0;
      box.removeAttribute("tabindex");
    }
  });
  container.append(box, toggle);

  requestAnimationFrame(() => {
    if (!container.isConnected) return;

    toggle.hidden = box.scrollHeight <= box.clientHeight + 1;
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

function createInspectorRawEvent(label, event) {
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

  field.appendChild(createInspectorPayload(event));

  return field;
}

function renderInspectorRawEvents(metadata) {
  const section = createInspectorSection("Raw events");

  const { start, terminal, related } = metadata.rawEvents;

  section.append(
    createInspectorRawEvent("Start event", start),

    createInspectorRawEvent("Terminal event", terminal),
  );

  if (related.length > 0) {
    section.appendChild(
      createInspectorRawEvent(`Related events (${related.length})`, related),
    );
  }

  return section;
}

function renderInspectorSelection(span) {
  if (!inspectorContent) return;

  const metadata = extractExecutionMetadata(span);

  if (!metadata) {
    if (inspectorEmpty) {
      inspectorContent.replaceChildren(inspectorEmpty);
    }

    return;
  }

  const sections = [renderInspectorHeader(metadata)];

  if (metadata.model) {
    sections.push(
      renderModelContext(metadata),
      renderModelTokens(metadata),
      renderModelSpeed(metadata),
      renderModelTiming(metadata),
      renderModelThinking(metadata),
    );
  }

  if (metadata.tool) {
    sections.push(renderToolArguments(metadata), renderToolResult(metadata));
  }

  if (metadata.model || metadata.tool || metadata.skillContext !== null) {
    sections.push(renderInspectorSkillContext(metadata));
  }

  sections.push(
    renderInspectorTiming(metadata),
    renderInspectorIdentity(metadata),
    renderInspectorRawEvents(metadata),
  );

  inspectorContent.replaceChildren(...sections);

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
