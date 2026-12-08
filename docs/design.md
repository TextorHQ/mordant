# Design language

A mordant fixes dye in cloth. Mordant fixes memory in an agent. The look comes from that trade: paper, ink and five dyes.

This page is the rule for every Mordant screen: the web app, the docs, the iOS app and the Android app. The values live in [`design/tokens.json`](../design/tokens.json). `npm test` fails when a stylesheet or a native colour file drifts from it.

## The feel

Quiet, bookish and exact. A person should feel they are reading their own notebook, not operating a database.

Six rules make that feel. Each one comes from a principle of the product.

1. **Dye means memory.** Colour is never decoration. Each of the five families of memory has one dye, and a dye appears only on that family's memories.
2. **Memory speaks in serif. The app speaks in the system's voice.** What a person or an agent remembered is set in serif. Every label, button and menu uses the platform's own sans.
3. **Nothing is hidden and nothing is thrown away.** A replaced memory stays in the thread, struck through. A state is always a word, never a colour alone.
4. **Time is a thread.** Memories hang on one line in the order they were made, each tied on with a knot.
5. **Use the research term.** Each kind shows its plain name with the term from the literature beside it: Episodes, episodic memory.
6. **Less.** Flat paper, hairlines, one accent. No shadows, gradients, pictures or icons that the screen can do without.

## Ours and theirs

This is how Mordant looks like itself and still feels native. Some things are ours on every platform. Everything else belongs to the platform, and we take it as it comes.

| Ours, the same everywhere | Theirs, native on each platform |
| --- | --- |
| Paper, ink, the accent and the five dyes | Navigation: tab bar, navigation bar, rail, back |
| Serif for memory text | The sans face for all other text, and its sizes |
| The mark, the thread and the knot | Buttons, fields, switches, menus, sheets, dialogs |
| The ink main button | Bar and sheet materials, such as Liquid Glass |
| The words: kinds, research terms, states | Icons: SF Symbols and Material Symbols |
| How a replaced memory looks | Gestures, haptics, keyboard and dictation |
| One short motion when a memory is kept | All other motion and transitions |
| | Corner shapes of controls |
| | Text size, contrast and motion settings |

When a choice is not in the left column, do what the platform does. Do not rebuild a native control to match the web app.

## Colour

Every colour has a light and a dark value. The app follows the system setting.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `paper` | `#fbf8f2` | `#17150f` | The ground of every screen |
| `raised` | `#f3eee4` | `#201d16` | Fields, the selected row, code |
| `line` | `#e4ddd0` | `#3a352d` | Hairlines and the thread |
| `ink` | `#1d1b16` | `#ece6da` | Text, and the fill of the main button |
| `muted` | `#6b6457` | `#a59d8f` | Labels, times, research terms |
| `accent` | `#7a3b12` | `#e09a62` | Links, focus, the selected place |
| `accent-low` | `#f1e2d3` | `#3b2515` | A wash behind accent text |
| `accent-high` | `#55280b` | `#f4cba6` | Accent text on `accent-low` |
| `on-accent` | `#fbf8f2` | `#17150f` | Text on an accent fill |
| `ok` | `#2f6b3a` | `#7cc48a` | The word Current, and success |
| `bad` | `#9b2c2c` | `#e58a8a` | Errors, and recording in progress |

The five dyes, one for each family of memory:

| Token | Dye | Light | Dark | Family | Kinds |
| --- | --- | --- | --- | --- | --- |
| `experience` | Madder | `#a23b2a` | `#e0826f` | Experience | Episodes |
| `knowledge` | Indigo | `#2f4a7a` | `#8fa8dc` | Knowledge | Facts, beliefs, schemas |
| `capability` | Weld | `#85741a` | `#d4c25a` | Capability | Skills |
| `self` | Logwood | `#6d3b6e` | `#c493c6` | Self | Traits, adaptations, narratives |
| `future` | Verdigris | `#2f6f63` | `#7cc4b4` | Future | Intents |

Rules:

- A dye is a mark or a rule, never text and never a fill behind text. Weld is too pale to read as small text on paper.
- A dye never stands alone. The kind's name sits beside every mark, so the screen reads the same without colour.
- Do not use a dye for anything that is not a memory of that family. Not for charts, tags, avatars or buttons.
- `ok` and `bad` colour a word. They never replace it.
- The palette is kin to Textor's Walnut palette and is not the same. Mordant's paper is lighter and its accent redder.

