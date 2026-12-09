# Icons

Mordant draws one icon of its own: the mark. Every other icon is the platform's (SF Symbols on iOS, Material Symbols on Android), as [docs/design.md](docs/design.md) says.

## The mark

A strip of cloth lifted from the dye. Above the dye line it is pale. Below the line it is indigo.

- Grid: 64 by 64. The strip is 40 wide and 56 tall, with a margin of 12 at the sides and 4 above and below.
- The dye line is 18 below the top of the strip, about one third of the way down.
- Above the line the strip is Rinse, the dark value of `accent`. Below the line it is Indigo, the light value of `accent`. The mark keeps these two colours on paper in both themes.
- On an indigo ground the lower part is Cloth, the light value of `paper`.
- In one colour the dye line is a gap of 4. Use `mark-ink.svg`, which draws in `currentColor`.
- Square ends. No rounding, outline, shadow or gradient.
- Keep the width of the strip clear on each side. Do not draw the mark under 16 pixels. Under 24 pixels use the favicon, which has no margin.

## The name

"Mordant" in Bricolage Grotesque Bold, outlined. The outline is stored in `design/logo/wordmark.json`, so nothing loads the font.

In the logo the strip stands on the baseline of the name, and its dye line sits on the height of the small letters. One line runs through the strip and the name. The parts of M, d and t that rise above the line take the lighter colour:

| Ground | Below the line | Above the line |
| --- | --- | --- |
| Paper, light | `ink` | Indigo |
| Paper, dark | `ink` | Rinse |
| Indigo | Cloth | Rinse |

In one colour the name is solid.

## Files

`npm run design` writes all of these from `design/tokens.json`. `test/design.test.ts` fails when they are stale.

| File | Use |
| --- | --- |
| `design/logo/mark.svg` | The mark |
| `design/logo/mark-ink.svg` | The mark in one colour |
| `design/logo/lockup.svg`, `lockup-dark.svg` | The mark with the name, on light and on dark paper |
| `design/logo/lockup-on-indigo.svg` | The mark with the name on an indigo ground |
| `design/logo/lockup-ink.svg` | The mark with the name in one colour |
| `src/http/public/logo.svg`, `logo-dark.svg` | The logo in the web app's header |
| `site/public/logo.svg`, `logo-dark.svg` | The logo in the site's header |
| `src/http/public/favicon.svg`, `site/public/favicon.svg` | Favicon. The strip with no margin |
| `design/logo/app-icon.svg`, `app-icon-tinted.svg` | App icon, 1024 square. The strip with no margin |
| `design/ios/Mordant.xcassets/AppIcon.appiconset` | iOS app icon |
| `design/android/res/mipmap-anydpi-v26/mordant_launcher.xml` | Android adaptive icon, with a foreground, a ground colour and a monochrome layer in `drawable` and `values` |

The two PNG files in the iOS icon set are not written by the script. Render them at 1024 pixels from `app-icon.svg` and `app-icon-tinted.svg` after the mark changes.

## Do not

- Recolour the strip, move the dye line or tilt it.
- Put the mark inside a circle or a rounded square. The app icon's corners belong to the system.
- Set the name in another face, or redraw it without the dye line when two colours are at hand.
