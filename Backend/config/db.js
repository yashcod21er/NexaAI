import dns from "node:dns";
import mongoose from "mongoose";
import "./env.js";

// Force IPv4 preference across all Node.js outbound connections to avoid IPv6 drops/timeouts
try {
  dns.setDefaultResultOrder("ipv4first");
  dns.setServers(["8.8.8.8", "1.1.1.1", "8.8.4.4"]);
} catch (e) {
  console.warn("DNS setup warning:", e.message);
}

let isConnecting = false;
let warnedNoUri = false;

// Ignores unset values and the non-URI placeholders from .env.example
const readUri = (name) => {
  const value = (process.env[name] || "").trim();
  return /^mongodb(\+srv)?:\/\//.test(value) ? value : null;
};

export const isDbConfigured = () => Boolean(readUri("MONGODB_URI") || readUri("MONGODB_FALLBACK_URI"));

const connectDB = async () => {
  if (isConnecting || mongoose.connection.readyState === 1) return mongoose.connection;

  const fallbackUri = readUri("MONGODB_FALLBACK_URI");
  const targetUri = readUri("MONGODB_URI") || fallbackUri;

  if (!targetUri) {
    if (!warnedNoUri) {
      warnedNoUri = true;
      console.warn(
        "⚠️ MONGODB_URI is not set to a mongodb:// or mongodb+srv:// URI. Using in-memory storage: all data is lost on restart."
      );
    }
    return null;
  }

  isConnecting = true;

  try {
    const conn = await mongoose.connect(targetUri, {
      dbName: process.env.MONGODB_DB_NAME || "nexaai",
      serverSelectionTimeoutMS: 5000,
    });
    console.log(`🍃 MongoDB Connected: ${conn.connection.host}`);
    isConnecting = false;
    return conn;
  } catch (err) {
    if (fallbackUri && fallbackUri !== targetUri && targetUri.startsWith("mongodb+srv://")) {
      try {
        const fallbackConn = await mongoose.connect(fallbackUri, {
          dbName: process.env.MONGODB_DB_NAME || "nexaai",
          serverSelectionTimeoutMS: 5000,
        });
        console.log(`🍃 MongoDB Connected (Direct ReplicaSet): ${fallbackConn.connection.host}`);
        isConnecting = false;
        return fallbackConn;
      } catch (fallbackErr) {
        // Handled below
      }
    }

    console.warn(`⚠️ MongoDB connection unavailable (${err.message}).`);
    console.warn(`ℹ️ Using in-memory storage until the database is reachable: data saved now is lost on restart.`);
    isConnecting = false;

    // Retry connection in background every 15 seconds without blocking the server
    setTimeout(connectDB, 15000);
  }
};

export default connectDB;
