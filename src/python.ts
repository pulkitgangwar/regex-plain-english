export interface Regex {
  pattern: string;
  flags: string;
}

const PYTHON_FLAGS: Record<string, string> = {
  I: 'i', IGNORECASE: 'i', M: 'm', MULTILINE: 'm', S: 's', DOTALL: 's', X: 'x', VERBOSE: 'x',
};

export const pythonFlag = (name: string): string => PYTHON_FLAGS[name] ?? '';

/** Resolves escapes in a non-raw Python string. Unknown escapes such as "\d" keep their backslash. */
export function unescapePython(body: string): string {
  const simple: Record<string, string> = {
    n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '\n': '',
  };
  return body.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|([0-7]{1,3})|([\s\S]))/g, (all, hex, unicode, octal, char) => {
    if (hex ?? unicode) return String.fromCharCode(parseInt(hex ?? unicode, 16));
    if (octal) return String.fromCharCode(parseInt(octal, 8));
    return simple[char] ?? all;
  });
}

/**
 * Rewrites Python regex syntax as the JavaScript equivalent, so one parser covers both.
 * The "x" (verbose) flag is accepted here and removed from the result.
 */
export function fromPython({ pattern, flags }: Regex): Regex {
  const inline = /^\(\?([aiLmsux]+)\)/.exec(pattern);
  const all = new Set([...flags, ...(inline?.[1] ?? '')].filter((flag) => 'imsx'.includes(flag)));
  const verbose = all.delete('x');
  const multiline = all.has('m');
  let source = inline ? pattern.slice(inline[0].length) : pattern;
  let out = '';
  let inClass = false;

  while (source) {
    let taken = 1;
    let text = source[0]!;
    const replace = (regex: RegExp, to: (match: RegExpExecArray) => string): boolean => {
      const match = regex.exec(source);
      if (!match) return false;
      taken = match[0].length;
      text = to(match);
      return true;
    };

    if (source[0] === '\\') {
      // Without "m", ^ and $ already mean the edges of the whole text.
      const edge = (symbol: string) => (multiline ? `(?-m:${symbol})` : symbol);
      const done = (!inClass && (replace(/^\\A/, () => edge('^')) || replace(/^\\[Zz]/, () => edge('$'))))
        || replace(/^\\a/, () => '\\x07');
      if (!done) replace(/^\\[\s\S]?/, (match) => match[0]);
    } else if (inClass) {
      if (text === ']') inClass = false;
      else if (text === '[') text = '\\[';
    } else if (text === '[') {
      inClass = true;
      // Python reads a leading "]" as a literal. JavaScript would close the class.
      replace(/^\[(\^?)(\]?)/, (match) => `[${match[1]}${match[2] ? '\\]' : ''}`);
    } else if (verbose && /\s/.test(text)) {
      text = '';
    } else if (verbose && text === '#') {
      replace(/^.*/, () => '');
    } else {
      void (replace(/^\(\?P</, () => '(?<')
        || replace(/^\(\?P=(\w+)\)/, (match) => `\\k<${match[1]}>`)
        || replace(/^\(\?#[^)]*\)/, () => '')
        || replace(/^\{,(\d+)\}/, (match) => `{0,${match[1]}}`));
    }
    out += text;
    source = source.slice(taken);
  }
  return { pattern: out, flags: [...all].join('') };
}
