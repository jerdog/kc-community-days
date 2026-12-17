// /admin/submissions/: form submissions from D1 (sponsor inquiries, signups, feedback).
// Read-only except for marking sponsor inquiries as handled and emailing the signup list
// (worker/mailings.js), which has its own section after the signups.
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const announce = (msg, error = false) => {
  const el = $('#announce');
  el.textContent = msg;
  el.classList.toggle('is-error', error);
};

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/admin/api/${path}`, {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-admin': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ error: 'Unexpected response from the server.' }));
  if (res.status === 401) location.href = '/admin/sign-in/';
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

// D1 stores "YYYY-MM-DD HH:MM:SS" in UTC; show it in the organizer's time zone.
const when = (s) => {
  if (!s) return '';
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};
const mail = (e) => (e ? `<a href="mailto:${esc(e)}">${esc(e)}</a>` : '');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

let summary = null;
let feedbackYear = '';
const rows = {};

const KINDS = {
  'sponsor-inquiries': {
    title: 'Sponsor inquiries',
    label: 'Sponsor inquiries',
    head: ['Received', 'From', 'Company', 'Message', 'Status'],
    row: (r) => [
      `#${r.id}<br><span class="sub">${esc(when(r.created_at))}</span>`,
      `${esc(r.name)}<br>${mail(r.email)}${r.phone ? `<br>${esc(r.phone)}` : ''}`,
      esc(r.company),
      { long: true, html: esc(r.message || '') },
      r.handled_at
        ? `Handled by ${esc(r.handled_by)}<br><span class="sub">${esc(when(r.handled_at))}</span><br><button type="button" class="btn outline small" data-handled="${r.id}" data-value="false">Mark not handled<span class="visually-hidden"> inquiry #${r.id}</span></button>`
        : `<strong>Not handled</strong><br><button type="button" class="btn outline small" data-handled="${r.id}" data-value="true">Mark handled<span class="visually-hidden"> inquiry #${r.id}</span></button>`,
    ],
    rowClass: (r) => (r.handled_at ? 'is-handled' : ''),
    intro: () => `${plural(summary.counts['sponsor-inquiries'], 'inquiry', 'inquiries')}, ${summary.unhandled} not handled yet. Mark one handled once an organizer has replied, so nobody answers twice.`,
  },
  subscribers: {
    title: 'Stay informed signups',
    label: 'Signups',
    head: ['Signed up', 'Name', 'Email', 'Status'],
    row: (r) => [esc(when(r.created_at)), esc(r.name || ''), mail(r.email), r.unsubscribed_at ? `Unsubscribed<br><span class="sub">${esc(when(r.unsubscribed_at))}</span>` : 'Subscribed'],
    rowClass: (r) => (r.unsubscribed_at ? 'is-handled' : ''),
    intro: () => `${plural(summary.counts.subscribers - summary.unsubscribed, 'person', 'people')} on the list for event news${summary.unsubscribed ? `, plus ${summary.unsubscribed} who unsubscribed` : ''}. Email them from Email the signup list below.`,
  },
  feedback: {
    title: 'Feedback',
    label: 'Feedback',
    head: ['Sent', 'Year', 'From', 'Content rating', 'Enjoyed', 'Could improve', 'Groups they attend', 'OK to contact'],
    row: (r) => [
      esc(when(r.created_at)),
      esc(r.event_year),
      `${esc(r.name || 'Anonymous')}${r.email ? `<br>${mail(r.email)}` : ''}`,
      r.content_rating ? `${r.content_rating} out of 5` : '',
      { long: true, html: esc(r.enjoyed || '') },
      { long: true, html: esc(r.improve || '') },
      esc(r.groups || ''),
      r.contact_ok ? 'Yes' : 'No',
    ],
    intro: () => `${plural(summary.counts.feedback, 'response')} in all.`,
  },
};

