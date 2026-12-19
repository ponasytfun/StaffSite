/**
 * Read-only lookups in Discord with the DISCORD_BOT_TOKEN secret: a server, a member, a channel and a diary channel's
 * messages. The site never writes to
 * Discord. Every answer is either the thing, or "missing" (Discord says no), or "unchecked" (no token, or Discord did
 * not answer), so a page can tell a wrong id from an id nobody could check.
 */
import { PAGE_SIZE, toMessage, type Message } from "./diary";

const API = "https://discord.com/api/v10";
const TIMEOUT_MS = 5000;

export type Found<T> = { state: "ok"; value: T } | { state: "missing"; why: string } | { state: "unchecked"; why: string };

export interface Guild { id: string; name: string }
export interface Member { id: string; username: string; bot: boolean }
export interface Channel { id: string; guildId: string | null }
export interface Servers { main: Guild | null; staff: Guild | null }
/** One page of a diary, newest first. `oldest` is the id to ask the next page before; `more` says there may be one. */
export interface DiaryPage { messages: Message[]; oldest: string | null; more: boolean }

/** A Discord id: 17 to 20 digits. */
export const validId = (id: string | null | undefined): id is string => typeof id === "string" && /^\d{17,20}$/.test(id);

export const diaryLink = (guildId: string, channelId: string): string => `https://discord.com/channels/${guildId}/${channelId}`;

type Get = (url: string, init: RequestInit) => Promise<Response>;

export class Discord {
  constructor(private readonly token: string | undefined, private readonly get: Get = (url, init) => fetch(url, init),
    private readonly api: string = API) {}

  get connected(): boolean {
    return !!this.token;
  }

  guild(id: string): Promise<Found<Guild>> {
    return this.read(`/guilds/${id}`, "The bot is not in a server with that ID.", (j) => ({ id: String(j.id), name: String(j.name) }));
  }

  member(guildId: string, userId: string): Promise<Found<Member>> {
    return this.read(`/guilds/${guildId}/members/${userId}`, "No member with that user ID is in the server.", (j) => {
      const u = j.user as Record<string, unknown>;
      return { id: String(u.id), username: String(u.username), bot: u.bot === true };
    });
  }

  channel(id: string): Promise<Found<Channel>> {
    return this.read(`/channels/${id}`, "The bot cannot see a channel with that ID.",
      (j) => ({ id: String(j.id), guildId: typeof j.guild_id === "string" ? j.guild_id : null }));
  }

  messages(channelId: string, before: string | null): Promise<Found<DiaryPage>> {
    const path = `/channels/${channelId}/messages?limit=${PAGE_SIZE}` + (before ? `&before=${before}` : "");
    return this.read(path, "The bot cannot read that diary channel. It needs View Channel and Read Message History there.", (j) => {
      const raw = Array.isArray(j) ? (j as Record<string, unknown>[]) : [];
      return {
        messages: raw.map(toMessage).filter((m): m is Message => m !== null),
        oldest: raw.length > 0 ? String(raw[raw.length - 1]!.id) : null,
        more: raw.length === PAGE_SIZE,
      };
    });
  }

  /** One message of a channel; the value is null for a kind of message the diary does not show. */
  message(channelId: string, id: string): Promise<Found<Message | null>> {
    return this.read(`/channels/${channelId}/messages/${id}`, "That message is not in the diary channel any more.", toMessage);
  }

  private async read<T>(path: string, missing: string, map: (j: Record<string, unknown>) => T): Promise<Found<T>> {
    if (!this.token) return { state: "unchecked", why: "The Discord bot token is not set on the site." };
    try {
      const r = await this.get(this.api + path, {
        headers: { authorization: `Bot ${this.token}`, "user-agent": "DiscordBot (https://discord.com, 1.0)" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (r.ok) return { state: "ok", value: map(await r.json()) };
      await r.body?.cancel();
      if (r.status === 401) return { state: "unchecked", why: "Discord refused the bot token; set a new one." };
      if (r.status === 400 || r.status === 403 || r.status === 404) return { state: "missing", why: missing };
      return { state: "unchecked", why: `Discord did not answer properly (${r.status}); try again later.` };
    } catch {
      return { state: "unchecked", why: "Discord could not be reached; try again later." };
    }
  }
}

/** What the site learned about a new member from Discord: a problem stops the account, warnings are only told. */
export interface MemberCheck { problem: string | null; warnings: string[]; username: string | null; diaryUrl: string }

export async function checkMember(d: Discord, servers: { main: Guild; staff: Guild }, userId: string, channelId: string): Promise<MemberCheck> {
  const same = servers.main.id === servers.staff.id;
  const [inStaff, inMain, channel] = await Promise.all([
    d.member(servers.staff.id, userId), same ? null : d.member(servers.main.id, userId), d.channel(channelId),
  ]);
  const out: MemberCheck = { problem: null, warnings: [], username: null, diaryUrl: diaryLink(servers.staff.id, channelId) };
  const stop = (problem: string): MemberCheck => ({ ...out, problem });
  if (inStaff.state === "missing") return stop(`That user ID is not a member of the staff server.`);
  if (inStaff.state === "ok") {
    if (inStaff.value.bot) return stop("That user ID is a bot, not a person.");
    out.username = inStaff.value.username;
  }
  if (channel.state === "missing") return stop("The bot cannot see a diary channel with that ID. Check the ID and the bot's access to the channel.");
  if (channel.state === "ok") {
    const g = channel.value.guildId;
    if (g !== servers.staff.id && g !== servers.main.id) return stop("That diary channel is not in the staff server or the main server.");
    out.diaryUrl = diaryLink(g, channelId);
  }
  if (inMain?.state === "missing") out.warnings.push(`They are not in the main server yet.`);
  for (const x of [inStaff, channel, inMain]) {
    if (x?.state === "unchecked") {
      out.warnings.push(`Not everything was checked with Discord. ${x.why}`);
      break;
    }
  }
  return out;
}
