import "dotenv/config";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";

if (process.env.JWT_SECRET) {
  console.log("JWT_SECRET already configured. No changes made.");
} else {
  appendFileSync(
    ".env",
    "\nJWT_SECRET=" + randomBytes(32).toString("hex") + "\n",
    { mode: 0o600 },
  );
  console.log("JWT signing secret generated in .env. Keep this file private.");
}