function tableHtml(kind, data) {
  const k = KINDS[kind];
  if (!data.rows.length) return '<p>Nothing yet.</p>';
  const more = data.more ? `<p class="sub">Showing the newest ${data.limit}. Download the CSV for all of them.</p>` : '';
  return `${more}<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(k.label)}"><table class="subs">
    <thead><tr>${k.head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${data.rows.map((r) => `<tr class="${k.rowClass?.(r) || ''}">${k.row(r).map((c) => (typeof c === 'object' ? `<td class="long">${c.html}</td>` : `<td>${c}</td>`)).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

function sectionHtml(kind) {
  const k = KINDS[kind];
  const year = kind === 'feedback' && feedbackYear ? `?year=${feedbackYear}` : '';
  const filter = kind === 'feedback' && summary.feedbackYears.length > 1
    ? `<div class="field"><label for="feedback-year">Event year</label><select id="feedback-year">
        <option value="">All years</option>${summary.feedbackYears.map((y) => `<option value="${y}"${String(y) === feedbackYear ? ' selected' : ''}>${y}</option>`).join('')}
      </select></div>`
    : '';
  return `<section class="admin-sec" id="sub-${kind}" aria-labelledby="sub-${kind}-h">
    <h2 id="sub-${kind}-h">${esc(k.title)}</h2>
    <p>${esc(k.intro())}</p>
    <div class="subs-tools">${filter}<a class="btn outline small" href="/admin/api/submissions/${kind}.csv${year}" download>Download CSV<span class="visually-hidden"> of ${esc(k.title.toLowerCase())}${feedbackYear && kind === 'feedback' ? ` for ${feedbackYear}` : ''}</span></a></div>
    <div data-table="${kind}">${tableHtml(kind, rows[kind])}</div>
  </section>`;
}

async function loadKind(kind) {
  const year = kind === 'feedback' && feedbackYear ? `?year=${feedbackYear}` : '';
  rows[kind] = await call(`submissions/${kind}${year}`);
}

async function load(message) {
  summary = await call('submissions');
  $('#who').textContent = `Signed in as @${summary.user.login}`;
  await Promise.all(Object.keys(KINDS).map(loadKind));
  $('#submissions').innerHTML = Object.keys(KINDS).map(sectionHtml).join('');
  $('#sub-subscribers').insertAdjacentHTML('afterend', '<section class="admin-sec" id="sub-email" aria-labelledby="sub-email-h"><h2 id="sub-email-h">Email the signup list</h2><p>Loading…</p></section>');
  await loadMail().catch((e) => { $('#sub-email').innerHTML = `<h2 id="sub-email-h">Email the signup list</h2><p>Couldn’t load: ${esc(e.message)}</p>`; });
  if (message) announce(message);
}

function rerender(kind, focusSelector) {
  $(`#sub-${kind}`).outerHTML = sectionHtml(kind);
  if (focusSelector) $(focusSelector)?.focus();
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-handled]');
  if (!b) return;
  const id = b.dataset.handled;
  b.disabled = true;
  try {
    const r = await call(`submissions/sponsor-inquiries/${id}/handled`, { method: 'POST', body: { handled: b.dataset.value === 'true' } });
    summary = await call('submissions');
    await loadKind('sponsor-inquiries');
    rerender('sponsor-inquiries', `button[data-handled="${id}"]`);
    announce(r.message);
  } catch (err) {
    b.disabled = false;
    announce(err.message, true);
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.id !== 'feedback-year') return;
  feedbackYear = e.target.value;
  try {
    await loadKind('feedback');
    rerender('feedback', '#feedback-year');
    announce(`Showing ${plural(rows.feedback.rows.length, 'feedback response')}${feedbackYear ? ` for ${feedbackYear}` : ' from all years'}.`);
  } catch (err) {
    announce(err.message, true);
  }
});

// ---- Email the signup list
let mailState = null;
const fieldIds = { subject: 'mail-subject', body: 'mail-body', to: 'mail-to' };

