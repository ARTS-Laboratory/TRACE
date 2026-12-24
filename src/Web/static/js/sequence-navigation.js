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
let inertialFrame = null;

let inertialVelocityX = 0;
let inertialVelocityY = 0;

const PAN_CONFIG = {
  dragThreshold: 4,

  velocitySmoothing: 0.7,
  maximumVelocity: 3,

  friction: 0.92,
  velocityThreshold: 0.02,

  maximumFrameTime: 32,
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
  stopInertialPanning();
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

  stopInertialPanning();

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

    lastMoveTime: performance.now(),

    velocityX: 0,
    velocityY: 0,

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

  const now = performance.now();

  const elapsed = Math.max(1, now - pointer.lastMoveTime);

  const instantVelocityX = deltaX / elapsed;
  const instantVelocityY = deltaY / elapsed;

  pointer.velocityX =
    pointer.velocityX * (1 - PAN_CONFIG.velocitySmoothing) +
    Math.max(
      -PAN_CONFIG.maximumVelocity,
      Math.min(PAN_CONFIG.maximumVelocity, instantVelocityX),
    ) *
      PAN_CONFIG.velocitySmoothing;

  pointer.velocityY =
    pointer.velocityY * (1 - PAN_CONFIG.velocitySmoothing) +
    Math.max(
      -PAN_CONFIG.maximumVelocity,
      Math.min(PAN_CONFIG.maximumVelocity, instantVelocityY),
    ) *
      PAN_CONFIG.velocitySmoothing;

  navigationState.translateX += deltaX;
  navigationState.translateY += deltaY;

  pointer.lastX = event.clientX;
  pointer.lastY = event.clientY;
  pointer.lastMoveTime = now;

  applyNavigationTransform();
}

function finishNavigationPointer(event, completed = false) {
  if (!activePointer || event.pointerId !== activePointer.pointerId) {
    return;
  }

  const pointer = activePointer;

  activePointer = null;

  navigationViewport.classList.remove("is-panning");

  if (completed && pointer.dragging) {
    suppressNextClick = true;

    window.setTimeout(() => {
      suppressNextClick = false;
    }, 0);

    startInertialPanning(pointer.velocityX, pointer.velocityY);

    console.log("[TRACE] Pan released:", {
      dragging: pointer.dragging,
      velocityX: pointer.velocityX,
      velocityY: pointer.velocityY,
      speed: Math.hypot(pointer.velocityX, pointer.velocityY),
      reducedMotion: prefersReducedMotion(),
    });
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

function stopInertialPanning() {
  if (inertialFrame !== null) {
    cancelAnimationFrame(inertialFrame);
    inertialFrame = null;
  }

  inertialVelocityX = 0;
  inertialVelocityY = 0;
}

function prefersReducedMotion() {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function startInertialPanning(velocityX, velocityY) {
  stopInertialPanning();

  if (prefersReducedMotion()) return;

  inertialVelocityX = velocityX;
  inertialVelocityY = velocityY;

  if (
    Math.hypot(inertialVelocityX, inertialVelocityY) <=
    PAN_CONFIG.velocityThreshold
  ) {
    return;
  }

  console.log("[TRACE] Momentum started:", {
    velocityX: inertialVelocityX,
    velocityY: inertialVelocityY,
  });

  let previousTime = performance.now();

  function animate(now) {
    const elapsed = Math.min(now - previousTime, PAN_CONFIG.maximumFrameTime);

    previousTime = now;

    navigationState.translateX += inertialVelocityX * elapsed;
    navigationState.translateY += inertialVelocityY * elapsed;

    const decay = Math.pow(PAN_CONFIG.friction, elapsed / 16);

    inertialVelocityX *= decay;
    inertialVelocityY *= decay;

    applyNavigationTransform();

    if (
      Math.hypot(inertialVelocityX, inertialVelocityY) >
      PAN_CONFIG.velocityThreshold
    ) {
      inertialFrame = requestAnimationFrame(animate);
    } else {
      stopInertialPanning();
    }
  }

  inertialFrame = requestAnimationFrame(animate);
}
