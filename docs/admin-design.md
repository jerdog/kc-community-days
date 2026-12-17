# Git-backed site admin on Cloudflare: design

A design for a small content admin that lets a few trusted people edit a static site's content from the browser, without a CMS database. It is taken from the CommunityDays KC site (`jerdog/kc-community-days`, December 2026) and written so the same pattern can be rebuilt for other sites. It is a pattern, not a package: each site has its own content model, so the generic parts are described as contracts and the site-specific parts are marked.

## 1. The idea in one paragraph

Site content lives as JSON files in the site's GitHub repository. The static site (Astro here, but any generator works) reads those files at build time. A Cloudflare Worker serves the built site and also answers `/admin`. Admins sign in with GitHub. Every save in the admin is a commit, made with the admin's own GitHub token, to a long-lived **draft branch**. Cloudflare Workers Builds deploys every non-production branch as a **preview URL**, so the draft has its own live preview. **Publish** merges the draft branch into `main`, which triggers the production deploy. **Discard** deletes the draft branch. The only database (D1) holds things that are not content: public form submissions and admin backups.

Why this shape:

- **Git is the source of truth and the audit log.** History, diffs, blame and rollback come free. Every change carries the editor's name.
- **No second copy of content to drift.** Developers keep editing the same JSON in their editor; the admin is just another committer.
- **Preview before publish** with no extra infrastructure, because branch previews already exist.
- **Permissions are GitHub's.** The Worker never holds a bot token with write access; it acts as the signed-in person.
- **Cheap and small.** One Worker, one D1 database, no servers. The whole admin backend in the source site is about 1,000 lines of JavaScript.

## 2. Architecture

```
Browser ──► Cloudflare Worker (one script)
              ├─ static assets (dist/) ............ public site
              ├─ /api/*  ........................... public form endpoints ──► D1 (submissions)
              └─ /admin, /admin/* ................. admin
                    ├─ /admin/login, /auth/callback ──► GitHub OAuth
                    ├─ /admin/ (static admin page, served only with a valid session)
                    └─ /admin/api/* ──► GitHub REST API (as the signed-in user)
                                         ├─ read JSON at the draft head (or main)
                                         ├─ commit to the draft branch
                                         └─ merge draft → main (publish)
                                     ──► D1 (backups, submissions)

GitHub push to draft branch ──► Workers Builds ──► preview URL  (<branch>.preview.<domain>, or <branch>-<worker>.<subdomain>.workers.dev)
GitHub push to main ──────────► Workers Builds ──► production   (build, apply D1 migrations, deploy)
```

Key Wrangler settings (`wrangler.jsonc`):

```jsonc
{
  "main": "worker/index.js",
  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "not_found_handling": "404-page",
    "run_worker_first": ["/api/*", "/admin", "/admin/*"]   // everything else never wakes the Worker
  },
  "keep_vars": true,              // deploys don't wipe dashboard-only vars like ADMIN_USERS
  "vars": {
    "ADMIN_ORIGIN": "https://example.com",          // admin answers only here (+ localhost)
    "ADMIN_REPO": "owner/repo",
    "ADMIN_BRANCH": "main",
    "ADMIN_DRAFT_BRANCH": "admin-draft",
    "GITHUB_CLIENT_ID": "…",                        // not secret
    "PREVIEW_URL_TEMPLATE": "https://{branch}-site.account.workers.dev"
  },
  "d1_databases": [{ "binding": "DB", "database_name": "site", "database_id": "…",
                     "migrations_dir": "migrations" }],
  "previews": { "d1_databases": [{ "binding": "DB", "database_name": "site-preview", "database_id": "…" }] }
}
```

Secrets and dashboard variables (never in the repo): `GITHUB_CLIENT_SECRET`, `SESSION_SECRET` (long random string), `ADMIN_USERS` (comma-separated GitHub user IDs or logins). Test-only overrides: `GITHUB_API`, `GITHUB_WEB` (point at a mock), `GITHUB_OAUTH_SCOPE` (default `public_repo`; use `repo` for a private repository).

`package.json` scripts that matter:

