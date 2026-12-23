const NAVIGATION_CONFIG = {
  minimumScale: 0.2,
  maximumScale: 2.5,
  defaultScale: 1,
};

let navigationSVG = null;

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
