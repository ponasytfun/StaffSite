import { icon } from "./icons";
import { chain, fullName, groups, jobs, role, roles, type Role } from "./roles";
import { CSS_VERSION } from "./roles.generated";
import type { DiaryPage, Found, Guild, Servers } from "./discord";
import { jumpLink, looksHidden, MAX_NOTE, summary, type Message } from "./diary";
import type { Mark, Note } from "./store";
import { deleteProblem, isFounder, label, manageProblem, managesAccounts, marksDiaries, MAX_NAME, TITLES, type Account } from "./rules";
import { MIN_LENGTH } from "./passwords";
import { ago, date, esc } from "./util";

/**
 * The HTML of every page. Pages carry no script and no inline style (the Content-Security-Policy forbids both); the
 * phone menu is a plain <details> element. Every text from the database, the bot or a form goes through esc().
 */

export interface Viewer {
  account: Account;
  role: Role | undefined;
  csrf: string;
}

export interface Notice {
  text: string;
  tone: "sage" | "rose" | "sand";
  /** A password to show once, after an admin made or reset an account. */
  secret?: string;
}

const when = (at: number, now: number) => `<time title="${esc(date(at))}">${esc(ago(at, now))}</time>`;
const chip = (cls: string, text: string) => `<span class="chip ${cls}">${esc(text)}</span>`;
/** A role's badge picture, or its short name for a role that has no picture of its own. */
function badge(id: string): string {
  const r = role(id);
  if (r && !r.badge) return chip("sand", r.short || r.name);
  return `<img class="badge pixel" src="/static/badges/${esc(r?.badge ?? id)}.png" alt="" width="60" height="18">`;
}
const seal = (id: string, size: string) =>
  `<span class="seal ${size}"><img class="pixel" src="/static/seals/seal_${esc(role(id)?.seal ?? id)}.png" alt=""></span>`;
/** The link to an account's own diary: the page on this site, or Discord for an account that has only a link. */
const ownDiary = (a: Account, cls: string, text: string) => (a.diaryChannelId ? `<a${cls} href="/diary">${icon("book")}${text}</a>`
  : a.diaryUrl ? `<a${cls} href="${esc(a.diaryUrl)}" target="_blank" rel="noopener noreferrer">${icon("book")}${text}</a>` : "");
const list = (items: string[], cls = "") => `<ul class="list ${cls}">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
const csrfField = (v: Viewer) => `<input type="hidden" name="csrf" value="${esc(v.csrf)}">`;

function greeting(now: number): string {
  const h = new Date(now).getUTCHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function head(title: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="dark">`
    + `<title>${esc(title)} · Myrren SMP Staff</title>`
    + `<link rel="icon" href="/static/seals/crest.png"><link rel="stylesheet" href="/static/site.css?v=${CSS_VERSION}"></head>`;
}

function navLink(href: string, iconName: string, text: string, active: string): string {
  return `<a href="${href}"${href === active ? ' class="on" aria-current="page"' : ""}>${icon(iconName)}<span>${esc(text)}</span></a>`;
}

function nav(v: Viewer, active: string): string {
  let b = `<nav class="nav">` + navLink("/", "home", "Dashboard", active) + navLink("/roles", "layers", "Staff roles", active);
  if (v.role) b += navLink(`/roles/${v.role.id}`, "compass", "My role", active);
  if (v.account.kind === "admin") {
    b += `<div class="sep"></div><div class="label eyebrow">Oversight</div>` + navLink("/accounts", "users", "Accounts", active)
      + navLink("/diaries", "book", "Diaries", active);
    if (isFounder(v.account)) b += navLink("/settings", "shield", "Settings", active);
  }
  b += `<div class="sep"></div>` + navLink("/account", "key", "My account", active);
  if (v.account.diaryChannelId) b += navLink("/diary", "book", "My diary", active);
  else if (v.account.diaryUrl) {
    b += `<a href="${esc(v.account.diaryUrl)}" target="_blank" rel="noopener noreferrer">${icon("book")}<span>My diary</span></a>`;
  }
  return b + `</nav>`;
}

function me(v: Viewer): string {
  return `<div class="me"><div class="who">${seal(v.role?.id ?? "staff", "sm")}<div><strong>${esc(v.account.name)}</strong>`
    + `<small>${esc(label(v.account))}</small></div></div>`
    + `<form method="post" action="/logout">${csrfField(v)}`
    + `<button class="btn small ghost block" type="submit">${icon("logout")}Sign out</button></form></div>`;
}