Measured, and checked by `test/design.test.ts`: every text colour is at least 4.5:1 on `paper` and on `raised` in both themes. Every dye is at least 3:1 on both. The lowest text pair is `muted` on `raised` in light, 5.06:1. The lowest dye is weld on `raised` in light, 4.03:1.

## Type

Three voices, and each has one job.

| Voice | Web | iOS | Android | Used for |
| --- | --- | --- | --- | --- |
| Serif | `ui-serif`, Iowan Old Style, Palatino, Georgia | New York, the system serif | The system serif, Noto Serif on most phones | Memory text, the ramble field, the ask field, page titles, the name Mordant |
| Sans | `system-ui` | San Francisco | The system sans | Labels, buttons, navigation, times, states |
| Mono | `ui-monospace` | SF Mono | The system mono | Ids, keys, code |

No font files ship. Each platform draws its own faces, so text looks native and loads at once.

On the web, body text is 16px on a 1.55 line. A memory on its own page is 1.3rem. Meta lines are 12.5px to 13px sans in `muted`. Section labels are 0.8rem sans, weight 600, upper case, tracked 0.09em.

On iOS and Android, never set a size in points. Pick a text style and let the person's text size setting scale it:

| Role | iOS text style | Android type role |
| --- | --- | --- |
| Memory in the thread | `body`, serif | `bodyLarge`, serif |
| Memory on its own screen | `title2`, serif | `headlineSmall`, serif |
| Screen title | `largeTitle`, serif | `headlineMedium`, serif |
| Meta line: time, kind | `footnote` | `labelMedium` |
| Research term | `caption` | `bodySmall` |
| Section header | The list's own header style | `titleSmall` |

Do not force upper case on a native section header. Use the header the platform gives.

## Space and shape

- Spacing steps are 4, 8, 12, 16, 24, 32 and 40. Points on iOS, dp on Android, px on the web.
- Text runs no wider than 680px. On a tablet or a desktop, centre the column and leave the rest as paper.
- A hairline is 1px. The rule down the side of an open memory is 3px, in the family's dye.
- The mark is a 10px disc.
- On the web a control has a 6px corner, and chips and state pills are fully round. On iOS and Android, controls keep the platform's own corners.
- Touch targets are at least 44px on the web, 44pt on iOS and 48dp on Android.
- There are no shadows. Depth comes from `raised` and from hairlines.

## The parts

**Mark.** A disc of dye. It says which family a memory belongs to. The kind's name always sits beside it.

**Thread and knot.** The thread is a `line` hairline down the leading edge. Each memory is a knot: its mark sits on the thread, with a ring of paper around it so the thread seems to pass behind. The meta line reads time, then kind, then state. The memory's text follows, in serif, clamped to three lines. Days are section headers on the thread.

**Memory.** On its own screen a memory has a 3px dye rule on its leading edge, the text large in serif, then where it came from, its earlier versions and its events. Versions and events are threads too.

**State.** A pill with a word in it: Current, Replaced, Waiting or Faded. Current uses `ok` and Waiting uses `accent`. A replaced memory is also struck through and set in `muted`. It is never removed from the thread.

**Kind label.** The plain name, and under it the research term in `muted`: Skills, procedural memory.

**Main button.** Ink fill, paper text. One to a screen. Every other button is plain.

**Ask.** A serif field on `raised` that reads "Ask your memory".

**Ramble.** A large serif field on `raised`, and little else on the screen. While recording, the control turns `bad` and says so in words.

**Forgetting.** There is no swipe to delete and no delete button in a list. Forgetting sits at the foot of a memory's own screen, set apart by a hairline, and asks before it acts.

## Motion

Mordant moves once on purpose. When a memory is kept, its mark soaks in: it fades from `line` to its dye over 220ms. That is the dye taking.

Presses and hovers on the web take 120ms. Everything else moves the way the platform moves. When the person has asked for less motion, the mark appears at once.

## Words

- Kinds, families and states use the same words on every platform. They are in the tables above.
- Sentence case everywhere. No exclamation marks. No emoji.
- Name an action by what it does, in plain words: "Keep it", "Replace with this", "Forget this memory". Follow Textor's rule to [say it plainly](https://github.com/TextorHQ/values/blob/main/VALUES.md#7-say-it-plainly).
- The name is Mordant, set in serif at regular weight, tracked 0.02em. There is no logo yet.

## Web

