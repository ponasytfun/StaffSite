// Makes (or resets) an admin account, the site's way in for founders and developers without the staff bot.
//   npm run create-admin -- <MinecraftName> <founder|owner|other> [--local]
// The random password is printed once, in this terminal only. It is stored only as a PBKDF2 hash, never written to a
// file or a log. Without --local it writes to the D1 database on Cloudflare (sign in first with `npx wrangler login`).
import { pbkdf2Sync, randomBytes, randomInt } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const [name, title] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const local = process.argv.includes("--local");
if (!/^[A-Za-z0-9_]{3,16}$/.test(name ?? "") || !["founder", "owner", "other"].includes(title ?? "")) {
  console.error("Usage: npm run create-admin -- <MinecraftName> <founder|owner|other> [--local]");
  process.exit(2);
}
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const password = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const salt = randomBytes(16);
const hash = `pbkdf2-sha256$100000$${salt.toString("base64")}$${pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("base64")}`;
const role = title === "other" ? "admin" : "founder";
const now = Date.now();
const key = name.toLowerCase();
// Every value is checked above or made here (name: letters, digits, _; hash: base64 and $), so none can break the quotes.
const sql = `INSERT INTO accounts (name_key, name, uuid, role, kind, admin_title, diary_url, password_hash, password_set_at, disabled, created_at)
VALUES ('${key}', '${name}', NULL, '${role}', 'admin', '${title}', NULL, '${hash}', ${now}, 0, ${now})
ON CONFLICT(name_key) DO UPDATE SET kind = 'admin', admin_title = excluded.admin_title, role = excluded.role,
  password_hash = excluded.password_hash, password_set_at = excluded.password_set_at, disabled = 0;
DELETE FROM sessions WHERE name_key = '${key}';`;

// The SQL holds only the hash; it goes to a private temporary folder that is cleared right after.
const dir = mkdtempSync(join(tmpdir(), "staffsite-"));
const file = join(dir, "admin.sql");
try {
  writeFileSync(file, sql);
  // On Windows npx is a .cmd file and needs a shell; the one argument that is not fixed text is quoted.
  const win = process.platform === "win32";
  const cmd = `npx wrangler d1 execute staffsite ${local ? "--local" : "--remote"} --file "${file}" --yes`;
  const r = win ? spawnSync(cmd, { stdio: ["ignore", "ignore", "inherit"], shell: true })
    : spawnSync("npx", ["wrangler", "d1", "execute", "staffsite", local ? "--local" : "--remote", "--file", file, "--yes"],
      { stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0) {
    console.error("wrangler could not write the account; nothing was changed.");
    process.exit(1);
  }
} finally {
  rmSync(file, { force: true });
  rmSync(dir, { recursive: true, force: true });
}
console.log(`Admin account ready: ${name} (${title}${local ? ", local database" : ""}).`);
console.log(`Password, shown only this once: ${password}`);
console.log("Sign in and change it under My account.");
