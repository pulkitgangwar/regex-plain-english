import type { AST } from '@eslint-community/regexpp';

/** One line of the breakdown. `text` is Markdown. */
export interface Part {
  code: string;
  text: string;
  children: Part[];
  /** Set when the pattern spells out this exact text. */
  literal?: true;
}

export interface Flags {
  ignoreCase: boolean;
  multiline: boolean;
  dotAll: boolean;
}

/** How to name one or several of something, such as "digit" and "digits". */
interface Noun {
  one: string;
  many: string;
}

type ClassNode = AST.CharacterClass | AST.ExpressionCharacterClass;
type ClassItem = AST.CharacterClassElement | AST.ClassSetOperand | AST.ClassIntersection | AST.ClassSubtraction;

/** Inline Markdown code that survives backticks and shows characters that would otherwise be invisible. */
export function code(value: string): string {
  const visible = [...value].map((char) => {
    const point = char.codePointAt(0)!;
    const named = ({ '\n': '\\n', '\r': '\\r', '\t': '\\t', '\f': '\\f', '\v': '\\v', '\0': '\\0' } as Record<string, string>)[char];
    if (named) return named;
    const invisible = point < 0x20 || (point >= 0x7f && point <= 0xa0) || (point >= 0xd800 && point <= 0xdfff) || /[\p{Cf}\p{Zl}\p{Zp}]/u.test(char);
    if (invisible) return `\\u${point.toString(16).padStart(4, '0')}`;
    return char;
  }).join('').replace(/^ +| +$| {2,}/g, (spaces) => '␣'.repeat(spaces.length));
  const longest = Math.max(0, ...[...visible.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = longest ? ' ' : '';
  return `${fence}${pad}${visible}${pad}${fence}`;
}

function literal(value: string): string {
  if (value === ' ') return 'a space';
  if (value === '\t') return 'a tab';
  if (value === '\n') return 'a line break';
  return code(value);
}

export function list(items: string[], word = 'or'): string {
  if (items.length < 2) return items[0] ?? 'nothing';
  return `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`;
}

const range = (item: AST.CharacterClassRange) => `${String.fromCodePoint(item.min.value)}-${String.fromCodePoint(item.max.value)}`;

function describeProperty(node: AST.UnicodePropertyCharacterSet): string {
  const known: Record<string, string> = {
    L: 'letter', Letter: 'letter', Lu: 'uppercase letter', Uppercase_Letter: 'uppercase letter',
    Ll: 'lowercase letter', Lowercase_Letter: 'lowercase letter', N: 'number', Number: 'number',
    Nd: 'digit', P: 'punctuation mark', Punctuation: 'punctuation mark', S: 'symbol', Emoji: 'emoji',
  };
  const name = node.key === 'General_Category' || node.key === 'gc' ? node.value! : node.key;
  const label = known[name] && (node.value === null || name === node.value) ? known[name] : undefined;
  if (label) return `Unicode ${label}`;
  return `character with Unicode property ${code(node.value ? `${node.key}=${node.value}` : node.key)}`;
}

function describeSet(node: AST.CharacterSet, flags: Flags): Noun {
  const plain = (one: string, note = ''): Noun => ({ one: `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}${note}`, many: `${one}s${note}` });
  switch (node.kind) {
    case 'any':
      return flags.dotAll
        ? { one: 'any character, including line breaks', many: 'characters of any kind, including line breaks' }
        : { one: 'any character except a line break', many: 'characters of any kind except line breaks' };
    case 'digit': return node.negate ? plain('non-digit') : plain('digit');
    case 'space': return node.negate ? plain('non-whitespace character') : plain('whitespace character');
    case 'word': return node.negate ? plain('non-word character') : plain('word character', ' (letter, digit or `_`)');
    case 'property': {
      const one = describeProperty(node);
      if (node.negate) return { one: `any character that is not a ${one}`, many: `characters that are not a ${one}` };
      return { one: `a ${one}`, many: one.startsWith('character with') ? one.replace('character', 'characters') : `${one}s` };
    }
  }
}

/** Names something inside a character class, such as `a–z` or "whitespace". */
function describeItem(item: ClassItem, flags: Flags): string {
  switch (item.type) {
    case 'Character': return literal(String.fromCodePoint(item.value));
    case 'CharacterClassRange': return code(`${String.fromCodePoint(item.min.value)}–${String.fromCodePoint(item.max.value)}`);
    case 'CharacterSet':
      if (item.kind === 'space' && !item.negate) return 'whitespace';
      return describeSet(item, flags).many;
    case 'ClassStringDisjunction':
      return list(item.alternatives.map((alternative) => literal(String.fromCodePoint(...alternative.elements.map((e) => e.value)))));
    case 'ClassIntersection': return `${describeItem(item.left, flags)} that are also ${describeItem(item.right, flags)}`;
    case 'ClassSubtraction': return `${describeItem(item.left, flags)} but not ${describeItem(item.right, flags)}`;
    default: return describeClass(item, flags).many;
  }
}

function describeClass(node: ClassNode, flags: Flags): Noun {
  if (node.type === 'ExpressionCharacterClass') {
    const inner = describeItem(node.expression, flags);
    return node.negate
      ? { one: `any character except ${inner}`, many: `characters other than ${inner}` }
      : { one: `one character from ${inner}`, many: `characters from ${inner}` };
  }
  const keys = new Set(node.elements.map((item) =>
    item.type === 'CharacterClassRange' ? range(item) : item.type === 'CharacterSet' ? item.raw : `=${item.raw}`));
  const only = (...expected: string[]) => keys.size === expected.length && expected.every((key) => keys.has(key));

  if (!node.elements.length || only('\\s', '\\S') || only('\\d', '\\D') || only('\\w', '\\W')) {
    const everything = node.negate === !node.elements.length;
    return everything
      ? { one: 'any character, including line breaks', many: 'characters of any kind, including line breaks' }
      : { one: 'nothing (this can never match)', many: 'nothing (this can never match)' };
  }
  if (!node.negate) {
    if (only('0-9') || only('\\d')) return { one: 'a digit', many: 'digits' };
    if (only('a-z', 'A-Z') || (flags.ignoreCase && (only('a-z') || only('A-Z')))) return { one: 'a letter', many: 'letters' };
    if (only('a-z')) return { one: 'a lowercase letter', many: 'lowercase letters' };
    if (only('A-Z')) return { one: 'an uppercase letter', many: 'uppercase letters' };
    if (only('a-z', 'A-Z', '0-9') || (flags.ignoreCase && (only('a-z', '0-9') || only('A-Z', '0-9')))) {
      return { one: 'a letter or digit', many: 'letters or digits' };
    }
  }
  const items = node.elements.map((item) => describeItem(item, flags));
  if (node.negate) return { one: `any character except ${list(items)}`, many: `characters other than ${list(items)}` };
  if (items.length === 1) return { one: node.elements[0]!.type === 'Character' ? items[0]! : `one character from ${items[0]}`, many: `characters from ${items[0]}` };
  return { one: `one of ${list(items)}`, many: `characters from ${list(items, 'and')}` };
}

function countWords({ min, max }: AST.Quantifier): string {
  if (max === 0) return 'zero';
  if (min === max) return `exactly ${min}`;
  if (max === Infinity) return min === 0 ? 'zero or more' : min === 1 ? 'one or more' : `${min} or more`;
  return min === 0 ? `up to ${max}` : `${min} to ${max}`;
}

function describeQuantifier(node: AST.Quantifier, flags: Flags): Part {
  const { element, min, max } = node;
  const lazy = node.greedy || min === max ? '' : ', as few as possible';
  const optional = min === 0 && max === 1;
  if (element.type === 'CharacterSet' || element.type === 'CharacterClass' || element.type === 'ExpressionCharacterClass') {
    const noun = element.type === 'CharacterSet' ? describeSet(element, flags) : describeClass(element, flags);
    const singular = optional || (min === 1 && max === 1);
    const text = singular ? noun.one + (optional ? ' (optional)' : '') : `${countWords(node)} ${noun.many}`;
    return { code: node.raw, text: text + lazy, children: [] };
  }
  const part = describeElement(element, flags);
  const times = optional ? 'optional' : `${countWords(node)} ${min === max && max === 1 ? 'time' : 'times'}`;
  if (element.type === 'CapturingGroup' || element.type === 'Group') {
    const [label, ...rest] = part.text.split(': ');
    // Keep the count beside the group name rather than after its contents.
    const text = `${label} (${times}${lazy})${rest.length ? `: ${rest.join(': ')}` : ''}`;
    return { code: node.raw, text, children: part.children };
  }
  return { code: node.raw, text: `${part.text} (${times}${lazy})`, children: part.children };
}

/** Joins two or three simple steps into one line, so short patterns stay short. */
function joinShort(parts: Part[], source: string): Part[] {
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => part.children.length)) return parts;
  return [{ code: source, text: parts.map((part) => part.text).join(', then '), children: [] }];
}

