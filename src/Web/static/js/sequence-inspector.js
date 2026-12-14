const inspector = document.getElementById("trace-inspector");

const inspectorToggle = document.getElementById("trace-inspector-toggle");

const inspectorClose = document.getElementById("trace-inspector-close");

let inspectorOpen = false;
let initialized = false;

export function isSequenceInspectorOpen() {
  return inspectorOpen;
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

export function initializeSequenceInspector() {
  if (initialized || !inspector || !inspectorToggle || !inspectorClose) {
    return;
  }

  initialized = true;

  inspectorToggle.addEventListener("click", toggleSequenceInspector);

  inspectorClose.addEventListener("click", closeSequenceInspector);

  setSequenceInspectorOpen(false);
}
