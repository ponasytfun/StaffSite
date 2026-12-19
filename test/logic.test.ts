import { describe, expect, it } from "vitest";
import { generate, hash, verify, weakness, ROUNDS } from "../src/passwords";
import { botChangeProblem, botProblem, createProblem, deleteProblem, diaryProblem, diaryViewProblem, isFounder, label, manageProblem, validName, validNickname, type Account } from "../src/rules";
import { chain, jobs, role, roles } from "../src/roles";
import { esc, sameSecret } from "../src/util";
import { checkMember, Discord, validId } from "../src/discord";
import * as pages from "../src/pages";
import { jumpLink, looksHidden, noteProblem, pictureUrl, plainText, summary, toMessage } from "../src/diary";

const acct = (over: Partial<Account> = {}): Account => ({
  name: "Steve_1", uuid: null, role: "helper", kind: "staff", adminTitle: null, diaryUrl: null,
  discordId: null, discordName: null, diaryChannelId: null,
  passwordSetAt: 1, disabled: false, createdAt: 1, lastLoginAt: 0, ...over,
});

const MAIN = "100000000000000001", STAFF = "100000000000000002", USER = "100000000000000003", CHANNEL = "100000000000000004";
const SERVERS = { main: { id: MAIN, name: "Main" }, staff: { id: STAFF, name: "Staff" } };
/** A Discord that answers from a table; what is not in it is 404. */
const fake = (answers: Record<string, unknown>, status = 200) => new Discord("t", async (url) => {
  const hit = answers[url.replace("https://discord.com/api/v10", "")];
  return status !== 200 ? new Response("{}", { status }) : hit ? Response.json(hit) : new Response("{}", { status: 404 });
});

describe("discord", () => {
  const person = { user: { id: USER, username: "steve" } };
  const all = {
    [`/guilds/${STAFF}/members/${USER}`]: person, [`/guilds/${MAIN}/members/${USER}`]: person,
    [`/channels/${CHANNEL}`]: { id: CHANNEL, name: "diary-steve", guild_id: STAFF },
  };
  it("knows ids", () => {
    expect(validId(USER)).toBe(true);
    for (const bad of ["", "123", "1".repeat(21), `${USER}/../x`, null]) expect(validId(bad)).toBe(false);
  });
  it("accepts a member with a diary and links it", async () => {
    expect(await checkMember(fake(all), SERVERS, USER, CHANNEL))
      .toEqual({ problem: null, warnings: [], username: "steve", diaryUrl: `https://discord.com/channels/${STAFF}/${CHANNEL}` });
  });
  it("refuses strangers, bots, unknown channels and channels of other servers", async () => {
    const run = async (over: Record<string, unknown>) => (await checkMember(fake({ ...all, ...over }), SERVERS, USER, CHANNEL)).problem;
    expect(await run({ [`/guilds/${STAFF}/members/${USER}`]: null })).toMatch(/not a member of the staff server/);
    expect(await run({ [`/guilds/${STAFF}/members/${USER}`]: { user: { ...person.user, bot: true } } })).toMatch(/is a bot/);
    expect(await run({ [`/channels/${CHANNEL}`]: null })).toMatch(/cannot see a diary channel/);
    expect(await run({ [`/channels/${CHANNEL}`]: { id: CHANNEL, guild_id: USER } })).toMatch(/not in the staff server/);
  });
  it("only warns when they miss the main server or Discord cannot check", async () => {
    const r = await checkMember(fake({ ...all, [`/guilds/${MAIN}/members/${USER}`]: null }), SERVERS, USER, CHANNEL);
    expect([r.problem, r.warnings.length]).toEqual([null, 1]);
    for (const d of [new Discord(undefined), fake({}, 401), fake({}, 500), fake({}, 429)]) {
      const u = await checkMember(d, SERVERS, USER, CHANNEL);
      expect(u.problem).toBeNull();
      expect(u.warnings.join()).toMatch(/Not everything was checked/);
    }
  });
});

