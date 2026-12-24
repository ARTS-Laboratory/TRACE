import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

class MockElement {
  constructor(tag = "div", id = "") {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.attributes = new Map();
    this.style = {};
    this.listeners = new Map();
    this.classNames = new Set();

    this.classList = {
      add: (...names) => names.forEach((name) => this.classNames.add(name)),
      remove: (...names) =>
        names.forEach((name) => this.classNames.delete(name)),
      contains: (name) => this.classNames.has(name),
      toggle: (name, force) => {
        const shouldAdd = force ?? !this.classNames.has(name);

        if (shouldAdd) {
          this.classNames.add(name);
        } else {
          this.classNames.delete(name);
        }

        return shouldAdd;
      },
    };

    this.clientWidth = 800;
    this.clientHeight = 600;
    this.scrollLeft = 0;
    this.scrollTop = 0;
    this.disabled = false;
    this.textContent = "";
    this.capturedPointers = new Set();
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, callback, options = {}) {
    const entries = this.listeners.get(type) ?? [];

    entries.push({
      callback,
      capture: options === true || options.capture === true,
    });

    this.listeners.set(type, entries);
  }

  removeEventListener(type, callback, options = {}) {
    const capture = options === true || options.capture === true;
    const entries = this.listeners.get(type) ?? [];

    this.listeners.set(
      type,
      entries.filter(
        (entry) => entry.callback !== callback || entry.capture !== capture,
      ),
    );
  }

  dispatch(type, properties = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      immediatePropagationStopped: false,

      preventDefault() {
        this.defaultPrevented = true;
      },

      stopImmediatePropagation() {
        this.immediatePropagationStopped = true;
      },

      ...properties,
    };

    for (const entry of [...(this.listeners.get(type) ?? [])]) {
      entry.callback(event);

      if (event.immediatePropagationStopped) {
        break;
      }
    }

    return event;
  }

  click(detail = 1) {
    return this.dispatch("click", {
      detail,
      button: 0,
    });
  }

  getBoundingClientRect() {
    return {
      left: 100,
      top: 50,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }

  setPointerCapture(pointerId) {
    this.capturedPointers.add(pointerId);
  }

  hasPointerCapture(pointerId) {
    return this.capturedPointers.has(pointerId);
  }

  releasePointerCapture(pointerId) {
    this.capturedPointers.delete(pointerId);
  }
}

// ============================================================
// Test state
// ============================================================

let clock;
let nextFrameId;
let frames;
let reducedMotion;
let elements;
let originalGlobals;

let navigation;
let viewport;
let svg;

let zoomIndicator;
let zoomIn;
let zoomOut;
let fit;
let reset;

let moduleCounter = 0;

const GLOBAL_NAMES = [
  "document",
  "window",
  "Element",
  "performance",
  "requestAnimationFrame",
  "cancelAnimationFrame",
];

// ============================================================
// Helpers
// ============================================================

function pointer(type, overrides = {}) {
  return {
    pointerId: 1,
    button: 0,
    isPrimary: true,
    clientX: 120,
    clientY: 80,
    ...overrides,
  };
}

function frame(milliseconds = 16) {
  clock += milliseconds;

  const pending = [...frames.values()];
  frames.clear();

  for (const callback of pending) {
    callback(clock);
  }
}

function firePointer(type, overrides = {}) {
  return viewport.dispatch(type, pointer(type, overrides));
}

function currentTransform() {
  return svg.style.transform;
}

// ============================================================
// Setup and teardown
// ============================================================

beforeEach(async () => {
  originalGlobals = new Map(
    GLOBAL_NAMES.map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );

  clock = 1000;
  nextFrameId = 1;
  frames = new Map();
  reducedMotion = false;

  elements = new Map();

  for (const id of [
    "trace-navigation-zoom-level",
    "trace-navigation-zoom-in",
    "trace-navigation-zoom-out",
    "trace-navigation-fit",
    "trace-navigation-reset",
  ]) {
    elements.set(
      id,
      new MockElement(id.includes("zoom-level") ? "span" : "button", id),
    );
  }

  zoomIndicator = elements.get("trace-navigation-zoom-level");
  zoomIn = elements.get("trace-navigation-zoom-in");
  zoomOut = elements.get("trace-navigation-zoom-out");
  fit = elements.get("trace-navigation-fit");
  reset = elements.get("trace-navigation-reset");

  viewport = new MockElement("div", "trace-sequence-canvas");
  svg = new MockElement("svg", "sequence-svg");

  svg.setAttribute("width", 1000);
  svg.setAttribute("height", 800);

  globalThis.document = {
    getElementById: (id) => elements.get(id) ?? null,
  };

  globalThis.Element = MockElement;

  globalThis.performance = {
    now: () => clock,
  };

  globalThis.requestAnimationFrame = (callback) => {
    const id = nextFrameId++;
    frames.set(id, callback);
    return id;
  };

  globalThis.cancelAnimationFrame = (id) => frames.delete(id);

  globalThis.window = {
    matchMedia: () => ({
      matches: reducedMotion,
    }),

    setTimeout: globalThis.setTimeout.bind(globalThis),
  };

  navigation = await import(
    `../src/Web/static/js/sequence-navigation.js?navigation-test=${++moduleCounter}`
  );

  navigation.initializeSequenceNavigation(viewport);
  navigation.attachSequenceNavigation(svg);
});

