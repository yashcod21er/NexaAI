import { useState } from "react";
import Dialog from "./Dialog";
import SecuritySettings from "./SecuritySettings";
import { MODELS } from "../services/models";
import { getTheme, setTheme } from "../services/theme";

const THEMES = [
  { id: "system", name: "Same as device" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];

function Choice({ legend, name, options, value, onChange }) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.id}>
          <input type="radio" name={name} checked={option.id === value} onChange={() => onChange(option.id)} />
          <span>
            {option.name}
            {option.detail && <small>{option.detail}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export default function SettingsModal({
  onClose,
  model,
  onSelectModel,
  chatCount,
  onDeleteAll,
  backendOnline,
  currentUser,
  onAccountDeleted,
}) {
  const [theme, setThemeChoice] = useState(getTheme);

  return (
    <Dialog title="Settings" onClose={onClose}>
      <Choice
        legend="Theme"
        name="theme"
        options={THEMES}
        value={theme}
        onChange={(id) => {
          setThemeChoice(id);
          setTheme(id);
        }}
      />
      <Choice legend="Model" name="model" options={MODELS} value={model} onChange={onSelectModel} />
      <div className="setting">
        <div>
          <h3>Delete all chats</h3>
          <p>
            {chatCount === 0
              ? "You have no chats."
              : `You have ${chatCount} ${chatCount === 1 ? "chat" : "chats"} in your list.`}
          </p>
        </div>
        <button type="button" className="btn btn--danger" onClick={onDeleteAll} disabled={chatCount === 0}>
          Delete all
        </button>
      </div>
      {currentUser && <SecuritySettings email={currentUser.email} onAccountDeleted={onAccountDeleted} />}
      <p className="setting__status">
        {backendOnline ? "Connected to the NexaAI server." : "The NexaAI server can’t be reached. It may be starting up."}
      </p>
    </Dialog>
  );
}