/** Puts simple contents on the same line as the label, and anything longer underneath it. */
function labelled(source: string, label: string, alternatives: AST.Alternative[], flags: Flags): Part {
  const parts = joinShort(describeAlternatives(alternatives, flags), source);
  const [only] = parts;
  if (only && parts.length === 1) return { code: source, text: `${label}: ${only.text}`, children: only.children };
  return { code: source, text: parts.length ? label : `${label}: nothing`, children: parts };
}

function describeElement(node: Exclude<AST.Element, AST.Quantifier>, flags: Flags): Part {
  const leaf = (text: string): Part => ({ code: node.raw, text, children: [] });
  switch (node.type) {
    case 'Character': return leaf(literal(String.fromCodePoint(node.value)));
    case 'CharacterSet': return leaf(describeSet(node, flags).one);
    case 'CharacterClass':
    case 'ExpressionCharacterClass': return leaf(describeClass(node, flags).one);
    case 'Backreference': {
      return leaf(`the same text that group ${typeof node.ref === 'string' ? code(node.ref) : node.ref} matched`);
    }
    case 'CapturingGroup':
      return labelled(node.raw, `capture group ${node.name ? code(node.name) : captureNumber(node)}`, node.alternatives, flags);
    case 'Group': {
      const { add, remove } = node.modifiers ?? {};
      const inner: Flags = {
        ignoreCase: (flags.ignoreCase || !!add?.ignoreCase) && !remove?.ignoreCase,
        multiline: (flags.multiline || !!add?.multiline) && !remove?.multiline,
        dotAll: (flags.dotAll || !!add?.dotAll) && !remove?.dotAll,
      };
      const note = inner.ignoreCase === flags.ignoreCase ? '' : inner.ignoreCase ? ', ignoring case' : ', matching case';
      return labelled(node.raw, `group${note}`, node.alternatives, inner);
    }
    case 'Assertion':
      switch (node.kind) {
        case 'start': return leaf(flags.multiline ? 'start of a line' : 'start of the text');
        case 'end': return leaf(flags.multiline ? 'end of a line' : 'end of the text');
        case 'word': return leaf(node.negate ? 'not at a word boundary' : 'word boundary');
        case 'lookahead':
          return labelled(node.raw, node.negate ? 'only if not followed by' : 'only if followed by', node.alternatives, flags);
        case 'lookbehind':
          return labelled(node.raw, node.negate ? 'only if not preceded by' : 'only if preceded by', node.alternatives, flags);
      }
  }
}

