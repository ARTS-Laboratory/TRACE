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
