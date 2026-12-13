# Contributing to Mordant

Thanks for helping. Mordant holds people's private memory, so correctness and security come before features.

## Ways to help

- **Report a bug** with the bug template. Include steps, what you expected and what happened.
- **Report a security problem privately.** See [SECURITY.md](SECURITY.md). Never in a public issue.
- **Pick up an issue.** Look for `good first issue` or `help wanted`. Comment first so two people don't take the same one.
- **Propose a feature** with the feature template. Big changes start as an issue, not a pull request.

The roadmap lives in [ROADMAP.md](ROADMAP.md), GitHub milestones and the project board.

## Set up

Node 22 or newer. No database needed: tests and the `mordant` command use embedded Postgres (PGlite).

Install [AEL](https://ael.sh) at the version CI uses, `npm i -g @0xff-ai/ael@0.2.0`. The Claude Code hooks in `.claude/settings.json` call `ael` from your PATH, and `ael check` checks the architecture rules in `.ael/`.

```sh
npm install
npm test
npm run typecheck
npm run cli -- demo
```

## Rules for changes

- **The recall check is sacred.** Any change to `src/access/`, `src/encode/`, `src/recall/`, `src/prime/`, `src/review/`, `src/consolidate/`, `src/revise/`, the migrations, or anything that decides who sees what needs a test in `test/leak.test.ts` that would fail without it.
- **Filter inside the query.** Never fetch memories and then drop the forbidden ones in code.
- **Same answer for missing and forbidden.** Never let a response reveal that a hidden memory exists.
- **Viewers come from the server.** Never read who will see an answer from a request body or from memory content.
- **Every change to memory goes through the ledger** (`appendEvent`) inside the same transaction.
- Add a migration for any schema change. Never edit a released one.
- Keep dependencies few.

## Dependencies

Every version in this repository is exact: npm packages (no `^` or `~`) and GitHub Actions (a full commit hash, with the release in a comment). `.npmrc` sets `save-exact`, so `npm install <package>` does the right thing.

Dependabot opens a pull request for each update. Don't bump versions by hand inside another change.

## Commits and pull requests

- Commit messages use lowercase [Conventional Commits](https://www.conventionalcommits.org): `feat: add belief kind`, `fix: reject empty channel ids`, `docs: explain grants`. The changelog is built from them.
- One topic per pull request. Fill in the template.
- CI must pass: typecheck, tests, the leak eval and the build.
- A change in what the evals measure, a token size that moves by more than 2%, or a PR that claims a number (`evals/results/`, `docs/evals/`): run `scripts/pull-eval-results.sh <branch>`, then commit the files it unpacks. See [evals/README.md](evals/README.md#regenerating-the-results-on-github).

## Code of conduct

Everyone taking part agrees to the [Code of Conduct](CODE_OF_CONDUCT.md).

## License and sign-off

Mordant takes contributions under the [Developer Certificate of Origin](https://developercertificate.org) (DCO), not a contributor license agreement. Sign off each commit to say you wrote it, or have the right to submit it, under the project's license:

```sh
git commit -s -m "fix: reject empty channel ids"
```

That adds a `Signed-off-by: Your Name <you@example.com>` line. The email must match the commit's author. If an AI agent wrote the commit, you sign it off, because you answer for it.

The `dco` check fails a pull request that has a commit without a sign-off. Fix it with `git rebase --signoff origin/main`, then push with `--force-with-lease`.

Your work stays under the license of the folder it lands in: [AGPL-3.0](LICENSE) for the code. Textor can't relicense it without your consent.
