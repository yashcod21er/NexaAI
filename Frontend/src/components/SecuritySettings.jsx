import { useState } from "react";
import Field, { PasswordInput } from "./Field";
import { api } from "../services/api";
import { MIN_PASSWORD } from "../services/password";

const messageOf = (err) =>
  err instanceof TypeError ? "The server can’t be reached. Check your connection and try again." : err.message;

// One security setting: what it does and a button that opens its form or runs it at once
function Setting({ title, detail, action, isOpen, onClick, disabled, children }) {
  return (
    <>
      <div className="setting">
        <div>
          <h3>{title}</h3>
          <p>{detail}</p>
        </div>
        <button type="button" className="btn" onClick={onClick} disabled={disabled} aria-expanded={children ? isOpen : undefined}>
          {isOpen ? "Cancel" : action}
        </button>
      </div>
      {isOpen && children}
    </>
  );
}

export default function SecuritySettings({ email, onAccountDeleted }) {
  const [open, setOpen] = useState(null); // "password", "delete" or null
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const toggle = (name) => {
    setOpen(open === name ? null : name);
    setError("");
    setDone("");
  };

  const run = async (task, doneMessage) => {
    setIsBusy(true);
    setError("");
    setDone("");
    try {
      await task();
      setOpen(null);
      setDone(doneMessage);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setIsBusy(false);
    }
  };

  const changePassword = (e) => {
    e.preventDefault();
    const { currentPassword, newPassword } = Object.fromEntries(new FormData(e.currentTarget));
    if (!currentPassword) return setError("Write your current password.");
    if (newPassword.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for the new password.`);
    run(
      () => api.changePassword({ currentPassword, newPassword }),
      "Your password is changed. Every other device is logged out."
    );
  };

  const deleteAccount = (e) => {
    e.preventDefault();
    const { password } = Object.fromEntries(new FormData(e.currentTarget));
    if (!password) return setError("Write your password.");
    run(async () => {
      await api.deleteAccount(password);
      onAccountDeleted();
    }, "");
  };

  const problem = error && (
    <p className="field__error" role="alert">
      {error}
    </p>
  );

  return (
    <section className="security" aria-labelledby="security-title">
      <h2 id="security-title">Security</h2>

      <Setting
        title="Password"
        detail="Changing it logs out your other devices."
        action="Change password"
        isOpen={open === "password"}
        onClick={() => toggle("password")}
        disabled={isBusy}
      >
        <form className="security__form" onSubmit={changePassword} noValidate>
          {/* Tells password managers which account this is */}
          <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
          <Field id="currentPassword" label="Current password">
            <PasswordInput autoFocus id="currentPassword" name="currentPassword" autoComplete="current-password" />
          </Field>
          <Field id="newPassword" label="New password" hint={`At least ${MIN_PASSWORD} characters, and not a common password.`}>
            <PasswordInput
              id="newPassword"
              name="newPassword"
              autoComplete="new-password"
              aria-describedby="newPassword-note"
            />
          </Field>
          {problem}
          <button type="submit" className="btn btn--primary" disabled={isBusy}>
            Save new password
          </button>
        </form>
      </Setting>

      <Setting
        title="Other devices"
        detail="Log out everywhere except here, for example after using a shared computer."
        action="Log out others"
        onClick={() => {
          setOpen(null);
          run(() => api.logoutOtherDevices(), "Every other device is logged out.");
        }}
        disabled={isBusy}
      />

      <Setting
        title="Delete account"
        detail="Deletes your account and all its chats for good."
        action="Delete account"
        isOpen={open === "delete"}
        onClick={() => toggle("delete")}
        disabled={isBusy}
      >
        <form className="security__form" onSubmit={deleteAccount} noValidate>
          <Field id="deletePassword" label="Your password">
            <PasswordInput autoFocus id="deletePassword" name="password" autoComplete="current-password" />
          </Field>
          {problem}
          <button type="submit" className="btn btn--danger" disabled={isBusy}>
            Delete my account
          </button>
        </form>
      </Setting>

      {!open && problem}
      <p className="security__done" role="status">
        {done}
      </p>
    </section>
  );
}
