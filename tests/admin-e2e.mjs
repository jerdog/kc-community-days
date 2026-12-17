#!/usr/bin/env node
// End-to-end test of /admin against tests/mock-github.mjs.
//   1. node tests/mock-github.mjs            (port 9999)
//   2. npm run build && npx wrangler dev     (port 8787, with .dev.vars pointing GITHUB_API/GITHUB_WEB at the mock
//                                             and ADMIN_USERS=1001,test-viewer)
//   3. node tests/admin-e2e.mjs [--import]   (--import also runs a real Sessionize import)
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const SITE = process.env.SITE || 'http://localhost:8787';
const MOCK = process.env.MOCK || 'http://localhost:9999';
const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const mockFile = async (path, ref = 'main') => {
  const r = await fetch(`${MOCK}/__file?path=${encodeURIComponent(path)}&ref=${ref}`);
  return r.ok ? (await r.json()).text : null;
};
const refs = async () => (await (await fetch(`${MOCK}/__state`)).json()).refs;

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const announce = () => page.locator('#announce').textContent();
const waitAnnounce = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#announce')?.textContent || ''), re.source, { timeout: 120000 });

// Sign in
await page.goto(`${SITE}/admin/`);
check(page.url().endsWith('/admin/sign-in/'), 'signed-out visitors are sent to the sign-in page');
await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
await page.waitForURL(`${SITE}/admin/`);
await page.waitForSelector('#sec-event');
check((await page.locator('#who').textContent()).includes('@test-admin'), 'signed in as the GitHub user');
check(await page.getByText('Everything is published.').isVisible(), 'draft bar says everything is published');

// Accessibility of the loaded admin page
await page.addScriptTag({ content: axeSource });
const axe = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
check(axe.violations.length === 0, `admin page has no axe WCAG 2.2 AA violations${axe.violations.length ? `: ${axe.violations.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}` : ''}`);

// One section per screen: the sidebar moves between sections and focus follows
check((await page.locator('#page-h').textContent()) === 'Event & venue', 'settings open on the first section');
check((await page.locator('#settings .admin-sec').count()) === 1, 'only one section is on screen');
await page.locator('#side').getByRole('link', { name: /Communities/ }).click();
await page.waitForSelector('#sec-communities');
check((await page.evaluate(() => document.activeElement.id)) === 'page-h' && (await page.locator('#page-h').textContent()) === 'Communities', 'choosing a section shows it and moves focus to its heading');
check((await page.locator('#side [aria-current="page"]').textContent()).startsWith('Communities'), 'the sidebar marks the current section');
check(!(await page.locator('#f-communities-0-name').count()), 'list items start closed');
await page.getByRole('button', { name: 'Edit Agile KC' }).click();
check(await page.locator('#f-communities-0-name').isVisible(), 'Edit opens one item');
check((await page.getByRole('button', { name: 'Close Agile KC' }).getAttribute('aria-expanded')) === 'true', 'and its button says it is open');
await page.setViewportSize({ width: 320, height: 800 });
check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'settings page reflows at 320px');
await page.setViewportSize({ width: 1280, height: 900 });
await page.locator('#side').getByRole('link', { name: /Event/ }).click();
await page.waitForSelector('#sec-event');

// Save a change → draft
await page.getByLabel('Tagline').fill('Kansas City’s meetups, one roof. (admin test)');
await page.locator('#sec-event').getByRole('button', { name: 'Save to draft' }).click();
await waitAnnounce(/Saved to the draft/);
check((await refs())['admin-draft'], 'saving creates the draft branch');
check((await mockFile('site.config.json', 'admin-draft')).includes('(admin test)'), 'the change is committed to the draft');
check(!(await mockFile('site.config.json', 'main')).includes('(admin test)'), 'main is unchanged until publishing');
check(await page.getByText('1 unpublished change in the draft').isVisible(), 'draft bar shows 1 unpublished change');

