import { useId, useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";

// A modal on the browser's own <dialog>, which traps focus, closes on Escape
// and returns focus to the button that opened it.
export default function Dialog({ title, onClose, children, actions, wide = false }) {
  const ref = useRef(null);
  const titleId = useId();

  // A layout effect: it closes the dialog while it is still in the page, or focus would not go back
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector("[data-autofocus]")?.focus();
    return () => dialog.close();
  }, []);

  // The dialog's own scrollbar also has the dialog as its target, so look at the position
  const isOutside = (e) => {
    const box = ref.current.getBoundingClientRect();
    return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
  };

  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? "dialog--wide" : ""}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current && isOutside(e)) onClose();
      }}
    >
      <div className="dialog__box">
        <div className="dialog__head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="dialog__body">{children}</div>
        {actions && <div className="dialog__actions">{actions}</div>}
      </div>
    </dialog>
  );
}
