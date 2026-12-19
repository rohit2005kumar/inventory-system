import { neonUrl } from "./neon.js";
import { PrismaClient } from "@prisma/client";
const url = neonUrl();
const schema = url.searchParams.get("schema") || "public";
if (!/^[a-zA-Z_][a-zA-Z_0-9]{0,62}$/.test(schema))
  throw Error("Invalid Neon schema.");
export const db = new PrismaClient({ datasourceUrl: url.href });
// Single warehouse. Serialize short writes, never wait on the courier inside a transaction.
export const write = (fn, id) =>
  db.$transaction(
    async (t) => {
      // Pooled connections can have a different search path for raw SQL.
      await t.$queryRaw`SELECT set_config('search_path',quote_ident(${schema}),true)`;
      await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${schema}),42801377)`;
      if (id)
        await t.$queryRaw`SELECT id FROM "Order" WHERE id=${id} FOR UPDATE`;
      return fn(t);
    },
    { timeout: 20000, maxWait: 10000 },
  );
