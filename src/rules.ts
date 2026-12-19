import { role, type Role } from "./roles";

export type Kind = "staff" | "admin";
export type AdminTitle = "founder" | "owner" | "other";

export interface Account {
  name: string;
  uuid: string | null;
  role: string;
  kind: Kind;
  adminTitle: AdminTitle | null;
  diaryUrl: string | null;
  discordId: string | null;
  discordName: string | null;
  diaryChannelId: string | null;
  passwordSetAt: number;
  disabled: boolean;
  createdAt: number;
  lastLoginAt: number;
}

export const TITLES: Record<AdminTitle, string> = { founder: "Founder", owner: "Owner", other: "Administrator" };

/** The role an admin account's guide shows: founders and owners read the Founder page, other admins the Admin page. */
export const adminRole = (t: AdminTitle): string => (t === "other" ? "admin" : "founder");

export function validName(name: string | null | undefined): name is string {
  return typeof name === "string" && /^[A-Za-z0-9_]{3,16}$/.test(name);
}

export const MAX_NAME = 32;

/** The name an account signs in with: a preferred nickname, or the Minecraft name of older and bot-made accounts. */
export function validNickname(name: string | null | undefined): name is string {
  return typeof name === "string" && name.length >= 2 && name.length <= MAX_NAME
    && /^[\p{L}\p{N}_.-]+( [\p{L}\p{N}_.-]+)*$/u.test(name) && !/^\.+$/.test(name);
}

export function label(a: Account): string {
  if (a.kind === "admin") return TITLES[a.adminTitle ?? "other"];
  return role(a.role)?.name ?? a.role;
}

export const roleOf = (a: Account): Role | undefined => role(a.role);
export const managesAccounts = (a: Account): boolean => a.kind === "admin" && !a.disabled;
/** Only founders set the Discord servers and delete accounts. */
export const isFounder = (a: Account): boolean => managesAccounts(a) && a.adminTitle === "founder";

/** Only https links (or http on this machine for tests) may be a diary link. */
export function diaryProblem(url: string | null | undefined): string | null {
  if (url == null || url === "") return null;
  if (url.length > 300) return "diary_url may have at most 300 characters.";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "diary_url is not a link.";
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"))) {
    return "diary_url must start with https://.";
  }
  if (u.username || u.password) return "diary_url may not carry a user name or password.";
  return null;
}

/** Why the bot may not create or update this staff account, or null. */
export function botProblem(name: unknown, roleId: unknown, diaryUrl: unknown, existing: Account | null): string | null {
  if (!validName(name as string)) return "minecraft_name must be a Minecraft name (3 to 16 letters, digits or _).";
  if (typeof roleId !== "string" || !role(roleId)) return "role must be one of the role ids from GET /api/bot/roles.";
  if (roleId === "founder") return "The bot cannot make founders; founders use an admin account.";
  if (diaryUrl != null && typeof diaryUrl !== "string") return "diary_url must be text.";
  const d = diaryProblem(diaryUrl as string | null);
  if (d) return d;
  if (existing?.kind === "admin") return "That name has an admin account; the bot never changes admin accounts.";
  return null;
}

/** Why the bot may not disable, enable or reset this account, or null. */
export function botChangeProblem(existing: Account | null): string | null {
  if (!existing) return "There is no website account with that name.";
  if (existing.kind === "admin") return "That is an admin account; the bot never changes admin accounts.";
  return null;
}

/** Why `actor` may not disable, enable or reset `target` on the website, or null. */
export function manageProblem(actor: Account, target: Account | null): string | null {
  if (!managesAccounts(actor)) return "Only admin accounts manage accounts.";
  if (!target) return "There is no website account with that name.";
  if (target.name.toLowerCase() === actor.name.toLowerCase()) return "You cannot change your own account here; use My account.";
  if (target.kind === "admin" && target.adminTitle === "founder" && actor.adminTitle !== "founder") {
    return "Only a founder can change a founder's account.";
  }
  return null;
}

/** Why `actor` may not delete `target`, or null. Deleting cannot be undone: founders only, and never their own account. */
export function deleteProblem(actor: Account, target: Account | null): string | null {
  if (!isFounder(actor)) return "Only a founder can delete accounts.";
  if (!target) return "There is no website account with that name.";
  if (target.name.toLowerCase() === actor.name.toLowerCase()) return "You cannot delete your own account.";
  return null;
}

/** Only admin accounts read every diary, mark messages as important and write notes. */
export const marksDiaries = managesAccounts;

/** Why `viewer` may not read `owner`'s diary on the site, or null. Staff read their own; admin accounts read all. */
export function diaryViewProblem(viewer: Account, owner: Account | null): string | null {
  const own = owner !== null && owner.name.toLowerCase() === viewer.name.toLowerCase();
  if (!own && !managesAccounts(viewer)) return "You can read your own diary only.";
  if (!owner) return "There is no website account with that name.";
  if (!owner.diaryChannelId) return own ? "Your diary is not linked yet. Ask an admin." : "That account has no diary channel linked.";
  return null;
}

/** Why `actor` may not create this staff account from the Accounts page, or null. */
export function createProblem(actor: Account, name: string, roleId: string, existing: Account | null): string | null {
  if (!managesAccounts(actor)) return "Only admin accounts manage accounts.";
  if (!validNickname(name)) return "The nickname needs 2 to 32 letters or digits; single spaces and . _ - are fine too.";
  if (!role(roleId) || roleId === "founder") return "Pick a role from the list; Founder is for admin accounts only.";
  if (existing) return "That name already has an account.";
  return null;
}
