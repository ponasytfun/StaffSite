import { handleBot, PREFIX } from "./bot";
import * as pages from "./pages";
import { checkMember, Discord, validId, type Guild } from "./discord";
import { MAX_MARKS, MAX_NOTES, noteProblem, summary } from "./diary";
import { hash, verify, weakness } from "./passwords";
import { role } from "./roles";
import { adminRole, createProblem, deleteProblem, diaryViewProblem, isFounder, manageProblem, managesAccounts, marksDiaries, MAX_NAME, validNickname,
  type Account } from "./rules";
import { SESSION_HOURS, Store } from "./store";
import { randomToken, sha256 } from "./util";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** The secret the staff bot signs its calls to this site with. */
  BOT_TOKEN?: string;
  /** The Discord bot's own token, for looking up servers, members and channels. */
  DISCORD_BOT_TOKEN?: string;
  /** Another address for Discord's API, for tests on this machine: anything but http://localhost is ignored. */
  DISCORD_API?: string;
}

function localApi(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") ? u.href.replace(/\/$/, "") : undefined;
  } catch {
    return undefined;
  }
}

const COOKIE = "__Host-staff";
let decoyHash: Promise<string> | null = null;
const decoy = () => (decoyHash ??= hash(randomToken()));
const MAX_FORM = 16 * 1024;

const SECURITY: Record<string, string> = {
  "content-security-policy": "default-src 'none'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-opener-policy": "same-origin",
  "strict-transport-security": "max-age=31536000",
};

function withHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
  if (!out.headers.has("cache-control")) out.headers.set("cache-control", "no-store");
  return out;
}

const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...extra } });
const redirect = (to: string, extra: Record<string, string> = {}) => new Response(null, { status: 303, headers: { location: to, ...extra } });

function cookie(req: Request): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=") || null;
  }
  return null;
}

/** A form post must come from this site: Origin equal to ours, or "null" only when the browser says same-origin. */
function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return req.headers.get("sec-fetch-site") !== "cross-site";
  if (origin === "null") return req.headers.get("sec-fetch-site") === "same-origin";
  return origin === url.origin;
}

async function form(req: Request): Promise<URLSearchParams | null> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const text = await req.text();
  return text.length > MAX_FORM ? null : new URLSearchParams(text);
}

