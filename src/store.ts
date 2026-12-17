import type { Account, AdminTitle, Kind } from "./rules";
import { generate, hash } from "./passwords";
import { randomToken, sha256 } from "./util";

/** Everything the site keeps in D1: accounts, sessions and the throttle's failures. */

interface Row {
  name: string; uuid: string | null; role: string; kind: Kind; admin_title: AdminTitle | null; diary_url: string | null;
  password_hash: string; password_set_at: number; disabled: number; created_at: number; last_login_at: number;
}

const toAccount = (r: Row): Account => ({
  name: r.name, uuid: r.uuid, role: r.role, kind: r.kind, adminTitle: r.admin_title, diaryUrl: r.diary_url,
  passwordSetAt: r.password_set_at, disabled: r.disabled === 1, createdAt: r.created_at, lastLoginAt: r.last_login_at,
});

export const SESSION_HOURS = 12;
export const THROTTLE_LIMIT = 5;
export const THROTTLE_WINDOW_MS = 15 * 60 * 1000;

export class Store {
  constructor(private readonly db: D1Database) {}

  async find(name: string): Promise<Account | null> {
    const r = await this.db.prepare("SELECT * FROM accounts WHERE name_key = ?").bind(name.toLowerCase()).first<Row>();
    return r ? toAccount(r) : null;
  }

  async passwordHash(name: string): Promise<string | null> {
    return (await this.db.prepare("SELECT password_hash FROM accounts WHERE name_key = ?").bind(name.toLowerCase())
      .first<{ password_hash: string }>())?.password_hash ?? null;
  }

  async all(): Promise<Account[]> {
    const { results } = await this.db.prepare("SELECT * FROM accounts ORDER BY kind, name_key").all<Row>();
    return results.map(toAccount);
  }

  /** Creates or updates a staff account. A new account gets a password, returned once and stored only as a hash. */
  async upsertStaff(name: string, uuid: string | null, role: string, diaryUrl: string | null, now: number)
    : Promise<{ created: boolean; account: Account; password: string | null }> {
    const existing = await this.find(name);
    if (existing) {
      await this.db.prepare("UPDATE accounts SET role = ?, diary_url = ?, uuid = COALESCE(?, uuid) WHERE name_key = ?")
        .bind(role, diaryUrl, uuid, name.toLowerCase()).run();
      return { created: false, account: (await this.find(name))!, password: null };
    }
    const password = generate();
    await this.db.prepare(`INSERT INTO accounts (name_key, name, uuid, role, kind, admin_title, diary_url, password_hash,
        password_set_at, disabled, created_at) VALUES (?, ?, ?, ?, 'staff', NULL, ?, ?, ?, 0, ?)`)
      .bind(name.toLowerCase(), name, uuid, role, diaryUrl, await hash(password), now, now).run();
    return { created: true, account: (await this.find(name))!, password };
  }

  /** A new random password; every session of the account ends. */
  async resetPassword(name: string, now: number): Promise<string | null> {
    const password = generate();
    const r = await this.db.prepare("UPDATE accounts SET password_hash = ?, password_set_at = ? WHERE name_key = ?")
      .bind(await hash(password), now, name.toLowerCase()).run();
    if (!r.meta.changes) return null;
    await this.endSessions(name);
    return password;
  }

  async setPassword(name: string, password: string, now: number): Promise<void> {
    await this.db.prepare("UPDATE accounts SET password_hash = ?, password_set_at = ? WHERE name_key = ?")
      .bind(await hash(password), now, name.toLowerCase()).run();
    await this.endSessions(name);
  }

  async setDisabled(name: string, disabled: boolean): Promise<Account | null> {
    await this.db.prepare("UPDATE accounts SET disabled = ? WHERE name_key = ?").bind(disabled ? 1 : 0, name.toLowerCase()).run();
    if (disabled) await this.endSessions(name);
    return this.find(name);
  }

  // ---------------------------------------------------------------- sessions

  async startSession(name: string, now: number): Promise<{ token: string; csrf: string }> {
    const token = randomToken();
    const csrf = randomToken();
    await this.db.batch([
      this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
      this.db.prepare("INSERT INTO sessions (token_hash, name_key, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
        .bind(await sha256(token), name.toLowerCase(), csrf, now, now + SESSION_HOURS * 3600_000),
      this.db.prepare("UPDATE accounts SET last_login_at = ? WHERE name_key = ?").bind(now, name.toLowerCase()),
    ]);
    return { token, csrf };
  }

  async session(token: string, now: number): Promise<{ account: Account; csrf: string } | null> {
    const r = await this.db.prepare(`SELECT a.*, s.csrf AS s_csrf FROM sessions s JOIN accounts a ON a.name_key = s.name_key
        WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await sha256(token), now).first<Row & { s_csrf: string }>();
    if (!r || r.disabled === 1) return null;
    return { account: toAccount(r), csrf: r.s_csrf };
  }

  async endSession(token: string): Promise<void> {
    await this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  }

  async endSessions(name: string): Promise<void> {
    await this.db.prepare("DELETE FROM sessions WHERE name_key = ?").bind(name.toLowerCase()).run();
  }

  // ---------------------------------------------------------------- throttle

  /** Milliseconds to wait before this bucket may try again; 0 when it may. */
  async waitMillis(bucket: string, now: number): Promise<number> {
    const r = await this.db.prepare("SELECT COUNT(*) AS n, MIN(at) AS first FROM failures WHERE bucket = ? AND at > ?")
      .bind(bucket, now - THROTTLE_WINDOW_MS).first<{ n: number; first: number | null }>();
    if (!r || r.n < THROTTLE_LIMIT || r.first == null) return 0;
    return Math.max(1000, r.first + THROTTLE_WINDOW_MS - now);
  }

  async failed(bucket: string, now: number): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM failures WHERE at < ?").bind(now - THROTTLE_WINDOW_MS),
      this.db.prepare("INSERT INTO failures (bucket, at) VALUES (?, ?)").bind(bucket, now),
    ]);
  }

  async cleared(bucket: string): Promise<void> {
    await this.db.prepare("DELETE FROM failures WHERE bucket = ?").bind(bucket).run();
  }
}
