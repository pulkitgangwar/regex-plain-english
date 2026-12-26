import { RegExpParser } from '@eslint-community/regexpp';
import { code, explain, explainFlags, type Part } from './explain.ts';
import type { Regex } from './python.ts';
import { sampleMatch, type Sample } from './sample.ts';

export interface Explanation {
  parts: Part[];
  flags: string[];
  sample: Sample | undefined;
}

const MAX_LINES = 40;
const MAX_CODE = 32;
const MAX_SAMPLE = 300;

/** Throws a SyntaxError when the pattern or its flags are invalid. */
export function analyze({ pattern, flags }: Regex): Explanation {
  const parser = new RegExpParser();
  const parsed = parser.parseFlags(flags);
  const ast = parser.parsePattern(pattern, 0, pattern.length, { unicode: parsed.unicode, unicodeSets: parsed.unicodeSets });
  return { parts: explain(ast, parsed), flags: explainFlags(flags), sample: sampleMatch(ast, pattern, flags) };
}

const clip = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
/** Names the exact text a part stands for, unless it already reads as words, like "a space". */
const describe = (part: Part) => (part.literal && !part.text.startsWith('a ') ? `The text ${part.text}` : capitalize(part.text));
const capitalize = (text: string) => text.replace(/^[a-z]/, (letter) => letter.toUpperCase());

function countLines(parts: Part[]): number {
  return parts.reduce((total, part) => total + 1 + countLines(part.children), 0);
}

function renderParts(parts: Part[]): string {
  const lines: string[] = [];
  const visit = (part: Part, depth: number) => {
    if (lines.length < MAX_LINES) lines.push(`${'  '.repeat(depth)}- ${code(clip(part.code, MAX_CODE))} ${describe(part)}`);
    for (const child of part.children) visit(child, depth + 1);
  };
  for (const part of parts) visit(part, 0);
  const hidden = countLines(parts) - lines.length;
  if (hidden > 0) lines.push(`\n…and ${hidden} more parts`);
  return lines.join('\n');
}

function renderSample(sample: Sample | undefined): string {
  if (!sample) return '**Sample match** Could not find one for this pattern.';
  if (!sample.match) return '**Sample match** Matches an empty string.';
  const context = sample.text === sample.match ? '' : ` in ${code(clip(sample.text, MAX_SAMPLE))}`;
  const lines = [`**Sample match** ${code(clip(sample.match, MAX_SAMPLE))}${context}`];
  if (sample.groups.length) {
    lines.push(sample.groups.map(({ name, value }) => `group ${/^\d+$/.test(name) ? name : code(name)} = ${value ? code(clip(value, 60)) : 'empty'}`).join(', '));
  }
  return lines.map((line, i) => (i ? capitalize(line) : line)).join('  \n');
}

export function toMarkdown({ parts, flags, sample }: Explanation): string {
  // The sample comes first because VS Code cuts off the bottom of a tall hover.
  const sections = [renderSample(sample), '**Breakdown**', parts.length ? renderParts(parts) : 'Matches an empty string.'];
  if (flags.length) sections.push(`**Flags** ${flags.join(', ')}`);
  return sections.join('\n\n');
}