describe("passwords", () => {
  it("hashes with PBKDF2 at the Workers maximum and verifies only the right password", async () => {
    const h = await hash("correct horse battery");
    expect(h).toMatch(new RegExp(`^pbkdf2-sha256\\$${ROUNDS}\\$`));
    expect(h).not.toContain("correct horse");
    expect(await verify("correct horse battery", h)).toBe(true);
    expect(await verify("correct horse batterz", h)).toBe(false);
    expect(await hash("same")).not.toEqual(await hash("same"));
  });
  it("refuses stored hashes it did not write", async () => {
    expect(await verify("x", "$2a$12$abc")).toBe(false);
    expect(await verify("x", "pbkdf2-sha256$999999999$AAAA$AAAA")).toBe(false);
  });
  it("generates 16 characters without look-alikes", () => {
    const p = generate();
    expect(p).toHaveLength(16);
    expect(p).not.toMatch(/[0O1lI]/);
    expect(new Set(Array.from({ length: 50 }, () => generate())).size).toBe(50);
  });
  it("refuses weak new passwords", () => {
    expect(weakness("abcdefghij", "abcdefghik", "Steve")).toMatch(/not the same/);
    expect(weakness("short", "short", "Steve")).toMatch(/at least/);
    expect(weakness("mySteveRocks!", "mySteveRocks!", "steve")).toMatch(/your name/);
    expect(weakness("a-long-enough-one", "a-long-enough-one", "Steve")).toBeNull();
  });
});

describe("rules", () => {
  it("knows Minecraft names", () => {
    expect(validName("Steve_1")).toBe(true);
    expect(validName("ab")).toBe(false);
    expect(validName("x'; DROP TABLE")).toBe(false);
    expect(validName("a".repeat(17))).toBe(false);
  });
  it("accepts only https diary links without credentials", () => {
    expect(diaryProblem("https://discord.com/channels/1/2")).toBeNull();
    expect(diaryProblem("javascript:alert(1)")).not.toBeNull();
    expect(diaryProblem("http://example.com")).not.toBeNull();
    expect(diaryProblem("https://u:p@example.com")).not.toBeNull();
  });
  it("keeps the bot away from admin accounts", () => {
    const admin = acct({ kind: "admin", adminTitle: "founder", role: "founder" });
    expect(botProblem("Steve_1", "helper", null, admin)).toMatch(/admin/);
    expect(botProblem("Steve_1", "nobody", null, null)).toMatch(/role/);
    expect(botProblem("Steve_1", "helper", null, null)).toBeNull();
    expect(botChangeProblem(admin)).toMatch(/admin/);
    expect(botChangeProblem(null)).toMatch(/no website account/);
  });
  it("lets only admins manage, never themselves, and founders only by founders", () => {
    const founder = acct({ name: "Founder1", kind: "admin", adminTitle: "founder" });
    const other = acct({ name: "Admin1", kind: "admin", adminTitle: "other" });
    const helper = acct();
    expect(manageProblem(helper, other)).toMatch(/Only admin/);
    expect(manageProblem(other, other)).toMatch(/own account/);
    expect(manageProblem(other, founder)).toMatch(/founder/);
    expect(manageProblem(founder, other)).toBeNull();
    expect(manageProblem(other, helper)).toBeNull();
    expect(createProblem(other, "New_one", "helper", null)).toBeNull();
    expect(createProblem(other, "New_one", "helper", helper)).toMatch(/already/);
    expect(createProblem(helper, "New_one", "helper", null)).toMatch(/Only admin/);
    expect(createProblem(other, "New_one", "founder", null)).toMatch(/admin accounts only/);
    expect(botProblem("New_one", "founder", null, null)).toMatch(/cannot make founders/);
  });
  it("takes nicknames", () => {
    for (const ok of ["Jo", "Big Steve", "\u0141ukasz", "x.y-z_1"]) expect(validNickname(ok)).toBe(true);
    for (const bad of ["J", " Jo", "Jo ", "a  b", "a/b", "<b>", "..", "a".repeat(33), "a\nb"]) expect(validNickname(bad)).toBe(false);
  });
  it("lets only founders delete, and only staff accounts", () => {
    const founder = acct({ name: "Founder1", kind: "admin", adminTitle: "founder" });
    const owner = acct({ name: "Owner1", kind: "admin", adminTitle: "owner" });
    expect(deleteProblem(founder, acct())).toBeNull();
    expect(deleteProblem(owner, acct())).toMatch(/Only a founder/);
    expect(deleteProblem(acct(), acct())).toMatch(/Only a founder/);
    expect(deleteProblem(founder, owner)).toBeNull();
    expect(deleteProblem(founder, acct({ name: "Other", kind: "admin", adminTitle: "founder" }))).toBeNull();
    expect(deleteProblem(founder, founder)).toMatch(/your own/);
    expect(deleteProblem(founder, null)).toMatch(/no website account/);
    expect(isFounder({ ...founder, disabled: true })).toBe(false);
  });
  it("labels admins by title and staff by role", () => {
    expect(label(acct({ kind: "admin", adminTitle: "owner" }))).toBe("Owner");
    expect(label(acct({ kind: "admin", adminTitle: "other" }))).toBe("Administrator");
    expect(label(acct())).toBe("Helper");
  });
});