export function page(title: string, v: Viewer, active: string, body: string): string {
  const brand = `<a class="brand" href="/"><img class="pixel" src="/static/brand/tab_wordmark.png" alt="Myrren" width="128" height="29">`
    + `<span>Staff</span></a>`;
  return head(title) + `<body><div class="shell"><aside class="side">${brand}${nav(v, active)}${me(v)}</aside>`
    + `<header class="topbar">${brand}<details><summary aria-label="Menu">${icon("menu")}</summary><div class="menu">`
    + `${nav(v, active)}${me(v)}</div></details></header><main class="main">${body}</main></div></body></html>`;
}

function notice(n: Notice | null): string {
  if (!n) return "";
  let b = `<div class="notice ${n.tone}" role="status">${icon(n.tone === "rose" ? "warn" : "check")}<div>${esc(n.text)}`;
  if (n.secret) {
    b += `<div class="mt7">Password, shown only this once: <code class="secret">${esc(n.secret)}</code></div>`
      + `<div class="small mt7">Send it to them privately. The site keeps only a hash of it and cannot show it again.</div>`;
  }
  return b + `</div></div>`;
}

// ------------------------------------------------------------------ sign-in

const SCENE = `<svg class="scene" viewBox="0 0 800 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <circle cx="318" cy="96" r="24" fill="#d9cfb4" opacity=".5"/>
  <circle cx="309" cy="90" r="5" fill="#c4b997" opacity=".5"/>
  <path d="M0 300 L90 220 L150 262 L250 170 L330 240 L410 190 L520 268 L600 205 L700 262 L800 214 V420 H0Z" fill="#5b6870"/>
  <path d="M0 330 L120 270 L210 312 L300 258 L380 300 L470 250 L560 304 L660 262 L800 300 V420 H0Z" fill="#53606a"/>
  <g fill="#434e57">
    <rect x="452" y="214" width="16" height="70"/><rect x="448" y="206" width="24" height="10"/>
    <rect x="448" y="200" width="5" height="6"/><rect x="458" y="200" width="5" height="6"/><rect x="467" y="200" width="5" height="6"/>
    <rect x="472" y="246" width="56" height="44"/><rect x="528" y="226" width="16" height="64"/><rect x="524" y="218" width="24" height="10"/>
    <rect x="524" y="212" width="5" height="6"/><rect x="534" y="212" width="5" height="6"/><rect x="543" y="212" width="5" height="6"/>
    <rect x="472" y="240" width="6" height="6"/><rect x="484" y="240" width="6" height="6"/><rect x="496" y="240" width="6" height="6"/>
    <rect x="508" y="240" width="6" height="6"/><rect x="520" y="240" width="6" height="6"/>
  </g>
  <rect x="492" y="266" width="16" height="24" fill="#384249"/>
  <rect x="457" y="232" width="6" height="8" fill="#dfca9c" opacity=".7"/><rect x="533" y="244" width="6" height="8" fill="#dfca9c" opacity=".7"/>
  <path d="M0 360 L140 318 L260 352 L380 322 L520 356 L640 326 L800 350 V420 H0Z" fill="#4a555e"/>
  <path d="M0 392 L180 366 L360 390 L560 368 L800 388 V420 H0Z" fill="#434d55"/>
</svg>`;

export function login(error: string | null, name: string): string {
  return head("Sign in") + `<body><div class="auth"><section class="art">${SCENE}`
    + `<div class="copy"><img class="pixel" src="/static/brand/tab_wordmark.png" alt="Myrren" width="192" height="44">`
    + `<h1>The staff handbook, and your place in it.</h1>`
    + `<p>What every role on the team does, who you go to, and how to do the job well, in one place.</p></div>`
    + `<div class="foot">Myrren SMP staff only. Accounts are given by the staff bot or by an admin.</div></section>`
    + `<section class="form"><div class="box"><h2>Sign in</h2><p>Use the name and the password you were given.</p>`
    + (error ? `<div class="notice rose" role="alert">${icon("warn")}<div>${esc(error)}</div></div>` : "")
    + `<form method="post" action="/login" autocomplete="on">`
    + `<div class="field"><label for="name">Name</label><input class="input" id="name" name="name" maxlength="${MAX_NAME}" `
    + `autocomplete="username" autocapitalize="off" spellcheck="false" required value="${esc(name)}"></div>`
    + `<div class="field"><label for="password">Password</label><input class="input" id="password" name="password" `
    + `type="password" maxlength="128" autocomplete="current-password" required></div>`
    + `<button class="btn primary block" type="submit">${icon("arrow")}Sign in</button></form>`
    + `<p class="muted small mt22">Lost your password? Ask the staff bot for a new one, or ask an admin.</p>`
    + `</div></section></div></body></html>`;
}