afterEach(() => {
  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      delete globalThis[name];
    }
  }
});

// ============================================================
// Zoom
// ============================================================

test("Attaching an SVG applies the default transform", () => {
  assert.equal(currentTransform(), "translate(0px, 0px) scale(1)");
});

test("Navigation state is returned as an independent snapshot", () => {
  const state = navigation.getSequenceNavigationState();

  state.scale = 2;
  state.translateX = 900;

  assert.deepEqual(navigation.getSequenceNavigationState(), {
    scale: 1,
    translateX: 0,
    translateY: 0,
  });
});

test("Zoom preserves the diagram point beneath the cursor", () => {
  const cursor = {
    x: 240,
    y: 180,
  };

  const before = navigation.getSequenceNavigationState();

  const diagramPoint = {
    x: (cursor.x - before.translateX) / before.scale,
    y: (cursor.y - before.translateY) / before.scale,
  };

  navigation.zoomSequenceAt(1.5, cursor.x, cursor.y);

  const after = navigation.getSequenceNavigationState();

  assert.equal(after.scale, 1.5);

  assert.ok(
    Math.abs(after.translateX + diagramPoint.x * after.scale - cursor.x) < 1e-9,
  );

  assert.ok(
    Math.abs(after.translateY + diagramPoint.y * after.scale - cursor.y) < 1e-9,
  );
});

test("Zoom is clamped at the 250 percent maximum", () => {
  navigation.zoomSequenceAt(20, 400, 300);

  assert.equal(navigation.getSequenceNavigationState().scale, 2.5);
});

test("Zoom is clamped at the 20 percent minimum", () => {
  navigation.zoomSequenceAt(0.01, 400, 300);

  assert.equal(navigation.getSequenceNavigationState().scale, 0.2);
});

test("Invalid zoom factors and coordinates do not change navigation state", () => {
  navigation.zoomSequenceAt(0, 10, 10);
  navigation.zoomSequenceAt(-2, 10, 10);
  navigation.zoomSequenceAt(Number.NaN, 10, 10);
  navigation.zoomSequenceAt(2, Number.NaN, 10);

  assert.deepEqual(navigation.getSequenceNavigationState(), {
    scale: 1,
    translateX: 0,
    translateY: 0,
  });
});

// ============================================================
// Mouse wheel
// ============================================================

test("Wheel zoom uses the pointer position relative to the viewport", () => {
  viewport.dispatch("wheel", {
    clientX: 220,
    clientY: 150,
    deltaY: -100,
    deltaMode: 0,

    preventDefault() {
      this.defaultPrevented = true;
    },
  });

  assert.ok(navigation.getSequenceNavigationState().scale > 1);
});

test("Wheel events expressed in lines are supported", () => {
  viewport.dispatch("wheel", {
    clientX: 200,
    clientY: 150,
    deltaY: -2,
    deltaMode: 1,

    preventDefault() {},
  });

  assert.ok(navigation.getSequenceNavigationState().scale > 1);
});

test("Wheel events expressed in pages are supported", () => {
  viewport.dispatch("wheel", {
    clientX: 200,
    clientY: 150,
    deltaY: -1,
    deltaMode: 2,

    preventDefault() {},
  });

  assert.ok(navigation.getSequenceNavigationState().scale > 1);
});

// ============================================================
// Navigation controls
// ============================================================

test("Zoom-in and zoom-out buttons update scale and percentage", () => {
  zoomIn.click();

  assert.equal(navigation.getSequenceNavigationState().scale, 1.2);

  assert.equal(zoomIndicator.textContent, "120%");

  zoomOut.click();

  assert.ok(
    Math.abs(navigation.getSequenceNavigationState().scale - 1) < 1e-10,
  );

  assert.equal(zoomIndicator.textContent, "100%");
});

