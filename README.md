# Regex in Plain English

Hover over a regex to see a text it matches and what every part of it means. No more pasting patterns into a website to work out what they do.

![Hovering over a regex shows the sample match 1234-05, its two capture groups, and a line of plain English for each part of the pattern](images/month.png)

## Features

### A sample that really matches

Every hover starts with a text the pattern matches, along with what each capture group picks up. The sample is run through the real regex engine before you see it, so it is never a guess.

This helps most with patterns that are hard to read, like password rules built from lookaheads:

![Hovering over a password regex shows the sample match Passw0rd! and explains both lookaheads](images/password.png)

When a pattern depends on the text around it, the hover shows that text too. Here the match is `123.45`, but only because a `$` comes first. Flags are explained at the bottom.

![Hovering over a price regex shows the sample match 123.45 in $123.45, and explains the g flag](images/price.png)

### Python too

Patterns passed to `re.compile`, `re.search`, `re.sub` and the other `re` functions work the same way. Named groups, flags, joined strings and `re.VERBOSE` patterns with comments are all understood.

![Hovering over a verbose Python regex shows the named groups time, level and message with their sample values](images/python.png)

### Any other language

Select the pattern, open the Command Palette and run **Regex: Explain at Cursor or Selection**.

![A selected Go regex with its explanation: exactly 3 uppercase letters, a dash, then 4 to 6 digits](images/go.png)

## Where it works

| Language | What is recognised |
|:--|:--|
| JavaScript, TypeScript, JSX, TSX | `/pattern/flags`, and `RegExp("...")` with a plain string |
| Vue, Svelte, HTML | The same, inside `<script>` blocks |
| Python | The first argument of `re` functions, and Django's `re_path` |
| Everything else | Whatever you select, using the command above |

To explain a pattern with a shortcut, add this to your `keybindings.json`:

```json
{ "key": "ctrl+alt+r", "command": "regexExplainer.explain", "when": "editorTextFocus" }
```

## Questions

**Why is there no hover on my regex?** If the pattern is put together from variables, as in `new RegExp("^" + name)`, its final text is not known until the code runs, so it is skipped. The hover also stays away from patterns that are not valid.

**Why does it say it could not find a sample?** Some patterns can never match, such as `a^b`. For others, the search is stopped after a fraction of a second to keep the editor fast. The breakdown is still shown.

**Can a slow regex freeze my editor?** No. Each attempt has a strict time limit, including for patterns that backtrack endlessly, like `(a+)+$`.

**Are other languages explained exactly?** Selected patterns are read using JavaScript's rules, plus Python-style named groups. Syntax that exists in neither, such as possessive quantifiers, is reported as an error.

**Does it send any data?** No. It has no telemetry and makes no network requests.

Found a pattern it explains badly? Please [open an issue](https://github.com/pulkitgangwar/regex-plain-english/issues) with the regex and what you expected.

## Development

You need Node.js 24.

```sh
npm install
npm test                    # unit tests
npm run test:integration    # tests inside a real VS Code
npm run package             # builds the .vsix file
```

Press F5 in VS Code to try your changes in a new window. The integration tests download a copy of VS Code. To use one you already have, set `VSCODE_PATH` to its executable.

## License

[MIT](LICENSE). The bundled library is listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
