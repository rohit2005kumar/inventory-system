import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { directUrl } from "../server/config/neon.js";

// Use a fresh schema in the configured Neon database, never clear an existing one.
const url = directUrl();
const schema = "ay_test_" + randomBytes(12).toString("hex");
url.searchParams.set("schema", schema);
Object.assign(process.env, {
  NODE_ENV: "test",
  JWT_SECRET: randomBytes(32).toString("hex"),
  APP_ORIGIN: "",
  API_DOMAIN: "",
  TRUST_PROXY_HOPS: "",
  DATABASE_URL: url.href,
});
execFileSync(
  process.execPath,
  ["node_modules/prisma/build/index.js", "migrate", "deploy"],
  { stdio: "pipe" },
);
const { db, write } = await import("../server/config/database.js");
const [row] = await write((t) =>
  t.$queryRawUnsafe("SELECT current_schema() AS name"),
);
if (row.name !== schema) {
  await cleanup();
  throw Error("Isolated schema check failed");
}
export async function cleanup() {
  try {
    if (!/^ay_test_[0-9a-f]{24}$/.test(schema))
      throw Error("Unexpected schema");
    await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  } finally {
    await db.$disconnect();
  }
}
