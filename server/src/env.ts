import fs from 'node:fs';
import path from 'node:path';
import type { SmtpConfig } from './mailer.js';

/** Minimal .env loader: KEY=value lines; values already in the environment win. */
export function loadEnv(root: string) {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
}

export const smtpFromEnv = (): SmtpConfig => ({
  host: process.env.SMTP_HOST || undefined,
  port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined,
  user: process.env.SMTP_USER || undefined,
  pass: process.env.SMTP_PASS || undefined,
  from: process.env.MAIL_FROM || undefined,
});
