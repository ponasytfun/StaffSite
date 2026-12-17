import { describe, expect, it } from "vitest";
import { generate, hash, verify, weakness, ROUNDS } from "../src/passwords";
import { botChangeProblem, botProblem, createProblem, diaryProblem, label, manageProblem, validName, type Account } from "../src/rules";
import { chain, jobs, role, roles } from "../src/roles";
import { esc, sameSecret } from "../src/util";
import * as pages from "../src/pages";

const acct = (over: Partial<Account> = {}): Account => ({
  name: "Steve_1", uuid: null, role: "helper", kind: "staff", adminTitle: null, diaryUrl: null,
  passwordSetAt: 1, disabled: false, createdAt: 1, lastLoginAt: 0, ...over,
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
    expect(weakness("mySteveRocks!", "mySteveRocks!", "steve")).toMatch(/Minecraft name/);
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
    expect(jobs().map((j) => [j.short, j.long])).toEqual([["SM", "Staff Manager"]]);
    expect(role("staffmanager")).toBeUndefined();
    expect(JSON.stringify(roles())).not.toMatch(/to be confirmed/i);
    expect(chain()[0]!.id).toBe("helper");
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
      pages.accountPage(v, null, Date.now()), pages.accountsPage(admin, [acct()], null, Date.now()),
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
    expect(pages.accountsPage(v, [], { tone: "sage", text: "Made", secret: "Pw123456789abcde" }, 0)).toContain("Pw123456789abcde");
    expect(pages.accountsPage(v, [], { tone: "sage", text: "Made" }, 0)).not.toContain("shown only this once");
  });
});
