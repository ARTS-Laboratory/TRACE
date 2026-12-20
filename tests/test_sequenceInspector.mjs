import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";

// ============================================================
// Simulated DOM
// ============================================================

class Element {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.parent = null;
    this.listeners = new Map();

    this.style = {};
    this.hidden = false;
    this.inert = false;

    this.scrollTop = 0;
    this.scrollLeft = 0;

    this.scrollHeight = 800;
    this.clientHeight = 240;

    this.offsetWidth = 200;
    this.offsetHeight = 60;

    this._textContent = "";
    this._innerHTML = "";
  }

  setAttribute(key, value) {
    this.attrs.set(key, String(value));
  }

  getAttribute(key) {
    return this.attrs.get(key) ?? null;
  }

  removeAttribute(key) {
    this.attrs.delete(key);
  }

  hasAttribute(key) {
    return this.attrs.has(key);
  }

  get dataset() {
    const attribute = (key) =>
      "data-" + key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

    return new Proxy(
      {},
      {
        get: (_, key) => {
          if (typeof key !== "string") return undefined;

          return this.getAttribute(attribute(key)) ?? undefined;
        },

        set: (_, key, value) => {
          this.setAttribute(attribute(key), value);

          return true;
        },
      },
    );
  }

  get className() {
    return this.getAttribute("class") ?? "";
  }

  set className(value) {
    this.setAttribute("class", value);
  }

  get classList() {
    const values = () => new Set(this.className.split(/\s+/).filter(Boolean));

    const toggle = (name, force) => {
      const classes = values();

      const enabled = force ?? !classes.has(name);

      if (enabled) {
        classes.add(name);
      } else {
        classes.delete(name);
      }

      this.className = [...classes].join(" ");

      return enabled;
    };

    return {
      contains: (name) => values().has(name),

      add: (...names) => {
        names.forEach((name) => toggle(name, true));
      },

      remove: (...names) => {
        names.forEach((name) => toggle(name, false));
      },

      toggle,
    };
  }

  get textContent() {
    return (
      this._textContent +
      this.children.map((child) => child.textContent).join("")
    );
  }

  set textContent(value) {
    this.replaceChildren();

    this._textContent = String(value ?? "");
    this._innerHTML = "";
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this.replaceChildren();

    this._innerHTML = String(value);
    this._textContent = "";
  }

  get childNodes() {
    return this.children;
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }

  get nextElementSibling() {
    if (!this.parent) return null;

    const index = this.parent.children.indexOf(this);

    return this.parent.children[index + 1] ?? null;
  }

  get isConnected() {
    return this === document.body || Boolean(this.parent?.isConnected);
  }

  get tabIndex() {
    const explicit = this.getAttribute("tabindex");

    if (explicit !== null) {
      return Number(explicit);
    }

    return this.tag === "button" ? 0 : -1;
  }

  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }

  remove() {
    if (!this.parent) return;

    if (this.contains(document.activeElement)) {
      document.activeElement = document.body;
    }

    const index = this.parent.children.indexOf(this);

    this.parent.children.splice(index, 1);

    this.parent = null;
  }

  insertBefore(element, reference) {
    if (element === reference) return element;

    element.remove();

    const index =
      reference === null
        ? this.children.length
        : this.children.indexOf(reference);

    assert.ok(index >= 0);

    this.children.splice(index, 0, element);

    element.parent = this;

    return element;
  }

  appendChild(element) {
    return this.insertBefore(element, null);
  }

  append(...elements) {
    elements.forEach((element) => this.appendChild(element));
  }

  prepend(...elements) {
    for (const element of elements.reverse()) {
      this.insertBefore(element, this.firstElementChild);
    }
  }

  after(element) {
    if (!this.parent) return;

    this.parent.insertBefore(element, this.nextElementSibling);
  }

  replaceChildren(...elements) {
    [...this.children].forEach((child) => child.remove());

    this._textContent = "";
    this._innerHTML = "";

    this.append(...elements);
  }

  replaceWith(element) {
    if (!this.parent) return;

    this.parent.insertBefore(element, this);

    this.remove();
  }

  matches(selector) {
    if (selector === ":focus-visible") {
      return document.activeElement === this;
    }

    if (selector === ":hover") {
      return Boolean(this.hovered);
    }

    if (selector === "[inert]") {
      return this.inert;
    }

    if (selector.startsWith(".")) {
      return this.classList.contains(selector.slice(1));
    }

    const attribute = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);

    if (attribute) {
      const [, name, value] = attribute;

      return value === undefined
        ? this.hasAttribute(name)
        : this.getAttribute(name) === value;
    }

    return this.tag === selector;
  }

  closest(selector) {
    if (this.matches(selector)) return this;

    return this.parent?.closest(selector) ?? null;
  }

  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),

      ...child.querySelectorAll(selector),
    ]);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }

    this.listeners.get(type).push(listener);
  }

  emit(type, extra = {}) {
    const event = {
      target: this,

      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},

      ...extra,
    };

    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  click() {
    if (this.hidden || this.closest("[inert]")) {
      return;
    }

    this.emit("click");
  }

  focus() {
    if (!this.isConnected || this.hidden || this.closest("[inert]")) {
      return;
    }

    if (document.activeElement === this) return;

    const previous = document.activeElement;

    document.activeElement = this;

    previous?.emit("blur");

    this.emit("focus");
  }

  getBoundingClientRect() {
    return {
      left: 100,
      right: 200,
      top: 100,
      bottom: 140,

      width: 100,
      height: 40,
    };
  }

  select() {}
}

// ============================================================
// Test environment
// ============================================================

let caseId = 0;

let api;
let nodes;
let saved;

let now;
let frames;

let clipboard;
let clipboardWrites;

let selectionChanges;

const globals = [
  "document",
  "window",
  "navigator",
  "performance",
  "requestAnimationFrame",
  "cancelAnimationFrame",
];

beforeEach(async () => {
  saved = new Map(
    globals.map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );

  now = 1000;

  frames = new Map();

  clipboard = "";
  clipboardWrites = 0;

  selectionChanges = 0;

  let frameId = 0;

  const body = new Element("body");

  nodes = new Map(
    [
      "trace-inspector",
      "trace-inspector-toggle",
      "trace-inspector-close",
      "trace-inspector-content",
      "trace-inspector-empty",
    ].map((id) => [
      id,
      new Element(
        id.endsWith("toggle") || id.endsWith("close") ? "button" : "div",
      ),
    ]),
  );

  const env = {
    document: {
      body,

      activeElement: body,

      getElementById: (id) => nodes.get(id) ?? null,

      createElement: (tag) => new Element(tag),

      createTextNode(text) {
        const node = new Element("#text");

        node.textContent = text;

        return node;
      },

      addEventListener(type, listener) {
        body.addEventListener(type, listener);
      },

      execCommand(command) {
        return command === "copy";
      },
    },

    window: {
      innerWidth: 1920,
      innerHeight: 1080,

      addEventListener() {},

      getSelection: () => null,
    },

    navigator: {
      clipboard: {
        async writeText(text) {
          clipboard = text;

          clipboardWrites++;
        },
      },
    },

    performance: {
      now: () => now,
    },

    requestAnimationFrame(callback) {
      frames.set(++frameId, callback);

      return frameId;
    },

    cancelAnimationFrame(id) {
      frames.delete(id);
    },
  };

  for (const [key, value] of Object.entries(env)) {
    Object.defineProperty(globalThis, key, {
      value,

      configurable: true,
      writable: true,
    });
  }

  body.append(
    nodes.get("trace-inspector-toggle"),

    nodes.get("trace-inspector"),
  );

  nodes.get("trace-inspector").append(
    nodes.get("trace-inspector-close"),

    nodes.get("trace-inspector-content"),
  );

  nodes
    .get("trace-inspector-content")
    .append(nodes.get("trace-inspector-empty"));

  api = await import(
    `../src/Web/static/js/sequence-inspector.js?case=${++caseId}`
  );

  api.initializeSequenceInspector(() => {
    selectionChanges++;
  });
});

afterEach(() => {
  api?.closeSequenceInspector();

  frames.clear();

  for (const [key, descriptor] of saved) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      delete globalThis[key];
    }
  }
});

// ============================================================
// Controlled animation clock
// ============================================================

function tick(ms = 16) {
  now += ms;

  const pending = [...frames.values()];

  frames.clear();

  for (const callback of pending) {
    callback(now);
  }
}

async function flushPromises() {
  await Promise.resolve();

  await Promise.resolve();
}

// ============================================================
// Synthetic execution fixtures
// ============================================================

function makeEvent(id, type, data = {}) {
  return {
    id,

    event_type: type,

    conversation_id: 1,

    assistant_message_id: 101,

    data: {
      ...data,
    },
  };
}

function makeSpan(overrides = {}) {
  return {
    spanId: "span-1",

    spanType: "agent",

    parentSpanId: "job-1",

    jobId: "job-1",

    conversationId: 1,

    assistantMessageId: 101,

    agentId: "glorp-cat-agent",

    agentInvocationId: "agent-1",

    toolCallId: null,

    name: null,

    status: "running",

    startedAt: "2026-12-11T12:00:00.000000+00:00",

    endedAt: null,

    duration: null,

    startEvent: null,

    terminalEvent: null,

    relatedEvents: [],

    ...overrides,
  };
}

function makeModel(overrides = {}) {
  return makeSpan({
    spanId: "model-1",

    spanType: "model_iteration",

    parentSpanId: "agent-1",

    name: "Nemotron",

    modelIteration: 1,

    startEvent: makeEvent(1, "span_started", {
      model_name: "Nemotron",

      model_iteration: 1,
    }),

    ...overrides,
  });
}

