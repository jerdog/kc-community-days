import { handleAdmin } from './admin/routes.js';
import { checkUnsubscribe, unsubscribe } from './mailings.js';

// Cloudflare Worker entry. Static pages are served from ./dist by the assets
// binding; only /api/* reaches this code (see run_worker_first in wrangler.jsonc).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 4000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = (title, inner, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)} · CommunityDays KC</title></head>` +
      `<body style="font:18px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;color:#16153f"><main>${inner}</main></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
  );

function htmlPage(message, referer) {
  let back = '/';
  try {
    if (referer) back = new URL(referer).pathname;
  } catch {}
  return page('Form sent', `<p role="status">${escapeHtml(message)}</p><p><a href="${escapeHtml(back)}">Go back</a></p>`);
}

// /api/unsubscribe?id=&t= from the link in every list email (worker/mailings.js).
// GET asks for a click, so link scanners in mail filters can't unsubscribe anyone;
// POST unsubscribes (the button on that page, and one-click List-Unsubscribe-Post).
async function handleUnsubscribe(request, env) {
  const url = new URL(request.url);
  const btn = 'font:inherit;font-weight:700;padding:10px 18px;min-height:44px;background:#303086;color:#fff;border:0;border-radius:4px;cursor:pointer';
  if (url.searchParams.get('test')) return page('Test email', '<h1>This was a test email</h1><p>The unsubscribe link only works in the real emails. Nothing changed.</p><p><a href="/">Go to the site</a></p>');
  const row = await checkUnsubscribe(env, url.searchParams.get('id'), url.searchParams.get('t'));
  if (!row) return page('Link not recognized', `<h1>That unsubscribe link didn't work</h1><p>It may have been cut off. Email <a href="mailto:communitydays@kcdc.info">communitydays@kcdc.info</a> and we'll take you off the list.</p>`, 400);
  if (request.method === 'POST') {
    await unsubscribe(env, row.id);
    return page('Unsubscribed', `<h1>You're unsubscribed</h1><p role="status">${escapeHtml(row.email)} won't get CommunityDays KC updates any more. Changed your mind? Sign up again at the bottom of <a href="/">any page</a>.</p>`);
  }
  if (row.unsubscribed_at) return page('Unsubscribed', `<h1>You're already unsubscribed</h1><p>${escapeHtml(row.email)} isn't on the list. <a href="/">Go to the site</a></p>`);
  return page('Unsubscribe', `<h1>Unsubscribe from CommunityDays KC updates?</h1><p>We'll stop emailing ${escapeHtml(row.email)} about the event.</p><form method="post"><button type="submit" style="${btn}">Unsubscribe</button></form><p><a href="/">Keep getting updates</a></p>`);
}

const clean = (v, max = MAX) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) return request.json();
  const data = {};
  for (const [k, v] of await request.formData()) data[k] = k in data ? [].concat(data[k], v) : v;
  return data;
}

// Optional email to organizers about each new sponsor inquiry, sent with Cloudflare Email
// Service. Off until the SPONSOR_ALERT send_email binding and the SPONSOR_ALERT_TO /
// SPONSOR_ALERT_FROM variables exist (see README, "Sponsor inquiry emails"). A failed
// email never fails the form: the inquiry is already saved and shows in the admin.
export async function sendSponsorAlert(env, inquiry) {
  const to = String(env.SPONSOR_ALERT_TO || '').split(/[\s,]+/).filter(Boolean);
  if (!env.SPONSOR_ALERT || !to.length || !env.SPONSOR_ALERT_FROM) return false;
  const admin = env.ADMIN_ORIGIN ? `${env.ADMIN_ORIGIN}/admin/submissions/#sub-sponsor-inquiries` : null;
  const lines = [
    `${inquiry.name} from ${inquiry.company} asked about sponsoring CommunityDays KC.`,
    '',
    `Name: ${inquiry.name}`,
    `Company: ${inquiry.company}`,
    `Email: ${inquiry.email}`,
    inquiry.phone ? `Phone: ${inquiry.phone}` : null,
    '',
    inquiry.message ? `Message:\n${inquiry.message}` : 'No message.',
    '',
    'Reply to this email to answer them directly.',
    admin ? `Mark it handled in the admin so nobody answers twice: ${admin}` : null,
  ].filter((l) => l !== null);
  await env.SPONSOR_ALERT.send({
    to,
    from: { email: env.SPONSOR_ALERT_FROM, name: 'CommunityDays KC site' },
    replyTo: { email: inquiry.email, name: inquiry.name },
    subject: `Sponsor inquiry: ${inquiry.company}`.replace(/[\r\n]+/g, ' ').slice(0, 150),
    text: lines.join('\n'),
  });
  return true;
}