describe("roles", () => {
  it("carries the handbook with the owner's meanings of GM, CM and SM", () => {
    expect(roles().length).toBeGreaterThanOrEqual(10);
    expect(role("overseer")?.long).toBe("General Manager");
    expect(role("manager")?.long).toBe("Community Manager");
    expect(role("seniormoderator")?.short).not.toBe("SM");
    expect(jobs()).toEqual([]);
    expect(["gma", "cma", "staffmanager", "sma", "prteam", "developer"].map((id) => role(id)?.short)).toEqual(["GMA", "CMA", "SM", "SMA", "PR", "Dev"]);
    expect(roles().map((r) => r.id).slice(0, 6)).toEqual(["founder", "overseer", "gma", "manager", "cma", "staffmanager"]);
    expect(JSON.stringify(roles())).not.toMatch(/to be confirmed/i);
    expect(chain()[0]!.id).toBe("helper");
  });
  it("gives a role without pictures a neighbour's seal and its short name as the badge", () => {
    expect([role("sma")?.seal, role("sma")?.badge, role("helper")?.seal, role("helper")?.badge]).toEqual(["staff", "", "helper", "helper"]);
    const v: pages.Viewer = { account: acct({ kind: "admin", adminTitle: "founder" }), role: role("founder"), csrf: "t" };
    const html = pages.accountsPage(v, [acct({ name: "Ann", role: "sma" })], SERVERS, null, 0);
    expect(html).toContain("seal_staff.png");
    expect(html).not.toContain("badges/sma.png");
    expect(html).toContain('<span class="chip sand">SMA</span>');
    expect(html).toContain('<option value="prteam">');
  });
  it("leaves out the plugin's own website command", () => {
    expect(JSON.stringify(roles())).not.toContain("/webadmin");
  });
});

describe("pages", () => {
  it("escapes everything and compares secrets exactly", () => {
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("abc", "abcd")).toBe(false);
    expect(sameSecret(null, "abc")).toBe(false);
  });
  it("renders pages without scripts or inline styles, escaping names", () => {
    const v: pages.Viewer = { account: acct({ diaryUrl: "https://example.com/d?a=1&b=<2>" }), role: role("helper"), csrf: "tok" };
    const admin: pages.Viewer = { ...v, account: acct({ kind: "admin", adminTitle: "founder" }) };
    const all = [
      pages.login("<bad>", "<x>"), pages.dashboard(v, Date.now()), pages.rolesPage(v), pages.rolePage(v, role("overseer")!),
      pages.accountPage(v, null, Date.now()), pages.accountsPage(admin, [acct({ discordId: "1".repeat(18), discordName: "<bad>" })], SERVERS,
        { tone: "rose", text: "<bad>" }, Date.now(), { name: "<bad>", role: "helper", discordId: "<bad>", channelId: "<2>" }),
      pages.accountsPage(admin, [], { main: null, staff: null }, null, 0), pages.deletePage(admin, acct({ name: "<bad>" })),
      pages.settingsPage(admin, { main: { id: "<bad>", name: "<bad>" }, staff: null }, false, null),
    ];
    for (const html of all) {
      expect(html).not.toMatch(/<script|style=|\son[a-z]+=/i);
      expect(html).not.toContain("<bad>");
      expect(html).not.toContain("<2>");
    }
    expect(pages.rolePage(v, role("overseer")!)).not.toContain("to be confirmed");
    expect(pages.rolesPage(v)).toContain("Staff Manager");
  });
  it("shows a one-time password only when asked", () => {
    const v: pages.Viewer = { account: acct({ kind: "admin", adminTitle: "founder" }), role: role("founder"), csrf: "t" };
    expect(pages.accountsPage(v, [], SERVERS, { tone: "sage", text: "Made", secret: "Pw123456789abcde" }, 0)).toContain("Pw123456789abcde");
    expect(pages.accountsPage(v, [], SERVERS, { tone: "sage", text: "Made" }, 0)).not.toContain("shown only this once");
  });
});

