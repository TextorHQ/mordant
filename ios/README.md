# Mordant for iOS

The native iOS app. It is a client of a Mordant server and speaks the same HTTP API as the web app. It follows the [design language](../docs/design.md#ios).

## What it does

- **Sign in** to a server by its address, or create an account there.
- **Ramble.** Say what is on your mind and keep it. Each ramble is kept whole, as an episode, with its exact words. Where the server has a model for it, the ideas in the ramble are listed under it.
- **Mind.** Every memory you may see, in any state. Filter by kind or state, and switch between the thread and the weave.
- **Ask.** The search tab. It lists the memories that match, best first.
- **A memory.** Its whole story: where it came from, who can recall it, how often it was recalled, its versions and its record. You can correct it, trust a memory that is waiting, or forget it.
- **Settings.** People and agents, channels, grants and the recall log, to read. Adding them is done in the web app.

## What it does not do yet

- It cannot add people, channels or grants.
- It is not in the App Store. Build it yourself.

## Build

You need Xcode 26 or later. Open `Mordant.xcodeproj` and run the `Mordant` scheme. The app needs iOS 26.

From a terminal:

```sh
cd ios
xcodebuild test -project Mordant.xcodeproj -scheme Mordant \
  -destination "platform=iOS Simulator,name=iPhone 17" CODE_SIGNING_ALLOWED=NO
```

To try it against a server on your own Mac, run the server (`npm run dev` in the repository root) and sign in from the simulator with the address `http://localhost:8080`.

## How sign-in is kept safe

- The app sends a token only over HTTPS. Plain HTTP is allowed for `localhost` and `127.0.0.1` and nowhere else (`serverAddress` in `API.swift`).
- The session token is kept in the Keychain, for this device only.

## Layout

| File | Holds |
| --- | --- |
| `Model.swift` | The kinds, families and states of memory, and the shapes the server answers with |
| `API.swift` | The HTTP client |
| `Weave.swift` | Strength, subjects and brackets. The same rules as `src/http/public/weave.js` |
| `Store.swift` | The sign-in, and the Keychain |
| `Parts.swift` | The dyes, the stitch and the other shared parts |
| `MordantApp.swift` | Sign-in and the tabs |
| `RambleView.swift`, `MindView.swift`, `MemoryView.swift`, `SettingsView.swift` | The screens |

The colours and the app icon are not copied into the app. The project reads `design/ios/Mordant.xcassets`, which `npm run design` writes from Loom and `design/tokens.json`.

The app has no dependencies beyond the iOS SDK.
