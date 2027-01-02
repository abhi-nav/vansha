import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, type DB } from './db.js';
import { loadEnv, smtpFromEnv } from './env.js';
import { createMailer, mailHint } from './mailer.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

loadEnv(root);

const isProd = process.env.NODE_ENV === 'production';
const jwtSecret = process.env.JWT_SECRET;
if (isProd && (!jwtSecret || jwtSecret.length < 32)) {
  console.error('JWT_SECRET must be set to a random string of at least 32 characters in production.');
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL || 'postgres://abhinav@127.0.0.1:5433/familytree';
const mailer = createMailer(smtpFromEnv());
if (isProd && mailer.enabled && !process.env.APP_URL) {
  console.error('APP_URL must be set in production (for example https://tree.example.com) so links in emails point to the right place.');
  process.exit(1);
}

/**
 * Secret that encrypts people's AI keys. Set KEY_ENCRYPTION_SECRET in production (JWT_SECRET is the
 * fallback). In development a random one is created once and kept in server/data.
 */
function keySecret(): string {
  const configured = process.env.KEY_ENCRYPTION_SECRET || jwtSecret;
  if (configured) return configured;
  const file = path.join(root, 'data', 'key-encryption.secret');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return fs.readFileSync(file, 'utf8').trim();
}

let db: DB;
try {
  db = await openDb(databaseUrl);
} catch (e) {
  const safeUrl = databaseUrl.replace(/:\/\/([^:@/]+):[^@]*@/, '://$1:***@');
  console.error(`Could not connect to Postgres at ${safeUrl}\n${e instanceof Error ? e.message : e}\nSet DATABASE_URL in server/.env (include the password if your server asks for one).`);
  process.exit(1);
}

const app = createApp(db, {
  jwtSecret: jwtSecret || 'dev-only-secret-change-me',
  appName: process.env.APP_NAME || 'Vansha',
  secureCookies: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProd,
  keySecret: keySecret(),
  webDir: path.resolve(root, '../web/dist'),
  trustProxy: process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY === 'true' : undefined,
  mailer,
  appUrl: process.env.APP_URL || (isProd ? undefined : 'http://localhost:5173'),
});

const port = Number(process.env.PORT) || 4000;
// on the server only nginx may reach it: LISTEN_HOST is 127.0.0.1 there
const host = process.env.LISTEN_HOST;
const started = () => {
  console.log(`Vansha API listening on http://localhost:${port}`);
  if (!mailer.enabled) return console.log('Email: SMTP is not configured, so messages are printed here instead of sent');
  mailer
    .verify()
    .then(() => console.log(`Email: signed in to ${process.env.SMTP_HOST}, ready to send`))
    .catch((e) => console.error(`Email: ${process.env.SMTP_HOST} refused the connection or sign-in, so nothing will be sent.\n${mailHint(e)}`));
};
const server = host ? app.listen(port, host, started) : app.listen(port, started);

const stop = () => server.close(() => void db.close().finally(() => process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