The web app (`src/http/public/app.css`) and the docs site (`site/src/styles/tokens.css`) declare the colours as CSS custom properties with `light-dark()`. The top bar holds the name and three places: Ramble, Mind and Settings. Below 760px the kind list turns into a row of chips.

## iOS

Build with SwiftUI, for iOS 26 and later. Copy `design/ios/Mordant.xcassets` into the app. It holds every colour with its light and dark value, and it names the accent `AccentColor`, so the app tint is ours with no code. The dyes are `DyeExperience`, `DyeKnowledge`, `DyeCapability`, `DyeSelf` and `DyeFuture`.

- **Places.** A `TabView` with Ramble, Mind and Settings. Ask is the search tab (`Tab(role: .search)`), so it sits where iOS puts search.
- **Bars and sheets.** Leave them to the system. Do not set a bar background or tint a bar with a dye. Liquid Glass is the system's layer and paper is ours: content scrolls on `Paper` under the glass. In iOS 27 a person can set glass from clear to tinted, and standard bars follow that for free.
- **Lists.** Hide the list's own background and put `Paper` behind it. A row in the thread is our knot, not a system cell with a chevron.
- **Type.** `.fontDesign(.serif)` on memory text and titles, with a text style from the table above. Nothing else sets a font.
- **Buttons.** The main button is `.borderedProminent` tinted `Ink`. All others are system buttons in the app tint.
- **Icons.** SF Symbols, in the tab bar and toolbars only.
- **Touch.** One haptic, `.sensoryFeedback(.success, …)`, when a ramble is kept. Dictation is the keyboard's own.
- **Settings to honour.** Dynamic Type, Reduce Motion, Reduce Transparency, Increase Contrast, Bold Text. The system handles each one when we use text styles and standard bars.

## Android

Build with Jetpack Compose and Material 3. Copy `design/android/res` into the app. It holds every colour as `mordant_*`, with the dark values under `values-night`.

- **Theme.** A fixed `ColorScheme`, light and dark, from the table below. Dynamic colour is off: a palette taken from the wallpaper would sit beside the dyes and blur what they mean.
- **Places.** `NavigationSuiteScaffold` with Ramble, Mind and Settings. It shows a navigation bar on a phone and a rail on a wide screen. Ask is a `SearchBar` at the top of Mind.
- **Screens.** Draw edge to edge. Support predictive back. Lay out for any size and either orientation: Android 17 no longer lets an app opt out on large screens.
- **Type.** `FontFamily.Serif` on memory text and titles, with a type role from the table above. Everything else keeps the Material default.
- **Buttons.** The main button is a filled `Button` with `ink` as its container and `paper` as its content. All others are Material buttons as they come.
- **Shape and motion.** Keep Material's shapes. Use the standard motion scheme, not the expressive one.
- **Icons.** Material Symbols, in the navigation bar and app bars only.
- **Touch.** One haptic, `HapticFeedbackConstants.CONFIRM`, when a ramble is kept.

| Material role | Mordant token |
| --- | --- |
| `background`, `surface` | `paper` |
| `surfaceContainer` and its lower and higher steps | `raised` |
| `onBackground`, `onSurface` | `ink` |
| `onSurfaceVariant`, `outline` | `muted` |
| `outlineVariant` | `line` |
| `primary`, `tertiary` | `accent` |
| `onPrimary`, `onTertiary` | `on-accent` |
| `primaryContainer`, `secondaryContainer` | `accent-low` |
| `onPrimaryContainer`, `onSecondaryContainer` | `accent-high` |
| `secondary` | `muted` |
| `error` | `bad` |

The dyes are not in the colour scheme. Give them to the app through a `CompositionLocal`, keyed by family.

## Changing the language

1. Edit `design/tokens.json`.
2. Run `npm run design`. It rewrites the iOS colour sets and the Android colour files.
3. Change the same values in the two stylesheets.
4. Run `npm test`. `test/design.test.ts` fails if a stylesheet or a native file disagrees with the tokens, or if a colour falls below its contrast floor.

The design skills in [`.claude/skills`](../.claude/skills/README.md) check the rest: layout lines, copy and icons.

## Not settled yet

- **A logo and an app icon.** The name is set in type for now.
- **Field borders.** A field's border is `line`, which is 1.27:1 on paper. The field is told apart by its `raised` fill and its label. If that proves too faint, the border moves to `muted`.
- **The mark's soak.** The web app does not animate it yet.
- **The native files are not yet built into an app.** They follow Apple's and Google's file formats and are checked for drift, and no Xcode or Android build has read them yet.
