// Admin page: edits site.config.json (or the draft year, drafts/<year>/config.json) through the
// /admin/api endpoints in worker/admin/routes.js.
// The form is generated from SECTIONS below; every field has a visible label, optional help
// text, and an error message tied to it (aria-describedby / aria-invalid).
import { validateConfig, contrast, ratioText, ribbonText, FEATURES } from '../lib/config-schema.js';

// ---------------------------------------------------------------- field definitions
const f = (type, key, label, opts = {}) => ({ type, key, label, ...opts });
const featureOptions = [['', 'Always shown'], ...FEATURES.map((k) => [k, k])];

const SECTIONS = [
  {
    id: 'event', title: 'Event & venue', group: 'year', fields: [
      f('text', 'event.name', 'Event name'),
      f('text', 'event.tagline', 'Tagline', { help: 'Shown under the event name on the homepage.' }),
      f('textarea', 'event.description', 'Description', { help: 'Used on the About page and in search results.' }),
      f('number', 'event.year', 'Year', { min: 2000, max: 2100, lockedInDraft: true }),
      f('date', 'event.start', 'First day', { help: 'Leave empty until dates are set; the site says “dates coming soon”.' }),
      f('date', 'event.end', 'Last day'),
      f('text', 'event.timezone', 'Time zone', { help: 'For example America/Chicago.' }),
      f('text', 'event.venue.host', 'Venue host', { help: 'For example Lifted Logic.' }),
      f('text', 'event.venue.name', 'Building'),
      f('text', 'event.venue.street', 'Street address'),
      f('text', 'event.venue.city', 'City and state'),
      f('url', 'event.venue.mapUrl', 'Map link'),
    ],
  },
  {
    id: 'switches', title: 'What the site shows', group: 'year', fields: [
      f('bool', 'features.callForSpeakers', 'Call for speakers is open', { help: 'Shows a “Submit a talk” button in the homepage hero. Needs the call-for-speakers link.' }),
      f('bool', 'features.registration', 'Registration is open', { help: 'Shows ticket prices and “Get your badge”. Needs the ticket link and at least one ticket tier.' }),
      f('bool', 'features.program', 'Show the program', { help: 'Before talks are imported, the program says “coming soon”.' }),
      f('bool', 'features.speakers', 'Show speakers', { help: 'Before this year’s speakers are imported, last year’s are shown (labelled).' }),
      f('select', 'homepage.mode', 'Homepage mode', { options: [['auto', 'Automatic (switches after the last day)'], ['upcoming', 'Always “upcoming”'], ['past', 'Always “thanks for coming”']] }),
    ],
  },
  {
    id: 'links', title: 'Links', group: 'year', fields: [
      f('url', 'links.tickets', 'Ticket link', { help: 'Opens in a new tab from the ticket buttons.' }),
      f('url', 'links.callForSpeakers', 'Call-for-speakers link', { help: 'Your Sessionize call for speakers. Opens in a new tab.' }),
      f('url', 'links.prospectus', 'Sponsor prospectus', { help: 'A full link, or a path to a file on the site such as /files/prospectus.pdf.' }),
    ],
  },
  {
    id: 'tickets', title: 'Tickets', group: 'year', fields: [
      f('text', 'tickets.note', 'Ticket note', { help: 'For example “One badge covers both days and every room.”' }),
      f('list', 'tickets.tiers', 'Ticket tiers', {
        item: 'Tier', title: (t) => t.name || 'New tier', blank: () => ({ name: '', price: 0, until: null }),
        summary: (t) => `$${t.price ?? 0}${t.until ? `, on sale until ${t.until}` : ''}`,
        help: 'In order. The price shown is the first tier whose last day hasn’t passed.',
        fields: [f('text', 'name', 'Name'), f('number', 'price', 'Price (USD)', { min: 0 }), f('date', 'until', 'Last day on sale', { help: 'Leave empty on the last tier.' })],
      }),
    ],
  },
  { id: 'program', title: 'Program (Sessionize)', group: 'year', custom: 'program' },
  {
    id: 'lineup', title: 'Homepage community list', group: 'year', fields: [
      f('select', 'lineup.order', 'Order', { options: [['talks', 'Most talks first'], ['alphabetical', 'Alphabetical'], ['listed', 'As listed under Communities']] }),
      f('number', 'lineup.mobileCount', 'Communities shown on phones before “Show all”', { min: 1, max: 50 }),
      f('featured', 'lineup.featured', 'Always list first'),
    ],
  },
  {
    id: 'communities', title: 'Communities', group: 'year', count: (c) => `${(c.communities || []).filter((x) => x.show !== false).length} of ${(c.communities || []).length}`, fields: [
      f('list', 'communities', 'Communities', {
        item: 'Community', title: (c) => c.name || 'New community', blank: () => ({ name: '', slug: '', tag: '', color: '#303086', show: true }),
        ribbon: 'color', summary: (c) => (c.slug ? `/communities/${c.slug}/` : ''), rowCheck: { key: 'show', label: 'Show' },
        help: 'Tick Show as each community signs on for this year; unticked ones stay here for later. A community with talks in this year’s program is listed anyway. With none ticked, the site lists last year’s communities.',
        fields: [
          f('text', 'name', 'Name'),
          f('text', 'slug', 'Web address name', { help: 'Lowercase with dashes; the page is /communities/<this>/.' }),
          f('text', 'tag', 'Sessionize group', { help: 'Exactly as the “group” category is spelled in Sessionize.' }),
          f('color', 'color', 'Ribbon color', { textKey: 'text' }),
          f('text', 'fullName', 'Full name (optional)'),
          f('url', 'url', 'Website (optional)'),
          f('image', 'logo', 'Logo (optional)', { kind: 'community' }),
        ],
      }),
    ],
  },
  {
    id: 'sponsors', title: 'Sponsors', group: 'year', count: (c) => (c.sponsors || []).reduce((n, t) => n + (t.items?.length || 0), 0), fields: [
      f('list', 'sponsors', 'Sponsor tiers', {
        item: 'Tier', title: (t) => t.tier || 'New tier', blank: () => ({ tier: '', badge: '', ribbon: '#303086', items: [] }),
        ribbon: 'ribbon', summary: (t) => [t.badge, `${t.items?.length || 0} sponsor${t.items?.length === 1 ? '' : 's'}`, t.hero ? 'named in the homepage hero' : ''].filter(Boolean).join(' · '),
        help: 'Highest tier first.',
        fields: [
          f('text', 'tier', 'Tier name', { help: 'For example Gold.' }),
          f('text', 'badge', 'Badge label', { help: 'Shown on the badge strip, for example GOLD SPONSOR.' }),
          f('color', 'ribbon', 'Ribbon color', { textKey: 'text' }),
          f('bool', 'gold', 'Gold badge strip'),
          f('bool', 'hero', 'Show in the homepage hero (“Presented with support from”)'),
          f('list', 'items', 'Sponsors in this tier', {
            item: 'Sponsor', title: (s) => s.name || 'New sponsor', blank: () => ({ name: '', logo: '', url: '' }), summary: (s) => s.url || '',
            fields: [f('text', 'name', 'Name'), f('image', 'logo', 'Logo', { kind: 'sponsor', help: 'Dark artwork on a transparent or white background works best.' }), f('url', 'url', 'Website (optional)')],
          }),
        ],
      }),
    ],
  },
  {
    id: 'team', title: 'Organizers', group: 'site', shared: true, count: (c) => c.team?.length, fields: [
      f('list', 'team', 'Organizers', {
        item: 'Organizer', title: (p) => p.name || 'New organizer', blank: () => ({ name: '', role: '', photo: '' }), summary: (p) => p.role || '',
        fields: [f('text', 'name', 'Name'), f('text', 'role', 'Role'), f('image', 'photo', 'Photo', { kind: 'team' }), f('url', 'url', 'Profile link (optional)')],
      }),
    ],
  },
  {
    id: 'nav', title: 'Main menu', group: 'site', shared: true, fields: [
      f('list', 'nav', 'Menu links', {
        item: 'Link', title: (n) => n.label || 'New link', blank: () => ({ href: '/', label: '' }),
        summary: (n) => `${n.href || ''}${n.feature ? ` · hidden when ${n.feature} is off` : ''}`,
        fields: [f('text', 'label', 'Label'), f('text', 'href', 'Path', { help: 'For example /program/.' }), f('select', 'feature', 'Hide when this is turned off', { options: featureOptions })],
      }),
    ],
  },
  {
    id: 'contact', title: 'Contact emails', group: 'site', shared: true, fields: [
      f('email', 'links.contactEmail', 'Contact email', { help: 'Shown in the footer of every page.' }),
      f('email', 'links.conductEmail', 'Code of conduct email'),
    ],
  },
  { id: 'years', title: 'Years', group: 'tools', custom: 'years' },
  { id: 'backups', title: 'Backups', group: 'tools', custom: 'backups' },
];

