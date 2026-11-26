import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMENT_TEMPLATES, insertTemplate } from './commentTemplates.ts';

test('template.ini keys are preserved in order', () => {
  assert.deepEqual(
    COMMENT_TEMPLATES.map(template => template.key),
    ['TP_CARIES', 'TP_ABSCESS', 'TP_ROOTCANAL', 'TP_FILLING'],
  );
});

test('English.ini labels map to the four clinical snippets', () => {
  assert.deepEqual(
    COMMENT_TEMPLATES.map(template => template.label),
    ['Caries', 'Abscess', 'Root Canal', 'Filling'],
  );
  assert.deepEqual(
    COMMENT_TEMPLATES.map(template => template.snippet),
    ['Caries', 'Abscess', 'Root Canal', 'Filling'],
  );
});

test('insertTemplate appends the Caries snippet on a new line', () => {
  assert.equal(insertTemplate('Existing', 'TP_CARIES'), 'Existing\nCaries');
});

test('insertTemplate ignores unknown keys and empty comments', () => {
  assert.equal(insertTemplate('Existing', 'TP_UNKNOWN'), 'Existing');
  assert.equal(insertTemplate('', 'TP_FILLING'), 'Filling');
});
