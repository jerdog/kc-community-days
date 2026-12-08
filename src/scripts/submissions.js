// /admin/submissions/: form submissions from D1 (sponsor inquiries, signups, feedback).
// Read-only except for marking sponsor inquiries as handled.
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
    head: ['Signed up', 'Name', 'Email'],
    row: (r) => [esc(when(r.created_at)), esc(r.name || ''), mail(r.email)],
    intro: () => `${plural(summary.counts.subscribers, 'person', 'people')} asked for event news.`,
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

load().catch((e) => {
  $('#submissions').innerHTML = '';
  announce(`Couldn’t load the submissions: ${e.message}`, true);
});
