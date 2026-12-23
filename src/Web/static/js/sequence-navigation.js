const NAVIGATION_CONFIG = {
  minimumScale: 0.2,
  maximumScale: 2.5,
  defaultScale: 1,

  wheelSensitivity: 0.0015,
  zoomStep: 1.2,
};

let navigationSVG = null;
let navigationViewport = null;

const navigationState = {
  scale: NAVIGATION_CONFIG.defaultScale,
  translateX: 0,
  translateY: 0,
};

let activePointer = null;
let suppressNextClick = false;

const PAN_CONFIG = {
  dragThreshold: 4,
};

export function attachSequenceNavigation(svg) {
  navigationSVG = svg;

  applyNavigationTransform();
}

export function detachSequenceNavigation() {
  navigationSVG = null;
}

function applyNavigationTransform() {
  if (!navigationSVG) return;

  const { scale, translateX, translateY } = navigationState;

  navigationSVG.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
}

export function resetSequenceNavigation() {
  navigationState.scale = NAVIGATION_CONFIG.defaultScale;
  navigationState.translateX = 0;
  navigationState.translateY = 0;

  applyNavigationTransform();
}

export function getSequenceNavigationState() {
  return { ...navigationState };
}

export function zoomSequenceAt(factor, x, y) {
  if (!navigationSVG) return;

  if (!Number.isFinite(factor) || factor <= 0) return;

  if (!Number.isFinite(x) || !Number.isFinite(y)) return;

  const previousScale = navigationState.scale;

  const nextScale = Math.max(
    NAVIGATION_CONFIG.minimumScale,
    Math.min(NAVIGATION_CONFIG.maximumScale, previousScale * factor),
  );

  if (nextScale === previousScale) return;

  const ratio = nextScale / previousScale;

  navigationState.translateX = x - (x - navigationState.translateX) * ratio;

  navigationState.translateY = y - (y - navigationState.translateY) * ratio;

  navigationState.scale = nextScale;

  applyNavigationTransform();
}

export function initializeSequenceNavigation(viewport) {
  if (navigationViewport === viewport) return;

  navigationViewport?.removeEventListener("wheel", handleNavigationWheel);

  navigationViewport?.removeEventListener(
    "pointerdown",
    handleNavigationPointerDown,
  );

  navigationViewport?.removeEventListener(
    "pointermove",
    handleNavigationPointerMove,
  );

  navigationViewport?.removeEventListener(
    "pointerup",
    handleNavigationPointerUp,
  );

  navigationViewport?.removeEventListener(
    "pointercancel",
    handleNavigationPointerCancel,
  );

  navigationViewport?.removeEventListener(
    "lostpointercapture",
    handleNavigationLostPointerCapture,
  );

  navigationViewport?.removeEventListener(
    "click",
    handleNavigationClickCapture,
    true,
  );

  navigationViewport = viewport;

  navigationViewport.addEventListener("wheel", handleNavigationWheel, {
    passive: false,
  });

  navigationViewport.addEventListener(
    "pointerdown",
    handleNavigationPointerDown,
  );

  navigationViewport.addEventListener(
    "pointermove",
    handleNavigationPointerMove,
  );

  navigationViewport.addEventListener("pointerup", handleNavigationPointerUp);

  navigationViewport.addEventListener(
    "pointercancel",
    handleNavigationPointerCancel,
  );

  navigationViewport.addEventListener(
    "lostpointercapture",
    handleNavigationLostPointerCapture,
  );

  navigationViewport.addEventListener(
    "click",
    handleNavigationClickCapture,
    true,
  );
}

function handleNavigationWheel(event) {
  if (!navigationSVG || !navigationViewport) return;

  event.preventDefault();

  const bounds = navigationViewport.getBoundingClientRect();

  const x = event.clientX - bounds.left + navigationViewport.scrollLeft;

  const y = event.clientY - bounds.top + navigationViewport.scrollTop;

  let delta = event.deltaY;

  if (event.deltaMode === 1) {
    delta *= 16;
  } else if (event.deltaMode === 2) {
    delta *= navigationViewport.clientHeight;
  }

  const factor = Math.exp(-delta * NAVIGATION_CONFIG.wheelSensitivity);

  zoomSequenceAt(factor, x, y);
}

function handleNavigationPointerDown(event) {
  if (event.button !== 0 || !event.isPrimary) return;

  if (activePointer) return;

  const captureTarget =
    event.target instanceof Element &&
    typeof event.target.setPointerCapture === "function"
      ? event.target
      : navigationViewport;

  activePointer = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    dragging: false,
  };

  try {
    captureTarget.setPointerCapture(event.pointerId);
  } catch {
    activePointer = null;
  }
}

function handleNavigationPointerMove(event) {
  if (!activePointer || event.pointerId !== activePointer.pointerId) {
    return;
  }

  const pointer = activePointer;

  const totalX = event.clientX - pointer.startX;
  const totalY = event.clientY - pointer.startY;

  if (!pointer.dragging) {
    if (Math.hypot(totalX, totalY) < PAN_CONFIG.dragThreshold) {
      return;
    }

    pointer.dragging = true;
    navigationViewport.classList.add("is-panning");
  }

  const deltaX = event.clientX - pointer.lastX;
  const deltaY = event.clientY - pointer.lastY;

  navigationState.translateX += deltaX;
  navigationState.translateY += deltaY;

  pointer.lastX = event.clientX;
  pointer.lastY = event.clientY;

  applyNavigationTransform();
}

function finishNavigationPointer(event, completed = false) {
  if (!activePointer || event.pointerId !== activePointer.pointerId) {
    return;
  }

  const wasDragging = activePointer.dragging;

  activePointer = null;

  navigationViewport.classList.remove("is-panning");

  if (completed && wasDragging) {
    suppressNextClick = true;

    window.setTimeout(() => {
      suppressNextClick = false;
    }, 0);
  }
}

function handleNavigationPointerUp(event) {
  finishNavigationPointer(event, true);
}

function handleNavigationPointerCancel(event) {
  finishNavigationPointer(event);
}

function handleNavigationLostPointerCapture(event) {
  finishNavigationPointer(event);
}

function handleNavigationClickCapture(event) {
  if (!suppressNextClick || event.detail === 0) {
    return;
  }

  suppressNextClick = false;

  event.preventDefault();
  event.stopImmediatePropagation();
}
