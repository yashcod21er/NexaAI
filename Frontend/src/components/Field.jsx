import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

// A labelled input with its hint, or what is wrong with it, underneath
export default function Field({ id, label, error, hint, children }) {
  const note = error || hint;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {note && (
        <p id={`${id}-note`} className={error ? "field__error" : undefined}>
          {note}
        </p>
      )}
    </div>
  );
}

export function PasswordInput(props) {
  const [isShown, setIsShown] = useState(false);
  return (
    <div className="field__password">
      <input type={isShown ? "text" : "password"} {...props} />
      <button type="button" onClick={() => setIsShown(!isShown)} aria-label={isShown ? "Hide password" : "Show password"}>
        {isShown ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}
