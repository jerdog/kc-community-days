#!/usr/bin/env node
// Start next year as a draft (the admin page does the same):
//
//   npm run new-year -- 2027                         (dates not known yet)
//   npm run new-year -- 2027 2027-06-03 2027-06-04   (with dates)
//
// Writes drafts/<year>/config.json and drafts/<year>/sessionize.json. The live site keeps
// showing the current year. Edit the draft, preview it with `npm run switch-year` on a
// scratch branch (or the admin's year preview), then switch over with `npm run switch-year`.
// See src/lib/new-year.js for exactly what the draft starts with.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { startDraftYear, withShared, toJson, draftConfigPath } from '../src/lib/new-year.js';
import { validateConfig } from '../src/lib/config-schema.js';

const root = resolve(import.meta.dirname, '..');
const [year, start = null, end = null] = process.argv.slice(2);
const read = async (p) => JSON.parse(await readFile(resolve(root, p), 'utf8'));
const years = async (dir) => (await readdir(resolve(root, dir)).catch(() => [])).filter((d) => /^\d{4}$/.test(d));

const live = await read('site.config.json');
let result;
try {
  result = startDraftYear(live, { year, start, end }, { archives: await years('archive'), drafts: await years('drafts') });
} catch (e) {
  console.error(`new-year: ${e.message}`);
  process.exit(1);
}
const problems = validateConfig(withShared(live, result.files[draftConfigPath(result.newYear)]));
if (problems.length) {
  console.error(`new-year: the draft would be invalid:\n${problems.map((p) => `  • ${p.path}: ${p.message}`).join('\n')}`);
  process.exit(1);
}
for (const [path, value] of Object.entries(result.files)) {
  await mkdir(dirname(resolve(root, path)), { recursive: true });
  await writeFile(resolve(root, path), toJson(value));
}
console.log(`Started ${result.newYear} as a draft in drafts/${result.newYear}/. The live site still shows ${result.liveYear}.
Next:
  • Edit drafts/${result.newYear}/config.json (or use the admin page): dates, venue, communities, sponsor tiers…
  • Import its program later with: npm run import:sessionize -- --year ${result.newYear}
  • When you're ready: npm run switch-year  (backs up, archives ${result.liveYear}, makes ${result.newYear} current)`);