function historyHtml() {
  if (!mailState.mailings.length) return '<p>No emails sent yet.</p>';
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Emails sent to the list"><table class="subs">
    <thead><tr><th scope="col">Written</th><th scope="col">Subject</th><th scope="col">Sent</th><th scope="col">Status</th></tr></thead>
    <tbody>${mailState.mailings.map((m) => `<tr>
      <td>#${m.id}<br><span class="sub">${esc(when(m.created_at))} by ${esc(m.created_by)}</span></td>
      <td>${esc(m.subject)}</td>
      <td>${m.sent} of ${m.total}${m.failed ? `<br>${m.failed} failed` : ''}${m.skipped ? `<br>${m.skipped} unsubscribed first` : ''}</td>
      <td>${m.waiting ? `<strong>${m.waiting} not sent yet</strong><br><button type="button" class="btn outline small" data-continue="${m.id}">Continue sending<span class="visually-hidden"> email #${m.id}</span></button>` : 'Done'}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function setupHtml() {
  return `<p><strong>Sending isn’t set up yet.</strong> The site sends through Cloudflare Email Service, which needs a one-time setup in Cloudflare (see “Emailing the signup list” in the README):</p>
    <ol>
      <li>Workers Paid plan on the Cloudflare account (the Free plan only sends to addresses you verify one by one).</li>
      <li>Onboard communitydays.info under <strong>Email Service → Email Sending</strong>.</li>
      <li>Turn on the <code>NEWS_MAIL</code> email binding in <code>wrangler.jsonc</code>, and add the <code>NEWS_FROM</code> variable (for example news@communitydays.info).</li>
    </ol>
    <p>Until then, <strong>Download CSV</strong> above gives you the list for any mailing tool.</p>`;
}

function mailHtml() {
  const head = '<h2 id="sub-email-h">Email the signup list</h2>';
  if (!mailState.ready) return `${head}${setupHtml()}<h3>Sent before</h3>${historyHtml()}`;
  const field = (id, label, input, help) => `<div class="field"><label for="${id}">${label}</label>${help ? `<p class="help" id="${id}-help">${help}</p>` : ''}${input}<p class="field-err" id="${id}-err" hidden></p></div>`;
  const desc = (id, help) => `aria-describedby="${help ? `${id}-help ` : ''}${id}-err"`;
  return `${head}
    <p>Write one plain-text email to everyone still on the list (${plural(mailState.active, 'person', 'people')}). It comes from ${esc(mailState.from)}. Each copy ends with a note on why they got it and their own unsubscribe link.</p>
    <form id="mail-form" class="stack" novalidate>
      ${field(fieldIds.subject, 'Subject (required)', `<input id="${fieldIds.subject}" name="subject" type="text" maxlength="150" required ${desc(fieldIds.subject)}>`)}
      ${field(fieldIds.body, 'Message (required)', `<textarea id="${fieldIds.body}" name="body" rows="12" required ${desc(fieldIds.body, true)}></textarea>`, 'Plain text. Paste links in full, like https://communitydays.info/attend/.')}
      <div class="subs-tools">
        ${field(fieldIds.to, 'Send a test to', `<input id="${fieldIds.to}" name="to" type="email" autocomplete="email" ${desc(fieldIds.to, true)}>`, 'Your own address. Test copies say [Test] in the subject.')}
        <button type="button" class="btn outline" data-mail="test">Send test</button>
      </div>
      <div class="subs-tools" id="mail-send">
        <button type="button" class="btn" data-mail="ask" ${mailState.active ? '' : 'disabled'}>Send to ${plural(mailState.active, 'person', 'people')}…</button>
      </div>
      <p class="form-status" id="mail-status" role="status" aria-live="polite"></p>
    </form>
    <h3>Sent before</h3>
    <div id="mail-history">${historyHtml()}</div>`;
}

async function loadMail() {
  mailState = await call('mailings');
  $('#sub-email').innerHTML = mailHtml();
}
async function refreshHistory() {
  mailState = { ...mailState, ...(await call('mailings')) };
  const h = $('#mail-history');
  if (h) h.innerHTML = historyHtml();
}

const mailStatus = (msg, error = false) => {
  const el = $('#mail-status');
  if (!el) return announce(msg, error);
  el.textContent = msg;
  if (error) el.dataset.state = 'error';
  else delete el.dataset.state;
};
function showErrors(errors = {}) {
  let first = null;
  for (const [key, id] of Object.entries(fieldIds)) {
    const input = $(`#${id}`);
    const err = $(`#${id}-err`);
    if (!input || !err) continue;
    const msg = errors[key];
    err.hidden = !msg;
    err.textContent = msg || '';
    if (msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    if (msg && !first) first = input;
  }
  first?.focus();
}
const draft = () => ({ subject: $(`#${fieldIds.subject}`).value, body: $(`#${fieldIds.body}`).value });
function localCheck(withTo) {
  const d = draft();
  const errors = {};
  if (!d.subject.trim()) errors.subject = 'Enter a subject.';
  if (!d.body.trim()) errors.body = 'Write the message.';
  if (withTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($(`#${fieldIds.to}`).value.trim())) errors.to = 'Enter the email address for the test.';
  showErrors(errors);
  return !Object.keys(errors).length;
}
async function mailCall(path, body) {
  const res = await fetch(`/admin/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin': '1' }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({ error: 'Unexpected response from the server.' }));
  if (res.status === 401) location.href = '/admin/sign-in/';
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed.');
    err.errors = data.errors;
    throw err;
  }
  return data;
}

const sendArea = (html) => { $('#mail-send').innerHTML = html; };
const askButton = () => `<button type="button" class="btn" data-mail="ask" ${mailState.active ? '' : 'disabled'}>Send to ${plural(mailState.active, 'person', 'people')}…</button>`;

// Sends batch after batch until the mailing is done or Cloudflare says stop.
async function sendAll(id) {
  let msg;
  let error = false;
  for (;;) {
    const r = await mailCall(`mailings/${id}/send`);
    const st = r.status;
    if (r.stopped) {
      msg = `Sent ${st.sent} of ${st.total}. Stopped: ${r.stopped}`;
      error = true;
    } else if (r.done) {
      msg = `Done. Sent ${st.sent} of ${st.total}${st.failed ? `; ${st.failed} failed (bad addresses)` : ''}.`;
    } else if (!r.sent && !r.failed) {
      msg = `Sent ${st.sent} of ${st.total}. The rest are being sent from another window; check back in a few minutes.`;
    }
    if (msg) break;
    mailStatus(`Sending… ${st.sent} of ${st.total} sent.`);
  }
  await refreshHistory().catch(() => {});
  mailStatus(msg, error);
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-mail], button[data-continue]');
  if (!b) return;
  const action = b.dataset.mail;
  try {
    if (action === 'test') {
      if (!localCheck(true)) return;
      b.disabled = true;
      mailStatus('Sending the test…');
      const r = await mailCall('mailings/test', { ...draft(), to: $(`#${fieldIds.to}`).value.trim() });
      showErrors();
      mailStatus(r.message);
      b.disabled = false;
    } else if (action === 'ask') {
      if (!localCheck(false)) return;
      sendArea(`<p><strong>Send “${esc(draft().subject.trim())}” to ${plural(mailState.active, 'person', 'people')} now?</strong> Sent emails can’t be taken back.</p>
        <button type="button" class="btn" data-mail="send">Yes, send it</button>
        <button type="button" class="btn outline" data-mail="cancel">Cancel</button>`);
      $('#mail-send button[data-mail="send"]').focus();
    } else if (action === 'cancel') {
      sendArea(askButton());
      $('#mail-send button').focus();
    } else if (action === 'send') {
      $('#mail-send').querySelectorAll('button').forEach((x) => (x.disabled = true));
      const r = await mailCall('mailings', { ...draft(), expect: mailState.active });
      showErrors();
      mailStatus(r.message);
      sendArea('');
      await sendAll(r.id);
      $(`#${fieldIds.subject}`).value = '';
      $(`#${fieldIds.body}`).value = '';
      sendArea(askButton());
    } else if (b.dataset.continue) {
      b.disabled = true;
      mailStatus('Sending…');
      await sendAll(Number(b.dataset.continue));
    }
  } catch (err) {
    b.disabled = false;
    if (action === 'send') sendArea(askButton());
    if (err.errors) showErrors(err.errors);
    mailStatus(err.message, true);
    if (/list changed/.test(err.message)) await refreshHistory().then(() => sendArea(askButton())).catch(() => {});
  }
});

load().catch((e) => {
  $('#submissions').innerHTML = '';
  announce(`Couldn’t load the submissions: ${e.message}`, true);
});
