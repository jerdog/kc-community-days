// Emailing the "Stay informed" list (subscribers table) from the admin Submissions page,
// with Cloudflare Email Service. Off until the NEWS_MAIL send_email binding and the
// NEWS_FROM variable exist (README, "Emailing the signup list").
//
// A mailing fixes its recipients when it is written, then goes out in small batches
// (sendBatch), so a big list or Cloudflare's daily sending limit never loses track of
// who already got it: press Continue later and it picks up where it stopped.
//
// Every email carries its own unsubscribe link (and List-Unsubscribe headers for
// one-click unsubscribe in Gmail and others). Links are signed with SESSION_SECRET.

export const BATCH = 25; // emails per request; keeps each request well inside Worker limits
const STALE = "datetime('now', '-10 minutes')"; // a batch that died mid-send frees its rows after this
const STOP_CODES = new Set(['E_DAILY_LIMIT_EXCEEDED', 'E_RATE_LIMIT_EXCEEDED', 'E_INTERNAL_SERVER_ERROR', 'E_EMAIL_SENDING_NOT_READY', 'E_ACCOUNT_SUSPENDED', 'E_SENDER_DOMAIN_NOT_AVAILABLE', 'E_SENDER_DOMAIN_NOT_CONFIGURED', 'E_SENDER_NOT_VERIFIED', 'E_RECIPIENT_PLAN_RESTRICTED']);
const STOP_MESSAGES = {
  E_DAILY_LIMIT_EXCEEDED: "Cloudflare's daily sending limit is reached. The rest are saved; press Continue sending tomorrow.",
  E_RATE_LIMIT_EXCEEDED: 'Cloudflare asked us to slow down. Wait a minute, then press Continue sending.',
  E_INTERNAL_SERVER_ERROR: 'Cloudflare Email Service had a problem. Wait a few minutes, then press Continue sending.',
  E_EMAIL_SENDING_NOT_READY: 'Cloudflare is still setting up email sending for the domain. Try again later.',
  E_ACCOUNT_SUSPENDED: 'Cloudflare has paused email sending for this account. Check Email Service in the Cloudflare dashboard.',
  E_SENDER_DOMAIN_NOT_AVAILABLE: 'The From address domain is not set up in Cloudflare Email Service yet.',
  E_SENDER_DOMAIN_NOT_CONFIGURED: 'The From address domain is not set up in Cloudflare Email Service yet.',
  E_SENDER_NOT_VERIFIED: 'Cloudflare does not allow sending from the NEWS_FROM address.',
  E_RECIPIENT_PLAN_RESTRICTED: 'Sending to anyone needs the Cloudflare Workers Paid plan. On the Free plan only verified addresses work.',
};

export const SUBJECT_MAX = 150;
export const BODY_MAX = 20000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const mailReady = (env) => Boolean(env.NEWS_MAIL && env.NEWS_FROM && env.SESSION_SECRET);
const origin = (env) => env.ADMIN_ORIGIN || 'https://communitydays.info';

// ---- Unsubscribe links
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sign(env, id, email) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`unsubscribe:${id}:${String(email).toLowerCase()}`))).slice(0, 32);
}
export async function unsubscribeUrl(env, id, email) {
  return `${origin(env)}/api/unsubscribe?id=${id}&t=${await sign(env, id, email)}`;
}
// Timing-safe enough for a 32-char token compared once per request.
const same = (a, b) => a.length === b.length && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
export async function checkUnsubscribe(env, id, token) {
  if (!env.SESSION_SECRET || !/^\d+$/.test(String(id)) || typeof token !== 'string') return null;
  const row = await env.DB.prepare('SELECT id, email, unsubscribed_at FROM subscribers WHERE id = ?').bind(Number(id)).first();
  if (!row || !same(token, await sign(env, row.id, row.email))) return null;
  return row;
}
export async function unsubscribe(env, id) {
  await env.DB.prepare("UPDATE subscribers SET unsubscribed_at = datetime('now') WHERE id = ? AND unsubscribed_at IS NULL").bind(id).run();
}

