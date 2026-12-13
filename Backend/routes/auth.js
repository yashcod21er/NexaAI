import { randomUUID } from "node:crypto";
import express from "express";
import {
  createUser,
  deleteUser,
  findUser,
  isWritable,
  StorageUnavailableError,
  updateUser,
} from "../services/userStore.js";
import { createToken, requireAuth } from "../utils/authMiddleware.js";
import { checkPassword, hashPassword, passwordProblem } from "../utils/password.js";
import { deleteThreadsOf } from "./chats.js";

const router = express.Router();

const EMAIL_TAKEN = "An account with this email already exists. Please log in.";
const UNAVAILABLE = "Accounts can't be reached right now. Please try again in a minute.";

const publicUser = ({ userId, name, email }) => ({ userId, name, email });

const fail = (res, status, error) => res.status(status).json({ success: false, error });

const isText = (value) => typeof value === "string" && value.trim() !== "";

// Details of unexpected errors stay in the server log
const handle = (action, run) => async (req, res) => {
  try {
    await run(req, res);
  } catch (error) {
    if (error instanceof StorageUnavailableError) {
      return fail(res, 503, UNAVAILABLE);
    }
    console.error(`${action} error:`, error);
    fail(res, 500, "Something went wrong. Please try again.");
  }
};

router.post(
  "/register",
  handle("Registration", async (req, res) => {
    const { name, email, password } = req.body ?? {};
    if (!isText(name)) return fail(res, 400, "Name is required");
    if (!isText(email)) return fail(res, 400, "Email is required");

    const details = { name: name.trim().slice(0, 100), email: email.trim().toLowerCase() };
    if (details.email.length > 254 || !/^\S+@\S+\.\S+$/.test(details.email)) {
      return fail(res, 400, "Please enter a valid email address");
    }
    const problem = passwordProblem(password, details);
    if (problem) return fail(res, 400, problem);
    if (await findUser({ email: details.email })) return fail(res, 409, EMAIL_TAKEN);

    let user;
    try {
      user = await createUser({
        ...details,
        userId: `user_${randomUUID()}`,
        password: await hashPassword(password),
        tokenVersion: 0,
      });
    } catch (err) {
      if (err.code === 11000) return fail(res, 409, EMAIL_TAKEN);
      throw err;
    }

    res.status(201).json({
      success: true,
      message: "Account created successfully",
      token: createToken(user),
      user: publicUser(user),
    });
  })
);

router.post(
  "/login",
  handle("Login", async (req, res) => {
    const { email, password } = req.body ?? {};
    if (!isText(email) || typeof password !== "string" || !password) {
      return fail(res, 400, "Email and password are required");
    }

    const user = await findUser({ email: email.trim().toLowerCase() });
    // Not "wrong password": without the database there is no telling
    if (user === undefined) return fail(res, 503, UNAVAILABLE);
    if (!(await checkPassword(password, user))) return fail(res, 401, "Invalid email or password");

    res.json({
      success: true,
      message: "Logged in successfully",
      token: createToken(user),
      user: publicUser(user),
    });
  })
);

// Current user profile (token validation)
router.get("/me", requireAuth, (req, res) => {
  // Without an account the database is down: answer from the verified token
  res.json({ success: true, user: publicUser(req.account || req.user) });
});

// ==========================================
// Account security. Wrong passwords answer 403: a 401 would mean the session itself is over.
// ==========================================
const requireAccount = [
  requireAuth,
  (req, res, next) => {
    if (!req.account || !isWritable(req.account)) return fail(res, 503, UNAVAILABLE);
    next();
  },
];

// Signs out every device, then starts a new session for the one that asked
const renewSessions = async (res, account, changes = {}) => {
  const user = await updateUser(account, { ...changes, tokenVersion: (account.tokenVersion || 0) + 1 });
  // Another device signed this one out in the meantime
  if (!user) return fail(res, 401, "Unauthorized: Invalid or expired token");
  res.json({ success: true, token: createToken(user), user: publicUser(user) });
};

router.post(
  "/password",
  requireAccount,
  handle("Password change", async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || !currentPassword) {
      return fail(res, 400, "Your current password is required");
    }
    if (!(await checkPassword(currentPassword, req.account))) {
      return fail(res, 403, "Your current password is not right");
    }
    const problem = passwordProblem(newPassword, req.account);
    if (problem) return fail(res, 400, problem);
    if (newPassword === currentPassword) return fail(res, 400, "The new password is the same as the current one");

    await renewSessions(res, req.account, { password: await hashPassword(newPassword) });
  })
);

router.post(
  "/logout-others",
  requireAccount,
  handle("Log out others", async (req, res) => {
    await renewSessions(res, req.account);
  })
);

router.post(
  "/delete-account",
  requireAccount,
  handle("Account deletion", async (req, res) => {
    const { password } = req.body ?? {};
    if (typeof password !== "string" || !password) return fail(res, 400, "Your password is required");
    if (!(await checkPassword(password, req.account))) return fail(res, 403, "Your password is not right");

    // Chats first: if that fails the account is still there to try again
    await deleteThreadsOf(req.account.userId);
    await deleteUser(req.account);
    res.json({ success: true, message: "Account deleted" });
  })
);

export default router;