describe("diaries", () => {
  const admin = acct({ name: "Boss", kind: "admin", adminTitle: "other", role: "admin" });
  const ann = acct({ name: "Ann", diaryChannelId: CHANNEL, diaryUrl: `https://discord.com/channels/${STAFF}/${CHANNEL}` });
  const MSG = "100000000000000009";
  const raw = (over: Record<string, unknown> = {}) => ({
    id: MSG, type: 0, content: "Hello <@100000000000000003> in <#100000000000000004> <:wave:100000000000000005>",
    timestamp: "2026-12-19T10:00:00.000000+00:00", edited_timestamp: null,
    author: { id: USER, username: "ann", global_name: "Ann <b>" }, mentions: [{ id: USER, username: "steve" }],
    attachments: [], embeds: [], ...over,
  });

  it("lets staff read their own diary and admins every diary", () => {
    expect(diaryViewProblem(ann, ann)).toBeNull();
    expect(diaryViewProblem(admin, ann)).toBeNull();
    expect(diaryViewProblem(acct({ name: "Bob" }), ann)).toMatch(/your own diary only/);
    expect(diaryViewProblem(acct({ name: "Bob" }), null)).toMatch(/your own diary only/);
    expect(diaryViewProblem(admin, null)).toMatch(/no website account/);
    expect(diaryViewProblem(acct({ name: "Bob" }), acct({ name: "bob" }))).toMatch(/not linked yet/);
    expect(diaryViewProblem(admin, acct({ name: "Bob" }))).toMatch(/no diary channel/);
    expect(diaryViewProblem(acct({ name: "Boss", kind: "admin", adminTitle: "other", disabled: true }), ann)).toMatch(/your own/);
  });

  it("turns Discord's markup into words and keeps system messages out", () => {
    const m = toMessage(raw())!;
    expect(m.text).toBe("Hello @steve in #channel :wave:");
    expect([m.author, m.bot, m.edited, m.at]).toEqual(["Ann <b>", false, false, Date.UTC(2026, 11, 19, 10)]);
    expect(toMessage(raw({ type: 7 }))).toBeNull();
    expect(toMessage(raw({ type: 19 }))).not.toBeNull();
    expect(plainText("<@100000000000000099> <@&100000000000000098> <t:0:R>")).toBe("@someone @role 1 Jan 1970, 00:00 UTC");
  });

  it("shows pictures from Discord's own hosts only", () => {
    expect(pictureUrl("https://cdn.discordapp.com/attachments/1/2/a.png?ex=1")).toBe("https://cdn.discordapp.com/attachments/1/2/a.png?ex=1");
    for (const bad of ["http://cdn.discordapp.com/a.png", "https://cdn.discordapp.com.evil.example/a.png", "https://evil.example/a.png",
      "javascript:alert(1)", "https://user@media.discordapp.net/a.png", null, 5]) expect(pictureUrl(bad)).toBeNull();
    const m = toMessage(raw({ attachments: [
      { filename: "a.png", content_type: "image/png", width: 800, height: 600, url: "https://cdn.discordapp.com/a.png", proxy_url: "https://media.discordapp.net/a.png" },
      { filename: "evil.png", content_type: "image/png", width: 8, height: 6, url: "https://evil.example/x.png", proxy_url: "https://evil.example/x.png" },
      { filename: "notes.txt", content_type: "text/plain", url: "https://cdn.discordapp.com/notes.txt" },
    ] }))!;
    expect(m.pictures).toEqual([{ url: "https://media.discordapp.net/a.png", width: 800, height: 600, name: "a.png" }]);
    expect(m.files).toEqual(["evil.png", "notes.txt"]);
  });

  it("reads a bot's embeds as text and copies a whole message for a mark", () => {
    const m = toMessage(raw({ content: "", author: { id: "1", username: "staffbot", bot: true }, embeds: [
      { type: "rich", title: "Shift report", description: "Two tickets", fields: [{ name: "Hours", value: "3" }], footer: { text: "Auto" } },
      { type: "link", title: "A preview", description: "left out" },
    ], attachments: [{ filename: "log.txt", url: "https://cdn.discordapp.com/log.txt" }] }))!;
    expect(m.embeds).toEqual([{ title: "Shift report", text: "Two tickets", fields: [{ name: "Hours", value: "3" }], footer: "Auto" }]);
    expect(summary(m)).toBe("Shift report\nTwo tickets\nHours: 3\n(1 attachment; open it in Discord)");
    expect(summary({ ...m, embeds: [], files: [], text: "x".repeat(5000) }).length).toBe(4000);
  });

  it("notices messages hidden by the Message Content Intent", () => {
    const empty = toMessage(raw({ content: "" }))!;
    const bot = toMessage(raw({ content: "", author: { id: "1", username: "b", bot: true } }))!;
    expect(looksHidden([empty, bot])).toBe(true);
    expect(looksHidden([empty, toMessage(raw())!])).toBe(false);
    expect(looksHidden([bot])).toBe(false);
    expect(looksHidden([])).toBe(false);
  });

  it("checks notes and message links", () => {
    expect(noteProblem("  ")).toMatch(/Write the note/);
    expect(noteProblem("x".repeat(1001))).toMatch(/at most 1000/);
    expect(noteProblem("Fine")).toBeNull();
    expect(jumpLink(ann.diaryUrl, MSG)).toBe(`https://discord.com/channels/${STAFF}/${CHANNEL}/${MSG}`);
    expect(jumpLink("https://example.com/diary", MSG)).toBeNull();
    expect(jumpLink(ann.diaryUrl, "1/../x")).toBeNull();
    expect(jumpLink(null, MSG)).toBeNull();
  });

  it("asks Discord for a page of messages and for one message", async () => {
    const asked: string[] = [];
    const d = new Discord("t", async (url) => {
      asked.push(url);
      return url.includes("/messages/") ? Response.json(raw()) : Response.json([raw(), raw({ id: "100000000000000008", type: 6 })]);
    });
    const page = await d.messages(CHANNEL, "100000000000000010");
    expect(asked[0]).toBe(`https://discord.com/api/v10/channels/${CHANNEL}/messages?limit=50&before=100000000000000010`);
    expect(page.state === "ok" && [page.value.messages.length, page.value.oldest, page.value.more]).toEqual([1, "100000000000000008", false]);
    const one = await d.message(CHANNEL, MSG);
    expect(one.state === "ok" && one.value?.id).toBe(MSG);
    expect((await new Discord("t", async () => new Response("{}", { status: 403 })).messages(CHANNEL, null)).state).toBe("missing");
    expect((await new Discord(undefined).messages(CHANNEL, null)).state).toBe("unchecked");
    const other = new Discord("t", async (url) => { asked.push(url); return Response.json([]); }, "http://127.0.0.1:9");
    await other.messages(CHANNEL, null);
    expect(asked.at(-1)).toBe(`http://127.0.0.1:9/channels/${CHANNEL}/messages?limit=50`);
  });

  it("draws a diary read-only for its owner and with tools for an admin", () => {
    const message = toMessage(raw({ content: "<script>alert(1)</script>" }))!;
    const view: pages.DiaryView = {
      messages: { state: "ok", value: { messages: [message], oldest: MSG, more: true } },
      marks: [{ messageId: "100000000000000007", author: "Ann", text: "Old <i>copy</i>", postedAt: 1, markedBy: "Boss", markedAt: 2 }],
      notes: [{ id: 4, author: "Boss", text: "Read <this>", createdAt: 3 }], before: null, notice: null, draft: "",
    };
    const mine = pages.diaryPage({ account: ann, role: role("helper"), csrf: "tok" }, ann, view);
    expect(mine).toContain("My diary");
    expect(mine).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mine).toContain("Old &lt;i&gt;copy&lt;/i&gt;");
    expect(mine).toContain("Read &lt;this&gt;");
    expect(mine).toContain(`/diary?name=Ann&amp;before=${MSG}`);
    expect(mine).not.toMatch(/<script|<textarea|action="\/diary\//);
    const theirs = pages.diaryPage({ account: admin, role: role("admin"), csrf: "tok" }, ann, view);
    expect(theirs).toContain("Ann's diary");
    for (const path of ["mark", "unmark", "note", "note-delete"]) expect(theirs).toContain(`action="/diary/${path}"`);
    const unread = pages.diaryPage({ account: ann, role: role("helper"), csrf: "tok" }, ann,
      { ...view, messages: { state: "unchecked", why: "Discord refused the bot token; set a new one." } });
    expect(unread).toContain("could not read this diary");
    expect(unread).toContain("Old &lt;i&gt;copy&lt;/i&gt;");
  });
});
