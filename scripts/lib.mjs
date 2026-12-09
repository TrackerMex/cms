import { webcrypto as crypto } from "node:crypto";

const toHex = (b) => Buffer.from(b).toString("hex");

/** Mismo formato que src/worker/lib/password.ts */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return `pbkdf2$100000$${toHex(salt)}$${toHex(bits)}`;
}

/** Literal SQL seguro para SQLite. */
export const q = (v) =>
  v === null || v === undefined ? "NULL"
    : typeof v === "number" || typeof v === "boolean" ? String(Number(v))
    : `'${String(v).replaceAll("'", "''")}'`;

export function randomPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(14)), (n) => alphabet[n % alphabet.length]).join("");
}