function completeModel(span, overrides = {}) {
  return {
    ...span,

    status: "completed",

    endedAt: "2026-12-11T12:00:05.000000+00:00",

    duration: 5,

    terminalEvent: makeEvent(2, "span_completed", {
      model_name: "Nemotron",

      model_iteration: span.modelIteration,

      statistics: {
        model: {
          context_used: 4096,

          context_length: 32768,

          context_usage: 12.5,
        },

        tokens: {
          prompt: 4000,

          generated: 96,

          prompt_processed: 3000,

          cached: 1000,
        },

        speed: {
          prompt: 1000,

          generation: 48,
        },

        timing: {
          load: 0,

          thinking: 1,

          generation: 2,

          model_total: 3,
        },
      },
    }),

    ...overrides,
  };
}

function makeTool(overrides = {}) {
  return makeSpan({
    spanId: "tool-1",

    spanType: "tool_execution",

    parentSpanId: "agent-1",

    name: "get_time",

    toolCallId: "call-1",

    startEvent: makeEvent(3, "tool_started", {
      name: "get_time",

      arguments: {
        timezone: "America/New_York",
      },
    }),

    ...overrides,
  });
}

function completeTool(span, overrides = {}) {
  return {
    ...span,

    status: "completed",

    endedAt: "2026-12-11T12:00:01.000000+00:00",

    duration: 1,

    terminalEvent: makeEvent(4, "tool_finished", {
      name: "get_time",

      result: {
        time: "12:00:01",
      },

      elapsed: 0.8,
    }),

    ...overrides,
  };
}

function withThinking(span, ...blocks) {
  return {
    ...span,

    relatedEvents: [
      ...span.relatedEvents,

      ...blocks.map((text, index) =>
        makeEvent(100 + index, "thinking_block", { text }),
      ),
    ],
  };
}

function withSkillContext(span, skills) {
  return {
    ...span,

    relatedEvents: [
      ...span.relatedEvents,

      makeEvent(200, "model_response_context", {
        model_iteration: span.modelIteration,

        skill_context: skills,
      }),
    ],
  };
}

// ============================================================
// Inspector inspection helpers
// ============================================================

const content = () => nodes.get("trace-inspector-content");

const inspector = () => nodes.get("trace-inspector");

const empty = () => nodes.get("trace-inspector-empty");

const section = (key) =>
  content()
    .querySelectorAll("[data-section-key]")
    .find((element) => element.dataset.sectionKey === key);

const sectionKeys = () =>
  content()
    .querySelectorAll("[data-section-key]")
    .map((element) => element.dataset.sectionKey);

const sectionToggle = (key) =>
  section(key)?.querySelector(".trace-inspector-section-toggle");

const sectionOpen = (key) => section(key)?.classList.contains("is-open");

const payload = (sectionKey, key = "payload") =>
  section(sectionKey)
    ?.querySelectorAll(".trace-inspector-payload")
    .find((element) => element.dataset.payloadKey === key);

const payloadBox = (sectionKey, key = "payload") =>
  payload(sectionKey, key)?.querySelector(".trace-inspector-payload-box");

const payloadToggle = (sectionKey, key = "payload") =>
  payload(sectionKey, key)?.querySelector(".trace-inspector-payload-toggle");

const payloadCopy = (sectionKey, key = "payload") =>
  payload(sectionKey, key)?.querySelector(".trace-inspector-copy");

const tooltip = () =>
  document.body
    .querySelectorAll("div")
    .find((element) => element.id === "trace-inspector-tooltip");

function select(span) {
  api.selectInspectorSpan(span);

  tick();
}

function refresh(span) {
  const updated = api.refreshInspectorSpan(span);

  tick();

  return updated;
}

function expandSection(key) {
  if (!sectionOpen(key)) {
    sectionToggle(key)?.click();
  }

  tick();
}

function collapseSection(key) {
  if (sectionOpen(key)) {
    sectionToggle(key)?.click();
  }

  tick();
}

// ============================================================
// A. Test environment verification
// ============================================================

test("Inspector initializes closed", () => {
  assert.equal(api.isSequenceInspectorOpen(), false);

  assert.equal(api.getSelectedSpanId(), null);

  assert.equal(inspector().inert, true);
});

test("Empty inspector is initially displayed", () => {
  assert.equal(content().firstElementChild, empty());
});

test("Selecting an execution opens inspector", () => {
  select(makeModel());

  assert.equal(api.isSequenceInspectorOpen(), true);

  assert.equal(api.getSelectedSpanId(), "model-1");

  assert.equal(inspector().inert, false);
});

test("Model sections can be rendered", () => {
  select(makeModel());

  assert.ok(section("header"));

  assert.ok(section("model-context"));

  assert.ok(section("model-tokens"));

  assert.ok(section("model-thinking"));

  assert.ok(section("raw-events"));
});

test("Tool sections can be rendered", () => {
  select(makeTool());

  assert.ok(section("header"));

  assert.ok(section("tool-arguments"));

  assert.ok(section("tool-result"));

  assert.equal(section("model-context"), undefined);
});

test("Closing inspector clears rendered sections", () => {
  select(makeModel());

  api.closeSequenceInspector();

  assert.equal(api.getSelectedSpanId(), null);

  assert.equal(sectionKeys().length, 0);

  assert.equal(content().firstElementChild, empty());
});

test("Selection callback is invoked", () => {
  select(makeModel());

  assert.equal(selectionChanges, 1);

  api.closeSequenceInspector();

  assert.equal(selectionChanges, 2);
});

test("Inspector initialization is idempotent", () => {
  api.initializeSequenceInspector();

  api.initializeSequenceInspector();

  const tooltips = document.body
    .querySelectorAll("div")
    .filter((element) => element.id === "trace-inspector-tooltip");

  assert.equal(tooltips.length, 1);
});

// ============================================================
// B. Execution metadata extraction
// ============================================================

test("Metadata rejects missing span identities", () => {
  for (const span of [undefined, null, {}, { spanId: null }, { spanId: "" }]) {
    assert.equal(api.extractExecutionMetadata(span), null);
  }
});

test("Metadata preserves every execution identity", () => {
  const span = makeTool();
  assert.deepEqual(api.extractExecutionMetadata(span).identity, {
    spanId: "tool-1",
    parentSpanId: "agent-1",
    jobId: "job-1",
    agentId: "glorp-cat-agent",
    agentInvocationId: "agent-1",
    conversationId: 1,
    assistantMessageId: 101,
    toolCallId: "call-1",
  });
});

test("Metadata preserves execution details and terminal statuses", () => {
  for (const status of [
    "running",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
  ]) {
    const span = makeSpan({
      name: "Main agent",
      status,
      endedAt: "2026-12-11T12:00:05.000000+00:00",
      duration: 5,
    });
    assert.deepEqual(api.extractExecutionMetadata(span).execution, {
      type: "agent",
      name: "Main agent",
      status,
      startedAt: "2026-12-11T12:00:00.000000+00:00",
      endedAt: "2026-12-11T12:00:05.000000+00:00",
      duration: 5,
    });
  }
});

test("Missing optional metadata has explicit unavailable values", () => {
  const metadata = api.extractExecutionMetadata({
    spanId: "minimal",
    spanType: "agent",
    status: "running",
  });
  assert.deepEqual(metadata, {
    identity: {
      spanId: "minimal",
      parentSpanId: null,
      jobId: null,
      agentId: null,
      agentInvocationId: null,
      conversationId: null,
      assistantMessageId: null,
      toolCallId: null,
    },
    execution: {
      type: "agent",
      name: null,
      status: "running",
      startedAt: null,
      endedAt: null,
      duration: null,
    },
    model: null,
    tool: null,
    skillContext: null,
    rawEvents: { start: null, terminal: null, related: [] },
  });
});

test("Zero execution duration is preserved", () => {
  const span = makeSpan({ duration: 0 });
  assert.equal(api.extractExecutionMetadata(span).execution.duration, 0);
});

test("Object and JSON event payloads produce equivalent metadata", () => {
  const span = withSkillContext(
    withThinking(completeModel(makeModel()), "Reasoning"),
    [],
  );
  const expected = api.extractExecutionMetadata(span);
  for (const field of ["data", "data_json"]) {
    const encode = (event) => {
      const { data, ...rest } = event;
      return { ...rest, [field]: JSON.stringify(data) };
    };
    const actual = api.extractExecutionMetadata({
      ...span,
      startEvent: encode(span.startEvent),
      terminalEvent: encode(span.terminalEvent),
      relatedEvents: span.relatedEvents.map(encode),
    });
    const { rawEvents: expectedRaw, ...expectedFields } = expected;
    const { rawEvents: actualRaw, ...actualFields } = actual;
    assert.deepEqual(actualFields, expectedFields);
    assert.equal(typeof actualRaw.start[field], "string");
  }
});

test("Persisted data_json takes precedence over data", () => {
  const span = makeTool({
    startEvent: {
      data: { name: "fallback" },
      data_json: JSON.stringify({ name: "persisted", arguments: { limit: 3 } }),
    },
  });
  assert.deepEqual(api.extractExecutionMetadata(span).tool, {
    name: "persisted",
    arguments: { limit: 3 },
    result: null,
    elapsed: null,
  });
  span.startEvent.data_json = null;
  assert.equal(api.extractExecutionMetadata(span).tool.name, "fallback");
});

test("Malformed and nonobject payloads are safely unavailable", () => {
  for (const value of [
    undefined,
    null,
    "{",
    "null",
    "[]",
    "42",
    '"text"',
    "false",
    [],
    42,
    false,
  ]) {
    const span = makeTool({
      name: "fallback",
      startEvent: { data: value },
      terminalEvent: { data_json: value },
    });
    assert.deepEqual(api.extractExecutionMetadata(span).tool, {
      name: "fallback",
      arguments: null,
      result: null,
      elapsed: null,
    });
  }
});