test("Zoom buttons disable at their respective limits", () => {
  navigation.zoomSequenceAt(20, 400, 300);

  assert.equal(zoomIn.disabled, true);
  assert.equal(zoomOut.disabled, false);

  navigation.zoomSequenceAt(0.01, 400, 300);

  assert.equal(zoomOut.disabled, true);
  assert.equal(zoomIn.disabled, false);
});

// ============================================================
// Fit and reset
// ============================================================

test("Fit centers the full diagram while preserving aspect ratio", () => {
  navigation.fitSequenceToViewport();

  const state = navigation.getSequenceNavigationState();

  // Available area is 760 x 560.
  // Diagram dimensions are 1000 x 800.
  // The resulting scale should therefore be 0.7.

  assert.equal(state.scale, 0.7);

  assert.ok(Math.abs(state.translateX - 50) < 1e-9);

  assert.ok(Math.abs(state.translateY - 20) < 1e-9);
});

test("Fit does not enlarge a diagram beyond 100 percent", () => {
  svg.setAttribute("width", 200);
  svg.setAttribute("height", 100);

  navigation.fitSequenceToViewport();

  assert.equal(navigation.getSequenceNavigationState().scale, 1);
});

test("Fit respects the minimum zoom limit", () => {
  viewport.clientWidth = 100;
  viewport.clientHeight = 100;

  navigation.fitSequenceToViewport();

  assert.equal(navigation.getSequenceNavigationState().scale, 0.2);
});

test("Fit handles invalid diagram dimensions without changing state", () => {
  svg.setAttribute("width", "not-a-number");

  const before = navigation.getSequenceNavigationState();

  navigation.fitSequenceToViewport();

  assert.deepEqual(navigation.getSequenceNavigationState(), before);
});

test("Reset restores the default scale and translation", () => {
  navigation.zoomSequenceAt(1.7, 300, 200);

  navigation.resetSequenceNavigation();

  assert.deepEqual(navigation.getSequenceNavigationState(), {
    scale: 1,
    translateX: 0,
    translateY: 0,
  });

  assert.equal(currentTransform(), "translate(0px, 0px) scale(1)");
});

// ============================================================
// Pointer interaction and drag threshold
// ============================================================

test("Movement below four pixels remains a click, not a pan", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  firePointer("pointermove", {
    clientX: 103,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 103,
    clientY: 100,
  });

  assert.equal(currentTransform(), "translate(0px, 0px) scale(1)");

  assert.equal(viewport.classList.contains("is-panning"), false);

  assert.equal(viewport.click().defaultPrevented, false);
});

test("Movement reaching four pixels starts panning", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  firePointer("pointermove", {
    clientX: 104,
    clientY: 100,
  });

  assert.equal(viewport.classList.contains("is-panning"), true);

  assert.equal(navigation.getSequenceNavigationState().translateX, 4);
});

test("Dragging updates both translation coordinates", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  firePointer("pointermove", {
    clientX: 104,
    clientY: 106,
  });

  firePointer("pointermove", {
    clientX: 124,
    clientY: 126,
  });

  const state = navigation.getSequenceNavigationState();

  assert.equal(state.translateX, 24);
  assert.equal(state.translateY, 26);
});

test("A completed drag suppresses the generated pointer click", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  firePointer("pointermove", {
    clientX: 110,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 110,
    clientY: 100,
  });

  const clickEvent = viewport.click();

  assert.equal(clickEvent.defaultPrevented, true);

  assert.equal(clickEvent.immediatePropagationStopped, true);
});

test("Keyboard-generated clicks are not suppressed", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  firePointer("pointermove", {
    clientX: 110,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 110,
    clientY: 100,
  });

  const keyboardClick = viewport.click(0);

  assert.equal(keyboardClick.defaultPrevented, false);
});

test("Right-button pointer input does not start panning", () => {
  firePointer("pointerdown", {
    button: 2,
  });

  firePointer("pointermove", {
    clientX: 150,
    clientY: 150,
  });

  assert.equal(viewport.classList.contains("is-panning"), false);

  assert.equal(navigation.getSequenceNavigationState().translateX, 0);
});

test("Non-primary pointer input is ignored", () => {
  firePointer("pointerdown", {
    isPrimary: false,
  });

  firePointer("pointermove", {
    clientX: 160,
    clientY: 150,
  });

  assert.equal(navigation.getSequenceNavigationState().translateX, 0);

  assert.equal(viewport.classList.contains("is-panning"), false);
});

