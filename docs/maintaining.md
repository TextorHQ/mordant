# Maintaining

How the project is run in the open.

## Labels

| Label | Meaning |
| --- | --- |
| `needs-triage` | New. Nobody has looked yet. |
| `triaged` | Looked at, labeled and placed on the board. |
| `needs-info` | Waiting on the reporter. Closes after 21 days without a reply. |
| `confirmed` | Reproduced. |
| `bug`, `enhancement`, `docs`, `security` | Type. |
| `area:recall`, `area:auth`, `area:api`, `area:mcp`, `area:cli` | Part of the system. |
| `priority:p0` … `priority:p2` | p0 means memory leaks across people, or data loss. |
| `good first issue`, `help wanted` | Open to new contributors. |

## Triage

1. The `triage` workflow adds `needs-triage` to new issues.
2. A daily agent routine reads every `needs-triage` issue. For each, it checks whether it duplicates another, tries to reproduce bugs against `main`, then comments with what it found, suggests labels, and moves it to `triaged` or `needs-info`. It never closes issues or merges code. Anything that might be a leak across people is flagged `priority:p0` and the maintainer is told at once.
3. The maintainer reviews the routine's notes, sets priority and places the issue on the project board.

## Docs site

The site at <https://usemordant.dev/> is a [Blume](https://useblume.dev) project in `site/`. It is one docs site: the home page is `site/home.mdx`, and the other pages are copied from the Markdown in this repository at build time, so edit `docs/`, `ROADMAP.md`, `CONTRIBUTING.md` or `SECURITY.md`, never `site/content/`. The look comes from Loom: `site/theme.css` points Blume's colours at Loom's tokens. `site/scripts/sync-docs.mjs` lists which files become pages and fails the build on a broken relative link.

```sh
cd site
npm install
npm run dev   # http://localhost:4321/mordant/
```

The `docs` workflow builds the site on every pull request that touches it and deploys from `main`. GitHub Pages must be set to deploy from GitHub Actions (Settings, Pages, Source).

## Releases

1. Update `CHANGELOG.md` from the commits since the last tag.
2. Tag `vX.Y.Z` on `main`. The `release` workflow creates the GitHub release from `CHANGELOG.md`.

Only the maintainer tags releases.