const handlers = {
  // Stay Informed
  async subscribe(data, env) {
    const email = clean(data.email, 254);
    if (!EMAIL_RE.test(email)) return json({ error: 'Enter a valid email address.' }, 400);
    // Signing up again after unsubscribing puts you back on the list.
    await env.DB.prepare('INSERT INTO subscribers (name, email) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET unsubscribed_at = NULL')
      .bind(clean(data.name, 200) || null, email)
      .run();
    return json({ ok: true, message: "You're on the list. We'll email you with event news." });
  },

  // Sponsors page inquiry
  async 'sponsor-inquiry'(data, env, ctx) {
    const name = clean(data.name, 200);
    const email = clean(data.email, 254);
    const company = clean(data.company, 200);
    if (!name || !company || !EMAIL_RE.test(email)) {
      return json({ error: 'Name, company and a valid email are required.' }, 400);
    }
    const inquiry = { name, email, company, phone: clean(data.phone, 40) || null, message: clean(data.message) || null };
    await env.DB.prepare(
      'INSERT INTO sponsor_inquiries (name, email, company, phone, message) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(inquiry.name, inquiry.email, inquiry.company, inquiry.phone, inquiry.message)
      .run();
    const alert = sendSponsorAlert(env, inquiry).catch((err) => console.error('sponsor alert email failed', err?.code || '', err));
    if (ctx?.waitUntil) ctx.waitUntil(alert);
    return json({ ok: true, message: 'Thanks! An organizer will reach out with sponsorship details.' });
  },

  // Post-conference feedback
  async feedback(data, env) {
    const email = clean(data.email, 254);
    if (email && !EMAIL_RE.test(email)) return json({ error: 'That email address looks wrong.' }, 400);
    const rating = Number.parseInt(data.content_rating, 10);
    const groups = Array.isArray(data.groups) ? data.groups.map((g) => clean(g, 100)).join(', ') : clean(data.groups, 1000);
    await env.DB.prepare(
      `INSERT INTO feedback (event_year, name, email, content_rating, enjoyed, improve, groups, contact_ok)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        Number.parseInt(data.event_year, 10) || new Date().getFullYear(),
        clean(data.name, 200) || null,
        email || null,
        rating >= 1 && rating <= 5 ? rating : null,
        clean(data.enjoyed) || null,
        clean(data.improve) || null,
        groups || null,
        data.contact_ok === true || data.contact_ok === 'on' || data.contact_ok === 'yes' ? 1 : 0
      )
      .run();
    return json({ ok: true, message: 'Thank you for the feedback!' });
  },
};

export default {
  async fetch(request, env, ctx) {
    if (/^\/admin(\/|$)/.test(new URL(request.url).pathname)) return handleAdmin(request, env);
    const { pathname } = new URL(request.url);
    const name = pathname.replace(/^\/api\//, '').replace(/\/$/, '');
    if (name === 'unsubscribe' && ['GET', 'POST'].includes(request.method)) {
      try {
        return await handleUnsubscribe(request, env);
      } catch (err) {
        console.error('api/unsubscribe failed', err);
        return page('Something went wrong', '<h1>Something went wrong</h1><p>Please try the link again, or email <a href="mailto:communitydays@kcdc.info">communitydays@kcdc.info</a>.</p>', 500);
      }
    }
    const handler = handlers[name];

    if (!handler) return json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    let data;
    try {
      data = await readBody(request);
    } catch {
      return json({ error: 'Could not read the form submission.' }, 400);
    }
    // Honeypot: real people never fill the hidden "website" field.
    if (clean(data.website)) return json({ ok: true, message: 'Thanks!' });

    try {
      const res = await handler(data, env, ctx);
      // Plain HTML form posts (JavaScript off) get a readable page instead of JSON.
      if (!(request.headers.get('content-type') || '').includes('application/json')) {
        const body = await res.json();
        return htmlPage(body.message || body.error, request.headers.get('referer'));
      }
      return res;
    } catch (err) {
      console.error(`api/${name} failed`, err);
      return json({ error: 'Something went wrong saving that. Please try again or email communitydays@kcdc.info.' }, 500);
    }
  },
};
