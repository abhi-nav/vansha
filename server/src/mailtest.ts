// npm run mail:test -- someone@example.com   Sends one test message with the SMTP settings in server/.env
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, smtpFromEnv } from './env.js';
import { createMailer, mailHint } from './mailer.js';

loadEnv(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const to = process.argv[2] || process.env.SMTP_USER;
const mailer = createMailer(smtpFromEnv());
if (!mailer.enabled) {
  console.error('SMTP_HOST is not set in server/.env, so there is nothing to test yet.');
  process.exit(1);
}
if (!to || !to.includes('@')) {
  console.error('Give an address: npm run mail:test -- you@example.com');
  process.exit(1);
}
try {
  await mailer.verify();
  await mailer.send({ to, subject: 'Vansha test email', text: 'Email from your family tree app is working.', html: '<p>Email from your family tree app is working.</p>' });
  console.log(`Sent a test message to ${to}. Check the inbox, and the spam folder the first time.`);
} catch (e) {
  console.error(`The test message was not sent.\n${mailHint(e)}`);
  process.exit(1);
}