test("Raw events retain original payloads and recorded ordering", () => {
  const span = withThinking(completeModel(makeModel()), "First", "Second");
  span.relatedEvents[0].id = 900;
  span.relatedEvents[1].id = 100;
  const metadata = api.extractExecutionMetadata(span);
  assert.deepEqual(metadata.rawEvents, {
    start: span.startEvent,
    terminal: span.terminalEvent,
    related: span.relatedEvents,
  });
  assert.notEqual(metadata.rawEvents.start, span.startEvent);
  assert.notEqual(metadata.rawEvents.terminal, span.terminalEvent);
  assert.notEqual(metadata.rawEvents.related, span.relatedEvents);
});

test("Metadata extraction and nested mutations leave source spans intact", () => {
  const spans = [
    withSkillContext(withThinking(completeModel(makeModel()), "Reasoning"), [
      { name: "search" },
    ]),
    completeTool(makeTool()),
  ];
  for (const span of spans) {
    const original = structuredClone(span);
    const metadata = api.extractExecutionMetadata(span);
    assert.deepEqual(span, original);
    metadata.identity.spanId = "changed";
    metadata.execution.status = "changed";
    metadata.rawEvents.start.data.changed = true;
    metadata.rawEvents.terminal.data.changed = true;
    metadata.rawEvents.related.push(
      makeEvent(999, "thinking_block", { text: "Changed" }),
    );
    if (metadata.model) {
      metadata.model.context.context_used = -1;
      metadata.model.tokens.prompt = -1;
      metadata.model.speed.prompt = -1;
      metadata.model.timing.load = -1;
      metadata.model.thinkingBlocks.push("Changed");
      metadata.skillContext[0].name = "changed";
    } else {
      metadata.tool.arguments.timezone = "changed";
      metadata.tool.result.time = "changed";
    }
    assert.deepEqual(span, original);
    const fresh = api.extractExecutionMetadata(span);
    span.startEvent.data.changed = true;
    assert.equal(fresh.rawEvents.start.data.changed, undefined);
  }
});

// ============================================================
// C. Model statistics
// ============================================================

test("Model name uses terminal, start, then span precedence", () => {
  const span = completeModel(makeModel({ name: "Span model" }));

  span.startEvent.data.model_name = "Start model";
  span.terminalEvent.data.model_name = "Terminal model";

  for (const expected of [
    "Terminal model",
    "Start model",
    "Span model",
    null,
  ]) {
    assert.equal(api.extractExecutionMetadata(span).model.name, expected);

    if (expected === "Terminal model") {
      delete span.terminalEvent.data.model_name;
    }

    if (expected === "Start model") {
      delete span.startEvent.data.model_name;
    }

    if (expected === "Span model") {
      delete span.name;
    }
  }
});

test("Model iteration uses span, start, then terminal precedence", () => {
  const span = completeModel(makeModel({ modelIteration: 3 }));

  span.startEvent.data.model_iteration = 2;
  span.terminalEvent.data.model_iteration = 1;

  for (const expected of [3, 2, 1, null]) {
    assert.equal(api.extractExecutionMetadata(span).model.iteration, expected);

    if (expected === 3) delete span.modelIteration;
    if (expected === 2) delete span.startEvent.data.model_iteration;
    if (expected === 1) delete span.terminalEvent.data.model_iteration;
  }
});

test("Model context and all token counts are preserved", () => {
  const metadata = api.extractExecutionMetadata(completeModel(makeModel()));

  assert.deepEqual(metadata.model.context, {
    context_used: 4096,
    context_length: 32768,
    context_usage: 12.5,
  });

  assert.deepEqual(metadata.model.tokens, {
    prompt: 4000,
    generated: 96,
    prompt_processed: 3000,
    cached: 1000,
  });

  assert.equal(metadata.tool, null);
});

test("Cache hit rate uses cached divided by prompt including boundaries", () => {
  for (const [cached, prompt, expected] of [
    [1000, 4000, 25],
    [0, 4000, 0],
    [4000, 4000, 100],
    [1, 3, 100 / 3],
  ]) {
    const span = completeModel(makeModel());

    span.terminalEvent.data.statistics.tokens = { cached, prompt };

    const actual = api.extractExecutionMetadata(span).model.cacheHitRate;

    assert.ok(
      Math.abs(actual - expected) < 1e-10,
      `${cached}/${prompt}: ${actual}`,
    );
  }
});

test("Invalid or missing cache statistics produce unavailable rates", () => {
  const invalid = [
    undefined,
    null,
    {},
    { prompt: 100 },
    { cached: 0 },
    { prompt: 0, cached: 0 },
    { prompt: -1, cached: 0 },
    { prompt: 100, cached: -1 },
    { prompt: 100, cached: 101 },
  ];

  for (const value of [null, "100", false, NaN, Infinity, -Infinity]) {
    invalid.push({ prompt: value, cached: 0 }, { prompt: 100, cached: value });
  }

  for (const tokens of invalid) {
    const span = completeModel(makeModel());

    span.terminalEvent.data.statistics.tokens = tokens;

    assert.equal(api.extractExecutionMetadata(span).model.cacheHitRate, null);
  }
});

test("Model speed and timing preserve all fields including zero load time", () => {
  const metadata = api.extractExecutionMetadata(completeModel(makeModel()));

  assert.deepEqual(metadata.model.speed, {
    prompt: 1000,
    generation: 48,
  });

  assert.deepEqual(metadata.model.timing, {
    load: 0,
    thinking: 1,
    generation: 2,
    model_total: 3,
  });
});

test("Running models have no invented finalized statistics", () => {
  assert.deepEqual(api.extractExecutionMetadata(makeModel()).model, {
    name: "Nemotron",
    iteration: 1,
    context: null,
    tokens: null,
    speed: null,
    timing: null,
    cacheHitRate: null,
    thinkingBlocks: [],
  });
});

test("Completed models tolerate missing or partial statistics", () => {
  for (const statistics of [
    undefined,
    null,
    {},
    { tokens: { generated: 0 } },
  ]) {
    const span = completeModel(makeModel());

    span.terminalEvent.data.statistics = statistics;

    const model = api.extractExecutionMetadata(span).model;

    assert.equal(model.context, null);
    assert.deepEqual(model.tokens, statistics?.tokens ?? null);
    assert.equal(model.speed, null);
    assert.equal(model.timing, null);
    assert.equal(model.cacheHitRate, null);
  }
});

// ============================================================
// D. Tool metadata
// ============================================================

test("Tool name uses start, terminal, then span precedence", () => {
  const span = completeTool(makeTool({ name: "span_tool" }));
  span.startEvent.data.name = "start_tool";
  span.terminalEvent.data.name = "terminal_tool";
  for (const expected of ["start_tool", "terminal_tool", "span_tool", null]) {
    assert.equal(api.extractExecutionMetadata(span).tool.name, expected);
    if (expected === "start_tool") delete span.startEvent.data.name;
    if (expected === "terminal_tool") delete span.terminalEvent.data.name;
    if (expected === "span_tool") delete span.name;
  }
});

test("Completed tool arguments, result, and elapsed time are preserved", () => {
  const metadata = api.extractExecutionMetadata(completeTool(makeTool()));
  assert.deepEqual(metadata.tool, {
    name: "get_time",
    arguments: { timezone: "America/New_York" },
    result: { time: "12:00:01" },
    elapsed: 0.8,
  });
  assert.equal(metadata.execution.duration, 1);
  assert.equal(metadata.execution.status, "completed");
  assert.equal(metadata.model, null);
});

test("Running tools have arguments and no invented result or elapsed time", () => {
  assert.deepEqual(api.extractExecutionMetadata(makeTool()).tool, {
    name: "get_time",
    arguments: { timezone: "America/New_York" },
    result: null,
    elapsed: null,
  });
});

test("Unsuccessful tools preserve terminal outcome and execution status", () => {
  for (const status of ["failed", "cancelled", "interrupted"]) {
    const span = completeTool(makeTool(), {
      status,
      terminalEvent: makeEvent(4, `tool_${status}`, {
        result: { error: status },
        elapsed: 0.2,
      }),
    });
    const metadata = api.extractExecutionMetadata(span);
    assert.equal(metadata.execution.status, status);
    assert.deepEqual(metadata.tool.result, { error: status });
    assert.equal(metadata.tool.elapsed, 0.2);
  }
});

test("Missing tool arguments and results are unavailable", () => {
  const span = completeTool(makeTool(), {
    startEvent: makeEvent(3, "tool_started"),
    terminalEvent: makeEvent(4, "tool_finished"),
  });
  assert.deepEqual(api.extractExecutionMetadata(span).tool, {
    name: "get_time",
    arguments: null,
    result: null,
    elapsed: null,
  });
});

test("Falsy tool results and zero elapsed time remain available", () => {
  for (const result of [false, 0, ""]) {
    const span = completeTool(makeTool());
    span.terminalEvent.data.result = result;
    span.terminalEvent.data.elapsed = 0;
    const metadata = api.extractExecutionMetadata(span);
    assert.equal(metadata.tool.result, result);
    assert.equal(metadata.tool.elapsed, 0);
  }
});

test("Tool skill context uses terminal then start and preserves empty context", () => {
  const span = completeTool(makeTool());
  span.startEvent.data.skill_context = [{ name: "start" }];
  span.terminalEvent.data.skill_context = [{ name: "terminal" }];
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, [
    { name: "terminal" },
  ]);
  span.terminalEvent.data.skill_context = [];
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, []);
  span.terminalEvent.data.skill_context = null;
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, [
    { name: "start" },
  ]);
  delete span.startEvent.data.skill_context;
  assert.equal(api.extractExecutionMetadata(span).skillContext, null);
});

