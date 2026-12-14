# Contributing

Bug reports, fixes and ideas are welcome. For anything larger than a fix, open a
[discussion](https://github.com/bureaucrat-ca/workstub/discussions) or issue first.

## Setup

Requirements: Node.js 22+, git. Optional: `pdftotext`/`pdfinfo` (poppler) for the PDF tests.

```sh
git clone https://github.com/bureaucrat-ca/workstub.git
cd workstub
npm ci                              # also points git at .githooks (pre-push runs npm test)
npx playwright install chromium     # for the black-box site tests
```

Run the plugin from your checkout:

```sh
claude --plugin-dir .               # Claude Code
WORKSTUB_DEV=1 sh bin/workstub status   # the helper with node, instead of the release binary
```

## Tests

| Command | What | Time |
| --- | --- | --- |
| `npm test` | Unit tests. Runs before every push (`.githooks/pre-push`; skip once with `--no-verify`) | ~6 s |
| `npm run blackbox` | The real helper, hooks, MCP server, API and site against a local server with fakes (`server/dev.mjs --fake`) | minutes |
| `npm run blackbox:ci` | The black-box tests in CI's Linux: Docker, Ubuntu 24.04, Chromium installed as CI does, 4 CPUs (`tests/ci/`). Add file names to run some. Run it before pushing a site change | minutes |
| `npm run visual` | Overview and Analytics screenshots against `tests/visual/baselines` (this computer only; `WORKSTUB_VISUAL_UPDATE=1` rewrites them, look first) | ~1 min |
| `WORKSTUB_REAL_AGENTS=1 node --test tests/blackbox/agents.test.mjs` | Real Claude Code (your sign-in) and Codex (`OPENROUTER_API_KEY`) sessions with the plugin. Spends tokens | minutes |

CI runs the unit and black-box tests on Linux, and the recorder, import, helper and status line
tests on macOS and Windows (`.github/workflows/test.yml`).

Browser tests measure layout, so they must measure the same thing everywhere:

- Pages get the harness's own fonts (Inter and JetBrains Mono from `@fontsource-variable`, symbols
  from `tests/fixtures/fonts`), never the computer's. `testFontGaps(page)` names any character
  they lack; add it to the symbols font.
- Wait with `idle(page)` (no request in flight, drawing done, fonts in) before measuring, not
  `networkidle` (nothing to wait for after a hash change) or a fixed timeout.
  `WORKSTUB_SLOW_CPU=20` runs pages 20 times slower to find waits that only hold on a fast machine.

## Code

Read [AGENTS.md](AGENTS.md) for the layout and the rules. In short:

- The recorder (`hooks/record.sh` + `record.awk`, `hooks/record.ps1`) decides what is kept. Change
  both recorders together; `tests/recorder-golden.test.mjs` holds them to the same bytes.
- The recorder is POSIX sh and awk only. It must work with macOS's sh and BSD awk and with
  Windows PowerShell 5.1.
- `lib/` has no runtime dependencies. The helper (`bin/workstub.mjs`) imports no document code.
- Anything that changes what leaves the computer needs the maintainers' agreement first.
- Never claim verification proves the work was correct, the hours justified, or that all work
  was recorded.
- No secrets in code, tests or commits.

## Commits and pull requests

- Small commits. The message says why, what changed, and how it was proven (tests, real runs).
- Add a test for each fix and feature.
- Changes reach `main` through a pull request whose CI is green; nothing is pushed to `main`
  directly. Before pushing the branch, `npm run precheck` must end "all green": unit tests, the
  black-box suite three times (a test that fails once is a race: fix its cause), CI's Linux copy,
  and real agents when plugin files changed.
- A release takes what is on `main`; changes that come later wait for the next one.
- Note user-visible changes in [CHANGELOG.md](CHANGELOG.md) under *Unreleased*.

## Releases

The plugin installs from `main`, and its launchers download the helper release named by the
version in `.claude-plugin/plugin.json`. So nobody bumps versions or `bin/SHA256SUMS` by hand: once
CI is green on `main`, a maintainer runs

```sh
gh workflow run release.yml -f version=0.6.6
```

`.github/workflows/release.yml` refuses unless the Test workflow passed on that commit, sets the
version in `package.json` and both plugin manifests, moves the changelog's *Unreleased* section
under it, builds the helper with the Bun in `.bun-version` (reproducible), tests the binary, tags
the release commit, publishes the release with the binaries, and only then puts that commit on
`main`. Releases are immutable: a version is never reused. See
[docs/helper-design.md](docs/helper-design.md#releases-and-checksums).

## Brand assets

`tools/brand/` regenerates the README images, the social preview and the demo. See the comment at
the top of each script.

By contributing you agree your contributions are licensed under the [MIT License](LICENSE).