// ---- Writing the email
export function composeText(body, unsubLink, site = origin({})) {
  return `${String(body).replace(/\r\n?/g, '\n').trim()}\n\n--\nYou're getting this because you signed up for CommunityDays KC updates at ${site.replace(/^https?:\/\//, '')}.\nUnsubscribe: ${unsubLink}\n`;
}
function message(env, { to, subject, body, unsubLink }) {
  const msg = {
    to,
    from: { email: env.NEWS_FROM, name: env.NEWS_FROM_NAME || 'CommunityDays KC' },
    subject: String(subject).replace(/[\r\n]+/g, ' ').trim(),
    text: composeText(body, unsubLink, origin(env)),
    headers: { 'List-Unsubscribe': `<${unsubLink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
  if (env.NEWS_REPLY_TO) msg.replyTo = env.NEWS_REPLY_TO;
  return msg;
}

export function checkDraft({ subject, body } = {}) {
  const errors = {};
  if (!String(subject || '').trim()) errors.subject = 'Enter a subject.';
  else if (String(subject).length > SUBJECT_MAX) errors.subject = `Keep the subject under ${SUBJECT_MAX} characters.`;
  if (!String(body || '').trim()) errors.body = 'Write the message.';
  else if (String(body).length > BODY_MAX) errors.body = `Keep the message under ${BODY_MAX} characters.`;
  return errors;
}

const failure = (e) => ({ code: e?.code || '', message: STOP_MESSAGES[e?.code] || e?.message || 'Unknown error' });

// A test copy to one address (normally an organizer's). Its unsubscribe link is a dummy.
export async function sendTest(env, { subject, body, to }) {
  if (!EMAIL_RE.test(String(to || ''))) return { ok: false, field: 'to', error: 'Enter the email address for the test.' };
  try {
    await env.NEWS_MAIL.send(message(env, { to, subject: `[Test] ${subject}`, body, unsubLink: `${origin(env)}/api/unsubscribe?test=1` }));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: failure(e).message };
  }
}

// ---- Mailings
export async function createMailing(env, { subject, body }, who) {
  const m = await env.DB.prepare('INSERT INTO mailings (created_by, subject, body) VALUES (?, ?, ?) RETURNING id')
    .bind(who, String(subject).trim(), String(body).trim())
    .first();
  await env.DB.prepare('INSERT INTO mailing_deliveries (mailing_id, subscriber_id, email) SELECT ?, id, email FROM subscribers WHERE unsubscribed_at IS NULL')
    .bind(m.id)
    .run();
  return m.id;
}

export async function listMailings(env) {
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.created_at, m.created_by, m.subject,
       COUNT(d.subscriber_id) AS total,
       SUM(d.status = 'sent') AS sent,
       SUM(d.status = 'failed') AS failed,
       SUM(d.status = 'skipped') AS skipped,
       SUM(d.status IN ('pending', 'sending')) AS waiting
     FROM mailings m LEFT JOIN mailing_deliveries d ON d.mailing_id = m.id
     GROUP BY m.id ORDER BY m.id DESC LIMIT 50`
  ).all();
  return results.map((r) => ({ ...r, sent: r.sent || 0, failed: r.failed || 0, skipped: r.skipped || 0, waiting: r.waiting || 0 }));
}

export async function mailingStatus(env, id) {
  return (await listMailings(env)).find((m) => m.id === id) || null;
}

// Sends the next batch of a mailing. Returns { done, stopped?, sent, failed } for this batch.
export async function sendBatch(env, id) {
  const mailing = await env.DB.prepare('SELECT id, subject, body FROM mailings WHERE id = ?').bind(id).first();
  if (!mailing) return null;
  // People who unsubscribed after the mailing was written don't get it.
  await env.DB.prepare(
    `UPDATE mailing_deliveries SET status = 'skipped' WHERE mailing_id = ? AND status = 'pending'
       AND subscriber_id IN (SELECT id FROM subscribers WHERE unsubscribed_at IS NOT NULL)`
  ).bind(id).run();
  // Claim a batch in one statement so two clicks can't send the same email twice.
  const { results: batch } = await env.DB.prepare(
    `UPDATE mailing_deliveries SET status = 'sending', claimed_at = datetime('now')
     WHERE mailing_id = ?1 AND subscriber_id IN (
       SELECT subscriber_id FROM mailing_deliveries
       WHERE mailing_id = ?1 AND (status = 'pending' OR (status = 'sending' AND claimed_at < ${STALE}))
       ORDER BY subscriber_id LIMIT ?2)
     RETURNING subscriber_id, email`
  ).bind(id, BATCH).all();

  let sent = 0;
  let failed = 0;
  let stopped = null;
  for (const [i, d] of batch.entries()) {
    try {
      await env.NEWS_MAIL.send(message(env, { to: d.email, subject: mailing.subject, body: mailing.body, unsubLink: await unsubscribeUrl(env, d.subscriber_id, d.email) }));
      await env.DB.prepare("UPDATE mailing_deliveries SET status = 'sent', sent_at = datetime('now'), error = NULL WHERE mailing_id = ? AND subscriber_id = ?").bind(id, d.subscriber_id).run();
      sent++;
    } catch (e) {
      const f = failure(e);
      if (STOP_CODES.has(f.code) || !f.code) {
        // Not this address's fault: put this one and the rest of the batch back, and stop.
        const rest = batch.slice(i).map((r) => r.subscriber_id);
        await env.DB.prepare(`UPDATE mailing_deliveries SET status = 'pending', claimed_at = NULL WHERE mailing_id = ? AND subscriber_id IN (${rest.map(() => '?').join(',')})`).bind(id, ...rest).run();
        stopped = f.message;
        break;
      }
      await env.DB.prepare("UPDATE mailing_deliveries SET status = 'failed', error = ? WHERE mailing_id = ? AND subscriber_id = ?").bind(`${f.code}: ${f.message}`.slice(0, 300), id, d.subscriber_id).run();
      failed++;
    }
  }
  const status = await mailingStatus(env, id);
  return { done: !stopped && status.waiting === 0, stopped, sent, failed, status };
}
