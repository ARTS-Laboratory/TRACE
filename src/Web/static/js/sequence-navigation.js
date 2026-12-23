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

  navigationViewport = viewport;

  navigationViewport.addEventListener("wheel", handleNavigationWheel, {
    passive: false,
  });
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
