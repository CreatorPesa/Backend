# Draft issues

Drafts for maintainers to review and open with the _Contributor-ready task_ form. **Not filed yet.** Every one comes from a gap found in the code during the contributor-readiness pass; the file paths and behaviour were checked against `main` plus that PR. Complexity follows Drips Wave (trivial = 100 points, medium = 150, high = 200).

Delete this file once the issues are filed.

| #   | Title                                                                               | Type     | Complexity |
| --- | ----------------------------------------------------------------------------------- | -------- | ---------- |
| 1   | Require authentication to subscribe to a channel's WebSocket events                 | Security | High       |
| 2   | Graceful shutdown hangs and exits 1 while WebSocket clients are connected           | Bug      | Medium     |
| 3   | `STELLAR_NETWORK=local` is accepted but can't work                                  | Bug      | Medium     |
| 4   | Soroban escrow poller drops events past 100 per poll and loses its place on restart | Bug      | High       |
| 5   | Escrow events can move a deal's status backwards                                    | Bug      | Medium     |
| 6   | Queued on-chain writes can stay `PENDING` forever, or be queued twice               | Bug      | Medium     |
| 7   | Payment events never reach `FAILED` or `EXPIRED`                                    | Bug      | Medium     |
| 8   | Add timeouts to anchor HTTP calls                                                   | Bug      | Medium     |
| 9   | `GET /payments/:id` returns the full payment record to anyone                       | Feature  | Medium     |
| 10  | Verify the Google ID token against the validated `env`, not `process.env`           | Bug      | Trivial    |
| 11  | Test the on-chain write worker's job handlers                                       | Tests    | Medium     |
| 12  | Test the SEP-1/SEP-10/SEP-24 anchor clients with a mocked anchor                    | Tests    | Medium     |
| 13  | Test the WebSocket gateway's subscribe/fan-out/unsubscribe behaviour                | Tests    | Medium     |
| 14  | Document the realtime WebSocket events and their payloads                           | Docs     | Trivial    |
| 15  | Upgrade to Zod 4 and zod-to-openapi 8                                               | Deps     | High       |
| 16  | Upgrade `@stellar/stellar-sdk` and drop the vulnerable `toml` package               | Deps     | High       |
| 17  | Migrate ESLint 8 (end of life) to ESLint 9 flat config                              | Deps     | Medium     |
| 18  | Upgrade Jest 29 to Jest 30                                                          | Deps     | Trivial    |
| 19  | Replace the full `googleapis` package with `@googleapis/youtube`                    | Deps     | Medium     |

Suggested `good first issue`: 10, 14, 18.

---

## 1. Require authentication to subscribe to a channel's WebSocket events

**Type:** security / feature · **Complexity:** High

**Context**
`/ws?channelId=<id>` accepts any connection that names a channel id: no token, no ownership check. Anyone who learns a channel id can follow that creator's payments, registry confirmations, delivery attestations and escrow releases/refunds in real time. The Frontend already gates its overlay route with a signed token (`src/lib/auth/overlayToken.ts`, `OVERLAY_SIGNING_SECRET` in CreatorPesa/Frontend), so this backend is the weak link.

**Where to look**

- `src/realtime/ws-server.ts`: the `connection` handler reads `channelId` from the query string and subscribes immediately.
- `src/lib/jwt.ts` (`verifyAccessToken`), `src/middleware/require-auth.ts`: existing access-token checks.
- Frontend: `src/lib/auth/overlayToken.ts`, `middleware.ts` (how the overlay token is minted and verified).

**Acceptance criteria**

- [ ] Connecting requires either a creator access token (dashboard) or a signed overlay token (OBS overlay), passed in a way that works for both clients (e.g. `?token=` or the `Sec-WebSocket-Protocol` header). The choice and its trade-offs are written up on the issue before implementation.
- [ ] An access token only subscribes to channels the user owns; an overlay token only to the channel it was issued for.
- [ ] Unauthenticated or unauthorised connections are closed with a distinct close code (e.g. 4401/4403) and never subscribed to Redis.
- [ ] Integration tests cover: no token, invalid/expired token, a token for another user's channel, and a valid token receiving a published event.
- [ ] README "Realtime" section and the Frontend issue/PR for sending the token are linked.

**Out of scope:** changing which events are published.

---

## 2. Graceful shutdown hangs and exits 1 while WebSocket clients are connected