// ------------------------------------------------------------------ roles

function ladder(highlight: string | null): string {
  return `<div class="ladder">` + chain().map((r, i) => (i > 0 ? `<span class="arrow">${icon("arrow")}</span>` : "")
    + `<a class="step${r.id === highlight ? " on" : ""}" href="/roles/${esc(r.id)}">${seal(r.id, "sm")}`
    + `<span>${esc(r.short || r.name)}</span></a>`).join("") + `</div>`;
}

export function rolesPage(v: Viewer): string {
  let b = `<div class="page-head"><div><div class="eyebrow">Handbook</div><h1>Staff roles</h1><p>Every job on the Myrren SMP `
    + `staff team, highest first. Open a role for its duties, its tools, its limits and who it goes to.</p></div></div>`
    + `<section class="card"><div class="card-head"><h2>${icon("up")}The chain of escalation</h2></div>${ladder(v.role?.id ?? null)}`
    + `<p class="muted small m0 mt14">A case you cannot or may not decide goes one step up.</p></section>`;
  for (const group of groups()) {
    b += `<div class="group-title"><h2>${esc(group)}</h2></div><div class="grid g3">`;
    for (const r of roles().filter((x) => x.group === group)) {
      const mine = v.role?.id === r.id;
      b += `<a class="card role-card${mine ? " mine" : ""}" href="/roles/${esc(r.id)}"><div class="top">${seal(r.id, "")}`
        + `<div><h3>${esc(r.name)}</h3>${badge(r.id)}</div></div><p>${esc(r.summary)}</p><div class="foot">`
        + (r.long ? chip("sand", `${r.short} · ${r.long}`) : "")
        + (mine ? chip("sage", "You") : "") + `</div></a>`;
    }
    b += `</div>`;
  }
  if (jobs().length > 0) {
    b += `<div class="group-title"><h2>Jobs without a rank of their own</h2></div><div class="grid g2">`;
    for (const j of jobs()) {
      b += `<section class="card"><div class="card-head"><h2>${icon("compass")}${esc(j.name)}</h2>`
        + (j.long ? chip("sand", `${j.short} = ${j.long}`) : "") + `</div><p>${esc(j.summary)}</p>${list(j.duties)}`
        + (j.escalation ? `<p class="small mt14 m0">${esc(j.escalation)}</p>` : "")
        + (j.note ? `<p class="muted small mt14 m0">${esc(j.note)}</p>` : "") + `</section>`;
    }
    b += `</div>`;
  }
  return page("Staff roles", v, "/roles", b);
}

export function rolePage(v: Viewer, r: Role): string {
  const mine = v.role?.id === r.id;
  let b = `<p class="small mb14 m0t"><a href="/roles">Staff roles</a> <span class="muted">/ ${esc(r.name)}</span></p>`
    + `<div class="card hero">${seal(r.id, "big")}<div class="grow"><div class="eyebrow">${esc(r.group)}</div>`
    + `<h1>${esc(r.name)}</h1><div class="meta">${badge(r.id)}`
    + (r.long ? chip("sand", `${r.short} = ${r.long}`) : "")
    + (mine ? chip("sage", "Your role") : "") + `</div><p>${esc(r.summary)}</p></div></div>`;
  b += `<div class="grid g2 mt18"><section class="card"><div class="card-head"><h2>${icon("compass")}The job</h2></div>${list(r.duties)}</section>`
    + `<section class="card"><div class="card-head"><h2>${icon("shield")}Tools and permissions</h2></div>${list(r.powers, "sand")}</section></div>`;
  b += `<section class="card mt18"><div class="card-head"><h2>${icon("up")}Escalation</h2></div><p class="mb14">${esc(r.escalation)}</p>`
    + `${ladder(r.id)}</section>`;
  b += `<div class="grid g2 mt18"><section class="card"><div class="card-head"><h2>${icon("check")}Do</h2></div>${list(r.dos, "do")}</section>`
    + `<section class="card"><div class="card-head"><h2>${icon("x")}Don't</h2></div>${list(r.donts, "dont")}</section></div>`;
  return page(r.name, v, mine ? `/roles/${r.id}` : "/roles", b);
}

