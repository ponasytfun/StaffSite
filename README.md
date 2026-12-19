# StaffSite

The staff handbook and staff accounts of the Myrren SMP Minecraft server: what each staff role does, who it escalates to, and a personal page for every staff member with a link to their diary from the staff bot. It runs on Cloudflare Workers with a D1 database, on the free plan. It is standalone: it has no connection to the Minecraft server or its plugin.

## What it does

- **Handbook.** One page for each staff role, with its duties, tools, escalation and do's and don'ts. There is also a chain-of-escalation ladder. The text comes from `roles/roles.yml`. GM is the General Manager, CM the Community Manager and SM the Staff Manager. The Staff Manager, the three assistants (GMA, CMA, SMA) and the PR team have no badge or seal picture of their own: each names the seal it borrows (`seal:`) and shows its short name where the others show a badge (`badge: false`).
- **Accounts.** Every account has a name to sign in with and a role.
  - **Staff accounts** come from an admin on the Accounts page, who fills in the preferred nickname, the Discord user ID, the diary channel ID and the role, or from the staff bot (see the API below). The site looks the IDs up in Discord and refuses a user who is not in the staff server or a channel the bot cannot see.
  - **Admin accounts** (Founder, Owner or Administrator) come from `npm run create-admin`. Admins can create, disable and enable staff accounts and give them new passwords. Only a founder can change a founder's account. Only a founder can delete an account, staff or admin, and never their own.
- **Settings.** Founders set the IDs of the main and the staff Discord server. Accounts can be made on the site once both are set.
- **Diaries.** A member reads their own diary channel on the site, newest first, 50 messages a page: text, pictures and the text of bot embeds. It is read-only: the site only ever sends GET requests to Discord. Admins read every diary, mark messages as important (the site keeps a copy of the text) and write notes that only the site shows. The bot needs View Channel and Read Message History in each diary channel, and Message Content Intent turned on in the Developer Portal.
- **Dashboard.** Each member sees their role's job, who they go to, and a button that opens their diary.

## Security

- **Passwords:** stored only as PBKDF2-SHA256 hashes, salted, with 100,000 rounds (the most Workers allow). A generated password is shown once and never again.
- **Sessions:** a random 256-bit cookie, `__Host-staff` (`Secure`, `HttpOnly`, `SameSite=Strict`), that lasts 12 hours. D1 stores only its SHA-256. Changing a password, disabling an account or resetting its password ends every session of that account.
- **Forms:** every form carries a CSRF token from the session, and the request's origin must be this site.
- **Throttle:** after 5 wrong tries in 15 minutes, both the name and the address wait. Addresses are stored as hashes only.
- **Pages:** no scripts and no inline styles. The Content-Security-Policy enforces both. Everything from the database and from Discord is escaped. Pictures load only from this site and from Discord's two file hosts.
- **Tokens:** `BOT_TOKEN` (a random string the staff bot signs its calls with) and `DISCORD_BOT_TOKEN` (the Discord bot's own token, used only to read servers, members, channels and diary messages) are Worker secrets, never stored in the repo. After `secret put`, type only the secret's name and paste the value when it asks: names of secrets are not hidden.

## Run it locally

```
npm install
cp .dev.vars.example .dev.vars          # put a random string of 32+ characters in it
npm run db:local
npm run create-admin -- YourName founder --local
npm run dev                             # http://127.0.0.1:8787
npm test
```

## Put it on Cloudflare

```
npx wrangler login                      # opens Cloudflare in your browser
npx wrangler d1 create staffsite        # copy the database_id it prints into wrangler.jsonc
npm run db:remote
npx wrangler secret put BOT_TOKEN       # paste a random string of 32+ characters
npx wrangler secret put DISCORD_BOT_TOKEN   # paste the token from the Discord Developer Portal
npm run deploy                          # prints the workers.dev address
npm run create-admin -- YourName founder
```

To use your own domain, add it to Cloudflare. Then add it under the Worker's Settings → Domains & Routes.

The rank seals and the wordmark in `public/static/seals/` and `public/static/brand/` came with the server's resource pack. They are deployed with the site but are not in this repository. Put them in those folders before you deploy.

## Bot API

Every call sends `Authorization: Bearer <BOT_TOKEN>`. Answers are JSON. A wrong token gets `401`. After 5 wrong tokens from one address in 15 minutes, that address gets `429` until the window passes. The bot never changes admin accounts.

| Call | What it does |
|---|---|
| `GET /api/bot/roles` | The role ids, names and abbreviations. |
| `POST /api/bot/accounts` | Creates or updates a staff account. Body: `{"minecraft_name", "role", "diary_url"?, "minecraft_uuid"?}`. A new account answers `201` with `password` (shown once); an update answers `200` and keeps the diary when `diary_url` is left out. |
| `GET /api/bot/accounts/<name>` | Reads an account. |
| `POST /api/bot/accounts/<name>/disable` | Disables it and signs it out. |
| `POST /api/bot/accounts/<name>/enable` | Enables it again. |
| `POST /api/bot/accounts/<name>/reset-password` | Sets a new random password and returns it once. Every session ends. |

Example:

```
curl -X POST https://<your-site>/api/bot/accounts \
  -H "Authorization: Bearer $BOT_TOKEN" -H "content-type: application/json" \
  -d '{"minecraft_name":"Steve","role":"helper","diary_url":"https://discord.com/channels/..."}'
```

`diary_url` must be an `https://` link. The `password` in the answer is the only time the site gives it out. The bot should send it to the member privately and must not log it.
