// Integration tests: `npm run test:integration`. Live in test/integration
// and run against a real Postgres test database and Redis (docker compose
// up -d, then npm run test:db:setup). External services stay mocked; the
// network guard only allows loopback and the DB/Redis hosts.
const shared = require('./jest.shared');

/** @type {import('jest').Config} */
module.exports = {
  ...shared,
  displayName: 'integration',
  roots: ['<rootDir>/test/integration'],
  testMatch: ['**/*.test.ts'],
  setupFiles: ['<rootDir>/test/setup/integration-env.ts'],
  setupFilesAfterEnv: [
    '<rootDir>/test/setup/network-guard-assert.ts',
    '<rootDir>/test/setup/integration-teardown.ts',
  ],
};