// ------------------------------------------------------------------ dashboard

export function dashboard(v: Viewer, now: number): string {
  const a = v.account;
  const r = v.role;
  let b = `<div class="card hero">${seal(r?.id ?? "staff", "big")}<div class="grow"><div class="eyebrow">${esc(greeting(now))}</div>`
    + `<h1>${esc(a.name)}</h1><div class="meta">${r ? badge(r.id) : ""}${chip("teal", label(a))}`
    + (a.lastLoginAt > 0 ? `<span class="muted small">Signed in ${when(a.lastLoginAt, now)}</span>` : "")
    + `</div>${r ? `<p>${esc(r.summary)}</p>` : ""}</div><div class="actions">`
    + (r ? `<a class="btn" href="/roles/${esc(r.id)}">${icon("compass")}My role guide</a>` : "")
    + ownDiary(a, ' class="btn primary"', "Open my diary")
    + `</div></div>`;
  if (!a.diaryUrl && !a.diaryChannelId) {
    b += `<div class="notice sand mt18">${icon("book")}<div>Your diary is not linked yet. Ask an admin.</div></div>`;
  }
  if (r) {
    b += `<div class="grid g3 mt18"><section class="card span2"><div class="card-head"><h2>${icon("compass")}Your job</h2>`
      + `<a class="small" href="/roles/${esc(r.id)}">Full guide</a></div>${list(r.duties)}</section>`
      + `<section class="card"><div class="card-head"><h2>${icon("up")}Who you go to</h2></div><p class="m0">${esc(r.escalation)}</p></section></div>`
      + `<div class="grid g2 mt18"><section class="card"><div class="card-head"><h2>${icon("check")}Do</h2></div>${list(r.dos, "do")}</section>`
      + `<section class="card"><div class="card-head"><h2>${icon("x")}Don't</h2></div>${list(r.donts, "dont")}</section></div>`;
  }
  b += `<section class="card mt18"><div class="card-head"><h2>${icon("up")}The chain of escalation</h2>`
    + `<a class="small" href="/roles">All roles</a></div>${ladder(r?.id ?? null)}</section>`;
  return page("Dashboard", v, "/", b);
}

// ------------------------------------------------------------------ account

const row = (k: string, vHtml: string) => `<tr><td class="muted w38">${esc(k)}</td><td>${vHtml}</td></tr>`;

export function accountPage(v: Viewer, n: Notice | null, now: number): string {
  const a = v.account;
  const b = `<div class="page-head"><div><div class="eyebrow">Settings</div><h1>My account</h1><p>Your sign-in and what the `
    + `website knows about you.</p></div></div>${notice(n)}`
    + `<div class="grid g2"><section class="card"><div class="card-head"><h2>${icon("users")}Account</h2></div><table class="table"><tbody>`
    + row("Name", esc(a.name)) + (a.discordId ? row("Discord", esc(a.discordName ? `@${a.discordName}` : a.discordId)) : "") + row("Shown as", esc(label(a)))
    + row("Kind", a.kind === "admin" ? "Admin account" : "Staff account (made by the staff bot or an admin)")
    + row("Role", v.role ? `<a href="/roles/${esc(v.role.id)}">${esc(fullName(v.role))}</a>` : esc(a.role))
    + row("Diary", a.diaryChannelId ? `<a href="/diary">Read my diary</a>` : a.diaryUrl ? `<a href="${esc(a.diaryUrl)}" target="_blank" rel="noopener noreferrer">Open diary</a>`
      : `<span class="muted">Not linked yet; ask an admin.</span>`)
    + row("Password set", when(a.passwordSetAt, now)) + row("Account made", esc(date(a.createdAt)))
    + `</tbody></table></section><section class="card"><div class="card-head"><h2>${icon("key")}Change password</h2></div>`
    + `<form method="post" action="/account/password">${csrfField(v)}`
    + `<input type="hidden" name="username" autocomplete="username" value="${esc(a.name)}">`
    + `<div class="field"><label for="current">Current password</label><input class="input" id="current" name="current" `
    + `type="password" maxlength="128" autocomplete="current-password" required></div>`
    + `<div class="field"><label for="next">New password</label><input class="input" id="next" name="next" type="password" `
    + `minlength="${MIN_LENGTH}" maxlength="128" autocomplete="new-password" required></div>`
    + `<div class="field"><label for="again">New password again</label><input class="input" id="again" name="again" `
    + `type="password" minlength="${MIN_LENGTH}" maxlength="128" autocomplete="new-password" required></div>`
    + `<p class="muted small">At least ${MIN_LENGTH} characters. Other browsers signed in to this account are signed out.</p>`
    + `<button class="btn primary" type="submit">${icon("check")}Save new password</button></form></section></div>`;
  return page("My account", v, "/account", b);
}

