import assert from 'node:assert/strict';
import { test } from 'node:test';
import { code, type Part } from '../src/explain.ts';
import { analyze, toMarkdown } from '../src/render.ts';

const run = (pattern: string, flags = '') => analyze({ pattern, flags });
const texts = (parts: Part[]): unknown[] => parts.map((part) => (part.children.length ? [part.text, texts(part.children)] : part.text));
const explained = (pattern: string, flags = '') => texts(run(pattern, flags).parts);

test('explains anchors, counts and groups', () => {
  assert.deepEqual(explained('^(\\d{4})-(?<m>\\d{1,2})$'), [
    'start of the text', 'capture group 1: exactly 4 digits', '`-`', 'capture group `m`: 1 to 2 digits', 'end of the text',
  ]);
  assert.deepEqual(explained('a?b*?(?:cd)+'), ['`a` (optional)', '`b` (zero or more times, as few as possible)', 'group (one or more times): `cd`']);
  assert.deepEqual(explained('^', 'm'), ['start of a line']);
});

test('explains character classes', () => {
  assert.deepEqual(explained('[a-zA-Z][0-9][^"\\s][\\s\\S][-.]+'), [
    'a letter', 'a digit', 'any character except `"` or whitespace', 'any character, including line breaks',
    'one or more characters from `-` and `.`',
  ]);
  assert.deepEqual(explained('[a-z]'), ['a lowercase letter']);
  assert.deepEqual(explained('[a-z]', 'i'), ['a letter']);
  assert.deepEqual(explained('.', 's'), ['any character, including line breaks']);
  assert.deepEqual(explained('[^][]'), ['any character, including line breaks', 'nothing (this can never match)']);
});

test('explains alternatives, lookarounds and backreferences', () => {
  assert.deepEqual(explained('(?:png|gif)'), ['group: `png` or `gif`']);
  assert.deepEqual(explained('a|\\d+x'), [['any one of these', ['`a`', 'one or more digits, then `x`']]]);
  assert.deepEqual(explained('(?<!\\$)(a)\\1(?=b)'), [
    'only if not preceded by: `$`', 'capture group 1: `a`', 'the same text that group 1 matched', 'only if followed by: `b`',
  ]);
});

test('joins short steps and nests long ones', () => {
  assert.deepEqual(explained('(?:\\.\\d{2})?'), ['group (optional): `.`, then exactly 2 digits']);
  assert.deepEqual(explained('(a\\db\\d)'), [['capture group 1', ['`a`', 'a digit', '`b`', 'a digit']]]);
});

test('samples match the pattern they came from', () => {
  const patterns: [string, string?][] = [
    ['^(\\d{4})-(0[1-9]|1[0-2])-(\\d{2})$'], ['^[\\w.+-]+@[\\w-]+\\.[a-z]{2,}$', 'i'], ['(["\'])(?:\\\\.|(?!\\1).)*\\1'],
    ['^(?=.*[A-Z])(?=.*\\d)(?=.*[!@#$]).{8,}$'], ['^#(?:[\\da-f]{3}){1,2}$', 'i'], ['\\p{Script=Greek}+', 'u'], ['\\Bfoo\\B'],
    ['^(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\.(?!$)|$)){4}$'], ['[\\p{L}--[a-z]]{3}', 'v'], ['foo$\\n^bar', 'gmy'],
  ];
  for (const [pattern, flags = ''] of patterns) {
    const { sample } = run(pattern, flags);
    assert.ok(sample?.match, pattern);
    assert.equal(new RegExp(pattern, flags.replace(/[gy]/g, '')).exec(sample.text)?.[0], sample.match, pattern);
  }
});

test('shows the context a lookaround needs', () => {
  const { sample } = run('(?<=\\$)\\d+');
  assert.deepEqual([sample?.text, sample?.match], ['$123', '123']);
});

test('gives up quickly on impossible, huge and catastrophic patterns', () => {
  for (const pattern of ['a^b', 'x{999999}', '(?:x{900}){900}', '^(?:a+)+(?=b)(?!b)$', '^(?=(a+)+$)(?:a|b){25,}c$']) {
    const start = performance.now();
    assert.equal(run(pattern).sample, undefined, pattern);
    assert.ok(performance.now() - start < 1000, pattern);
  }
});

test('rejects invalid patterns and flags', () => {
  assert.throws(() => run('('), SyntaxError);
  assert.throws(() => run('a', 'q'), SyntaxError);
});

test('markdown keeps backticks, edge spaces and control characters readable', () => {
  assert.equal(code('a`b'), '`` a`b ``');
  assert.equal(code(' a\n\u200b'), '`␣a\\n\\u200b`');
  const markdown = toMarkdown(run('^- (a)$', 'g'));
  assert.match(markdown, /^- `-␣` The text `-␣`$/m);
  assert.match(markdown, /^\*\*Sample match\*\* `- a` {2}\nGroup 1 = `a`/);
  assert.match(markdown, /\*\*Flags\*\* `g` find every match/);
});

test('long breakdowns are cut short', () => {
  const markdown = toMarkdown(run('(a)'.repeat(60)));
  assert.match(markdown, /…and 20 more parts/);
});
