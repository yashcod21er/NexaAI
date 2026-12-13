import { flushSync } from "react-dom";

// Runs a state change as an animated change of screen, where the browser can do that.
// The change itself may happen a moment later, but it always happens.
export const withTransition = (change) => {
  if (!document.startViewTransition) {
    change();
    return;
  }
  // `ready` rejects when the animation is skipped: a second change came first, or the tab is hidden
  document.startViewTransition(() => flushSync(change)).ready.catch(() => {});
};
