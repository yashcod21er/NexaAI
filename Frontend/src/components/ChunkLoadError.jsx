import { useEffect } from "react";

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
    <div className="modal-backdrop">
      <div
        className="settings-modal-dialog" style={{ padding: 24 }}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="load-error-title"
        aria-describedby="load-error-text"
      >
        <h2 id="load-error-title">
          This screen didn’t load
        </h2>
        <p id="load-error-text">
          Check your connection, then reload the page.
        </p>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          {close && (
            <button type="button" className="header-login-btn" onClick={close}>
              Close
            </button>
          )}
          <button
            type="button"
            className="header-signup-btn"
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
