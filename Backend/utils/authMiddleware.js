import jwt from "jsonwebtoken";
import { getJwtSecret } from "../config/jwt.js";

// Verifies a Bearer token and returns its payload, or throws
const verifyToken = (authHeader) => {
  const token = authHeader.split(" ")[1];
  const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });
  if (typeof decoded.userId !== "string" || !decoded.userId) {
    throw new Error("Token has no userId");
  }
  return decoded;
};

// Middleware to strictly enforce valid JWT authentication
export const requireAuth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "Unauthorized: Access token missing",
      });
    }

    const decoded = verifyToken(authHeader);

    req.user = decoded;
    req.userId = decoded.userId;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized: Invalid or expired token",
    });
  }
};

// Middleware for routes open to guests. No token means guest, but a token that is invalid or
// expired is rejected: treating it as a guest would silently save a user's chats as guest chats.
export const optionalAuth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const decoded = verifyToken(authHeader);
      req.user = decoded;
      req.userId = decoded.userId;
    }
  } catch {
    return res.status(401).json({
      success: false,
      error: "Unauthorized: Invalid or expired token",
    });
  }
  next();
};
