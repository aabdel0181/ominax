# Privacy and telemetry

OminaX never sends usage data to T3 Code, and by default it sends none at all. Telemetry has three levels, **Off** (OminaX's default), **Minimal**, and **Full**, and it only ever goes to an analytics server you run yourself. In **Settings → General → Privacy & telemetry** on web or desktop choose a level. Usage events exclude prompts, replies, lesson text, the text of quiz answers, file contents and repository names.

- **Minimal** sends individual events with device and app details, provider, catalog model, permissions, tool names, outcomes, timings and token counts. Lesson features are counted too: new lessons, side chats opened and finished, quiz cards and whether each answer was right, What's new actions, viewing and changing the knowledge map, and changes to courses. Vendor lists can include early-access models. Custom names become labels.
- **Full** adds filtered custom model names, sign-in type, enabled providers, changed setting names, tool counts, performance and automatic error reports. **Assume a custom name can identify your company or deployment.**
- **Off** (default) stops usage events, automatic error reports, connection diagnostics and agent feedback delivery. Queued events are dropped. In-flight requests can finish. Provider requests, update checks, mobile reports, local logs and your own exports have separate controls.

## Sending usage data to your own server

Set these in the server's environment:

- `T3CODE_POSTHOG_KEY` to your PostHog project key, and `T3CODE_POSTHOG_HOST` to your PostHog URL, for example `https://posthog.example.ts.net`. Events go to PostHog's batch API.
- Then either choose **Minimal** or **Full** in Settings, or set `T3CODE_TELEMETRY_ENABLED=true` (with no level saved, it means Full) or `T3CODE_TELEMETRY_TIER=minimal|full`.

For the desktop app on macOS and Linux, set them in your login shell profile and restart the app; it sends nothing until it reads them from your login shell. On Windows, set `T3CODE_POSTHOG_KEY` and `T3CODE_POSTHOG_HOST` as Windows user environment variables (the PowerShell profile is read only for `T3CODE_TELEMETRY_ENABLED`, `T3CODE_TELEMETRY_TIER` and `DO_NOT_TRACK`); with the WSL backend, set all of them that way.

Without a key and host, telemetry is locked Off and Settings says it is locked by `T3CODE_POSTHOG_HOST`. Setting `T3CODE_TELEMETRY_HOST` instead sends to an ingest server you name, in T3 Code's own format; OminaX has no default for it.

## Check other devices

Settings lists computers that differ from this device. Changes apply to connected, writable, unlocked hosts (a host with no analytics server set is locked). Check which hosts accepted the change. Applying Full can immediately raise connected hosts on Minimal. Raising a host from Off needs confirmation. Reconnecting can lower a host's level if your choice is newer, never raise it.

Check offline or read-only hosts directly. Hosts that predate the three levels ignore your saved choice. To opt out, set `T3CODE_TELEMETRY_ENABLED=false` on those hosts.

## Environment variables and managed policies

Set `T3CODE_TELEMETRY_ENABLED=false` before starting a server. For a service put it in [`service.env`](./background-service.md#configure-the-service-environment) and run `ominax service restart`. For desktop set it in your login shell or PowerShell profile and restart. For WSL set it in Windows user environment variables. Check that Settings shows a locked level.

Precedence, highest first:

1. [Managed policy](./managed-policy.md#other-capabilities) disabling telemetry
2. `DO_NOT_TRACK=1`
3. `T3CODE_TELEMETRY_ENABLED=false`
4. `T3CODE_TELEMETRY_TIER` (`off`, `minimal` or `full`, invalid values mean Off)
5. `T3CODE_TELEMETRY_ENABLED=true` (turns a saved Off into Full)
6. CI detection (Off), then saved choice

## Separate diagnostics

- On mobile disable **Send crash reports** and **Send connection traces** in **Settings → About T3 Code → Diagnostics**. Host settings don't control these. Crash reports can include messages, stack traces and IDs. Review local reports before sharing.
- OminaX builds have no T3 Connect relay tracing endpoint, so the server, desktop and web apps send no connection traces at any level. The relay sends the mobile app's traces and reports to Axiom, with about 30 days' retention.
- **Settings → Sharing & access → Publish agent activity** shares project and thread titles, models and status with the relay for [phone alerts](./remote-access.md#mobile-notifications). Turn it off separately on each host.

## Your data

Hashed IDs link installations, devices and Connect accounts over time. Each install's ID is in `~/.ominax/userdata/anonymous-id`, and events carry its SHA-256 hash as PostHog's `distinct_id`. Usage events and agent feedback go only to the server you set [above](#sending-usage-data-to-your-own-server), so that server decides how long they are kept. Turning telemetry off leaves data already sent there in place.

## Agent feedback

Reports go to the analytics server you set [above](#sending-usage-data-to-your-own-server), like usage events, never to T3 Code, although the app's own copy still names the T3 team. In **Settings → Maintenance → Agent feedback**, choose **Off**, **When I ask** (default) or **Automatic**. Review redactions before approving. **Include the conversation** adds up to 16 KB of text. Automatic reports omit conversation and free-form text but can include tool names, error codes, provider and model. Reports stay local when telemetry is Off. Inspect them with `ominax feedback list`.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
