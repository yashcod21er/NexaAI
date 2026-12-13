// Kept out of the initial bundle
export const loadSettings = () => import("../components/SettingsModal");

// Fetched once the browser is idle, so opening it never shows a loading flash
export const preloadChunks = () => {
  const run = () => {
    loadSettings().catch(() => {});
  };
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1000);
};
