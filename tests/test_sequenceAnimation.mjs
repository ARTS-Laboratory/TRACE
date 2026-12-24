import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";
import { reconstructSequences } from "../src/Web/static/js/sequence-data.js";

// Minimal DOM double: tests attributes and tree identity, not browser painting.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.parent = null;
    this.listeners = new Map();
    this.hidden = true;
    this.scrollTop = this.scrollLeft = 0;
    this.style = {};
  }

  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }

  getAttribute(k) {
    return this.attrs.get(k) ?? null;
  }

  get dataset() {
    return {
      participantId: this.getAttribute("data-participant-id"),
    };
  }

  get classList() {
    const values = () =>
      new Set((this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));

    const toggle = (name, force) => {
      const classes = values();
      const enabled = force ?? !classes.has(name);

      if (enabled) {
        classes.add(name);
      } else {
        classes.delete(name);
      }

      this.setAttribute("class", [...classes].join(" "));

      return enabled;
    };

    return {
      contains: (name) => values().has(name),
      add: (...names) => names.forEach((name) => toggle(name, true)),
      remove: (...names) => names.forEach((name) => toggle(name, false)),
      toggle,
    };
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }

  get nextElementSibling() {
    return (
      this.parent?.children[this.parent.children.indexOf(this) + 1] ?? null
    );
  }

  remove() {
    if (this.parent) {
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    }
  }

  insertBefore(e, ref) {
    if (e === ref) return e;

    e.remove();

    const i = ref === null ? this.children.length : this.children.indexOf(ref);

    assert.ok(i >= 0);

    this.children.splice(i, 0, e);
    e.parent = this;

    return e;
  }

  appendChild(e) {
    return this.insertBefore(e, null);
  }

  append(...es) {
    es.forEach((e) => this.appendChild(e));
  }

  replaceChildren(...es) {
    [...this.children].forEach((e) => e.remove());
    this.append(...es);
  }

  replaceWith(e) {
    this.parent.insertBefore(e, this);
    this.remove();
  }

  querySelectorAll(s) {
    return this.children.flatMap((e) => [
      ...(s.startsWith(".")
        ? e.classList.contains(s.slice(1))
          ? [e]
          : []
        : e.tag === s
          ? [e]
          : []),
      ...e.querySelectorAll(s),
    ]);
  }

  querySelector(s) {
    return this.querySelectorAll(s)[0] ?? null;
  }

  addEventListener(k, f) {
    this.listeners.set(k, f);
  }

  removeEventListener(k, f) {
    if (this.listeners.get(k) === f) {
      this.listeners.delete(k);
    }
  }

  click() {
    this.listeners.get("click")?.();
  }

  focus() {
    document.activeElement = this;
  }
}

// ============================================================
// Test environment
// ============================================================

let caseId = 0;

let api;
let canvas;
let select;
let now;
let frames;
let reduced;
let events;
let saved;

const agent = "agent:glorp-cat-agent";
const model = agent + ":model";
const tool = agent + ":tool:get_time";

const globals = [
  "document",
  "window",
  "performance",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "localStorage",
  "sessionStorage",
];

beforeEach(async () => {
  saved = new Map(
    globals.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  );

  now = 1000;
  frames = new Map();
  reduced = false;
  events = [];

  let frameId = 0;

  const nodes = new Map(
    [
      "trace-workspace",
      "trace-sequence-select",
      "trace-sequence-status",
      "trace-sequence-canvas",
    ].map((k) => [k, new Element("div")]),
  );

  canvas = nodes.get("trace-sequence-canvas");
  select = nodes.get("trace-sequence-select");

  const storage = {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  };

  const env = {
    document: {
      getElementById: (k) => nodes.get(k),
      createElement: (t) => new Element(t),
      createElementNS: (_, t) => new Element(t),
    },

    window: {
      matchMedia: () => ({ matches: reduced }),
      addEventListener() {},
      localStorage: storage,
      sessionStorage: storage,

      removeEventListener(k, f) {
        if (this.listeners.get(k) === f) {
          this.listeners.delete(k);
        }
      },
    },

    performance: {
      now: () => now,
    },

    requestAnimationFrame: (f) => {
      frames.set(++frameId, f);
      return frameId;
    },

    cancelAnimationFrame: (id) => frames.delete(id),

    localStorage: storage,
    sessionStorage: storage,
  };

  for (const [k, v] of Object.entries(env)) {
    Object.defineProperty(globalThis, k, {
      value: v,
      configurable: true,
      writable: true,
    });
  }

  api = await import(
    `../src/Web/static/js/sequence-diagram.js?case=${++caseId}`
  );

  api.clearSequenceWorkspace();
  api.initializeSequenceWorkspace();
  api.showSequenceWorkspace();
});

afterEach(() => {
  api?.hideSequenceWorkspace();

  for (const [k, d] of saved) {
    if (d) {
      Object.defineProperty(globalThis, k, d);
    } else {
      delete globalThis[k];
    }
  }
});

// ============================================================
// Controlled animation clock
// ============================================================

function tick(ms) {
  now += ms;

  const pending = [...frames];

  frames.clear();

  for (const [, f] of pending) {
    f(now);
  }
}