// ============================================================
// E. Thinking blocks and skill context
// ============================================================

test("Models distinguish absent, single, and multiple thinking blocks", () => {
  for (const blocks of [[], ["First"], ["First", "Second"]]) {
    const span = withThinking(makeModel(), ...blocks);
    assert.deepEqual(
      api.extractExecutionMetadata(span).model.thinkingBlocks,
      blocks,
    );
  }
});

test("Thinking follows recorded array order without sorting or deduplication", () => {
  const span = makeModel({
    relatedEvents: [
      makeEvent(30, "thinking_block", { text: "First" }),
      makeEvent(10, "model_response_context", { text: "Not thinking" }),
      makeEvent(20, "thinking_block", { text: "Second" }),
      makeEvent(40, "thinking_block", { text: "First" }),
    ],
  });
  assert.deepEqual(api.extractExecutionMetadata(span).model.thinkingBlocks, [
    "First",
    "Second",
    "First",
  ]);
});

test("Thinking ignores nonstring values while preserving recorded empty strings", () => {
  const span = withThinking(
    makeModel(),
    null,
    undefined,
    0,
    false,
    {},
    [],
    "",
    "Valid",
  );
  span.relatedEvents.push({ event_type: "thinking_block", data_json: "{" });
  assert.deepEqual(api.extractExecutionMetadata(span).model.thinkingBlocks, [
    "",
    "Valid",
  ]);
});

test("Model skill context distinguishes unavailable, empty, and populated values", () => {
  assert.equal(api.extractExecutionMetadata(makeModel()).skillContext, null);
  for (const skills of [null, [], {}, [{ name: "search", source: "local" }]]) {
    assert.deepEqual(
      api.extractExecutionMetadata(withSkillContext(makeModel(), skills))
        .skillContext,
      skills,
    );
  }
});

test("Model skill context uses latest recorded nonnull context event", () => {
  const span = makeModel({
    relatedEvents: [
      makeEvent(30, "model_response_context", {
        skill_context: [{ name: "old" }],
      }),
      makeEvent(10, "model_response_context", {
        skill_context: [{ name: "latest" }],
      }),
      makeEvent(40, "thinking_block", {
        skill_context: [{ name: "unrelated" }],
      }),
      makeEvent(50, "model_response_context", { skill_context: null }),
      makeEvent(60, "model_response_context"),
      { event_type: "model_response_context", data_json: "{" },
    ],
  });
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, [
    { name: "latest" },
  ]);
  assert.deepEqual(
    api.extractExecutionMetadata(withSkillContext(span, [])).skillContext,
    [],
  );
});

test("Agent skill context uses terminal then start and preserves empty context", () => {
  const span = makeSpan({
    startEvent: makeEvent(1, "span_started", {
      skill_context: [{ name: "start" }],
    }),
    terminalEvent: makeEvent(2, "span_completed", {
      skill_context: [{ name: "terminal" }],
    }),
  });
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, [
    { name: "terminal" },
  ]);
  span.terminalEvent.data.skill_context = {};
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, {});
  span.terminalEvent.data.skill_context = null;
  assert.deepEqual(api.extractExecutionMetadata(span).skillContext, [
    { name: "start" },
  ]);
  delete span.startEvent.data.skill_context;
  assert.equal(api.extractExecutionMetadata(span).skillContext, null);
});

// ============================================================
// F. Inspector rendering and selection
// ============================================================

test("Completed models render ordered sections and their execution header", () => {
  select(completeModel(makeModel()));

  assert.deepEqual(sectionKeys(), [
    "header",
    "model-context",
    "model-tokens",
    "model-speed",
    "model-timing",
    "model-thinking",
    "skill-context",
    "execution-timing",
    "execution-identity",
    "raw-events",
  ]);
  assert.equal(
    section("header").querySelector(".trace-inspector-type").textContent,
    "Model iteration",
  );
  assert.equal(
    section("header").querySelector("h3").textContent,
    "Inference 1",
  );
  assert.equal(
    section("header").querySelector(".trace-inspector-model-name").textContent,
    "Nemotron",
  );
  assert.equal(sectionToggle("header"), null);
  assert.equal(content().contains(empty()), false);
});

test("Completed tools render ordered sections and their tool title", () => {
  select(completeTool(makeTool()));

  assert.deepEqual(sectionKeys(), [
    "header",
    "tool-arguments",
    "tool-result",
    "skill-context",
    "execution-timing",
    "execution-identity",
    "raw-events",
  ]);
  assert.equal(
    section("header").querySelector(".trace-inspector-type").textContent,
    "Tool execution",
  );
  assert.equal(section("header").querySelector("h3").textContent, "get_time");
  assert.equal(
    section("header").querySelector(".trace-inspector-model-name"),
    null,
  );
});

test("Agents show shared sections and add skill context only when recorded", () => {
  select(makeSpan());
  assert.deepEqual(sectionKeys(), [
    "header",
    "execution-timing",
    "execution-identity",
    "raw-events",
  ]);
  assert.equal(section("header").querySelector("h3").textContent, "GlorpCat");

  select(
    makeSpan({
      name: "Research agent",
      startEvent: makeEvent(1, "span_started", { skill_context: [] }),
    }),
  );
  assert.equal(
    section("header").querySelector("h3").textContent,
    "Research agent",
  );
  assert.equal(
    section("skill-context").querySelector(".trace-inspector-note").textContent,
    "No active skills recorded.",
  );
});

test("Switching execution types removes stale content and selects the new span", () => {
  select(withThinking(completeModel(makeModel()), "Previous reasoning"));
  const previousHeader = section("header");

  select(completeTool(makeTool()));
  assert.equal(api.getSelectedSpanId(), "tool-1");
  assert.equal(previousHeader.isConnected, false);
  assert.equal(section("model-thinking"), undefined);
  assert.equal(content().textContent.includes("Previous reasoning"), false);
  assert.equal(
    payloadBox("tool-result").textContent,
    JSON.stringify({ time: "12:00:01" }, null, 2),
  );

  select(makeModel({ spanId: "model-2", modelIteration: 2 }));
  assert.equal(api.getSelectedSpanId(), "model-2");
  assert.equal(section("tool-result"), undefined);
  assert.equal(
    section("header").querySelector("h3").textContent,
    "Inference 2",
  );
  assert.equal(
    content().querySelectorAll(".trace-inspector-section-controls").length,
    1,
  );
});

test("Execution status badges preserve every supported state", () => {
  for (const status of [
    "running",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
  ]) {
    select(makeSpan({ status }));
    const badge = section("header").querySelector(".trace-inspector-status");
    assert.equal(badge.textContent, status);
    assert.equal(badge.dataset.status, status);
  }
});

test("Context rendering shows capacity, remaining tokens, and an accessible percentage", () => {
  select(completeModel(makeModel()));
  const context = section("model-context");

  assert.equal(
    context.querySelector(".trace-inspector-chart-percentage").textContent,
    "12.50%",
  );
  assert.equal(
    context.querySelector(".trace-inspector-chart-counts").textContent,
    "4,096 / 32,768",
  );
  assert.equal(
    context.querySelector(".trace-inspector-note").textContent,
    "28,672 tokens remaining",
  );
  const bar = context.querySelector(".trace-inspector-chart-bar");
  assert.equal(bar.getAttribute("role"), "progressbar");
  assert.equal(bar.getAttribute("aria-valuenow"), "12.5");
  assert.equal(
    bar.querySelector(".trace-inspector-chart-segment").style.width,
    "12.5%",
  );
});

test("Token rendering shows formatted counts and cached versus uncached proportions", () => {
  select(completeModel(makeModel()));
  const tokens = section("model-tokens");

  assert.deepEqual(
    tokens
      .querySelectorAll(".trace-inspector-metric-value")
      .map((e) => e.textContent),
    ["4,000", "96", "3,000", "1,000"],
  );
  assert.equal(
    tokens.querySelector(".trace-inspector-cache-percentage").textContent,
    "25.00%",
  );
  const bar = tokens.querySelector(".trace-inspector-chart-bar");
  assert.equal(
    bar.getAttribute("aria-label"),
    "Prompt cache breakdown. Cached: 25.00%, Uncached: 75.00%",
  );
  assert.deepEqual(
    bar
      .querySelectorAll(".trace-inspector-chart-segment")
      .map((e) => e.style.width),
    ["25%", "75%"],
  );
});

test("Invalid cache statistics show unavailable text and no proportional chart", () => {
  const span = completeModel(makeModel());
  span.terminalEvent.data.statistics.tokens.cached = 5000;
  select(span);

  const tokens = section("model-tokens");
  assert.equal(
    tokens.querySelector(".trace-inspector-cache-percentage").textContent,
    "—",
  );
  assert.equal(tokens.querySelector(".trace-inspector-chart-bar"), null);
  assert.equal(
    tokens.querySelector(".trace-inspector-note").textContent,
    "Prompt cache statistics are unavailable.",
  );
});

test("Speed and timing render units and preserve zero loading time", () => {
  select(completeModel(makeModel()));

  assert.deepEqual(
    section("model-speed")
      .querySelectorAll(".trace-inspector-metric-value")
      .map((e) => e.textContent),
    ["1,000.00 tok/s", "48.00 tok/s"],
  );
  assert.match(section("model-timing").textContent, /Loading0 ms/);
  assert.match(section("model-timing").textContent, /Thinking1\.000 s/);
  assert.match(section("model-timing").textContent, /Generation2\.000 s/);
  assert.match(section("model-timing").textContent, /Model total3\.000 s/);
});

