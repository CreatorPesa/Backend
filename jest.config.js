// Unit tests: `npm test`. Colocated next to the code as src/**/*.test.ts,
// plus test/unit/**/*.test.ts. They need no Postgres, Redis or network
// access (see test/setup/unit-env.ts); anything that does belongs in
// test/integration and runs with jest.integration.config.js.

const shared = require('./jest.shared');

/** @type {import('jest').Config} */
module.exports = {
  ...shared,
  displayName: 'unit',
  roots: ['<rootDir>/src', '<rootDir>/test/unit'],
  testMatch: ['**/*.test.ts'],
  setupFiles: ['<rootDir>/test/setup/unit-env.ts'],
  setupFilesAfterEnv: ['<rootDir>/test/setup/network-guard-assert.ts'],
};
