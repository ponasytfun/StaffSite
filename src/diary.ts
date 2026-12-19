import { date } from "./util";

/**
 * A diary is a Discord channel the site reads and never writes to. This file turns what Discord sends for a message
 * into what a page shows: plain text, pictures from Discord's own hosts only, and the text of a bot's embeds.
 */

export const PAGE_SIZE = 50;
export const MAX_MARKS = 25;
export const MAX_NOTES = 50;
export const MAX_NOTE = 1000;
const MAX_COPY = 4000;

export interface Picture { url: string; width: number; height: number; name: string }
export interface Embed { title: string; text: string; fields: { name: string; value: string }[]; footer: string }
export interface Message {
  id: string;
  author: string;
  bot: boolean;
  text: string;
  at: number;
  edited: boolean;
  pictures: Picture[];
  files: string[];
  embeds: Embed[];
}

type Raw = Record<string, unknown>;
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const rows = (x: unknown): Raw[] => (Array.isArray(x) ? x.filter((r): r is Raw => typeof r === "object" && r !== null) : []);

/** Ordinary messages, replies and command answers; joins, pins and other notices of Discord itself are left out. */
const SHOWN_TYPES = new Set([0, 19, 20, 23]);
const PICTURE_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

/** A picture address the page may load: https on one of Discord's two file hosts, or null. */
export function pictureUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && PICTURE_HOSTS.has(u.hostname) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

/** Discord's markup for people, roles, channels, emoji and times, as words. Nothing here is HTML; the page escapes it. */
export function plainText(content: string, names: Map<string, string> = new Map()): string {
  return content
    .replace(/<@!?(\d{17,20})>/g, (_, id: string) => `@${names.get(id) ?? "someone"}`)
    .replace(/<@&\d{17,20}>/g, "@role")
    .replace(/<#\d{17,20}>/g, "#channel")
    .replace(/<a?:(\w{1,32}):\d{17,20}>/g, ":$1:")
    .replace(/<t:(\d{1,11})(?::[a-zA-Z])?>/g, (_, s: string) => date(Number(s) * 1000));
}

/** One message as the page shows it, or null for a kind of message the diary leaves out. */
export function toMessage(j: Raw): Message | null {
  if (!SHOWN_TYPES.has(Number(j.type ?? 0))) return null;
  const a = (typeof j.author === "object" && j.author !== null ? j.author : {}) as Raw;
  const names = new Map(rows(j.mentions).map((m) => [str(m.id), str(m.global_name) || str(m.username) || "someone"]));
  const clean = (x: unknown) => plainText(str(x), names);
  const pictures: Picture[] = [];
  const files: string[] = [];
  for (const f of rows(j.attachments)) {
    const url = pictureUrl(f.proxy_url) ?? pictureUrl(f.url);
    const w = Number(f.width), h = Number(f.height);
    if (url && str(f.content_type).startsWith("image/") && w > 0 && h > 0) pictures.push({ url, width: w, height: h, name: str(f.filename) || "picture" });
    else files.push(str(f.filename) || "file");
  }
  const embeds: Embed[] = [];
  for (const e of rows(j.embeds)) {
    if (str(e.type) !== "rich") continue;
    const footer = (typeof e.footer === "object" && e.footer !== null ? e.footer : {}) as Raw;
    const embed: Embed = {
      title: clean(e.title), text: clean(e.description), footer: clean(footer.text),
      fields: rows(e.fields).map((f) => ({ name: clean(f.name), value: clean(f.value) })),
    };
    if (embed.title || embed.text || embed.fields.length || embed.footer) embeds.push(embed);
  }
  return {
    id: str(j.id), author: str(a.global_name) || str(a.username) || "Unknown", bot: a.bot === true,
    text: clean(j.content), at: Date.parse(str(j.timestamp)) || 0, edited: typeof j.edited_timestamp === "string",
    pictures, files, embeds,
  };
}

/** The words of a message as one text: what is copied when an admin marks it as important. */
export function summary(m: Message): string {
  const parts = [m.text];
  for (const e of m.embeds) parts.push([e.title, e.text, ...e.fields.map((f) => `${f.name}: ${f.value}`)].filter(Boolean).join("\n"));
  const extra = m.pictures.length + m.files.length;
  if (extra > 0) parts.push(`(${extra} ${extra === 1 ? "attachment" : "attachments"}; open it in Discord)`);
  const text = parts.filter(Boolean).join("\n").trim();
  return text.length > MAX_COPY ? text.slice(0, MAX_COPY - 1) + "…" : text;
}

/**
 * True when people wrote here but every one of their messages arrived empty: Discord hides message text from a bot
 * whose Message Content Intent is off.
 */
export function looksHidden(messages: Message[]): boolean {
  const people = messages.filter((m) => !m.bot);
  return people.length > 0 && people.every((m) => !m.text && !m.pictures.length && !m.files.length && !m.embeds.length);
}

/** Why this text may not be saved as a note, or null. */
export function noteProblem(text: string): string | null {
  if (!text.trim()) return "Write the note first.";
  if (text.length > MAX_NOTE) return `A note may have at most ${MAX_NOTE} characters.`;
  return null;
}

/** The link that opens one message in Discord, from the diary's own link; null when that is not a Discord channel link. */
export function jumpLink(diaryUrl: string | null, messageId: string): string | null {
  return diaryUrl && /^https:\/\/discord\.com\/channels\/\d{17,20}\/\d{17,20}$/.test(diaryUrl) && /^\d{17,20}$/.test(messageId)
    ? `${diaryUrl}/${messageId}` : null;
}
