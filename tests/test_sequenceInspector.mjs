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