// ---------------------------------------------------------------- state + helpers
let state = null; // response of GET /admin/api/state
let cfg = null; // config being edited
let editing = null; // null: the live year; a number: the draft year (drafts/<year>/)
let dirty = false;
let lastErrors = []; // validation errors still showing, so they survive moving between sections
const openItems = new Set(); // list items shown with their fields, by dotted path ("communities.3")
// Which admin page this is: 'settings' (one section per screen) or 'years' (years and backups).
const PAGE = document.getElementById('settings')?.dataset.page || 'settings';
// Sections and fields for the year being edited. Settings shared by every year (organizers,
// menu, contact emails) are only edited with the live year.
const visibleSections = () => SECTIONS.filter((sec) => !(editing && sec.shared) && (PAGE === 'years' ? sec.group === 'tools' : sec.group !== 'tools'));
const visibleFields = (fields) => fields.filter((fd) => !(editing && fd.shared));
// The section on screen: the one named in the address (#sponsors), else the first.
const currentSection = () => visibleSections().find((sec) => sec.id === location.hash.slice(1)) || visibleSections()[0];
// The section a config path belongs to, for errors and links.
const sectionOf = (path) => SECTIONS.find((sec) => sec.group !== 'tools' && (sec.custom === 'program' ? path.startsWith('sessionize.') : sec.fields.some((fd) => path === fd.key || path.startsWith(`${fd.key}.`))));
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const idOf = (path) => `f-${path.replace(/[^a-zA-Z0-9]+/g, '-')}`;
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function set(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}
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
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { errors: data.errors, status: res.status });
  return data;
}

