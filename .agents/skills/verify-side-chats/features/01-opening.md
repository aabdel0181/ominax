# Opening

Opening a side chat from a lesson highlight keeps the selected excerpt and its surrounding context in the side-chat panel.

## Sub-features

- `opening-selection` opens from the text-selection toolbar.
- `opening-shortcut` opens from the registered Ask-in-side-chat selection shortcut.
- `opening-panel` shows the quoted excerpt and context divider.
- `opening-sent-message` opens from text the tutor sent with `send_to_user` (most of an Opus lesson's teaching, APP-184); the highlight shows on that message.

## How to get to it (user POV)

- Select words in an assistant lesson reply and choose **Ask in side chat**.
- With the selection still live, press the configured Ask-in-side-chat shortcut (`Mod+Alt+S`).

## Driving it with the Browser panel

Preconditions: a lesson with a finished assistant reply (the QA lesson `Replay: showcase` works).

- **Selection.** Select a fresh phrase with the SKILL.md `select` snippet (`SCOPE = '[aria-label="Conversation"]'`), then `preview_click` `role=button[name='Ask in side chat']`. The `Side chat` region opens; `[aria-label="Side chat path"]` reads `Lesson > <phrase>` and the panel asks `What do you want to know about “<phrase>”?`.
- **Shortcut.** Select another fresh phrase, blur the composer (`document.activeElement.blur()` in the same snippet), then `preview_press` `s` with modifiers `["Control","Alt"]` (`Meta` on macOS). The path reads `Lesson > <new phrase>`.
- **Sent message.** In a lesson with a `send_to_user` message (`[data-sent-message]`; Opus lessons have many), run the `select` snippet with the loop's selector changed to `[data-sent-message]`, then choose **Ask in side chat**. The panel opens on the phrase and the phrase is highlighted in the sent message. Send one question: the reply should use the lesson (the opening summary ran, not `(summary unavailable)`, on a real text model).
- **Words before the picture (real model).** Ask for something picturable ("draw that"). The words arrive as a sent message first and the picture after them; the first `send_to_user` result in the side chat's turn reads "If what you explained can be pictured, draw it now" (APP-208). Its thinking before the words should be about the words, not SVG coordinates (session log).
- **Proof.** `preview_snapshot` with `save: true`; copy the PNG into the evidence directory.
- **Busy lesson.** With a Haiku check, open a side chat while the lesson is answering and confirm its
  opening prompt includes `The lesson is still answering. So far:` and a line from the running turn.

## Gotchas

- Use the `select` snippet. Whole-element and list-item selections didn't raise the toolbar in the 2026-11-04 run.
- A phrase inside an existing side chat's highlight reopens that chat instead of opening a new one. Pick text nobody has asked about yet.
- Upstream's `/side` and `/btw` are hidden in T3 Learn (APP-3), so they are not entry points.
- With Replay the context divider reads `Side chat context (summary unavailable)`. That is expected, not a failure.
