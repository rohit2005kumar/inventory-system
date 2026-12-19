import "dotenv/config";

export function neonUrl(value = process.env.DATABASE_URL) {
  let url;
  try {
    url = new URL(value);
  } catch {}
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname.endsWith(".neon.tech") ||
    url.searchParams.has("host") ||
    !["require", "verify-full"].includes(url.searchParams.get("sslmode"))
  ) {
    throw new Error(
      "Set DATABASE_URL to your Neon PostgreSQL URL with sslmode=require.",
    );
  }
  return url;
}

// Prisma migrations need a direct connection to the same database.
export function directUrl() {
  const url = neonUrl();
  url.hostname = url.hostname.replace("-pooler.", ".");
  return url;
}
