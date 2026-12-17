import { handleBot, PREFIX } from "./bot";
import * as pages from "./pages";
import { hash, verify, weakness } from "./passwords";
import { role } from "./roles";
import { adminRole, createProblem, manageProblem, type Account } from "./rules";
import { SESSION_HOURS, Store } from "./store";
import { randomToken, sha256 } from "./util";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BOT_TOKEN?: string;
}

const COOKIE = "__Host-staff";
let decoyHash: Promise<string> | null = null;
const decoy = () => (decoyHash ??= hash(randomToken()));
const MAX_FORM = 4 * 1024;

const SECURITY: Record<string, string> = {
  "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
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

  if (path.startsWith(PREFIX)) return handleBot(req, path, store, env.BOT_TOKEN, await addressBucket(req, "bot"), now);
  if (path.startsWith("/static/")) return env.ASSETS.fetch(req);

  const post = req.method === "POST";
  if (!post && req.method !== "GET" && req.method !== "HEAD") return html(pages.problem(null, 405, "Not allowed", "That method is not used here."), 405);
  if (post && !sameOrigin(req, url)) return html(pages.problem(null, 403, "Refused", "That form did not come from this site."), 403);

  if (path === "/login") {
    if (!post) return html(pages.login(null, ""));
    const f = await form(req);
    const name = (f?.get("name") ?? "").trim().slice(0, 16);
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
    if (path === "/accounts" && !post) return html(pages.accountsPage(viewer, await store.all(), null, now));
    if (post) return manage(store, viewer, path.slice("/accounts/".length), f!, now);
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

async function manage(store: Store, v: pages.Viewer, what: string, f: URLSearchParams, now: number): Promise<Response> {
  const name = (f.get("name") ?? "").trim();
  const show = async (n: pages.Notice, status = 200) => html(pages.accountsPage(v, await store.all(), n, now), status);
  if (what === "create") {
    const roleId = f.get("role") ?? "";
    const existing = /^[A-Za-z0-9_]{3,16}$/.test(name) ? await store.find(name) : null;
    const problem = createProblem(v.account, name, roleId, existing);
    if (problem) return show({ tone: "rose", text: problem }, 400);
    const r = await store.upsertStaff(name, null, roleId, null, now);
    return show({ tone: "sage", text: `Account made for ${r.account.name}.`, secret: r.password ?? undefined });
  }
  const target: Account | null = /^[A-Za-z0-9_]{3,16}$/.test(name) ? await store.find(name) : null;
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
