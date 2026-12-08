#!/usr/bin/env node
// Switch the site over to the draft year (the admin page does the same):
//
//   npm run switch-year
//
// Backs up first, then archives the current year to archive/<year>/ (served at /<year>/),
// makes drafts/<year>/ the current site.config.json + src/data/sessionize.json, and removes
// the draft. Review with `git diff`, then commit and push. See src/lib/new-year.js.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { switchYear, toJson, draftConfigPath, draftDataPath } from '../src/lib/new-year.js';
import { validateConfig } from '../src/lib/config-schema.js';
import { writeLocalBackup } from './lib/local-backup.mjs';

const root = resolve(import.meta.dirname, '..');
const read = async (p) => JSON.parse(await readFile(resolve(root, p), 'utf8'));
const readOr = (p, fallback) => read(p).catch(() => fallback);
const years = async (dir) => (await readdir(resolve(root, dir)).catch(() => [])).filter((d) => /^\d{4}$/.test(d));

const drafts = await years('drafts');
if (drafts.length !== 1) {
  console.error(drafts.length ? `switch-year: more than one draft year (${drafts.join(', ')}); keep one.` : 'switch-year: there’s no draft year. Start one with: npm run new-year -- <year>');
  process.exit(1);
}
const y = drafts[0];
let result;
try {
  result = switchYear(await read('site.config.json'), await read('src/data/sessionize.json'), await read(draftConfigPath(y)), await readOr(draftDataPath(y), null), { archives: await years('archive') });
} catch (e) {
  console.error(`switch-year: ${e.message}`);
  process.exit(1);
}
const problems = validateConfig(result.files['site.config.json']);
if (problems.length) {
  console.error(`switch-year: the ${result.newYear} settings have problems; fix them in drafts/${y}/config.json first:\n${problems.map((p) => `  • ${p.path}: ${p.message}`).join('\n')}`);
  process.exit(1);
}
try {
  const { path } = await writeLocalBackup(`Before switching to ${result.newYear}`);
  console.log(`Backed up the current site to ${path} (restore with: npm run restore -- ${path})`);
} catch (e) {
  console.error(`switch-year: couldn’t write the backup, so nothing was changed: ${e.message}`);
  process.exit(1);
}
for (const [path, value] of Object.entries(result.files)) {
  await mkdir(dirname(resolve(root, path)), { recursive: true });
  await writeFile(resolve(root, path), toJson(value));
}
await rm(resolve(root, 'drafts', y), { recursive: true, force: true });
console.log(`Archived ${result.oldYear} to archive/${result.oldYear}/ (served at /${result.oldYear}/).
${result.newYear} is now the current year in site.config.json, and drafts/${y}/ is removed.
Review with git diff, then commit and push.`);