```json
"deploy":          "npm run build && wrangler d1 migrations apply DB --remote && wrangler deploy",
"deploy:preview":  "npm run build && wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc && wrangler preview"
```

Workers Builds ignores custom build hooks in `wrangler.jsonc`, so migrations run from the deploy command. Previews get their own D1 database so test submissions never touch production data. A second, tiny Wrangler config exists only so the preview database can be migrated (it must name the same database as `previews.d1_databases`).

## 3. File layout (source site)

| Path | Role | Generic? |
|---|---|---|
| `worker/index.js` | Worker entry: routes `/admin*` to the admin, `/api/*` to form handlers | Generic shell, site-specific handlers |
| `worker/admin/routes.js` | Origin check, setup check, OAuth, session gate, CSRF gate, every `/admin/api/*` endpoint | Core is generic; the content endpoints are site-specific |
| `worker/admin/session.js` | `seal`/`unseal` (AES-GCM cookie), `readCookie`, `cookie` | Fully generic |
| `worker/admin/github.js` | Minimal GitHub REST client: refs, read file, list dir, multi-file commit, compare, merge | Fully generic |
| `worker/admin/page.js` | "Admin isn't set up yet" page listing missing vars | Generic |
| `worker/admin/backups.js` | Snapshot content files to gzip blobs in D1, list, fetch | Generic mechanism, site-specific file list |
| `worker/admin/submissions.js` | List, CSV-export and mark-handled for form tables | Generic mechanism, site-specific `KINDS` |
| `src/lib/config-schema.js` | `validateConfig(config) → [{ path, message }]`; shared by build, Worker and browser | Pattern generic, rules site-specific |
| `src/lib/backup.js` | Backup format and `checkBackup` | Generic with a site-specific path list |
| `src/lib/new-year.js` | Pure functions for drafting/switching an event year | Site-specific (optional "season" feature) |
| `src/pages/admin/*.astro` | Static shells: settings page, sign-in page, submissions page | Generic |
| `src/scripts/admin.js` | Browser app: form generated from a `SECTIONS` schema | Engine generic, `SECTIONS` site-specific |
| `migrations/NNNN_*.sql` | D1 schema (forms, backups) | Backups table generic |
| `tests/mock-github.mjs` | In-memory fake of github.com + api.github.com (OAuth, refs, trees, commits, merges) | Generic |
| `tests/admin-e2e.mjs`, `tests/run-admin-e2e.mjs` | Playwright end-to-end test against `wrangler dev` + the mock | Runner generic, steps site-specific |

## 4. Content model

