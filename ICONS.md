# Icons

Mordant draws one icon of its own: the mark. Every other icon is the platform's (SF Symbols on iOS, Material Symbols on Android), as [docs/design.md](docs/design.md) says.

## The mark

Five stitches, one in each dye, set as an M.

- Grid: 32 by 32. Each stitch is 4 wide. The gap between stitches is 2. The margin is 2.
- Left to right: experience, knowledge, capability, self, future. That is the order of the kinds table.
- The first and last stitch run from 2 to 30. The second and fourth run from 2 to 14. The third runs from 10 to 22.
- Square ends. No rounding, outline, shadow or gradient.
- On paper it takes the light dyes. On ink it takes the dark dyes.
- In one colour, every stitch takes that colour. Use `mark-ink.svg`, which draws in `currentColor`.
- Keep 4 units of clear space on each side. Do not draw it under 16 pixels.

## The name

"Mordant" in Source Serif 4 Regular, outlined, in `ink`. The outline is stored in `design/logo/wordmark.json`, so nothing loads the font. In the logo the name starts 12 units right of the mark, with a cap height of 15 and its baseline at 24.5.

## Files

`npm run design` writes all of these from `design/tokens.json`. `test/design.test.ts` fails when they are stale.

| File | Use |
| --- | --- |
| `design/logo/mark.svg`, `mark-dark.svg` | The mark on paper and on ink |
| `design/logo/mark-ink.svg` | The mark in one colour |
| `design/logo/lockup.svg`, `lockup-dark.svg` | The mark with the name |
| `src/http/public/favicon.svg`, `site/public/favicon.svg` | Favicon. It follows the tab's light or dark theme |
| `design/logo/app-icon.svg`, `app-icon-tinted.svg` | App icon, 1024 square. The mark at 19 times its grid on `ink` |
| `design/ios/Mordant.xcassets/AppIcon.appiconset` | iOS app icon |
| `design/android/res/mipmap-anydpi-v26/mordant_launcher.xml` | Android adaptive icon, with a foreground, a ground colour and a monochrome layer in `drawable` and `values` |

The two PNG files in the iOS icon set are not written by the script. Render them at 1024 pixels from `app-icon.svg` and `app-icon-tinted.svg` after the mark changes.

## Do not

- Recolour a stitch, reorder the dyes or drop one.
- Put the mark inside a circle or a rounded square. The app icon's corners belong to the system.
- Redraw the name in the platform's serif.
