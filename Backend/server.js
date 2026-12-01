import "./config/env.js";
import dns from "node:dns";
import createApp from "./app.js";
import connectDB from "./config/db.js";
import { getJwtSecret } from "./config/jwt.js";

// Ensure reliable public DNS resolution and IPv4 preference to avoid ISP IPv6 drops
try {
  dns.setDefaultResultOrder("ipv4first");
  dns.setServers(["8.8.8.8", "1.1.1.1", "8.8.4.4"]);
} catch (e) {
  console.warn("DNS server setup warning:", e.message);
}

// Refuse to start in production without a private signing secret
try {
  getJwtSecret();
} catch (e) {
  console.error(`❌ ${e.message}`);
  process.exit(1);
}

const PORT = process.env.PORT || 5000;

// Connect to MongoDB Database
connectDB();

createApp().listen(PORT, (err) => {
  if (err) {
    console.error(`❌ Could not listen on port ${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`🚀 NexaAI Server listening on http://localhost:${PORT}`);
});