/** What an admin typed into the form, shown again when the site refuses it. */
export interface Draft { name: string; role: string; discordId: string; channelId: string }

const field = (id: string, name: string, text: string, value: string, hint: string, attrs: string) =>
  `<div class="field"><label for="${id}">${esc(text)}</label><input class="input" id="${id}" name="${name}" value="${esc(value)}" `
  + `autocomplete="off" autocapitalize="off" spellcheck="false" required ${attrs}><span class="muted small">${esc(hint)}</span></div>`;
const ID_ATTRS = `inputmode="numeric" pattern="[0-9]{17,20}" maxlength="20" title="17 to 20 digits"`;

export function accountsPage(v: Viewer, all: Account[], servers: Servers, n: Notice | null, now: number, draft?: Draft): string {
  let b = `<div class="page-head"><div><div class="eyebrow">Oversight</div><h1>Accounts</h1><p>Every website account. Staff `
    + `accounts come from the form below or from the staff bot. Disabling or resetting a password signs the member out at once.</p></div></div>`
    + notice(n)
    + `<section class="card"><div class="scroll"><table class="table"><thead><tr><th>Member</th><th>Shown as</th><th>Kind</th>`
    + `<th>Last sign-in</th><th>Status</th><th></th></tr></thead><tbody>`;
  for (const a of all) {
    const rid = a.role || "staff";
    b += `<tr><td><div class="hrow">${seal(rid, "sm")}<div><strong>${esc(a.name)}</strong><div>${badge(rid)}</div>`
      + (a.discordId ? `<div class="muted small">${esc(a.discordName ? `@${a.discordName}` : a.discordId)}</div>` : "") + `</div></div></td>`
      + `<td>${esc(label(a))}</td><td>${a.kind === "admin" ? chip("sand", "Admin") : chip("", "Staff")}</td>`
      + `<td class="num">${a.lastLoginAt === 0 ? "never" : when(a.lastLoginAt, now)}</td>`
      + `<td>${a.disabled ? chip("rose", "Disabled") : chip("sage", "Active")}</td><td class="right">`;
    if (manageProblem(v.account, a) === null) {
      const action = (path: string, text: string, cls: string) => `<form class="inline" method="post" action="/accounts/${path}">`
        + `${csrfField(v)}<input type="hidden" name="name" value="${esc(a.name)}"><button class="btn small${cls}" type="submit">${text}</button></form> `;
      b += `<div class="row-actions">` + action(a.disabled ? "enable" : "disable", a.disabled ? "Enable" : "Disable", a.disabled ? "" : " danger")
        + action("reset", "New password", " ghost");
      if (deleteProblem(v.account, a) === null) b += action("confirm-delete", "Delete", " danger");
      b += `</div>`;
    }
    b += `</td></tr>`;
  }
  if (all.length === 0) b += `<tr><td colspan="6" class="muted">No accounts yet.</td></tr>`;
  b += `</tbody></table></div></section>`;
  const options = roles().filter((r) => r.id !== "founder")
    .map((r) => `<option value="${esc(r.id)}"${r.id === (draft?.role || "helper") ? " selected" : ""}>${esc(fullName(r))}</option>`).join("");
  b += `<section class="card mt18 narrow-form"><div class="card-head"><h2>${icon("users")}New staff account</h2></div>`;
  if (!servers.main || !servers.staff) {
    b += `<div class="notice sand">${icon("warn")}<div>The main and the staff Discord server have to be set first. `
      + (isFounder(v.account) ? `<a href="/settings">Open Settings</a>` : "Ask a founder to do it under Settings.") + `</div></div></section>`;
    return page("Accounts", v, "/accounts", b);
  }
  b += `<form method="post" action="/accounts/create">${csrfField(v)}`
    + field("new-name", "name", "Preferred nickname", draft?.name ?? "", "They sign in with this name, and the site shows it.", `maxlength="${MAX_NAME}"`)
    + field("new-discord", "discord_id", "Discord user ID", draft?.discordId ?? "", "They have to be in the staff server.", ID_ATTRS)
    + field("new-channel", "channel_id", "Diary channel ID", draft?.channelId ?? "", "The channel of their diary; the site links to it.", ID_ATTRS)
    + `<div class="field"><label for="new-role">Role</label><select class="input" id="new-role" name="role" required>${options}</select></div>`
    + `<p class="muted small">To copy an ID, turn on Developer Mode in Discord (User Settings, Advanced), then right-click the person or the `
    + `channel. The site makes a random password and shows it to you once.</p>`
    + `<button class="btn primary" type="submit">${icon("check")}Create account</button></form></section>`;
  return page("Accounts", v, "/accounts", b);
}

