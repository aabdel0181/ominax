# Product usage data and diagnostics

OminaX never sends usage data to T3 Code, and by default it sends none at all. Telemetry has three levels, **Off** (OminaX's default), **Minimal**, and **Full**, and it only ever goes to an analytics server you run yourself. Usage events do not include prompts, responses, lesson text, the text of quiz answers or file contents. You can include conversation text in an [agent feedback](#agent-feedback) report that you preview and approve.

## Sending usage data to your own server

Set these in the server's environment (for the desktop app, see [below](#environment-variables-and-managed-policies)):

- `T3CODE_POSTHOG_KEY` to your PostHog project key, and `T3CODE_POSTHOG_HOST` to your PostHog URL, for example `https://posthog.example.ts.net`. Events go to PostHog's batch API.
- Then either choose **Minimal** or **Full** in Settings, or set `T3CODE_TELEMETRY_ENABLED=true` (with no level saved, it means Full) or `T3CODE_TELEMETRY_TIER=minimal|full`.

Without a key and host, telemetry is locked Off and Settings says it is locked by `T3CODE_POSTHOG_HOST`. Setting `T3CODE_TELEMETRY_HOST` instead sends to an ingest server you name, in T3 Code's own format; OminaX has no default for it.

Change the level in **Settings → General → Privacy & telemetry** in the web and desktop apps. Settings lists a computer only when its level differs from this device. The mobile app has no level: the computer a phone is connected to sends the usage events, at that computer's level.

## Levels

- **Minimal** sends [individual usage events](#what-minimal-sends) with hashed IDs.
- **Full** adds [custom model names and more diagnostics](#what-full-adds), such as crash and performance reports. A custom model name [can reveal a private deployment](#what-full-can-reveal). Full takes effect as soon as you select it.
- [**Off**](#turning-telemetry-off) stops usage events, automatic error reports, connection diagnostics and agent feedback delivery. OminaX sends no event when you turn telemetry off. The mobile app's own reports have [separate switches](#separate-diagnostics).

### What Minimal sends

- **App and host:** app version, release channel, operating system, CPU architecture, WSL distribution family (such as Ubuntu or "other"), server mode, and client type.
- **Clients:** surface (web, desktop, mobile, or CLI), browser name, device type and model, how the client connects, and the number of threads and projects.
- **Turns:** provider, catalog model name, reasoning effort, service tier, permission and interaction mode, how the turn started (for example scheduled or by a subagent), outcome, duration, and token counts.
- **Tools and features:** names of T3 tools that agents call, their outcome and error code, delegated task results, some feature names, and the outcome of ChatGPT sign-in and account transfer. Lesson features are counted too: new lessons, side chats opened and finished, quiz cards and whether each answer was right, What's new actions, viewing and changing the knowledge map, and changes to courses.
- **Links:** hashed IDs that link an install to its devices and T3 Connect account. See [Identifiers](#identifiers).

Each event has its own ID and timestamp. Minimal omits custom model names. No level sends repository names. A model name is sent when OminaX's bundled catalog has it, or when the provider's own list has it and you sign in to the vendor directly. Any other model appears as `custom:<driver>`, for example `custom:codex`.

### What Full adds

- Custom model names, after filtering.
- Provider sign-in type (such as a Claude plan, an API key or a custom endpoint), the number of provider instances, and the provider drivers you enabled.
- Names of settings you changed from their default, never their values. This includes the Labs features you turned on.
- How many tool calls of each kind a turn made, and how many times a turn used each tool from a fixed list. Never a command, a file path, or the name of an MCP server or custom tool.
- The version of the provider CLI, when it is a plain version number.
- Time to first output, how long the database took to open at startup, and event-loop stall signals with memory use.
- A summary of slow operations, at most once every 6 hours: how many app requests and Git operations ran, their typical and slowest times, the 10 slowest of each by name, and the size of the database file. Live updates that stay open are not counted. The names are the names of the operations in OminaX's code. The summary has no arguments, paths, branch names or SQL.
- A count each time a provider process stops by itself during a turn, with the provider name.
- A count when the desktop window's process dies or the server did not stop cleanly, with a reason from a fixed list. OminaX sends at most one of these an hour for each.
- The result of a server update: committed, rolled back or failed, with the two version numbers.
- Automatic error reports: the error class or failure code, up to 8 source file names with line numbers, a fingerprint, and a repeat count. Reports never include the error message or the full stack.

## Identifiers

Usage events use pseudonymous IDs.

- **Install ID.** When telemetry is on, each server or desktop install creates a random ID in the `anonymous-id` file in its state directory (`~/.ominax/userdata/anonymous-id` by default). Events carry a SHA-256 hash of it as PostHog's `distinct_id`.
- **Device and account IDs.** As a client connects, it can give the host hashes of a random device ID and the signed-in T3 Connect account ID. The web and desktop apps do this only when their telemetry is on. The host sends them on only at Minimal or Full.

OminaX does not use your Claude, OpenAI, or other provider account to identify you.

## What Full can reveal

A custom model name can reveal a private deployment, an internal proxy, or a company name. OminaX filters out URLs, spaces, unusual characters and common token and email patterns, and keeps only the file name of a local model path. Filtering cannot catch every sensitive value. If this is sensitive, keep Minimal or choose Off.

## How your choice applies

Your choice is saved on this device. OminaX also writes it to each connected host that you can change and that is not locked.

- **Lowering** applies at once to those hosts. Later, a device with the lower choice also lowers a host when it connects, unless the host has a newer choice.
- **Raising** asks first, and applies only to the hosts you select.
- **Not changed:** read-only connections, offline hosts, hosts locked by an [environment variable or managed policy](#environment-variables-and-managed-policies) (including a host with no analytics server set), and hosts too old for the three levels.
- **Paused hosts:** a desktop app sends nothing until your login shell answers.
- **Unreadable settings:** if a saved choice exists but cannot be read when OminaX starts, it uses Off until it can.

## Turning telemetry off

Choose Off in Settings. Each device or host that applies Off stops sending telemetry, drops queued events and cancels retries. Turning telemetry back on does not send the discarded events. Off does not delete data already sent to your server, stop your own [OpenTelemetry export](#export-diagnostics-to-your-own-opentelemetry-receiver), or stop [agent activity](#agent-activity-for-mobile-notifications), which has its own setting.

## Environment variables and managed policies

These take precedence over the saved setting and lock it. Settings then shows the locked level, cannot change it, and names what locks it.

- **Server / CLI:** set `T3CODE_TELEMETRY_TIER=off|minimal|full`, `T3CODE_TELEMETRY_ENABLED=true|false`, or `DO_NOT_TRACK=1` before starting. Precedence: managed policy, then `DO_NOT_TRACK`, then `T3CODE_TELEMETRY_ENABLED=false`, then `T3CODE_TELEMETRY_TIER`, then `T3CODE_TELEMETRY_ENABLED=true`, then CI detection, then the saved setting. An unknown `T3CODE_TELEMETRY_TIER` value means Off. In OminaX, `T3CODE_TELEMETRY_ENABLED=true` turns a saved Off into Full. CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`, and others) default to Off unless one of those two variables is set. With no `T3CODE_POSTHOG_KEY` and `T3CODE_POSTHOG_HOST` (or `T3CODE_TELEMETRY_HOST`), every level is locked Off.
- **Desktop app:** on macOS and Linux, set the variables, including `T3CODE_POSTHOG_KEY` and `T3CODE_POSTHOG_HOST`, in your login shell profile, then restart the app. The app sends no telemetry until it reads them from your own login shell. On Windows, set `T3CODE_POSTHOG_KEY` and `T3CODE_POSTHOG_HOST` as Windows user environment variables (the PowerShell profile is read only for `T3CODE_TELEMETRY_ENABLED`, `T3CODE_TELEMETRY_TIER` and `DO_NOT_TRACK`); with the WSL backend, set all of them that way.
- **Managed policy:** administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.

## Separate diagnostics

- **T3 Connect connection diagnostics.** OminaX builds have no T3 Connect relay tracing endpoint, so they send no connection traces at any level.
- **Mobile crash reports and connection traces.** The mobile app sends crash and error reports and its own connection traces through the T3 Connect relay. **Send crash reports** and **Send connection traces** in **Settings → About T3 Code → Diagnostics** turn them off. A computer's telemetry level does not change them.

## Agent feedback

Ask your agent to report an OminaX bug or missing capability. Reports go to the analytics server set above, like usage events, never to T3 Code, although the app's own copy still names the T3 team; with telemetry Off, an approved report stays on your machine. Choose how reports are sent in **Settings → Maintenance → Agent feedback**.

- **When I ask** (default) shows you a report when you ask for one. Nothing is sent until you approve it.
- **Off** disables feedback tools and `ominax feedback`.
- **Automatic** also lets agents report OminaX problems on their own. These reports can include the problem kind, tool or command name, error code, provider, and model. They exclude report and conversation text. This mode enables `ominax feedback` CLI reporting (up to 10 reports per hour).

A report you approve contains what the agent expected, what happened, and any workaround (up to 300 characters each), plus an outline of recent turns without their text. If you select **Include the conversation**, it also contains up to 16 KB of conversation text. Before saving a report, OminaX tries to remove your home folder, username, hostname, workspace paths, branch, project title, Git remotes, and secret-like strings; read the preview. Reports are sent without your install ID or host details. See local copies with `ominax feedback list [--json]`.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is not telemetry, and the telemetry level does not change it. Turn it off on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
