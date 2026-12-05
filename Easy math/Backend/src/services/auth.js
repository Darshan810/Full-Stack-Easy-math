import crypto from "node:crypto";
import { Counter, User } from "../models.js";
import { databaseReady } from "../database.js";

const AUTH_SECRET = process.env.AUTH_SECRET || crypto.createHash("sha256").update(process.env.MONGODB_URI || "easy-math-dev-secret").digest("hex");
const MASTER_USERNAME = process.env.MASTER_ADMIN_USER || "Shineisadmin";
const MASTER_PASSWORD = process.env.MASTER_ADMIN_PASS || "ShineArEasymath";

export function validatePasswordStrength(password) {
  if (typeof password !== "string" || password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must include at least one uppercase letter.";
  }
  if (!/[a-z]/.test(password)) {
    return "Password must include at least one lowercase letter.";
  }
  if (!/[0-9]/.test(password)) {
    return "Password must include at least one number.";
  }
  return null;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  const expected = Buffer.from(keyHex, "hex");
  const actual = crypto.scryptSync(password, salt, 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function signToken(payload) {
  const data = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", AUTH_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expectedSig = crypto.createHmac("sha256", AUTH_SECRET).update(data).digest("base64url");
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed?.userId || !parsed?.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function registerUser({ name, email, password }) {
  if (!databaseReady()) {
    const err = new Error("Database is unavailable for registration.");
    err.status = 503;
    throw err;
  }
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@gmail\.com$/i.test(cleanEmail)) {
    const err = new Error("Please register using a valid @gmail.com email address.");
    err.status = 400;
    throw err;
  }
  const pwError = validatePasswordStrength(password);
  if (pwError) {
    const err = new Error(pwError);
    err.status = 400;
    throw err;
  }

  const existing = await User.findOne({ email: cleanEmail }).lean();
  if (existing) {
    const err = new Error("An account with this Gmail already exists.");
    err.status = 409;
    throw err;
  }

  const user = await User.create({
    name: String(name || cleanEmail.split("@")[0]).trim().slice(0, 40),
    email: cleanEmail,
    passwordHash: hashPassword(password),
    role: "user",
  });

  const userPayload = { userId: user._id.toString(), name: user.name, email: user.email, role: "user" };
  return { token: signToken(userPayload), user: userPayload };
}

export async function loginUser({ identifier, password }) {
  const id = String(identifier || "").trim();
  const pw = String(password || "");

  // Hidden master admin verification (never exposed in UI)
  if (safeEqual(id, MASTER_USERNAME) && safeEqual(pw, MASTER_PASSWORD)) {
    const adminPayload = {
      userId: "master-admin",
      name: "Shine (Admin)",
      email: "Shineisadmin",
      role: "admin",
    };
    return { token: signToken(adminPayload), user: adminPayload };
  }

  if (!databaseReady()) {
    const err = new Error("Database is unavailable for login.");
    err.status = 503;
    throw err;
  }

  const cleanEmail = id.toLowerCase();
  const user = await User.findOne({ email: cleanEmail, role: "user" });
  if (!user || !verifyPassword(pw, user.passwordHash)) {
    const err = new Error("Invalid Gmail or password.");
    err.status = 401;
    throw err;
  }

  const userPayload = { userId: user._id.toString(), name: user.name, email: user.email, role: "user" };
  return { token: signToken(userPayload), user: userPayload };
}

export async function loginAsGuest() {
  let code = "gs-01";
  let userId = `guest-${crypto.randomUUID()}`;

  if (databaseReady()) {
    const counter = await Counter.findOneAndUpdate(
      { _id: "guest_id" },
      { $inc: { seq: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    const num = String(counter.seq).padStart(2, "0");
    code = `gs-${num}`;
    const user = await User.create({
      name: code,
      email: `${code}@guest.mathmind.local`,
      role: "guest",
      guestCode: code,
    });
    userId = user._id.toString();
  }

  const guestPayload = { userId, name: code, email: code, role: "guest", guestCode: code };
  return { token: signToken(guestPayload), user: guestPayload };
}

export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const queryToken = typeof req.query.token === "string" ? req.query.token.trim() : "";
  const decoded = verifyToken(bearer || queryToken);
  if (!decoded) {
    return res.status(401).json({ error: "Please log in to continue." });
  }
  req.user = decoded;
  return next();
}

export function requireAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (req.user?.role !== "admin") {
      return res.status(403).json({ error: "Admin access required." });
    }
    return next();
  });
}
