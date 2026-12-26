import { createContext, Script } from 'node:vm';
import type { AST } from '@eslint-community/regexpp';
import { capturingGroups } from './explain.ts';

export interface Sample {
  /** The full text that was tested. Wider than `match` when a lookaround needs context. */
  text: string;
  match: string;
  groups: { name: string; value: string }[];
}

const WORDS = ['hello', 'world', 'sample', 'text', 'foo', 'bar', 'HELLO', 'WORLD', 'FOO'];
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const EXTRA = [...'\t\n\réñüßЖяαΩאب中あア한€£©™“”–—…😀🎉👍'];
const KINDS = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/];
const MAX_LENGTH = 2000;
const MAX_ATTEMPTS = 400;
const BUDGET_MS = 150;

class TooLong extends Error {}

// A timeout is the only way to stop a pattern that backtracks forever, and only vm offers one.
const sandbox = createContext({ p: '', f: '', t: '' });
const script = new Script('new RegExp(p, f).exec(t)');

export function safeExec(pattern: string, flags: string, text: string, timeout = 40): RegExpExecArray | null {
  Object.assign(sandbox, { p: pattern, f: flags, t: text });
  return script.runInContext(sandbox, { timeout }) as RegExpExecArray | null;
}

interface Style {
  /** Readable words and digits, the fewest repeats, or anything goes. */
  mode: 'pretty' | 'minimal' | 'random';
  /** Whether to write out what a lookaround asks for, or trust the rest of the pattern to satisfy it. */
  lookarounds: 'write' | 'skip' | 'random';
}

class Generator {
  private readonly pools: Map<string, string[]>;
  private readonly captured = new Map<AST.CapturingGroup, string>();
  private readonly flags: string;
  private readonly style: Style;
  private seed: number;
  private digits = 0;
  private words = 0;
  private length = 0;

  constructor(flags: string, style: Style, seed: number, pools: Map<string, string[]>) {
    this.flags = flags.replace(/[^iuvs]/g, '');
    this.style = style;
    this.seed = seed + 1;
    this.pools = pools;
  }

  private random(limit: number): number {
    this.seed = (this.seed * 48271) % 2147483647;
    return this.seed % limit;
  }

  private emit(text: string): string {
    this.length += text.length;
    if (this.length > MAX_LENGTH) throw new TooLong();
    return text;
  }

  alternatives(options: AST.Alternative[]): string {
    const pick = this.style.mode === 'random' ? this.random(options.length) : 0;
    return (options[pick]?.elements ?? []).map((element) => this.element(element)).join('');
  }

  private element(node: AST.Element): string {
    switch (node.type) {
      case 'Character': return this.emit(String.fromCodePoint(node.value));
      case 'CharacterSet':
      case 'CharacterClass':
      case 'ExpressionCharacterClass': return this.emit(this.characters(node, 1, 1));
      case 'Backreference': {
        const groups = Array.isArray(node.resolved) ? node.resolved : [node.resolved];
        return this.emit(groups.map((group) => this.captured.get(group)).find((text) => text !== undefined) ?? '');
      }
      case 'Group': return this.alternatives(node.alternatives);
      case 'CapturingGroup': {
        const text = this.alternatives(node.alternatives);
        this.captured.set(node, text);
        return text;
      }
      case 'Assertion': {
        if ((node.kind !== 'lookahead' && node.kind !== 'lookbehind') || node.negate) return '';
        const { lookarounds } = this.style;
        const write = lookarounds === 'write' || (lookarounds === 'random' && this.random(2) === 0);
        return write ? this.alternatives(node.alternatives) : '';
      }
      case 'Quantifier': return this.quantifier(node);
    }
  }

  private quantifier({ min, max, element }: AST.Quantifier): string {
    if (element.type === 'CharacterSet' || element.type === 'CharacterClass' || element.type === 'ExpressionCharacterClass') {
      return this.emit(this.characters(element, min, max));
    }
    const count = this.style.mode === 'pretty' ? Math.min(max, Math.max(min, 1))
      : this.style.mode === 'minimal' ? min
      : min + this.random(Math.min(max - min, 3) + 1);
    let text = '';
    for (let i = 0; i < count; i++) text += this.element(element);
    return text;
  }

