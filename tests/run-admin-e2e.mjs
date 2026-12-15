#!/usr/bin/env node
// Runs the whole admin end-to-end test in one command (used by CI, handy locally):
// starts tests/mock-github.mjs, writes a test .dev.vars, migrates the local D1 database,
// starts `wrangler dev`, runs tests/admin-e2e.mjs, then stops everything.
// Build first (`npm run build`); this uses the existing dist/.
// Usage: npm run test:admin:ci
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile, rm } from 'node:fs/promises';

const PORT = 8787;
const MOCK_PORT = 9999;
const DEV_VARS = `GITHUB_CLIENT_ID=test-client
GITHUB_CLIENT_SECRET=test-secret
SESSION_SECRET=local-dev-only-session-secret
ADMIN_USERS=1001,test-viewer
GITHUB_API=http://localhost:${MOCK_PORT}
GITHUB_WEB=http://localhost:${MOCK_PORT}
`;

if (!existsSync('dist/index.html')) {
  console.error('No build found. Run `npm run build` first.');
  process.exit(1);
}

const children = [];
const start = (cmd, args, label) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.label = label;
  child.log = () => log;
  children.push(child);
  return child;
};
const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`))));
  });
async function waitFor(url, child, timeout = 90000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (child.exitCode != null) throw new Error(`${child.label} stopped early:\n${child.log()}`);
    try {
      await fetch(url, { redirect: 'manual' });
      return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${child.label} didn't start within ${timeout / 1000}s:\n${child.log()}`);
}

// Keep any .dev.vars the developer already has and put it back afterwards.
const previousVars = existsSync('.dev.vars') ? await readFile('.dev.vars', 'utf8') : null;
let code = 1;
try {
  await writeFile('.dev.vars', DEV_VARS);
  await run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local']);
  const mock = start('node', ['tests/mock-github.mjs'], 'mock GitHub');
  const dev = start('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--infer-origin-from-routes=false'], 'wrangler dev');
  // --infer-origin-from-routes=false: with custom-domain routes in wrangler.jsonc, wrangler dev would otherwise
  // rewrite each request's URL to https://communitydays.info, and the admin (which only answers
  // on ADMIN_ORIGIN or localhost) would 404.
  await waitFor(`http://localhost:${MOCK_PORT}/__state`, mock);
  await waitFor(`http://localhost:${PORT}/`, dev);
  code = await new Promise((resolve) => {
    const t = spawn('node', ['tests/admin-e2e.mjs', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, SITE: `http://localhost:${PORT}`, MOCK: `http://localhost:${MOCK_PORT}` } });
    t.on('exit', resolve);
  });
  if (code !== 0) console.log(`\n--- wrangler dev log ---\n${dev.log().slice(-4000)}`);
} catch (e) {
  console.error(e.message);
} finally {
  // Each server runs in its own process group; stop the whole group (wrangler starts workerd).
  for (const c of children) {
    try {
      process.kill(-c.pid, 'SIGTERM');
    } catch {}
  }
  if (previousVars == null) await rm('.dev.vars', { force: true });
  else await writeFile('.dev.vars', previousVars);
}
process.exit(code);