One editable JSON file is the heart of it: `site.config.json` at the repo root. Pages never hard-code content; they read it through a small library (`src/lib/site.js`) that derives labels and computed values (for example the current ticket tier from today's date).

Rules that make the admin possible:

1. **Content is JSON, not Markdown-with-frontmatter.** JSON round-trips safely through a form and a validator. (Long prose can still be a string field, or a separate Markdown file the admin edits as one textarea.)
2. **One validator, three callers.** `validateConfig` runs in the build (fails the build with a readable list), in the Worker on every save, and in the browser before sending. It returns `[{ path: 'sponsors.0.items.2.logo', message: 'Upload or enter a logo.' }]`. The dotted path is the contract that lets the UI put each error on the right field.
3. **Generated data stays separate** (`src/data/sessionize.json`, produced by an import). The admin can run imports, but people never hand-edit generated files.
4. **Images go in the repo** (`public/images/<kind>/<slug>-<base36 time>.<ext>`), uploaded through the admin as base64, capped at 1.5 MB, PNG/JPEG/WebP only. The upload is its own commit; the form then stores the path.
5. **Feature switches live in the content** (`features.registration`, etc.), so editors can turn whole sections on and off, and the validator enforces dependencies (registration needs a ticket link).

### D1 tables

```sql
-- Generic: admin backups of content files
CREATE TABLE backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by TEXT NOT NULL,      -- "@login"
  reason TEXT NOT NULL,          -- "Manual backup", "Before switching to 2027", …
  commit_sha TEXT,
  summary TEXT,
  size INTEGER NOT NULL,         -- uncompressed JSON length
  data BLOB NOT NULL             -- gzip(JSON)
);
CREATE INDEX backups_created_at ON backups (created_at DESC);

-- Site-specific: one table per public form, e.g.
CREATE TABLE sponsor_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, email TEXT NOT NULL, company TEXT NOT NULL, phone TEXT, message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  handled_at TEXT, handled_by TEXT      -- added later by an additive migration
);
```

Migrations are numbered files, never edited after deploy, and additive only, because they run before the new code goes live.

## 5. Auth and security

### Sign-in

1. `GET /admin/login`: generate `state = crypto.randomUUID()`, set it in a short (10 min) HttpOnly cookie, redirect to `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri = <origin>/admin/auth/callback`, `scope`, `state`, `allow_signup=false`.
2. `GET /admin/auth/callback`: check `state` matches the cookie, exchange `code` for a token at `/login/oauth/access_token`, then in parallel fetch `/user` and `/repos/{repo}`.
3. Reject unless **both**: the user is on `ADMIN_USERS` (numeric ID or login, case-insensitive), and `repo.permissions.push` is true.
4. Seal `{ id, login, name, avatar, token }` into the session cookie and redirect to `/admin/`.

Sign-in failures redirect to `/admin/sign-in/?error=<code>` (`state`, `denied`, `token`, `access`, `not-listed`), and the static sign-in page maps each code to a plain sentence.

### Session cookie

- AES-GCM with a key = SHA-256(`"<app>-admin:" + SESSION_SECRET`), random 12-byte IV, payload `{ v, exp }`, encoded `base64url(iv).base64url(ciphertext)`.
- Cookie flags: `Path=/admin; HttpOnly; Secure; SameSite=Lax`, 8-hour max age.
- The GitHub token lives only inside the encrypted cookie. Nothing is stored server-side, so there is no session table to clean up. Rotating `SESSION_SECRET` signs everyone out.

### Gates on every request (in this order)

1. **Origin gate.** If the host isn't `ADMIN_ORIGIN` or localhost, return the site's 404. Preview deployments run the same code, and this stops a preview URL from being used to edit the real repository.
2. **Setup gate.** If `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `ADMIN_REPO` or a non-empty `ADMIN_USERS` is missing, show a 503 page listing what's missing. The admin **fails closed**.
3. **Session gate.** Unseal the cookie and **re-check the allowlist on every request**, so removing someone in the dashboard locks them out immediately, without a deploy. API calls get JSON 401; pages redirect to sign-in.
4. **CSRF gate.** Every non-GET `/admin/api/*` call must have `Origin` equal to the request origin **and** a custom header `x-admin: 1` (which a cross-site form can't send). `SameSite=Lax` is a third layer.
5. Static admin pages (`/admin/`, `/admin/submissions/`) are only served to signed-in users, through `env.ASSETS.fetch`.

### Error mapping

Throw two typed errors in handlers and map them once: `GitHubError(status)` → 409 for conflicts, 401 for expired tokens, else 502; `UserError(message, errors[])` → 400 with the field errors. Anything else is logged and returns a generic 500.

## 6. The draft / preview / publish flow

Branches: `main` (production), `admin-draft` (the one shared draft), and optionally extra derived preview branches (see section 8).

### Optimistic concurrency with `head`

`GET /admin/api/state` returns `head` = the draft branch SHA if it exists, else `main`'s SHA. The browser sends that `head` back with every write. Before writing, the Worker checks the current head still equals it; if not, it returns 409 "Someone else saved changes in the meantime. Reload to see them." The commit itself also updates the ref with `force: false`, so a race between check and write still fails safely (GitHub answers 422, mapped to 409).

### Saving

```
draftParent(expectedHead):
  main, draft = refSha(main), refSha(draft)
  head = draft || main
  if expectedHead && expectedHead != head: 409
  if !draft: createRef(draft, main)          # first save creates the draft from main
  return head

save(config):
  errors = validateConfig(config); if errors: 400 with errors
  parent = draftParent(body.head)
  before = readJson(CONFIG, parent)
  changed = top-level keys whose JSON differs
  if none: "No changes to save."
  commit(draft, parent, [{ path: CONFIG, text: pretty JSON }],
         "Admin: update <changed keys>\n\nSaved by @login in the admin page.")
```

The commit message names the top-level sections that changed. The draft bar in the UI lists the draft's commits (from `compare main...draft`), so editors see exactly what is waiting.

### Multi-file commits

`makeCommit(parent, files, message)` uses the Git Data API: read the parent commit's tree, create a new tree with `base_tree` and entries of `{ path, content }` (text), `{ path, sha: <blob> }` (binary via a base64 blob), or `{ path, sha: null }` (delete), create a commit, then move the ref. This makes "save config + data + remove old files" one atomic commit.

### Publish and discard

- **Publish:** refuse if there's no draft, or if the draft moved since the page loaded (409, "check the preview again"). `POST /repos/{repo}/merges` with `base=main, head=admin-draft`. A 409 merge conflict tells the editor to discard and redo. Then delete the draft branch. Workers Builds deploys `main` in about 2 minutes.
- **Discard:** delete the draft branch.
- If `main` moved since the draft started (a developer pushed), the draft bar warns "publishing will combine both". A real merge (not a fast-forward or rebase) keeps both.

### Preview URL

`PREVIEW_URL_TEMPLATE.replace('{branch}', branch.toLowerCase().replace(/[^a-z0-9]+/g, '-'))`. Previews can be on workers.dev (`https://{branch}-<worker>.<subdomain>.workers.dev`, with workers.dev previews turned on) or on a preview-only custom domain (a route `{ "pattern": "preview.example.org", "custom_domain": true, "previews_enabled": true, "enabled": false }`, template `https://{branch}.preview.example.org`, plus an `X-Robots-Tag: noindex` rule in `_headers` for those hosts). The UI shows "Open preview ↗" and notes the preview rebuilds about 2 minutes after each save.

## 7. The admin UI

Static HTML shells (built with the site, same layout and design tokens) plus one plain JavaScript module. No framework.

**Schema-driven form.** `SECTIONS` is an array of `{ id, title, fields }` or `{ id, title, custom: 'name' }`. Fields come from a helper `f(type, dottedKey, label, opts)`. Types used: `text`, `textarea`, `number` (min/max), `date`, `url`, `email`, `bool`, `select` (options), `color` (with live WCAG contrast ratio against white), `image` (text path + Upload button), `list` (repeatable group with its own `fields`, `item` name, `title(item)` for the row heading, and `blank()` for new rows; lists nest), and one-off types such as `featured` (ordered multi-select). Flags: `help` (shown under the label), `shared` / `lockedInDraft` (site-specific to the year feature). `custom` sections render bespoke panels (imports, years, backups).

**Layout.** The settings page shows one section per screen: a sidebar lists the sections in groups (`group: 'year'` for the event year, `'site'` for settings shared by every year) with item counts, and the address hash (`/admin/#sponsors`) picks the section, so the back button and bookmarks work. The section title is the page's `h1`, and moving between sections moves focus to it. Edits stay in `cfg` while moving between sections; a sticky save bar at the bottom of each section says whether anything is unsaved. Lists show one compact row per item (title, a ribbon when the item has a color, a short `summary(item)`) with an Edit button (`aria-expanded`) that opens that item's fields in place. A list can also put one checkbox in each row (`rowCheck`, used for a community's Show switch) so it can be changed without opening the item. The draft bar (preview, publish, discard) is a band under the header on every admin page. When every file the draft changes is under `drafts/<year>/`, its button says “Publish the <year> draft” and links to the year preview, since publishing then leaves the live site as it is. Rarely used tools (`group: 'tools'`: years, backups) get their own page, `/admin/years/`, which runs the same script. On a failed save the error summary lists every error; the first error's section comes up, list items holding errors open, the sidebar marks sections that need fixing, and each summary link goes to its section and field.

**Editing loop.** Load `state` → clone `config` into `cfg` → render → inputs write into `cfg` by dotted path (`get`/`set`) and set `dirty` → Save validates locally, then `PUT /admin/api/config` with `{ config, head }` → reload state and announce the server's message. A `beforeunload` guard warns about unsaved edits, and other actions refuse to run while `dirty`.

**Accessibility (WCAG 2.2 AA), built into the engine:**

- Every field has a visible `<label>`; help and error text are tied with `aria-describedby`; invalid fields get `aria-invalid`.
- Field IDs are derived from the dotted path (`f-sponsors-0-items-2-logo`), so a server error's `path` finds its input. If that exact field doesn't exist, walk up the path to the nearest list or section.
- On errors, an error summary at the top lists each one as a link to its field and receives focus.
- One `role="status" aria-live="polite"` region announces "Saving…", results and failures.
- Confirmations are inline boxes (no `alert`/`confirm`), focus moves to the confirm button, and Cancel returns focus.
- List add/remove/move re-renders only that list and puts focus somewhere sensible.
- Links that open a new tab show ↗ and say "(opens in a new tab)" to screen readers.

**API client.** One `call(path, { method, body })` that adds `content-type` and `x-admin: 1` on writes, redirects to sign-in on 401, and throws an error carrying `errors` and `status`.

## 8. Optional modules

Each of these is independent; include only what a site needs.

### Backups (generic, recommended)

- Format: `{ type: '<app>-backup', version: 1, createdAt, createdBy, reason, commit, files: { "<path>": <parsed JSON> } }`. The same format is made by a CLI script (local file) and by the admin (D1), so either can restore the other's.
- `checkBackup` refuses unknown paths and runs the validator over every config inside.
- Stored gzip-compressed (`CompressionStream('gzip')`) in D1; keep the newest 50.
- **Destructive admin actions back up first and change nothing if the backup fails.**
- Restore writes into the **draft**, never straight to `main`, after backing up the state it replaces. Editors then check the preview and publish as usual.
- Endpoints: `POST /backups`, `GET /backups/:id/download`, `POST /backups/:id/restore`, `POST /backups/restore-file` (uploaded JSON).

### Form submissions (generic mechanism)

- Public `/api/<form>` endpoints accept JSON or a plain form post (works without JavaScript, answering with a small HTML page), trim and cap every field, use a hidden honeypot field instead of a CAPTCHA, and insert into D1.
- Admin side is a table-driven `KINDS` map `{ key: { title, table, columns, byYear? } }` giving counts, a capped list (500), CSV export (RFC 4180, with formula-injection guarding: prefix `= + - @ tab CR` with `'`), and a "handled" toggle with who/when.
- Optional email alert on a new submission with Cloudflare Email Service (`send_email` binding), sent in `ctx.waitUntil`, never failing the form.
- Optional mailing to a signup table (`worker/mailings.js`): the admin writes a plain-text email and sends a test; creating a mailing snapshots its recipients into a deliveries table, and the browser then drives `send` requests of 25 each. Each batch claims its rows in one `UPDATE … RETURNING` (no double sends), records sent/failed per address, and on service-level errors (daily limit, rate limit, setup) puts the rest back and stops, so "Continue sending" resumes later. Every copy has a per-person unsubscribe link signed with HMAC (`SESSION_SECRET`) plus `List-Unsubscribe` / `List-Unsubscribe-Post` headers; GET on the link asks, POST unsubscribes, so mail scanners can't unsubscribe anyone.

### Imports from an external source (site-specific)

Sessionize in the source site. Split into steps (`overview`, `bios` in batches of 40, `save`) so each Worker request stays under the subrequest limit, with the browser driving the steps and showing progress. `save` commits the assembled data file to the draft.

### Seasonal drafts ("next year") (site-specific)

For sites with editions. A draft year lives in `drafts/<year>/` next to the live one, holding only the year-specific keys (`YEAR_KEYS`); shared keys (nav, team, contact emails) always come from the live config (`withShared`). After every change, the Worker rebuilds a second preview branch (`admin-next-year`) as "draft branch + switchover applied", never merged, so the preview shows the whole site as it will look after the switch. "Switch over" backs up, archives the old year to `archive/<year>/`, promotes the draft, and commits all of it to the normal draft branch for review and publish. All of this logic is pure functions in `src/lib/new-year.js`, shared with a CLI script and a GitHub Actions workflow.

## 9. API surface (source site)

All under `/admin/api/`, JSON in and out, writes require `x-admin: 1` + same origin.

| Method & path | Purpose |
|---|---|
| `GET state` | user, repo, `head`, draft status (ahead/behind, files, commits, preview URL), content, summaries, backups list |
| `PUT config` | validate and commit the content file to the draft |
| `POST upload` | `{ kind, name, type, data(base64) }` → commit image, return its public path |
| `POST publish` | merge draft into main, delete draft |
| `POST discard` | delete draft |
| `POST backups`, `GET backups/:id/download`, `POST backups/:id/restore`, `POST backups/restore-file` | backups |
| `GET submissions`, `GET submissions/:kind[.csv]`, `POST submissions/:kind/:id/handled` | form submissions |
| `GET mailings`, `POST mailings/test`, `POST mailings` (`expect` = list size the admin saw), `POST mailings/:id/send` | emailing the signup list |
| `POST import/overview`, `POST import/bios`, `POST import/save` | external import (site-specific) |
| `POST next-year`, `POST next-year/preview`, `POST next-year/delete`, `POST switch-year` | seasonal drafts (site-specific) |

Every write returns `{ ok, head, message }`; the UI shows `message` verbatim, so messages are written for editors ("Saved to the draft (sponsors).").

## 10. Testing

- **Mock GitHub** (`tests/mock-github.mjs`): a ~170-line Node HTTP server that fakes OAuth (the `login` query picks a test user: one allowed with push, one without push, one with push but not on the allowlist) and the Git Data, contents, compare and merges endpoints in memory, seeded from the working tree. Point the Worker at it with `GITHUB_API` and `GITHUB_WEB`.
- **End-to-end** (`tests/run-admin-e2e.mjs` + `tests/admin-e2e.mjs`): start the mock, write a test `.dev.vars`, migrate local D1, start `wrangler dev`, drive the admin with Playwright (sign-in denials, edit, validation errors, upload, publish, discard, backups, submissions), restore any real `.dev.vars`. Runs in CI on every PR.
- **Accessibility**: axe-core over every page at 1280px and 320px, admin pages included.
- **Unit tests** for the pure modules (validator, backup check, year switching).

## 11. Generic vs site-specific, at a glance

**Lift as-is:** `session.js`, `github.js`, `page.js`, the origin/setup/session/CSRF gates and OAuth flow in `routes.js`, `draftParent` + publish/discard, the backups module and table, the submissions mechanism, the admin UI engine (rendering, dotted-path binding, errors, announce, confirm, list editing, upload), `mock-github.mjs` and the e2e runner.

**Rewrite per site:** the content file(s) and their shape, `validateConfig` rules, `SECTIONS`, upload kinds and folders, the backed-up path list, form tables and `KINDS`, any import or seasonal logic, copy and branding on the admin pages, e2e steps.

**Rename per site:** cookie names (`<app>_admin`, `<app>_oauth_state`), the key-derivation salt, the backup `type`, the GitHub `user-agent`, `ADMIN_ORIGIN`, branch names.

## 12. Known limits and choices to revisit

- **One shared draft.** Two editors share one draft branch; the `head` check prevents lost writes but not interleaved work. Per-user drafts (`admin-draft-<login>`) are possible but need one preview per branch.
- **Whole-file saves.** The client sends the full config; fine for one JSON file under a few hundred KB. For many content files, save per file with each file's own blob SHA as the concurrency token.
- **Images in git.** Simple and reviewable, but the repo grows. R2 with a public bucket (or Cloudflare Images) is the alternative; keep the same upload endpoint and store a URL instead of a path.
- **OAuth app scope.** `public_repo` can write to every public repo the person can push to, and `repo` covers private ones too. The Worker only ever calls `ADMIN_REPO`, but the token is broad. A GitHub App with user-to-server tokens limited to one installation is the tighter option if that matters.
- **Token lifetime.** OAuth app tokens don't expire on their own; the session's 8-hour expiry is what limits exposure. Signing out only clears the cookie.
- **Build delay.** Previews and publishes take about 2 minutes (Workers Builds). The UI says so rather than pretending it's instant.
- **Not for high-frequency content.** Anything edited many times a day, or by the public, belongs in D1, not git.