**Type:** bug · **Complexity:** Medium

**Context**
On SIGTERM, `src/server.ts` calls `server.close()` and waits for its callback to disconnect Prisma/Redis and `exit(0)`. Open WebSocket connections keep the HTTP server from closing, so with even one client connected the process sits there until the 10-second fallback fires `process.exit(1)`. Reproduced: one `ws` client connected → exit code 1 after ~10 s; no clients → exit 0 immediately. In Kubernetes/ECS that means every deploy is an unclean exit, and the BullMQ producer connection (`onChainQueue`) is never closed in the API process either.

**Where to look**

- `src/server.ts`: `shutdown()`.
- `src/realtime/ws-server.ts`: `attachWebSocketServer()` returns the `WebSocketServer` but `server.ts` ignores it.
- `src/queue/on-chain-queue.ts`: `onChainQueue` is opened at import time.
- `src/worker.ts`: compare its shutdown order.

**Acceptance criteria**

- [ ] On SIGTERM/SIGINT the API closes every WebSocket with close code 1001 ("going away"), stops accepting HTTP connections, closes `onChainQueue`, disconnects Prisma and Redis, and exits 0.
- [ ] A second signal during shutdown doesn't start a second shutdown.
- [ ] The 10 s fallback still exists for genuinely stuck shutdowns.
- [ ] A test (integration, spawning the built server or calling an exported `shutdown`) shows the process exits 0 with a client connected.

---

## 3. `STELLAR_NETWORK=local` is accepted but can't work

**Type:** bug · **Complexity:** Medium

**Context**
`src/config/env.ts` allows `STELLAR_NETWORK=local` (e.g. the `stellar/quickstart` image), but:

- `new Horizon.Server(env.STELLAR_HORIZON_URL)` throws `Cannot connect to insecure horizon server` at import time for an `http://` URL, so the worker crashes on startup;
- `rpc.Server` likewise refuses `http://` without `allowHttp`;
- the network passphrase is computed as `mainnet ? PUBLIC : TESTNET` in three separate files, so `local` silently signs for testnet and every transaction is rejected.

**Where to look**

- `src/indexer/horizon-payments.stream.ts`, `src/indexer/soroban-events.poller.ts`: server construction.
- `NETWORK_PASSPHRASE` in `src/modules/auth/registry.service.ts`, `src/modules/sponsorship/escrow.service.ts`, `src/modules/payments/sep10.client.ts`.
- `src/config/env.ts`: the URL validators.

**Acceptance criteria**

- [ ] A single `src/lib/stellar.ts` exports the network passphrase (`Networks.STANDALONE` for `local`) and factories for the Horizon and RPC clients; the three duplicated constants are gone.
- [ ] `allowHttp` is enabled only when `STELLAR_NETWORK=local`; testnet/mainnet still refuse `http://`.
- [ ] Env validation rejects `STELLAR_NETWORK=mainnet` with an `http://` URL.
- [ ] Unit tests cover the passphrase and `allowHttp` for all three networks.
- [ ] `.env.example` and CONTRIBUTING describe running against `stellar/quickstart`.

---

## 4. Soroban escrow poller drops events past 100 per poll and loses its place on restart

**Type:** bug · **Complexity:** High

**Context**
`pollOnce()` asks Soroban RPC for at most 100 events from `startLedger`, then sets `lastLedger = latest.sequence` no matter how many came back. Any events after the first 100 in that range are skipped for good. `lastLedger` is also only held in memory: after a worker restart the poller starts from `latest - 100` ledgers (roughly 8–10 minutes of history), so events during longer downtime are never seen. The Horizon stream already persists its cursor in `IndexerCursor`; the escrow poller doesn't.

**Where to look**

- `src/indexer/soroban-events.poller.ts`
- `src/indexer/cursor.store.ts` and the `IndexerCursor` model in `prisma/schema.prisma`
- Soroban RPC `getEvents` pagination (`cursor` / `pagination.cursor`).

**Acceptance criteria**

- [ ] The poller pages through `getEvents` with the RPC cursor until it has caught up, and only advances its saved position after the events in a page are processed.
- [ ] The position is persisted (a second `IndexerCursor` row, e.g. id `soroban-escrow-events`) and resumed after restart; if the saved position is older than the RPC's retention window, that's logged loudly.
- [ ] Polls don't overlap (a slow poll isn't re-entered by the next interval).
- [ ] Unit/integration tests with a mocked `rpc.Server` cover: >100 events across pages, resume after restart, and RPC errors not advancing the cursor.

