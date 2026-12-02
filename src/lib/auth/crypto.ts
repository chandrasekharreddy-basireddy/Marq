import crypto from "crypto";
import { promisify } from "util";

const scryptAsync = promisify(crypto.scrypt);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function getPepper(): string {
  const pepper = process.env.AUTH_PEPPER;
  if (pepper && pepper.length >= 16) return pepper;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_PEPPER environment variable must be set (min 16 chars) in production.");
  }
  return "marq-local-dev-pepper-do-not-use-in-prod";
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  if (typeof password !== "string" || password.length < 10) {
    return { valid: false, error: "Password must be at least 10 characters long." };
  }
  if (password.length > 128) {
    return { valid: false, error: "Password must be 128 characters or fewer." };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      error: "Password must include at least one uppercase letter, one lowercase letter, and one number.",
    };
  }
  return { valid: true };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, KEY_LEN)) as Buffer;
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString("hex")}`;
}

// Dummy hash used when an email does not exist so login timing stays constant
const DUMMY_SALT = "00112233445566778899aabbccddeeff";

export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  if (!storedHash) {
    await scryptAsync(password, DUMMY_SALT, KEY_LEN);
    return false;
  }
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }
  const [, , , , salt, hashHex] = parts;
  const derived = (await scryptAsync(password, salt, KEY_LEN)) as Buffer;
  const expected = Buffer.from(hashHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateOtpCode(): string {
  // Cryptographically secure 6-digit numeric OTP
  return crypto.randomInt(100000, 1000000).toString();
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSecretToken(rawToken: string, domainScope: "otp" | "session"): string {
  return crypto
    .createHmac("sha256", getPepper())
    .update(`${domainScope}:${rawToken}`)
    .digest("hex");
}