/** The throttle bucket of an address: a hash, so D1 never holds an address. */
const addressBucket = async (req: Request, what: string) => `${what}:${(await sha256("staffsite|" + (req.headers.get("cf-connecting-ip") ?? "local"))).slice(0, 32)}`;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return withHeaders(await route(req, env));
    } catch (e) {
      console.error("request failed", req.method, new URL(req.url).pathname, e instanceof Error ? e.name : "error");
      return withHeaders(html(pages.problem(null, 500, "Something went wrong", "The site could not finish that. Try again in a moment."), 500));
    }
  },
};

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const now = Date.now();
  const store = new Store(env.DB);
  const discord = new Discord(env.DISCORD_BOT_TOKEN?.trim(), undefined, localApi(env.DISCORD_API));

  if (path.startsWith(PREFIX)) return handleBot(req, path, store, env.BOT_TOKEN, await addressBucket(req, "bot"), now);
  if (path.startsWith("/static/")) return env.ASSETS.fetch(req);

  const post = req.method === "POST";
  if (!post && req.method !== "GET" && req.method !== "HEAD") return html(pages.problem(null, 405, "Not allowed", "That method is not used here."), 405);
  if (post && !sameOrigin(req, url)) return html(pages.problem(null, 403, "Refused", "That form did not come from this site."), 403);

  if (path === "/login") {
    if (!post) return html(pages.login(null, ""));
    const f = await form(req);
    const name = (f?.get("name") ?? "").normalize("NFC").trim().slice(0, MAX_NAME);
    const password = f?.get("password") ?? "";
    const byAddress = await addressBucket(req, "login");
    const byName = `name:${name.toLowerCase()}`;
    if (await store.waitMillis(byAddress, now) > 0 || await store.waitMillis(byName, now) > 0) {
      return html(pages.login("Too many wrong tries. Wait fifteen minutes and try again.", name), 429);
    }
    const stored = name ? await store.passwordHash(name) : null;
    const account = stored ? await store.find(name) : null;
    // An unknown name is checked against a throwaway hash, so the answer takes as long and gives no name away.
    const checked = password.length > 0 && password.length <= 128 && await verify(password, stored ?? await decoy());
    const ok = stored !== null && checked;
    if (!ok || !account || account.disabled) {
      await store.failed(byAddress, now);
      await store.failed(byName, now);
      return html(pages.login(ok && account?.disabled ? "This account is disabled. Ask an admin." : "That name and password do not match.", name), 401);
    }
    await store.cleared(byName);
    const s = await store.startSession(account.name, now);
    return redirect("/", { "set-cookie": `${COOKIE}=${s.token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}` });
  }

  const token = cookie(req);
  const session = token ? await store.session(token, now) : null;
  if (!session) return redirect("/login");
  const account = session.account;
  const viewer: pages.Viewer = { account, role: role(account.kind === "admin" ? adminRole(account.adminTitle ?? "other") : account.role), csrf: session.csrf };

  let f: URLSearchParams | null = null;
  if (post) {
    f = await form(req);
    if (!f || f.get("csrf") !== session.csrf) return html(pages.problem(viewer, 403, "Refused", "The form was old or did not come from this page. Go back, reload and try again."), 403);
  }

  if (path === "/logout" && post) {
    await store.endSession(token!);
    return redirect("/login", { "set-cookie": `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` });
  }
  if (path === "/" && !post) return html(pages.dashboard(viewer, now));
  if (path === "/roles" && !post) return html(pages.rolesPage(viewer));
  const roleMatch = /^\/roles\/([a-z0-9_]{1,32})$/.exec(path);
  if (roleMatch && !post) {
    const r = role(roleMatch[1]);
    return r ? html(pages.rolePage(viewer, r)) : html(pages.problem(viewer, 404, "No such role", "That role is not in the handbook."), 404);
  }
  if (path === "/account") {
    if (!post) return html(pages.accountPage(viewer, null, now));
    return changePassword(store, viewer, f!, now);
  }
  if (path === "/accounts" || path.startsWith("/accounts/")) {
    if (account.kind !== "admin") return html(pages.problem(viewer, 403, "Admins only", "Only admin accounts manage accounts."), 403);
    if (path === "/accounts" && !post) return html(pages.accountsPage(viewer, await store.all(), await store.servers(), null, now));
    if (post) return manage(store, discord, viewer, path.slice("/accounts/".length), f!, now);
  }
  if (path === "/diaries" && !post) {
    if (!managesAccounts(account)) return html(pages.problem(viewer, 403, "Admins only", "Only admin accounts read every diary."), 403);
    return html(pages.diariesPage(viewer, await store.all()));
  }
  if (path === "/diary" && !post) {
    const name = (url.searchParams.get("name") ?? "").normalize("NFC").trim();
    if (!name && !account.diaryChannelId && managesAccounts(account)) return redirect("/diaries");
    const owner = !name ? account : validNickname(name) ? await store.find(name) : null;
    return showDiary(store, discord, viewer, owner, url.searchParams.get("before"), null);
  }
  if (path.startsWith("/diary/") && post) return diaryAction(store, discord, viewer, path.slice("/diary/".length), f!, now);
  if (path === "/settings") {
    if (!isFounder(account)) return html(pages.problem(viewer, 403, "Founders only", "Only founders change the site's settings."), 403);
    return post ? saveSettings(store, discord, viewer, f!) : html(pages.settingsPage(viewer, await store.servers(), discord.connected, null));
  }
  if (path === "/account/password" && post) return changePassword(store, viewer, f!, now);
  return html(pages.problem(viewer, 404, "Not found", "There is no page here."), 404);
}

async function changePassword(store: Store, v: pages.Viewer, f: URLSearchParams, now: number): Promise<Response> {
  const a = v.account;
  const stored = await store.passwordHash(a.name);
  const current = f.get("current") ?? "";
  const bucket = `name:${a.name.toLowerCase()}`;
  if (await store.waitMillis(bucket, now) > 0) {
    return html(pages.accountPage(v, { tone: "rose", text: "Too many wrong tries. Wait fifteen minutes." }, now), 429);
  }
  if (!stored || current.length > 128 || !await verify(current, stored)) {
    await store.failed(bucket, now);
    return html(pages.accountPage(v, { tone: "rose", text: "The current password is not right." }, now), 400);
  }
  const next = f.get("next") ?? "";
  const weak = weakness(next, f.get("again") ?? "", a.name);
  if (weak) return html(pages.accountPage(v, { tone: "rose", text: weak }, now), 400);
  await store.setPassword(a.name, next, now);
  // Every session ended with the change; this browser signs in again with the new password.
  return redirect("/login", { "set-cookie": `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` });
}

