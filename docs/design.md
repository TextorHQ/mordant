# Design language

Mordant is a Textor product and wears the Textor brand: paper, ink, Fraunces and Hanken Grotesk. Its mark is its own, the drop, drawn in the style of the Textor needle. Its colours, faces, sizes and steps come from Loom, the design system Textor and its projects share: [TextorHQ/loom](https://github.com/TextorHQ/loom), with docs at [loom.textorhq.com](https://loom.textorhq.com). This page adds only what Mordant needs on top of it: the five dyes that mark the families of memory, and the shapes that show memory.

A mordant is the substance that fixes dye in cloth. The dyes and the names of Mordant's parts come from dyeing and weaving.

This page is the rule for every Mordant screen: the web app, the docs, the iOS app and the Android app. Mordant's own values, the dyes, the depths and the weave cell, are in [`design/tokens.json`](../design/tokens.json). Every other value is Loom's, and Mordant may be stricter than Loom, never looser. `npm test` fails when a stylesheet declares a colour of its own or a generated file is stale.

## Rules

1. Colour means memory. Each of the five families of memory has one dye. A dye appears only on memories of its family, and nowhere as decoration.
2. Memory text is serif. Everything the app itself says is in sans: Hanken Grotesk on the web, the platform's own on a phone.
3. A replaced memory stays on screen, struck through. Nothing is removed from a list to tidy it.
4. A state is always written as a word. Colour and line style repeat the word and never replace it.
5. Each kind shows its plain name with the research term beside it, for example "Episodes, episodic memory".
6. No shadows, gradients, pictures, pills or cards. A screen is text on paper, with dyed thread to show family, state and strength.
7. Text is design. Every word a person reads is chosen, placed and sized with the same care as a shape. Decide what a screen says, how much, and in what order before deciding how it looks.
8. More can be less. A new part does not go on a screen in a stock list because one is at hand. It gets its own design, and it goes in only if the screen says more with it than without it.

## Ours and theirs

Some things are the same on every platform. Everything else belongs to the platform, and we use it as it comes.

| Ours, the same everywhere | Theirs, native on each platform |
| --- | --- |
| Textor's paper and ink, and the five dyes | Navigation: tab bar, navigation bar, rail, back |
| Serif for memory text | The sans face for all other text, and its sizes |
| The drop, the stitch, the thread and the weave | Buttons, fields, switches, menus, sheets, dialogs |
| The ink main button | Bar and sheet materials, such as Liquid Glass |
| The words: kinds, research terms, states | Icons: SF Symbols and Material Symbols |
| How a replaced memory looks | Filters and pickers |
| One short motion when a memory is kept | Gestures, haptics, keyboard and dictation |
| | All other motion and transitions |
| | Corner shapes of controls |
| | Text size, contrast and motion settings |

When a choice is not in the left column, do what the platform does. Do not rebuild a native control to match the web app.

## Colour

Every colour has a light and a dark value. The app follows the system setting. The ground, text and state colours are [Loom's](https://loom.textorhq.com/color/); these are the ones Mordant uses.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `paper` | `#f5f4f2` | `#0b0a0a` | The ground of every screen |
| `raised` | `#eceae7` | `#161414` | Fields, the selected row, code |
| `line` | `#d6d2ce` | `#312e2c` | Hairlines and the thread |
| `ink` | `#0b0a0a` | `#f5f4f2` | Text, and the fill of the main button |
| `muted` | `#45413f` | `#a8a3a0` | Labels, times, research terms |
| `accent` | `#161414` | `#f5f4f2` | Links, focus, the selected place and the logo. Textor's ink. The brand has no accent hue |
| `selected` | `#e2dfdb` | `#232120` | The selected item's ground, one step past `raised`. Text on it is `ink` |
| `on-accent` | `#f5f4f2` | `#0b0a0a` | Text on an accent fill |
| `ok` | `#2a6a3c` | `#7cc48a` | The word Current, and success |
| `bad` | `#a12a2a` | `#e58a8a` | Errors, and recording in progress |

The five dyes, one for each family of memory:

| Token | Dye | Light | Dark | Family | Kinds |
| --- | --- | --- | --- | --- | --- |
| `experience` | Madder | `#a23b2a` | `#e0826f` | Experience | Episodes |
| `knowledge` | Indigo | `#2f4a7a` | `#8fa8dc` | Knowledge | Facts, beliefs, schemas |
| `capability` | Weld | `#85741a` | `#d4c25a` | Capability | Skills |
| `self` | Logwood | `#6d3b6e` | `#c493c6` | Self | Traits, adaptations, narratives |
| `future` | Verdigris | `#2f6f63` | `#7cc4b4` | Future | Intents |

Rules:

- A dye colours thread: a stitch, or a cell of the weave. It is never text and never a fill behind text. Weld is too pale to read as small text on paper.
- The kind's name is written beside every stitch, so the screen reads the same without colour.
- Do not use a dye for anything that is not a memory of that family. Not for charts, tags, avatars or buttons.
- `ok` and `bad` colour a word. They never replace it.
- The ground is Textor's and it has no hue: a warm paper and a near-black ink, swapped in the dark theme. `accent` is ink too, so a link is told by its underline and the selected place by its ground. The dyes are the only hues on a screen, which is why they can mean memory and nothing else.
- Take every colour but the dyes from Loom. Do not tune them here. If one is wrong, change it in Loom.

Measured: Loom's tests hold every text colour at 4.5:1 or more on its grounds in both themes. `test/design.test.ts` holds every dye at 3:1 or more on `paper`, `raised`, `selected` and `card` in both themes. The lowest dye is weld on `selected` in light, 3.51:1.

## Type

There are four faces.

| Face | Web | iOS | Android | Used for |
| --- | --- | --- | --- | --- |
| Display | Fraunces 600 | New York, the system serif | The system serif | Page titles, and the name in the logo |
| Serif | `ui-serif`, Iowan Old Style, Palatino, Georgia | New York, the system serif | The system serif, Noto Serif on most phones | Memory text, the ramble field, the ask field |
| Sans | Hanken Grotesk 400 and 600 | San Francisco | The system sans | Labels, buttons, navigation, times, states |
| Mono | `ui-monospace` | SF Mono | The system mono | Ids, keys, code |

The web app and the site ship Textor's two faces, Fraunces and Hanken Grotesk, as three font files. Memory text stays in the reader's own serif, so a memory never looks like something the app said. The phone apps ship no font files: each platform draws its own faces, so text looks native. Corners are Textor's: 2px on the web.

On the web the sizes are Textor's. Body text is 17px on a 1.6 line, in Hanken Grotesk. Nothing a reader needs is set below 15px. A page title is Fraunces 600 at 36px to 48px. A memory in the thread is 18px serif, and on its own page 24px. Meta lines and section labels are 15px sans in `muted`, the labels at weight 600, in sentence case.

On iOS and Android, never set a size in points. Pick a text style and let the person's text size setting scale it:

| Role | iOS text style | Android type role |
| --- | --- | --- |
| Memory in the thread | `body`, serif | `bodyLarge`, serif |
| Memory on its own screen | `title2`, serif | `headlineSmall`, serif |
| Screen title | `largeTitle`, serif | `headlineMedium`, serif |
| Meta line: time, kind | `footnote` | `labelMedium` |
| Research term | `caption` | `bodySmall` |
| Section header | The list's own header style | `titleSmall` |

A native section header is the one the platform gives.

## Space and shape

- Spacing steps are [Loom's](https://loom.textorhq.com/space/): 4, 8, 12, 16, 24, 32, 48 and up. Points on iOS, dp on Android, px on the web.
- Text runs no wider than 680px. On a tablet or a desktop, centre the column and leave the rest as paper.
- A hairline is 1px. A stitch is 3px wide.
- On the web a control has Loom's 2px corner. On iOS and Android, controls keep the platform's own corners.
- Touch targets are at least 44px on the web, 44pt on iOS and 48dp on Android.

## The parts

### Stitch

A stitch is a length of thread, 3px wide, in the dye of a memory's family. It is the only coloured shape in the product. A stitch 14px long sits before a kind's name in a list of kinds.

### Thread

The thread is the list of memories in the order they were made, newest first. A 1px `line` hairline runs down the leading edge. Beside each memory, the thread is a stitch as tall as that memory. Days are section labels.

Each memory has a meta line in sans: time, kind, then state if it is not current. Under it is the memory in serif, cut off after three lines.

The stitch shows the state as well as the family:

| State | Stitch | Text |
| --- | --- | --- |
| Current | Solid dye | Ink |
| Waiting | Dashed dye: the memory is a candidate and has not been promoted | Ink |
| Replaced | No dye. The hairline shows through | `muted`, struck through |
| Faded | Dye at depth 1 (see Strength) | `muted` |

The state is also written in the meta line, in lower case: "10:22 PM · Fact · replaced". Current memories show no state word.

### Memory

A memory's own screen has four parts, in the order a person would tell it. Nothing else gets a heading.

1. **The memory.** One stitch down the leading edge, as tall as the part. The gist is large and serif and is never cut off. Under it, on the same stitch, are its traces: the exact words first.
2. **The situation.** When, where, who was there and who it is about, then what was going on, why, how, what was sensed and what was felt.
3. **Tied to.** Every other memory this one is tied to, on one thread with undyed stitches. Each row starts with how: "Brings to mind", "Built from", "Built into", "Earlier version", "Later version".
4. **Record.** How Mordant holds it: kind, state, source, sensitivity, how often it was recalled. Then every change to it.

"Correct it" and "Forget it for good" are at the foot, under a hairline. Forgetting asks before it acts. There is no swipe to delete and no delete button in a list. A request that waits on the person, such as "Trust it", sits right under the memory.

A new fact about a memory goes into one of the four parts. It does not get a part of its own.

### Traces

A memory is its gist, and can also be kept in other forms. Each form is a trace. The gist is what a list, the thread and the weave show. The traces are on the memory's own screen only, under the gist and on its stitch.

| Trace | Name shown | Research term | How it is set |
| --- | --- | --- | --- |
| `verbatim` | Exact words | verbatim trace | Serif, whole, line breaks kept |
| `gist` | Gist | gist trace | Serif |
| `pointer` | Where to find it | transactive memory | "Not held here." in sans, then the place in mono |

- The label line is in sans: the name in `ink`, then in `muted` the research term and only what differs. A trace that is not text names its form ("document"). A trace made after the event says who made it: "made later by claude".
- Exact words are memory text, so they are serif. They are never cut off, tidied or put in quotation marks.
- A trace has no dye and no state word. It belongs to its memory and shares that memory's state.
- A trace can be a picture, a sound, a video, a screen recording or a file. Its label is that word. A picture shows whole, no wider than the text. Sound and video wait behind Listen or Watch with their size, and never play by themselves. Any other file shows its name and size, then Save it.
- A file that has faded says so in `muted`, above the file: "Faded on 3 Mar. Nothing has used it for a while. Open it to bring it back." A faded picture waits behind "Open it" with its size, because showing it is opening it. Opening a file brings it back.
- The owner has one plain-button control under each file: "Keep this file", or "Stop keeping" once it is kept, with "Kept. It will not fade." before it. No icon, no dye.

### The situation

What was around a memory is the second part of its own screen. It is rows of words in sans: When, Where, Who was there, About, What was going on, Why, How, Sensed, Felt. A row with nothing in it is left out.

- After each value, in `muted`, is how it is known: "said by a person", "seen by Mordant" or "judged by the agent".
- No icon, colour or dye stands for a sense or a feeling. A feeling is a word.
- A list, the thread and the weave do not show the situation.

### Brings to mind

One memory can call up another. On a memory's own screen the memories it calls up are rows in "Tied to" that start with the words "Brings to mind".

- The link is the other memory's gist, in serif. Its meta line is in sans: time, then state if it is not current.
- The words are "Brings to mind" everywhere. Not "related", "linked" or "see also".
- No line is drawn between two memories on any screen. The weave shows what memories share. This part shows what one memory calls up.

### What came out of a ramble

A ramble is kept whole as an episode. A model then reads it and keeps each idea as a memory of its own.

- Before the field, one line in sans and `muted` names the model, who runs it, and that the ramble's text is sent there. It is always shown while a model reads rambles. This follows the rule that nothing is hidden.
- After "Keep it", a part named "What came out of it" lists the ideas on a thread. Each has its family's stitch, its kind as the meta line and its text in serif.
- Where an idea calls up an older memory, a line under it reads "Brings to mind:" and links that memory. The line starts at the same edge as the idea's text, in sans and `muted`.
- The ramble itself stays under "Lately", with the stitch of an episode.

### Strength

A memory's strength is how often and how recently it was recalled. The server holds `recall_count` and `last_recalled_at` for every memory, and strength comes from those two. It also holds `salience`, which stays at 0.5 until the consolidation job writes it, so strength does not use it yet. Strength has four depths:

| Depth | Fill | Meaning |
| --- | --- | --- |
| 1 | Dye at 25% | Never recalled, or faded |
| 2 | Dye at 50% | Recalled once or twice |
| 3 | Dye at 75% | Recalled several times |
| 4 | Dye at 100% | Recalled often, or in the last day |

The cut-offs between depths are not set yet. They need real recall data.

Depth appears in strata and in the weave. A cell of the weave keeps a 1px border in full dye at every depth, so a pale cell is still 3:1 against paper. The count is written out on the memory's own screen.

### Strata

Strata is the first view of Mind. It answers one question: what was learned from what happened.

- The bottom row is the ground: every memory that was built from nothing else, one block each, oldest first.
- A memory built from others lies above them. It is as wide as the ground it rests on, and it takes the lowest free row.
- A block is the memory's dye at the depth of its strength, with a stitch on its leading edge. A built block carries its text on one line.
- Pointing at a block, or moving focus to it, fades every block it does not rest on or hold up, and writes the memory under the drawing. Choosing it opens the memory.
- A wide block low down is well founded. A narrow block high up rests on little. That is the point of the drawing, so never set a least width that hides it.
- When nothing has been built yet, the ground is shown alone with a line that says an agent builds on it when it consolidates.

A question typed into Ask opens on the thread, because answers come best match first. On a phone the strata scroll sideways.

### River

River is the second view of Mind. It answers one question: what is fading, and what keeps coming back.

- Time runs from the day of the oldest memory shown, on the leading edge, to today.
- Each memory is one line in its family's dye, from the day it was made. A replaced memory's line ends, with a short ink mark, on the day the newer one was made.
- A line swells on each day the memory was recalled and thins after. A memory that was never recalled is a hairline.
- Lines are ordered strongest today first, so what is fading sinks to the bottom.
- Pointing at a line, or moving focus to it, writes the memory under the drawing with how many days it was recalled on and the last of them. Choosing it opens the memory.
- The river is tall, one line for each memory. Filter by kind or state before reading a large mind.

On a memory's own screen, "Tied to" may open with a small map that uses the same directions: what the memory was built from is below it, what was built from it is above, earlier versions are before it, later ones after, and what it brings to mind is to the side. The map is drawn only when ties run in two or more directions. With one direction the list says it all.

Strength, where it is written for one memory, is a strip of dipped cloth beside a word: Faint, Light, Steady or Strong. The strip is dyed higher the stronger the memory. It is used for nothing else.

### Weave

The weave is the third view of Mind, after strata and the thread. It shows what is held about each subject, and which memories are recalled most.

- Each row is one memory. Rows are in the same order as the thread, and each starts with the same stitch.
- Each column is a subject: a person or agent that memories are about. Columns are 1px hairlines with the subject's name at the top. The most recalled subjects come first.
- Where a memory is about a subject, the crossing is a filled cell, 12px square, in the memory's dye at the depth of its strength.
- A memory that was made from other memories is joined to them by a hairline bracket in the leading margin. So is a memory and the one that replaced it.
- Choosing a column lists the memories on it. Choosing a row opens the memory. Choosing a cell opens the memory with that subject marked.

Two memories are linked when they share a column or a bracket. The server already holds these links as `subject_ids`, `derived_from` and `superseded_by`. It has no topics or places yet. When it does, they become columns.

On a phone the first column of text stays fixed and the subject columns scroll sideways. A screen reader gets the weave as a table: one row per memory, one column per subject, with the strength read as a number.

The weave is a grid and not a drawing of dots joined by lines. A grid keeps the order of the thread, it stays readable with hundreds of memories, and it works as a native table on both phones.

### Other parts

- **Kind label.** The plain name, and under it the research term in `muted`: "Skills, procedural memory".
- **Main button.** Ink fill, paper text. One to a screen. Every other button is plain.
- **Ask.** A serif field on `raised` that reads "Ask your memory".
- **Ramble.** A large serif field on `raised`, with the main button under it. While the app is listening, the speak button reads "Stop listening" and takes the `bad` colour.

## Motion

When a memory is kept, its stitch changes from `line` to its dye over 220ms. With reduced motion it changes at once. Presses and hovers on the web take 120ms. All other motion is the platform's.

## Words

- Kinds, families and states use the same words on every platform. They are in the tables above.
- Sentence case everywhere, section labels included. No exclamation marks. No emoji.
- Name an action by what it does: "Keep it", "Replace with this", "Forget this memory". Follow Textor's rule to [say it plainly](https://github.com/TextorHQ/values/blob/main/VALUES.md#7-say-it-plainly).
- The name is Mordant. In the logo it is set in Fraunces SemiBold, outlined, beside the drop: a drop of mordant between two pieces of cloth, drawn in the style of the Textor needle. In running text the name takes the face of the text around it. The logo's rule and files are in [ICONS.md](../ICONS.md).

## Web

The web app (`src/http/public/app.css`) and the docs site (`site/src/styles/tokens.css`) import Loom's tokens and declare only the dyes, with `light-dark()`. The web app has no bundler, so `npm run design` copies Loom's `tokens.css` to `src/http/public/loom.css`, with the fonts. The site imports `@textorhq/loom/tokens.css`.

In the app:

- The top bar holds the logo at 32px and three places: Ramble, Mind and Settings. The current place is in ink, weight 600, underlined. It has no fill.
- The page has Loom's gutter: 48px, 32px on a tablet, 20px on a phone. Space steps by 8px.
- A button is 48px tall with a 1.5px ink edge and weight 600. The main button is filled with ink. Every other button has the edge and no fill. An action inside a page of text is an underlined word.
- A field has a 1.5px edge in `muted`, so its shape can be seen. The ramble and ask fields sit on `raised`.
- A table starts under a 1.5px ink rule and its rows are parted by hairlines.
- Filters are plain text links. The current one is in ink, weight 600, with a 2px ink underline.

The front page of the site is laid out like the Textor site's: a margin rail down the leading edge with each section's number and one word of the running stitch, in Morse code. Top to bottom the stitch spells "nothing is hidden from you" and ends at the drop. The upper-case label over each section is Textor's and belongs to that page. The app does not use it. The five families are shown each under a thread of its dye. Code sits on an ink panel.

The docs pages are Starlight with the same faces and colours: Fraunces for headings, Hanken Grotesk for text, the logo in the top bar, 2px corners, and tables under an ink rule.

## iOS

Build with SwiftUI, for iOS 26 and later. Copy `design/ios/Mordant.xcassets` into the app. It holds Loom's colours (`LoomPaper`, `LoomInk` and so on) and the dyes, each with its light and dark value. Loom names the accent `AccentColor`, so the app tint is ours with no code. The dyes are `DyeExperience`, `DyeKnowledge`, `DyeCapability`, `DyeSelf` and `DyeFuture`.

- **Places.** A `TabView` with Ramble, Mind and Settings. Ask is the search tab (`Tab(role: .search)`), so it sits where iOS puts search. Mind has a segmented `Picker` for Thread and Weave, and a `Menu` to filter by kind.
- **Bars and sheets.** Leave them to the system. Do not set a bar background or tint a bar with a dye. Liquid Glass is the system's layer and paper is ours: content scrolls on `Paper` under the glass. In iOS 27 a person can set glass from clear to tinted, and standard bars follow that for free.
- **Lists.** Hide the list's own background and put `Paper` behind it. A row in the thread is ours, with its stitch. It is not a system cell with a chevron.
- **Type.** `.fontDesign(.serif)` on memory text and titles, with a text style from the table above. Nothing else sets a font.
- **Buttons.** The main button is `.borderedProminent` tinted `Ink`. All others are system buttons in the app tint.
- **Icons.** SF Symbols, in the tab bar and toolbars only.
- **Touch.** One haptic, `.sensoryFeedback(.success, …)`, when a ramble is kept. Dictation is the keyboard's own.
- **Settings to honour.** Dynamic Type, Reduce Motion, Reduce Transparency, Increase Contrast, Bold Text. The system handles each one when we use text styles and standard bars.

## Android

Build with Jetpack Compose and Material 3. Copy `design/android/res` into the app. It holds Loom's colours as `loom_*` and the dyes as `mordant_*`, with the dark values under `values-night`.

- **Theme.** A fixed `ColorScheme`, light and dark, from the table below. Dynamic colour is off: a palette taken from the wallpaper would sit beside the dyes and blur what they mean.
- **Places.** `NavigationSuiteScaffold` with Ramble, Mind and Settings. It shows a navigation bar on a phone and a rail on a wide screen. Ask is a `SearchBar` at the top of Mind. Mind has a segmented button row for Thread and Weave, and Material filter chips for kinds.
- **Screens.** Draw edge to edge. Support predictive back. Lay out for any size and either orientation: Android 17 no longer lets an app opt out on large screens.
- **Type.** `FontFamily.Serif` on memory text and titles, with a type role from the table above. Everything else keeps the Material default.
- **Buttons.** The main button is a filled `Button` with `ink` as its container and `paper` as its content. All others are Material buttons as they come.
- **Shape and motion.** Keep Material's shapes. Use the standard motion scheme, not the expressive one.
- **Icons.** Material Symbols, in the navigation bar and app bars only.
- **Touch.** One haptic, `HapticFeedbackConstants.CONFIRM`, when a ramble is kept.

| Material role | Loom role |
| --- | --- |
| `background`, `surface` | `paper` |
| `surfaceContainer` and its lower and higher steps | `raised` |
| `onBackground`, `onSurface` | `ink` |
| `onSurfaceVariant`, `outline` | `muted` |
| `outlineVariant` | `line` |
| `primary`, `tertiary` | `accent` |
| `onPrimary`, `onTertiary` | `on-accent` |
| `primaryContainer`, `secondaryContainer` | `selected` |
| `onPrimaryContainer`, `onSecondaryContainer` | `ink` |
| `secondary` | `muted` |
| `error` | `bad` |

The dyes are not in the colour scheme. Give them to the app through a `CompositionLocal`, keyed by family.

## Changing the language

1. A change to a colour, face, size or step that is not a dye goes to Loom first. Then move Mordant to the new Loom commit in both `package.json` files.
2. A dye, a depth or the weave cell: edit `design/tokens.json`, then change the same dye in the two stylesheets.
3. Run `npm run design`. It rewrites the iOS colour sets, the Android colour files, and the web app's copy of Loom.
4. Run `npm test`. `test/design.test.ts` fails if a stylesheet declares a colour that is not a dye, a generated file is stale, or a dye falls below 3:1 on a Loom ground.

The design skills in [`.claude/skills`](../.claude/skills/README.md) check layout lines, copy and icons.

## Not done yet

- Traces, the situation, "Brings to mind" and what came out of a ramble show on the web only. The Android and iOS memory screens do not list them yet.
- Pictures, sound and files are not on the phone apps yet.
- A list does not yet say that a memory keeps its exact words.
- Strata, the tie map and the strength strip are on the web only (`src/http/public/strata.js`, `strata-layout.js`). The phone apps still open Mind on the thread.
- River is on the web only (`src/http/public/river.js`, `river-layout.js`). The lift of one recall halves every 14 days. That is a first guess and needs real recall data. The server sends the latest 50 days a memory was recalled on, so older swells are not drawn.
- The weave is built on the web (`src/http/public/weave.js`) on Android (`android/app/src/main/kotlin/app/mordant/MindScreen.kt`) and on iOS (`ios/Mordant/MindView.swift`).
- On iOS the screen title is the navigation bar's own, in the system sans, because bars are left to the system. The serif title rule holds on the web and Android.
- The iOS build reads `design/ios/Mordant.xcassets` in place.
- The cut-offs between the four depths of strength are a first guess: never recalled, once or twice, three to nine times, and ten or more or in the last day. They need real recall data.
- Few memories name a subject yet, so the weave has few columns. Agents are now told to set `subject_ids`.
- A field's border is `line`, which is 1.29:1 on paper. The field is told apart by its `raised` fill and its label. If that is too faint in use, the border moves to `muted`.
- The Android and iOS builds read the generated colour files and the app icon. Neither app has run on a phone yet, so nobody has checked how they look.
- The Android app uses the three Material Icons that ship with Compose (Create, List, Settings), not Material Symbols, and has no in-app speech: a person dictates with the keyboard's own microphone.
