import * as vscode from 'vscode';
import { findRegexes, LANGUAGES, parseLiteral, type FoundRegex } from './find.ts';
import { fromPython, type Regex } from './python.ts';
import { analyze, toMarkdown } from './render.ts';

const MAX_DOCUMENT_LENGTH = 2_000_000;

interface Pinned extends Regex {
  uri: string;
  version: number;
  range: vscode.Range;
}

const cache = new WeakMap<vscode.TextDocument, { version: number; found: FoundRegex[] }>();
/** The last selection the user asked about. This is what makes other languages work. */
let pinned: Pinned | undefined;

function regexesIn(document: vscode.TextDocument): FoundRegex[] {
  const cached = cache.get(document);
  if (cached?.version === document.version) return cached.found;
  const text = document.getText();
  const found = text.length > MAX_DOCUMENT_LENGTH ? [] : findRegexes(text, document.languageId);
  cache.set(document, { version: document.version, found });
  return found;
}

function regexAt(document: vscode.TextDocument, position: vscode.Position): (Regex & { range: vscode.Range }) | undefined {
  if (pinned?.uri === document.uri.toString() && pinned.version === document.version && pinned.range.contains(position)) return pinned;
  const offset = document.offsetAt(position);
  const found = regexesIn(document).find((regex) => regex.start <= offset && offset <= regex.end);
  return found && { ...found, range: new vscode.Range(document.positionAt(found.start), document.positionAt(found.end)) };
}

function provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
  const regex = regexAt(document, position);
  if (!regex) return undefined;
  try {
    return new vscode.Hover(new vscode.MarkdownString(toMarkdown(analyze(regex))), regex.range);
  } catch {
    return undefined; // Not a valid regex. The language's own tooling reports that better.
  }
}

/** Reads selected text as "/pattern/flags", or as a bare pattern with any surrounding quotes removed. */
function fromSelection(text: string): Regex {
  const trimmed = text.trim();
  const literal = parseLiteral(trimmed);
  if (literal) return literal;
  const quoted = /^(["'`])([\s\S]+)\1$/.exec(trimmed);
  return fromPython({ pattern: quoted?.[2] ?? text, flags: '' });
}

async function explainAtCursor(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const { document, selection } = editor;
  pinned = undefined;
  let regex: Regex | undefined = regexAt(document, selection.active);
  if (!selection.isEmpty) {
    regex = fromSelection(document.getText(selection));
    pinned = { ...regex, uri: document.uri.toString(), version: document.version, range: selection };
  }
  if (!regex) {
    void vscode.window.showInformationMessage('No regex at the cursor. Select one and run this command again.');
    return;
  }
  try {
    analyze(regex);
  } catch (error) {
    pinned = undefined;
    void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    return;
  }
  await vscode.commands.executeCommand('editor.action.showHover');
}

export function activate(context: vscode.ExtensionContext): void {
  const others: vscode.HoverProvider = {
    // Only for selections the user asked about: elsewhere this must stay silent.
    provideHover: (document, position) => (LANGUAGES.includes(document.languageId) ? undefined : provideHover(document, position)),
  };
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(LANGUAGES, { provideHover }),
    vscode.languages.registerHoverProvider({ scheme: '*' }, others),
    vscode.commands.registerCommand('regexExplainer.explain', explainAtCursor),
  );
}

export function deactivate(): void {}
