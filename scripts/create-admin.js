import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { db } from "../server/config/database.js";
import {
  hasOwner,
  createAdmin,
  linkAdminEmail,
  normalizeEmail,
} from "../server/services/auth.service.js";

async function promptEmail() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return normalizeEmail(await rl.question("Admin email: "));
  } finally {
    rl.close();
  }
}

async function promptPassword() {
  if (!process.stdin.isTTY)
    throw new Error("Run this command in an interactive terminal.");
  const sink = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output: sink,
    terminal: true,
    historySize: 0,
  });
  const abort = new AbortController();
  rl.on("SIGINT", () => abort.abort());
  const ask = async (label) => {
    process.stdout.write(label);
    const answer = await rl.question("", { signal: abort.signal });
    process.stdout.write("\n");
    return answer;
  };
  try {
    const password = await ask(
      "New admin password (12–200 characters, hidden): ",
    );
    if (password !== (await ask("Confirm password: ")))
      throw new Error("Passwords do not match.");
    return password;
  } finally {
    rl.close();
  }
}
try {
  if (process.argv.includes("--link-email")) {
    await linkAdminEmail(await promptEmail());
    console.log("Email linked. Sign in with your existing password.");
  } else {
    if (await hasOwner())
      throw new Error(
        "Admin already exists. For first-time email setup use npm run admin:set-email.",
      );
    const email = await promptEmail();
    await createAdmin(email, await promptPassword());
    console.log("Admin created. Sign in with your email and password.");
  }
} catch (error) {
  console.error(
    error.code === "P2002"
      ? "An admin already exists."
      : error.status || error.name === "Error"
        ? error.message
        : "Admin creation failed. Check Neon connectivity and migrations.",
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