function patternOf(node: AST.Node): AST.Pattern {
  let current: AST.Node = node;
  while (current.type !== 'Pattern') current = current.parent as AST.Node;
  return current;
}

export function capturingGroups(node: AST.Node): AST.CapturingGroup[] {
  const own = node.type === 'CapturingGroup' ? [node] : [];
  if (node.type === 'Quantifier') return capturingGroups(node.element);
  if (node.type === 'Alternative') return node.elements.flatMap(capturingGroups);
  if ('alternatives' in node && node.type !== 'ClassStringDisjunction') {
    return [...own, ...node.alternatives.flatMap(capturingGroups)];
  }
  return own;
}

const captureNumber = (node: AST.CapturingGroup) => capturingGroups(patternOf(node)).indexOf(node) + 1;

function describeSequence(elements: AST.Element[], flags: Flags): Part[] {
  const parts: Part[] = [];
  let run: AST.Character[] = [];
  const flush = () => {
    if (run.length) parts.push({ code: run.map((c) => c.raw).join(''), text: literal(String.fromCodePoint(...run.map((c) => c.value))), children: [], literal: true });
    run = [];
  };
  for (const element of elements) {
    if (element.type === 'Character') {
      run.push(element);
      continue;
    }
    flush();
    parts.push(element.type === 'Quantifier' ? describeQuantifier(element, flags) : describeElement(element, flags));
  }
  flush();
  return parts;
}

function describeAlternatives(alternatives: AST.Alternative[], flags: Flags): Part[] {
  const options = alternatives.map((alternative) => ({ source: alternative.raw, parts: describeSequence(alternative.elements, flags) }));
  if (options.length === 1) return options[0]!.parts;
  const source = options.map((option) => option.source).join('|');
  const literals = alternatives.every(({ elements }) => elements.length && elements.every((element) => element.type === 'Character'));
  if (literals) return [{ code: source, text: list(options.map((option) => option.parts[0]!.text)), children: [] }];
  return [{
    code: source,
    text: 'any one of these',
    children: options.map(({ source: raw, parts: steps }): Part => {
      const parts = joinShort(steps, raw);
      if (parts.length === 1) return parts[0]!;
      return { code: raw, text: parts.length ? 'all of, in order' : 'nothing at all', children: parts };
    }),
  }];
}

export function explain(pattern: AST.Pattern, flags: Flags): Part[] {
  return describeAlternatives(pattern.alternatives, flags);
}

const FLAG_TEXT: Record<string, string> = {
  d: 'record where each group matched',
  g: 'find every match',
  i: 'ignore case',
  m: '`^` and `$` match at every line',
  s: '`.` also matches line breaks',
  u: 'full Unicode',
  v: 'full Unicode, with set operations in classes',
  y: 'match only at `lastIndex`',
};

export const explainFlags = (flags: string): string[] => [...flags].map((flag) => `${code(flag)} ${FLAG_TEXT[flag] ?? 'unknown'}`);
