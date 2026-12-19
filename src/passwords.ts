import { b64, sameSecret, unb64 } from "./util";

/**
 * Password hashing with PBKDF2-SHA256 through Web Crypto, the owner's choice for the free Workers plan (bcrypt does not
 * fit its 10 ms of CPU). 100,000 rounds is the most the Workers runtime allows. The stored form names its rounds, so a
 * later plan can raise them and re-hash at the next sign-in.
 */
export const ROUNDS = 100_000;
export const MIN_LENGTH = 10;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

async function derive(password: string, salt: Uint8Array, rounds: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256);
  return new Uint8Array(bits);
}

export async function hash(password: string, rounds = ROUNDS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${rounds}$${b64(salt)}$${b64(await derive(password, salt, rounds))}`;
}

export async function verify(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;
  const rounds = Number(parts[1]);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > ROUNDS) return false;
  const got = await derive(password, unb64(parts[2]!), rounds);
  return sameSecret(b64(got), parts[3]!);
}

/** A random password of 16 characters without look-alikes (0/O, 1/l/I), from the platform's secure random source. */
export function generate(length = 16): string {
  const out: string[] = [];
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < length) {
    for (const x of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (x < limit && out.length < length) out.push(ALPHABET[x % ALPHABET.length]!);
    }
  }
  return out.join("");
}

/** Why a new password chosen by its owner is refused, or null. */
export function weakness(password: string, again: string, name: string): string | null {
  if (password !== again) return "The two new passwords are not the same.";
  if (password.length < MIN_LENGTH) return `The new password needs at least ${MIN_LENGTH} characters.`;
  if (password.length > 128) return "The new password may have at most 128 characters.";
  if (name.length >= 3 && password.toLowerCase().includes(name.toLowerCase())) return "The new password may not contain your name.";
  return null;
}