---

## 5. Escrow events can move a deal's status backwards

**Type:** bug · **Complexity:** Medium

**Context**
For each escrow event, the poller runs `sponsorshipDeal.updateMany({ where: { id }, data: { status } })` with no check on the current status. A late or replayed `funded` or `delivery_attested` event can push a deal that is already `DISPUTE_WINDOW`, `DISPUTED` or `RELEASED` back to an earlier state, which then confuses the dispute sweep and the ops endpoints. Replays are realistic once issue 4 adds resumable cursors.

**Where to look**

- `src/indexer/soroban-events.poller.ts`: `ESCROW_EVENT_TO_STATUS` and the update.
- `DealStatus` in `prisma/schema.prisma`; the transitions the services enforce in `src/modules/sponsorship/sponsorship.service.ts`.

**Acceptance criteria**

- [ ] A table of allowed transitions (from → to) lives in one place and the poller only applies an event when the deal's current status allows it (e.g. `updateMany` with `status: { in: [...] }`).
- [ ] Rejected transitions are logged with the deal id, current status and event, not thrown.
- [ ] Tests cover a forward transition, a replayed event (no-op) and a backwards one (ignored).

---

## 6. Queued on-chain writes can stay `PENDING` forever, or be queued twice

**Type:** bug · **Complexity:** Medium

**Context**
Several flows set a `*Status` to `PENDING` and then call `enqueue…()` as a separate step:

- `sweepExpiredDisputeWindows` sets `releaseStatus: 'PENDING'`, writes an audit log, then enqueues. If Redis is briefly unavailable the enqueue throws, the error is logged, and the deal is never picked up again because the sweep only selects `releaseStatus: null`.
- With two worker replicas, both can read the same expired deal before either updates it, and both enqueue a release.
- `resolveDispute`, `detectAndAttestDelivery` and `linkWalletToChannel` have the same update-then-enqueue gap.

**Where to look**

- `src/modules/sponsorship/dispute-window.sweep.ts`
- `src/modules/sponsorship/sponsorship.service.ts`: `resolveDispute`, `detectAndAttestDelivery`
- `src/modules/auth/channels.service.ts`: `linkWalletToChannel`
- `src/queue/on-chain-queue.ts`

**Acceptance criteria**

- [ ] Jobs get a deterministic `jobId` (e.g. `release-escrow:<dealId>`), so enqueuing the same logical write twice is a no-op in BullMQ.
- [ ] The sweep claims a deal with a conditional update (`updateMany where releaseStatus: null` and checking `count`) so only one replica proceeds.
- [ ] If enqueueing fails, the status is put back (or a later sweep re-enqueues deals that are `PENDING` with no job), so nothing stays `PENDING` forever.
- [ ] Integration tests cover an enqueue failure and two concurrent sweeps.

---

## 7. Payment events never reach `FAILED` or `EXPIRED`

**Type:** bug · **Complexity:** Medium

**Context**
`PaymentEventStatus` has `FAILED` and `EXPIRED`, and the OpenAPI schema advertises them, but nothing ever sets either:

- if `initiateSep24Deposit`/`Withdrawal` throws (anchor down, SEP-10 rejected), the `PaymentEvent` created a moment earlier stays `PENDING` forever, and a client retry creates another one;
- a fan who opens the anchor's interactive flow and abandons it leaves the event in `ANCHOR_PROCESSING` forever.

Creators then see phantom pending payments, and support has no way to tell abandoned sessions from slow ones.

**Where to look**

- `src/modules/payments/payments.service.ts`: `initiateTip`, `initiateWithdrawal`
- `src/modules/payments/anchor.client.ts`: `getSep24TransactionStatus` (exists but unused)
- `src/worker.ts` and `src/modules/sponsorship/dispute-window.sweep.ts`: pattern for a periodic sweep.

**Acceptance criteria**

- [ ] When anchor initiation fails, the event is marked `FAILED` with `errorReason` set, and the original error still reaches the client as before.
- [ ] A worker sweep marks events still `PENDING`/`ANCHOR_PROCESSING` after a configurable age (env var, documented in `.env.example`) as `EXPIRED`, optionally checking the anchor's SEP-24 status first.
- [ ] An `ONCHAIN_SETTLED` payment that arrives for an `EXPIRED` event still settles (the indexer must not drop real money); a test covers it.
- [ ] Integration tests cover both transitions.

