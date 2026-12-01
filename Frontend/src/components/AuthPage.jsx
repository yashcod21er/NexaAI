import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Eye, EyeOff } from "lucide-react";
import { api } from "../services/api";
import NexaLogo from "./NexaLogo";
import "../styles/auth.css";

const MIN_PASSWORD_LENGTH = 6;

const COPY = {
  login: {
    heading: "Log in",
    intro: "Use the email and password for your NexaAI account.",
    submit: "Log in",
    pending: "Logging in…",
    switchPrompt: "No account yet?",
    switchAction: "Create an account",
    otherMode: "signup",
  },
  signup: {
    heading: "Create your account",
    intro: "Save your chats and open them from any device.",
    submit: "Create account",
    pending: "Creating account…",
    switchPrompt: "Already have an account?",
    switchAction: "Log in",
    otherMode: "login",
  },
};

// Errors keyed by field name, in the order the fields appear on screen
const validate = ({ mode, name, email, emailMalformed, password }) => {
  const errors = {};
  if (mode === "signup" && !name) errors.name = "Enter your name.";
  if (!email) errors.email = "Enter your email address.";
  else if (emailMalformed) errors.email = "Enter a valid email address.";
  if (!password) {
    errors.password = mode === "signup" ? "Enter a password." : "Enter your password.";
  } else if (mode === "signup" && password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return errors;
};

// fetch() and JSON parsing fail with browser wording that means nothing to the user
const toMessage = (err, mode) => {
  if (err instanceof TypeError) {
    return "Could not reach the server. Check your connection and try again.";
  }
  if (err instanceof SyntaxError) {
    return "The server sent an unexpected response. Please try again.";
  }
  return (
    err?.message ||
    (mode === "signup"
      ? "Your account could not be created. Please try again."
      : "You could not be logged in. Please try again.")
  );
};

function Field({ id, label, hint, error, inputClassName = "", children, ...inputProps }) {
  const note = error || hint;
  const noteId = `${id}-note`;
  return (
    <div className="nx-auth-field">
      <label className="nx-auth-label" htmlFor={id}>{label}</label>
      <div className="nx-auth-control">
        <input
          id={id}
          className={`nx-auth-input ${inputClassName}`}
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
          {...inputProps}
        />
        {children}
      </div>
      {note && (
        <p id={noteId} className={error ? "nx-auth-note nx-auth-note--error" : "nx-auth-note"}>
          {note}
        </p>
      )}
    </div>
  );
}

export default function AuthPage({
  initialMode = "login",
  onAuthSuccess,
  onBack,
  onSwitchMode,
}) {
  const [mode, setMode] = useState(initialMode); // "login" | "signup"
  const [prevInitialMode, setPrevInitialMode] = useState(initialMode);
  const [values, setValues] = useState({ name: "", email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [pending, setPending] = useState(false);

  const pageRef = useRef(null);
  const formRef = useRef(null);
  const submitRef = useRef(null);
  const pendingRef = useRef(false); // Blocks a second submit before the next render

  const isSignup = mode === "signup";
  const copy = isSignup ? COPY.signup : COPY.login;

  const changeMode = (newMode) => {
    setMode(newMode);
    setErrors({});
    setServerError("");
    setShowPassword(false);
  };

  if (initialMode !== prevInitialMode) {
    setPrevInitialMode(initialMode);
    if (initialMode !== mode) changeMode(initialMode);
  }

  // Give focus back to whatever opened the page
  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener?.isConnected) opener.focus?.();
    };
  }, []);

  // Start at the first field, on open and after switching mode
  useEffect(() => {
    formRef.current?.querySelector("input")?.focus();
  }, [mode]);

  // The submit button can lose focus while it is disabled
  useEffect(() => {
    if (serverError && !pageRef.current?.contains(document.activeElement)) {
      submitRef.current?.focus();
    }
  }, [serverError]);

  // Escape leaves; Tab stays inside because the app is still mounted behind this page
  useEffect(() => {
    const handleKeydown = (e) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        if (!pendingRef.current) onBack?.();
        return;
      }
      if (e.key !== "Tab") return;

      const page = pageRef.current;
      const items = page?.querySelectorAll("button:not(:disabled), input:not(:disabled)");
      if (!items?.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      // Focus on something disabled cannot be tabbed from reliably either
      const lost = !page.contains(active) || active.disabled;
      if (e.shiftKey && (lost || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (lost || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeydown);
    return () => document.removeEventListener("keydown", handleKeydown);
  }, [onBack]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
    setServerError("");
  };

  const handleSwitch = () => {
    changeMode(copy.otherMode);
    onSwitchMode?.(copy.otherMode);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (pendingRef.current) return;

    const fields = e.currentTarget.elements;
    const name = values.name.trim();
    const email = values.email.trim().toLowerCase();
    const { password } = values;

    const found = validate({
      mode,
      name,
      email,
      emailMalformed: fields.namedItem("email").validity.typeMismatch,
      password,
    });
    // Rendered before focus moves, so the message is announced with the field
    flushSync(() => {
      setErrors(found);
      setServerError("");
    });
    const [firstInvalid] = Object.keys(found);
    if (firstInvalid) {
      fields.namedItem(firstInvalid).focus();
      return;
    }

    pendingRef.current = true;
    setPending(true);
    let user;
    try {
      const res = isSignup
        ? await api.register({ name, email, password })
        : await api.login({ email, password });
      if (!res?.success || !res.user) throw new Error(res?.error);
      user = res.user;
    } catch (err) {
      setServerError(toMessage(err, mode));
    }
    pendingRef.current = false;
    setPending(false);
    if (user) onAuthSuccess?.(user);
  };

  return (
    <div
      ref={pageRef}
      className="nx-auth-page"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nx-auth-heading"
      aria-describedby="nx-auth-intro"
    >
      <div className="nx-auth-column">
        <div className="nx-auth-brand">
          <NexaLogo size={28} showText />
        </div>

        <h1 id="nx-auth-heading" className="nx-auth-heading">{copy.heading}</h1>
        <p id="nx-auth-intro" className="nx-auth-intro">{copy.intro}</p>

        <form
          ref={formRef}
          className="nx-auth-form"
          onSubmit={handleSubmit}
          aria-busy={pending}
          noValidate
        >
          {serverError && (
            <p className="nx-auth-alert" role="alert">{serverError}</p>
          )}

          {isSignup && (
            <Field
              id="nx-auth-name"
              name="name"
              label="Name"
              type="text"
              autoComplete="name"
              value={values.name}
              onChange={handleChange}
              readOnly={pending}
              error={errors.name}
            />
          )}

          <Field
            id="nx-auth-email"
            name="email"
            label="Email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={values.email}
            onChange={handleChange}
            readOnly={pending}
            error={errors.email}
          />

          <Field
            id="nx-auth-password"
            name="password"
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete={isSignup ? "new-password" : "current-password"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputClassName="nx-auth-input--password"
            value={values.password}
            onChange={handleChange}
            readOnly={pending}
            hint={isSignup ? `At least ${MIN_PASSWORD_LENGTH} characters` : undefined}
            error={errors.password}
          >
            <button
              type="button"
              className="nx-icon-btn nx-auth-reveal"
              aria-label="Show password"
              aria-pressed={showPassword}
              aria-controls="nx-auth-password"
              title={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((shown) => !shown)}
            >
              {showPassword ? (
                <EyeOff size={18} aria-hidden="true" />
              ) : (
                <Eye size={18} aria-hidden="true" />
              )}
            </button>
          </Field>

          <button
            ref={submitRef}
            type="submit"
            className="nx-btn nx-btn--primary nx-auth-submit"
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? copy.pending : copy.submit}
          </button>
          <span className="nx-sr-only" role="status">{pending ? copy.pending : ""}</span>
        </form>

        <p className="nx-auth-switch">
          <span>{copy.switchPrompt}</span>
          <button type="button" className="nx-auth-link" onClick={handleSwitch} disabled={pending}>
            {copy.switchAction}
          </button>
        </p>

        <div className="nx-auth-guest">
          <button
            type="button"
            className="nx-auth-link nx-auth-link--quiet"
            onClick={() => onBack?.()}
            disabled={pending}
          >
            Continue without an account
          </button>
        </div>
      </div>
    </div>
  );
}
