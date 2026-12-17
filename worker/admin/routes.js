// /admin: sign in with GitHub, then edit site.config.json through a draft branch.
//
// Who can sign in: GitHub users on the ADMIN_USERS allowlist (comma-separated GitHub
// user IDs or usernames; set in the Cloudflare dashboard) who also have write (push)
// access to ADMIN_REPO. With no allowlist nobody can sign in. The allowlist is checked
// again on every request, so removing someone takes effect immediately. Every change is
// made with the admin's own GitHub token, so commits show who made them.
//
// Changes are saved to ADMIN_DRAFT_BRANCH (which Workers Builds turns into a preview),
// then "Publish" merges the draft into ADMIN_BRANCH (main), which deploys the site.
//
// New years: "Start a draft year" adds drafts/<year>/ (not shown on the live site). Edits to
// it go through the same draft → publish flow. After every change to it, ADMIN_YEAR_PREVIEW_BRANCH
// is rebuilt as the draft branch + the switchover applied, so its preview shows the whole site
// as it will look in the new year. "Switch over" makes that change for real (in the draft).
import { seal, unseal, readCookie, cookie } from './session.js';
import { github, GitHubError } from './github.js';
import { setupPage } from './page.js';
import { validateConfig } from '../../src/lib/config-schema.js';
import { startDraftYear, switchYear, yearPart, withShared, toJson, draftConfigPath, draftDataPath } from '../../src/lib/new-year.js';
import { fetchOverview, fetchBios, assemble } from '../../src/lib/sessionize-import.js';
import { checkBackup, backupFileName, summary } from '../../src/lib/backup.js';
import { saveBackup, listBackups, getBackup, filesAt } from './backups.js';
import * as submissions from './submissions.js';
import * as mailings from '../mailings.js';

const SESSION = 'cdkc_admin';
const STATE = 'cdkc_oauth_state';
const SESSION_TTL = 8 * 60 * 60;
const CONFIG = 'site.config.json';
const DATA = 'src/data/sessionize.json';
const UPLOAD_DIRS = { sponsor: 'sponsors', community: 'groups', team: 'team' };
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAX_UPLOAD = 1.5 * 1024 * 1024;

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', ...headers } });
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'image';

function settings(env) {
  return {
    branch: env.ADMIN_BRANCH || 'main',
    draft: env.ADMIN_DRAFT_BRANCH || 'admin-draft',
    yearPreview: env.ADMIN_YEAR_PREVIEW_BRANCH || 'admin-next-year',
    previewUrl: (branch) => (env.PREVIEW_URL_TEMPLATE || '').replace('{branch}', branch.toLowerCase().replace(/[^a-z0-9]+/g, '-')),
  };
}