---

## 8. Add timeouts to anchor HTTP calls

**Type:** bug · **Complexity:** Medium

**Context**
Every anchor call (`stellar.toml`, the SEP-10 challenge and token, SEP-24 POSTs, transaction status) uses `fetch()` with no timeout or `AbortSignal`. A slow or hanging anchor holds the HTTP request open indefinitely, and during that time the request also holds the idempotency lock (`src/lib/idempotency.ts`, 30 s), so client retries return 409s. Node's `fetch` has no default overall timeout.

**Where to look**

- `src/modules/payments/anchor-toml.client.ts`, `anchor.client.ts`, `sep10.client.ts`: five `fetch()` calls.
- `src/lib/errors.ts`: `UpstreamServiceError`.

**Acceptance criteria**

- [ ] All anchor requests go through one helper that applies `AbortSignal.timeout(ANCHOR_HTTP_TIMEOUT_MS)` (new env var, default e.g. 10 000, added to `env.ts`, `.env.example` and `test/setup/env.ts`).
- [ ] A timeout surfaces as `UpstreamServiceError` (502) with a message naming the anchor, and is logged.
- [ ] Unit tests with a mocked `fetch` that never resolves show the timeout path (use fake timers or a tiny timeout).

---

## 9. `GET /payments/:id` returns the full payment record to anyone

**Type:** feature / privacy · **Complexity:** Medium