test("Moves from a different pointer do not affect the active drag", () => {
  firePointer("pointerdown", {
    pointerId: 1,
    clientX: 100,
    clientY: 100,
  });

  firePointer("pointermove", {
    pointerId: 2,
    clientX: 250,
    clientY: 250,
  });

  assert.deepEqual(navigation.getSequenceNavigationState(), {
    scale: 1,
    translateX: 0,
    translateY: 0,
  });
});

test("Pointer capture is acquired on the original diagram target", () => {
  viewport.dispatch("pointerdown", {
    ...pointer("pointerdown"),
    target: svg,
  });

  assert.equal(svg.hasPointerCapture(1), true);
});

test("Pointer release ends panning and removes the grabbing state", () => {
  firePointer("pointerdown");

  firePointer("pointermove", {
    clientX: 130,
    clientY: 80,
  });

  firePointer("pointerup", {
    clientX: 130,
    clientY: 80,
  });

  assert.equal(viewport.classList.contains("is-panning"), false);
});

// ============================================================
// Inertial panning
// ============================================================

test("Pointer cancellation does not start inertial movement", () => {
  firePointer("pointerdown");

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 80,
  });

  firePointer("pointercancel", {
    clientX: 150,
    clientY: 80,
  });

  assert.equal(frames.size, 0);
});

test("A drag release starts inertial movement", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  const before = navigation.getSequenceNavigationState().translateX;

  assert.ok(frames.size > 0);

  frame(16);

  assert.ok(navigation.getSequenceNavigationState().translateX > before);
});

test("Inertial velocity decays between animation frames", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  const initialX = navigation.getSequenceNavigationState().translateX;

  frame(16);

  const afterFirst = navigation.getSequenceNavigationState().translateX;

  frame(16);

  const afterSecond = navigation.getSequenceNavigationState().translateX;

  assert.ok(afterFirst > initialX);
  assert.ok(afterSecond > afterFirst);

  assert.ok(afterFirst - initialX > afterSecond - afterFirst);
});

test("Reduced-motion preference disables inertial movement", () => {
  reducedMotion = true;

  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  assert.equal(frames.size, 0);
});

test("Zoom cancels an active inertial animation", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  assert.ok(frames.size > 0);

  navigation.zoomSequenceAt(1.1, 200, 200);

  assert.equal(frames.size, 0);
});

test("Reset cancels an active inertial animation", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  navigation.resetSequenceNavigation();

  assert.equal(frames.size, 0);

  assert.equal(currentTransform(), "translate(0px, 0px) scale(1)");
});

test("Starting a new drag cancels existing inertial movement", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  assert.ok(frames.size > 0);

  firePointer("pointerdown", {
    clientX: 200,
    clientY: 100,
  });

  assert.equal(frames.size, 0);
});

// ============================================================
// Lifecycle and cleanup
// ============================================================

test("Detaching navigation stops momentum and disables controls", () => {
  firePointer("pointerdown", {
    clientX: 100,
    clientY: 100,
  });

  clock += 10;

  firePointer("pointermove", {
    clientX: 150,
    clientY: 100,
  });

  firePointer("pointerup", {
    clientX: 150,
    clientY: 100,
  });

  navigation.detachSequenceNavigation();

  assert.equal(frames.size, 0);
  assert.equal(zoomIn.disabled, true);
  assert.equal(zoomOut.disabled, true);
  assert.equal(fit.disabled, true);
  assert.equal(reset.disabled, true);
});

test("Lifecycle cleanup releases an active pointer capture", () => {
  viewport.dispatch("pointerdown", {
    ...pointer("pointerdown"),
    target: svg,
  });

  assert.equal(svg.hasPointerCapture(1), true);

  navigation.cancelSequenceNavigationInteraction();

  assert.equal(svg.hasPointerCapture(1), false);

  assert.equal(viewport.classList.contains("is-panning"), false);
});

test("Detaching and reattaching preserves the navigation transform", () => {
  navigation.zoomSequenceAt(1.5, 200, 200);

  const before = navigation.getSequenceNavigationState();

  navigation.detachSequenceNavigation();

  const replacement = new MockElement("svg");

  replacement.setAttribute("width", 600);
  replacement.setAttribute("height", 400);

  navigation.attachSequenceNavigation(replacement);

  assert.deepEqual(navigation.getSequenceNavigationState(), before);

  assert.equal(replacement.style.transform, currentTransform());
});
