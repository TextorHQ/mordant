# Embedding Mordant

An app can show a person's memory inside a frame, with the same views the web app has. The app owns the page around the frame. Mordant owns what is in it, so nothing is drawn twice.

The frame is `/embed`. It is the web app without its header, navigation and settings. A person is always signed in.

## How to embed

1. Name the page's origin in `MORDANT_EMBED_ORIGINS`, for example `http://127.0.0.1:5173`.
2. From your server, ask for a code with the person's session token: `POST /v1/auth/handoff`. The answer is `{ "code": "mdt_code_…" }`.
3. Point the frame at `/embed?code=<code>#<route>`. The frame trades the code for a session of its own and takes the code out of its address.
4. Listen for the messages below.

A code works once and for one minute. A code that is used, late or unknown gets the same answer, `401`. Ask for a new code for each frame. Codes live in the server's memory, so a restart voids them, and a hosted copy with several servers needs the request for a code and its trade to reach the same one.

The code is the only thing in an address. The session never is.

## Routes

The route is the hash. These names are stable.

| Route | Shows |
| --- | --- |
| `#mind` | The mind, as in the web app: Strata, River, Thread and Weave, with its filters. This is the default. |
| `#mind/<id>` | One memory in full: its words, files, situation, ties and record. |
| `#card/<id>` | A small card for one memory: its words, kind, when, where it came from and its state, and a link, Open. |
| `#ramble` | The ramble page. |

Any other route shows `#mind`. Settings are not shown in a frame. Inside the mind, links such as `#/mind/<id>` also work, with or without the slash.

Add `?theme=light` or `?theme=dark` to the address to set the colours. With none, the frame follows the system setting.

## Messages

The frame sends these to the page that holds it. It sends them only to an origin in `MORDANT_EMBED_ORIGINS`, never to `*`. It learns which one from the browser's list of ancestors, then the referrer, and with a single origin set it uses that one.

| Message | Sent when |
| --- | --- |
| `{ type: "mordant:ready" }` | The first view is drawn. |
| `{ type: "mordant:height", height }` | The page's height changes, in pixels. Size the frame to it. |
| `{ type: "mordant:open", id }` | A person chooses Open on a card. Show the whole memory, for example in a frame at `#mind/<id>`. |
| `{ type: "mordant:signed-out" }` | The session has ended or no code was good. Send a new code. |

The page can send `{ type: "mordant:theme", theme: "light" | "dark" }` to the frame. The frame ignores any message that does not come from its parent page at a listed origin.

## What the frame can do

The frame holds a person's session, the same as a sign-in on the web. It keeps the session in `sessionStorage`, so it lasts while the window is open, it is never shared with the web app's own sign-in, and no cookie is set. In a frame on another site a browser may split or clear long-term storage, which is why it is not used. Send a new code each time the window opens.

`/embed` is the only page that answers with `frame-ancestors` set to your origins. Every other page, and `/embed` with none set, answers with `frame-ancestors 'none'`.

A copy on a person's own machine still answers only when addressed as this machine (`127.0.0.1`, `localhost` or `[::1]`). A frame inside a page on another local port works, because the request is addressed to Mordant.

## Example parent page

```html
<iframe id="mordant" width="480" height="120"></iframe>
<script type="module">
  const MORDANT = "http://127.0.0.1:4673";  // where Mordant listens
  // Your server calls POST /v1/auth/handoff with the person's token, then gives the page the code.
  const { code, memoryId } = await (await fetch("/my-server/mordant-code")).json();
  mordant.src = `${MORDANT}/embed?code=${code}&theme=dark#card/${memoryId}`;
  addEventListener("message", (e) => {
    if (e.origin !== MORDANT) return;
    if (e.data.type === "mordant:height") mordant.height = e.data.height;
    if (e.data.type === "mordant:open") location.href = `/memory/${e.data.id}`;
    if (e.data.type === "mordant:signed-out") mordant.src = "about:blank"; // ask your server for a new code
  });
</script>
```

To try it in a real browser, run `npx tsx scripts/embed-check.ts`. It needs Playwright and Chromium.
