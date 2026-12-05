# Links

A file, commit or PR link in a side-chat reply opens in the lesson's right panel, beside the side-chat tab. The side chat has no panel of its own.

## Sub-features

- `links-file` opens a file or folder link as a file tab in the lesson's panel.
- `links-commit` opens a commit link in the lesson's Diff tab (needs a project with a GitHub remote).

## How to get to it (user POV)

- In an open side chat, click a file chip or a commit link in a reply.

## Driving it with the Browser panel

Preconditions: an open side chat whose reply holds a file link. Replay replies have none; use an old side chat from QA's database (`json_extract(payload_json,'$.text') LIKE '%](/%'` on `orchestration_v2_projection_messages`, joined to threads with `$.sideChat.lessonThreadId`), or ask a Haiku side chat to "reply with a markdown link to README.md".

- **File.** Scroll the link into view inside `[aria-label="Side chat"]` and `preview_act` click it at its box. A new tab named after the file shows in the panel's tab strip next to the side-chat tab, and the file viewer shows the path. Clicking the side-chat tab brings the side chat back with its composer.
- **Commit.** Click a `github.com/<owner>/<repo>/commit/<sha>` link in a project whose origin is that repo. The panel switches to its Diff tab for that commit.

## Gotchas

- A link to a path that no longer exists still opens a tab, which reads "The file could not be accessed or read". The tab opening is the proof.
- Before APP-182, these clicks did nothing: they opened on the side chat's own panel key, which never renders.
