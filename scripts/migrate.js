import { execFileSync } from "node:child_process";
import { directUrl } from "../server/config/neon.js";

execFileSync(
  process.execPath,
  ["node_modules/prisma/build/index.js", "migrate", "deploy"],
  {
    env: { ...process.env, DATABASE_URL: directUrl().href },
    stdio: "inherit",
  },
);