// ============================================================
// Synthetic execution events
// ============================================================

function add(type, id, kind, parent, extra = {}) {
  events.push({
    id: events.length + 1,
    event_type: type,
    conversation_id: 1,
    assistant_message_id: 1,

    data: {
      span_id: id,
      span_type: kind,
      parent_span_id: parent,
      job_id: "job-1",
      agent_id: "glorp-cat-agent",
      agent_invocation_id: "agent-1",

      timestamp: new Date(
        Date.UTC(2026, 11, 11) + events.length * 100,
      ).toISOString(),

      ...extra,
    },
  });
}

function publish() {
  api.updateSequenceWorkspace(
    {
      conversationId: 1,
      sequences: reconstructSequences(events),
    },
    {
      messages: [{ id: 1, role: "assistant" }],
    },
  );
}

function start() {
  add("span_started", "job-1", "job", null);

  add("span_started", "agent-1", "agent", "job-1");

  add("span_started", "model-1", "model_iteration", "agent-1", {
    model_iteration: 1,
  });

  publish();
}

function endModel() {
  add("span_completed", "model-1", "model_iteration", "agent-1");

  publish();
}

function startTool(id = "tool-1") {
  add("tool_started", id, "tool_execution", "agent-1", { name: "get_time" });

  publish();
}

function endTool() {
  add("tool_finished", "tool-1", "tool_execution", "agent-1");

  publish();
}

// ============================================================
// SVG inspection helpers
// ============================================================

function find(cls, key, id) {
  return canvas
    .querySelectorAll("." + cls)
    .find((e) => e.getAttribute(key) === id);
}

const header = (id) =>
  find("trace-sequence-participant", "data-participant-id", id);

const activation = (id) =>
  find("trace-sequence-activation", "data-span-id", id);

const message = (id) => find("trace-sequence-message", "data-message-id", id);

const line = (id) => message(id).querySelector("line");

const label = (id) => message(id).querySelector("text");

const n = (e, k) => {
  assert.ok(e, `Missing element for ${k}`);

  const v = e.getAttribute(k);

  assert.notEqual(v, null);

  return Number(v);
};

const x = (id) => n(header(id).querySelector("rect"), "x");

const bottom = (id) => n(activation(id), "y") + n(activation(id), "height");

const toggle = () => header(agent).click();

const open = () => {
  start();
  toggle();
  tick(400);
};

const live = () => {
  open();
  endModel();
  tick(400);
};

const svg = () => canvas.querySelector(".trace-sequence-svg");

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

// ============================================================
// A. Horizontal participant animations
// ============================================================

test("Historical rendering is immediate", () => {
  start();

  assert.equal(x(agent), 272);
  assert.equal(frames.size, 0);
});

test("Expansion starts behind agent", () => {
  start();
  toggle();

  assert.equal(x(model), x(agent));
});

test("Expansion midpoint uses cubic easing", () => {
  start();
  toggle();
  tick(190);

  near(x(model), 482);
});

test("Expansion reaches target", () => {
  open();

  assert.equal(x(model), 512);
});

test("Contraction moves toward parent", () => {
  open();
  toggle();
  tick(190);

  near(x(model), 302);
});

test("Contraction removes children", () => {
  open();
  toggle();
  tick(380);

  assert.equal(header(model), undefined);
});

test("New tool originates at predecessor", () => {
  live();
  startTool();

  assert.equal(x(tool), x(model));
});

test("Repeated tool retains column", () => {
  live();
  startTool();
  tick(400);
  endTool();
  tick(400);

  const h = header(tool);

  startTool("tool-2");

  assert.equal(header(tool), h);
  assert.equal(x(tool), 752);
});

test("Interrupted contraction preserves position", () => {
  open();
  toggle();
  tick(120);

  const before = x(model);

  toggle();

  near(x(model), before);

  tick(400);

  assert.equal(x(model), 512);
});

test("Agent header is foreground", () => {
  open();
  toggle();
  tick(190);

  assert.equal(header(agent).parent.lastElementChild, header(agent));
});

// ============================================================
// B. Vertical execution animations
// ============================================================

test("New execution starts at preceding row", () => {
  live();

  const y = n(line("model-1:end"), "y1");

  startTool();

  assert.equal(n(line("tool-1:start"), "y1"), y);
});

test("Completed rows remain stationary", () => {
  live();

  const y = n(line("model-1:end"), "y1");

  startTool();
  tick(170);

  assert.equal(n(line("model-1:end"), "y1"), y);
});

test("Agent activation top stays anchored", () => {
  live();

  const y = n(activation("agent-1"), "y");

  startTool();
  tick(170);

  assert.equal(n(activation("agent-1"), "y"), y);
});

test("Return starts at previous activation bottom", () => {
  open();

  const b = bottom("model-1");

  endModel();

  near(n(line("model-1:end"), "y1"), b);
});

test("Activation heights stay finite and nonnegative", () => {
  live();
  startTool();

  for (let i = 0; i < 25; i++) {
    tick(16);

    for (const e of canvas.querySelectorAll(".trace-sequence-activation")) {
      const h = n(e, "height");

      assert.ok(Number.isFinite(h) && h >= 0);
    }
  }
});

