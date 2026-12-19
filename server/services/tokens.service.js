import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { db } from "../config/database.js";
import { check } from "../utils/validation.js";

const issuer = "ayudravya-inventory";
const audience = "ayudravya-api";
const accessSeconds = 900;
const refreshSeconds = 7 * 24 * 3600;
const algorithm = "HS256";
const secret = process.env.JWT_SECRET;
if (!/^[a-f0-9]{64}$/i.test(secret || "")) {
  throw new Error(
    "JWT_SECRET must contain 32 random bytes encoded as 64 hex characters. Run npm run jwt:init.",
  );
}
const key = Buffer.from(secret, "hex");
const refreshDigest = (value) =>
  "jwt:" + createHash("sha256").update(value).digest("hex");
const invalid = "Invalid, expired or revoked token.";

async function issue(client, email, expires) {
  const refreshToken = randomBytes(32).toString("hex");
  const sid = refreshDigest(refreshToken);
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(
    now + accessSeconds,
    Math.floor(expires.getTime() / 1000),
  );
  check(exp > now, invalid, 401);
  const accessToken = await new SignJWT({ role: "ADMIN", sid })
    .setProtectedHeader({ alg: algorithm, typ: "at+jwt" })
    .setSubject("1")
    .setIssuer(issuer)
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(key);
  await client.session.create({ data: { digest: sid, expires } });
  return {
    owner: true,
    role: "ADMIN",
    admin: { id: 1, email, role: "ADMIN" },
    tokenType: "Bearer",
    accessToken,
    expiresIn: exp - now,
    refreshToken,
    refreshExpiresAt: expires,
  };
}

export async function startSession(email) {
  await db.session.deleteMany({ where: { expires: { lte: new Date() } } });
  return issue(db, email, new Date(Date.now() + refreshSeconds * 1000));
}

export async function verifyAccess(value) {
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(value, key, {
      algorithms: [algorithm],
      issuer,
      audience,
      subject: "1",
      typ: "at+jwt",
      requiredClaims: ["exp", "iat", "jti", "sid", "role"],
      maxTokenAge: accessSeconds,
    }));
  } catch {
    check(false, invalid, 401);
  }
  check(
    claims.role === "ADMIN" &&
      typeof claims.sid === "string" &&
      /^jwt:[a-f0-9]{64}$/.test(claims.sid),
    invalid,
    401,
  );
  const session = await db.session.findUnique({
    where: { digest: claims.sid },
    select: { expires: true },
  });
  check(session && session.expires > new Date(), invalid, 401);
  return { id: 1, role: claims.role, sid: claims.sid };
}

export async function rotate(refreshToken) {
  check(
    typeof refreshToken === "string" && /^[a-f0-9]{64}$/.test(refreshToken),
    invalid,
    401,
  );
  const digest = refreshDigest(refreshToken);
  return db.$transaction(
    async (t) => {
      // Only one concurrent request can consume the old token.
      const prior = await t.session.findUnique({ where: { digest } });
      check(prior && prior.expires > new Date(), invalid, 401);
      const consumed = await t.session.deleteMany({ where: { digest } });
      check(consumed.count === 1, invalid, 401);
      const admin = await t.owner.findUnique({
        where: { id: 1 },
        select: { email: true },
      });
      check(admin?.email, invalid, 401);
      return issue(t, admin.email, prior.expires);
    },
    { timeout: 20000 },
  );
}

export async function revoke(digest) {
  await db.session.deleteMany({ where: { digest } });
}