test("Running model sections explain unavailable statistics and thinking", () => {
  select(makeModel());

  for (const [key, message] of [
    ["model-context", "Context statistics are unavailable."],
    ["model-tokens", "Token statistics are unavailable."],
    ["model-speed", "Inference speed statistics are unavailable."],
    ["model-timing", "Model timing statistics are unavailable."],
    ["model-thinking", "No thinking blocks recorded."],
  ]) {
    assert.equal(
      section(key).querySelector(".trace-inspector-note").textContent,
      message,
    );
    assert.equal(
      section(key).querySelector(".trace-inspector-chart-bar"),
      null,
    );
  }
});

test("Tool results distinguish waiting, missing, and valid falsy payloads", () => {
  select(makeTool());
  assert.equal(
    section("tool-result").querySelector(".trace-inspector-note").textContent,
    "Waiting for tool result.",
  );

  select(
    completeTool(makeTool(), { terminalEvent: makeEvent(4, "tool_finished") }),
  );
  assert.equal(
    section("tool-result").querySelector(".trace-inspector-note").textContent,
    "No tool result recorded.",
  );

  for (const result of [false, 0, ""]) {
    select(
      completeTool(makeTool(), {
        terminalEvent: makeEvent(4, "tool_finished", { result }),
      }),
    );
    assert.equal(
      payloadBox("tool-result").textContent,
      JSON.stringify(result, null, 2),
    );
    assert.equal(
      section("tool-result").querySelector(".trace-inspector-note"),
      null,
    );
  }
});

test("Structured arguments retain JSON formatting and render markup as text", () => {
  const args = {
    text: '<img src="x" onerror="alert(1)">',
    count: 2,
    enabled: false,
    missing: null,
  };
  select(
    makeTool({ startEvent: makeEvent(3, "tool_started", { arguments: args }) }),
  );
  const box = payloadBox("tool-arguments");

  assert.equal(box.textContent, JSON.stringify(args, null, 2));
  assert.equal(box.querySelector("img"), null);
  assert.equal(box.querySelectorAll(".trace-json-key").length, 4);
  assert.equal(
    box.querySelector(".trace-json-string").textContent,
    JSON.stringify(args.text),
  );
  assert.equal(box.querySelector(".trace-json-number").textContent, "2");
  assert.equal(box.querySelector(".trace-json-boolean").textContent, "false");
  assert.equal(box.querySelector(".trace-json-null").textContent, "null");
});

test("Thinking blocks render literal text with distinct ordered payloads", () => {
  const blocks = ["<strong>First</strong>\nNext line", "Second"];
  select(withThinking(makeModel(), ...blocks));

  assert.deepEqual(
    section("model-thinking")
      .querySelectorAll(".trace-inspector-thinking-label")
      .map((e) => e.textContent),
    ["Thinking block 1", "Thinking block 2"],
  );
  blocks.forEach((text, index) => {
    const box = payloadBox("model-thinking", `thinking-${index}`);
    assert.equal(box.textContent, text);
    assert.equal(box.querySelector("strong"), null);
  });

  select(withThinking(makeModel(), "Single block"));
  assert.equal(
    section("model-thinking").querySelector(".trace-inspector-thinking-label"),
    null,
  );
  assert.equal(
    payloadBox("model-thinking", "thinking-0").textContent,
    "Single block",
  );
});

test("Skill context rendering distinguishes unavailable, empty, and populated context", () => {
  select(makeModel());
  assert.equal(
    section("skill-context").querySelector(".trace-inspector-note").textContent,
    "Skill context is unavailable.",
  );

  select(withSkillContext(makeModel(), []));
  assert.equal(
    section("skill-context").querySelector(".trace-inspector-note").textContent,
    "No active skills recorded.",
  );
  assert.equal(payload("skill-context"), undefined);

  for (const skills of [
    [{ name: "search" }],
    [{ name: "search" }, { name: "read" }],
  ]) {
    select(withSkillContext(makeModel(), skills));
    assert.equal(
      section("skill-context").querySelector(".trace-inspector-skill-summary")
        .textContent,
      `${skills.length} recorded skill ${skills.length === 1 ? "entry" : "entries"}`,
    );
    assert.equal(
      payloadBox("skill-context").textContent,
      JSON.stringify(skills, null, 2),
    );
  }
});

test("Raw events render complete start, terminal, and related event payloads", () => {
  const span = withThinking(completeModel(makeModel()), "Reasoning");
  select(span);

  for (const [key, event] of [
    ["start", span.startEvent],
    ["terminal", span.terminalEvent],
    ["related", span.relatedEvents],
  ]) {
    assert.equal(
      payloadBox("raw-events", key).textContent,
      JSON.stringify(event, null, 2),
    );
  }

  select(makeSpan());
  assert.equal(payload("raw-events", "related"), undefined);
  assert.deepEqual(
    section("raw-events")
      .querySelectorAll(".trace-inspector-note")
      .map((e) => e.textContent),
    ["Event not recorded.", "Event not recorded."],
  );
});

test("Execution identity omits absent fields and timing formats recorded timestamps", () => {
  select({ spanId: "minimal", spanType: "agent", status: "running" });
  assert.deepEqual(
    section("execution-identity")
      .querySelectorAll(".trace-inspector-value")
      .map((e) => e.textContent),
    ["minimal"],
  );
  assert.deepEqual(
    section("execution-timing")
      .querySelectorAll(".trace-inspector-value")
      .map((e) => e.textContent),
    ["—", "—"],
  );

  select(completeTool(makeTool()));
  assert.deepEqual(
    section("execution-identity")
      .querySelectorAll(".trace-inspector-value")
      .map((e) => e.textContent),
    [
      "tool-1",
      "agent-1",
      "glorp-cat-agent",
      "agent-1",
      "job-1",
      "1",
      "101",
      "call-1",
    ],
  );
  assert.deepEqual(
    section("execution-timing")
      .querySelectorAll(".trace-inspector-value")
      .map((e) => e.textContent),
    ["2026-12-11 12:00:00.000000 UTC", "2026-12-11 12:00:01.000000 UTC"],
  );
});

// ============================================================
// G. Collapsible section interactions
// ============================================================

test("Section defaults expose matching expansion and accessibility states", () => {
  select(completeModel(makeModel()));

  const open = new Set([
    "model-context",
    "model-tokens",
    "model-speed",
    "model-timing",
  ]);
  const bodies = new Set();

  for (const key of sectionKeys().filter((key) => key !== "header")) {
    const body = section(key).querySelector(".trace-inspector-section-body");
    const expected = open.has(key);

    assert.equal(sectionOpen(key), expected, key);
    assert.equal(
      sectionToggle(key).getAttribute("aria-expanded"),
      String(expected),
    );
    assert.equal(body.inert, !expected);
    assert.equal(body.getAttribute("aria-hidden"), String(!expected));
    assert.equal(sectionToggle(key).getAttribute("aria-controls"), body.id);
    assert.ok(body.id);
    assert.equal(bodies.has(body.id), false);

    bodies.add(body.id);
  }
});

