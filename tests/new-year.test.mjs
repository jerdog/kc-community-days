// Unit tests for the two-step new year (src/lib/new-year.js) and backups of draft years.
//   node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startDraftYear, switchYear, yearPart, withShared, draftConfigPath, draftDataPath, CONFIG, DATA } from '../src/lib/new-year.js';
import { validateConfig } from '../src/lib/config-schema.js';
import { checkBackup, makeBackup, isBackedUpPath, summary } from '../src/lib/backup.js';

const live = JSON.parse(await readFile(new URL('../site.config.json', import.meta.url), 'utf8'));
const liveData = { eventId: live.sessionize.eventId, importedAt: '2026-05-01T00:00:00Z', rooms: [], speakers: [{ id: 'a' }], sessions: [] };
const nextYear = live.event.year + 1;

test('startDraftYear writes only drafts/<year>/ and leaves the live config alone', () => {
  const before = structuredClone(live);
  const r = startDraftYear(live, { year: nextYear });
  assert.deepEqual(Object.keys(r.files).sort(), [draftConfigPath(nextYear), draftDataPath(nextYear)].sort());
  assert.deepEqual(live, before);
  const d = r.files[draftConfigPath(nextYear)];
  assert.equal(d.event.year, nextYear);
  assert.equal(d.event.start, null);
  assert.equal(d.features.registration, false);
  assert.equal(d.features.callForSpeakers, false);
  assert.equal(d.sessionize.eventId, null);
  assert.equal(d.links.tickets, null);
  assert.ok(d.sponsors.every((t) => t.items.length === 0));
  assert.equal(d.communities.length, live.communities.length, 'communities carry over');
  assert.ok(d.communities.every((c) => c.show === false), 'but start hidden');
  assert.equal(d.nav, undefined, 'shared settings are not copied into the draft');
  assert.equal(d.team, undefined);
  assert.equal(d.links.contactEmail, undefined);
  assert.deepEqual(validateConfig(withShared(live, d)), []);
});

test('startDraftYear refuses bad input', () => {
  assert.throws(() => startDraftYear(live, { year: live.event.year }), /must be later/);
  assert.throws(() => startDraftYear(live, { year: nextYear }, { drafts: [String(nextYear + 1)] }), /already a draft/);
  assert.throws(() => startDraftYear(live, { year: nextYear, start: `${nextYear}-06-03` }), /both/);
  assert.throws(() => startDraftYear(live, { year: nextYear, start: `${nextYear + 1}-06-03`, end: `${nextYear + 1}-06-04` }), /isn't in/);
});

test('switchYear archives the live year and makes the draft current, keeping shared settings', () => {
  const draft = startDraftYear(live, { year: nextYear, start: `${nextYear}-06-03`, end: `${nextYear}-06-04` }).files[draftConfigPath(nextYear)];
  draft.event.tagline = 'Edited in the draft';
  const shared = { ...live, team: [{ name: 'New organizer', role: 'Chair' }], links: { ...live.links, contactEmail: 'new@example.com' } };
  const draftData = { eventId: 'abc123', importedAt: null, rooms: [], speakers: [], sessions: [] };
  const r = switchYear(shared, liveData, draft, draftData);
  assert.equal(r.oldYear, live.event.year);
  assert.equal(r.newYear, nextYear);
  const cfg = r.files[CONFIG];
  assert.equal(cfg.event.year, nextYear);
  assert.equal(cfg.event.tagline, 'Edited in the draft');
  assert.equal(cfg.team[0].name, 'New organizer', 'organizers come from the live config');
  assert.equal(cfg.links.contactEmail, 'new@example.com');
  assert.equal(cfg.links.tickets, null);
  assert.deepEqual(r.files[DATA], draftData);
  assert.equal(r.files[`archive/${live.event.year}/config.json`].sessionize.eventId, live.sessionize.eventId);
  assert.deepEqual(r.files[`archive/${live.event.year}/sessionize.json`], liveData);
  assert.deepEqual(r.remove.sort(), [draftConfigPath(nextYear), draftDataPath(nextYear)].sort());
  assert.deepEqual(validateConfig(cfg), []);
  assert.deepEqual(validateConfig({ ...r.files[`archive/${live.event.year}/config.json`], event: { ...live.event } }, { archived: true }), []);
});

test('switchYear refuses without a draft or onto an archived year', () => {
  assert.throws(() => switchYear(live, liveData, null, null), /no draft/);
  const draft = yearPart({ ...live, event: { ...live.event, year: nextYear } });
  assert.throws(() => switchYear(live, liveData, draft, null, { archives: [String(live.event.year)] }), /already archived/);
});

test('yearPart and withShared round-trip the live config', () => {
  assert.deepEqual(withShared(live, yearPart(live)), live);
});

test('backups include and check draft years', () => {
  const r = startDraftYear(live, { year: nextYear });
  assert.ok(isBackedUpPath(draftConfigPath(nextYear)) && isBackedUpPath(draftDataPath(nextYear)));
  const b = makeBackup({ [CONFIG]: live, [DATA]: liveData, ...r.files });
  assert.deepEqual(checkBackup(b), []);
  assert.match(summary(b), new RegExp(`draft ${nextYear}`));
  const bad = makeBackup({ [CONFIG]: live, [DATA]: liveData, [draftConfigPath(nextYear)]: { ...r.files[draftConfigPath(nextYear)], lineup: { order: 'nope', mobileCount: 5 } } });
  assert.ok(checkBackup(bad).some((p) => p.startsWith(draftConfigPath(nextYear))));
});