export function deletePage(v: Viewer, a: Account): string {
  return page("Delete account", v, "/accounts", `<div class="card narrow"><div class="empty">${icon("warn")}<h2>Delete ${esc(a.name)}?</h2>`
    + `<p>${a.kind === "admin" ? `This is an admin account (${esc(TITLES[a.adminTitle ?? "other"])}). ` : ""}Their website account and `
    + `password are removed and they are signed out at once. This cannot be undone. Their Discord account and diary channel stay as `
    + `they are.</p><div class="actions center-row"><a class="btn" href="/accounts">Keep it</a>`
    + `<form class="inline" method="post" action="/accounts/delete">${csrfField(v)}<input type="hidden" name="name" value="${esc(a.name)}">`
    + `<button class="btn danger" type="submit">${icon("x")}Delete account</button></form></div></div></div>`);
}

// ------------------------------------------------------------------ diaries

export function diariesPage(v: Viewer, all: Account[]): string {
  const staff = all.filter((a) => a.kind === "staff");
  let b = `<div class="page-head"><div><div class="eyebrow">Oversight</div><h1>Diaries</h1><p>Every staff member's diary channel, `
    + `read from Discord. Nothing can be written to Discord from here.</p></div></div>`
    + `<section class="card"><div class="scroll"><table class="table"><thead><tr><th>Member</th><th>Role</th><th>Diary</th></tr></thead><tbody>`;
  for (const a of staff) {
    const rid = a.role || "staff";
    b += `<tr><td><div class="hrow">${seal(rid, "sm")}<div><strong>${esc(a.name)}</strong>`
      + (a.discordId ? `<div class="muted small">${esc(a.discordName ? `@${a.discordName}` : a.discordId)}</div>` : "") + `</div></div></td>`
      + `<td>${esc(label(a))}</td><td>`
      + (a.diaryChannelId ? `<a class="btn small" href="/diary?name=${esc(encodeURIComponent(a.name))}">${icon("book")}Read diary</a>`
        : a.diaryUrl ? `<a href="${esc(a.diaryUrl)}" target="_blank" rel="noopener noreferrer">Opens in Discord only</a>`
          : chip("", "Not linked")) + `</td></tr>`;
  }
  if (staff.length === 0) b += `<tr><td colspan="3" class="muted">No staff accounts yet.</td></tr>`;
  return page("Diaries", v, "/diaries", b + `</tbody></table></div></section>`);
}

/** What a diary page shows: one page of messages from Discord, and what admins marked and wrote on the site. */
export interface DiaryView {
  messages: Found<DiaryPage>;
  marks: Mark[];
  notes: Note[];
  /** The message id this page starts before, or null for the newest page. */
  before: string | null;
  notice: Notice | null;
  /** A note the site refused, shown again in the form. */
  draft: string;
}

