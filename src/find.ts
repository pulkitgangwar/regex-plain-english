import { lexJavaScript, lexPython, type Token } from './lex.ts';
import { fromPython, pythonFlag, unescapePython, type Regex } from './python.ts';

export interface FoundRegex extends Regex {
  start: number;
  end: number;
}

const SCRIPT_LANGUAGES = new Set(['javascript', 'javascriptreact', 'typescript', 'typescriptreact']);
const MARKUP_LANGUAGES = new Set(['vue', 'svelte', 'html']);

export const LANGUAGES = [...SCRIPT_LANGUAGES, ...MARKUP_LANGUAGES, 'python'];

/** Splits "/ab+c/gi" into its pattern and flags. */
export function parseLiteral(source: string): Regex | undefined {
  const match = /^\/([\s\S]+)\/([a-z]*)$/i.exec(source);
  return match ? { pattern: match[1]!, flags: match[2]! } : undefined;
}

/** Resolves the escapes in a JavaScript string body. */
export function unescapeJavaScript(body: string): string {
  const simple: Record<string, string> = {
    n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '', '\r\n': '',
  };
  return body.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|u\{([\da-fA-F]{1,6})\}|(\r\n|[\s\S]))/g, (all, hex, unicode, point, char) => {
    const code = parseInt(hex ?? unicode ?? point, 16);
    if (!Number.isNaN(code)) return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    return simple[char] ?? char;
  });
}

const isArgumentEnd = (token: Token | undefined) => token?.text === ',' || token?.text === ')';

function findInScript(text: string, from?: number, to?: number): FoundRegex[] {
  const found: FoundRegex[] = [];
  const tokens = lexJavaScript(text, from, to);
  tokens.forEach((token, k) => {
    if (token.kind === 'regex') {
      const regex = parseLiteral(token.text);
      if (regex) found.push({ ...regex, start: token.start, end: token.end });
      return;
    }
    // new RegExp("..."), RegExp(`...`) or RegExp(String.raw`...`). Anything built from pieces is skipped.
    if (token.kind !== 'string' || token.body === undefined || !isArgumentEnd(tokens[k + 1])) return;
    const raw = tokens.slice(Math.max(0, k - 3), k).map((t) => t.text).join('') === 'String.raw';
    const open = raw ? k - 4 : k - 1;
    if (tokens[open]?.text !== '(' || tokens[open - 1]?.text !== 'RegExp') return;
    const flags = tokens[k + 1]!.text === ',' ? tokens[k + 2] : undefined;
    found.push({
      pattern: raw ? token.body : unescapeJavaScript(token.body),
      flags: flags?.kind === 'string' ? (flags.body ?? '') : '',
      start: token.start,
      end: token.end,
    });
  });
  return found;
}

const PYTHON_CALLS = new Set(['compile', 'match', 'fullmatch', 'search', 'sub', 'subn', 'split', 'findall', 'finditer']);

function findInPython(text: string): FoundRegex[] {
  const found: FoundRegex[] = [];
  const tokens = lexPython(text);
  for (let k = 0; k < tokens.length; k++) {
    if (tokens[k]!.text !== '(') continue;
    const name = tokens[k - 1]?.text ?? '';
    const isCall = PYTHON_CALLS.has(name) && tokens[k - 2]?.text === '.' && /^(re|regex)$/.test(tokens[k - 3]?.text ?? '');
    if (!isCall && name !== 're_path') continue;

    // Adjacent string literals are one string in Python.
    let next = k + 1;
    const parts: Token[] = [];
    while (tokens[next]?.kind === 'string') parts.push(tokens[next++]!);
    if (!parts.length || !isArgumentEnd(tokens[next])) continue;
    if (parts.some((part) => part.body === undefined || /[ft]/.test(part.prefix ?? ''))) continue;

    let flags = '';
    for (let depth = 1; next < tokens.length && depth > 0; next++) {
      const token = tokens[next]!;
      if (token.text === '(') depth++;
      else if (token.text === ')') depth--;
      else if (tokens[next - 1]?.text === '.' && /^(re|regex)$/.test(tokens[next - 2]?.text ?? '')) flags += pythonFlag(token.text);
    }
    const pattern = parts.map((part) => (part.prefix?.includes('r') ? part.body! : unescapePython(part.body!))).join('');
    found.push({ ...fromPython({ pattern, flags }), start: parts[0]!.start, end: parts.at(-1)!.end });
  }
  return found;
}

export function findRegexes(text: string, languageId: string): FoundRegex[] {
  if (SCRIPT_LANGUAGES.has(languageId)) return findInScript(text);
  if (languageId === 'python') return findInPython(text);
  if (!MARKUP_LANGUAGES.has(languageId)) return [];
  return [...text.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script/gi)].flatMap((match) => {
    const start = match.index + match[1]!.length;
    return findInScript(text, start, start + match[2]!.length);
  });
}
