const STORAGE_KEY = "glorpcat-ui-state-v1";

export function readUIState() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);

    return raw ? (JSON.parse(raw) ?? {}) : {};
  } catch (error) {
    console.warn("Could not restore UI state:", error);
    return {};
  }
}

export function saveUIState(changes) {
  try {
    const current = readUIState();

    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...current,
        ...changes,
      }),
    );
  } catch (error) {
    console.warn("Could not save UI state:", error);
  }
}