**Context**
`GET /api/payments/:id` is unauthenticated (so fans can poll their tip's status) but returns the whole `PaymentEvent` with its `Tip`: the fan's display name and message, the memo, `channelId`, anchor domain and anchor transaction id, received amount and `errorReason`. Ids are UUIDs, so this isn't enumerable, but ids travel in URLs and logs, and the response is much more than a status page needs.

**Where to look**

- `src/modules/payments/payments.routes.ts`, `payments.controller.ts` (`getPayment`), `payments.service.ts` (`getPaymentEvent`)
- `src/openapi/schemas.ts` and `document.ts`: the documented response.
- Frontend: the tipping page that polls this endpoint (confirm which fields it uses).

**Acceptance criteria**

- [ ] The public endpoint returns a documented public projection (e.g. `id`, `type`, `status`, `amount`, `assetCode`, `stellarTxHash`, timestamps). The field list is agreed on the issue with the Frontend's needs checked.
- [ ] The full record stays available to the owning creator (e.g. via the authenticated `GET /payments` list or an authenticated variant).
- [ ] OpenAPI schema and README updated; tests assert that private fields are absent from the public response.

---

## 10. Verify the Google ID token against the validated `env`, not `process.env`

**Type:** bug · **Complexity:** Trivial · good first issue

**Context**
`exchangeCodeForProfile` passes `audience: process.env.GOOGLE_CLIENT_ID` to `verifyIdToken`, while every other place uses the Zod-validated `env` object. If the two ever differ (a test that changes `env`, a future config loader that doesn't write `process.env`), the audience check silently compares against the wrong value, or `undefined`, which `google-auth-library` treats as "don't check the audience".

**Where to look**

- `src/modules/auth/auth.service.ts`, line ~43.

**Acceptance criteria**

- [ ] Uses `env.GOOGLE_CLIENT_ID`.
- [ ] A unit test with a mocked `OAuth2Client` asserts `verifyIdToken` is called with `audience: env.GOOGLE_CLIENT_ID`.
- [ ] `grep -rn "process.env" src` finds nothing outside `src/config/env.ts`.

---

## 11. Test the on-chain write worker's job handlers

**Type:** tests · **Complexity:** Medium

**Context**
`src/queue/on-chain.worker.ts` has 0% coverage. It moves channels to `CONFIRMED`, deals into `DISPUTE_WINDOW` (computing `disputeWindowEndsAt`), `RELEASED`/`RESOLVED`/`REFUNDED`, writes audit logs, publishes realtime events and marks records `FAILED` when a job runs out of retries. All of that is money-relevant state that no test exercises.

**Where to look**

- `src/queue/on-chain.worker.ts`: `handleJob` and `markJobPermanentlyFailed` (currently not exported).
- `test/integration/sponsorship.service.test.ts`: pattern for mocking `escrow.service`.

**Acceptance criteria**

- [ ] `handleJob` and `markJobPermanentlyFailed` are exported (or reachable through a small seam) without changing behaviour.
- [ ] Integration tests, with `registry.service` and `escrow.service` mocked, cover each job type's DB updates, audit log and published message, including `resolvedDispute` choosing `RESOLVED` vs `RELEASED`.
- [ ] Tests cover permanent failure marking for each job type, and that an unknown job name is ignored.

---

## 12. Test the SEP-1/SEP-10/SEP-24 anchor clients with a mocked anchor

**Type:** tests · **Complexity:** Medium

**Context**
The anchor clients have 16–30% coverage. They parse `stellar.toml`, run the SEP-10 challenge/response (including `WebAuth.readChallengeTx` validation, which is the security-critical part), cache the TOML and token in Redis, and map anchor errors to `UpstreamServiceError`. None of it is tested.

**Where to look**

- `src/modules/payments/anchor-toml.client.ts`, `sep10.client.ts`, `anchor.client.ts`
- `@stellar/stellar-sdk` `WebAuth.buildChallengeTx`: build a real challenge with a local `Keypair` as the anchor's signing key.

**Acceptance criteria**

- [ ] `fetch` is mocked (e.g. `jest.spyOn(global, 'fetch')`); no real network (the test network guard enforces this).
- [ ] Covered: TOML parsed and cached; missing `TRANSFER_SERVER_SEP0024` / `WEB_AUTH_ENDPOINT`; non-2xx responses; a valid challenge signed and exchanged for a token that is then cached; a challenge signed by the wrong key or for the wrong home domain is rejected; the deposit/withdraw request body.
- [ ] Tests needing Redis live in `test/integration/`, the rest next to the code.

---

## 13. Test the WebSocket gateway's subscribe/fan-out/unsubscribe behaviour

**Type:** tests · **Complexity:** Medium

**Context**
`src/realtime/ws-server.ts` has 0% coverage. It manages one Redis subscription per channel shared by all sockets, and unsubscribes when the last socket leaves. Bugs there leak subscriptions or deliver one creator's events to another's dashboard. These tests are also the safety net for issue 1.

**Where to look**

- `src/realtime/ws-server.ts`, `src/realtime/pubsub.ts`
- `ws` client, an `http.Server` on port 0, and `redisPublisher` from `src/lib/redis.ts`.

**Acceptance criteria**

- [ ] Integration tests: connecting without `channelId` closes with 4000; a message published to channel A reaches A's sockets and not B's; two sockets on one channel both receive it; the Redis subscription is removed after the last socket disconnects.
- [ ] Tests clean up servers and sockets (no open-handle warnings).

---

## 14. Document the realtime WebSocket events and their payloads

**Type:** docs · **Complexity:** Trivial · good first issue

**Context**
The WebSocket carries five event types (`payment_settled`, `registry_confirmed`, `delivery_attested`, `escrow_released`, `escrow_refunded`), each with its own JSON shape, but they're only discoverable by reading `redisPublisher.publish(...)` calls. OpenAPI doesn't cover WebSockets, so Frontend developers have nothing to code against.

**Where to look**

- `src/indexer/handlers/payment-received.handler.ts`, `src/queue/on-chain.worker.ts`: every `publish` call.
- README "Realtime" section.

**Acceptance criteria**

- [ ] A `docs/realtime.md` (linked from the README) documents the connection URL, close codes, and each event's fields with types and an example.
- [ ] Each publish site has a one-line comment pointing at the doc, so the two stay in sync.

---

## 15. Upgrade to Zod 4 and zod-to-openapi 8

**Type:** dependencies · **Complexity:** High

**Context**
`npm audit` reports a high-severity issue in Zod 3 (memory exhaustion validating oversized constrained collections), which also flags `@asteasolutions/zod-to-openapi` 7. Fixing it needs Zod 4, whose API changes (error customisation, `.flatten()`, `z.string().email()`/`.url()`, `.default()` with transforms) touch env validation, every request schema, the error handler's `VALIDATION_ERROR` details shape, and the OpenAPI generator.

**Where to look**

- `src/config/env.ts`, `src/**/*.types.ts`, `src/lib/pagination.ts`, `src/openapi/*`, `src/middleware/error-handler.ts`
- Zod 4 migration guide; zod-to-openapi 8 changelog.

**Acceptance criteria**

- [ ] `zod` 4 and a compatible `@asteasolutions/zod-to-openapi`; `npm audit` no longer lists either.
- [ ] The `VALIDATION_ERROR` response shape is unchanged (or the change is documented and coordinated with Frontend).
- [ ] `/api/openapi.json` before and after is diffed in the PR; any differences are intended.
- [ ] All suites pass.

---

## 16. Upgrade `@stellar/stellar-sdk` and drop the vulnerable `toml` package

**Type:** dependencies · **Complexity:** High

**Context**
`@stellar/stellar-sdk` 12 pulls in `toml` 3.0.0 (prototype pollution, uncontrolled recursion; high in `npm audit`), and this repo also depends on `toml` 3.0.0 directly to parse anchor `stellar.toml` files, which come from the network and are untrusted input. SDK 12 is also several majors behind; `@stellar/stellar-base` 12 is deprecated.

**Where to look**

- `package.json`; `src/modules/payments/anchor-toml.client.ts` (direct `toml` use)
- Every `@stellar/stellar-sdk` import: `rpc`, `Horizon`, `WebAuth`, `Contract`, `TransactionBuilder`, `scValToNative`.
- SDK release notes for each major since 12.

**Acceptance criteria**

- [ ] Latest `@stellar/stellar-sdk` major; code updated for breaking changes.
- [ ] Anchor TOML parsed with a maintained parser (e.g. `smol-toml`), or the SDK's `StellarToml` resolver, with a size limit on the fetched body.
- [ ] `npm audit` no longer reports `toml` or `@stellar/stellar-sdk`.
- [ ] Integration tests pass, and the PR describes a manual testnet check (link wallet → registry write; tip → settlement).

---

## 17. Migrate ESLint 8 (end of life) to ESLint 9 flat config

**Type:** dependencies / tooling · **Complexity:** Medium

**Context**
ESLint 8 is end of life and accounts for several moderate `npm audit` findings (`flat-cache`, `rimraf`, `glob`). ESLint 9 needs the flat config format.

**Where to look**

- `.eslintrc.cjs`, `tsconfig.eslint.json`, the `lint-staged` block in `package.json`.

**Acceptance criteria**

- [ ] `eslint.config.js` (flat config) with `typescript-eslint` replacing `.eslintrc.cjs`, with equivalent rules (including `--max-warnings=0`, `no-console`, the unused-vars ignore pattern, Jest globals for tests).
- [ ] `npm run lint` passes with no new disables; lint-staged still works.
- [ ] ESLint-related findings gone from `npm audit`.

---

## 18. Upgrade Jest 29 to Jest 30

**Type:** dependencies / tooling · **Complexity:** Trivial · good first issue

**Context**
Most of the remaining moderate `npm audit` findings come through Jest 29's dependency tree (`babel-plugin-istanbul` → `test-exclude` → `glob`). (`npm audit fix --force` suggests downgrading to Jest 25, which is wrong.) Jest 30 and ts-jest 30 fix them.

**Where to look**

- `package.json` (`jest`, `ts-jest`, `@types/jest`), `jest.shared.js`, `jest.config.js`, `jest.integration.config.js`

**Acceptance criteria**

- [ ] `jest`, `ts-jest` and `@types/jest` on 30.x; both suites pass with the same test counts.
- [ ] Jest-related findings gone from `npm audit`.
- [ ] Any deprecated config keys or matcher aliases updated (see the Jest 30 upgrade guide).

---

## 19. Replace the full `googleapis` package with `@googleapis/youtube`

**Type:** dependencies · **Complexity:** Medium

**Context**
The code uses only the YouTube Data API v3, but depends on `googleapis` (every Google API, tens of MB installed). The pinned major (144) carries moderate audit findings via `googleapis-common` → `uuid`. The standalone `@googleapis/youtube` package is much smaller and versioned independently.

**Where to look**

- `src/lib/google.ts`, `src/modules/auth/youtube.service.ts`, `src/modules/sponsorship/deliverable.service.ts`
- Integration tests that mock these modules.

**Acceptance criteria**

- [ ] `googleapis` removed; `@googleapis/youtube` (plus `google-auth-library`, already present) used instead.
- [ ] Installed size difference noted in the PR.
- [ ] Related `npm audit` findings gone; all suites pass.