export function diaryPage(v: Viewer, owner: Account, d: DiaryView): string {
  const own = owner.name.toLowerCase() === v.account.name.toLowerCase();
  const admin = marksDiaries(v.account);
  const here = `/diary?name=${esc(encodeURIComponent(owner.name))}`;
  const hidden = (extra = "") => `${csrfField(v)}<input type="hidden" name="name" value="${esc(owner.name)}">`
    + (d.before ? `<input type="hidden" name="before" value="${esc(d.before)}">` : "") + extra;
  const tool = (path: string, fieldName: string, value: string, text: string) =>
    `<form class="inline" method="post" action="/diary/${path}">${hidden(`<input type="hidden" name="${fieldName}" value="${esc(value)}">`)}`
    + `<button class="btn small ghost" type="submit">${text}</button></form>`;
  const jump = (id: string) => {
    const link = jumpLink(owner.diaryUrl, id);
    return link ? `<a class="small" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open in Discord</a>` : "";
  };
  const shown = d.messages.state === "ok" ? d.messages.value.messages : [];
  const live = new Map(shown.map((m) => [m.id, m]));
  const marked = new Set(d.marks.map((m) => m.messageId));

  let b = `<div class="page-head"><div><div class="eyebrow">Diary</div><h1>${own ? "My diary" : `${esc(owner.name)}'s diary`}</h1>`
    + `<p>A read-only copy of the diary channel in Discord. To write in it, open it in Discord.</p></div>`
    + (owner.diaryUrl ? `<a class="btn" href="${esc(owner.diaryUrl)}" target="_blank" rel="noopener noreferrer">${icon("external")}Open in Discord</a>` : "")
    + `</div>${notice(d.notice)}`;

  const items: { at: number; html: string }[] = [];
  for (const n of d.notes) {
    items.push({ at: n.createdAt, html: `<li class="msg important"><div class="msg-head"><strong>${esc(n.author)}</strong>`
      + `${chip("sand", "Note on the website")}<span class="muted small">${esc(date(n.createdAt))}</span>`
      + `<span class="msg-tools">${admin ? tool("note-delete", "note", String(n.id), "Delete") : ""}</span></div>`
      + `<div class="msg-body">${esc(n.text)}</div></li>` });
  }
  for (const m of d.marks) {
    const now = live.get(m.messageId);
    items.push({ at: m.markedAt, html: `<li class="msg important"><div class="msg-head"><strong>${esc(now?.author ?? m.author)}</strong>`
      + `${chip("teal", "From the diary")}<span class="muted small">${esc(date(m.postedAt))}</span>`
      + `<span class="msg-tools">${jump(m.messageId)}${admin ? tool("unmark", "message", m.messageId, "Unmark") : ""}</span></div>`
      + `<div class="msg-body">${esc(now ? summary(now) || "(no text)" : m.text)}</div>`
      + `<div class="muted small">Marked by ${esc(m.markedBy)}</div></li>` });
  }
  items.sort((x, y) => y.at - x.at);
  b += `<section class="card"><div class="card-head"><h2>${icon("note")}Important</h2></div>`
    + (items.length > 0 ? `<ul class="msgs">${items.map((i) => i.html).join("")}</ul>` : `<p class="muted m0">Nothing is marked as important yet.</p>`);
  if (admin) {
    b += `<form class="mt16" method="post" action="/diary/note">${hidden()}<div class="field"><label for="note">Add an important note</label>`
      + `<textarea class="input" id="note" name="text" maxlength="${MAX_NOTE}" rows="3" required>${esc(d.draft)}</textarea>`
      + `<span class="muted small">${esc(owner.name)} and the admins see it on this page. It is not sent to Discord.</span></div>`
      + `<button class="btn primary" type="submit">${icon("check")}Save note</button></form>`;
  }
  b += `</section><section class="card mt18"><div class="card-head"><h2>${icon("chat")}Messages</h2>`
    + `<span class="muted small">Newest first</span></div>`;

  const messageHtml = (m: Message): string => {
    const important = marked.has(m.id);
    let h = `<li class="msg${important ? " important" : ""}"><div class="msg-head"><strong>${esc(m.author)}</strong>`
      + (m.bot ? chip("", "Bot") : "") + (important ? chip("sand", "Important") : "")
      + `<span class="muted small">${esc(date(m.at))}${m.edited ? ", edited" : ""}</span><span class="msg-tools">${jump(m.id)}`
      + (admin ? tool(important ? "unmark" : "mark", "message", m.id, important ? "Unmark" : "Mark important") : "") + `</span></div>`;
    if (m.text) h += `<div class="msg-body">${esc(m.text)}</div>`;
    for (const e of m.embeds) {
      h += `<div class="embed">` + (e.title ? `<strong>${esc(e.title)}</strong>` : "") + (e.text ? `<div class="msg-body">${esc(e.text)}</div>` : "")
        + e.fields.map((f) => `<div><div class="muted small">${esc(f.name)}</div><div class="msg-body">${esc(f.value)}</div></div>`).join("")
        + (e.footer ? `<div class="muted small">${esc(e.footer)}</div>` : "") + `</div>`;
    }
    for (const p of m.pictures) {
      h += `<a class="msg-pic" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(p.url)}" `
        + `width="${p.width}" height="${p.height}" loading="lazy" alt="${esc(p.name)}"></a>`;
    }
    if (m.files.length > 0) h += `<div class="muted small mt7">${m.files.length === 1 ? "A file" : "Files"} you can open in Discord: ${esc(m.files.join(", "))}</div>`;
    if (!m.text && m.embeds.length === 0 && m.pictures.length === 0 && m.files.length === 0) h += `<div class="muted small">(no text)</div>`;
    return h + `</li>`;
  };

  if (d.messages.state !== "ok") {
    b += `<div class="notice ${d.messages.state === "missing" ? "rose" : "sand"}">${icon("warn")}<div>`
      + `The site could not read this diary from Discord. ${esc(d.messages.why)}</div></div>`;
  } else {
    if (looksHidden(shown)) {
      b += `<div class="notice sand">${icon("warn")}<div>The messages arrive empty. Turn on Message Content Intent for the bot in the `
        + `Discord Developer Portal, on the Bot page.</div></div>`;
    }
    b += shown.length > 0 ? `<ul class="msgs">${shown.map(messageHtml).join("")}</ul>`
      : `<p class="muted m0">${d.before ? "There are no older messages." : "No messages yet. If the channel does have messages, the bot "
        + "is missing Read Message History in it."}</p>`;
    const got = d.messages.value;
    const links = (d.before ? `<a class="btn small" href="${here}">Newest</a>` : "")
      + (got.more && got.oldest ? `<a class="btn small" href="${here}&amp;before=${esc(got.oldest)}">Older</a>` : "");
    if (links) b += `<div class="pager">${links}</div>`;
  }
  return page("Diary", v, own ? "/diary" : managesAccounts(v.account) ? "/diaries" : "", b + `</section>`);
}

