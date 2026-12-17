# communitydays.info

Website for **CommunityDays KC**, migrated from Squarespace to [Astro](https://astro.build) on **Cloudflare Workers**.

## How it fits together

| Piece | What it does |
| --- | --- |
| `src/pages/` | Home, Program (+ a page and `.ics` per talk), Speakers (+ a page each), Communities (+ a page each), Attend, Sponsor, About, Code of Conduct, Feedback |
| `site.config.json` | **The one file to edit.** Event dates and venue, ticket tiers, links, Sessionize event ID, homepage lineup, communities, sponsors and organizers. Has a new-year checklist at the top. |
| `src/lib/site.js` | Derives date labels, the current ticket tier and pre/post-event mode from the config |
| `src/data/sessionize.json` | Speakers, sessions and schedule from Sessionize (generated) |
| `src/styles/site.css` | The "Lineup" design system |
| `worker/index.js` | Worker entry. Static files come from the assets binding; only `/api/*` runs code |
| `migrations/` | D1 schema for the signup, sponsor inquiry and feedback forms |
| `public/_redirects` | 301s for old Squarespace URLs |
| `tests/a11y.mjs` | WCAG 2.2 AA check of every page at 1280px and 320px |

The homepage switches from "buy tickets" to "save the date" once the event's end date has passed, and the ticket price follows the tier deadlines (both decided at build time, so a deploy after a deadline picks it up). Preview with `EVENT_STATE=upcoming npm run build` or `SITE_TODAY=2026-03-01 npm run build`.

If `site.config.json` names a different Sessionize event than the imported data, the program, speaker and community pages show "coming soon" instead of the old talks.

## Admin page (`/admin`)

Organizers edit everything in `site.config.json` at **https://communitydays.info/admin/**: event details, the call-for-speakers and registration switches, links, ticket tiers, the homepage community list, communities (with a live ribbon-contrast check), sponsors and logos, organizers and the menu. It can also import the program from Sessionize and start a new year (archiving the current one).

- **Sign-in:** GitHub. Only accounts on the `ADMIN_USERS` allowlist that also have write access to this repository can sign in. With no allowlist, nobody can. The list is checked on every request, so removing someone locks them out immediately.
- **Drafts:** every save is committed (with the admin's GitHub name) to the `admin-draft` branch, which Workers Builds turns into a preview. **Publish** merges the draft into `main`, which deploys the site; **Discard** deletes the draft.
- **Security:** the session is an encrypted, HttpOnly cookie that expires after 8 hours. The admin only works on `ADMIN_ORIGIN` (not on previews), and changes are made with the admin's own GitHub token, so GitHub's own permissions apply.
- **Reusing it on other sites:** [`docs/admin-design.md`](docs/admin-design.md) describes the architecture and which parts are generic, and [`docs/admin-adapt-prompt.md`](docs/admin-adapt-prompt.md) is a prompt for having Claude build the same admin for another site. Update the design doc when the admin's architecture changes.

### One-time setup

1. Create a GitHub OAuth app at **github.com → Settings → Developer settings → OAuth Apps → New OAuth App**:
   - Homepage URL: `https://communitydays.info`
   - Authorization callback URL: `https://communitydays.info/admin/auth/callback`
2. Put its **Client ID** in `wrangler.jsonc` → `vars.GITHUB_CLIENT_ID` (it isn't secret; already done).
3. In Cloudflare: **Workers & Pages → communitydays → Settings → Variables and Secrets**, add two **Secrets**:
   - `GITHUB_CLIENT_SECRET`: generate one in the OAuth app
   - `SESSION_SECRET`: a long random string, e.g. the output of `openssl rand -base64 32`

   and one **Text** variable:
   - `ADMIN_USERS`: who may use the admin, comma-separated, e.g. `296864, someorganizer`. Use numeric GitHub user IDs where you can; they stay the same if someone renames their account. To find someone's ID, open `https://api.github.com/users/<username>` and copy its `"id"`. Edit this list in the dashboard to add or remove admins; no deploy is needed. `keep_vars` in `wrangler.jsonc` stops deploys from deleting it.
4. Deploy (push to `main`). Until all of these exist, `/admin` shows which ones are missing.

The admin only answers on `ADMIN_ORIGIN` (`https://communitydays.info`). If the site's address ever changes, change `ADMIN_ORIGIN` and the OAuth app's URLs together.

## Domain

`communitydays.info` is a Cloudflare zone (DNS moved from Squarespace in December 2026). `routes` in `wrangler.jsonc` attaches the bare domain and `www` to the Worker as custom domains, so each deploy keeps their DNS records and certificates in place. Don't add other DNS records for those two names, or the deploy fails.

Branch previews are on workers.dev (`"preview_urls": true` in `wrangler.jsonc`): every branch's preview is at `https://<branch>-communitydays.jerdog.workers.dev` (the admin draft at `admin-draft-communitydays.jerdog.workers.dev`, the next-year preview at `admin-next-year-communitydays.jerdog.workers.dev`). Cloudflare marks workers.dev previews noindex. `PREVIEW_URL_TEMPLATE` in `wrangler.jsonc` must match, since the admin builds its preview links from it. A preview-only custom domain (`preview.communitydays.info`) was tried in December 2026 and removed: every hostname on it served the production Worker, even each preview's unique deployment URL.

`www` redirects to the bare domain with a Redirect Rule in the dashboard (**communitydays.info → Rules → Redirect Rules**, template "Redirect from WWW to root", 301, keep the path and query string). The domain sends and receives no email; its only mail record is the SPF `v=spf1 -all` TXT, which says so. Keep that record.

### Testing the admin locally

`npm run build && npm run test:admin:ci` does all of the below in one go (mock GitHub, a test `.dev.vars`, local D1, `wrangler dev`, the test) and puts back any `.dev.vars` you had. To run the pieces by hand:

```bash
node tests/mock-github.mjs          # stand-in for GitHub on :9999
npm run build && npx wrangler dev --infer-origin-from-routes=false   # with .dev.vars (see tests/admin-e2e.mjs) on :8787
node tests/admin-e2e.mjs             # add --import to also run a real Sessionize import
```

`.dev.vars` for local testing:

```
GITHUB_CLIENT_ID=test-client
GITHUB_CLIENT_SECRET=test-secret
SESSION_SECRET=local-dev-only-session-secret
ADMIN_USERS=1001,test-viewer
GITHUB_API=http://localhost:9999
GITHUB_WEB=http://localhost:9999
```

## Form submissions (`/admin/submissions/`)

Sponsor inquiries, "Stay informed" signups and feedback are saved in the D1 database. The admin's **Form submissions** page (linked in the admin header) lists them newest first, with a **Download CSV** for each (feedback can be filtered by event year). Sponsor inquiries can be marked **handled** once someone has replied, so nobody answers twice. These rows aren't in GitHub, drafts or backups; to restore them, use D1 Time Travel (see Backups). CSV cells that a spreadsheet would treat as a formula are prefixed with `'`.

### Sponsor inquiry emails (optional)

The site can email organizers when a sponsor inquiry comes in, using [Cloudflare Email Service](https://developers.cloudflare.com/email-service/). It stays off until all of this is set up, and a failed email never loses an inquiry (it's saved first and shows in the admin).

1. The sending domain must use Cloudflare DNS (for example `communitydays.info` after the move from Squarespace). Onboard it in the dashboard: **Compute → Email Service → Email Sending → Onboard Domain**.
2. On the Workers Free plan, mail only goes to verified destination addresses: add each organizer address under **Email Service → Destination addresses** and confirm it. The Paid plan can send anywhere.
3. Uncomment the `send_email` binding (`SPONSOR_ALERT`) in `wrangler.jsonc`.
4. In **Workers & Pages → communitydays → Settings → Variables and Secrets**, add Text variables `SPONSOR_ALERT_TO` (comma-separated organizer emails) and `SPONSOR_ALERT_FROM` (an address on the onboarded domain, e.g. `noreply@communitydays.info`).

Each email's Reply-To is the person who asked, so replying goes straight to them, and it links to the admin page to mark the inquiry handled.

### Emailing the signup list

Organizers can email everyone who signed up for updates (the footer's "Get event updates" / "Hear about <next year> first" form) from **Form submissions → Email the signup list**: write a plain-text subject and message, send yourself a test, then **Send to N people**. Each copy ends with why they got it and their own unsubscribe link, and carries `List-Unsubscribe` headers so Gmail and others show a one-click Unsubscribe. Unsubscribing (`/api/unsubscribe`) marks the signup, which stays visible in the admin; signing up again puts them back on the list. Emails go out in batches of 25 and every send is recorded, so if Cloudflare's daily limit stops a big send, **Continue sending** later picks up where it stopped without emailing anyone twice.

It uses [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) and stays off (the admin shows these steps instead) until:

1. The Cloudflare account is on the **Workers Paid** plan. On the Free plan, Email Service only sends to destination addresses you verify one by one, which doesn't work for a public list.
2. `communitydays.info` is onboarded under **Compute → Email Service → Email Sending → Onboard Domain** (it adds the SPF/DKIM records itself because the zone is on Cloudflare).
3. The `NEWS_MAIL` `send_email` binding in `wrangler.jsonc` is uncommented.
4. **Workers & Pages → communitydays → Settings → Variables and Secrets** has Text variable `NEWS_FROM` (an address on the onboarded domain, e.g. `news@communitydays.info`). Optional: `NEWS_FROM_NAME` (default "CommunityDays KC") and `NEWS_REPLY_TO` (e.g. the organizers' contact address, so replies reach a person).

New accounts start with a small daily sending quota that grows with good sending history. Unsubscribe links are signed with `SESSION_SECRET`; changing that secret breaks the links in emails already sent (people can still email the organizers or use the one-click header in newer emails).

## Starting a new year

A new year is drafted next to the live one, then switched over when it's ready.

1. **Start a draft.** Admin page: **Years → Start the new year as a draft**. This adds `drafts/<year>/config.json` and `drafts/<year>/sessionize.json`. The draft starts with call for speakers and registration off, no Sessionize event, sponsors emptied (tiers kept) and ticket deadlines moved forward a year. The live site doesn't change, and the current year can still be edited and published as usual.
2. **Work on it.** Choose the new year under **Working on** at the top of the admin page. Organizers, the menu and contact emails are shared by every year, so they're only edited with the live year. After every change to the draft year, the admin rebuilds the `admin-next-year` branch (`ADMIN_YEAR_PREVIEW_BRANCH`): the draft branch with the switchover applied. Its preview shows the whole site as it will look in the new year. The branch is never merged.
3. **Switch over.** **Years → Switch over to <year>** saves a backup, then (in the draft) archives the current year to `archive/<year>/` (served at `/<year>/`, old links redirect there), makes the draft the current `site.config.json` and Sessionize data, and removes `drafts/<year>/`. Check the preview, then publish.

From a terminal: `npm run new-year -- 2027` (or `npm run new-year -- 2027 2027-06-03 2027-06-04`), edit `drafts/2027/config.json`, import its program with `npm run import:sessionize -- --year 2027`, then `npm run switch-year` (backs up to `backups/` first). From GitHub: **Actions → New year → Run workflow**, choose "Start a draft year" or "Switch over to the draft year"; each opens a pull request. (One-time setting: Settings → Actions → General → allow GitHub Actions to create pull requests.)

The build checks the draft year's settings too, so a broken draft can't break the switchover later. Until the new year has speakers and sponsors, the site shows last year's, clearly labelled.

## Backups

A backup is one JSON file holding `site.config.json`, `src/data/sessionize.json`, every `archive/<year>/` file and the draft year in `drafts/<year>/`, if there is one. Switching over to a new year (or deleting a draft year) always takes one first.

- **Admin page → Backups:** **Back up now** saves a backup in the D1 `backups` table (the newest 50 are kept). Each row can be downloaded or restored. You can also restore from a downloaded file. Restoring writes to the draft, so you can preview it before publishing. It also takes a backup of what it replaces first. Switching over to a new year from the admin saves a database backup and downloads the same JSON to your computer.
- **Terminal:** `npm run backup` (optionally `npm run backup -- "why"`) writes `backups/communitydays-backup-<time>.json`; `npm run switch-year` does this automatically before changing anything. `npm run restore -- backups/<file>.json` checks the file, backs up the current state, then puts the files back. That includes removing archive and draft years that aren't in the backup. Review with `git diff` and commit. `backups/` is git-ignored.
- Form submissions in D1 aren't in these backups (download them as CSV from the admin's Form submissions page); use D1 Time Travel (`wrangler d1 time-travel restore`) for those.

## Checks on pull requests

`.github/workflows/checks.yml` runs on every pull request and every push to `main`: it builds the site (which validates `site.config.json`), runs the unit tests and the WCAG 2.2 AA check on every page, and runs the admin end-to-end test. To make a failing check block merging, add a branch protection rule or ruleset for `main` that requires the **Checks** job.

## Develop

```bash
npm install
npm run dev                 # Astro dev server (pages only)
npm run db:migrate:local    # once, creates the local D1 tables
npm run preview             # build + wrangler dev: full site incl. /api forms on :8787
npm run test:a11y           # WCAG 2.2 AA check; run before committing UI changes
```

## Update speakers and schedule from Sessionize

```bash
npm run import:sessionize            # uses sessionize.eventId from site.config.json
npm run import:sessionize -- <id>    # one-off override
```

Commit the updated `src/data/sessionize.json`. Sessionize is the source of truth; nothing is entered twice.

## Deploying

Pushing to the production branch deploys automatically through **Workers Builds** (Cloudflare dashboard → the `communitydays` Worker → **Settings → Builds**):

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Deploy command | `npm run deploy` |
| Preview command | `npm run deploy:preview` |

`npm run deploy` builds the site, applies any new D1 migrations to the live database, then deploys the Worker. If a migration fails, the deploy stops and the old version keeps serving. Branch previews use a separate database, `communitydays-preview`, so testing a form on a preview never touches production data. `npm run deploy:preview` applies new migrations to that database first, so migrations get tried on previews before they reach production.

The build token Workers Builds created needs **Account → D1 → Edit** added (My Profile → API Tokens → the Workers Builds token → Edit), or the migration step fails with an authentication error.

You can run the same thing by hand: `npx wrangler login`, then `npm run deploy`.

## Database changes (migrations)

Schema changes go in `migrations/` as numbered SQL files. Each runs once, in order, on the next deploy.

**From a browser (GitHub web editor):** add a file named with the next number, e.g. `migrations/0002_add_speaker_signups.sql`, containing the SQL. Commit to the production branch.

**From a terminal or Claude Code:** `npm run db:new -- add_speaker_signups` creates the numbered file for you. Test it with `npm run db:migrate:local`.

Rules that keep this safe:

- Never edit or rename a migration that has already been deployed. Add a new one instead.
- Prefer additive changes (`CREATE TABLE`, `ADD COLUMN`). Migrations run *before* the new code goes live, so the old code briefly runs against the new schema.
- D1 takes a backup before applying; restore with Time Travel if needed.
- See what has been applied with `npm run db:migrations`.

Reading form submissions:

```bash
npx wrangler d1 execute DB --remote --command "SELECT * FROM sponsor_inquiries ORDER BY created_at DESC"
```
