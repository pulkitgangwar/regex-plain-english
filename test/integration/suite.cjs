const assert = require('node:assert/strict');
const vscode = require('vscode');

const hoverText = async (document, position) => {
  const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', document.uri, position);
  return hovers.flatMap((hover) => hover.contents.map((content) => content.value)).join('\n');
};

exports.run = async () => {
  const id = `${require('../../package.json').publisher}.regex-plain-english`;
  const open = async (language, content) => {
    const document = await vscode.workspace.openTextDocument({ language, content });
    return vscode.window.showTextDocument(document);
  };

  const { document } = await open('typescript', 'const half = a / b / c;\nconst id = /^(\\d{4})-[a-z]+$/i;\n');
  await vscode.extensions.getExtension(id).activate();
  const text = await hoverText(document, new vscode.Position(1, 16));
  assert.match(text, /Capture group 1: exactly 4 digits/);
  assert.match(text, /Sample match\*\* `1234-hello`/);
  assert.doesNotMatch(await hoverText(document, new vscode.Position(0, 17)), /Sample match/, 'stays silent on a division');

  const python = await open('python', 'import re\nre.compile(r"(?P<year>\\d+)\\Z")\n');
  assert.match(await hoverText(python.document, new vscode.Position(1, 16)), /Capture group `year`: one or more digits/);

  // Any other language works through the command, and only for what was selected.
  const go = await open('go', 'var r = regexp.MustCompile("[0-9]+x")\n');
  const inside = new vscode.Position(0, 30);
  assert.equal(await hoverText(go.document, inside), '');
  go.selection = new vscode.Selection(0, 27, 0, 36);
  await vscode.commands.executeCommand('regexExplainer.explain');
  assert.match(await hoverText(go.document, inside), /One or more digits/);
  assert.equal(await hoverText(go.document, new vscode.Position(0, 5)), '');
  console.log('integration suite passed');
};
