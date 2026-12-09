# Mordant for Android

The native Android app. It is a client of a Mordant server and speaks the same HTTP API as the web app. It follows the [design language](../docs/design.md#android).

## What it does

- **Sign in** to a server by its address, or create an account there.
- **Ramble.** Say what is on your mind and keep it. Each ramble is kept whole, as an episode, with its exact words. Where the server has a model for it, the ideas in the ramble are listed under it.
- **Mind.** Every memory you may see, in any state. Ask for one, filter by kind or state, and switch between the thread and the weave.
- **A memory.** Its whole story: where it came from, who can recall it, how often it was recalled, its versions and its record. You can correct it, trust a memory that is waiting, or forget it.
- **Settings.** People and agents, channels, grants and the recall log, to read. Adding them is done in the web app.

## What it does not do yet

- It has no speech of its own. Use the keyboard's microphone to dictate a ramble.
- It cannot add people, channels or grants.
- It is not in an app store. Build it yourself.

## Build

You need JDK 17 or later and the Android SDK. Android Studio installs both.

```sh
cd android
./gradlew assembleDebug        # the app, at app/build/outputs/apk/debug/
./gradlew testDebugUnitTest    # the tests
./gradlew lintDebug
```

To try it against a server on your own computer, run the server (`npm run dev` in the repository root), start an emulator, and sign in with the address `http://10.0.2.2:8080`.

## How sign-in is kept safe

- The app sends a token only over HTTPS. Plain HTTP is allowed for `localhost`, `127.0.0.1` and `10.0.2.2` and nowhere else. `serverAddress` in `Api.kt` and `res/xml/network_security_config.xml` both hold this rule.
- The session token is sealed with a key in the Android Keystore before it is stored (`Session.kt`).
- The sign-in is left out of backups and device transfers.

## Layout

| File | Holds |
| --- | --- |
| `Model.kt` | The kinds, families and states of memory, and the shapes the server answers with |
| `Api.kt` | The HTTP client |
| `Weave.kt` | Strength, subjects and brackets. The same rules as `src/http/public/weave.js` |
| `Theme.kt`, `Parts.kt` | The colour scheme, the dyes, the stitch and the other shared parts |
| `App.kt` | Sign-in and the three places |
| `RambleScreen.kt`, `MindScreen.kt`, `MemoryScreen.kt`, `SettingsScreen.kt` | The screens |

The colours are not copied into the app. The build reads them from `design/android/res`, which `npm run design` writes from Loom and `design/tokens.json`.

Every dependency is pinned to an exact version. Dependabot proposes each bump.
