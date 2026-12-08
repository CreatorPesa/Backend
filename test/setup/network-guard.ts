import net from 'net';

// Blocks every outbound TCP connection from the test process except to
// loopback (supertest, local Postgres/Redis) and an explicit allowlist.
// Google, YouTube, Horizon, Soroban RPC, anchors and AWS KMS are all
// reached over TCP, whichever HTTP client is involved (fetch/undici,
// gaxios, axios, the AWS SDK), so patching net.Socket#connect catches all
// of them before any DNS lookup happens.
//
// A blocked connection fails the way an unreachable host would (an
// asynchronous socket 'error'), so the code under test takes its normal
// error path. It is also recorded, and ./network-guard-assert.ts fails
// the test afterwards even if the code swallowed the error. That matters
// here: several callers catch upstream failures and carry on (e.g.
// findDeliverableVideo returns null).

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1']);

interface GuardState {
  original: typeof net.Socket.prototype.connect;
  allowed: Set<string>;
  blocked: string[];
}

// Stored on `process`, which every Jest test file shares, so the patch is
// installed once per worker even though setup files run per test file.
const STATE_KEY = '__creatorpesaNetworkGuard';
type ProcessWithGuard = NodeJS.Process & { [STATE_KEY]?: GuardState };

function targetOf(args: unknown[]): { host: string; port: unknown } | { path: string } {
  // Node's own net.connect()/tls.connect() hand Socket#connect a single
  // pre-normalized [options, callback] array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === 'object') {
    const options = first as { host?: string; port?: unknown; path?: string };
    if (options.path) return { path: options.path };
    return { host: options.host ?? 'localhost', port: options.port };
  }
  if (typeof first === 'string' && Number.isNaN(Number(first))) return { path: first };
  return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: first };
}

export function installNetworkGuard(extraAllowedHosts: string[]): void {
  const proc = process as ProcessWithGuard;
  const allowed = new Set([...LOOPBACK, ...extraAllowedHosts.filter(Boolean)]);

  if (proc[STATE_KEY]) {
    proc[STATE_KEY].allowed = allowed;
    return;
  }

  const state: GuardState = { original: net.Socket.prototype.connect, allowed, blocked: [] };
  proc[STATE_KEY] = state;

  net.Socket.prototype.connect = function guardedConnect(
    this: net.Socket,
    ...args: unknown[]
  ): net.Socket {
    const target = targetOf(args);
    if ('path' in target || state.allowed.has(target.host)) {
      return (state.original as (...a: unknown[]) => net.Socket).apply(this, args);
    }

    const destination = `${target.host}:${String(target.port)}`;
    state.blocked.push(destination);
    const err = Object.assign(
      new Error(
        `Network access to ${destination} is blocked in tests. Mock the client ` +
          'that made this call (see CONTRIBUTING.md, "Tests and external services").',
      ),
      { code: 'ECONNREFUSED' },
    );
    process.nextTick(() => this.destroy(err));
    return this;
  } as typeof net.Socket.prototype.connect;
}

export function takeBlockedConnections(): string[] {
  const state = (process as ProcessWithGuard)[STATE_KEY];
  if (!state) return [];
  return state.blocked.splice(0, state.blocked.length);
}