// ADMIN_USERS: "296864, someone" — numeric GitHub user IDs (they survive username
// changes) or usernames, matched case-insensitively.
export function allowlist(env) {
  return String(env.ADMIN_USERS || '').split(/[\s,]+/).map((u) => u.trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
}
export const isAllowed = (env, user) => {
  const list = allowlist(env);
  return Boolean(user) && (list.includes(String(user.id)) || list.includes(String(user.login || '').toLowerCase()));
};

// Admin only answers on the production origin (and localhost for development),
// so preview copies of the site can't be used to edit the real repository.
function allowedOrigin(url, env) {
  if (['localhost', '127.0.0.1'].includes(url.hostname)) return true;
  return Boolean(env.ADMIN_ORIGIN) && url.origin === env.ADMIN_ORIGIN;
}

export async function handleAdmin(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/admin';

  if (!allowedOrigin(url, env)) return env.ASSETS.fetch(new Request(new URL('/404.html', url), request)).then((r) => new Response(r.body, { status: 404, headers: r.headers }));
  const missing = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'SESSION_SECRET', 'ADMIN_REPO'].filter((k) => !env[k]);
  if (!allowlist(env).length) missing.push('ADMIN_USERS');
  if (missing.length) return setupPage(missing);

  // ---- Sign-in flow (public) ----
  if (path === '/admin/sign-in') return env.ASSETS.fetch(request);
  if (path === '/admin/login') {
    const state = crypto.randomUUID();
    const auth = new URL('/login/oauth/authorize', env.GITHUB_WEB || 'https://github.com');
    auth.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
    auth.searchParams.set('redirect_uri', `${url.origin}/admin/auth/callback`);
    auth.searchParams.set('scope', env.GITHUB_OAUTH_SCOPE || 'public_repo');
    auth.searchParams.set('state', state);
    auth.searchParams.set('allow_signup', 'false');
    return redirect(auth.toString(), { 'set-cookie': cookie(STATE, state, { maxAge: 600 }) });
  }
  if (path === '/admin/auth/callback') return callback(request, env, url);
  if (path === '/admin/logout' && request.method === 'POST') {
    return redirect('/admin/sign-in/?signed-out=1', { 'set-cookie': cookie(SESSION, '', { maxAge: 0 }) });
  }

  // ---- Everything else needs a session ----
  const session = await unseal(readCookie(request, SESSION) || '', env.SESSION_SECRET);
  if (!session || !isAllowed(env, session)) {
    const clear = session ? { 'set-cookie': cookie(SESSION, '', { maxAge: 0 }) } : {};
    if (path.startsWith('/admin/api/')) return json({ error: session ? 'Your account is no longer on the admin list.' : 'Your session has ended. Sign in again.' }, 401, clear);
    return redirect(session ? '/admin/sign-in/?error=not-listed' : '/admin/sign-in/', clear);
  }
  if (!path.startsWith('/admin/api/')) return env.ASSETS.fetch(request);

  // State-changing API calls must come from the admin page itself.
  if (request.method !== 'GET') {
    if (request.headers.get('origin') !== url.origin || request.headers.get('x-admin') !== '1') return json({ error: 'Request blocked.' }, 403);
  }
  try {
    return await api(request, env, url, path, session);
  } catch (e) {
    if (e instanceof GitHubError) return json({ error: e.message }, e.status === 409 ? 409 : e.status === 401 ? 401 : 502);
    if (e instanceof UserError) return json({ error: e.message, errors: e.errors }, 400);
    console.error('admin api failed', e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}

class UserError extends Error {
  constructor(message, errors) {
    super(message);
    this.errors = errors;
  }
}

async function callback(request, env, url) {
  const fail = (code) => redirect(`/admin/sign-in/?error=${code}`, { 'set-cookie': cookie(STATE, '', { maxAge: 0 }) });
  const state = readCookie(request, STATE);
  if (!state || url.searchParams.get('state') !== state) return fail('state');
  const code = url.searchParams.get('code');
  if (!code) return fail('denied');

  const res = await fetch(new URL('/login/oauth/access_token', env.GITHUB_WEB || 'https://github.com'), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'communitydays-admin' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${url.origin}/admin/auth/callback` }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!tok.access_token) return fail('token');

  const gh = github(tok.access_token, env);
  const [user, repo] = await Promise.all([gh.user(), gh.repo().catch(() => null)]);
  if (!isAllowed(env, user)) return fail('not-listed');
  if (!repo?.permissions?.push) return fail('access');

  const session = await seal({ id: user.id, login: user.login, name: user.name || user.login, avatar: user.avatar_url, token: tok.access_token }, env.SESSION_SECRET, SESSION_TTL);
  return new Response(null, {
    status: 302,
    headers: [
      ['location', '/admin/'],
      ['cache-control', 'no-store'],
      ['set-cookie', cookie(SESSION, session, { maxAge: SESSION_TTL })],
      ['set-cookie', cookie(STATE, '', { maxAge: 0 })],
    ],
  });
}

async function api(request, env, url, path, session) {
  const gh = github(session.token, env);
  const s = settings(env);
  const body = request.method === 'GET' ? null : await request.json().catch(() => ({}));
  const who = `@${session.login}`;

  // Where edits go: the draft branch, created from main on first save.
  const refs = async () => {
    const [main, draft] = await Promise.all([gh.refSha(s.branch), gh.refSha(s.draft)]);
    return { main, draft, head: draft || main };
  };
  // Make sure the draft exists and still matches what the admin loaded.
  async function draftParent(expectedHead) {
    const r = await refs();
    if (expectedHead && expectedHead !== r.head) throw new GitHubError(409, 'Someone else saved changes in the meantime. Reload to see them, then make your change again.');
    if (!r.draft) await gh.createRef(s.draft, r.main);
    return r.head;
  }
  const readJson = async (file, ref) => {
    const text = await gh.readText(file, ref);
    return text ? JSON.parse(text) : null;
  };
  const yearsIn = async (dir, ref) => (await gh.listDir(dir, ref)).filter((d) => d.type === 'dir' && /^\d{4}$/.test(d.name)).map((d) => Number(d.name)).sort((a, b) => b - a);
  // The draft year at a ref: { year, config (year part only), data } or null.
  async function draftYearAt(ref) {
    const [year] = await yearsIn('drafts', ref);
    if (!year) return null;
    const [config, data] = await Promise.all([readJson(draftConfigPath(year), ref), readJson(draftDataPath(year), ref)]);
    return config ? { year, config, data } : null;
  }
  const programSummary = (data) => (data ? { eventId: data.eventId, importedAt: data.importedAt, speakers: data.speakers.length, sessions: data.sessions.length } : null);
  // Rebuild the year-preview branch from `ref`: the switchover applied on top, never merged.
  // Problems here never fail the change that triggered it; they come back as a warning.
  async function refreshYearPreview(ref) {
    try {
      const next = await draftYearAt(ref);
      if (!next) {
        await gh.deleteRef(s.yearPreview);
        return { ok: true };
      }
      const [live, liveData, archives] = await Promise.all([readJson(CONFIG, ref), readJson(DATA, ref), yearsIn('archive', ref)]);
      const result = switchYear(live, liveData, next.config, next.data, { archives });
      const files = [...Object.entries(result.files).map(([p, v]) => ({ path: p, text: toJson(v) })), ...result.remove.map((p) => ({ path: p, remove: true }))];
      const sha = await gh.makeCommit(ref, files, `Preview: the site after switching over to ${result.newYear}\n\nBuilt by the admin page. Never merged; rebuilt after every change to the draft year.`);
      await gh.forceRef(s.yearPreview, sha);
      return { ok: true };
    } catch (e) {
      console.error('year preview failed', e);
      return { ok: false, warning: ` The new-year preview couldn’t be rebuilt (${e.message}); use “Rebuild preview” to try again.` };
    }
  }
  const draftYearFor = async (ref, year) => {
    const next = await draftYearAt(ref);
    if (!next || next.year !== Number(year)) throw new UserError(`There’s no ${year} draft any more. Reload the page.`);
    return next;
  };

  if (path === '/admin/api/state' && request.method === 'GET') {
    const r = await refs();
    const [config, data, archives, next, diff] = await Promise.all([
      readJson(CONFIG, r.head),
      readJson(DATA, r.head),
      yearsIn('archive', r.head),
      draftYearAt(r.head),
      r.draft ? gh.compare(s.branch, s.draft) : null,
    ]);
    return json({
      user: { login: session.login, name: session.name, avatar: session.avatar },
      repo: env.ADMIN_REPO,
      head: r.head,
      draft: r.draft
        ? { exists: true, branch: s.draft, previewUrl: s.previewUrl(s.draft), ahead: diff.ahead, behind: diff.behind, files: diff.files, commits: diff.commits }
        : { exists: false, branch: s.draft, previewUrl: s.previewUrl(s.draft) },
      config,
      program: programSummary(data),
      archives,
      nextYear: next ? { year: next.year, config: withShared(config, next.config), program: programSummary(next.data), previewUrl: s.previewUrl(s.yearPreview) } : null,
      backups: await listBackups(env).catch((e) => (console.error('backups unavailable', e), null)),
    });
  }

  if (path === '/admin/api/config' && request.method === 'PUT') {
    const errors = validateConfig(body.config);
    if (errors.length) throw new UserError('Some settings need fixing before they can be saved.', errors);
    const parent = await draftParent(body.head);
    if (body.year) {
      // Saving the draft year: only its own settings are kept.
      const next = await draftYearFor(parent, body.year);
      const after = yearPart(body.config);
      if (after.event?.year !== next.year) throw new UserError('The draft’s year can’t be changed here.', [{ path: 'event.year', message: `Keep this at ${next.year}. To draft a different year, delete this draft and start again.` }]);
      const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(next.config[k]));
      if (!changed.length) return json({ ok: true, head: parent, message: 'No changes to save.' });
      const head = await gh.commit(s.draft, parent, [{ path: draftConfigPath(next.year), text: toJson(after) }], `Admin: update ${next.year} draft (${changed.join(', ')})\n\nSaved by ${who} in the admin page.`);
      const preview = await refreshYearPreview(head);
      return json({ ok: true, head, message: `Saved to the ${next.year} draft (${changed.join(', ')}).${preview.warning || ''}` });
    }
    const before = await readJson(CONFIG, parent);
    const changed = Object.keys(body.config).filter((k) => JSON.stringify(body.config[k]) !== JSON.stringify(before?.[k]));
    if (!changed.length) return json({ ok: true, head: parent, message: 'No changes to save.' });
    const head = await gh.commit(s.draft, parent, [{ path: CONFIG, text: toJson(body.config) }], `Admin: update ${changed.join(', ')}\n\nSaved by ${who} in the admin page.`);
    return json({ ok: true, head, message: `Saved to the draft (${changed.join(', ')}).` });
  }

  if (path === '/admin/api/upload' && request.method === 'POST') {
    const dir = UPLOAD_DIRS[body.kind];
    const ext = IMAGE_TYPES[body.type];
    if (!dir) throw new UserError('Unknown upload type.');
    if (!ext) throw new UserError('Upload a PNG, JPEG or WebP image.');
    const size = Math.floor((String(body.data || '').length * 3) / 4);
    if (!size || size > MAX_UPLOAD) throw new UserError('Images must be smaller than 1.5 MB.');
    const file = `public/images/${dir}/${slug(body.name)}-${Date.now().toString(36)}.${ext}`;
    const parent = await draftParent(body.head);
    const head = await gh.commit(s.draft, parent, [{ path: file, base64: body.data }], `Admin: upload ${file.split('/').pop()}\n\nUploaded by ${who} in the admin page.`);
    return json({ ok: true, head, path: file.replace(/^public/, ''), message: 'Image uploaded to the draft. Save your settings to use it.' });
  }

  if (path === '/admin/api/next-year' && request.method === 'POST') {
    const parent = await draftParent(body.head);
    const [config, archives, drafts] = await Promise.all([readJson(CONFIG, parent), yearsIn('archive', parent), yearsIn('drafts', parent)]);
    let result;
    try {
      result = startDraftYear(config, { year: body.year, start: body.start || null, end: body.end || null }, { archives, drafts });
    } catch (e) {
      throw new UserError(e.message);
    }
    const errors = validateConfig(withShared(config, result.files[draftConfigPath(result.newYear)]));
    if (errors.length) throw new UserError('The new year would have invalid settings.', errors);
    const files = Object.entries(result.files).map(([p, v]) => ({ path: p, text: toJson(v) }));
    const head = await gh.commit(s.draft, parent, files, `Admin: start ${result.newYear} as a draft\n\nStarted by ${who} in the admin page. The live site still shows ${result.liveYear}.`);
    const preview = await refreshYearPreview(head);
    return json({ ok: true, head, message: `${result.newYear} is set up as a draft. The live site still shows ${result.liveYear}. Choose ${result.newYear} under “Working on” to edit it.${preview.warning || ''}` });
  }

  if (path === '/admin/api/next-year/preview' && request.method === 'POST') {
    const r = await refs();
    const preview = await refreshYearPreview(r.head);
    if (!preview.ok) throw new UserError(preview.warning.trim());
    return json({ ok: true, head: r.head, message: 'Rebuilding the new-year preview. It’s ready in about 2 minutes.' });
  }

  if (path === '/admin/api/next-year/delete' && request.method === 'POST') {
    const parent = await draftParent(body.head);
    const next = await draftYearFor(parent, body.year);
    let saved;
    try {
      saved = await saveBackup(env, gh, parent, { createdBy: who, reason: `Before deleting the ${next.year} draft` });
    } catch (e) {
      console.error('backup before deleting draft year failed', e);
      throw new UserError('Couldn’t save a backup, so nothing was changed. Try again, or back up from the Backups section first.');
    }
    const head = await gh.commit(s.draft, parent, [{ path: draftConfigPath(next.year), remove: true }, { path: draftDataPath(next.year), remove: true }], `Admin: delete the ${next.year} draft\n\nDeleted by ${who} in the admin page (backup #${saved.id} saved first).`);
    await refreshYearPreview(head);
    return json({ ok: true, head, message: `Deleted the ${next.year} draft (backup #${saved.id} saved first).` });
  }

  if (path === '/admin/api/switch-year' && request.method === 'POST') {
    const parent = await draftParent(body.head);
    const next = await draftYearFor(parent, body.year);
    const [config, data, archives] = await Promise.all([readJson(CONFIG, parent), readJson(DATA, parent), yearsIn('archive', parent)]);
    let result;
    try {
      result = switchYear(config, data, next.config, next.data, { archives });
    } catch (e) {
      throw new UserError(e.message);
    }
    const errors = validateConfig(result.files[CONFIG]);
    if (errors.length) throw new UserError(`Some ${result.newYear} settings need fixing before switching over.`, errors);
    // Back up first; if that fails, change nothing.
    let saved;
    try {
      saved = await saveBackup(env, gh, parent, { createdBy: who, reason: `Before switching to ${result.newYear}` });
    } catch (e) {
      console.error('backup before switching year failed', e);
      throw new UserError('Couldn’t save a backup, so nothing was changed. Try again, or back up from the Backups section first.');
    }
    const files = [...Object.entries(result.files).map(([p, v]) => ({ path: p, text: toJson(v) })), ...result.remove.map((p) => ({ path: p, remove: true }))];
    const head = await gh.commit(s.draft, parent, files, `Admin: switch over to ${result.newYear}, archive ${result.oldYear}\n\nSwitched by ${who} in the admin page (backup #${saved.id} saved first).`);
    await gh.deleteRef(s.yearPreview);
    return json({ ok: true, head, backup: { id: saved.id, download: `/admin/api/backups/${saved.id}/download` }, message: `Backup #${saved.id} saved. In the draft, ${result.oldYear} is archived and ${result.newYear} is the current year. Check the preview, then publish to switch the live site.` });
  }

  // Sessionize import in three steps so each request stays within Cloudflare's fetch limit.
  if (path === '/admin/api/import/overview' && request.method === 'POST') {
    if (!/^[a-z0-9]+$/i.test(body.eventId || '')) throw new UserError('Enter the Sessionize event ID (letters and numbers, like 295atto3).');
    try {
      return json({ ok: true, overview: await fetchOverview(body.eventId) });
    } catch (e) {
      throw new UserError(e.message);
    }
  }
  if (path === '/admin/api/import/bios' && request.method === 'POST') {
    const ids = (body.ids || []).slice(0, 40);
    try {
      return json({ ok: true, bios: await fetchBios(body.eventId, ids) });
    } catch (e) {
      throw new UserError(e.message);
    }
  }
  if (path === '/admin/api/import/save' && request.method === 'POST') {
    const { eventId, overview, bios } = body;
    if (!Array.isArray(overview?.speakers) || !Array.isArray(overview?.sessions) || !Array.isArray(overview?.rooms)) throw new UserError('Import data is incomplete. Start the import again.');
    const data = assemble(eventId, overview, bios || {});
    const parent = await draftParent(body.head);
    if (body.year) {
      const next = await draftYearFor(parent, body.year);
      const files = [{ path: draftDataPath(next.year), text: toJson(data) }];
      if (next.config.sessionize?.eventId !== eventId) files.push({ path: draftConfigPath(next.year), text: toJson({ ...next.config, sessionize: { ...next.config.sessionize, eventId } }) });
      const head = await gh.commit(s.draft, parent, files, `Admin: import Sessionize ${eventId} into the ${next.year} draft (${data.speakers.length} speakers, ${data.sessions.length} sessions)\n\nImported by ${who} in the admin page.`);
      const preview = await refreshYearPreview(head);
      return json({ ok: true, head, message: `Imported ${data.speakers.length} speakers and ${data.sessions.length} sessions into the ${next.year} draft.${preview.warning || ''}` });
    }
    const config = await readJson(CONFIG, parent);
    const files = [{ path: DATA, text: toJson(data) }];
    if (config.sessionize?.eventId !== eventId) files.push({ path: CONFIG, text: toJson({ ...config, sessionize: { ...config.sessionize, eventId } }) });
    const head = await gh.commit(s.draft, parent, files, `Admin: import Sessionize ${eventId} (${data.speakers.length} speakers, ${data.sessions.length} sessions)\n\nImported by ${who} in the admin page.`);
    return json({ ok: true, head, message: `Imported ${data.speakers.length} speakers and ${data.sessions.length} sessions into the draft.` });
  }

  // ---- Backups
  if (path === '/admin/api/backups' && request.method === 'POST') {
    const r = await refs();
    const saved = await saveBackup(env, gh, r.head, { createdBy: who, reason: String(body.reason || '').slice(0, 200) || 'Manual backup' });
    return json({ ok: true, backup: { id: saved.id, download: `/admin/api/backups/${saved.id}/download` }, message: `Backup #${saved.id} saved (${summary(saved.backup)}).` });
  }
  let m;
  if ((m = path.match(/^\/admin\/api\/backups\/(\d+)\/download$/)) && request.method === 'GET') {
    const backup = await getBackup(env, Number(m[1]));
    if (!backup) return json({ error: 'Backup not found.' }, 404);
    return new Response(JSON.stringify(backup, null, 2) + '\n', {
      headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${backupFileName(backup)}"`, 'cache-control': 'no-store' },
    });
  }
  const restore = async (backup, label) => {
    const problems = checkBackup(backup);
    if (problems.length) throw new UserError('This backup can’t be restored.', problems.map((message) => ({ path: 'backup', message })));
    const parent = await draftParent(body.head);
    const safety = await saveBackup(env, gh, parent, { createdBy: who, reason: `Before restoring ${label}` });
    const current = Object.keys(await filesAt(gh, parent));
    const files = [
      ...Object.entries(backup.files).map(([p, v]) => ({ path: p, text: toJson(v) })),
      ...current.filter((p) => /^(archive|drafts)\//.test(p) && !(p in backup.files)).map((p) => ({ path: p, remove: true })),
    ];
    const head = await gh.commit(s.draft, parent, files, `Admin: restore ${label} (${summary(backup)})\n\nRestored by ${who} in the admin page (backup #${safety.id} of the previous state saved first).`);
    await refreshYearPreview(head);
    return json({ ok: true, head, message: `Restored ${label} into the draft. The previous state is saved as backup #${safety.id}. Check the preview, then publish.` });
  };
  if ((m = path.match(/^\/admin\/api\/backups\/(\d+)\/restore$/)) && request.method === 'POST') {
    const backup = await getBackup(env, Number(m[1]));
    if (!backup) return json({ error: 'Backup not found.' }, 404);
    return restore(backup, `backup #${m[1]} from ${backup.createdAt.slice(0, 10)}`);
  }
  if (path === '/admin/api/backups/restore-file' && request.method === 'POST') {
    return restore(body.backup, `an uploaded backup from ${String(body.backup?.createdAt || 'an unknown date').slice(0, 10)}`);
  }

  // ---- Form submissions (D1), read straight from the database; nothing goes through GitHub
  if (path === '/admin/api/submissions' && request.method === 'GET') {
    return json({ ok: true, user: { login: session.login }, ...(await submissions.summary(env)) });
  }
  if ((m = path.match(/^\/admin\/api\/submissions\/([a-z-]+?)(\.csv)?$/)) && request.method === 'GET' && submissions.KINDS[m[1]]) {
    const year = Number.parseInt(url.searchParams.get('year'), 10) || null;
    if (m[2]) {
      const stamp = new Date().toISOString().slice(0, 10);
      return new Response(await submissions.csv(env, m[1], { year }), {
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="communitydays-${m[1]}${year ? `-${year}` : ''}-${stamp}.csv"`, 'cache-control': 'no-store' },
      });
    }
    return json({ ok: true, ...(await submissions.list(env, m[1], { year })) });
  }
  if ((m = path.match(/^\/admin\/api\/submissions\/sponsor-inquiries\/(\d+)\/handled$/)) && request.method === 'POST') {
    const handled = body.handled !== false;
    if (!(await submissions.setHandled(env, Number(m[1]), handled, who))) return json({ error: 'That inquiry no longer exists.' }, 404);
    return json({ ok: true, message: handled ? `Inquiry #${m[1]} marked as handled.` : `Inquiry #${m[1]} marked as not handled.` });
  }

  // ---- Emailing the signup list (worker/mailings.js). D1 + Cloudflare Email Service only.
  if (path === '/admin/api/mailings' && request.method === 'GET') {
    const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE unsubscribed_at IS NULL').first();
    return json({ ok: true, ready: mailings.mailReady(env), from: env.NEWS_FROM || null, active: active.n, batch: mailings.BATCH, mailings: await mailings.listMailings(env) });
  }
  if ((path === '/admin/api/mailings' || path === '/admin/api/mailings/test') && request.method === 'POST') {
    if (!mailings.mailReady(env)) throw new UserError('Email sending isn’t set up yet. See the setup steps on this page.');
    const errors = mailings.checkDraft(body);
    if (Object.keys(errors).length) throw new UserError('Fix the highlighted fields.', errors);
    if (path.endsWith('/test')) {
      const r = await mailings.sendTest(env, body);
      if (!r.ok) throw new UserError(r.error, r.field ? { [r.field]: r.error } : undefined);
      return json({ ok: true, message: `Test sent to ${body.to}. Check it arrived and reads right before sending to everyone.` });
    }
    const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE unsubscribed_at IS NULL').first();
    if (!active.n) throw new UserError('Nobody is on the list yet.');
    if (Number(body.expect) !== active.n) throw new UserError(`The list changed: it now has ${active.n} people. Check the count and press Send again.`);
    const id = await mailings.createMailing(env, body, who);
    return json({ ok: true, id, message: `Email #${id} is ready for ${active.n} people. Sending…` });
  }
  if ((m = path.match(/^\/admin\/api\/mailings\/(\d+)\/send$/)) && request.method === 'POST') {
    if (!mailings.mailReady(env)) throw new UserError('Email sending isn’t set up yet.');
    const r = await mailings.sendBatch(env, Number(m[1]));
    if (!r) return json({ error: 'That email no longer exists.' }, 404);
    return json({ ok: true, ...r });
  }

  if (path === '/admin/api/publish' && request.method === 'POST') {
    const r = await refs();
    if (!r.draft) throw new UserError('There are no draft changes to publish.');
    if (body.head && body.head !== r.draft) throw new GitHubError(409, 'The draft changed since you loaded it. Reload, check the preview, then publish.');
    const sha = await gh.merge(s.branch, s.draft, `Admin: publish draft\n\nPublished by ${who} in the admin page.`);
    await gh.deleteRef(s.draft);
    return json({ ok: true, sha, message: 'Published. The live site updates in about 2 minutes.' });
  }

  if (path === '/admin/api/discard' && request.method === 'POST') {
    await gh.deleteRef(s.draft);
    await refreshYearPreview(await gh.refSha(s.branch));
    return json({ ok: true, message: 'Draft discarded.' });
  }

  return json({ error: 'Not found' }, 404);
}
