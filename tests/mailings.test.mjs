// Emailing the signup list (worker/mailings.js) and unsubscribing (worker/index.js),
// against the real migrations in an in-memory SQLite standing in for D1, and a fake
// send_email binding. Run with: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.js';
import { createMailing, sendBatch, sendTest, unsubscribeUrl, listMailings, BATCH } from '../worker/mailings.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    run: async () => (db.prepare(sql).run(...args), { success: true }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare, raw: db };
}
function mailer(failFor = {}) {
  const sent = [];
  return {
    sent,
    send: async (m) => {
      const code = failFor[m.to] || failFor['*'];
      if (code) throw Object.assign(new Error(code), { code });
      sent.push(m);
      return { messageId: String(sent.length) };
    },
  };
}
const setup = (n, mail = mailer()) => {
  const DB = d1();
  for (let i = 1; i <= n; i++) DB.raw.prepare('INSERT INTO subscribers (email) VALUES (?)').run(`p${i}@example.com`);
  return { DB, NEWS_MAIL: mail, NEWS_FROM: 'news@communitydays.info', SESSION_SECRET: 'test-secret', ADMIN_ORIGIN: 'https://communitydays.info' };
};
const call = (env, path, init) => worker.fetch(new Request(`https://communitydays.info${path}`, init), env, {});

test('a mailing goes to everyone subscribed, in batches, with its own unsubscribe link', async () => {
  const env = setup(BATCH + 5);
  env.DB.raw.prepare("UPDATE subscribers SET unsubscribed_at = datetime('now') WHERE email = 'p3@example.com'").run();
  const id = await createMailing(env, { subject: 'Tickets\r\nBcc: x@evil.test', body: 'Hello' }, '@org');
  const first = await sendBatch(env, id);
  assert.equal(first.sent, BATCH);
  assert.equal(first.done, false);
  const second = await sendBatch(env, id);
  assert.equal(second.done, true);
  assert.equal(second.status.sent, BATCH + 4);
  const all = env.NEWS_MAIL.sent;
  assert.equal(new Set(all.map((m) => m.to)).size, all.length, 'nobody gets it twice');
  assert.ok(!all.some((m) => m.to === 'p3@example.com'), 'unsubscribed people are left out');
  const m = all[0];
  assert.ok(!/[\r\n]/.test(m.subject), 'subject has no line breaks');
  assert.match(m.text, /Unsubscribe: https:\/\/communitydays\.info\/api\/unsubscribe\?id=\d+&t=/);
  assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.equal(m.headers['List-Unsubscribe'], `<${m.text.match(/Unsubscribe: (\S+)/)[1]}>`);
});

test('the daily limit stops sending and Continue picks up where it stopped', async () => {
  const env = setup(6, mailer({ 'p4@example.com': 'E_DAILY_LIMIT_EXCEEDED' }));
  const id = await createMailing(env, { subject: 'S', body: 'B' }, '@org');
  const r = await sendBatch(env, id);
  assert.equal(r.sent, 3);
  assert.match(r.stopped, /daily sending limit/);
  assert.equal(r.status.waiting, 3);
  env.NEWS_MAIL = mailer();
  const r2 = await sendBatch(env, id);
  assert.equal(r2.done, true);
  assert.deepEqual(env.NEWS_MAIL.sent.map((m) => m.to), ['p4@example.com', 'p5@example.com', 'p6@example.com']);
});

test('a bad address fails alone; the rest still go', async () => {
  const env = setup(3, mailer({ 'p2@example.com': 'E_DELIVERY_FAILED' }));
  const id = await createMailing(env, { subject: 'S', body: 'B' }, '@org');
  const r = await sendBatch(env, id);
  assert.equal(r.done, true);
  assert.equal(r.status.sent, 2);
  assert.equal(r.status.failed, 1);
  assert.equal((await listMailings(env))[0].failed, 1);
});

test('test sends need an address and say [Test]', async () => {
  const env = setup(0);
  assert.equal((await sendTest(env, { subject: 'S', body: 'B', to: 'nope' })).ok, false);
  assert.equal((await sendTest(env, { subject: 'S', body: 'B', to: 'me@example.com' })).ok, true);
  assert.equal(env.NEWS_MAIL.sent[0].subject, '[Test] S');
});

test('unsubscribe: GET asks, POST unsubscribes, bad tokens are refused, signing up again resubscribes', async () => {
  const env = setup(2);
  const link = new URL(await unsubscribeUrl(env, 1, 'p1@example.com'));
  const ask = await call(env, link.pathname + link.search);
  assert.match(await ask.text(), /<button type="submit"/);
  assert.equal(env.DB.raw.prepare('SELECT unsubscribed_at FROM subscribers WHERE id = 1').get().unsubscribed_at, null, 'GET changes nothing');

  const bad = await call(env, `/api/unsubscribe?id=2&t=${link.searchParams.get('t')}`, { method: 'POST' });
  assert.equal(bad.status, 400, "one person's token can't unsubscribe another");

  const oneClick = await call(env, link.pathname + link.search, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.match(await oneClick.text(), /You're unsubscribed/);
  assert.ok(env.DB.raw.prepare('SELECT unsubscribed_at FROM subscribers WHERE id = 1').get().unsubscribed_at);

  await call(env, '/api/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'P1@example.com' }) });
  assert.equal(env.DB.raw.prepare('SELECT unsubscribed_at FROM subscribers WHERE id = 1').get().unsubscribed_at, null);
});
