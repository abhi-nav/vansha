import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideReply } from '../src/assistant.js';

test('guide mode answers common questions without a model', () => {
  assert.match(guideReply('How do I share this with my cousin?', [], [], 'owner'), /Share/);
  assert.match(guideReply('how do I add people', [], [], 'owner'), /Start with yourself/);
  assert.match(guideReply('how do I add people', [], [], 'viewer'), /view-only/);
  assert.match(guideReply('I mistakenly added Indra as a child, how do I make her a sibling', [], [], 'owner'), /two-arrows/);
});
