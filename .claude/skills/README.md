# Design skills

Seven design skills (six MIT, `draw-icons` Apache 2.0), copied in so every agent that works on this repo has them. Each folder keeps its upstream `LICENSE`. They are the set Owen uses in [odonckers/dev](https://github.com/odonckers/dev), at the same commits.

Read [`docs/design.md`](../../docs/design.md) first. It is Mordant's design language, and it wins over any default a skill suggests.

| Skill | Use it for | Upstream | Commit |
| --- | --- | --- | --- |
| `hallmark` | New pages on the landing and docs site | [Nutlope/hallmark](https://github.com/Nutlope/hallmark) `skills/hallmark` | `04977e1` |
| `taste-skill` | Landing page copy and layout checks | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) `skills/taste-skill` | `952435f` |
| `gridlines` | Finding items that sit off the layout's edge lines | [pritamux/gridlines](https://github.com/pritamux/gridlines) `skills/gridlines` | `ae39319` |
| `diagram-design` | Diagrams in the docs and in posts | [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) `skills/diagram-design` | `d493a68` |
| `draw-icons` | Drawing an icon of our own, when a system icon will not do | [ronykax/skills](https://github.com/ronykax/skills) `skills/draw-icons` | `2f51ef3` |
| `extract-taste` | Measuring a reference site or app before borrowing from it | [ibelick/skills](https://github.com/ibelick/skills) `skills/extract-taste` | `aa3806d` |
| `ui-ux-pro-max` | UI review of the web, iOS and Android apps | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) `.claude/skills/ui-ux-pro-max` | `6bebbb9` |

Checks to run before a design change ships:

```sh
# colours, native colour files and contrast
npx vitest run test/design.test.ts
# the landing page and docs styles
node .claude/skills/hallmark/scripts/sloplint.mjs site/src/styles/landing.css
# with the web app running (npm run dev): draw the edge lines and list every item off them
node .claude/skills/gridlines/audit.mjs http://localhost:8080/ .gridlines 1440
node .claude/skills/gridlines/audit.mjs http://localhost:8080/ .gridlines 390
```

`diagram-design` is skinned with Mordant's colours and faces. The skin lives in `docs/diagram-style-guide.md`, and the update script copies it back after every update.

The skills are tools for agents and are not part of the product. The Docker image and the build do not include them.

To update, run `scripts/update-skills.sh`, read the diff, and commit it as `chore(skills): update design skills`.