// Validation: a ribbon color that fails contrast is refused, with the error tied to the field
await page.locator('#side').getByRole('link', { name: /Communities/ }).click();
await page.waitForSelector('#sec-communities');
check(await page.getByRole('button', { name: 'Close Agile KC' }).isVisible(), 'an opened item stays open when coming back to its section');
const color = page.locator('#f-communities-0-color');
const darkText = page.getByLabel('Use dark text on this ribbon').first();
check(!(await darkText.isVisible()), 'the dark-text option stays hidden while white text passes');
await color.fill('#ffff00');
check(await darkText.isVisible(), 'the dark-text option appears once white text fails contrast');
check((await page.locator('#save-state').textContent()).includes('unsaved'), 'the save bar says there are unsaved changes');
await page.locator('#side').getByRole('link', { name: /Event/ }).click();
await page.waitForSelector('#sec-event');
await page.locator('#sec-event').getByRole('button', { name: 'Save to draft' }).click();
await page.waitForSelector('#error-summary:not([hidden])');
check(await page.locator('#sec-communities').isVisible(), 'an error in another section brings that section up');
check((await page.locator('#side').textContent()).includes('needs fixing'), 'the sidebar marks the section that needs fixing');
check((await page.locator('#error-summary').textContent()).includes('4.5:1'), 'too-light ribbon color is reported in the error summary');
check((await color.getAttribute('aria-invalid')) === 'true', 'the color field is marked invalid');
check((await page.evaluate(() => document.activeElement.id)) === 'error-summary', 'focus moves to the error summary');
await darkText.check();
check((await page.locator('#f-communities-0-color-ratio').textContent()).includes('passes'), 'dark text on a light ribbon passes contrast');
await page.reload();
await page.waitForSelector('.admin-sec');

// Add and remove list items with announcements
await page.locator('#side').getByRole('link', { name: /Organizers/ }).click();
await page.waitForSelector('#sec-team');
await page.locator('#sec-team').getByRole('button', { name: 'Add organizer' }).click();
check((await announce()).includes('Organizer 6 added'), 'adding an organizer is announced');
check((await page.evaluate(() => document.activeElement.textContent)).startsWith('Organizer 6'), 'focus moves to the new organizer');
await page.locator('#sec-team').getByRole('button', { name: /Remove New organizer/ }).click();
check((await announce()).includes('Removed New organizer'), 'removing is announced');
await page.reload();
await page.waitForSelector('.admin-sec');

// Publish
await page.getByRole('button', { name: 'Publish to the live site' }).click();
await page.getByRole('button', { name: 'Yes, publish' }).click();
await waitAnnounce(/Published/);
check((await mockFile('site.config.json', 'main')).includes('(admin test)'), 'publishing merges the draft into main');
check(!(await refs())['admin-draft'], 'publishing removes the draft branch');

// Upload a logo (1×1 PNG)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await page.locator('#side').getByRole('link', { name: /Sponsors/ }).click();
await page.waitForSelector('#sec-sponsors');
await page.getByRole('button', { name: 'Edit Bronze' }).click();
await page.getByRole('button', { name: /^Edit Vindex/ }).click();
await page.locator('[data-upload="f-sponsors-1-items-0-logo"]').setInputFiles({ name: 'New Logo.png', mimeType: 'image/png', buffer: png });
await waitAnnounce(/Image uploaded/);
const logoPath = await page.locator('#f-sponsors-1-items-0-logo').inputValue();
check(/^\/images\/sponsors\/new-logo-[a-z0-9]+\.png$/.test(logoPath), `uploaded logo path filled in (${logoPath})`);
check(Boolean(await mockFile(`public${logoPath}`, 'admin-draft')), 'logo committed to the draft');
await page.locator('#sec-sponsors').getByRole('button', { name: 'Save to draft' }).click();
await waitAnnounce(/Saved to the draft/);

// Discard
await page.getByRole('button', { name: 'Discard draft' }).click();
await page.getByRole('button', { name: 'Yes, discard' }).click();
await waitAnnounce(/Draft discarded/);
check(!(await refs())['admin-draft'], 'discarding removes the draft branch');