/** One page of a diary, read from Discord now, with what admins marked and wrote. */
async function showDiary(store: Store, discord: Discord, v: pages.Viewer, owner: Account | null, before: string | null,
  n: pages.Notice | null, status = 200, draft = ""): Promise<Response> {
  const problem = diaryViewProblem(v.account, owner);
  if (problem) {
    const refused = !managesAccounts(v.account) && owner?.name.toLowerCase() !== v.account.name.toLowerCase();
    return html(pages.problem(v, refused ? 403 : 404, "No diary to show", problem), refused ? 403 : 404);
  }
  const channel = owner!.diaryChannelId!;
  const at = validId(before) ? before : null;
  const [messages, marks, notes] = await Promise.all([discord.messages(channel, at), store.marks(channel), store.notes(channel)]);
  return html(pages.diaryPage(v, owner!, { messages, marks, notes, before: at, notice: n, draft }), status);
}

/** Marking, unmarking and notes: admin accounts only. Nothing here writes to Discord. */
async function diaryAction(store: Store, discord: Discord, v: pages.Viewer, what: string, f: URLSearchParams, now: number): Promise<Response> {
  const name = (f.get("name") ?? "").normalize("NFC").trim();
  const owner = validNickname(name) ? await store.find(name) : null;
  const problem = diaryViewProblem(v.account, owner) ?? (marksDiaries(v.account) ? null : "Only admin accounts mark messages and write notes.");
  if (problem) return html(pages.problem(v, 403, "Refused", problem), 403);
  const channel = owner!.diaryChannelId!;
  const show = (n: pages.Notice, status = 200, draft = "") => showDiary(store, discord, v, owner, f.get("before"), n, status, draft);
  const refuse = (text: string, draft = "") => show({ tone: "rose", text }, 400, draft);
  if (what === "mark" || what === "unmark") {
    const id = f.get("message") ?? "";
    if (!validId(id)) return refuse("That is not a message of this diary.");
    if (what === "unmark") {
      await store.unmark(channel, id);
      return show({ tone: "sage", text: "The message is no longer marked as important." });
    }
    const m = await discord.message(channel, id);
    if (m.state === "missing") return refuse(m.why);
    if (m.state === "unchecked") return refuse(`Not marked. ${m.why}`);
    if (!m.value) return refuse("That kind of message cannot be marked.");
    const saved = await store.mark(channel, {
      messageId: id, author: m.value.author, text: summary(m.value) || "(no text)", postedAt: m.value.at, markedBy: v.account.name, markedAt: now,
    });
    return saved ? show({ tone: "sage", text: "Marked as important." })
      : refuse(`A diary can have at most ${MAX_MARKS} marked messages. Unmark one first.`);
  }
  if (what === "note") {
    const text = (f.get("text") ?? "").replace(/\r\n?/g, "\n").trim();
    const bad = noteProblem(text);
    if (bad) return refuse(bad, text);
    return await store.addNote(channel, v.account.name, text, now) ? show({ tone: "sage", text: "The note is saved." })
      : refuse(`A diary can have at most ${MAX_NOTES} notes. Delete one first.`, text);
  }
  if (what === "note-delete") {
    const id = Number(f.get("note"));
    if (!Number.isSafeInteger(id)) return refuse("There is no such note.");
    return await store.deleteNote(channel, id) ? show({ tone: "sage", text: "The note is deleted." }) : refuse("That note was already gone.");
  }
  return html(pages.problem(v, 404, "Not found", "There is no page here."), 404);
}

