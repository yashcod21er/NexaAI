import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import NexaLogo from "./NexaLogo";
import { LOGO_VARIANTS, readLogoVariant, saveLogoVariant } from "../constants/logoVariants";
import "../styles/settings.css";

const TABS = [
  { id: "general", label: "General" },
  { id: "appearance", label: "Appearance" },
  { id: "data", label: "Data" },
];

const MODELS = [
  { id: "nexa-4", name: "NexaAI", hint: "Best for most questions" },
  { id: "gemini-3.6", name: "Gemini 3.6 Flash", hint: "Tries Gemini 3.6 Flash first" },
];

// Elements Tab stops at, in order. A radio group is one stop: its checked radio.
const getTabStops = (root) =>
  [...root.querySelectorAll("button:not(:disabled), input:not(:disabled)")].filter(
    (el) => el.tabIndex >= 0 && (el.type !== "radio" || el.checked)
  );

function GeneralPanel({ currentModel, onSelectModel, backendOnline }) {
  return (
    <>
      <fieldset className="nx-set-group">
        <legend className="nx-set-label">Model</legend>
        <div className="nx-set-options">
          {MODELS.map((model) => (
            <label key={model.id} className="nx-set-option">
              <input
                type="radio"
                className="nx-set-radio"
                name="nx-set-model"
                value={model.id}
                checked={currentModel === model.id}
                onChange={() => onSelectModel(model.id)}
              />
              <span className="nx-set-option-text">
                <span>{model.name}</span>
                <span className="nx-set-hint">{model.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="nx-set-row">
        <span className="nx-set-label">Server status</span>
        <span className={backendOnline ? "nx-set-online" : "nx-set-offline"} role="status">
          {backendOnline ? "Online" : "Offline"}
        </span>
      </div>
    </>
  );
}

function AppearancePanel() {
  const [logoVariant, setLogoVariant] = useState(readLogoVariant);

  const selectLogo = (id) => {
    setLogoVariant(id);
    saveLogoVariant(id);
  };

  return (
    <fieldset className="nx-set-group">
      <legend className="nx-set-label">Logo</legend>
      <p className="nx-set-hint">Saved in this browser.</p>
      <div className="nx-set-logos">
        {Object.values(LOGO_VARIANTS).map(({ id, name }) => (
          <label key={id} className="nx-set-logo">
            <NexaLogo size={36} showTile={false} variant={id} />
            <span className="nx-set-logo-name">
              <input
                type="radio"
                className="nx-set-radio"
                name="nx-set-logo"
                value={id}
                checked={logoVariant === id}
                onChange={() => selectLogo(id)}
              />
              {name}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function DataPanel({ deleteState, onAsk, onCancel, onConfirm }) {
  const askRef = useRef(null);
  const wasAsking = useRef(false);

  // Cancelling removes the focused button, so put focus back where it came from
  useEffect(() => {
    if (wasAsking.current && deleteState === "idle") askRef.current?.focus();
    wasAsking.current = deleteState === "ask";
  }, [deleteState]);

  return (
    <div className="nx-set-group">
      <h3 className="nx-set-label">Delete all chats</h3>
      <p className="nx-set-hint">Removes every chat listed in the sidebar.</p>

      {deleteState === "idle" && (
        <button
          ref={askRef}
          type="button"
          className="nx-btn nx-btn--danger nx-set-delete"
          onClick={onAsk}
        >
          Delete all chats
        </button>
      )}

      {deleteState === "ask" && (
        <div className="nx-set-confirm" role="group" aria-labelledby="nx-set-confirm-text">
          <p id="nx-set-confirm-text">Delete all chats? This can’t be undone.</p>
          <div className="nx-set-actions">
            <button type="button" className="nx-btn nx-btn--secondary" onClick={onCancel} autoFocus>
              Cancel
            </button>
            <button type="button" className="nx-btn nx-btn--danger" onClick={onConfirm}>
              Delete all chats
            </button>
          </div>
        </div>
      )}

      <p className="nx-set-hint" role="status">
        {deleteState === "busy" ? "Deleting chats…" : ""}
      </p>
    </div>
  );
}

// Mounted only while open, so focus is captured and returned with its lifetime
function SettingsDialog({ activeTab, onSelectTab, onClose, children }) {
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        // Captured here so the sidebar drawer underneath stays open
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;

      const panel = panelRef.current;
      const stops = getTabStops(panel);
      const first = stops[0];
      const last = stops[stops.length - 1];
      const active = document.activeElement;
      const outside = active === panel || !panel.contains(active);

      if (e.shiftKey && (outside || active === first)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && (outside || active === last)) {
        e.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      if (opener?.isConnected) opener.focus?.();
    };
  }, []);

  const handleTabKeyDown = (e) => {
    const index = TABS.findIndex((tab) => tab.id === activeTab);
    const next = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onSelectTab(TABS[next].id);
    document.getElementById(`nx-set-tab-${TABS[next].id}`)?.focus();
  };

  return (
    <div
      className="nx-overlay nx-set-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="nx-set-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nx-set-title"
        tabIndex={-1}
      >
        <header className="nx-set-header">
          <h2 id="nx-set-title" className="nx-set-title">
            Settings
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="nx-icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="nx-set-tabs" role="tablist" aria-label="Settings sections">
          {TABS.map((tab) => {
            const selected = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                id={`nx-set-tab-${tab.id}`}
                type="button"
                role="tab"
                className="nx-set-tab"
                aria-selected={selected}
                aria-controls="nx-set-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={handleTabKeyDown}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          id="nx-set-panel"
          className="nx-set-panel"
          role="tabpanel"
          aria-labelledby={`nx-set-tab-${activeTab}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

export default function SettingsModal({
  isOpen,
  onClose,
  backendOnline,
  onClearAllChats,
  currentModel,
  onSelectModel,
}) {
  const [activeTab, setActiveTab] = useState("general");
  const [deleteState, setDeleteState] = useState("idle"); // "idle" | "ask" | "busy"

  if (!isOpen) return null;

  // An unanswered confirmation never survives leaving the tab or the dialog
  const dropConfirm = () => setDeleteState((state) => (state === "ask" ? "idle" : state));

  const handleClose = () => {
    dropConfirm();
    onClose();
  };

  const handleSelectTab = (id) => {
    dropConfirm();
    setActiveTab(id);
  };

  const handleDeleteAll = async () => {
    // The confirm buttons are about to go away: keep focus inside the dialog
    document.getElementById("nx-set-tab-data")?.focus();
    setDeleteState("busy");
    try {
      await onClearAllChats();
    } finally {
      setDeleteState("idle");
      onClose();
    }
  };

  return (
    <SettingsDialog activeTab={activeTab} onSelectTab={handleSelectTab} onClose={handleClose}>
      {activeTab === "general" && (
        <GeneralPanel
          currentModel={currentModel}
          onSelectModel={onSelectModel}
          backendOnline={backendOnline}
        />
      )}
      {activeTab === "appearance" && <AppearancePanel />}
      {activeTab === "data" && (
        <DataPanel
          deleteState={deleteState}
          onAsk={() => setDeleteState("ask")}
          onCancel={() => setDeleteState("idle")}
          onConfirm={handleDeleteAll}
        />
      )}
    </SettingsDialog>
  );
}