test("Section toggles change only their section and retain execution selection", () => {
  select(completeTool(makeTool()));
  const changes = selectionChanges;
  const body = section("tool-arguments").querySelector(
    ".trace-inspector-section-body",
  );

  sectionToggle("tool-arguments").click();
  assert.equal(sectionOpen("tool-arguments"), false);
  assert.equal(
    sectionToggle("tool-arguments").getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(body.inert, true);
  assert.equal(sectionOpen("tool-result"), true);

  sectionToggle("tool-arguments").click();
  assert.equal(sectionOpen("tool-arguments"), true);
  assert.equal(
    sectionToggle("tool-arguments").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(body.inert, false);
  assert.equal(api.getSelectedSpanId(), "tool-1");
  assert.equal(selectionChanges, changes);
});

test("Expand all and Collapse all update every detail section", () => {
  select(completeModel(makeModel()));
  const toolbar = content().querySelector(".trace-inspector-section-controls");
  const buttons = toolbar.querySelectorAll("button");
  const header = section("header");

  for (const [label, expected] of [
    ["Expand all", true],
    ["Collapse all", false],
  ]) {
    buttons.find((button) => button.textContent === label).click();

    for (const key of sectionKeys().filter((key) => key !== "header")) {
      const body = section(key).querySelector(".trace-inspector-section-body");

      assert.equal(sectionOpen(key), expected, key);
      assert.equal(
        sectionToggle(key).getAttribute("aria-expanded"),
        String(expected),
      );
      assert.equal(body.inert, !expected);
      assert.equal(body.getAttribute("aria-hidden"), String(!expected));
    }

    assert.equal(section("header"), header);
    assert.equal(sectionToggle("header"), null);
  }
});

test("Collapsing a section returns focus from its payload to its toggle", () => {
  select(makeTool());
  const copy = payloadCopy("tool-arguments");

  copy.focus();
  assert.equal(document.activeElement, copy);

  collapseSection("tool-arguments");
  assert.equal(document.activeElement, sectionToggle("tool-arguments"));
});

test("Section choices persist across executions in the same response", () => {
  select(makeModel());
  collapseSection("model-context");
  expandSection("raw-events");

  select(makeTool());
  assert.equal(sectionOpen("raw-events"), true);

  select(makeModel({ spanId: "model-2", modelIteration: 2 }));
  assert.equal(sectionOpen("model-context"), false);
  assert.equal(sectionOpen("raw-events"), true);
  assert.equal(sectionOpen("model-tokens"), true);
});

// ============================================================
// H. Payload expansion controls
// ============================================================

test("Payload expansion is offered only when content overflows its preview", () => {
  for (const [height, expectedHidden] of [
    [240, true],
    [241, true],
    [242, false],
  ]) {
    api.selectInspectorSpan(makeTool());

    const box = payloadBox("tool-arguments");
    box.clientHeight = 240;
    box.scrollHeight = height;

    tick();
    assert.equal(
      payloadToggle("tool-arguments").hidden,
      expectedHidden,
      String(height),
    );
  }
});

test("Payload expansion and collapse update labels, focusability, and scroll", () => {
  select(makeTool());
  const box = payloadBox("tool-arguments");
  const toggle = payloadToggle("tool-arguments");
  const original = box.textContent;

  assert.equal(toggle.textContent, "Show more");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(box.hasAttribute("tabindex"), false);

  toggle.click();
  assert.equal(box.classList.contains("is-expanded"), true);
  assert.equal(toggle.textContent, "Show less");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(box.getAttribute("tabindex"), "0");

  box.scrollTop = 120;

  toggle.click();
  assert.equal(box.classList.contains("is-expanded"), false);
  assert.equal(toggle.textContent, "Show more");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(box.hasAttribute("tabindex"), false);
  assert.equal(box.scrollTop, 0);
  assert.equal(box.textContent, original);
});

test("Tool argument and result payloads expand independently", () => {
  select(completeTool(makeTool()));

  payloadToggle("tool-arguments").click();
  assert.equal(
    payloadBox("tool-arguments").classList.contains("is-expanded"),
    true,
  );
  assert.equal(
    payloadBox("tool-result").classList.contains("is-expanded"),
    false,
  );

  payloadToggle("tool-result").click();
  payloadToggle("tool-arguments").click();
  assert.equal(
    payloadBox("tool-arguments").classList.contains("is-expanded"),
    false,
  );
  assert.equal(
    payloadBox("tool-result").classList.contains("is-expanded"),
    true,
  );
});

// ============================================================
// I. Clipboard interactions
// ============================================================

test("Copying a collapsed payload copies complete JSON and announces success", async () => {
  const span = completeTool(makeTool(), {
    terminalEvent: makeEvent(4, "tool_finished", {
      result: { text: "Long result\n".repeat(100) },
    }),
  });

  select(span);
  const copy = payloadCopy("tool-result");

  copy.click();
  await flushPromises();

  assert.equal(
    clipboard,
    JSON.stringify(span.terminalEvent.data.result, null, 2),
  );
  assert.equal(clipboardWrites, 1);
  assert.equal(copy.classList.contains("trace-copy-success"), true);
  assert.equal(copy.getAttribute("aria-label"), "Copied");
  assert.equal(
    payloadBox("tool-result").classList.contains("is-expanded"),
    false,
  );

  const announcement = payload("tool-result").querySelector(
    ".trace-inspector-copy-announcement",
  );

  assert.equal(announcement.getAttribute("role"), "status");
  assert.equal(announcement.getAttribute("aria-live"), "polite");
  assert.equal(announcement.textContent, "Copied to clipboard.");
});

test("Thinking payload copies preserve literal text and line breaks", async () => {
  const text = "<strong>Reasoning</strong>\nSecond line";

  select(withThinking(makeModel(), text));
  expandSection("model-thinking");

  payloadCopy("model-thinking", "thinking-0").click();
  await flushPromises();

  assert.equal(clipboard, text);
});

test("Timestamp copy controls use the recorded timestamp rather than display formatting", async () => {
  const span = completeTool(makeTool());

  select(span);
  expandSection("execution-timing");

  const copy = section("execution-timing")
    .querySelectorAll(".trace-inspector-copy")
    .find((button) => button.getAttribute("aria-label") === "Copy Started at");

  assert.ok(copy);

  copy.click();
  await flushPromises();

  assert.equal(clipboard, span.startedAt);
});

test("Clipboard fallback copies the full payload and restores focus", async () => {
  for (const unavailable of [true, false]) {
    navigator.clipboard = unavailable
      ? undefined
      : {
          async writeText() {
            throw new Error("Permission denied");
          },
        };

    select(makeTool());
    const copy = payloadCopy("tool-arguments");
    copy.focus();

    let fallbackText;
    let calls = 0;

    document.execCommand = (command) => {
      calls++;

      assert.equal(command, "copy");
      assert.equal(document.activeElement.tag, "textarea");

      fallbackText = document.activeElement.value;
      return true;
    };

    copy.click();
    await flushPromises();

    assert.equal(calls, 1);
    assert.equal(
      fallbackText,
      JSON.stringify({ timezone: "America/New_York" }, null, 2),
    );
    assert.equal(document.activeElement, copy);
    assert.equal(document.body.querySelector("textarea"), null);
    assert.equal(copy.getAttribute("aria-label"), "Copied");
  }
});

test("Clipboard failures announce an error and clean up the fallback", async () => {
  navigator.clipboard.writeText = async () => {
    throw new Error("Permission denied");
  };

  for (const throws of [false, true]) {
    select(makeTool());
    const copy = payloadCopy("tool-arguments");
    copy.focus();

    document.execCommand = () => {
      if (throws) throw new Error("Copy unavailable");
      return false;
    };

    copy.click();
    await flushPromises();

    assert.equal(copy.classList.contains("trace-copy-error"), true);
    assert.equal(copy.classList.contains("trace-copy-success"), false);
    assert.equal(copy.getAttribute("aria-label"), "Copy failed");
    assert.equal(
      payload("tool-arguments").querySelector(
        ".trace-inspector-copy-announcement",
      ).textContent,
      "Copy failed.",
    );
    assert.equal(document.activeElement, copy);
    assert.equal(document.body.querySelector("textarea"), null);
  }
});

test("Repeated copy clicks share one pending clipboard operation", async () => {
  select(makeTool());

  let finish;
  let calls = 0;

  navigator.clipboard.writeText = () => {
    calls++;

    return new Promise((resolve) => {
      finish = resolve;
    });
  };

  const copy = payloadCopy("tool-arguments");

  copy.click();
  copy.click();
  assert.equal(calls, 1);

  finish();
  await flushPromises();
  assert.equal(copy.getAttribute("aria-label"), "Copied");

  copy.click();
  assert.equal(calls, 2);

  finish();
  await flushPromises();
});

test("Copy success and failure confirmations expire after 1500 ms", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = new Map();
  let timerId = 0;

  globalThis.setTimeout = (callback, delay = 0) => {
    const id = ++timerId;
    timers.set(id, { callback, dueAt: now + delay });
    return id;
  };

  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };

  function advance(ms) {
    tick(ms);

    for (const [id, timer] of [...timers]) {
      if (timers.has(id) && timer.dueAt <= now) {
        timers.delete(id);
        timer.callback();
      }
    }
  }

  try {
    for (const succeeds of [true, false]) {
      select(makeTool());

      navigator.clipboard.writeText = async () => {
        if (!succeeds) throw new Error("Permission denied");
      };

      document.execCommand = () => false;
      const copy = payloadCopy("tool-arguments");

      copy.click();
      await flushPromises();

      const label = succeeds ? "Copied" : "Copy failed";
      assert.equal(copy.getAttribute("aria-label"), label);

      advance(1499);
      assert.equal(copy.getAttribute("aria-label"), label);

      advance(1);
      assert.equal(copy.getAttribute("aria-label"), "Copy complete payload");
      assert.equal(copy.classList.contains("trace-copy-success"), false);
      assert.equal(copy.classList.contains("trace-copy-error"), false);
      assert.equal(
        payload("tool-arguments").querySelector(
          ".trace-inspector-copy-announcement",
        ).textContent,
        "",
      );
    }
  } finally {
    try {
      api.closeSequenceInspector();
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      timers.clear();
    }
  }
});

// ============================================================
// Deterministic timers for live-update and lifecycle tests
// ============================================================

async function withInspectorTimers(run) {
  const originalSet = globalThis.setTimeout;
  const originalClear = globalThis.clearTimeout;
  const timers = new Map();
  let nextId = 0;

  globalThis.setTimeout = (callback, delay = 0, ...args) => {
    const id = ++nextId;
    timers.set(id, {
      due: now + delay,
      callback: () => callback(...args),
    });
    return id;
  };

  globalThis.clearTimeout = (id) => timers.delete(id);

  const clock = {
    pending: () => timers.size,

    advance(ms) {
      const target = now + ms;

      while (true) {
        const next = [...timers]
          .filter(([, timer]) => timer.due <= target)
          .sort((a, b) => a[1].due - b[1].due)[0];

        if (!next) break;

        const [id, timer] = next;

        tick(Math.max(0, timer.due - now));
        timers.delete(id);
        timer.callback();
      }

      tick(Math.max(0, target - now));
    },
  };

  try {
    return await run(clock);
  } finally {
    try {
      api.closeSequenceInspector();
    } finally {
      globalThis.setTimeout = originalSet;
      globalThis.clearTimeout = originalClear;
      timers.clear();
    }
  }
}

// ============================================================
// J. Selective live updates
// ============================================================

test("Identical refreshes preserve every section and the toolbar", () => {
  const span = completeModel(makeModel());
  select(span);

  const sections = sectionKeys().map((key) => [key, section(key)]);
  const toolbar = content().querySelector(".trace-inspector-section-controls");
  const changes = selectionChanges;

  assert.equal(refresh(structuredClone(span)), false);

  for (const [key, element] of sections) {
    assert.equal(section(key), element);
  }

  assert.equal(
    content().querySelector(".trace-inspector-section-controls"),
    toolbar,
  );
  assert.equal(selectionChanges, changes);
});

