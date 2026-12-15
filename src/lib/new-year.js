// New event years, in two steps. Pure functions shared by the CLI scripts and the admin page.
//
// 1. startDraftYear: set up next year as a draft in drafts/<year>/, next to the live year.
//      drafts/<year>/config.json      the new year's own settings (YEAR_KEYS below)
//      drafts/<year>/sessionize.json  its Sessionize data (empty until imported)
//    Nothing on the live site changes. The draft can be edited and previewed for as long
//    as needed, while the live year keeps being edited and published as usual.
//
// 2. switchYear: make the draft the current year.
//      archive/<oldYear>/config.json      the finishing year's settings
//      archive/<oldYear>/sessionize.json  its Sessionize data
//      site.config.json                   the draft's settings + the shared ones (nav, team, emails)
//      src/data/sessionize.json           the draft's Sessionize data
//      drafts/<year>/                     removed
//
// A new draft keeps communities (hidden until shown again), lineup, ticket tiers, venue and sponsor tier settings. It
// clears dates (unless given), the Sessionize event, ticket and call-for-speakers links, and
// sponsor items; turns call for speakers and registration off; and moves ticket deadlines
// forward a year.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const plusYear = (d) => (d ? `${Number(d.slice(0, 4)) + 1}${d.slice(4)}` : d);

export const CONFIG = 'site.config.json';
export const DATA = 'src/data/sessionize.json';
export const draftConfigPath = (year) => `drafts/${year}/config.json`;
export const draftDataPath = (year) => `drafts/${year}/sessionize.json`;
export const EMPTY_DATA = Object.freeze({ eventId: null, importedAt: null, rooms: [], speakers: [], sessions: [] });

// Settings that belong to one year. Everything else in site.config.json (nav, team, contact
// emails) is shared by every year and always comes from the live site.config.json.
export const YEAR_KEYS = ['event', 'features', 'homepage', 'sessionize', 'tickets', 'lineup', 'communities', 'sponsors'];
export const YEAR_LINKS = ['tickets', 'prospectus', 'callForSpeakers'];

// The year-specific part of a full config, as stored in drafts/<year>/config.json.
export function yearPart(config) {
  const out = {};
  for (const k of YEAR_KEYS) if (config[k] !== undefined) out[k] = structuredClone(config[k]);
  out.links = Object.fromEntries(YEAR_LINKS.map((k) => [k, config.links?.[k] ?? null]));
  return out;
}

// A full config for a draft year: the live config's shared settings + the draft's own.
export function withShared(live, draft) {
  return { ...structuredClone(live), ...structuredClone(draft), links: { ...live.links, ...draft.links } };
}

// What gets archived for the finishing year.
function archivePart(config) {
  return {
    event: config.event,
    links: Object.fromEntries(YEAR_LINKS.map((k) => [k, config.links?.[k] ?? null])),
    sessionize: config.sessionize,
    tickets: config.tickets,
    lineup: config.lineup,
    communities: config.communities,
    sponsors: config.sponsors,
  };
}

// existing: { archives: [years], drafts: [years] } already in the repo.
export function startDraftYear(config, { year, start = null, end = null }, { archives = [], drafts = [] } = {}) {
  const liveYear = Number(config.event.year);
  const newYear = Number(year);
  if (!Number.isInteger(newYear) || newYear < 2000 || newYear > 2100) throw new Error('Enter the new year, like 2027.');
  if (newYear <= liveYear) throw new Error(`The site is on ${liveYear}; the new year must be later.`);
  if (drafts.length) throw new Error(`There’s already a draft for ${drafts.join(', ')}. Switch over to it or delete it first.`);
  if (archives.map(Number).includes(newYear)) throw new Error(`${newYear} is already archived.`);
  if ((start && !DATE.test(start)) || (end && !DATE.test(end))) throw new Error('Dates must look like 2027-06-03.');
  if (Boolean(start) !== Boolean(end)) throw new Error('Give both the first and last day, or neither.');
  if (start && start > end) throw new Error('The first day is after the last day.');
  if (start && Number(start.slice(0, 4)) !== newYear) throw new Error(`The first day isn't in ${newYear}.`);

  const next = yearPart(config);
  next.event = { ...next.event, year: newYear, start: start || null, end: end || null };
  next.features = { ...next.features, callForSpeakers: false, registration: false };
  next.homepage = { ...next.homepage, mode: 'auto' };
  next.links = { ...next.links, tickets: null, callForSpeakers: null };
  next.sessionize = { ...next.sessionize, eventId: null };
  next.tickets = { ...next.tickets, tiers: (next.tickets?.tiers || []).map((t) => (t.until ? { ...t, until: plusYear(t.until) } : t)) };
  next.sponsors = (next.sponsors || []).map((t) => ({ ...t, items: [] }));
  // Communities carry over but start hidden; tick “Show” in the admin as each one signs on.
  next.communities = (next.communities || []).map((c) => ({ ...c, show: false }));

  return {
    liveYear,
    newYear,
    files: {
      [draftConfigPath(newYear)]: next,
      [draftDataPath(newYear)]: { ...EMPTY_DATA },
    },
  };
}

// live: site.config.json, liveData: src/data/sessionize.json, draft: drafts/<year>/config.json,
// draftData: drafts/<year>/sessionize.json (or null).
export function switchYear(live, liveData, draft, draftData, { archives = [] } = {}) {
  const oldYear = Number(live.event.year);
  const newYear = Number(draft?.event?.year);
  if (!draft) throw new Error('There’s no draft year to switch to. Start one first.');
  if (!(newYear > oldYear)) throw new Error(`The draft is for ${newYear}, which isn’t after ${oldYear}.`);
  if (archives.map(Number).includes(oldYear)) throw new Error(`${oldYear} is already archived.`);
  return {
    oldYear,
    newYear,
    files: {
      [`archive/${oldYear}/config.json`]: archivePart(live),
      [`archive/${oldYear}/sessionize.json`]: liveData,
      [CONFIG]: withShared(live, draft),
      [DATA]: draftData || { ...EMPTY_DATA },
    },
    remove: [draftConfigPath(newYear), draftDataPath(newYear)],
  };
}

export const toJson = (v) => JSON.stringify(v, null, 2) + '\n';
