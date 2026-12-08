# CreatorPesa Backend

[![CI](https://github.com/CreatorPesa/Backend/actions/workflows/ci.yml/badge.svg)](https://github.com/CreatorPesa/Backend/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-24%20LTS-brightgreen)](.nvmrc)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](#tech-stack)

The service layer of CreatorPesa — identity verification, non-custodial payment orchestration, chain indexing, and the public API.

## What this is

African video creators are stuck depending on AdSense as their only payout rail — months-long PIN verification, a $100 threshold, and fee-heavy USD wires. CreatorPesa gives them a second rail: fans tip and sponsors pay directly, settling instantly as USDC on Stellar and cashing out to mobile money or a local bank through Stellar anchors.

This repository is the backend of CreatorPesa's three-repo system (see [How the repos fit together](#how-the-repos-fit-together)). It owns:

- **Identity** — Google OAuth login, YouTube channel ownership verification, and an on-chain Creator Registry submission that makes the channel↔wallet mapping independently auditable.
- **Payments** — SEP-24 interactive deposit/withdraw and SEP-31 direct payment orchestration against Stellar anchors, with every fiat leg reconciled to its on-chain leg by memo.
- **Chain indexing** — a worker streaming Horizon payments and Soroban contract events, reconciling payment state and detecting escrow lifecycle transitions.
- **Sponsorship** — deal records, YouTube-based deliverable detection, and on-chain delivery attestation that opens an escrow dispute window rather than auto-releasing funds.
- **Realtime** — a WebSocket gateway (backed by Redis pub/sub) that pushes payment settlement events to the creator dashboard and OBS overlay.

Non-custodial by design: the backend never holds creator funds. Creators sign with their own Stellar keypair (Freighter); the backend's only signing key is an operational "verifier" key used for registry writes and delivery attestations, obtained through a pluggable provider (`src/lib/signing-key-provider.ts`) — plaintext env var locally, AWS KMS-encrypted outside local dev.

## Project status

**Pre-1.0, testnet only, not audited.** Don't point it at mainnet or real funds. The code runs end to end against Stellar testnet, but the Soroban contract ABIs it calls are still placeholders until [Contracts](https://github.com/CreatorPesa/Contracts) settles them (see the `TODO`s in `src/modules/auth/registry.service.ts` and `src/modules/sponsorship/escrow.service.ts`). There are no releases yet; `main` is the development branch.

The project is open to contributors, including through the Stellar Drips Wave program. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and issues labelled `good first issue` or `help wanted`.

## How the repos fit together

| Repo                                                              | Role                                                          | Talks to this backend via                                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CreatorPesa/Frontend](https://github.com/CreatorPesa/Frontend)   | Next.js creator dashboard, public tipping pages, OBS overlay  | REST under `/api` (`CORS_ORIGIN`/`FRONTEND_URL`), the OAuth redirect to `/auth/callback`, and the `/ws` WebSocket                                 |
| **CreatorPesa/Backend** (this repo)                               | API process + worker process                                  | —                                                                                                                                                 |
| [CreatorPesa/Contracts](https://github.com/CreatorPesa/Contracts) | Soroban contracts: Creator Registry, escrow, payment splitter | The worker calls them through Soroban RPC with the operational key (`CREATOR_REGISTRY_CONTRACT_ID`, `ESCROW_CONTRACT_ID`) and polls escrow events |

A change to an API route or response shape usually needs a matching Frontend change; a change to a contract entrypoint or event needs a matching change in `src/modules/*/…service.ts` or `src/indexer/`. Link the PRs to each other.

### Feature checklist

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
- [x] Test suites: 104 unit tests (no infrastructure) and 91 integration tests covering payment orchestration, session rotation, the OAuth/exchange-code HTTP flow, channel linking, sponsorship state transitions, escrow dispute resolution, payment reconciliation, rate limiting and the signing-key provider. Integration tests run against a real Postgres test database and Redis; external systems (anchors, Google/YouTube, Horizon/Soroban, KMS) are always mocked, and a network guard fails any test that tries to reach them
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
        SWEEP[Dispute-window sweep]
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
    SPON -->|enqueue attest / release / refund| REDIS
    SWEEP -->|enqueue release-escrow| REDIS
    SWEEP --> DB

    AUTH --> DB
    PAY --> DB
    SPON --> DB

    REDIS -->|BullMQ job| OCW
    OCW -->|register / attest / release / refund| HORIZON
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
│                             attestation, ops dispute/resolve, the
│                             dispute-window auto-release sweep
├── indexer/                  Horizon payment stream + Soroban event poller
├── queue/                    BullMQ queue + worker for async on-chain writes
│                             (registry submission, attestation, release, refund)
├── realtime/                  WebSocket gateway, Redis pub/sub channel naming
├── openapi/                   OpenAPI document generation from Zod schemas
├── routes/                    route aggregation, health checks, /docs, /openapi.json
├── app.ts / server.ts         Express app + API entrypoint
└── worker.ts                  background process entrypoint — chain indexer
                              AND the on-chain write queue worker
```

## Tech stack

| Layer           | Technology                                   | Why                                                                         |
| --------------- | -------------------------------------------- | --------------------------------------------------------------------------- |
| Language        | TypeScript (strict)                          | Contracts across modules that touch money are worth the rigor               |
| API framework   | Express                                      | REST routing, middleware                                                    |
| Database        | PostgreSQL + Prisma                          | Typed schema, migrations, relational integrity on payment state             |
| Cache / pub-sub | Redis (ioredis)                              | SEP-10 token cache, anchor TOML cache, realtime fan-out, rate-limit store   |
| Job queue       | BullMQ (Redis-backed)                        | Moves Soroban RPC writes (registry, attestation) off the HTTP request path  |
| Identity        | Google OAuth 2.0, YouTube Data API           | Login + channel ownership verification                                      |
| Payments        | `@stellar/stellar-sdk` (SEP-10/24/31)        | Anchor auth, interactive deposit/withdraw, direct payments                  |
| Chain indexing  | Stellar Horizon SSE, Soroban RPC events      | Payment reconciliation, escrow lifecycle tracking                           |
| Realtime        | `ws` + Redis pub/sub                         | Dashboard updates, OBS tip-alert overlay                                    |
| Key management  | AWS KMS (`@aws-sdk/client-kms`), optional    | Envelope-encrypts the operational verifier secret outside local dev         |
| API docs        | `@asteasolutions/zod-to-openapi`, Swagger UI | OpenAPI 3.0 spec generated from the same Zod schemas that validate requests |
| Validation      | Zod                                          | Env config and request body validation                                      |
| Testing         | Jest, Supertest, ts-jest                     | Unit + integration tests against a real Postgres/Redis stack                |

## API reference

Interactive docs (Swagger UI) are served at `/api/docs`; the raw spec is at `/api/openapi.json`. The spec is generated directly from the Zod schemas that validate each request (`src/openapi/`), so it can't drift from what the API actually accepts.

### Health (`/api/health`)

| Method | Path     | Auth | Description                                            |
| ------ | -------- | ---- | ------------------------------------------------------ |
| GET    | `/`      | —    | Liveness: the HTTP server is up                        |
| GET    | `/ready` | —    | Readiness: Postgres and Redis reachable (`503` if not) |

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

| Method | Path           | Auth | Description                                                                      |
| ------ | -------------- | ---- | -------------------------------------------------------------------------------- |
| POST   | `/tips`        | —    | Fan-initiated SEP-24 deposit (tip); rate-limited (10/min per IP), amount-bounded |
| GET    | `/:id`         | —    | Payment status by id                                                             |
| POST   | `/withdrawals` | ✓    | Creator-initiated SEP-24 withdrawal                                              |
| GET    | `/`            | ✓    | Payment history for the authenticated creator (paginated)                        |

`anchorDomain` is optional and must be `DEFAULT_ANCHOR_DOMAIN` or one of `ANCHOR_DOMAINS`; any other value is rejected with `400`.

`POST /tips` and `POST /withdrawals` accept an `Idempotency-Key` header — a retried request with the same key returns the original result instead of opening a second anchor session.

### Sponsorship (`/api/sponsorship`) — creator session required

| Method | Path                             | Description                                                                                 |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/deals`                         | Record a new sponsorship deal                                                               |
| GET    | `/deals`                         | List deals for the authenticated creator (paginated)                                        |
| GET    | `/deals/:dealId`                 | Get a deal                                                                                  |
| POST   | `/deals/:dealId/escrow`          | Attach the on-chain escrow contract once funded                                             |
| POST   | `/deals/:dealId/detect-delivery` | Check YouTube for the deliverable; queues on-chain attestation if found (`202` when queued) |

`SponsorshipDeal.attestationStatus` mirrors `registryStatus` above — the delivery attestation write runs in the worker, not the request path.

### Sponsorship ops (`/api/sponsorship/ops`) — `Authorization: Bearer $OPS_API_KEY`

| Method | Path                     | Description                                                                        |
| ------ | ------------------------ | ---------------------------------------------------------------------------------- |
| POST   | `/deals/:dealId/dispute` | File a dispute on a deal in its dispute window (blocks the automatic release)      |
| POST   | `/deals/:dealId/resolve` | Resolve a disputed deal: `RELEASE` to the creator or `REFUND` to the brand (`202`) |

Brands have no accounts yet, so an operator files disputes on their behalf with a shared key. The endpoints are disabled when `OPS_API_KEY` isn't set, and it's required in production. Undisputed deals are released automatically by the worker's dispute-window sweep once `disputeWindowEndsAt` passes.

List endpoints accept `?take=&skip=` (default 20, max 100).

### Realtime

`ws://<host>/ws?channelId=<channelId>&token=<token>` — subscribes to a channel's events, fed by the indexer and the worker via Redis pub/sub: `payment_settled`, `registry_confirmed`, `delivery_attested`, `escrow_released`, `escrow_refunded`.

`token` is one of:

- a creator **access token** (the JWT the REST API takes as a bearer token), for a channel that user owns — the dashboard;
- an **overlay token**, `<expiresAt>.<hex HMAC-SHA256 of "<channelId>.<expiresAt>">` keyed with `OVERLAY_SIGNING_SECRET`, for the channel it was signed for — the OBS overlay. The Frontend signs these (`src/lib/auth/overlayToken.ts`) with the same secret.

Browsers can't set headers on a WebSocket, hence the query parameter; don't log full `/ws` URLs at proxies. Rejected connections are closed before anything is subscribed: `4000` no `channelId`, `4401` missing, invalid or expired token (get a new one), `4403` the token's user doesn't own that channel.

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
    Indexer->>Indexer: match memo, check asset + amount, mark payment_event ONCHAIN_SETTLED (Postgres)
    Indexer->>WS: publish via Redis pub/sub
    WS-->>Fan: (dashboard/overlay) tip settled
```

## Data model

Prisma schema (`prisma/schema.prisma`) — `User` → `Channel` (verified YouTube channel, optional linked `stellarAddress`, plus `registryStatus` tracking the async Creator Registry write) → `Split` (revenue-share config), `PaymentEvent` (every anchor leg, reconciled by unique `memo`) → `Tip`, `SponsorshipDeal` (escrow lifecycle state machine, plus `attestationStatus`/`releaseStatus` tracking the async on-chain writes), `UnmatchedPayment` (payments to a creator wallet that couldn't be reconciled, kept for manual review), `AuditLog`, and `IndexerCursor` (so the worker resumes cleanly after a restart). `registryStatus`/`attestationStatus` share a `ChainWriteStatus` enum (`PENDING`/`CONFIRMED`/`FAILED`) — deliberately distinct from each record's own business-status field, since a queued on-chain write and the thing it represents are different states.

## Security

- **Non-custodial** — creator funds never sit in a backend-controlled wallet; the backend's only key is an operational verifier key for registry writes and delivery attestation.
- **No tokens in URLs** — the OAuth callback redirects with a single-use, 60-second exchange code, never the session tokens themselves.
- **Refresh token rotation** — refresh tokens are single-use and hashed at rest; a replayed token fails.
- **Ownership-bound payouts** — a wallet can only be linked to a YouTube channel the authenticated identity actually owns.
- **Payment reconciliation by memo, asset _and_ amount** — an on-chain payment is matched to its `PaymentEvent` by memo, but a received amount below what was expected is flagged `AMOUNT_MISMATCH` for manual review rather than settled; a memo match alone is not sufficient. With `ASSET_ISSUER` set, a same-named asset from another issuer is ignored.
- **Anchor allowlist** — clients can only pick anchors this deployment is configured for (`DEFAULT_ANCHOR_DOMAIN`, `ANCHOR_DOMAINS`), so the public tipping endpoint can't be used to make the server call arbitrary hosts.
- **Dispute window, not auto-release** — deliverable detection attests on-chain but never releases escrow directly; a dispute window always follows attestation.
- **Distributed rate limiting** — backed by Redis, so the limit holds across instances, not per-process; tipping endpoints carry a tighter limit than the general API.
- **Idempotent payment initiation** — an `Idempotency-Key` header on tip/withdrawal requests prevents a retried request from opening a second anchor session.
- **Async on-chain writes** — Creator Registry submission and escrow attestation run in a BullMQ-backed worker, not the HTTP request path, so a slow or failed Soroban RPC call can't hang a response or get lost with no record of the failure.
- **Pluggable signing-key provider** — `src/lib/signing-key-provider.ts` abstracts how the operational verifier keypair is obtained. `SIGNING_KEY_PROVIDER=kms-envelope` decrypts an AWS KMS-encrypted secret at process start instead of reading it from plaintext config. Worth being precise about what this does and doesn't buy: AWS KMS doesn't support the Ed25519 curve Stellar signs with, so this is envelope decryption (KMS protects the secret at rest) rather than remote signing (the private key still exists in this process's memory once decrypted, same as the `env` provider). A design where the key material never touches this process at all would need a signer with native Ed25519 support — HashiCorp Vault's Transit engine is the usual choice — which isn't implemented here.
- **Request correlation across the queue boundary** — the HTTP request id (pino-http) is carried through the BullMQ job payload for async on-chain writes and bound to the worker's logs and the resulting audit log entry, so a request that triggers a registry write or delivery attestation stays traceable after it leaves the request/response cycle.

## Getting started

### Prerequisites

- Node.js 24 LTS (exact version in `.nvmrc`; `nvm use`)
- Docker (for local Postgres/Redis)
- A Google Cloud OAuth client with the YouTube Data API enabled
- A funded Stellar testnet keypair for `STELLAR_VERIFIER_SECRET` (only needed to exercise registry/escrow writes; default `SIGNING_KEY_PROVIDER=env` reads it directly — no AWS account needed for local dev)

### Setup

```bash
npm ci                     # also generates the Prisma client
cp .env.example .env       # fill in the [required] values; see the comments in the file
docker compose up -d       # Postgres + Redis
npm run prisma:migrate     # applies prisma/migrations
npm run dev                # API on :4000
npm run dev:worker         # chain indexer + on-chain write queue worker, in a separate terminal
```

Full contributor setup, including the test database, is in [CONTRIBUTING.md](CONTRIBUTING.md#setup-from-a-fresh-clone).

### Verify it's alive

```bash
curl http://localhost:4000/api/health        # {"status":"ok",...}
curl http://localhost:4000/api/health/ready  # checks DB + Redis
```

### Quality gates

```bash
npm run lint              # eslint --max-warnings=0
npm run typecheck         # tsc --noEmit
npm run format:check      # prettier
npm run build             # tsc + path-alias rewrite -> dist/server.js, dist/worker.js
npm test                  # unit tests, no database needed
npm run test:db:setup     # one-time: creates + migrates creatorpesa_test
npm run test:integration  # integration tests against creatorpesa_test + Redis
```

CI (`.github/workflows/ci.yml`) runs all of them on every push and PR, plus a migration check (apply, reset, re-apply, and `prisma migrate diff` for schema drift), a boot test of the built API and worker, and a Docker image build. Postgres and Redis run as service containers on the same pinned images as `docker-compose.yml`.

### Test strategy

- **Unit tests** (`src/**/*.test.ts` next to the code, plus `test/unit/`) — no Postgres, Redis or network: JWT and auth middleware, error handling, request validation, the signing-key provider (with a fake KMS client), pagination.
- **Integration tests** (`test/integration/`) — service logic and HTTP routes against a real Postgres database (`creatorpesa_test`) and Redis: payments, sessions and the OAuth/exchange-code flow, channel linking, sponsorship and disputes, reconciliation, idempotency, rate limiting. Only systems we don't own are mocked: anchors, Google/YouTube, Horizon/Soroban and BullMQ enqueues.
- **Isolation** — tests never load `.env`, every config value is replaced with a test value, and a network guard fails any test that opens a connection outside loopback and the test database/Redis. A developer's real credentials can't leak into a test run. See [CONTRIBUTING.md](CONTRIBUTING.md#tests-and-external-services).
- Each integration test file truncates and reseeds the tables it uses in `beforeEach` (`test/helpers/reset-db.ts`), and the suite refuses to run against a database whose name doesn't end in `_test`.

## Deployment

`Dockerfile` builds a production image on Node 24 (multi-stage: install → `prisma generate` + `tsc` build → slim runtime, running as the non-root `node` user). The image starts the API by default (`node dist/server.js`); run the worker from the same image with the command `node dist/worker.js`. `docker-compose.yml` is for local dependencies only — the API and worker processes are meant to run as separate deployables (see `npm start` / `npm run start:worker`), matching the API/worker split in `src/server.ts` and `src/worker.ts`. Apply migrations before starting either (`npx prisma migrate deploy`).

## Contributing

Contributions are welcome. Please read:

- [CONTRIBUTING.md](CONTRIBUTING.md): setup, required checks, conventions, and how Drips Wave issues are assigned
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): Contributor Covenant 2.1
- [SECURITY.md](SECURITY.md): report vulnerabilities privately, never in a public issue

## License

[MIT](LICENSE)