test("Refresh ignores absent or different selections and closed inspectors", () => {
  assert.equal(refresh(makeTool()), false);

  const span = makeTool();
  select(span);
  const header = section("header");

  for (const candidate of [null, {}, makeModel()]) {
    assert.equal(refresh(candidate), false);
    assert.equal(section("header"), header);
    assert.equal(api.getSelectedSpanId(), span.spanId);
  }

  api.closeSequenceInspector();

  assert.equal(refresh(completeTool(span)), false);
  assert.equal(api.isSequenceInspectorOpen(), false);
  assert.deepEqual(sectionKeys(), []);
});

test("Tool completion replaces changed sections and retains unchanged sections", () => {
  const span = makeTool();
  select(span);

  const before = new Map(sectionKeys().map((key) => [key, section(key)]));
  const changes = selectionChanges;

  assert.equal(refresh(completeTool(span)), true);

  for (const key of [
    "header",
    "tool-result",
    "execution-timing",
    "raw-events",
  ]) {
    assert.notEqual(section(key), before.get(key), key);
    assert.equal(before.get(key).isConnected, false);
  }

  for (const key of ["tool-arguments", "skill-context", "execution-identity"]) {
    assert.equal(section(key), before.get(key), key);
  }

  assert.equal(
    section("header").querySelector(".trace-inspector-status").textContent,
    "completed",
  );
  assert.equal(
    payloadBox("tool-result").textContent,
    JSON.stringify({ time: "12:00:01" }, null, 2),
  );
  assert.equal(selectionChanges, changes);
});

test("Live terminal updates render failed, cancelled, and interrupted tools", () => {
  for (const status of ["failed", "cancelled", "interrupted"]) {
    const span = makeTool();
    select(span);

    assert.equal(
      refresh(
        completeTool(span, {
          status,
          terminalEvent: makeEvent(4, `tool_${status}`),
        }),
      ),
      true,
    );

    assert.equal(
      section("header").querySelector(".trace-inspector-status").dataset.status,
      status,
    );
    assert.equal(
      section("tool-result").querySelector(".trace-inspector-note").textContent,
      "No tool result recorded.",
    );
  }
});

test("Changing token statistics replaces only tokens and raw events", () => {
  const span = completeModel(makeModel());
  select(span);

  const before = new Map(sectionKeys().map((key) => [key, section(key)]));
  const updated = structuredClone(span);
  updated.terminalEvent.data.statistics.tokens.generated = 200;

  assert.equal(refresh(updated), true);

  for (const [key, element] of before) {
    if (["model-tokens", "raw-events"].includes(key)) {
      assert.notEqual(section(key), element, key);
    } else {
      assert.equal(section(key), element, key);
    }
  }

  assert.equal(
    section("model-tokens").querySelectorAll(".trace-inspector-metric-value")[1]
      .textContent,
    "200",
  );
});

test("Appended thinking blocks update thinking and raw events without rebuilding context", () => {
  const span = withThinking(makeModel(), "First");
  select(span);

  const context = section("model-context");
  const thinking = section("model-thinking");

  assert.equal(refresh(withThinking(span, "Second")), true);
  assert.equal(section("model-context"), context);
  assert.notEqual(section("model-thinking"), thinking);

  assert.equal(payloadBox("model-thinking", "thinking-0").textContent, "First");
  assert.equal(
    payloadBox("model-thinking", "thinking-1").textContent,
    "Second",
  );
});

test("Live agent skill context adds and removes its section in display order", () => {
  const span = makeSpan({
    startEvent: makeEvent(1, "span_started"),
  });
  select(span);

  const header = section("header");
  const updated = structuredClone(span);
  updated.startEvent.data.skill_context = [{ name: "search" }];

  assert.equal(refresh(updated), true);
  assert.deepEqual(sectionKeys(), [
    "header",
    "skill-context",
    "execution-timing",
    "execution-identity",
    "raw-events",
  ]);

  const skills = section("skill-context");

  assert.equal(refresh(span), true);
  assert.equal(section("skill-context"), undefined);
  assert.equal(skills.isConnected, false);
  assert.equal(section("header"), header);
});

test("Rapid sequential refreshes settle on the latest metadata without duplicate sections", () => {
  const span = completeModel(makeModel());
  select(span);

  for (let generated = 100; generated <= 120; generated++) {
    const updated = structuredClone(span);
    updated.terminalEvent.data.statistics.tokens.generated = generated;

    assert.equal(api.refreshInspectorSpan(updated), true);
  }

  tick();

  assert.equal(
    section("model-tokens").querySelectorAll(".trace-inspector-metric-value")[1]
      .textContent,
    "120",
  );
  assert.equal(new Set(sectionKeys()).size, sectionKeys().length);
  assert.equal(
    content().querySelectorAll(".trace-inspector-section-controls").length,
    1,
  );
});

// ============================================================
// K. Interaction state during live updates
// ============================================================

test("Changed sections retain expansion choices and inspector scroll position", () => {
  const span = makeTool();
  select(span);

  collapseSection("tool-result");
  expandSection("raw-events");
  content().scrollTop = 320;

  assert.equal(refresh(completeTool(span)), true);
  assert.equal(sectionOpen("tool-result"), false);
  assert.equal(sectionOpen("raw-events"), true);
  assert.equal(content().scrollTop, 320);
});

test("Replaced payloads retain expansion and clamp scroll to available content", () => {
  for (const [scroll, expected] of [
    [120, 120],
    [1200, 560],
  ]) {
    const span = completeTool(makeTool());
    select(span);

    payloadToggle("tool-result").click();

    const oldBox = payloadBox("tool-result");
    oldBox.scrollHeight = 2000;
    oldBox.scrollTop = scroll;

    const updated = structuredClone(span);
    updated.terminalEvent.data.result = { text: "Updated result" };

    assert.equal(refresh(updated), true);

    const box = payloadBox("tool-result");

    assert.notEqual(box, oldBox);
    assert.equal(box.classList.contains("is-expanded"), true);
    assert.equal(
      payloadToggle("tool-result").getAttribute("aria-expanded"),
      "true",
    );
    assert.equal(box.scrollTop, expected);
  }
});

test("Raw event payload state follows each payload key independently", () => {
  const span = withThinking(completeModel(makeModel()), "First");
  select(span);
  expandSection("raw-events");

  payloadToggle("raw-events", "start").click();
  payloadToggle("raw-events", "related").click();
  payloadBox("raw-events", "start").scrollTop = 30;
  payloadBox("raw-events", "related").scrollTop = 80;

  assert.equal(refresh(withThinking(span, "Second")), true);

  for (const [key, expanded, scroll] of [
    ["start", true, 30],
    ["terminal", false, 0],
    ["related", true, 80],
  ]) {
    assert.equal(
      payloadBox("raw-events", key).classList.contains("is-expanded"),
      expanded,
      key,
    );
    assert.equal(payloadBox("raw-events", key).scrollTop, scroll, key);
  }
});

test("Focus follows matching copy, payload toggle, payload box, and section controls", () => {
  const control = (kind) =>
    ({
      copy: () => payloadCopy("tool-result"),
      toggle: () => payloadToggle("tool-result"),
      box: () => payloadBox("tool-result"),
      section: () => sectionToggle("tool-result"),
    })[kind]();

  for (const kind of ["copy", "toggle", "box", "section"]) {
    const span = completeTool(makeTool());
    select(span);
    payloadToggle("tool-result").click();

    const old = control(kind);
    old.focus();
    assert.equal(document.activeElement, old);

    const updated = structuredClone(span);
    updated.terminalEvent.data.result = { text: "Changed" };

    assert.equal(refresh(updated), true);
    assert.notEqual(control(kind), old);
    assert.equal(document.activeElement, control(kind), kind);
  }
});

test("Focus falls back to the section toggle when the focused payload disappears", () => {
  const span = completeTool(makeTool());
  select(span);
  payloadCopy("tool-result").focus();

  const updated = structuredClone(span);
  delete updated.terminalEvent.data.result;

  assert.equal(refresh(updated), true);
  assert.equal(payload("tool-result"), undefined);
  assert.equal(document.activeElement, sectionToggle("tool-result"));
});

test("Updating another section leaves the active control untouched", () => {
  const span = makeTool();
  select(span);

  const copy = payloadCopy("tool-arguments");
  copy.focus();

  assert.equal(refresh(completeTool(span)), true);
  assert.equal(payloadCopy("tool-arguments"), copy);
  assert.equal(document.activeElement, copy);
});

test("Unchanged copied content retains success or failure until its original expiry", async () => {
  await withInspectorTimers(async (clock) => {
    for (const succeeds of [true, false]) {
      const span = makeTool();
      select(span);
      expandSection("raw-events");

      navigator.clipboard.writeText = async () => {
        if (!succeeds) throw new Error("Denied");
      };
      document.execCommand = () => false;

      const oldCopy = payloadCopy("raw-events", "start");
      oldCopy.click();
      await flushPromises();

      const expires = now + 1500;
      clock.advance(600);

      assert.equal(refresh(completeTool(span)), true);

      const copy = payloadCopy("raw-events", "start");
      const label = succeeds ? "Copied" : "Copy failed";

      assert.notEqual(copy, oldCopy);
      assert.equal(copy.getAttribute("aria-label"), label);
      assert.equal(
        payload("raw-events", "start").querySelector(
          ".trace-inspector-copy-announcement",
        ).textContent,
        "",
      );
      assert.equal(clock.pending(), 1);

      clock.advance(expires - now - 1);
      assert.equal(copy.getAttribute("aria-label"), label);

      clock.advance(1);
      assert.equal(copy.getAttribute("aria-label"), "Copy complete payload");
      assert.equal(clock.pending(), 0);
    }
  });
});