// New year, step 1: start 2027 as a draft next to the live year
await page.locator('.admin-nav').getByRole('link', { name: 'Years and backups' }).click();
await page.waitForSelector('#sec-years');
check((await page.locator('.admin-nav [aria-current="page"]').textContent()) === 'Years and backups', 'header nav marks the years page as current');
await page.addScriptTag({ content: axeSource });
const axeYears = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
check(axeYears.violations.length === 0, `years page has no axe WCAG 2.2 AA violations${axeYears.violations.length ? `: ${axeYears.violations.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}` : ''}`);
await page.locator('#f-ny-year').fill('2027');
await page.getByRole('button', { name: 'Start the new year as a draft' }).click();
await page.getByRole('button', { name: 'Yes, start 2027' }).click();
await waitAnnounce(/2027 is set up as a draft/);
check(Boolean(await mockFile('drafts/2027/config.json', 'admin-draft')) && Boolean(await mockFile('drafts/2027/sessionize.json', 'admin-draft')), 'starting a draft year adds drafts/2027/ to the draft');
check(JSON.parse(await mockFile('site.config.json', 'admin-draft')).event.year === 2026 && !(await mockFile('archive/2026/config.json', 'admin-draft')), 'and leaves the live year alone');
check(JSON.parse(await mockFile('site.config.json', 'admin-next-year')).event.year === 2027 && Boolean(await mockFile('archive/2026/config.json', 'admin-next-year')), 'the year-preview branch shows the site after switching over');
check((await page.locator('#sec-years').textContent()).includes('2027 draft'), 'Years section shows the 2027 draft');
check(await page.getByRole('button', { name: 'Publish the 2027 draft' }).isVisible(), 'with only draft-year changes, the draft bar offers to publish the 2027 draft, not the live site');

// Edit the draft year
await page.locator('.admin-nav').getByRole('link', { name: 'Site settings' }).click();
await page.waitForSelector('#sec-event');
await page.getByRole('radio', { name: /2027/ }).check();
await page.waitForSelector('.draft-year-note');
check(await page.locator('#year-switch').getByRole('link', { name: /Open the 2027 preview/ }).isVisible(), 'working on the draft year links to its preview');
const side = await page.locator('#side').textContent();
check(!side.includes('Organizers') && !side.includes('Contact emails') && side.includes('2027 draft'), 'shared settings are hidden while editing the draft year');
check((await page.locator('#f-event-year').getAttribute('readonly')) !== null, 'the draft’s year can’t be changed');
await page.addScriptTag({ content: axeSource });
const axeDraft = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
check(axeDraft.violations.length === 0, `admin page in draft-year mode has no axe violations${axeDraft.violations.length ? `: ${axeDraft.violations.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}` : ''}`);
await page.getByLabel('Tagline').fill('See you in 2027 (draft test)');
await page.locator('#sec-event').getByRole('button', { name: 'Save to the 2027 draft' }).click();
await waitAnnounce(/Saved to the 2027 draft/);
const draftCfg = JSON.parse(await mockFile('drafts/2027/config.json', 'admin-draft'));
check(draftCfg.event.tagline === 'See you in 2027 (draft test)' && !draftCfg.team && !draftCfg.nav, 'saving the draft year writes only its own settings');
check(!(await mockFile('site.config.json', 'admin-draft')).includes('(draft test)'), 'the live year’s settings are untouched');
check(JSON.parse(await mockFile('site.config.json', 'admin-next-year')).event.tagline === 'See you in 2027 (draft test)', 'the year preview is rebuilt after the save');
check(await page.getByRole('radio', { name: /2027/ }).isChecked(), 'still editing 2027 after saving');
await page.locator('#side').getByRole('link', { name: /Communities/ }).click();
await page.waitForSelector('#sec-communities');
check(!(await page.getByRole('checkbox', { name: 'Show Agile KC' }).isChecked()), 'communities carried into the new year start hidden');
await page.getByRole('checkbox', { name: 'Show Agile KC' }).check();
await page.locator('#sec-communities').getByRole('button', { name: 'Save to the 2027 draft' }).click();
await waitAnnounce(/Saved to the 2027 draft/);
const shownCfg = JSON.parse(await mockFile('drafts/2027/config.json', 'admin-draft'));
check(shownCfg.communities[0].show === true && shownCfg.communities.slice(1).every((c) => c.show === false), 'ticking Show on one community saves just that one as shown');
await page.addScriptTag({ content: axeSource });
const axeComm = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
check(axeComm.violations.length === 0, `communities section with Show checkboxes has no axe violations${axeComm.violations.length ? `: ${axeComm.violations.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}` : ''}`);

