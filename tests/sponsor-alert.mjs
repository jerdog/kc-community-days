#!/usr/bin/env node
// Checks the optional sponsor inquiry email (sendSponsorAlert in worker/index.js)
// with a stand-in for the Cloudflare send_email binding. Usage: node tests/sponsor-alert.mjs
import { sendSponsorAlert } from '../worker/index.js';

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};
const binding = () => {
  const sent = [];
  return { sent, send: async (m) => (sent.push(m), { messageId: 'test' }) };
};
const inquiry = { name: 'Pat Sponsor', email: 'pat@example.com', company: 'Acme\r\nBcc: x@example.com', phone: null, message: 'Hello' };

const off = binding();
check((await sendSponsorAlert({ SPONSOR_ALERT: off }, inquiry)) === false && off.sent.length === 0, 'no email without SPONSOR_ALERT_TO and SPONSOR_ALERT_FROM');
check((await sendSponsorAlert({ SPONSOR_ALERT_TO: 'a@example.com', SPONSOR_ALERT_FROM: 'noreply@example.com' }, inquiry)) === false, 'no email without the binding');

const on = binding();
const env = { SPONSOR_ALERT: on, SPONSOR_ALERT_TO: 'a@example.com, b@example.com', SPONSOR_ALERT_FROM: 'noreply@example.com', ADMIN_ORIGIN: 'https://admin.example' };
check((await sendSponsorAlert(env, inquiry)) === true && on.sent.length === 1, 'sends one email when set up');
const m = on.sent[0];
check(JSON.stringify(m.to) === '["a@example.com","b@example.com"]', 'goes to every SPONSOR_ALERT_TO address');
check(m.replyTo.email === 'pat@example.com', 'Reply-To is the person who asked');
check(!/[\r\n]/.test(m.subject) && m.subject.startsWith('Sponsor inquiry: Acme'), 'subject has no line breaks from form input');
check(m.text.includes('https://admin.example/admin/submissions/#sub-sponsor-inquiries'), 'links to the admin submissions page');
console.log(failures ? `\n${failures} check(s) failed.` : '\nSponsor alert checks passed.');
process.exit(failures ? 1 : 0);
