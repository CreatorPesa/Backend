# Security policy

This service handles Google OAuth sessions, signs Stellar transactions with an operational key and orchestrates real payments through Stellar anchors, so security reports matter more than usual here. Thank you for taking the time to send one.

## Reporting a vulnerability

**Please don't open a public issue, pull request or discussion for a security problem.**

Report it privately through GitHub Security Advisories:

1. Go to the [Security tab](https://github.com/CreatorPesa/Backend/security) of this repository.
2. Click **Report a vulnerability** ([direct link](https://github.com/CreatorPesa/Backend/security/advisories/new)).
3. Describe the issue, the affected endpoint, file or flow, and how to reproduce it. A proof of concept against a local or testnet setup is ideal.

Only the maintainers can see the report. We'll work with you in the advisory thread, and you can be credited in the published advisory if you'd like.

### What to expect

- **Acknowledgement** within 3 business days.
- **An initial assessment** (confirmed or not, and severity) within 7 business days.
- **A fix or mitigation plan** for confirmed issues, with a target date based on severity. We'll keep you posted in the advisory and agree a disclosure date with you; we aim to publish within 90 days of the report.

## Scope

In scope: this repository, i.e. the API (`src/server.ts`), the worker (`src/worker.ts`), the Docker image and the CI configuration. Examples of what we especially want to hear about:

- authentication or session bypass (OAuth state, exchange codes, JWT handling, refresh rotation, the ops API key);
- anything that settles, releases or refunds a payment or escrow it shouldn't, or reconciles the wrong amount or asset;
- server-side request forgery, injection, or access to another creator's data;
- ways to obtain, misuse or make the service sign with the operational (verifier) key;
- secrets in the repository or its history.

Out of scope here (report them to the relevant project instead):

- the Soroban contracts: [CreatorPesa/Contracts](https://github.com/CreatorPesa/Contracts);
- the web app and overlay: [CreatorPesa/Frontend](https://github.com/CreatorPesa/Frontend);
- third-party services (Google, Stellar anchors, Horizon/Soroban RPC providers, AWS) and vulnerabilities in dependencies with no demonstrated impact on this service. Renovate keeps dependencies current; a plain `npm audit` finding doesn't need a private report.

## Safe harbour

We won't pursue or support legal action against good-faith research that follows this policy. In return, please:

- test only against your own local or testnet deployment, never against production, real users' accounts or real funds;
- don't access, change or keep data that isn't yours, and stop as soon as you've shown the issue;
- give us a reasonable chance to fix the problem before disclosing it.

## Supported versions

The project is pre-1.0 and has no releases yet. Security fixes land on `main` only.