/** Saves the two server ids. With a working token the bot must be in both servers; without one they are saved unchecked. */
async function saveSettings(store: Store, discord: Discord, v: pages.Viewer, f: URLSearchParams): Promise<Response> {
  const main: Guild = { id: (f.get("main") ?? "").trim(), name: "" };
  const staff: Guild = { id: (f.get("staff") ?? "").trim(), name: "" };
  const refuse = (text: string) => html(pages.settingsPage(v, { main, staff }, discord.connected, { tone: "rose", text }), 400);
  if (!validId(main.id)) return refuse("The main server ID is not a Discord ID (17 to 20 digits).");
  if (!validId(staff.id)) return refuse("The staff server ID is not a Discord ID (17 to 20 digits).");
  const [m, s] = await Promise.all([discord.guild(main.id), discord.guild(staff.id)]);
  if (m.state === "missing") return refuse(`Main server: ${m.why}`);
  if (s.state === "missing") return refuse(`Staff server: ${s.why}`);
  if (m.state === "ok") main.name = m.value.name;
  if (s.state === "ok") staff.name = s.value.name;
  await store.saveServers(main, staff);
  const unchecked = m.state === "unchecked" ? m.why : s.state === "unchecked" ? s.why : null;
  return html(pages.settingsPage(v, { main, staff }, discord.connected, unchecked
    ? { tone: "sand", text: `Saved, but not checked with Discord. ${unchecked}` }
    : { tone: "sage", text: "Saved. The bot is in both servers." }));
}

async function manage(store: Store, discord: Discord, v: pages.Viewer, what: string, f: URLSearchParams, now: number): Promise<Response> {
  const name = (f.get("name") ?? "").normalize("NFC").trim();
  const show = async (n: pages.Notice, status = 200, draft?: pages.Draft) =>
    html(pages.accountsPage(v, await store.all(), await store.servers(), n, now, draft), status);
  const target = validNickname(name) ? await store.find(name) : null;
  if (what === "create") {
    const draft: pages.Draft = { name, role: f.get("role") ?? "", discordId: (f.get("discord_id") ?? "").trim(), channelId: (f.get("channel_id") ?? "").trim() };
    const refuse = (text: string) => show({ tone: "rose", text }, 400, draft);
    const problem = createProblem(v.account, name, draft.role, target);
    if (problem) return refuse(problem);
    if (!validId(draft.discordId)) return refuse("The Discord user ID is not a Discord ID (17 to 20 digits).");
    if (!validId(draft.channelId)) return refuse("The diary channel ID is not a Discord ID (17 to 20 digits).");
    const { main, staff } = await store.servers();
    if (!main || !staff) return refuse("A founder has to set the main and the staff server under Settings first.");
    const same = await store.findByDiscord(draft.discordId);
    if (same) return refuse(`That Discord user already has an account: ${same.name}.`);
    const check = await checkMember(discord, { main, staff }, draft.discordId, draft.channelId);
    if (check.problem) return refuse(check.problem);
    const password = await store.createStaff({
      name, role: draft.role, discordId: draft.discordId, discordName: check.username, diaryChannelId: draft.channelId, diaryUrl: check.diaryUrl,
    }, now);
    const who = check.username ? `${name} (@${check.username} on Discord)` : name;
    return show({ tone: "sage", text: [`Account made for ${who}. They sign in as "${name}".`, ...check.warnings].join(" "), secret: password });
  }
  if (what === "confirm-delete" || what === "delete") {
    const refused = deleteProblem(v.account, target);
    if (refused) return show({ tone: "rose", text: refused }, 400);
    if (what === "confirm-delete") return html(pages.deletePage(v, target!));
    const gone = await store.deleteAccount(target!.name);
    return show(gone ? { tone: "sage", text: `${target!.name}'s account is deleted.` } : { tone: "rose", text: "That account was already gone." });
  }
  const problem = manageProblem(v.account, target);
  if (problem) return show({ tone: "rose", text: problem }, 400);
  if (what === "disable" || what === "enable") {
    await store.setDisabled(target!.name, what === "disable");
    return show({ tone: "sage", text: `${target!.name} is ${what === "disable" ? "disabled and signed out" : "enabled again"}.` });
  }
  if (what === "reset") {
    const password = await store.resetPassword(target!.name, now);
    return show({ tone: "sage", text: `New password for ${target!.name}; they are signed out everywhere.`, secret: password ?? undefined });
  }
  return html(pages.problem(v, 404, "Not found", "There is no page here."), 404);
}
