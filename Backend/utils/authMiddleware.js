import jwt from "jsonwebtoken";
import { getJwtSecret } from "../config/jwt.js";
import { findUser } from "../services/userStore.js";

// Raising an account's tokenVersion signs out every session made before
export const createToken = (user) =>
  jwt.sign(
    { userId: user.userId, email: user.email, name: user.name, v: user.tokenVersion || 0 },
    getJwtSecret(),
    { algorithm: "HS256", expiresIn: "30d" }
  );

// Verifies a Bearer token and identifies the request with it, or throws
const authenticate = async (req) => {
  const token = req.headers.authorization.split(" ")[1];
  const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });
  if (typeof decoded.userId !== "string" || !decoded.userId) {
    throw new Error("Token has no userId");
  }

  const account = await findUser({ userId: decoded.userId });
  if (account === null) throw new Error("The account was deleted");
  // undefined: the database is down, so the signature is all there is to go by
  if (account && (account.tokenVersion || 0) !== (decoded.v || 0)) throw new Error("The session was signed out");

  req.user = decoded;
  req.userId = decoded.userId;
  req.account = account;
};

const hasToken = (req) => Boolean(req.headers.authorization?.startsWith("Bearer "));

const reject = (res, error) => res.status(401).json({ success: false, error });

// Middleware to strictly enforce valid JWT authentication
export const requireAuth = async (req, res, next) => {
  if (!hasToken(req)) return reject(res, "Unauthorized: Access token missing");
  try {
    await authenticate(req);
  } catch {
    return reject(res, "Unauthorized: Invalid or expired token");
  }
  next();
};

// Middleware for routes open to guests. No token means guest, but a token that is invalid or
// expired is rejected: treating it as a guest would silently save a user's chats as guest chats.
export const optionalAuth = (req, res, next) => (hasToken(req) ? requireAuth(req, res, next) : next());
