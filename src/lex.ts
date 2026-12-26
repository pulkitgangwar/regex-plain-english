export interface Token {
  kind: 'word' | 'punct' | 'string' | 'regex';
  start: number;
  end: number;
  text: string;
  /** For strings: the source between the quotes. Undefined when unterminated or interpolated. */
  body?: string;
  /** For Python strings: the lowercased prefix, such as "r". */
  prefix?: string;
}

const WORD = /[\w$\u0080-\uffff]+/y;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^\\/[\r\n])+\/[a-zA-Z]*/y;
const EXPRESSION_KEYWORDS = new Set([
  'await', 'case', 'default', 'delete', 'do', 'else', 'extends', 'in', 'instanceof', 'new', 'of',
  'return', 'throw', 'typeof', 'void', 'yield',
]);
const CONDITION_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

function matchAt(regex: RegExp, text: string, index: number): string | undefined {
  regex.lastIndex = index;
  return regex.exec(text)?.[0];
}

function endOfLine(text: string, index: number): number {
  const end = text.indexOf('\n', index);
  return end < 0 ? text.length : end;
}

/** Tokenizes just enough JavaScript or TypeScript to tell a regex from a division, string or comment. */
export function lexJavaScript(text: string, from = 0, to = text.length): Token[] {
  const tokens: Token[] = [];
  const parens: boolean[] = [];
  const braces: ('block' | 'template')[] = [];
  let closedCondition = false;
  let i = from === 0 && text.startsWith('#!') ? endOfLine(text, 0) : from;

  const push = (kind: Token['kind'], start: number, end: number, body?: string) => {
    tokens.push({ kind, start, end, text: text.slice(start, end), body });
    i = end;
  };

  const regexAllowed = (at: number): boolean => {
    const previous = tokens.at(-1);
    if (!previous) return true;
    if (previous.kind === 'word') return isLastKeyword(EXPRESSION_KEYWORDS);
    if (previous.kind !== 'punct') return false;
    const before = tokens.at(-2);
    const adjacent = before?.end === previous.start;
    switch (previous.text) {
      case ')': return closedCondition;
      case ']': case '<': case '.': return false;
      // Only an arrow: a bare ">" is almost always the end of a JSX tag.
      case '>': return adjacent && before?.text === '=';
      // Code after a block, never the "/>" that follows a JSX expression.
      case '}': return text[at + 1] !== '>' && text.slice(previous.end, at).includes('\n');
      case '+': case '-': return !(adjacent && before?.text === previous.text);
      // A non-null assertion, as in "total! / 2".
      case '!': return !(adjacent && before && (/[)\]]/.test(before.text) || (before.kind === 'word' && !EXPRESSION_KEYWORDS.has(before.text))));
      default: return true;
    }
  };

  const isLastKeyword = (words: Set<string>) => {
    const last = tokens.at(-1);
    return last?.kind === 'word' && words.has(last.text) && tokens.at(-2)?.text !== '.';
  };

  const readTemplate = (start: number, bodyStart: number, opening: boolean) => {
    let j = bodyStart;
    while (j < to) {
      const c = text[j];
      if (c === '\\') { j += 2; continue; }
      if (c === '`') { push('string', start, j + 1, opening ? text.slice(bodyStart, j) : undefined); return; }
      if (c === '$' && text[j + 1] === '{') {
        braces.push('template');
        push('punct', start, j + 2);
        return;
      }
      j++;
    }
    push('string', start, to);
  };

  while (i < to) {
    const c = text[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && text[i + 1] === '/') { i = endOfLine(text, i); continue; }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? to : end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < to && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? (text[j + 1] === '\r' ? 3 : 2) : 1;
      if (text[j] === c) push('string', i, j + 1, text.slice(i + 1, j));
      else push('string', i, Math.min(j, to));
      continue;
    }
    if (c === '`') { readTemplate(i, i + 1, true); continue; }
    if (c === '/' && regexAllowed(i)) {
      const regex = matchAt(REGEX, text, i);
      if (regex) { push('regex', i, i + regex.length); continue; }
    }
    const word = matchAt(WORD, text, i);
    if (word) { push('word', i, i + word.length); continue; }
    if (c === '(') parens.push(isLastKeyword(CONDITION_KEYWORDS));
    else if (c === ')') closedCondition = parens.pop() ?? false;
    else if (c === '{') braces.push('block');
    else if (c === '}' && braces.pop() === 'template') { readTemplate(i, i + 1, false); continue; }
    push('punct', i, i + 1);
  }
  return tokens;
}

const PYTHON_STRING = /([a-zA-Z]{0,2})('''|"""|'|")/y;

export function lexPython(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#') { i = endOfLine(text, i); continue; }
    PYTHON_STRING.lastIndex = i;
    const string = PYTHON_STRING.exec(text);
    if (string) {
      const quote = string[2]!;
      const bodyStart = i + string[0].length;
      let j = bodyStart;
      while (j < text.length && !text.startsWith(quote, j) && (quote.length === 3 || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
      const closed = text.startsWith(quote, j);
      const end = Math.min(closed ? j + quote.length : j, text.length);
      tokens.push({
        kind: 'string', start: i, end, text: text.slice(i, end),
        body: closed ? text.slice(bodyStart, j) : undefined, prefix: string[1]!.toLowerCase(),
      });
      i = end;
      continue;
    }
    const word = matchAt(WORD, text, i);
    const end = i + (word?.length ?? 1);
    tokens.push({ kind: word ? 'word' : 'punct', start: i, end, text: text.slice(i, end) });
    i = end;
  }
  return tokens;
}