test("Labels follow message rows", () => {
  live();
  startTool();
  tick(170);

  near(n(label("tool-1:start"), "y"), n(line("tool-1:start"), "y1") - 9);
});

test("Lifelines follow diagram height", () => {
  live();

  for (let i = 1; i <= 8; i++) {
    startTool("tool-" + i);
    tick(400);
  }

  const h = n(svg(), "height");

  assert.ok(h > 500);

  for (const e of canvas.querySelectorAll(".trace-sequence-lifeline")) {
    near(n(e, "y2"), h - 40);
  }
});

test("Vertical contraction removes internal rows", () => {
  live();
  toggle();
  tick(400);

  assert.equal(message("model-1:start"), undefined);
});

// ============================================================
// C. Directional arrow animations
// ============================================================

function nextModel() {
  add("span_started", "model-2", "model_iteration", "agent-1", {
    model_iteration: 2,
  });

  publish();
}

test("New request begins at source", () => {
  live();
  nextModel();

  near(n(line("model-2:start"), "x1"), n(line("model-2:start"), "x2"));
});

test("Request midpoint is halfway to destination", () => {
  live();
  nextModel();
  tick(50);

  const l = line("model-2:start");

  near(n(l, "x2"), (n(l, "x1") + n(activation("model-2"), "x")) / 2);
});

test("Request reaches activation edge", () => {
  live();
  nextModel();
  tick(100);

  near(n(line("model-2:start"), "x2"), n(activation("model-2"), "x"));
});

test("Return travels toward agent", () => {
  open();
  endModel();
  tick(50);

  const l = line("model-1:end");

  assert.ok(n(l, "x2") < n(l, "x1"));
  assert.ok(n(l, "x2") > 358);
});

test("Return retains dashed styling", () => {
  open();
  endModel();
  tick(50);

  assert.equal(line("model-1:end").getAttribute("stroke-dasharray"), "5 4");
});

test("Label opacity interpolates", () => {
  live();
  nextModel();

  assert.equal(n(label("model-2:start"), "opacity"), 0);

  tick(50);

  near(n(label("model-2:start"), "opacity"), 0.5);

  tick(50);

  near(n(label("model-2:start"), "opacity"), 1);
});

test("Overlapping activation arrows are hidden", () => {
  start();
  toggle();

  assert.equal(n(line("model-1:start"), "opacity"), 0);
});

test("Historical expansion does not replay travel", () => {
  start();
  toggle();
  tick(200);

  const l = line("model-1:start");

  near(n(l, "x2"), n(activation("model-1"), "x"));
});

test("Live refresh does not restart arrow", () => {
  live();
  nextModel();
  tick(50);

  publish();

  near(n(label("model-2:start"), "opacity"), 0.5);

  tick(50);

  near(n(label("model-2:start"), "opacity"), 1);
});

test("Completed arrow settles and stops scheduling", () => {
  live();
  nextModel();
  tick(400);

  assert.equal(frames.size, 0);
});

// ============================================================
// D. Renderer lifecycle and synchronization
// ============================================================

test("SVG persists during live updates", () => {
  open();

  const old = svg();

  endModel();

  assert.equal(svg(), old);
});

test("Participant persists during live updates", () => {
  open();

  const old = header(model);

  endModel();

  assert.equal(header(model), old);
});

test("Activation persists during completion", () => {
  open();

  const old = activation("model-1");

  endModel();

  assert.equal(activation("model-1"), old);
});

test("Contraction fades internal graphics", () => {
  open();
  toggle();
  tick(90);

  assert.equal(n(message("model-1:start"), "opacity"), 0);

  assert.equal(n(activation("model-1"), "opacity"), 0);
});

test("Reopening restores opacity", () => {
  open();
  toggle();
  tick(100);
  toggle();
  tick(400);

  assert.equal(n(message("model-1:start"), "opacity"), 1);
});

test("Switching jobs replaces SVG", () => {
  open();

  const old = svg();

  const other = structuredClone(reconstructSequences(events)[0]);

  other.jobId = "job-2";

  api.updateSequenceWorkspace(
    {
      conversationId: 1,
      sequences: [other],
    },
    {},
  );

  assert.notEqual(svg(), old);
  assert.equal(frames.size, 0);
});

test("Minimizing cancels pending frame", () => {
  start();
  toggle();

  assert.ok(frames.size);

  api.hideSequenceWorkspace();

  assert.equal(frames.size, 0);
});

test("Reopening renders latest state immediately", () => {
  open();

  api.hideSequenceWorkspace();

  endModel();
  startTool();

  api.showSequenceWorkspace();

  assert.equal(x(tool), 752);
  assert.equal(frames.size, 0);
});

test("Reduced motion skips animation", () => {
  start();

  reduced = true;

  toggle();

  assert.equal(x(model), 512);
  assert.equal(frames.size, 0);
});

test("Settled contraction leaves no pending frames", () => {
  open();
  toggle();
  tick(400);

  assert.equal(frames.size, 0);
});
