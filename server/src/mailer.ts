import nodemailer from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface Mailer {
  /** false when no SMTP server is configured: messages are printed to the server log instead of sent */
  enabled: boolean;
  send(mail: Mail): Promise<void>;
  /** connects and signs in without sending anything */
  verify(): Promise<void>;
}
export interface SmtpConfig {
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
}

export function createMailer(cfg: SmtpConfig): Mailer {
  if (!cfg.host) {
    return {
      enabled: false,
      verify: async () => {},
      send: async (mail) => {
        console.log(`\n[email not sent: SMTP is not configured]\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
      },
    };
  }
  const port = cfg.port ?? 587;
  // Google shows app passwords in groups of four; the spaces are not part of the password
  const pass = /(^|\.)(gmail|google|googlemail)\.com$/i.test(cfg.host) ? cfg.pass?.replace(/\s+/g, '') : cfg.pass;
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port,
    secure: port === 465,
    auth: cfg.user ? { user: cfg.user, pass: pass ?? '' } : undefined,
    connectionTimeout: 15_000,
    socketTimeout: 20_000,
  });
  const from = cfg.from || cfg.user || 'no-reply@localhost';
  return {
    enabled: true,
    verify: async () => {
      await transport.verify();
    },
    send: async (mail) => {
      await transport.sendMail({ from, ...mail });
    },
  };
}

/** Turns a mail server error into something the person setting it up can act on. */
export function mailHint(e: unknown): string {
  const err = e as { code?: string; responseCode?: number; message?: string };
  if (err.code === 'EAUTH' || err.responseCode === 535) return 'The user name or password was not accepted. For Gmail, SMTP_USER is the full address and SMTP_PASS must be a 16-letter app password from https://myaccount.google.com/apppasswords, not your normal password.';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'EDNS', 'ENOTFOUND'].includes(err.code ?? '')) return `Could not connect (${err.message ?? err.code}). Check SMTP_HOST and SMTP_PORT (465 or 587), and whether your network blocks outgoing mail.`;
  return err.message ?? String(e);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(appName: string, heading: string, body: string, button: { label: string; url: string }, footnote: string) {
  return `<!doctype html><html><body style="margin:0;background:#FAF7F2;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1D2722">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #E8E0D2;border-radius:16px">
<tr><td style="padding:28px 32px 0;font-size:18px;font-weight:700;color:#236650">${esc(appName)}</td></tr>
<tr><td style="padding:16px 32px 0;font-size:22px;font-weight:700;line-height:1.3">${heading}</td></tr>
<tr><td style="padding:12px 32px 0;font-size:15px;line-height:1.6;color:#4B5750">${body}</td></tr>
<tr><td style="padding:24px 32px 0"><a href="${esc(button.url)}" style="display:inline-block;background:#236650;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:10px">${esc(button.label)}</a></td></tr>
<tr><td style="padding:20px 32px 28px;font-size:12px;line-height:1.6;color:#7B857F">${footnote}<br><br>If the button does not work, copy this link into your browser:<br><span style="word-break:break-all">${esc(button.url)}</span></td></tr>
</table></td></tr></table></body></html>`;
}

export const emails = {
  verify(appName: string, to: string, name: string, url: string): Mail {
    return {
      to,
      subject: `Confirm your email for ${appName}`,
      text: `Hello ${name},\n\nConfirm your email address to finish setting up ${appName}:\n${url}\n\nThe link works for 24 hours. If you did not create this account, ignore this message.`,
      html: layout(appName, 'Confirm your email address', `Hello ${esc(name)}, one click finishes setting up your account.`, { label: 'Confirm email', url }, 'The link works for 24 hours. If you did not create this account, you can ignore this message.'),
    };
  },
  reset(appName: string, to: string, name: string, url: string): Mail {
    return {
      to,
      subject: `Reset your ${appName} password`,
      text: `Hello ${name},\n\nChoose a new password here:\n${url}\n\nThe link works for one hour and only once. If you did not ask for this, ignore this message; your password stays the same.`,
      html: layout(appName, 'Choose a new password', `Hello ${esc(name)}, we received a request to reset your password.`, { label: 'Reset password', url }, 'The link works for one hour and only once. If you did not ask for this, ignore this message; your password stays the same.'),
    };
  },
  invite(appName: string, to: string, inviter: string, treeName: string, role: string, url: string): Mail {
    const can = role === 'editor' ? 'view it and add or change people' : 'view it';
    return {
      to,
      subject: `${inviter} invited you to the family tree "${treeName}"`,
      text: `${inviter} invited you to the family tree "${treeName}" on ${appName}. You will be able to ${can}.\n\nOpen the invitation:\n${url}\n\nThe invitation is for ${to}, works once and expires in 14 days.`,
      html: layout(appName, `${esc(inviter)} invited you to “${esc(treeName)}”`, `You have been invited as ${role === 'editor' ? 'an <strong>editor</strong>' : 'a <strong>viewer</strong>'}: you will be able to ${can}.`, { label: 'Open the invitation', url }, `This invitation is for ${esc(to)}, works once and expires in 14 days.`),
    };
  },
};
