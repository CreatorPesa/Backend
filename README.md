# CreatorPesa Backend

[![CI](https://github.com/CreatorPesa/Backend/actions/workflows/ci.yml/badge.svg)](https://github.com/CreatorPesa/Backend/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#license)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](#tech-stack)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](#tech-stack)

The service layer of CreatorPesa — identity verification, non-custodial payment orchestration, chain indexing, and the public API.

## What this is

African video creators are stuck depending on AdSense as their only payout rail — months-long PIN verification, a $100 threshold, and fee-heavy USD wires. CreatorPesa gives them a second rail: fans tip and sponsors pay directly, settling instantly as USDC on Stellar and cashing out to mobile money or a local bank through Stellar anchors.

This repository is the `backend` of CreatorPesa's three-repo system (`frontend`, `backend`, `contracts`). It owns:

- **Identity** — Google OAuth login, YouTube channel ownership verification, and an on-chain Creator Registry submission that makes the channel↔wallet mapping independently auditable.
- **Payments** — SEP-24 interactive deposit/withdraw and SEP-31 direct payment orchestration against Stellar anchors, with every fiat leg reconciled to its on-chain leg by memo.
- **Chain indexing** — a worker streaming Horizon payments and Soroban contract events, reconciling payment state and detecting escrow lifecycle transitions.
- **Sponsorship** — deal records, YouTube-based deliverable detection, and on-chain delivery attestation that opens an escrow dispute window rather than auto-releasing funds.
- **Realtime** — a WebSocket gateway (backed by Redis pub/sub) that pushes payment settlement events to the creator dashboard and OBS overlay.

Non-custodial by design: the backend never holds creator funds. Creators sign with their own Stellar keypair (Freighter); the backend's only signing key is an operational "verifier" key used for registry writes and delivery attestations, obtained through a pluggable provider (`src/lib/signing-key-provider.ts`) — plaintext env var locally, AWS KMS-encrypted outside local dev.

## Status

This is a scaffold: routing, data model, auth, and the three external integrations (Google/YouTube, Stellar anchors, Horizon/Soroban) are wired and type-checked end to end, verified locally against a real Postgres/Redis/Stellar-testnet stack. What's still open:

- [x] Project scaffold — TypeScript, Express, Prisma, Redis, tests, CI, Docker
- [x] Google OAuth login (single-use exchange code, not tokens-in-URL) + session issuance/rotation/revocation
- [x] YouTube channel ownership verification
- [x] Creator Registry on-chain submission — async via BullMQ, not on the request path (pending final contract ABI from `contracts`)
- [x] SEP-24 deposit/withdraw + SEP-31 payment orchestration, SEP-10 auth
- [x] Horizon payment stream reconciliation, amount-checked against the original payment event, ordered cursor persistence
- [x] Sponsorship deal CRUD + deliverable detection + async escrow attestation (pending final contract ABI)
- [x] WebSocket realtime gateway
- [x] Idempotency-Key support on payment initiation, pagination on list endpoints, Redis-backed rate limiting, audit logging on payment/sponsorship state changes
- [x] Integration test suite (57 tests) covering payment orchestration, session rotation, channel linking, sponsorship state transitions, payment reconciliation, and the signing-key provider — against a real Postgres test database, with only genuine external systems (anchor, YouTube, BullMQ, KMS) mocked
- [x] OpenAPI 3.0 spec generated from the actual Zod validators, served at `/api/docs` (Swagger UI) and `/api/openapi.json`
- [x] Pluggable signing-key provider (`SIGNING_KEY_PROVIDER=env|kms-envelope`) — the verifier secret can be AWS KMS-encrypted rather than sitting in plaintext config
- [x] Request correlation ID threaded from the HTTP request through the queued BullMQ job into the worker's logs and audit trail — the one place correlation was silently lost once work crossed the process boundary
- [ ] Full distributed tracing (OpenTelemetry) — the correlation ID above is a lightweight, purpose-built version of this for the on-chain-write path specifically, not a general tracing system

A prior review of this scaffold found three issues serious enough to block a PR even at this completeness level — tokens traveling in an OAuth redirect URL, on-chain payment reconciliation that didn't check the settled amount, and a SEP-10/SEP-24 account mismatch with no visibility if an anchor rejected it. All three are fixed (see `git log`); the SEP-10 fix makes the risk observable via logging rather than eliminating it outright, since resolving it fully depends on the specific anchor's policy on third-party-funded accounts.

## Architecture

```mermaid
graph TB
    subgraph Client
        FE[Frontend — Next.js]
    end

    subgraph API["API process (src/server.ts)"]
        AUTH[Auth & Identity]
        PAY[Payments]
        SPON[Sponsorship]
        WS[WebSocket Gateway]
        DOCS["/api/docs, /api/openapi.json"]
    end

    subgraph Worker["Worker process (src/worker.ts)"]
        IDX[Chain Indexer]
        OCW[On-Chain Write Worker — BullMQ]
    end

    subgraph External
        GOOGLE[Google OAuth / YouTube Data API]
        ANCHOR[Stellar Anchors — SEP-10/24/31]
        HORIZON[Horizon / Soroban RPC]
        KMS[AWS KMS — optional, verifier key]
    end

    subgraph Storage
        DB[(PostgreSQL — Prisma)]
        REDIS[(Redis — cache, pub/sub, BullMQ)]
    end

    FE -->|REST| AUTH
    FE -->|REST| PAY
    FE -->|REST| SPON
    FE -->|WebSocket /ws| WS

    AUTH --> GOOGLE
    AUTH -->|enqueue register-channel| REDIS
    PAY --> ANCHOR
    SPON --> GOOGLE
    SPON -->|enqueue attest-delivery| REDIS

    AUTH --> DB
    PAY --> DB
    SPON --> DB

    REDIS -->|BullMQ job| OCW
    OCW -->|register / attest| HORIZON
    OCW --> KMS
    OCW --> DB
    OCW -->|publish| REDIS

    IDX -->|stream payments + poll events| HORIZON
    IDX --> DB
    IDX -->|publish| REDIS
    REDIS -->|subscribe| WS
```

### Module layout

```
src/
├── config/env.ts          zod-validated environment configuration
├── lib/                    logger, redis, prisma, jwt, errors, async handler,
│                           pagination, idempotency, signing-key-provider
├── middleware/              auth guard, rate limiting, error handling
├── modules/
│   ├── auth/                Google OAuth, sessions, YouTube verification,
│   │                        channel↔wallet linking, Creator Registry writes
│   ├── payments/             SEP-10/24/31 anchor clients, tip & withdrawal
│   │                        orchestration, payment_events reconciliation
│   └── sponsorship/          deal CRUD, deliverable detection, escrow
│                             attestation
├── indexer/                  Horizon payment stream + Soroban event poller
├── queue/                    BullMQ queue + worker for async on-chain writes
│                             (Creator Registry submission, delivery attestation)
├── realtime/                  WebSocket gateway, Redis pub/sub channel naming
├── openapi/                   OpenAPI document generation from Zod schemas
├── routes/                    route aggregation, health checks, /docs, /openapi.json
├── app.ts / server.ts         Express app + API entrypoint
└── worker.ts                  background process entrypoint — chain indexer
                              AND the on-chain write queue worker
```

## Tech stack

| Layer            | Technology                                     | Why                                                                             |
| ---------------- | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| Language         | TypeScript (strict)                              | Contracts across modules that touch money are worth the rigor                    |
| API framework    | Express                                          | REST routing, middleware                                                         |
| Database         | PostgreSQL + Prisma                              | Typed schema, migrations, relational integrity on payment state                  |
| Cache / pub-sub  | Redis (ioredis)                                  | SEP-10 token cache, anchor TOML cache, realtime fan-out, rate-limit store         |
| Job queue        | BullMQ (Redis-backed)                            | Moves Soroban RPC writes (registry, attestation) off the HTTP request path       |
| Identity         | Google OAuth 2.0, YouTube Data API               | Login + channel ownership verification                                           |
| Payments         | `@stellar/stellar-sdk` (SEP-10/24/31)            | Anchor auth, interactive deposit/withdraw, direct payments                       |
| Chain indexing   | Stellar Horizon SSE, Soroban RPC events          | Payment reconciliation, escrow lifecycle tracking                                |
| Realtime         | `ws` + Redis pub/sub                             | Dashboard updates, OBS tip-alert overlay                                          |
| Key management   | AWS KMS (`@aws-sdk/client-kms`), optional        | Envelope-encrypts the operational verifier secret outside local dev              |
| API docs         | `@asteasolutions/zod-to-openapi`, Swagger UI     | OpenAPI 3.0 spec generated from the same Zod schemas that validate requests      |
| Validation       | Zod                                              | Env config and request body validation                                           |
| Testing          | Jest, Supertest, ts-jest                          | Unit + integration tests against a real Postgres/Redis stack                     |

## API reference

Interactive docs (Swagger UI) are served at `/api/docs`; the raw spec is at `/api/openapi.json`. The spec is generated directly from the Zod schemas that validate each request (`src/openapi/`), so it can't drift from what the API actually accepts.

### Auth (`/api/auth`)

| Method | Path               | Auth | Description                                                                    |
| ------ | ------------------ | ---- | ------------------------------------------------------------------------------ |
| GET    | `/google`          | —    | Start Google OAuth (redirects to Google)                                       |
| GET    | `/google/callback` | —    | OAuth callback — verifies YouTube ownership, redirects with an exchange code   |
| POST   | `/exchange`        | —    | Redeem a single-use login code (from the callback redirect) for session tokens |
| POST   | `/refresh`         | —    | Rotate access/refresh tokens                                                   |
| POST   | `/logout`          | —    | Revoke a refresh token                                                         |

Session tokens are never placed in a URL. The OAuth callback redirects with a short-lived (60s), single-use `code`; the frontend exchanges it via `POST /auth/exchange` to get the actual `accessToken`/`refreshToken` pair.

### Channels (`/api/channels`)

| Method | Path                      | Auth | Description                                                                |
| ------ | ------------------------- | ---- | -------------------------------------------------------------------------- |
| GET    | `/me`                     | ✓    | List the authenticated user's verified channels (paginated)                |
| POST   | `/:channelId/link-wallet` | ✓    | Link a Stellar address; queues the Creator Registry write (`202 Accepted`) |

`Channel.registryStatus` (`PENDING` / `CONFIRMED` / `FAILED`) reflects the queued on-chain write — poll `GET /channels/me` or subscribe to the `registry_confirmed` WebSocket event.

### Payments (`/api/payments`)

| Method | Path           | Auth | Description                                                      |
| ------ | -------------- | ---- | ---------------------------------------------------------------- |
| POST   | `/tips`        | —    | Fan-initiated SEP-24 deposit (tip); rate-limited, amount-bounded |
| GET    | `/:id`         | —    | Payment status by id                                             |
| POST   | `/withdrawals` | ✓    | Creator-initiated SEP-24 withdrawal                              |
| GET    | `/`            | ✓    | Payment history for the authenticated creator (paginated)        |

`POST /tips` and `POST /withdrawals` accept an `Idempotency-Key` header — a retried request with the same key returns the original result instead of opening a second anchor session.

### Sponsorship (`/api/sponsorship`) — all authenticated

| Method | Path                             | Description                                                                                 |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/deals`                         | Record a new sponsorship deal                                                               |
| GET    | `/deals`                         | List deals for the authenticated creator (paginated)                                        |
| GET    | `/deals/:dealId`                 | Get a deal                                                                                  |
| POST   | `/deals/:dealId/escrow`          | Attach the on-chain escrow contract once funded                                             |
| POST   | `/deals/:dealId/detect-delivery` | Check YouTube for the deliverable; queues on-chain attestation if found (`202` when queued) |

`SponsorshipDeal.attestationStatus` mirrors `registryStatus` above — the delivery attestation write runs in the worker, not the request path.

List endpoints accept `?take=&skip=` (default 20, max 100).

### Realtime

`ws://<host>/ws?channelId=<channelId>` — subscribes to payment-settlement events for a channel, fed by the indexer via Redis pub/sub.

## Payout flow — sequence

```mermaid
sequenceDiagram
    actor Fan
    participant API as CreatorPesa API
    participant Anchor as Stellar Anchor
    participant Horizon
    participant Indexer
    participant WS as WebSocket Gateway

    Fan->>API: POST /payments/tips {channelId, amount}
    API->>Anchor: SEP-24 interactive deposit (memo-tagged)
    Anchor-->>API: interactive_url
    API-->>Fan: interactive_url

    Fan->>Anchor: completes payment (mobile money / card)
    Anchor->>Horizon: settle USDC to creator wallet

    Indexer->>Horizon: stream payments
    Horizon-->>Indexer: payment (memo match)
    Indexer->>API: mark payment_event ONCHAIN_SETTLED
    Indexer->>WS: publish via Redis pub/sub
    WS-->>Fan: (dashboard/overlay) tip settled
```

## Data model

Prisma schema (`prisma/schema.prisma`) — `User` → `Channel` (verified YouTube channel, optional linked `stellarAddress`, plus `registryStatus` tracking the async Creator Registry write) → `Split` (revenue-share config), `PaymentEvent` (every anchor leg, reconciled by unique `memo`) → `Tip`, `SponsorshipDeal` (escrow lifecycle state machine, plus `attestationStatus` tracking the async delivery attestation write), `AuditLog`, and `IndexerCursor` (so the worker resumes cleanly after a restart). `registryStatus`/`attestationStatus` share a `ChainWriteStatus` enum (`PENDING`/`CONFIRMED`/`FAILED`) — deliberately distinct from each record's own business-status field, since a queued on-chain write and the thing it represents are different states.

## Security

- **Non-custodial** — creator funds never sit in a backend-controlled wallet; the backend's only key is an operational verifier key for registry writes and delivery attestation.
- **No tokens in URLs** — the OAuth callback redirects with a single-use, 60-second exchange code, never the session tokens themselves.
- **Refresh token rotation** — refresh tokens are single-use and hashed at rest; a replayed token fails.
- **Ownership-bound payouts** — a wallet can only be linked to a YouTube channel the authenticated identity actually owns.
- **Payment reconciliation by memo _and_ amount** — an on-chain payment is matched to its `PaymentEvent` by memo, but a received amount below what was expected is flagged `AMOUNT_MISMATCH` for manual review rather than settled; a memo match alone is not sufficient.
- **Dispute window, not auto-release** — deliverable detection attests on-chain but never releases escrow directly; a dispute window always follows attestation.
- **Distributed rate limiting** — backed by Redis, so the limit holds across instances, not per-process; tipping endpoints carry a tighter limit than the general API.
- **Idempotent payment initiation** — an `Idempotency-Key` header on tip/withdrawal requests prevents a retried request from opening a second anchor session.
- **Async on-chain writes** — Creator Registry submission and escrow attestation run in a BullMQ-backed worker, not the HTTP request path, so a slow or failed Soroban RPC call can't hang a response or get lost with no record of the failure.
- **Pluggable signing-key provider** — `src/lib/signing-key-provider.ts` abstracts how the operational verifier keypair is obtained. `SIGNING_KEY_PROVIDER=kms-envelope` decrypts an AWS KMS-encrypted secret at process start instead of reading it from plaintext config. Worth being precise about what this does and doesn't buy: AWS KMS doesn't support the Ed25519 curve Stellar signs with, so this is envelope decryption (KMS protects the secret at rest) rather than remote signing (the private key still exists in this process's memory once decrypted, same as the `env` provider). A design where the key material never touches this process at all would need a signer with native Ed25519 support — HashiCorp Vault's Transit engine is the usual choice — which isn't implemented here.
- **Request correlation across the queue boundary** — the HTTP request id (pino-http) is carried through the BullMQ job payload for async on-chain writes and bound to the worker's logs and the resulting audit log entry, so a request that triggers a registry write or delivery attestation stays traceable after it leaves the request/response cycle.

## Getting started

### Prerequisites

- Node.js ≥ 20
- Docker (for local Postgres/Redis)
- A Google Cloud OAuth client with the YouTube Data API enabled
- A funded Stellar testnet keypair for `STELLAR_VERIFIER_SECRET` (only needed to exercise registry/escrow writes; default `SIGNING_KEY_PROVIDER=env` reads it directly — no AWS account needed for local dev)

### Setup

```bash
npm install
cp .env.example .env      # fill in Google/Stellar values
docker compose up -d       # Postgres + Redis
npm run prisma:migrate     # applies prisma/migrations
npm run dev                 # API on :4000
npm run dev:worker          # chain indexer + on-chain write queue worker, in a separate terminal
```

### Verify it's alive

```bash
curl http://localhost:4000/api/health        # {"status":"ok",...}
curl http://localhost:4000/api/health/ready  # checks DB + Redis
```

### Quality gates

```bash
npm run test:db:setup   # one-time: creates + migrates the `creatorpesa_test` database
npm run lint             # eslint --max-warnings=0
npm run typecheck         # tsc --noEmit
npm run test                # jest — unit tests + integration tests against creatorpesa_test
npm run build                # tsc + path-alias rewrite
```

All four run in CI (`.github/workflows/ci.yml`) against real Postgres/Redis service containers on every push and PR — the CI Postgres container is provisioned with `creatorpesa_test` directly, so it doesn't need the `test:db:setup` step.

### Test strategy

- **Unit tests** (`src/**/*.test.ts`) — pure logic with no external dependencies: JWT signing, error taxonomy, pagination/idempotency utilities.
- **Integration tests** (`test/integration/**/*.test.ts`) — service-layer business logic against a real Postgres database (`creatorpesa_test`) and real Redis, with only genuinely external systems mocked: the Stellar anchor HTTP client, the YouTube Data API client, and the BullMQ enqueue calls. This boundary is deliberate — our own DB queries, transactions, and state transitions are exercised for real; systems we don't own are not.
- Each integration test file truncates and reseeds the relevant tables in `beforeEach` (`test/helpers/reset-db.ts`) rather than sharing state across tests.

## Deployment

`Dockerfile` builds a production image (multi-stage: install → `prisma generate` + `tsc` build → slim runtime). `docker-compose.yml` is for local dependencies only — the API and worker processes are meant to run as separate deployables (see `npm start` / `npm run start:worker`), matching the API/worker split in `src/server.ts` and `src/worker.ts`.

## License

MIT
