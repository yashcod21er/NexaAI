import Dialog from "./Dialog";

// Shown when a lazy-loaded screen cannot be fetched (offline, or a new deploy)
export default function ChunkLoadError({ onClose }) {
  return (
    <Dialog
      title="This screen didn’t load"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            Reload the page
          </button>
        </>
      }
    >
      <p>Check your connection, then reload the page.</p>
    </Dialog>
  );
}
