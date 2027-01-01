# Product analytics

[User promises and precedence](../user/telemetry.md) · [Tier resolution](../../packages/shared/src/otelEnvironment.ts)
· [Fleet decisions](../../apps/web/src/lib/telemetryFleet.logic.ts)

## Consent

- Only missing preferences default to Minimal ([Off in OminaX](#ominax-d16)). Unreadable consent means Off without a timestamp.
  Desktop sends nothing until the preferred shell answers. A working fallback PATH cannot establish consent.
- Only `server.setTelemetryTier` changes host consent. Keep the saved tier and timestamp together.
  Locks and pauses cap collection without changing saved choices.
  Check consent before and after reading IDs on web and desktop, including for remote connections.
- Until the primary host reports, [web and desktop](../../apps/web/src/lib/telemetryFleet.ts)
  apply the last stored lock, if any. A remote host that connects first can receive client details
  before a new Off lock takes effect or miss them until reconnect after that lock is removed.
- Background sync only lowers. Skip offline, legacy, locked and read-only hosts. Never propagate
  defaults or overwrite a newer choice. Ties favor privacy. Try each choice once per host
  per connection. Retry failed writes after reconnect.
- Raise only explicit, still-eligible targets. Review raises to Minimal. Full applies immediately
  unless a target host is Off, which requires review. Failed local saves can lower but never raise.
- Enforce the tier at collection and delivery. Never backfill past events on a raise.
  On reduction reproject queued batches or drop them, clear pending repeats and invalidate in-flight
  retries even if consent returns. Off neither flushes nor reports the change.
- Web relay tracing needs device and primary-host permission. Respect exporter kill switches.
  [End the consent interval](../../packages/shared/src/relayTracing.ts) immediately on withdrawal.
  Mobile usage follows each host. Mobile crash and trace switches are independent. Nitro sends no
  telemetry of its own.

## Data boundaries

- Generate a random install identity only when permitted. Never derive identity from provider
  accounts. Accept only [hashed IDs](../../packages/shared/src/telemetryId.ts) from clients.
  Ingest keys owner IDs. Resolve owners at query time and never merge distinct Connect accounts.
- Attribute fields to the originating socket. Never infer a client from the server.
  Count turns by command ID. Reconnecting inflates connection counts.
- Deploy ingest allowlists before adding [sender fields](../../apps/server/src/telemetry/eventProjection.ts).
  Drop unknown fields. No repository names, credentials, prompts or paths in usage events.
  At Minimal treat unverified model names as custom. [Provider routes](../../apps/server/src/telemetry/ProviderDimensions.ts)
  must distinguish direct sign-in from custom, tenant and unknown endpoints.
- Even at Full use closed tool names and setting names only. Aggregate calls. Per-call events
  once generated a million rows daily. Client errors need Full on both ends. Extract app frames
  on device after stripping the message. Never send messages or raw stacks.
- For `t3_thread_read` rates, use only `mcp.tool.invoked` rows with `batchSize` and sum that field
  by outcome. These are Full counts at the caller. `delivery` distinguishes local and linked reads.
  On `thread_not_found`, `mode` describes the ID form when known. Minimal and inbound peer
  failures have no denominator. A missing shell can also mean the thread was deleted.
- An MCP call without a calling thread has `callerProvider` `unknown`. Its `callerOrigin` says how
  it connected: `cli`, `linked` or `mcp_client`.
- [Feedback](../../apps/server/src/feedback/FeedbackService.ts) gets no install ID or host context.
  Scrub reports. Conversation text requires preview and explicit send even in Automatic.
  Off keeps approved feedback local.
- Keep network metadata out of v2 rows. Update public retention promises with ingest changes.
  Before downgrading to a build that ignores saved consent, set and verify
  `T3CODE_TELEMETRY_ENABLED=false`.

## OminaX (D16)

- The default tier is Off (`DEFAULT_TELEMETRY_TIER`). `T3CODE_TELEMETRY_ENABLED=true` over a saved or
  default Off means Full, what OminaX's opt-in sent before tiers.
- No default ingest host or key. With `T3CODE_POSTHOG_KEY` and `T3CODE_POSTHOG_HOST`,
  [delivery](../../apps/server/src/telemetry/AnalyticsService.ts) posts to that PostHog's `/batch/` API:
  one item per event, the projected properties followed by the server context under the box's
  pre-tier keys (`t3CodeVersion`, `serverOs`, ...) so a client's `appVersion` or `os` never hides
  them, plus `telemetryTier`. `distinct_id` is the install ID, or the event's own UUID without one.
  Otherwise batches go to `/v2/events` on an explicit `T3CODE_TELEMETRY_HOST`. With neither, nothing
  reaches `ingest.t3.codes`: an existing lock keeps its reason at Off, otherwise the status is locked
  with `TELEMETRY_NO_DESTINATION_LOCK`.
- Two exceptions to the cap a primary host's lock puts on its web and desktop clients: a primary
  locked only by `TELEMETRY_NO_DESTINATION_LOCK` does not lock the client, and a client whose saved
  level is the untimed default Off follows a sending level its primary reports from its environment,
  so the box's clients keep sending their client fields.
- UI-only lesson uses (What's new, viewing the knowledge map) have no server request, so clients
  report them through `learn.featureUsed` (closed enums only, sent as `feature.used`). A quiz answer
  keeps only its grade. A side chat that a lesson message finishes by itself is counted from the
  events that dispatch committed, so the Orchestrator stays free of analytics.