  private characters(node: AST.CharacterSet | AST.CharacterClass | AST.ExpressionCharacterClass, min: number, max: number): string {
    if (min > MAX_LENGTH) throw new TooLong();
    const pool = this.pool(node);
    if (!pool.length) return '';
    if (this.style.mode === 'random') {
      const count = min + this.random(Math.min(max - min, 8) + 1);
      return Array.from({ length: count }, () => {
        // Choose a kind first, so that symbols do not crowd out digits.
        const kinds = KINDS.map((kind) => pool.filter((char) => kind.test(char))).filter((chars) => chars.length);
        const chars = kinds[this.random(kinds.length)]!;
        return chars[this.random(chars.length)]!;
      }).join('');
    }

    const letters = pool.filter((char) => /[a-z]/i.test(char));
    const digits = pool.filter((char) => /[0-9]/.test(char));
    if (this.style.mode === 'pretty' && max > 1 && letters.length) {
      const allowed = new Set(pool);
      const fits = (word: string) => word.length >= min && word.length <= max && [...word].every((char) => allowed.has(char));
      if (min >= 6 && fits('Passw0rd!')) return 'Passw0rd!';
      const words = WORDS.filter(fits);
      if (words.length) return words[this.words++ % words.length]!;
    }
    const count = this.style.mode === 'minimal' ? min
      : !letters.length && !digits.length ? Math.min(max, Math.max(min, 1))
      : Math.min(max, Math.max(min, 3));
    let text = '';
    for (let i = 0; i < count; i++) {
      const useDigit = digits.length && (!letters.length || i % 2 === 1);
      if (useDigit) text += this.nextDigit(digits);
      else if (letters.length) text += letters[i % letters.length]!;
      else text += pool.find((char) => char !== ' ' || pool.length === 1 || /\s/.test(pool[1]!)) ?? pool[0]!;
    }
    return text;
  }

  /** Counts 1, 2, 3 across the whole sample, skipping digits the class rejects. */
  private nextDigit(allowed: string[]): string {
    for (let i = 0; i < 10; i++) {
      const digit = String(++this.digits % 10);
      if (allowed.includes(digit)) return digit;
    }
    return allowed[0]!;
  }

  /** Characters the class accepts, found by asking the regex engine itself. */
  private pool(node: AST.CharacterSet | AST.CharacterClass | AST.ExpressionCharacterClass): string[] {
    const cached = this.pools.get(node.raw);
    if (cached) return cached;
    let pool: string[] = [];
    try {
      const test = new RegExp(`^${node.raw}$`, this.flags);
      const accepts = (char: string) => test.test(char);
      const edges = node.type === 'CharacterClass'
        ? node.elements.flatMap((item) => item.type === 'CharacterClassRange' ? [item.min.value, item.max.value] : item.type === 'Character' ? [item.value] : [])
          .map((point) => String.fromCodePoint(point))
        : [];
      pool = [...new Set([...ASCII, ...edges, ...EXTRA])].filter(accepts);
      for (let point = 0xa1; !pool.length && point < 0x20000; point++) {
        const char = String.fromCodePoint(point);
        if (accepts(char)) pool.push(char);
      }
    } catch {
      // Syntax this VS Code's engine does not support yet. The caller goes without a sample.
    }
    this.pools.set(node.raw, pool);
    return pool;
  }
}

function* styles(): Iterable<Style> {
  yield { mode: 'pretty', lookarounds: 'skip' };
  yield { mode: 'pretty', lookarounds: 'write' };
  yield { mode: 'minimal', lookarounds: 'skip' };
  yield { mode: 'minimal', lookarounds: 'write' };
  for (let i = 0; i < MAX_ATTEMPTS; i++) yield { mode: 'random', lookarounds: 'random' };
}

/** Writes text the pattern should match, and returns it only if the real engine agrees. */
export function sampleMatch(ast: AST.Pattern, source: string, flags: string): Sample | undefined {
  const engineFlags = flags.replace(/[gyd]/g, '');
  const deadline = performance.now() + BUDGET_MS;
  const pools = new Map<string, string[]>();
  const names = capturingGroups(ast).map((group, i) => group.name ?? String(i + 1));
  let empty: Sample | undefined;
  let seed = 0;
  for (const style of styles()) {
    if (performance.now() > deadline) break;
    try {
      const generator = new Generator(engineFlags, style, seed++, pools);
      const body = generator.alternatives(ast.alternatives);
      // \B and lookbehinds sometimes need a neighbour that the pattern itself never writes.
      const text = style.mode === 'random' && seed % 3 === 0 ? `x${body}x` : body;
      const found = safeExec(source, engineFlags, text);
      if (!found) continue;
      const groups = names.flatMap((name, i) => (found[i + 1] === undefined ? [] : [{ name, value: found[i + 1]! }]));
      const sample = { text, match: found[0], groups };
      if (sample.match) return sample;
      empty ??= sample;
    } catch (error) {
      if (error instanceof TooLong) continue;
      break;
    }
  }
  return empty;
}
