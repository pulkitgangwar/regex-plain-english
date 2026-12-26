import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findRegexes } from '../src/find.ts';

const find = (text: string, language = 'typescript') => findRegexes(text, language).map(({ pattern, flags }) => `/${pattern}/${flags}`);

test('finds literals and their exact range', () => {
  const text = 'const a = /ab+c/gi;';
  const [found] = findRegexes(text, 'typescript');
  assert.equal(text.slice(found!.start, found!.end), '/ab+c/gi');
  assert.deepEqual(find('x.replace(/[/\\]]+/g, "")'), ['/[/\\]]+/g']);
  assert.deepEqual(find('#!/usr/bin/env node\nf(/a/)'), ['/a/']);
});

test('tells a regex from a division', () => {
  for (const text of ['a / b / c', 'f(1) / 2 / 3', 'a[0] / b / c', 'i++ / 2 / g', 'total! / 2 / g', '`x` / 2 / g', 'o.in / 2 / g']) {
    assert.deepEqual(find(text), [], text);
  }
  for (const text of ['return /a/', 'x => /a/', 'if (x) /a/.test(y)', '!/a/.test(y)', '{\n}\n/a/.test(y)', 'typeof /a/']) {
    assert.deepEqual(find(text), ['/a/'], text);
  }
});

test('ignores strings, comments and JSX tags', () => {
  assert.deepEqual(find('"/a/" + \'/b/\' // /c/\n/* /d/ */'), []);
  assert.deepEqual(find('<p>don\'t</p><br /><Foo a={x} /><a href="/x/y">z</a>'), []);
  assert.deepEqual(find('`${s.replace(/a/g, `${/b/}`)} /c/`'), ['/a/g', '/b/']);
});

test('reads RegExp constructor strings, but not patterns built from pieces', () => {
  assert.deepEqual(find('new RegExp("^\\\\d+$", "gi")'), ['/^\\d+$/gi']);
  assert.deepEqual(find('RegExp(String.raw`\\d+`)'), ['/\\d+/']);
  assert.deepEqual(find('new RegExp("a" + b)'), []);
  assert.deepEqual(find('new RegExp(`a${b}`)'), []);
});

test('only looks inside script tags in markup', () => {
  const text = '<p>/a/</p><script lang="ts">\nconst x = /b/;\n</script>';
  assert.deepEqual(find(text, 'vue'), ['/b/']);
  const [found] = findRegexes(text, 'vue');
  assert.equal(text.slice(found!.start, found!.end), '/b/');
});

test('python: reads re calls, joined strings and flags', () => {
  assert.deepEqual(find('re.compile(r"\\d+", re.I | re.MULTILINE)', 'python'), ['/\\d+/im']);
  assert.deepEqual(find('re.sub(\n  r"a"  # first\n  "\\tb", "", s)', 'python'), ['/a\tb/']);
  assert.deepEqual(find('re.compile(r"""\n  \\d+  # digits\n  [ #]\n""", re.X)', 'python'), ['/\\d+[ #]/']);
  assert.deepEqual(find('re.compile(rf"{x}\\d")\nprint("re.compile(1)")\nre.compile(a + "b")', 'python'), []);
});

test('python: rewrites syntax that JavaScript spells differently', () => {
  assert.deepEqual(find('re.match(r"(?i)\\A(?P<y>\\d{,4})(?P=y)\\Z", s)', 'python'), ['/^(?<y>\\d{0,4})\\k<y>$/i']);
  assert.deepEqual(find('re.match(r"\\A[]a[](?#note)", s, re.M)', 'python'), ['/(?-m:^)[\\]a\\[]/m']);
});
