# Icons

Mordant is a Textor product and wears the Textor brand. It draws no mark of its own. Every other icon is the platform's (SF Symbols on iOS, Material Symbols on Android), as [docs/design.md](docs/design.md) says.

The brand's source is the Textor site, [TextorHQ/website](https://github.com/TextorHQ/website): `src/styles/tokens.css`, `public/brand/` and `public/fonts/`. When the brand changes there, copy the change here. Do not change it here first.

## The mark

The Textor needle, in one colour.

- Grid: 64 by 64. The paths are in `design/logo/needle.json`, copied from the Textor site's `textor-symbol.svg`.
- The needle is `ink` on `paper`, and `paper` on `ink`. It takes no other colour, and never a dye.
- Under 24 pixels use the heavier needle, `compact` in the same file. It is the one in the favicon and the app icon.
- No outline, shadow or gradient.
- Keep half the needle's width clear on each side.

## The name

"Mordant" in Fraunces SemiBold, outlined. The outline is stored in `design/logo/wordmark.json`, so the logo loads no font.

The logo is Textor's own lockup with Mordant's name in it: the needle to the left, the name to the right, the same sizes and the same gap. The name is one colour, the needle's.

## Files

`npm run design` writes all of these from `design/tokens.json`. `test/design.test.ts` fails when they are stale.

| File | Use |
| --- | --- |
| `design/logo/mark.svg`, `mark-dark.svg` | The needle, for light and for dark paper |
| `design/logo/mark-ink.svg` | The needle in `currentColor` |
| `design/logo/lockup.svg`, `lockup-dark.svg` | The needle with the name, for light and for dark paper |
| `design/logo/lockup-ink.svg` | The needle with the name in `currentColor` |
| `src/http/public/logo.svg`, `logo-dark.svg` | The logo in the web app's header |
| `site/public/logo.svg`, `logo-dark.svg`, `site/src/assets/logo.svg`, `logo-dark.svg` | The logo in the site's header and in the docs' top bar |
| `site/public/needle.svg`, `needle-dark.svg` | The needle that ends the front page's rail |
| `src/http/public/favicon.svg`, `site/public/favicon.svg` | Favicon. An ink square with the heavier needle in paper |
| `design/logo/app-icon.svg`, `app-icon-tinted.svg` | App icon, 1024 square |
| `design/ios/Mordant.xcassets/AppIcon.appiconset` | iOS app icon |
| `design/android/res/mipmap-anydpi-v26/mordant_launcher.xml` | Android adaptive icon, with a foreground, a ground colour and a monochrome layer in `drawable` and `values` |

The two PNG files in the iOS icon set are not written by the script. Render them at 1024 pixels from `app-icon.svg` and `app-icon-tinted.svg` after the mark changes.

## Fonts

The web app and the site ship three font files, the same ones the Textor site ships: Fraunces 600, and Hanken Grotesk 400 and 600. Both faces are under the SIL Open Font License. The licence texts sit beside the files.

## Do not

- Redraw, recolour or tilt the needle.
- Put the mark inside a circle or a rounded square. The app icon's corners belong to the system.
- Set the name in another face.
- Draw a mark for Mordant alone. One brand covers every Textor product.
