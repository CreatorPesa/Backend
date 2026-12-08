import { takeBlockedConnections } from './network-guard';

// Fails the test that attempted it, even when the code under test caught
// the connection error and carried on. See ./network-guard.ts.
afterEach(() => {
  const blocked = takeBlockedConnections();
  if (blocked.length > 0) {
    throw new Error(
      `This test tried to open network connections to: ${[...new Set(blocked)].join(', ')}. ` +
        'Tests must not reach real external services; mock the client instead.',
    );
  }
});
