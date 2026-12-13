import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api } from "../services/api";
import Field, { PasswordInput } from "./Field";
import Logo from "./Logo";
import Shapes from "./Shapes";
import { MIN_PASSWORD } from "../services/password";

export default function AuthPage({ mode, onSwitchMode, onAuthSuccess, onBack }) {
  const isSignup = mode === "signup";
  const [values, setValues] = useState({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const headingRef = useRef(null);
  const requestRef = useRef(null);

  // The button that opened this screen is gone: start keyboards and screen readers at its heading
  useEffect(() => {
    headingRef.current.focus();
  }, [mode]);

  // Leaving the page gives up on a login that is still under way
  useEffect(() => () => requestRef.current?.abort(), []);

  const inputProps = (id) => ({
    id,
    name: id,
    value: values[id],
    onChange: (e) => {
      setValues({ ...values, [id]: e.target.value });
      if (errors[id]) setErrors({ ...errors, [id]: undefined });
    },
    "aria-invalid": Boolean(errors[id]) || undefined,
    "aria-describedby": errors[id] || (id === "password" && isSignup) ? `${id}-note` : undefined,
  });

  const submit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = values.name.trim();
    const email = values.email.trim().toLowerCase();
    const { password } = values;

    const found = {};
    if (isSignup && !name) found.name = "Write your name.";
    if (!/^\S+@\S+\.\S+$/.test(email)) found.email = "Write an email address, like name@example.com.";
    if (!password) found.password = "Write your password.";
    else if (isSignup && password.length < MIN_PASSWORD) found.password = `Use at least ${MIN_PASSWORD} characters.`;
    setErrors(found);
    setFormError("");
    const [first] = Object.keys(found);
    if (first) {
      form.elements[first].focus();
      return;
    }

    setIsSending(true);
    const request = new AbortController();
    requestRef.current = request;
    const { signal } = request;
    try {
      const res = isSignup
        ? await api.register({ name, email, password, signal })
        : await api.login({ email, password, signal });
      if (!res?.user) throw new Error("The server sent an unexpected answer. Please try again.");
      onAuthSuccess(res.user, isSignup);
    } catch (err) {
      if (signal.aborted) return;
      // fetch rejects with a TypeError when the server cannot be reached
      setFormError(
        err instanceof TypeError ? "The server can’t be reached. Check your connection and try again." : err.message
      );
      setIsSending(false);
    }
  };

  const switchTo = (next) => {
    setErrors({});
    setFormError("");
    onSwitchMode(next);
  };

  const action = isSignup ? "Create account" : "Log in";

  return (
    <div className="auth">
      <Shapes layout="auth" />
      <header className="auth__head">
        <button type="button" className="btn btn--quiet" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Back to chat
        </button>
      </header>
      <main className="auth__main">
        <Logo size={32} />
        <h1 ref={headingRef} tabIndex={-1}>
          {isSignup ? "Create your account" : "Log in to NexaAI"}
        </h1>
        <p>
          {isSignup
            ? "Your chats are saved to your account, so you can open them on any device."
            : "Open your saved chats and carry on."}
        </p>
        <form onSubmit={submit} noValidate>
          {isSignup && (
            <Field id="name" label="Name" error={errors.name}>
              <input type="text" autoComplete="name" {...inputProps("name")} />
            </Field>
          )}
          <Field id="email" label="Email address" error={errors.email}>
            <input type="email" autoComplete="email" {...inputProps("email")} />
          </Field>
          <Field
            id="password"
            label="Password"
            error={errors.password}
            hint={isSignup ? `At least ${MIN_PASSWORD} characters, and not a common password.` : undefined}
          >
            <PasswordInput autoComplete={isSignup ? "new-password" : "current-password"} {...inputProps("password")} />
          </Field>
          {formError && (
            <p className="auth__error" role="alert">
              {formError}
            </p>
          )}
          <button type="submit" className="btn btn--primary btn--full" disabled={isSending}>
            {isSending ? "One moment" : action}
          </button>
        </form>
        <p className="auth__switch">
          {isSignup ? "Already have an account?" : "New to NexaAI?"}{" "}
          <button type="button" onClick={() => switchTo(isSignup ? "login" : "signup")}>
            {isSignup ? "Log in" : "Create an account"}
          </button>
        </p>
      </main>
    </div>
  );
}