// ---------------------------------------------------------------- rendering
function fieldHtml(fd, path, value, level = 2) {
  const id = idOf(path);
  const help = fd.help ? `<p class="help" id="${id}-help">${esc(fd.help)}</p>` : '';
  const desc = `${fd.help ? `${id}-help ` : ''}${id}-err`;
  const err = `<p class="field-err" id="${id}-err" hidden></p>`;
  const common = `id="${id}" data-path="${esc(path)}" data-type="${fd.type}" aria-describedby="${desc}"${editing && fd.lockedInDraft ? ' readonly' : ''}`;
  switch (fd.type) {
    case 'bool':
      return `<div class="field check"><input type="checkbox" ${common} ${value ? 'checked' : ''}><label for="${id}">${esc(fd.label)}</label>${help}${err}</div>`;
    case 'textarea':
      return `<div class="field"><label for="${id}">${esc(fd.label)}</label>${help}<textarea ${common} rows="3">${esc(value)}</textarea>${err}</div>`;
    case 'select':
      return `<div class="field"><label for="${id}">${esc(fd.label)}</label>${help}<select ${common}>${fd.options.map(([v, l]) => `<option value="${esc(v)}" ${String(value ?? '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${err}</div>`;
    case 'color': {
      const ok = /^#[0-9a-f]{6}$/i.test(value || '');
      const tpath = fd.textKey ? path.split('.').slice(0, -1).concat(fd.textKey).join('.') : '';
      const dark = tpath && get(cfg, tpath) === 'dark';
      // The dark-text box only appears once white text fails (or it is already on).
      const offer = tpath && (dark || (ok && contrast(value) < 4.5));
      const st = colorState(ok ? value : '', dark);
      return `<div class="field color"><label for="${id}">${esc(fd.label)}</label>${help}
        <div class="color-row"><input type="color" value="${ok ? value : '#303086'}" data-mirror="${id}" aria-label="${esc(fd.label)} picker">
        <input type="text" ${common} value="${esc(value)}" spellcheck="false" autocomplete="off" inputmode="text" pattern="#[0-9a-fA-F]{6}">
        <span class="ribbon-preview" style="--c:${ok ? value : '#303086'};--ct:${dark ? 'var(--ink)' : 'var(--white)'}">Ribbon text</span>
        <span class="ratio ${st.cls}" id="${id}-ratio" aria-live="polite">${ok ? st.text : ''}</span></div>
        ${tpath ? `<div class="check dark-text"${offer ? '' : ' hidden'}><input type="checkbox" id="${idOf(tpath)}" data-path="${esc(tpath)}" data-type="ribbontext" data-color="${id}" ${dark ? 'checked' : ''} aria-describedby="${id}-ratio"><label for="${idOf(tpath)}">Use dark text on this ribbon</label></div>` : ''}${err}</div>`;
    }
    case 'image':
      return `<div class="field"><label for="${id}">${esc(fd.label)}</label>${help}
        <div class="image-row"><input type="text" ${common} value="${esc(value)}" placeholder="/images/…" spellcheck="false">
        <label class="btn outline small upload">Upload<span class="visually-hidden"> ${esc(fd.label)}</span><input type="file" accept="image/png,image/jpeg,image/webp" data-upload="${id}" data-kind="${fd.kind}" class="visually-hidden"></label></div>${err}</div>`;
    case 'featured': {
      const chosen = new Set(value || []);
      return `<fieldset class="field" id="${id}" tabindex="-1" data-path="${esc(path)}" data-type="featured" aria-describedby="${id}-err"><legend>${esc(fd.label)}</legend>
        <p class="help">These communities are listed first, in the order ticked. Leave all unticked to use the order above.</p>
        <div class="checks">${(cfg.communities || []).map((c) => `<label><input type="checkbox" value="${esc(c.slug)}" ${chosen.has(c.slug) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>${err}</fieldset>`;
    }
    case 'list':
      return listHtml(fd, path, value || [], level);
    default: {
      const t = { number: 'number', date: 'date', url: 'url', email: 'email' }[fd.type] || 'text';
      const extra = fd.type === 'number' ? `min="${fd.min ?? ''}" max="${fd.max ?? ''}" step="1"` : fd.type === 'email' ? 'autocomplete="email"' : fd.type === 'url' ? 'spellcheck="false" placeholder="https://…"' : '';
      return `<div class="field"><label for="${id}">${esc(fd.label)}</label>${help}<input type="${t}" ${common} value="${esc(value)}" ${extra}>${err}</div>`;
    }
  }
}

// A list shows one compact row per item; Edit opens that item's fields in place.
function listHtml(fd, path, items, level = 2) {
  const id = idOf(path);
  const hn = `h${Math.min(level, 6)}`;
  return `<fieldset class="list" id="${id}" tabindex="-1" data-list="${esc(path)}" aria-describedby="${id}-err"><legend>${esc(fd.label)}</legend>
    ${fd.help ? `<p class="help">${esc(fd.help)}</p>` : ''}<p class="field-err" id="${id}-err" hidden></p>
    <ol class="items">${items.map((item, i) => {
      const key = `${path}.${i}`;
      const open = openItems.has(key);
      const title = esc(fd.title(item));
      const color = fd.ribbon && item[fd.ribbon];
      const ribbon = /^#[0-9a-f]{6}$/i.test(color || '') && contrast(color, ribbonText(item.text)) >= 4.5;
      const sum = fd.summary?.(item);
      return `<li class="item${open ? ' is-open' : ''}">
      <div class="item-row">
        <${hn} class="item-h" id="${id}-${i}-h" tabindex="-1"><span class="visually-hidden">${esc(fd.item)} ${i + 1}: </span>${ribbon ? `<span class="item-rib" style="--c:${color};--ct:${item.text === 'dark' ? 'var(--ink)' : 'var(--white)'}">${title}</span>` : title}</${hn}>
        ${sum ? `<span class="item-sum">${esc(sum)}</span>` : ''}
        ${fd.rowCheck ? `<span class="row-check"><input type="checkbox" id="${id}-${i}-${fd.rowCheck.key}" data-path="${esc(key)}.${fd.rowCheck.key}" data-type="bool" ${item[fd.rowCheck.key] !== false ? 'checked' : ''}><label for="${id}-${i}-${fd.rowCheck.key}">${esc(fd.rowCheck.label)}<span class="visually-hidden"> ${title}</span></label></span>` : ''}
        <button type="button" class="btn outline small" id="${id}-${i}-t" data-toggle="${esc(key)}" aria-expanded="${open}"${open ? ` aria-controls="${id}-${i}-body"` : ''}>${open ? 'Close' : 'Edit'}<span class="visually-hidden"> ${title}</span></button>
      </div>
      ${open ? `<div class="item-body" id="${id}-${i}-body">
        ${fd.fields.map((sub) => fieldHtml(sub, `${key}.${sub.key}`, item[sub.key], level + 1)).join('')}
        <div class="item-actions">
          <button type="button" class="btn outline small" data-move="${esc(path)}" data-i="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>Move up<span class="visually-hidden"> ${title}</span></button>
          <button type="button" class="btn outline small" data-move="${esc(path)}" data-i="${i}" data-dir="1" ${i === items.length - 1 ? 'disabled' : ''}>Move down<span class="visually-hidden"> ${title}</span></button>
          <button type="button" class="btn outline small danger" data-remove="${esc(path)}" data-i="${i}">Remove<span class="visually-hidden"> ${title}</span></button>
        </div>
      </div>` : ''}</li>`;
    }).join('')}</ol>
    <p><button type="button" class="btn outline small" data-add="${esc(path)}">Add ${esc(fd.item.toLowerCase())}</button></p></fieldset>`;
}

// On the settings page a section is the whole screen (its title is the page's h1);
// on the years page sections stack, each with its own h2.
function sectionHtml(sec) {
  let inner;
  if (sec.custom === 'program') inner = programHtml() + saveBar();
  else if (sec.custom === 'years') inner = yearsHtml();
  else if (sec.custom === 'backups') inner = backupsHtml();
  else inner = visibleFields(sec.fields).map((fd) => fieldHtml(fd, fd.key, get(cfg, fd.key))).join('') + saveBar();
  if (PAGE === 'years') return `<section class="admin-sec" id="sec-${sec.id}" aria-labelledby="sec-${sec.id}-h"><h2 id="sec-${sec.id}-h">${esc(sec.title)}</h2>${inner}</section>`;
  return `<section class="admin-sec" id="sec-${sec.id}" aria-labelledby="page-h">${inner}</section>`;
}

const saveBar = () => `<div class="save-bar"><p class="save-state" id="save-state">${dirty ? 'You have unsaved changes.' : 'No unsaved changes.'}</p>
  <button type="submit" class="btn">${editing ? `Save to the ${editing} draft` : 'Save to draft'}</button></div>`;

function programHtml() {
  const p = editing ? state.nextYear.program : state.program;
  const status = p?.eventId
    ? `Imported from Sessionize event <code>${esc(p.eventId)}</code>: ${p.speakers} speakers, ${p.sessions} sessions${p.importedAt ? `, on ${new Date(p.importedAt).toLocaleString()}` : ''}.`
    : `No program imported for ${editing ? `the ${editing} draft` : 'this year'} yet.`;
  return `<p>${status}</p>
    ${fieldHtml(f('text', 'sessionize.eventId', 'Sessionize event ID', { help: 'From Sessionize → API / Embed. Letters and numbers, like 295atto3. Set it once talks are selected.' }), 'sessionize.eventId', cfg.sessionize?.eventId)}
    <p class="btn-row"><button type="button" class="btn" id="import">Import from Sessionize</button></p>
    <p class="help">Importing replaces this year’s speakers and sessions in the draft. Saves any change to the event ID too.</p>`;
}

const newTab = (href, label, kind = 'btn') => `<a class="${kind === 'btn' ? 'btn outline' : 'nt-link'}" href="${esc(href)}" target="_blank" rel="noopener">${label}<span aria-hidden="true" class="nt">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a>`;

function yearsHtml() {
  const y = state.config.event.year;
  const next = state.nextYear;
  const archived = state.archives.length
    ? ` Archived: ${state.archives.map((a) => `<a href="/${a}/" target="_blank" rel="noopener">${a}<span class="visually-hidden"> (opens in a new tab)</span></a>`).join(', ')}.`
    : ' No archived years yet.';
  const head = `<p>Live year: <strong>${y}</strong>.${archived}</p>`;
  if (!next) {
    return `${head}
    <h3>Start next year as a draft</h3>
    <p>Sets up the new year next to ${y} without changing the live site. You can work on it for as long as you like, preview it, and keep editing ${y} in the meantime. It starts with call for speakers and registration off, no Sessionize event, sponsor lists emptied (tiers kept) and ticket deadlines moved forward a year. Communities carry over.</p>
    <div class="inline-fields">
      ${fieldHtml(f('number', 'ny.year', 'New year', { min: y + 1, max: 2100 }), 'ny.year', y + 1)}
      ${fieldHtml(f('date', 'ny.start', 'First day (optional)'), 'ny.start', '')}
      ${fieldHtml(f('date', 'ny.end', 'Last day (optional)'), 'ny.end', '')}
    </div>
    <p class="btn-row"><button type="button" class="btn" id="next-year">Start the new year as a draft</button></p>
    <div id="ny-confirm" class="confirm" hidden></div>`;
  }
  const n = next.config.event;
  const dates = n.start ? `${n.start} to ${n.end}` : 'dates not set yet';
  return `${head}
    <h3>${next.year} draft</h3>
    <p><strong>${next.year}</strong> is being drafted (${esc(dates)}). It isn’t on the live site. To edit it, choose ${next.year} under “Working on” in <a href="/admin/">Site settings</a>.</p>
    <p>The ${next.year} preview shows the whole site as it will look after switching over, with ${y} already archived at <code>/${y}/</code>. It includes unpublished changes and rebuilds on its own about 2 minutes after each change to the ${next.year} draft and after each update to the site’s code. If it looks out of date (missing a recent change), press Rebuild preview and wait 2 minutes.</p>
    <p class="btn-row">${next.previewUrl ? newTab(next.previewUrl, `Open the ${next.year} preview`) : ''}<button type="button" class="btn outline" id="rebuild-preview">Rebuild preview</button></p>
    <h3>Switch over to ${next.year}</h3>
    <p>First saves a backup (in the database, and downloaded to your computer). Then, in the draft, archives ${y} at <code>/${y}/</code> and makes ${next.year} the live year. Nothing changes on the live site until you publish.</p>
    <p class="btn-row"><button type="button" class="btn" id="switch-year">Switch over to ${next.year}</button><button type="button" class="btn outline danger" id="delete-next-year">Delete the ${next.year} draft</button></p>
    <div id="ny-confirm" class="confirm" hidden></div>`;
}

function yearSwitchHtml() {
  const next = state.nextYear;
  if (!next) return '';
  const opt = (value, label, sub) => `<label class="year-opt"><input type="radio" name="editing" value="${value}" ${String(editing ?? '') === value ? 'checked' : ''}> <span><strong>${label}</strong> <span class="sub">${sub}</span></span></label>`;
  const link = editing
    ? `${next.previewUrl ? `<p class="year-link">${newTab(next.previewUrl, `Open the ${editing} preview`, 'link')}</p>` : ''}
      <p class="year-help sub">The preview shows the whole site as it will look after switching over to ${editing}. It rebuilds on its own about 2 minutes after each save here and after each update to the site’s code. If it looks out of date, rebuild it now and wait 2 minutes.</p>
      <p class="btn-row"><button type="button" class="btn outline small" id="rebuild-preview">Rebuild preview</button></p>`
    : `<p class="year-link">${newTab('/', 'Open the live site', 'link')}</p>`;
  return `<fieldset class="year-switch"><legend>Working on</legend>
    ${opt('', String(state.config.event.year), 'live site')}
    ${opt(String(next.year), String(next.year), 'draft, not live yet')}
    ${link}
  </fieldset>
  ${editing ? `<p class="draft-year-note">You’re editing the <strong>${editing} draft</strong>. Organizers, the main menu and contact emails are shared by every year; edit them under ${state.config.event.year}.</p>` : ''}`;
}

function backupsHtml() {
  const rows = state.backups;
  const list = rows === null
    ? `<p class="warn">Backups aren’t available right now (the database couldn’t be reached).</p>`
    : rows.length === 0
      ? '<p>No backups yet.</p>'
      : `<div class="table-wrap" tabindex="0" role="region" aria-label="Saved backups"><table class="backups">
          <thead><tr><th scope="col">Saved</th><th scope="col">By</th><th scope="col">Why</th><th scope="col">Contents</th><th scope="col">Actions</th></tr></thead>
          <tbody>${rows.map((b) => `<tr>
            <td>#${b.id}<br><span class="sub">${esc(new Date(b.created_at).toLocaleString())}</span></td>
            <td>${esc(b.created_by)}</td><td>${esc(b.reason)}</td><td>${esc(b.summary || '')}</td>
            <td class="btn-row"><a class="btn outline small" href="/admin/api/backups/${b.id}/download" download>Download<span class="visually-hidden"> backup #${b.id}</span></a>
              <button type="button" class="btn outline small" data-restore-id="${b.id}">Restore to draft<span class="visually-hidden"> backup #${b.id}</span></button></td>
          </tr>`).join('')}</tbody></table></div>`;
  return `<p>A backup holds the site settings, this year’s Sessionize program and every archived year. Backups are kept in the database (the newest 50) and can be downloaded as JSON. A backup is saved automatically before starting a new year and before every restore.</p>
    <p class="btn-row"><button type="button" class="btn" id="backup-now">Back up now</button></p>
    ${list}
    <div id="restore-confirm" class="confirm" hidden></div>
    <h3>Restore from a file</h3>
    <p class="help">A backup JSON downloaded here, or made with <code>npm run backup</code>. Restoring goes to the draft, so you can check the preview before publishing.</p>
    <div class="image-row"><label class="btn outline small upload">Choose backup file<input type="file" accept="application/json,.json" id="restore-file" class="visually-hidden"></label><span id="restore-file-name" class="sub"></span></div>`;
}

const download = (url) => {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
};

function draftHtml() {
  const d = state.draft;
  if (!d.exists || !d.ahead) {
    return `<div class="in"><p><strong>Everything is published.</strong> Changes you save go to a draft with its own preview before anything goes live.</p></div>`;
  }
  // Changes only to the draft year (drafts/<year>/) don't change the live site when published.
  const draftYears = [...new Set((d.files || []).map((f) => f.match(/^drafts\/(\d{4})\//)?.[1]))];
  const onlyDraftYear = d.files?.length && !draftYears.includes(undefined) ? draftYears[0] : null;
  const touchesDraftYear = draftYears.some(Boolean) ? draftYears.find(Boolean) : null;
  const preview = d.previewUrl ? `<a class="btn outline small" href="${esc(d.previewUrl)}" target="_blank" rel="noopener">Open preview<span aria-hidden="true" class="nt">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a>` : '';
  return `<div class="in draft-in">
    <div class="draft-text"><p><strong>${d.ahead} unpublished change${d.ahead === 1 ? '' : 's'} in the draft.</strong> The preview rebuilds about 2 minutes after each save.</p>
    <ul class="draft-commits">${d.commits.map((c) => `<li>${esc(c.message)}${c.author ? ` <span class="sub">(@${esc(c.author)})</span>` : ''}</li>`).join('')}</ul>
    ${onlyDraftYear ? `<p>These changes are all to the ${onlyDraftYear} draft. Publishing saves them for good; the live site keeps showing ${state.config.event.year} until you switch over.</p>`
      : touchesDraftYear ? `<p>This includes changes to the ${touchesDraftYear} draft, which stays off the live site until you switch over.</p>` : ''}
    ${d.behind ? `<p class="warn">The live site has changed since this draft started; publishing will combine both.</p>` : ''}</div>
    <p class="btn-row">${onlyDraftYear ? (state.nextYear?.previewUrl ? newTab(state.nextYear.previewUrl, `Open the ${onlyDraftYear} preview`).replace('btn outline', 'btn outline small') : '') : preview}<button type="button" class="btn gold small" id="publish" data-draft-year="${onlyDraftYear || ''}">${onlyDraftYear ? `Publish the ${onlyDraftYear} draft` : 'Publish to the live site'}</button><button type="button" class="btn outline small danger" id="discard">Discard draft</button></p>
    <div id="draft-confirm" class="confirm" hidden></div></div>`;
}

function sideHtml() {
  const cur = currentSection();
  const link = (sec) => {
    const n = sec.count?.(cfg);
    const errs = lastErrors.some((e) => sectionOf(e.path) === sec);
    return `<li><a href="#${sec.id}"${sec === cur ? ' aria-current="page"' : ''}><span>${esc(sec.title)}${errs ? ' <span class="side-err">(needs fixing)</span>' : ''}</span>${n != null ? `<span class="side-count">${n}</span>` : ''}</a></li>`;
  };
  const group = (g, label) => {
    const secs = visibleSections().filter((sec) => sec.group === g);
    return secs.length ? `<p class="side-grp" id="side-${g}">${label}</p><ul aria-labelledby="side-${g}">${secs.map(link).join('')}</ul>` : '';
  };
  return group('year', editing ? `${editing} draft` : `This year (${state.config.event.year})`) + group('site', 'Whole site');
}

function render() {
  $('#who').textContent = `Signed in as @${state.user.login}`;
  $('#draft').innerHTML = draftHtml();
  if (PAGE === 'years') {
    $('#settings').innerHTML = visibleSections().map(sectionHtml).join('');
  } else {
    const sec = currentSection();
    $('#year-switch').innerHTML = yearSwitchHtml();
    $('#side').innerHTML = sideHtml();
    $('#page-h').textContent = sec.title;
    document.title = `${sec.title} · Site settings · CommunityDays KC admin`;
    $('#settings').innerHTML = sectionHtml(sec);
  }
  applyErrors();
}

// Re-render the current section in place and move focus somewhere sensible.
function rerenderList(path, focusId) {
  if (PAGE === 'years') render();
  else {
    $('#settings').innerHTML = sectionHtml(currentSection());
    $('#side').innerHTML = sideHtml(); // counts may have changed
    applyErrors();
  }
  const target = focusId && document.getElementById(focusId);
  if (target) target.focus();
}

function setDirty() {
  dirty = true;
  const el = $('#save-state');
  if (el && el.textContent !== 'You have unsaved changes.') el.textContent = 'You have unsaved changes.';
}

// ---------------------------------------------------------------- reading inputs
function readInput(el) {
  const { path, type } = el.dataset;
  if (!path || path.startsWith('ny.')) return;
  let v;
  if (type === 'ribbontext') {
    const parent = get(cfg, path.split('.').slice(0, -1).join('.'));
    if (el.checked) parent.text = 'dark';
    else delete parent.text;
    setDirty();
    return;
  }
  if (type === 'bool') v = el.checked;
  else if (type === 'number') v = el.value === '' ? null : Number(el.value);
  else if (type === 'date') v = el.value || null;
  else v = el.value.trim() === '' ? (['url', 'image'].includes(type) || /\.(url|fullName|feature|until)$/.test(path) || path.startsWith('links.') || path === 'sessionize.eventId' ? null : '') : el.value;
  if (v === null && /\.(url|fullName|feature)$/.test(path)) {
    // optional keys: remove instead of storing null
    const parent = get(cfg, path.split('.').slice(0, -1).join('.'));
    if (parent) delete parent[path.split('.').at(-1)];
  } else set(cfg, path, v);
  setDirty();
}

function clearErrors() {
  lastErrors = [];
  document.querySelectorAll('[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
  document.querySelectorAll('.field-err').forEach((el) => { el.hidden = true; el.textContent = ''; });
  $('#error-summary').hidden = true;
  document.querySelectorAll('.side-err').forEach((el) => el.remove());
}

// The element an error belongs to: its field if it's on screen, else the nearest list.
function errorTarget(errPath) {
  let path = errPath;
  let el = document.getElementById(idOf(path));
  while (!el && path.includes('.')) {
    path = path.split('.').slice(0, -1).join('.');
    el = document.getElementById(idOf(path));
  }
  return el;
}

// Mark the fields on screen that have an error (called after every render).
function applyErrors() {
  for (const e of lastErrors) {
    const el = errorTarget(e.path);
    const errEl = el && document.getElementById(`${el.id}-err`);
    if (errEl) {
      errEl.textContent = e.message;
      errEl.hidden = false;
      el.setAttribute('aria-invalid', 'true');
    }
  }
}

function showErrors(errors, heading) {
  clearErrors();
  lastErrors = errors;
  // Open every list item that holds an error, so its field can be marked.
  for (const e of errors) {
    const parts = e.path.split('.');
    parts.forEach((part, i) => { if (/^\d+$/.test(part)) openItems.add(parts.slice(0, i + 1).join('.')); });
  }
  // Show the section with the first error, then list them all; each links to its field.
  const first = PAGE === 'settings' && errors.map((e) => sectionOf(e.path)).find(Boolean);
  if (first && first !== currentSection() && visibleSections().includes(first)) history.replaceState(null, '', `#${first.id}`);
  render();
  const items = errors.map((e) => {
    const sec = PAGE === 'settings' && sectionOf(e.path);
    const label = `${sec && sec !== currentSection() ? `${sec.title}: ` : ''}${e.path}: ${e.message}`;
    return `<li>${sec || errorTarget(e.path) ? `<a href="#${sec ? sec.id : errorTarget(e.path).id}" data-err-path="${esc(e.path)}">${esc(label)}</a>` : esc(label)}</li>`;
  });
  const box = $('#error-summary');
  box.innerHTML = `<h2>${esc(heading)}</h2><ul>${items.join('')}</ul>`;
  box.hidden = false;
  box.focus();
}

// Error summary links: go to the error's section, then to its field.
document.addEventListener('click', (e) => {
  const a = e.target.closest('#error-summary a[data-err-path]');
  if (!a) return;
  e.preventDefault();
  const sec = PAGE === 'settings' && sectionOf(a.dataset.errPath);
  if (sec && sec !== currentSection()) {
    history.pushState(null, '', `#${sec.id}`);
    render();
  }
  errorTarget(a.dataset.errPath)?.focus();
});

// ---------------------------------------------------------------- actions
async function load(message) {
  state = await call('state');
  if (!state.nextYear || state.nextYear.year !== editing) editing = null;
  cfg = structuredClone(editing ? state.nextYear.config : state.config);
  dirty = false;
  render();
  if (message) announce(message);
}

async function save() {
  const errors = validateConfig(cfg);
  if (errors.length) return showErrors(errors, `${errors.length} setting${errors.length === 1 ? '' : 's'} need${errors.length === 1 ? 's' : ''} fixing before saving`);
  clearErrors();
  announce('Saving…');
  try {
    const r = await call('config', { method: 'PUT', body: { config: cfg, head: state.head, year: editing } });
    await load(r.message);
  } catch (e) {
    if (e.errors) showErrors(e.errors, e.message);
    else announce(e.message, true);
  }
}

function confirmBox(boxId, text, yesLabel, onYes) {
  const box = document.getElementById(boxId);
  box.innerHTML = `<p>${esc(text)}</p><p class="btn-row"><button type="button" class="btn" data-yes>${esc(yesLabel)}</button><button type="button" class="btn outline" data-no>Cancel</button></p>`;
  box.hidden = false;
  box.querySelector('[data-yes]').focus();
  box.querySelector('[data-yes]').onclick = async () => { box.hidden = true; await onYes(); };
  box.querySelector('[data-no]').onclick = () => { box.hidden = true; box.previousElementSibling?.querySelector('button')?.focus(); };
}

async function action(path, body, busy) {
  if (dirty && !['config'].includes(path)) {
    announce('You have unsaved changes. Save them to the draft first, or reload the page to drop them.', true);
    return;
  }
  announce(busy);
  try {
    const r = await call(path, { method: 'POST', body: { head: state.head, ...body } });
    if (r.backup?.download) download(r.backup.download);
    await load(r.backup?.download ? `${r.message} The backup is downloading.` : r.message);
    return r;
  } catch (e) {
    if (e.errors) showErrors(e.errors, e.message);
    else announce(e.message, true);
  }
}

async function upload(input) {
  const file = input.files[0];
  if (!file) return;
  const target = document.getElementById(input.dataset.upload);
  if (file.size > 1.5 * 1024 * 1024) return announce('Images must be smaller than 1.5 MB.', true);
  const data = await new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.readAsDataURL(file);
  });
  announce('Uploading…');
  try {
    const name = file.name.replace(/\.[^.]+$/, '');
    const r = await call('upload', { method: 'POST', body: { kind: input.dataset.kind, name, type: file.type, data, head: state.head } });
    state.head = r.head;
    target.value = r.path;
    readInput(target);
    announce(`${r.message} (${r.path})`);
    target.focus();
  } catch (e) {
    announce(e.message, true);
  }
}

async function importSessionize() {
  const eventId = (get(cfg, 'sessionize.eventId') || '').trim();
  if (!eventId) return showErrors([{ path: 'sessionize.eventId', message: 'Enter the Sessionize event ID first.' }], 'Can’t import yet');
  if (dirty) return announce('Save your other changes to the draft first, then import.', true);
  const btn = $('#import');
  btn.disabled = true;
  try {
    announce('Fetching sessions from Sessionize…');
    const { overview } = await call('import/overview', { method: 'POST', body: { eventId } });
    const ids = overview.speakers.map((s) => s.id);
    const bios = {};
    for (let i = 0; i < ids.length; i += 40) {
      announce(`Fetching speaker bios ${Math.min(i + 40, ids.length)} of ${ids.length}…`);
      Object.assign(bios, (await call('import/bios', { method: 'POST', body: { eventId, ids: ids.slice(i, i + 40) } })).bios);
    }
    announce('Saving the program to the draft…');
    const r = await call('import/save', { method: 'POST', body: { eventId, overview, bios, head: state.head, year: editing } });
    await load(r.message);
  } catch (e) {
    announce(e.message, true);
  } finally {
    if (document.body.contains(btn)) btn.disabled = false;
  }
}

// ---------------------------------------------------------------- events
const form = $('#settings');
form.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.mirror) {
    const text = document.getElementById(el.dataset.mirror);
    text.value = el.value;
    readInput(text);
    updateColor(text);
    return;
  }
  if (el.closest('[data-type="featured"]')) {
    const fs = el.closest('[data-type="featured"]');
    const order = get(cfg, fs.dataset.path) || [];
    const next = el.checked ? [...order.filter((s) => s !== el.value), el.value] : order.filter((s) => s !== el.value);
    set(cfg, fs.dataset.path, next);
    setDirty();
    return;
  }
  if (el.dataset.path) {
    readInput(el);
    if (el.dataset.type === 'color') updateColor(el);
    if (el.dataset.type === 'ribbontext') updateColor(document.getElementById(el.dataset.color));
  }
});
function colorState(v, dark) {
  if (!v) return { cls: 'fail', text: 'Use a color like #b3261e' };
  const ratio = contrast(v, ribbonText(dark ? 'dark' : 'white'));
  const pass = ratio >= 4.5;
  const why = dark ? 'too dark for dark text, needs 4.5:1' : 'too light for white text, needs 4.5:1';
  return { cls: pass ? 'pass' : 'fail', text: `${ratioText(ratio)} ${pass ? 'passes' : why}` };
}
function updateColor(text) {
  const v = text.value.trim();
  const ok = /^#[0-9a-f]{6}$/i.test(v);
  const field = text.closest('.field');
  const row = field.querySelector('.color-row');
  const box = field.querySelector('[data-type="ribbontext"]');
  if (box && ok && !box.checked) box.parentElement.hidden = contrast(v) >= 4.5;
  const dark = !!box?.checked;
  const st = colorState(ok ? v : '', dark);
  const out = row.querySelector('.ratio');
  out.textContent = st.text;
  out.className = `ratio ${st.cls}`;
  const prev = row.querySelector('.ribbon-preview');
  prev.style.setProperty('--ct', dark ? 'var(--ink)' : 'var(--white)');
  if (ok) {
    prev.style.setProperty('--c', v);
    row.querySelector('input[type=color]').value = v;
  }
}
form.addEventListener('change', async (e) => {
  if (e.target.dataset.upload) upload(e.target);
  if (e.target.id === 'restore-file') {
    const file = e.target.files[0];
    if (!file) return;
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      return announce('That file isn’t valid JSON.', true);
    }
    $('#restore-file-name').textContent = file.name;
    confirmBox('restore-confirm', `Restore ${file.name} (saved ${String(backup.createdAt || '?').slice(0, 10)}) into the draft? The current state is backed up first.`, 'Yes, restore to draft', () => action('backups/restore-file', { backup }, 'Restoring…'));
  }
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  save();
});
form.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.toggle) {
    const key = b.dataset.toggle;
    if (openItems.has(key)) openItems.delete(key);
    else openItems.add(key);
    rerenderList(key, b.id);
  } else if (b.dataset.add) {
    const fd = findListField(b.dataset.add);
    const list = get(cfg, b.dataset.add) || set(cfg, b.dataset.add, []) || get(cfg, b.dataset.add);
    list.push(fd.blank());
    setDirty();
    openItems.add(`${b.dataset.add}.${list.length - 1}`);
    rerenderList(b.dataset.add, `${idOf(b.dataset.add)}-${list.length - 1}-h`);
    announce(`${fd.item} ${list.length} added.`);
  } else if (b.dataset.remove) {
    const list = get(cfg, b.dataset.remove);
    const fd = findListField(b.dataset.remove);
    const [gone] = list.splice(Number(b.dataset.i), 1);
    setDirty();
    closeUnder(b.dataset.remove);
    const next = Math.min(Number(b.dataset.i), list.length - 1);
    rerenderList(b.dataset.remove, next >= 0 ? `${idOf(b.dataset.remove)}-${next}-h` : null);
    announce(`Removed ${fd.title(gone)}. Save to the draft to keep this change.`);
  } else if (b.dataset.move) {
    const list = get(cfg, b.dataset.move);
    const i = Number(b.dataset.i);
    const j = i + Number(b.dataset.dir);
    [list[i], list[j]] = [list[j], list[i]];
    setDirty();
    closeUnder(b.dataset.move);
    openItems.add(`${b.dataset.move}.${j}`);
    rerenderList(b.dataset.move, `${idOf(b.dataset.move)}-${j}-h`);
    announce(`Moved to position ${j + 1}.`);
  } else if (b.id === 'import') importSessionize();
  else if (b.id === 'backup-now') action('backups', { reason: 'Manual backup' }, 'Saving a backup…');
  else if (b.dataset.restoreId) {
    confirmBox('restore-confirm', `Restore backup #${b.dataset.restoreId} into the draft? The current state is backed up first, and nothing goes live until you publish.`, 'Yes, restore to draft', () => action(`backups/${b.dataset.restoreId}/restore`, {}, 'Restoring…'));
  }
  else if (b.id === 'next-year') {
    const year = Number($(`#${idOf('ny.year')}`).value);
    const start = $(`#${idOf('ny.start')}`).value || null;
    const end = $(`#${idOf('ny.end')}`).value || null;
    confirmBox('ny-confirm', `Start ${year} as a draft? The live site keeps showing ${state.config.event.year}.`, `Yes, start ${year}`, () => action('next-year', { year, start, end }, `Setting up ${year}…`));
  } else if (b.id === 'rebuild-preview') action('next-year/preview', {}, 'Rebuilding the preview…');
  else if (b.id === 'switch-year') {
    const { year } = state.nextYear;
    confirmBox('ny-confirm', `Switch over to ${year}? A backup is saved first. Then, in the draft, ${state.config.event.year} is archived and ${year} becomes the live year. Nothing goes live until you publish.`, `Yes, switch to ${year}`, async () => {
      editing = null;
      await action('switch-year', { year }, `Archiving ${state.config.event.year} and switching to ${year}…`);
    });
  } else if (b.id === 'delete-next-year') {
    const { year } = state.nextYear;
    confirmBox('ny-confirm', `Delete the ${year} draft and everything entered for it? A backup is saved first.`, `Yes, delete the ${year} draft`, async () => {
      editing = null;
      await action('next-year/delete', { year }, `Deleting the ${year} draft…`);
    });
  }
});
// Close the open items of a list (their positions just changed).
function closeUnder(path) {
  for (const key of [...openItems]) if (key.startsWith(`${path}.`)) openItems.delete(key);
}
function findListField(path) {
  const parts = path.split('.').filter((p) => !/^\d+$/.test(p));
  let fields = SECTIONS.flatMap((s) => s.fields || []);
  let fd;
  let key = '';
  for (const part of parts) {
    key = key ? `${key}.${part}` : part;
    fd = fields.find((x) => x.key === key || x.key === part);
    if (fd?.fields) { fields = fd.fields; key = ''; }
  }
  return fd;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('#draft button');
  if (!b) return;
  const n = `${state.draft.ahead} change${state.draft.ahead === 1 ? '' : 's'}`;
  if (b.id === 'publish' && b.dataset.draftYear) confirmBox('draft-confirm', `Publish ${n} to the ${b.dataset.draftYear} draft? The live site doesn’t change.`, 'Yes, publish', () => action('publish', {}, 'Publishing…'));
  else if (b.id === 'publish') confirmBox('draft-confirm', `Publish ${n} to the live site? It updates about 2 minutes later.`, 'Yes, publish', () => action('publish', {}, 'Publishing…'));
  if (b.id === 'discard') confirmBox('draft-confirm', 'Discard every unpublished change in the draft? This can’t be undone.', 'Yes, discard', () => action('discard', {}, 'Discarding…'));
});
// Moving between sections keeps unsaved edits: they live in cfg until saved.
window.addEventListener('hashchange', () => {
  if (PAGE !== 'settings' || !state) return;
  render();
  $('#page-h').focus();
});
$('#year-switch')?.addEventListener('change', (e) => {
  if (e.target.name !== 'editing') return;
  if (dirty) {
    e.target.checked = false;
    $(`#year-switch input[value="${editing ?? ''}"]`).checked = true;
    return announce('You have unsaved changes. Save them first, or reload the page to drop them.', true);
  }
  editing = e.target.value ? Number(e.target.value) : null;
  cfg = structuredClone(editing ? state.nextYear.config : state.config);
  clearErrors();
  render();
  $('#year-switch input:checked')?.focus();
  announce(editing ? `Now editing the ${editing} draft.` : `Now editing ${state.config.event.year}, the live year.`);
});
window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

load().catch((e) => announce(`Couldn’t load the settings: ${e.message}`, true));