test("Changed copied content loses its confirmation instead of showing stale success", async () => {
  await withInspectorTimers(async (clock) => {
    const span = completeTool(makeTool());
    select(span);

    payloadCopy("tool-result").click();
    await flushPromises();

    const updated = structuredClone(span);
    updated.terminalEvent.data.result = { text: "New output" };

    assert.equal(refresh(updated), true);
    assert.equal(
      payloadCopy("tool-result").getAttribute("aria-label"),
      "Copy complete payload",
    );
    assert.equal(
      payloadCopy("tool-result").classList.contains("trace-copy-success"),
      false,
    );
    assert.equal(clock.pending(), 0);
  });
});

test("A focused visible tooltip follows its control through section replacement", async () => {
  await withInspectorTimers(async (clock) => {
    const span = completeModel(makeModel());
    select(span);

    const old = section("model-context").querySelector(".trace-inspector-info");
    old.focus();
    clock.advance(150);

    assert.equal(tooltip().getAttribute("aria-hidden"), "false");

    const updated = structuredClone(span);
    updated.terminalEvent.data.statistics.model.context_used = 8192;
    updated.terminalEvent.data.statistics.model.context_usage = 25;

    assert.equal(refresh(updated), true);
    clock.advance(150);

    const current = section("model-context").querySelector(
      ".trace-inspector-info",
    );

    assert.notEqual(current, old);
    assert.equal(document.activeElement, current);
    assert.equal(current.getAttribute("aria-describedby"), tooltip().id);
    assert.equal(old.hasAttribute("aria-describedby"), false);
    assert.equal(tooltip().getAttribute("aria-hidden"), "false");
  });
});

test("A hover tooltip is dismissed when replacement has no hover or keyboard focus", async () => {
  await withInspectorTimers(async (clock) => {
    const span = completeModel(makeModel());
    select(span);

    const old = section("model-context").querySelector(".trace-inspector-info");
    old.hovered = true;
    old.emit("pointerenter", { pointerType: "mouse" });
    clock.advance(150);

    assert.equal(tooltip().getAttribute("aria-hidden"), "false");

    const updated = structuredClone(span);
    updated.terminalEvent.data.statistics.model.context_used = 8192;

    assert.equal(refresh(updated), true);
    clock.advance(150);

    assert.equal(tooltip().getAttribute("aria-hidden"), "true");
    assert.equal(old.hasAttribute("aria-describedby"), false);
    assert.equal(clock.pending(), 0);
  });
});

// ============================================================
// L. Lifecycle, cleanup, and response isolation
// ============================================================

test("Response and conversation changes reset section preferences", () => {
  for (const identity of [{ assistantMessageId: 202 }, { conversationId: 2 }]) {
    select(makeModel());
    collapseSection("model-context");
    expandSection("raw-events");

    select(makeModel({ spanId: "other", ...identity }));

    assert.equal(sectionOpen("model-context"), true);
    assert.equal(sectionOpen("raw-events"), false);
  }
});

test("Explicit preference reset works while no execution is selected", () => {
  select(makeModel());
  collapseSection("model-context");
  expandSection("raw-events");

  api.clearInspectorSelection();
  api.resetInspectorSectionPreferences();

  select(makeModel());

  assert.equal(sectionOpen("model-context"), true);
  assert.equal(sectionOpen("raw-events"), false);
});

test("Closing restores focus and accessibility state; reopening starts empty", () => {
  select(makeTool());
  payloadCopy("tool-arguments").focus();
  nodes.get("trace-inspector-close").click();

  assert.equal(document.activeElement, nodes.get("trace-inspector-toggle"));
  assert.equal(api.isSequenceInspectorOpen(), false);
  assert.equal(api.getSelectedSpanId(), null);
  assert.equal(inspector().inert, true);
  assert.equal(inspector().getAttribute("aria-hidden"), "true");
  assert.equal(
    nodes.get("trace-inspector-toggle").getAttribute("aria-expanded"),
    "false",
  );

  nodes.get("trace-inspector-toggle").click();

  assert.equal(api.isSequenceInspectorOpen(), true);
  assert.equal(inspector().inert, false);
  assert.equal(inspector().getAttribute("aria-hidden"), "false");
  assert.equal(
    nodes.get("trace-inspector-toggle").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(api.getSelectedSpanId(), null);
  assert.deepEqual(sectionKeys(), []);
  assert.equal(content().firstElementChild, empty());
});

test("Clearing selection keeps the panel open and notifies only once", () => {
  select(makeTool());
  const changes = selectionChanges;

  api.clearInspectorSelection();

  assert.equal(api.isSequenceInspectorOpen(), true);
  assert.equal(api.getSelectedSpanId(), null);
  assert.equal(content().firstElementChild, empty());
  assert.equal(selectionChanges, changes + 1);

  api.clearInspectorSelection();
  api.closeSequenceInspector();
  api.closeSequenceInspector();

  assert.equal(selectionChanges, changes + 1);
});

test("Invalid selection requests leave the current execution intact", () => {
  select(makeTool());

  const header = section("header");
  const changes = selectionChanges;

  for (const candidate of [null, undefined, {}, { spanId: "" }]) {
    api.selectInspectorSpan(candidate);

    assert.equal(section("header"), header);
    assert.equal(api.getSelectedSpanId(), "tool-1");
    assert.equal(selectionChanges, changes);
  }
});

test("New selections do not inherit payload expansion, scrolling, or copy confirmations", async () => {
  await withInspectorTimers(async (clock) => {
    const span = completeTool(makeTool());
    select(span);

    payloadToggle("tool-result").click();
    payloadBox("tool-result").scrollTop = 100;
    content().scrollTop = 300;

    payloadCopy("tool-result").click();
    await flushPromises();

    select(completeTool(makeTool({ spanId: "tool-2" })));

    assert.equal(
      payloadBox("tool-result").classList.contains("is-expanded"),
      false,
    );
    assert.equal(payloadBox("tool-result").scrollTop, 0);
    assert.equal(content().scrollTop, 0);
    assert.equal(
      payloadCopy("tool-result").getAttribute("aria-label"),
      "Copy complete payload",
    );
    assert.equal(clock.pending(), 0);
  });
});

test("Copy timers are disposed on section removal, replacement, selection change, clear, and close", async () => {
  await withInspectorTimers(async (clock) => {
    for (const action of ["remove", "replace", "select", "clear", "close"]) {
      const span = makeSpan({
        startEvent: makeEvent(1, "span_started", {
          skill_context: [{ name: "old" }],
        }),
      });

      select(span);
      expandSection("skill-context");
      payloadCopy("skill-context").click();
      await flushPromises();

      assert.equal(clock.pending(), 1, action);

      if (["remove", "replace"].includes(action)) {
        const updated = structuredClone(span);

        if (action === "remove") {
          delete updated.startEvent.data.skill_context;
        } else {
          updated.startEvent.data.skill_context = [{ name: "new" }];
        }

        assert.equal(refresh(updated), true);
      } else if (action === "select") {
        select(makeTool());
      } else if (action === "clear") {
        api.clearInspectorSelection();
      } else {
        api.closeSequenceInspector();
      }

      assert.equal(clock.pending(), 0, action);
      clock.advance(2000);
    }
  });
});

test("A clipboard operation completed after selection change cannot confirm on the new execution", async () => {
  await withInspectorTimers(async (clock) => {
    select(makeTool());

    let finish;
    navigator.clipboard.writeText = () =>
      new Promise((resolve) => {
        finish = resolve;
      });

    const old = payloadCopy("tool-arguments");
    old.click();

    select(makeTool({ spanId: "tool-2" }));

    finish();
    await flushPromises();

    assert.equal(old.isConnected, false);
    assert.equal(old.classList.contains("trace-copy-success"), false);
    assert.equal(
      payloadCopy("tool-arguments").getAttribute("aria-label"),
      "Copy complete payload",
    );
    assert.equal(clock.pending(), 0);
  });
});

test("Tooltip dismissal clears accessibility links and pending callbacks", async () => {
  await withInspectorTimers(async (clock) => {
    for (const action of ["escape", "scroll", "outside", "collapse", "close"]) {
      select(completeModel(makeModel()));
      expandSection("model-context");

      const anchor = section("model-context").querySelector(
        ".trace-inspector-info",
      );
      anchor.focus();
      clock.advance(150);

      assert.equal(tooltip().getAttribute("aria-hidden"), "false", action);

      if (action === "escape") {
        document.body.emit("keydown", { key: "Escape" });
      } else if (action === "scroll") {
        document.body.emit("scroll");
      } else if (action === "outside") {
        document.body.emit("pointerdown", { target: document.body });
      } else if (action === "collapse") {
        collapseSection("model-context");
      } else {
        api.closeSequenceInspector();
      }

      assert.equal(tooltip().getAttribute("aria-hidden"), "true", action);
      assert.equal(anchor.hasAttribute("aria-describedby"), false, action);
      assert.equal(clock.pending(), 0, action);
    }
  });
});

test("Closing or removing an anchor cancels a tooltip before it appears", async () => {
  await withInspectorTimers(async (clock) => {
    for (const action of ["close", "remove"]) {
      const span = makeSpan({
        startEvent: makeEvent(1, "span_started", {
          skill_context: [],
        }),
      });
      select(span);

      const anchor = section("skill-context").querySelector(
        ".trace-inspector-info",
      );
      anchor.emit("pointerenter", { pointerType: "mouse" });

      assert.equal(clock.pending(), 1);

      if (action === "close") {
        api.closeSequenceInspector();
      } else {
        const updated = structuredClone(span);
        delete updated.startEvent.data.skill_context;

        assert.equal(refresh(updated), true);
      }

      assert.equal(clock.pending(), 0);

      clock.advance(500);

      assert.equal(tooltip().getAttribute("aria-hidden"), "true");
      assert.equal(anchor.hasAttribute("aria-describedby"), false);
    }
  });
});