// ------------------------------------------------------------------ settings

export function settingsPage(v: Viewer, s: Servers, connected: boolean, n: Notice | null): string {
  const hint = (g: Guild | null, text: string) => (g?.name ? `Now: ${g.name}` : text);
  const b = `<div class="page-head"><div><div class="eyebrow">Founders</div><h1>Settings</h1><p>The Discord servers the site looks `
    + `staff members and diaries up in.</p></div></div>${notice(n)}`
    + (connected ? "" : `<div class="notice sand">${icon("warn")}<div>The Discord bot token is not set, so the site cannot check any ID yet. `
      + `It is saved from the project folder with <code>npx.cmd wrangler secret put DISCORD_BOT_TOKEN</code>, never on this page.</div></div>`)
    + `<section class="card narrow-form"><div class="card-head"><h2>${icon("shield")}Discord servers</h2></div>`
    + `<form method="post" action="/settings">${csrfField(v)}`
    + field("main", "main", "Main server ID", s.main?.id ?? "", hint(s.main, "The public Myrren SMP server."), ID_ATTRS)
    + field("staff", "staff", "Staff server ID", s.staff?.id ?? "", hint(s.staff, "The server for staff only."), ID_ATTRS)
    + `<p class="muted small">Turn on Developer Mode in Discord (User Settings, Advanced), right-click the server's icon and choose Copy `
    + `Server ID. The bot has to be in both servers.</p>`
    + `<button class="btn primary" type="submit">${icon("check")}Save</button></form></section>`;
  return page("Settings", v, "/settings", b);
}

// ------------------------------------------------------------------ errors

export function problem(v: Viewer | null, status: number, title: string, text: string): string {
  const body = `<div class="card narrow"><div class="empty">${icon(status === 403 ? "lock" : "compass")}<h2>${esc(title)}</h2>`
    + `<p>${esc(text)}</p><a class="btn" href="/">Back to the dashboard</a></div></div>`;
  return v ? page(title, v, "", body) : head(title) + `<body><main class="main center">${body}</main></body></html>`;
}
