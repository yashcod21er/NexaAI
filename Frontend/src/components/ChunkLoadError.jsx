import { useEffect } from "react";
import "../styles/settings.css";

// Shown when a lazy-loaded screen cannot be fetched (offline, or a new deploy)
export default function ChunkLoadError({ isOpen = true, onClose, onBack }) {
  const close = onClose || onBack;

  useEffect(() => {
    if (!isOpen || !close) return;
    const handleKeyDown = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, close]);

  if (!isOpen) return null;

  return (
    <div className="nx-overlay">
      <div
        className="nx-set-alert"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="nx-set-alert-title"
        aria-describedby="nx-set-alert-text"
      >
        <h2 id="nx-set-alert-title" className="nx-set-title">
          This screen didn’t load
        </h2>
        <p id="nx-set-alert-text" className="nx-set-hint">
          Check your connection, then reload the page.
        </p>
        <div className="nx-set-actions">
          {close && (
            <button type="button" className="nx-btn nx-btn--secondary" onClick={close}>
              Close
            </button>
          )}
          <button
            type="button"
            className="nx-btn nx-btn--primary"
            onClick={() => window.location.reload()}
            autoFocus
          >
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}
