# Icons

Mordant is a Textor product. It wears the Textor brand and has one mark of its own, the drop, drawn in the style of the Textor needle. Every other icon is the platform's (SF Symbols on iOS, Material Symbols on Android), as [docs/design.md](docs/design.md) says.

The brand's source is the Textor site, [TextorHQ/website](https://github.com/TextorHQ/website): `src/styles/tokens.css`, `public/brand/` and `public/fonts/`. When the brand changes there, copy the change here. Do not change it here first.

## The mark

A drop of mordant soaking into cloth. A mordant is what makes dye hold.

The drop sits between two pieces of cloth, where the needle sits in Textor's mark. Put the two marks side by side and they read as one family: the same cloth, and a different thing passing through it.

- Grid: 64 by 64, the needle's grid. The paths are in `design/logo/drop.json`.
- The drop is a circle of radius 14 with a soft point above it, 3 from the top. The two pieces of cloth are 14 wide and 10 tall and sit on the needle's own line, 36 to 46. There is a gap of 4 between the drop and each piece.
- Corners are softened by 1.2 and the point is rounded, as the needle's are, so the mark sits well beside Fraunces.
- The mark is `ink` on `paper`, and `paper` on `ink`. It takes no other colour, and never a dye.
- Under 24 pixels use the heavier drop, `compact` in the same file. It is the one in the favicon.
- No outline, shadow or gradient.
- Keep the width of one piece of cloth clear on each side.

## The name

"Mordant" in Fraunces SemiBold, outlined. The outline is stored in `design/logo/wordmark.json`, so the logo loads no font.

The logo has the geometry of Textor's own lockup: the mark to the left, the name to the right, the same sizes and the same gap. The name is one colour, the mark's.

## Files

`npm run design` writes all of these from Loom's colours and `design/tokens.json`. `test/design.test.ts` fails when they are stale.

| File | Use |
| --- | --- |
| `design/logo/mark.svg`, `mark-dark.svg` | The drop, for light and for dark paper |
| `design/logo/mark-ink.svg` | The drop in `currentColor` |
| `design/logo/lockup.svg`, `lockup-dark.svg` | The drop with the name, for light and for dark paper |
| `design/logo/lockup-ink.svg` | The drop with the name in `currentColor` |
| `src/http/public/logo.svg`, `logo-dark.svg` | The logo in the web app's header |
| `site/public/logo.svg`, `logo-dark.svg`, `site/src/assets/logo.svg`, `logo-dark.svg` | The logo in the site's header and in the docs' top bar |
| `site/public/mark.svg`, `mark-dark.svg` | The drop that ends the front page's rail |
| `src/http/public/favicon.svg`, `site/public/favicon.svg` | Favicon. An ink square with the heavier drop in paper |
| `design/logo/app-icon.svg`, `app-icon-tinted.svg` | App icon, 1024 square |
| `design/ios/Mordant.xcassets/AppIcon.appiconset` | iOS app icon |
| `design/android/res/mipmap-anydpi-v26/mordant_launcher.xml` | Android adaptive icon, with a foreground, a ground colour and a monochrome layer in `drawable` and `values` |

The two PNG files in the iOS icon set are not written by the script. Render them at 1024 pixels from `app-icon.svg` and `app-icon-tinted.svg` after the mark changes.

## Fonts

The web app and the site ship three font files, the same ones the Textor site ships: Fraunces 600, and Hanken Grotesk 400 and 600. Both faces are under the SIL Open Font License. The licence texts sit beside the files.

## Do not

- Redraw, recolour or tilt the drop.
- Use the Textor needle as Mordant's mark. The needle is Textor's.
- Put the mark inside a circle or a rounded square. The app icon's corners belong to the system.
- Set the name in another face.
