# Client

**Scope**: the iOS 9 web app in `public/` (`app.js`, `app.css`, `index.html`): viewport, touch, typing
box, toolbar, bookmarks, long-press menu. Server side of input: `src/input.js`.

**Related**: [Entry point](../../AGENTS.md) · [Frame pipeline](frame-pipeline.md) · [README, Using it](../../README.md#using-it)

## Rules and decisions

- **ES5 only**, see the core rules in [AGENTS.md](../../AGENTS.md#core-rules). Check by parsing
  `app.js` with `vm.Script` and grepping for forbidden syntax and ES2015+ library calls (Safari 9 has some of them; the rule stays
  plain ES5). The e2e test runs it in modern
  Chromium with an iPad user agent, so it does **not** catch ES6 syntax.
- **Home-screen app**: on iOS 9 it has its own cookie jar, so the saved URL keeps `?token=`.
  `user-scalable=no`, because a pinch would scale the stream and blur it.
- **Device id**: 32 hex chars from `crypto.getRandomValues`, kept in `localStorage`. It names the
  session and the saved-login file, so the server validates it strictly.
- **Touch**: tap on `touchend` (no 300 ms delay, no synthetic mouse events), more than 10 px movement is
  a swipe, 600 ms is a long press (menu). Coordinates go to the server as fractions 0–1 of the frame.

### Typing box

- The stream is an image, so iOS has no field to raise its keyboard for, and it only does so for a field
  the user tapped. A tap's response says whether a text field got focus (`describeFocus` walks open
  shadow roots, which Home Assistant's login needs); the client then shows the box, in password mode for
  password fields, and the user taps it once more.
- **Live typing**: every change is sent as an `edit` input = delete `back` characters, then type
  `text`. The client diffs the box against what the remote field already received (common prefix,
  surrogate pairs kept whole), keeps one request in flight and sends later changes together.
  `typingGen` drops replies that arrive after the box was reset. Box `maxlength` 500 = server cap.
  This is what lets search fields filter as you type.
- Enter, Tab and Delete wait until typing has caught up, then press the key; Return on the iOS keyboard
  is Enter. Key responses report focus too, so Tab into a password field masks the box.
- Overlaying the box on the remote field was considered and not wanted: the separate box is fine.

### Bookmarks

- ★ button with its own panel, hidden when `BOOKMARKS` is empty. Not a `<select>`: that needs a
  placeholder option, and a native select cannot re-pick its current entry.
- `BOOKMARK_VIEW=list|tiles`; tiles are 112 px squares across the top, with the icon or the initial.
- Icons: `Name=URL|file.png`, plain file names from `bookmark-icons/` (git-ignored, mounted read-only),
  read at start, checked by magic bytes, at most 512 KB, served from memory at `/bookmark-icons/<index>`
  behind the token. A missing icon stops the start. Code: `parseBookmarks` in `src/config.js`,
  `loadBookmarkIcons` in `src/server.js`.

### Toolbar and layout

- Hiding the toolbar ("Full") re-renders the page at the new height; the choice is kept in
  `localStorage`.
- A new size (rotation, toolbar) reopens the session with the last address and `resume: true`: an
  existing session keeps its page, one the gateway dropped meanwhile comes back at that address
  instead of as an empty page. A turn while the session is still opening is caught when it opens.
  Failed opens retry on a single 5 s timer. The long-press menu reaches bookmarks, keyboard and restart when it is hidden.
- The typing box overlays the stream instead of resizing it, so the page does not re-layout each time.
