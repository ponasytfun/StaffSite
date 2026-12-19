import { roles } from "./roles";
import { botChangeProblem, botProblem, label, validName, validNickname, type Account } from "./rules";
import type { Store } from "./store";
import { sameSecret } from "./util";

/**
 * The staff bot's API under /api/bot/. Bearer token from the BOT_TOKEN secret; wrong tokens are throttled per address.
 * It manages staff accounts only: admin accounts are out of its reach. See README.md for the reference.
 */
export const PREFIX = "/api/bot/";
export const MAX_BODY = 8 * 1024;
export const MIN_TOKEN_LENGTH = 32;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});
const error = (status: number, message: string) => json(status, { error: message });

export const describe = (a: Account) => ({
  minecraft_name: a.name,
  minecraft_uuid: a.uuid,
  role: a.role,
  role_name: label({ ...a, kind: "staff" }),
  kind: a.kind,
  admin_title: a.adminTitle,
  diary_url: a.diaryUrl,
  discord_user_id: a.discordId,
  discord_username: a.discordName,
  diary_channel_id: a.diaryChannelId,
  disabled: a.disabled,
  created_at: a.createdAt,
  last_login_at: a.lastLoginAt === 0 ? null : a.lastLoginAt,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleBot(req: Request, path: string, store: Store, token: string | undefined, bucket: string, now: number)
  : Promise<Response> {
  if (!token || token.length < MIN_TOKEN_LENGTH) return error(503, "The bot API is off: the BOT_TOKEN secret is not set.");
  if (await store.waitMillis(bucket, now) > 0) return error(429, "Too many calls with a wrong token from this address; wait and try again.");
  const auth = req.headers.get("authorization");
  const given = auth && /^bearer /i.test(auth) ? auth.slice(7).trim() : null;
  if (!sameSecret(given, token)) {
    await store.failed(bucket, now);
    return error(401, "Missing or wrong bot token.");
  }
  const parts = path.slice(PREFIX.length).split("/");
  const method = req.method;

  if (parts.length === 1 && parts[0] === "roles") {
    if (method !== "GET") return error(405, "Use GET.");
    return json(200, { roles: roles().map((r) => ({ id: r.id, name: r.name, short: r.short, long: r.long })) });
  }
  if (parts.length === 1 && parts[0] === "accounts") {
    if (method !== "POST") return error(405, "Use POST.");
    const text = await req.text();
    if (text.length > MAX_BODY) return error(413, "The body is too large.");
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
      body = parsed;
    } catch {
      return error(400, "The body must be a JSON object.");
    }
    const name = body.minecraft_name;
    const role = typeof body.role === "string" ? body.role.toLowerCase() : body.role;
    const uuid = body.minecraft_uuid ?? null;
    if (uuid !== null && (typeof uuid !== "string" || !UUID.test(uuid))) return error(400, "minecraft_uuid is not a UUID.");
    const existing = validName(name as string) ? await store.find(name as string) : null;
    // A call without diary_url keeps the diary; null or "" takes it away.
    const diary = "diary_url" in body ? body.diary_url : existing?.diaryUrl ?? null;
    const problem = botProblem(name, role, diary, existing);
    if (problem) return error(existing?.kind === "admin" ? 409 : 400, problem);
    const r = await store.upsertStaff(existing?.name ?? (name as string), uuid as string | null, role as string,
      (diary as string | null) || null, now);
    return json(r.created ? 201 : 200, { created: r.created, account: describe(r.account), ...(r.password ? { password: r.password } : {}) });
  }
  if (parts.length >= 2 && parts[0] === "accounts") {
    let name = "";
    try {
      name = decodeURIComponent(parts[1]!).normalize("NFC");
    } catch { /* broken escapes are not a name; refused below */ }
    if (!validNickname(name)) return error(400, "That is not an account name.");
    const existing = await store.find(name);
    if (parts.length === 2) {
      if (method !== "GET") return error(405, "Use GET.");
      return existing ? json(200, { account: describe(existing) }) : error(404, "There is no website account with that name.");
    }
    if (parts.length === 3) {
      if (method !== "POST") return error(405, "Use POST.");
      const problem = botChangeProblem(existing);
      if (problem) return error(existing ? 409 : 404, problem);
      const real = existing!.name;
      if (parts[2] === "disable" || parts[2] === "enable") {
        return json(200, { account: describe((await store.setDisabled(real, parts[2] === "disable"))!) });
      }
      if (parts[2] === "reset-password") {
        const password = await store.resetPassword(real, now);
        return json(200, { account: describe((await store.find(real))!), password });
      }
      return error(404, "Unknown account call: use disable, enable or reset-password.");
    }
  }
  return error(404, "Unknown bot API call. See README.md.");
}
