import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";
import { reconstructSequences } from "../src/Web/static/js/sequence-data.js";

// ============================================================
// Simulated DOM
// ============================================================

class Element {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.style = {};
    this.checked = false;
    this.disabled = false;
    this.indeterminate = false;
    this.children = [];
    this.parent = null;
    this.listeners = new Map();
    this.hidden = true;
    this.scrollTop = this.scrollLeft = 0;
  }

  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }

  getAttribute(k) {
    return this.attrs.get(k) ?? null;
  }

  get dataset() {
    return new Proxy(
      {},
      {
        get: (_, k) =>
          this.getAttribute(
            "data-" + k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()),
          ),

        set: (_, k, v) => {
          this.setAttribute(
            "data-" + k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()),
            v,
          );

          return true;
        },
      },
    );
  }

  set className(v) {
    this.setAttribute("class", v);
  }

  get classList() {
    const values = () =>
      new Set((this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));

    const toggle = (c, force) => {
      const s = values();
      const on = force ?? !s.has(c);

      on ? s.add(c) : s.delete(c);

      this.className = [...s].join(" ");

      return on;
    };

    return {
      contains: (c) => values().has(c),
      add: (c) => toggle(c, true),
      remove: (c) => {
        const classes = (this.getAttribute("class") ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .filter((name) => name !== c);

        this.setAttribute("class", classes.join(" "));
      },
      toggle,
    };
  }

  contains(e) {
    return e === this || this.children.some((c) => c.contains(e));
  }

  matches(s) {
    if (s === ":focus-visible") return true;

    if (s === ":hover") return false;

    if (s === 'input[type="checkbox"]:not(:disabled)') {
      return this.tag === "input" && this.type === "checkbox" && !this.disabled;
    }

    const m = s.match(/^\[([^=]+)="([^"]+)"\]$/);

    if (m) {
      return this.getAttribute(m[1]) === m[2];
    }

    return s.startsWith(".")
      ? this.classList.contains(s.slice(1))
      : this.tag === s;
  }

  scrollIntoView() {}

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
      ...(e.matches(s) ? [e] : []),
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

  emit(k, extra = {}) {
    const event = {
      target: this,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...extra,
    };

    this.listeners.get(k)?.(event);
  }

  click() {
    if (this.disabled) return;

    if (this.type === "checkbox") {
      this.checked = !this.checked;
      this.indeterminate = false;

      this.emit("change");
    }

    this.emit("click");
  }

  focus() {
    if (document.activeElement === this) return;

    const old = document.activeElement;

    document.activeElement = this;

    old?.emit("blur");

    this.emit("focus");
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
let nodes;

const agent = "agent:glorp-cat-agent";
const model = agent + ":model";
const tool = agent + ":tool:get_time";
const search = agent + ":tool:search_text";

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

  nodes = new Map(
    [
      "trace-workspace",
      "trace-sequence-select",
      "trace-sequence-status",
      "trace-sequence-canvas",
    ].map((k) => [k, new Element("div")]),
  );

  for (const id of [
    "container",
    "toggle",
    "menu",
    "label",
    "reset",
    "select-all",
    "participants",
    "statuses",
  ]) {
    nodes.set(
      "trace-filter-" + id,
      new Element(id === "select-all" ? "input" : "div"),
    );
  }

  const f = (id) => nodes.get("trace-filter-" + id);

  f("select-all").type = "checkbox";

  f("container").append(f("toggle"), f("menu"));

  f("menu").append(f("select-all"), f("participants"), f("statuses"));

  canvas = nodes.get("trace-sequence-canvas");

  select = nodes.get("trace-sequence-select");

  const storage = {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  };

  const env = {
    document: {
      addEventListener() {},

      getElementById: (k) => nodes.get(k),

      createElement: (t) => new Element(t),

      createElementNS: (_, t) => new Element(t),
    },

    window: {
      matchMedia: () => ({
        matches: reduced,
      }),

      addEventListener() {},

      localStorage: storage,
      sessionStorage: storage,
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
      messages: [
        {
          id: 1,
          role: "assistant",
        },
      ],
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
  add("tool_started", id, "tool_execution", "agent-1", {
    name: "get_time",
  });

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
// Filter inspection and interaction helpers
// ============================================================

const f = (id) => nodes.get("trace-filter-" + id);

const row = (id, status = false) =>
  f(status ? "statuses" : "participants").children.find(
    (e) =>
      e.getAttribute(
        status ? "data-execution-status" : "data-participant-id",
      ) === id,
  );

const box = (id, status = false) => row(id, status).querySelector("input");

const set = (id, checked, status = false) => {
  const b = box(id, status);

  b.checked = checked;

  b.emit("change");

  tick(400);
};

const status = (id, checked) => set(id, checked, true);

function fixture() {
  live();

  startTool();

  endTool();

  startTool("tool-2");

  add("tool_failed", "tool-2", "tool_execution", "agent-1");

  add("tool_started", "search-1", "tool_execution", "agent-1", {
    name: "search_text",
  });

  publish();

  tick(400);
}

const hover = (id, s = false) => {
  row(id, s).emit("pointerenter");

  tick(400);
};

const leave = (id, s = false) => {
  row(id, s).emit("pointerleave");

  tick(400);
};

const menu = () => f("toggle").click();

const visible = (id) => assert.ok(header(id));

const absent = (id) => assert.equal(header(id), undefined);

const missing = (id) => assert.equal(activation(id), undefined);

const present = (id) => assert.ok(activation(id));

// ============================================================
// A. Checkbox state
// ============================================================

test("Default selections", () => {
  fixture();

  assert.ok(f("select-all").checked);

  assert.ok(box(tool).checked);

  assert.ok(box("failed", true).checked);
});

test("Individual participant selection", () => {
  fixture();

  set(tool, false);

  assert.equal(box(tool).checked, false);

  assert.ok(box(model).checked);
});

test("Individual status selection", () => {
  fixture();

  status("failed", false);

  assert.equal(box("failed", true).checked, false);

  assert.ok(box("completed", true).checked);
});

test("Select all", () => {
  fixture();

  set(tool, false);

  f("select-all").click();

  tick(400);

  visible(tool);

  assert.ok(f("select-all").checked);
});

test("Deselect all", () => {
  fixture();

  f("select-all").click();

  tick(400);

  absent(tool);

  absent(model);

  absent(search);

  assert.equal(f("select-all").checked, false);
});

test("Indeterminate state", () => {
  fixture();

  set(tool, false);

  assert.ok(f("select-all").indeterminate);
});

test("Reset", () => {
  fixture();

  set(tool, false);

  status("running", false);

  f("reset").click();

  tick(400);

  visible(tool);

  visible(search);

  assert.ok(f("select-all").checked);
});

// ============================================================
// B. Compact participant filtering
// ============================================================

test("Remove participant column", () => {
  fixture();

  set(tool, false);

  absent(tool);

  assert.equal(x(search), 752);
});

test("Remove associated executions", () => {
  fixture();

  set(tool, false);

  missing("tool-1");

  assert.equal(message("tool-1:start"), undefined);

  assert.equal(message("tool-1:end"), undefined);
});

test("Repeated tool invocations", () => {
  fixture();

  set(tool, false);

  missing("tool-1");

  missing("tool-2");
});

test("Restore original order", () => {
  fixture();

  const before = x(search);

  set(tool, false);

  set(tool, true);

  assert.equal(x(search), before);

  assert.ok(n(line("tool-1:start"), "y1") < n(line("tool-2:start"), "y1"));
});

test("Preserve parent agent", () => {
  fixture();

  f("select-all").click();

  tick(400);

  visible(agent);

  visible("user");

  present("agent-1");
});

test("Preserve original sequence data", () => {
  fixture();

  const seq = api.getSelectedSequence();

  const copy = structuredClone(seq);

  set(tool, false);

  status("running", false);

  assert.deepEqual(seq, copy);
});

// ============================================================
// C. Execution status filtering
// ============================================================

test("Completed executions", () => {
  fixture();

  status("completed", false);

  missing("model-1");

  missing("tool-1");

  present("tool-2");
});

test("Running executions", () => {
  fixture();

  status("running", false);

  missing("search-1");

  present("tool-1");
});

test("Failed executions", () => {
  fixture();

  status("failed", false);

  missing("tool-2");

  present("tool-1");
});

test("Cancelled and interrupted executions", () => {
  fixture();

  for (const s of ["cancelled", "interrupted"]) {
    add("tool_started", s, "tool_execution", "agent-1", {
      name: "get_time",
    });

    add("tool_" + s, s, "tool_execution", "agent-1");
  }

  publish();

  tick(400);

  status("cancelled", false);

  missing("cancelled");

  present("interrupted");

  status("interrupted", false);

  missing("interrupted");
});

test("Request and return pairing", () => {
  fixture();

  status("failed", false);

  assert.equal(message("tool-2:start"), undefined);

  assert.equal(message("tool-2:end"), undefined);
});

test("Empty participant removal", () => {
  fixture();

  status("completed", false);

  absent(model);

  visible(tool);
});

test("Combined filters", () => {
  fixture();

  set(tool, false);

  status("completed", false);

  absent(tool);

  absent(model);

  visible(search);
});

// ============================================================
// D. Hover previews
// ============================================================

test("Checked participant preview", () => {
  fixture();

  menu();

  hover(tool);

  assert.equal(header(tool).getAttribute("data-highlight"), "active");

  assert.equal(header(model).getAttribute("data-highlight"), "dimmed");
});

test("Excluded participant restoration", () => {
  fixture();

  set(tool, false);

  menu();

  hover(tool);

  visible(tool);

  assert.equal(box(tool).checked, false);

  leave(tool);

  absent(tool);
});

test("Excluded status restoration", () => {
  fixture();

  status("failed", false);

  menu();

  hover("failed", true);

  present("tool-2");

  assert.equal(box("failed", true).checked, false);

  leave("failed", true);

  missing("tool-2");
});

test("Preview cleanup", () => {
  fixture();

  set(tool, false);

  menu();

  hover(tool);

  menu();

  tick(400);

  absent(tool);

  assert.equal(header(model).getAttribute("data-highlight"), "normal");
});

test("Cross-group restrictions", () => {
  fixture();

  set(tool, false);

  status("failed", false);

  menu();

  hover("failed", true);

  absent(tool);

  hover(tool);

  present("tool-1");

  missing("tool-2");
});

test("No-match status preview", () => {
  fixture();

  menu();

  hover("cancelled", true);

  assert.equal(header(model).getAttribute("data-highlight"), "normal");
});

test("Preview priority", () => {
  fixture();

  menu();

  hover(tool);

  header(model).emit("pointerenter");

  assert.equal(header(tool).getAttribute("data-highlight"), "active");
});

test("Keyboard previews", () => {
  fixture();

  set(tool, false);

  f("toggle").emit("keydown", {
    key: "ArrowDown",
  });

  f("menu").emit("keydown", {
    key: "ArrowDown",
  });

  f("menu").emit("keydown", {
    key: "ArrowDown",
  });

  tick(400);

  assert.equal(document.activeElement, box(tool));

  visible(tool);
});

// ============================================================
// E. Live updates and animations
// ============================================================

test("New tool discovery", () => {
  live();

  set(model, false);

  startTool();

  tick(400);

  assert.ok(box(tool).checked);

  visible(tool);

  absent(model);
});

test("Repeated excluded tools", () => {
  fixture();

  set(tool, false);

  startTool("tool-3");

  tick(400);

  absent(tool);

  missing("tool-3");
});

test("Running to completed", () => {
  fixture();

  status("completed", false);

  add("tool_finished", "search-1", "tool_execution", "agent-1");

  publish();

  tick(400);

  absent(search);
});

test("Running to failed", () => {
  fixture();

  status("running", false);

  add("tool_failed", "search-1", "tool_execution", "agent-1");

  publish();

  tick(400);

  visible(search);

  present("search-1");
});

test("Interrupted exit animation", () => {
  fixture();

  box(tool).checked = false;

  box(tool).emit("change");

  tick(40);

  toggle();

  tick(400);

  absent(tool);

  assert.equal(frames.size, 0);
});

test("Historical arrow replay prevention", () => {
  fixture();

  set(tool, false);

  box(tool).checked = true;

  box(tool).emit("change");

  tick(200);

  near(n(line("tool-1:start"), "x2"), n(activation("tool-1"), "x"));
});

test("Persistent checkbox identity", () => {
  fixture();

  const old = box(tool);

  set(tool, false);

  publish();

  assert.equal(box(tool), old);

  assert.equal(old.checked, false);
});

// ============================================================
// F. Workspace lifecycle
// ============================================================

function switchJob() {
  const other = structuredClone(api.getSelectedSequence());

  other.jobId = "job-2";

  api.updateSequenceWorkspace(
    {
      conversationId: 1,
      sequences: [other],
    },
    {},
  );
}

test("Response switching", () => {
  fixture();

  set(tool, false);

  status("failed", false);

  switchJob();

  assert.ok(box(tool).checked);

  assert.ok(box("failed", true).checked);
});

test("Preview cleanup during switching", () => {
  fixture();

  set(tool, false);

  menu();

  hover(tool);

  switchJob();

  assert.equal(f("toggle").getAttribute("aria-expanded"), "false");

  assert.equal(header(agent).getAttribute("data-highlight"), "normal");

  assert.equal(frames.size, 0);
});

test("Workspace minimization", () => {
  fixture();

  set(tool, false);

  menu();

  row(tool).emit("pointerenter");

  api.hideSequenceWorkspace();

  assert.equal(frames.size, 0);
});

test("Workspace reopening", () => {
  fixture();

  set(tool, false);

  api.hideSequenceWorkspace();

  startTool("tool-3");

  api.showSequenceWorkspace();

  absent(tool);

  visible(search);

  assert.equal(frames.size, 0);
});

test("Reduced motion compatibility", () => {
  fixture();

  reduced = true;

  box(tool).checked = false;

  box(tool).emit("change");

  absent(tool);

  assert.equal(frames.size, 0);
});
