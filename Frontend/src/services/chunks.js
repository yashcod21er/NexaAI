// Lazily loaded parts of the UI, kept out of the initial bundle
export const loadMarkdown = () => import("../components/MarkdownContent");
export const loadAuthPage = () => import("../components/AuthPage");
export const loadSettings = () => import("../components/SettingsModal");

// Fetch them once the browser is idle so opening a screen never shows a loading flash
export const preloadChunks = () => {
  const run = () => {
    for (const load of [loadMarkdown, loadAuthPage, loadSettings]) load().catch(() => {});
  };
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1000);
};