// New year, step 2: switch over
await page.locator('.admin-nav').getByRole('link', { name: 'Years and backups' }).click();
await page.waitForSelector('#sec-years');
await page.getByRole('button', { name: 'Switch over to 2027' }).click();
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Yes, switch to 2027' }).click()]);
await waitAnnounce(/2027 is the current year/);
const dlPath = await dl.path();
const dlBackup = JSON.parse(await readFile(dlPath, 'utf8'));
check(dlBackup.type === 'communitydays-backup' && dlBackup.files['site.config.json'].event.year === 2026 && Boolean(dlBackup.files['drafts/2027/config.json']) && dlBackup.reason === 'Before switching to 2027', `switching over downloads a backup first (${dl.suggestedFilename()})`);
check((await page.locator('#sec-backups').textContent()).includes('Before switching to 2027'), 'and saves it in the database');
const ny = JSON.parse(await mockFile('site.config.json', 'admin-draft'));
check(ny.event.year === 2027 && ny.event.tagline === 'See you in 2027 (draft test)' && ny.sessionize.eventId === null && ny.features.registration === false && ny.team.length > 0, 'switching over makes the draft the current config, keeping organizers');
check(Boolean(await mockFile('archive/2026/config.json', 'admin-draft')) && Boolean(await mockFile('archive/2026/sessionize.json', 'admin-draft')), 'switching over archives 2026 in the draft');
check(!(await mockFile('drafts/2027/config.json', 'admin-draft')), 'and removes drafts/2027/');
check(!(await refs())['admin-next-year'], 'and removes the year-preview branch');
check((await page.locator('#sec-years').textContent()).includes('Live year: 2027'), 'page reloads showing 2027');

