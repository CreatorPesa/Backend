<!--
Thanks for the PR! Keep it to one issue. See CONTRIBUTING.md.
Security fixes: don't describe an unpatched vulnerability here; use a private advisory (SECURITY.md).
-->

Closes #

## What and why

<!-- What does this change, and why? Mention anything the reviewer should look at first. -->

## How it was tested

<!-- Tests added or changed, and anything you checked by hand (curl commands, worker logs, testnet tx hashes). -->

## Checklist

- [ ] The PR is linked to its issue (`Closes #N` above) and stays within that issue's scope
- [ ] `npm run lint`, `npm run typecheck`, `npm run format:check` and `npm run build` pass
- [ ] `npm test` and `npm run test:integration` pass
- [ ] New behaviour and bug fixes come with tests (a bug fix has a test that fails without it)
- [ ] Tests mock every external service (Google/YouTube, Horizon/Soroban, anchors, KMS); nothing relies on real credentials
- [ ] API changes update the Zod/OpenAPI schemas in `src/openapi/` and the README API reference
- [ ] Schema changes include a new Prisma migration (no edits to existing migrations), and new tables are added to `test/helpers/reset-db.ts`
- [ ] New environment variables are in `src/config/env.ts`, `.env.example` and `test/setup/env.ts`
- [ ] No secrets, real keys or personal data in code, tests, fixtures or logs
- [ ] Changes needed in Frontend or Contracts are linked, or not needed

## Notes for reviewers

<!-- Optional: trade-offs, follow-ups, screenshots of /api/docs, etc. -->
