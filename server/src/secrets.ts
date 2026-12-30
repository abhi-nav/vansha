import crypto from 'node:crypto';

/** Encrypts small secrets (AI keys) before they are written to the database. */
export interface SecretBox {
  seal(plain: string, context: string): string;
  /** throws if the value was sealed with a different secret or for a different context */
  open(sealed: string, context: string): string;
}

export function createSecretBox(secret: string): SecretBox {
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, 'vansha', 'ai-key-encryption', 32));
  return {
    seal(plain, context) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      // the context (user id) is authenticated, so a row copied to another user cannot be opened
      c.setAAD(Buffer.from(context));
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join('.');
    },
    open(sealed, context) {
      const [v, iv, tag, body] = sealed.split('.');
      if (v !== 'v1') throw new Error('Unknown secret format');
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
      d.setAAD(Buffer.from(context));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
    },
  };
}