// Backups: back up now, restore the pre-new-year backup, restore from a file, reject a bad file
await page.getByRole('button', { name: 'Back up now' }).click();
await waitAnnounce(/Backup #\d+ saved/);
check((await page.locator('#sec-backups tbody tr').count()) >= 2, 'Back up now adds a backup to the list');
const preNy = page.locator('#sec-backups tbody tr', { hasText: 'Before switching to 2027' }).first();
await preNy.getByRole('button', { name: /Restore to draft/ }).click();
await page.getByRole('button', { name: 'Yes, restore to draft' }).click();
await waitAnnounce(/Restored backup #\d+/);
const restored = JSON.parse(await mockFile('site.config.json', 'admin-draft'));
check(restored.event.year === 2026 && restored.sessionize.eventId === '295atto3', 'restoring the pre-switch backup brings back the 2026 settings');
check(!(await mockFile('archive/2026/config.json', 'admin-draft')), 'and removes the archive it created');
check(Boolean(await mockFile('drafts/2027/config.json', 'admin-draft')) && Boolean((await refs())['admin-next-year']), 'and brings back the 2027 draft and its preview');
check((await page.locator('#sec-backups').textContent()).includes('Before restoring backup'), 'restoring saves a backup of the replaced state first');
await page.locator('#restore-file').setInputFiles(dlPath);
await page.getByRole('button', { name: 'Yes, restore to draft' }).click();
await waitAnnounce(/Restored an uploaded backup/);
check(JSON.parse(await mockFile('site.config.json', 'admin-draft')).event.year === 2026, 'restoring from a downloaded file works');
await page.locator('#restore-file').setInputFiles({ name: 'nope.json', mimeType: 'application/json', buffer: Buffer.from('{"type":"nope"}') });
await page.getByRole('button', { name: 'Yes, restore to draft' }).click();
await page.waitForSelector('#error-summary:not([hidden])');
check((await page.locator('#error-summary').textContent()).includes('isn’t a CommunityDays backup'), 'a file that isn’t a backup is refused');
await page.reload();
await page.waitForSelector('.admin-sec');

// Delete a draft year (the restored backup brought one back)
await page.getByRole('button', { name: 'Delete the 2027 draft' }).click();
await page.getByRole('button', { name: 'Yes, delete the 2027 draft' }).click();
await waitAnnounce(/Deleted the 2027 draft/);
check(!(await mockFile('drafts/2027/config.json', 'admin-draft')) && !(await refs())['admin-next-year'], 'deleting the draft year removes drafts/2027/ and its preview');
check(await page.getByRole('button', { name: 'Start the new year as a draft' }).isVisible(), 'and offers to start a new one');
// Form submissions: send one of each form, then check the admin page lists, exports and marks them
const stamp = Date.now().toString(36);
const post = (name, body) => fetch(`${SITE}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
await post('sponsor-inquiry', { name: 'Pat Sponsor', email: `pat-${stamp}@example.com`, company: `=HYPERLINK("x") Co ${stamp}`, message: 'Line one,\nwith "quotes"' });
await post('subscribe', { name: 'Sam Signup', email: `sam-${stamp}@example.com` });
await post('feedback', { event_year: 2025, name: 'Old Year', content_rating: '4', enjoyed: `old-${stamp}` });
await post('feedback', { event_year: 2026, name: 'This Year', content_rating: '5', enjoyed: `new-${stamp}`, groups: ['KC Go', 'KC JS'], contact_ok: true });
await page.getByRole('link', { name: 'Form submissions' }).click();
await page.waitForURL(`${SITE}/admin/submissions/`);
await page.waitForSelector('#sub-feedback table');
await page.waitForSelector('#sub-email ol');
check((await page.locator('#sub-email').textContent()).includes('Sending isn’t set up yet'), 'emailing the signup list shows its setup steps while NEWS_MAIL is off');
const mailOff = await page.evaluate(async () => (await fetch('/admin/api/mailings', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin': '1' }, body: JSON.stringify({ subject: 'S', body: 'B', expect: 1 }) })).status);
check(mailOff === 400, 'sending to the list is refused while NEWS_MAIL is off');
check((await page.locator('.admin-nav [aria-current="page"]').textContent()) === 'Form submissions', 'header nav marks the submissions page as current');
await page.addScriptTag({ content: axeSource });
const axeSubs = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
check(axeSubs.violations.length === 0, `submissions page has no axe WCAG 2.2 AA violations${axeSubs.violations.length ? `: ${axeSubs.violations.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}` : ''}`);
const inquiryRow = () => page.locator('#sub-sponsor-inquiries tbody tr', { hasText: `pat-${stamp}@example.com` });
check((await inquiryRow().count()) === 1 && (await inquiryRow().textContent()).includes('Not handled'), 'a new sponsor inquiry is listed as not handled');
check((await page.locator('#sub-subscribers').textContent()).includes(`sam-${stamp}@example.com`), 'signups are listed');
await inquiryRow().getByRole('button', { name: /Mark handled/ }).click();
await waitAnnounce(/marked as handled/);
check((await inquiryRow().textContent()).includes('Handled by @test-admin'), 'marking an inquiry handled records who did it');
check(/Mark not handled/.test(await page.evaluate(() => document.activeElement.textContent)), 'focus stays on the inquiry’s button');
const csvRes = await page.request.get(`${SITE}/admin/api/submissions/sponsor-inquiries.csv`);
const csvText = await csvRes.text();
check(csvRes.headers()['content-type'].startsWith('text/csv') && csvText.startsWith('id,created_at,name,company,email'), 'sponsor inquiries download as CSV');
check(csvText.includes(`"'=HYPERLINK(""x"") Co ${stamp}"`) && csvText.includes('"Line one,\nwith ""quotes"""'), 'CSV quotes fields and defuses spreadsheet formulas');
const fb2025 = await page.request.get(`${SITE}/admin/api/submissions/feedback.csv?year=2025`).then((r) => r.text());
check(fb2025.includes(`old-${stamp}`) && !fb2025.includes(`new-${stamp}`), 'feedback CSV can be limited to one year');
await page.getByLabel('Event year').selectOption('2025');
await waitAnnounce(/for 2025/);
const fbText = await page.locator('#sub-feedback').textContent();
check(fbText.includes(`old-${stamp}`) && !fbText.includes(`new-${stamp}`), 'the feedback year filter works');
check((await page.evaluate(() => document.activeElement.id)) === 'feedback-year', 'focus stays on the year filter');
const forgedHandled = await page.evaluate(async () => (await fetch('/admin/api/submissions/sponsor-inquiries/1/handled', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status);
check(forgedHandled === 403, 'marking handled without the admin header is refused (403)');
await page.setViewportSize({ width: 320, height: 800 });
check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'submissions page reflows at 320px');
await page.setViewportSize({ width: 1280, height: 900 });
await page.goto(`${SITE}/admin/`);
await page.waitForSelector('#sec-event');

// Sessionize import (real network), optional
if (process.argv.includes('--import')) {
  await page.locator('#side').getByRole('link', { name: /Program/ }).click();
  await page.locator('#f-sessionize-eventId').fill('295atto3');
  await page.locator('#sec-program').getByRole('button', { name: 'Import from Sessionize' }).click();
  await page.locator('#sec-program');
  check((await announce()).includes('Save your other changes'), 'import asks to save unsaved edits first');
  await page.reload();
  await page.waitForSelector('#sec-program');
  await page.evaluate(() => { const i = document.querySelector('#f-sessionize-eventId'); i.value = '295atto3'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#sec-program').getByRole('button', { name: 'Save to draft' }).click();
  await waitAnnounce(/Saved to the draft|No changes to save/);
  await page.locator('#sec-program').getByRole('button', { name: 'Import from Sessionize' }).click();
  await waitAnnounce(/Imported \d+ speakers/);
  const data = JSON.parse(await mockFile('src/data/sessionize.json', 'admin-draft'));
  check(data.eventId === '295atto3' && data.speakers.length > 50 && data.speakers.every((s) => Array.isArray(s.bio)), `Sessionize import committed (${data.speakers.length} speakers with bios)`);
}

// Request forgery: state-changing calls without the admin header are refused
const forged = await page.evaluate(async () => (await fetch('/admin/api/discard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status);
check(forged === 403, 'POST without the admin header is refused (403)');

// Sign out, then a GitHub user without write access is turned away
await page.getByRole('button', { name: 'Sign out' }).click();
await page.waitForURL(/signed-out/);
check(await page.getByText('You’re signed out.').isVisible(), 'sign-out works');
await page.goto(`${SITE}/admin/auth/callback?code=admin&state=forged`);
await page.waitForURL(/sign-in/);
check(page.url().includes('error=state'), 'a callback with a mismatched state is refused');
const ctx2 = await browser.newContext();
const start = await ctx2.request.get(`${SITE}/admin/login`, { maxRedirects: 0 });
const authUrl = new URL(start.headers().location);
authUrl.searchParams.set('login', 'viewer');
const p2 = await ctx2.newPage();
await p2.goto(authUrl.toString());
await p2.waitForURL(/sign-in/);
check(p2.url().includes('error=access') && (await p2.getByText('doesn’t have write access').isVisible()), 'a GitHub user without write access is turned away');
const viewerApi = await ctx2.request.get(`${SITE}/admin/api/state`);
check(viewerApi.status() === 401, 'and gets no session');
const ctx3 = await browser.newContext();
const start3 = await ctx3.request.get(`${SITE}/admin/login`, { maxRedirects: 0 });
const auth3 = new URL(start3.headers().location);
auth3.searchParams.set('login', 'outsider');
const p3 = await ctx3.newPage();
await p3.goto(auth3.toString());
await p3.waitForURL(/sign-in/);
check(p3.url().includes('error=not-listed') && (await p3.getByText('isn’t on this site’s admin list').isVisible()), 'a GitHub user with write access but not on ADMIN_USERS is turned away');
check((await ctx3.request.get(`${SITE}/admin/api/state`)).status() === 401, 'and gets no session');

await browser.close();
console.log(failures ? `\n${failures} check(s) failed.` : '\nAll admin checks passed.');
process.exit(failures ? 1 : 0);
