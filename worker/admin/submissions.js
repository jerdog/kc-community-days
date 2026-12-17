// Form submissions (migrations/0001_forms.sql) for the admin Submissions page:
// list them, export them as CSV, and mark sponsor inquiries as handled.

export const KINDS = {
  'sponsor-inquiries': {
    title: 'Sponsor inquiries',
    table: 'sponsor_inquiries',
    columns: ['id', 'created_at', 'name', 'company', 'email', 'phone', 'message', 'handled_at', 'handled_by'],
  },
  subscribers: {
    title: 'Stay informed signups',
    table: 'subscribers',
    columns: ['id', 'created_at', 'name', 'email', 'unsubscribed_at'],
  },
  feedback: {
    title: 'Feedback',
    table: 'feedback',
    columns: ['id', 'created_at', 'event_year', 'name', 'email', 'content_rating', 'enjoyed', 'improve', 'groups', 'contact_ok'],
    byYear: true,
  },
};

const LIST_LIMIT = 500; // per kind on the page; CSV export has no limit

// Counts for every kind, plus the feedback years that have rows.
export async function summary(env) {
  const [counts, years] = await Promise.all([
    env.DB.batch(Object.values(KINDS).map((k) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${k.table}`))),
    env.DB.prepare('SELECT DISTINCT event_year AS y FROM feedback ORDER BY y DESC').all(),
  ]);
  const unhandled = await env.DB.prepare('SELECT COUNT(*) AS n FROM sponsor_inquiries WHERE handled_at IS NULL').first();
  const unsubscribed = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE unsubscribed_at IS NOT NULL').first();
  return {
    counts: Object.fromEntries(Object.keys(KINDS).map((key, i) => [key, counts[i].results[0].n])),
    unhandled: unhandled.n,
    unsubscribed: unsubscribed.n,
    feedbackYears: years.results.map((r) => r.y),
  };
}

function query(env, kind, { year, limit } = {}) {
  const k = KINDS[kind];
  const where = k.byYear && year ? ' WHERE event_year = ?' : '';
  const sql = `SELECT ${k.columns.join(', ')} FROM ${k.table}${where} ORDER BY created_at DESC, id DESC${limit ? ` LIMIT ${limit}` : ''}`;
  const stmt = env.DB.prepare(sql);
  return (where ? stmt.bind(year) : stmt).all().then((r) => r.results);
}

export async function list(env, kind, opts = {}) {
  const rows = await query(env, kind, { ...opts, limit: LIST_LIMIT + 1 });
  return { rows: rows.slice(0, LIST_LIMIT), more: rows.length > LIST_LIMIT, limit: LIST_LIMIT };
}

// RFC 4180 CSV. Cells that a spreadsheet would run as a formula get a leading
// apostrophe, because anyone can type anything into the public forms.
const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (columns, rows) => [columns, ...rows.map((r) => columns.map((c) => r[c]))].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

export async function csv(env, kind, opts = {}) {
  const rows = await query(env, kind, opts);
  return toCsv(KINDS[kind].columns, rows);
}

export async function setHandled(env, id, handled, who) {
  const res = await env.DB.prepare('UPDATE sponsor_inquiries SET handled_at = ?, handled_by = ? WHERE id = ?')
    .bind(handled ? new Date().toISOString() : null, handled ? who : null, id)
    .run();
  return res.meta.changes > 0;
}
