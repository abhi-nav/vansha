import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecretBox } from '../src/secrets.js';
import { mailHint } from '../src/mailer.js';

test('sealed keys open only with the same secret and for the same person', () => {
  const box = createSecretBox('one');
  const sealed = box.seal('sk-test', 'user-a');
  assert.equal(box.open(sealed, 'user-a'), 'sk-test');
  assert.notEqual(sealed, box.seal('sk-test', 'user-a'));
  assert.throws(() => box.open(sealed, 'user-b'));
  assert.throws(() => createSecretBox('two').open(sealed, 'user-a'));
});

test('a rejected mail sign-in points to app passwords', () => {
  assert.match(mailHint({ code: 'EAUTH' }), /app password/);
});
