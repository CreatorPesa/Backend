# Contributing to CreatorPesa Backend

Thanks for helping. This guide covers setup from a fresh clone, the checks every PR has to pass, how we name branches and write PRs, and how issues are assigned during a [Drips Wave](#drips-wave).

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). **Security problems go through [SECURITY.md](SECURITY.md), never a public issue.**

## Contents

- [How this repo fits in](#how-this-repo-fits-in)
- [Finding something to work on](#finding-something-to-work-on)
- [Drips Wave](#drips-wave)
- [Setup from a fresh clone](#setup-from-a-fresh-clone)
- [Required checks](#required-checks)
- [Tests](#tests)
- [Branches, commits and pull requests](#branches-commits-and-pull-requests)
- [Database changes](#database-changes)
- [Environment variables](#environment-variables)
- [Dependencies](#dependencies)

## How this repo fits in

CreatorPesa is three repositories:

| Repo                                                  | What it is                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Backend** (this one)                                | Express API + worker: auth, payments via Stellar anchors, chain indexer, realtime |
| [Frontend](https://github.com/CreatorPesa/Frontend)   | Next.js creator dashboard, public tipping pages, OBS overlay                      |
| [Contracts](https://github.com/CreatorPesa/Contracts) | Soroban contracts: Creator Registry, escrow, payment splitter                     |

If your change needs a matching change in another repo (a new API field the Frontend reads, a contract entrypoint the worker calls), say so in the issue and link the PRs to each other.

## Finding something to work on

- Issues labelled **`good first issue`** are small and well-scoped.
- Every issue we want help with states its **context, the files involved, acceptance criteria and a complexity** (trivial, medium or high).
- Want to work on something that has no issue? Open one first (use the _Feature request_ or _Bug report_ form) so we can agree on the approach before you write code. PRs without an agreed issue may be closed.
- **Comment on the issue before starting** and wait to be assigned. During a Drips Wave, assignment happens in the Drips app (see below).

## Drips Wave

This repository takes part in the [Stellar Wave program on Drips Wave](https://www.drips.network/wave), a recurring, time-boxed contribution sprint where contributors earn points (and a share of the reward pool) for resolved issues. The Drips docs are the source of truth: [solving issues and earning rewards](https://docs.drips.network/wave/contributors/solving-issues-and-earning-rewards) and [points and rewards](https://docs.drips.network/wave/points-and-rewards).

**How an issue gets assigned to you**

1. Sign in to the [Drips Wave app](https://www.drips.network/wave) with GitHub and complete identity verification. Drips requires it before you can apply.
2. Find this repo's issues in the current Wave and **apply** to the one you want, with a short note on how you'd approach it and any relevant experience.
3. **Wait for a maintainer to assign you.** Don't start coding before that: the issue is only yours once you're assigned. If several people apply, we pick based on the proposed approach and track record, not on who applied first.
4. Open your PR with **`Closes #<issue-number>`** in the description so it's linked to the issue and the Drips bot can track it.
5. Once the PR is merged, a maintainer marks the issue resolved in Drips. That is when the points are awarded.

**Ground rules for Wave issues**

- **One issue per PR**, and one PR per issue. Don't bundle unrelated changes.
- Each issue's **complexity** (trivial = 100 points, medium = 150, high = 200) is set by the maintainers. If it turns out much harder than labelled, say so on the issue _before_ it's resolved. We can change it.
- **Waves are time-boxed.** An issue not resolved before the Wave ends earns nothing that cycle. Open a PR early, even a draft, and keep it moving.
- **Stay in touch.** If an assigned issue has no PR or update for 5 days during a Wave, we may ask whether you're still on it and, without an answer, unassign it so someone else can pick it up.
- Drips limits how many issues you can hold per organization in one Wave. Please don't apply for more than you can finish.
- Maintainers aim to give a first PR review within 2 business days during a Wave.

Issues that aren't part of a Wave work the same way, minus the Drips steps: comment, get assigned, open a PR with `Closes #N`.

## Setup from a fresh clone

**Prerequisites**

- **Node.js 24 LTS** (the exact version is in [`.nvmrc`](.nvmrc)) with its bundled npm 11. `.npmrc` sets `engine-strict`, so other Node majors are refused at install time.
- **Docker** with Compose, for Postgres and Redis.
- Optional, only to run the full app against real services: a Google Cloud OAuth client with the YouTube Data API enabled, and a funded Stellar **testnet** keypair. You don't need either to run the checks or the tests.

**Steps**

```bash
git clone https://github.com/CreatorPesa/Backend.git   # or your fork
cd Backend

nvm install && nvm use          # or fnm/volta: any manager that reads .nvmrc
npm ci                          # also generates the Prisma client and installs the git hooks

docker compose up -d            # Postgres 16 + Redis 7, same images as CI
npm run test:db:setup           # creates and migrates creatorpesa_test (+ a shadow DB for prisma:check)

npm test                        # unit tests: no database needed
npm run test:integration        # integration tests against creatorpesa_test
```

To run the API and worker locally:

```bash
cp .env.example .env
# Fill in the [required] values. For local work that doesn't touch Google,
# any non-empty GOOGLE_CLIENT_ID/SECRET and YOUTUBE_API_KEY will do, and
# `openssl rand -hex 32` gives you the two JWT secrets.

npm run prisma:migrate          # applies migrations to the dev database
npm run dev                     # API on http://localhost:4000 (docs at /api/docs)
npm run dev:worker              # chain indexer + on-chain write queue, in a second terminal

curl http://localhost:4000/api/health/ready
```

**About install scripts:** npm 11 skips dependency install scripts unless they're approved in the `allowScripts` field of `package.json`. The Prisma packages and esbuild are approved. If `npm ci` lists a new package under "install scripts not yet covered", review what the script does before approving it with `npm install-scripts approve <pkg>`, and mention it in your PR.

## Required checks

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all of these on every PR, and a PR can't be merged until they pass. Run them locally first:

```bash
npm run lint              # eslint, zero warnings allowed
npm run typecheck         # tsc --noEmit
npm run format:check      # prettier (npm run format to fix)
npm run build             # must produce dist/server.js and dist/worker.js
npm test                  # unit tests
npm run test:integration  # integration tests (needs docker compose up -d)
```

CI also checks migrations (see [Database changes](#database-changes)), boots the built API and worker, and builds the Docker image.

The pre-commit hook runs ESLint and Prettier on staged files, so most style problems are fixed before they reach CI.

## Tests

| Suite       | Command                    | Where                              | Needs                               |
| ----------- | -------------------------- | ---------------------------------- | ----------------------------------- |
| Unit        | `npm test`                 | `src/**/*.test.ts`, `test/unit/**` | nothing                             |
| Integration | `npm run test:integration` | `test/integration/**`              | Postgres `creatorpesa_test` + Redis |

- **Unit tests** sit next to the code they test (`foo.ts` → `foo.test.ts`) and must not touch Postgres, Redis or the network. If your test needs any of those, it's an integration test: put it in `test/integration/`.
- **Integration tests** run against a real test database and Redis. Each file resets the tables it uses in `beforeEach` (`test/helpers/reset-db.ts`); HTTP tests also clear rate-limit counters (`test/helpers/reset-rate-limits.ts`). The suite refuses to run against a database whose name doesn't end in `_test`, because it truncates every table. Point it elsewhere with `TEST_DATABASE_URL` / `TEST_REDIS_URL`, never `DATABASE_URL`.

### Tests and external services

Tests must never reach Google, YouTube, Horizon, Soroban RPC, an anchor or AWS KMS, even if your shell or `.env` holds real credentials. Three things enforce that (see `test/setup/`):

1. **`.env` is not loaded** when `NODE_ENV=test`, and every variable the app reads is overwritten with a test value. External URLs point at `.invalid` hosts, and AWS credential variables are removed.
2. **A network guard** blocks every TCP connection except loopback and the test database/Redis, and **fails the test** that tried, even if the code under test caught the error.
3. `test/unit/test-isolation.test.ts` checks the two points above still hold.

So mock at the client boundary: `jest.mock('@/modules/payments/anchor.client')`, `jest.mock('@/modules/auth/youtube.service')`, a fake `KMSClient` passed to `KmsEnvelopeSigningKeyProvider`, and so on. The existing integration tests show the pattern. Bug fixes should come with a test that fails without the fix.

## Branches, commits and pull requests

**Branches.** Branch from `main` (in your fork if you don't have write access) and name it `<type>/<issue-number>-<short-description>`, e.g. `fix/42-anchor-toml-timeout` or `test/57-ws-gateway`. Never push to `main` directly.

**Commits** follow [Conventional Commits](https://www.conventionalcommits.org/), like the existing history: `feat:`, `fix:`, `test:`, `docs:`, `chore:`, `ci:`, `refactor:`, with an optional scope (`fix(indexer): ...`). Use the imperative mood, keep the summary under ~72 characters, and use the body to explain _why_. Prefer several focused commits over one that mixes unrelated changes.

**Pull requests**

- Fill in the PR template. It includes the checklist reviewers go through.
- Put **`Closes #<issue-number>`** in the description so the issue closes when the PR merges (and, for Wave issues, so Drips can track it).
- Keep it to the issue's scope. Unrelated refactors, renames or formatting changes belong in their own PR.
- Draft PRs are welcome for early feedback.
- Before review, rebase on `main` as you like. Once review has started, push new commits instead of force-pushing, so reviewers can see what changed. Maintainers squash-merge.
- Changes to the API (routes, request/response shape) must update the Zod schemas in `src/openapi/` so `/api/docs` stays accurate, plus the README's API reference.

## Database changes

- Edit `prisma/schema.prisma`, then create a migration with `npx prisma migrate dev --name <what_changed>`. Commit both.
- **Never edit a migration that's already on `main`.** Add a new one.
- `npm run prisma:check` (needs `SHADOW_DATABASE_URL`, see `.env.example`) fails if the schema and the migrations disagree. CI runs it, and also applies every migration to an empty database, resets it, and applies them again.
- If you add a table, add it to `test/helpers/reset-db.ts`.

## Environment variables

A new variable needs all three of:

1. a Zod entry in `src/config/env.ts`;
2. a documented line in `.env.example` (required/optional, secret or not);
3. a test value (or an explicit `undefined`) in `test/setup/env.ts`.

Unit tests fail if 2 or 3 is missing.

## Dependencies

[Renovate](renovate.json) opens dependency PRs weekly; majors wait for approval on its dependency dashboard. If your change needs a new package, say why in the PR, check what it pulls in with `npm audit`, and prefer what's already in the tree. Use `npm ci` (not `npm install`) unless you're deliberately changing dependencies, and commit `package-lock.json` changes.

## Getting help

Ask on the issue you're working on. That way the answer helps the next person too. For anything else, open an issue.
