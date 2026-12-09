# Prompt: add a git-backed admin to a site

How to use: copy everything below the line into Claude Code (or Claude with the repo attached), started in the new site's repository. Copy `docs/admin-design.md` from `jerdog/kc-community-days` into the new repo (for example `docs/admin-design.md`) or paste it after the prompt, and fill in the bracketed parts of "About this site". If you can, also give Claude read access to `jerdog/kc-community-days` so it can copy the generic files instead of rewriting them.

---

I want to add a browser-based content admin to this site, using the pattern described in the attached design document ("Git-backed site admin on Cloudflare"). It was built for another site of mine (`jerdog/kc-community-days`). Treat that design as the reference architecture, not as code to paste: adapt it to this site's content and stack.

## About this site

- Repository: [owner/repo]
- Site generator and how pages get their content today: [e.g. Astro reading JSON / Markdown / hard-coded in pages]
- Production URL and the workers.dev URL: [ … ]
- Who edits and how many people: [e.g. 2–3 organizers, all with GitHub accounts]
- Content that should be editable: [list it: e.g. events, team, sponsors, homepage copy, settings]
- Content that should stay developer-only: [ … ]
- Images to upload: [kinds and folders, or "none"]
- Public forms to collect in D1: [list with fields, or "none"]
- External imports: [e.g. Sessionize, a CSV, "none"]
- Seasonal or edition drafts (like "next year"): [yes/no]
- Private or public repository: [ … ] (private needs the `repo` OAuth scope)

## What to build

Keep these parts of the design as they are, because they carry the security and safety properties:

1. **Cloudflare Worker** serving the built site through the assets binding, with `run_worker_first` only for `/api/*` and `/admin*`. JavaScript (ES modules), no framework, no extra runtime dependencies.
2. **GitHub OAuth sign-in** with a `state` cookie; access only for users who are on the `ADMIN_USERS` allowlist (numeric IDs or logins) **and** have push access to the repo. Re-check the allowlist on every request. Fail closed when any required variable is missing, with a setup page listing what's missing.
3. **Encrypted session cookie** (AES-GCM, key derived from `SESSION_SECRET`, `HttpOnly; Secure; SameSite=Lax; Path=/admin`, 8-hour expiry) holding the user's GitHub token. No server-side session store.
4. **Origin gate:** the admin answers only on `ADMIN_ORIGIN` and localhost, never on preview URLs.
5. **CSRF gate:** non-GET admin API calls need a matching `Origin` and an `x-admin: 1` header.
6. **Every change is a commit made with the editor's own token** to a single draft branch (`admin-draft`), created from `main` on first save. Commit messages say what changed and who saved it.
7. **Optimistic concurrency:** the state endpoint returns `head`; every write sends it back; mismatches and non-fast-forward ref updates return 409 with a plain "someone else saved" message.
8. **Preview and publish:** show the draft's preview URL (from `PREVIEW_URL_TEMPLATE`) and its pending commits; Publish merges the draft into `main` with the merges API and deletes the draft; Discard deletes it; warn when `main` moved since the draft started.
9. **One validator** returning `[{ path, message }]` with dotted paths, used by the build (fail with a readable list), the Worker on every save, and the browser before sending.
10. **Schema-driven admin form** (a `SECTIONS` array of field definitions, including nested repeatable lists) with the accessibility rules from the design: visible labels, help and errors tied with `aria-describedby`, `aria-invalid`, an error summary that takes focus and links to fields, a polite live region for status, inline confirmations instead of `alert`/`confirm`, sensible focus after list changes, and an unsaved-changes guard.
11. **Backups before anything destructive**, stored gzip-compressed in D1 (newest 50), downloadable, restorable into the draft only (never straight to `main`), after backing up the state being replaced. If a backup fails, change nothing.
12. **Testing:** a mock GitHub server for OAuth and the Git Data/contents/compare/merges endpoints, an end-to-end Playwright test that runs against `wrangler dev` pointed at the mock (via `GITHUB_API` / `GITHUB_WEB`), and a CI workflow that runs it on every PR.

Adapt these to this site:

- The content model: move editable content into JSON file(s) that pages read through one helper module, and stop hard-coding it in pages. Propose the shape before building it.
- The validation rules, the `SECTIONS` definitions, upload kinds and folders, the list of files that backups cover, form tables, and any import or seasonal-draft features from "About this site". Leave out the optional modules I didn't ask for.
- Names: cookie names, key-derivation salt, backup `type`, GitHub `user-agent`, branch names.
- The admin pages' look: use this site's own layout and design tokens.

Cloudflare setup to produce: `wrangler.jsonc` with `keep_vars: true`, the `vars` above, a D1 database with numbered additive migrations and a separate preview database under `previews`, `npm run deploy` that builds, applies migrations, then deploys (Workers Builds ignores custom build hooks in `wrangler.jsonc`), and `npm run deploy:preview` for branch previews. Secrets (`GITHUB_CLIENT_SECRET`, `SESSION_SECRET`) and `ADMIN_USERS` go in the dashboard, never in the repo.

## Standards

- WCAG 2.2 AA for every admin page, same as the public site: 4.5:1 text contrast, visible focus not hidden by sticky headers, 24×24 px targets, reflow at 320px, one `h1`, landmarks, a skip link. Add an automated axe check that covers the admin pages.
- Messages to editors are plain sentences that say what happened and what to do next.
- Look up current Cloudflare Workers, Wrangler, D1, Workers Builds and GitHub REST API docs before writing config or calls; don't rely on memory for flags or field names.
- Check with me before anything that can't be undone, such as creating the GitHub OAuth app, Cloudflare resources or secrets, or pushing to `main`. Write those steps into the README as a one-time setup checklist instead.

## How to work

1. Read the design document and this repo. Then give me a short plan: the proposed content file(s) and their shape, the admin sections, which optional modules you'll include, and anything in the design that doesn't fit this site and what you'd do instead. Wait for my go.
2. Build it on a branch, in this order: content extraction and validator (site still builds and looks the same) → Worker gates, OAuth and session → GitHub client and draft/publish endpoints → admin UI → optional modules → mock GitHub and end-to-end test → README setup section.
3. Run the build, the accessibility check and the end-to-end test before opening a PR, and report the results honestly.
