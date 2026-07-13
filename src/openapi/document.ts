import '@/openapi/zod-extend';
import { z } from 'zod';
import { OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { paginationQuerySchema } from '@/lib/pagination';
import { linkWalletSchema } from '@/modules/auth/channels.service';
import {
  exchangeRequestSchema,
  logoutRequestSchema,
  refreshRequestSchema,
} from '@/modules/auth/auth.types';
import { initiateTipSchema, initiateWithdrawalSchema } from '@/modules/payments/payments.types';
import {
  attachEscrowSchema,
  createDealSchema,
  fileDisputeSchema,
  resolveDisputeSchema,
} from '@/modules/sponsorship/sponsorship.types';
import {
  channelSchema,
  errorResponseSchema,
  paymentEventSchema,
  paymentInitiationResponseSchema,
  sessionTokensSchema,
  sponsorshipDealSchema,
} from '@/openapi/schemas';

const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

// Guards /sponsorship/ops/* — a shared operator key, not a creator session.
// See the OPS_API_KEY comment in config/env.ts.
registry.registerComponent('securitySchemes', 'opsAuth', {
  type: 'http',
  scheme: 'bearer',
});

const withError = (description: string) => ({
  description,
  content: { 'application/json': { schema: errorResponseSchema } },
});

const idParam = (name: string) => z.object({ [name]: z.string().uuid() });

// ── Health ─────────────────────────────────────────────────────────────

registry.registerPath({
  method: 'get',
  path: '/api/health',
  tags: ['Health'],
  summary: 'Shallow liveness check',
  responses: {
    200: {
      description: 'Service is up',
      content: {
        'application/json': {
          schema: z.object({ status: z.literal('ok'), service: z.string() }),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/health/ready',
  tags: ['Health'],
  summary: 'Deep readiness check — verifies database and Redis connectivity',
  responses: {
    200: {
      description: 'Ready',
      content: {
        'application/json': {
          schema: z.object({ status: z.literal('ready'), dbOk: z.boolean(), redisOk: z.boolean() }),
        },
      },
    },
    503: {
      description: 'Not ready',
      content: {
        'application/json': {
          schema: z.object({
            status: z.literal('not_ready'),
            dbOk: z.boolean(),
            redisOk: z.boolean(),
          }),
        },
      },
    },
  },
});

// ── Auth ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: 'get',
  path: '/api/auth/google',
  tags: ['Auth'],
  summary: 'Start the Google OAuth flow',
  description:
    'Redirects to Google. Not intended to be called via XHR/fetch — navigate the browser here directly.',
  responses: { 302: { description: 'Redirect to Google' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/auth/google/callback',
  tags: ['Auth'],
  summary: 'Google OAuth callback',
  description:
    'Verifies YouTube channel ownership and redirects to `${FRONTEND_URL}/auth/callback?code=...` with a single-use, 60-second exchange code — never the session tokens themselves.',
  responses: { 302: { description: 'Redirect to the frontend with an exchange code' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/auth/exchange',
  tags: ['Auth'],
  summary: 'Redeem a single-use login code for session tokens',
  request: {
    body: { content: { 'application/json': { schema: exchangeRequestSchema } }, required: true },
  },
  responses: {
    200: {
      description: 'Session issued',
      content: { 'application/json': { schema: sessionTokensSchema } },
    },
    401: withError('Code is invalid, already redeemed, or expired'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/auth/refresh',
  tags: ['Auth'],
  summary: 'Rotate an access/refresh token pair',
  request: {
    body: { content: { 'application/json': { schema: refreshRequestSchema } }, required: true },
  },
  responses: {
    200: {
      description: 'New session pair issued; the presented refresh token is now revoked',
      content: { 'application/json': { schema: sessionTokensSchema } },
    },
    401: withError('Refresh token is invalid, revoked, or expired'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/auth/logout',
  tags: ['Auth'],
  summary: 'Revoke a refresh token',
  request: {
    body: { content: { 'application/json': { schema: logoutRequestSchema } }, required: true },
  },
  responses: { 204: { description: 'Revoked (idempotent — also returns 204 if already invalid)' } },
});

// ── Channels ───────────────────────────────────────────────────────────

registry.registerPath({
  method: 'get',
  path: '/api/channels/me',
  tags: ['Channels'],
  summary: "List the authenticated user's verified channels",
  security: [{ bearerAuth: [] }],
  request: { query: paginationQuerySchema },
  responses: {
    200: {
      description: 'Channels',
      content: {
        'application/json': {
          schema: z.object({ channels: z.array(channelSchema), pagination: paginationQuerySchema }),
        },
      },
    },
    401: withError('Missing or invalid bearer token'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/channels/{channelId}/link-wallet',
  tags: ['Channels'],
  summary: 'Link a Stellar wallet to a channel; queues the Creator Registry write',
  security: [{ bearerAuth: [] }],
  request: {
    params: idParam('channelId'),
    body: { content: { 'application/json': { schema: linkWalletSchema } }, required: true },
  },
  responses: {
    202: {
      description: 'Wallet linked; registryStatus is PENDING until the worker confirms on-chain',
      content: { 'application/json': { schema: z.object({ channel: channelSchema }) } },
    },
    403: withError('The channel belongs to a different user'),
    404: withError('Channel not found'),
  },
});

// ── Payments ───────────────────────────────────────────────────────────

registry.registerPath({
  method: 'post',
  path: '/api/payments/tips',
  tags: ['Payments'],
  summary: 'Fan-initiated tip — opens a SEP-24 interactive deposit',
  description:
    'Public — fans tip without an account. Rate-limited. Accepts an optional `Idempotency-Key` header; replaying the same key returns the original result instead of opening a second anchor session.',
  request: {
    body: { content: { 'application/json': { schema: initiateTipSchema } }, required: true },
  },
  responses: {
    201: {
      description: 'Anchor deposit session opened',
      content: { 'application/json': { schema: paymentInitiationResponseSchema } },
    },
    400: withError('Amount out of bounds, or the creator has no linked wallet'),
    404: withError('Channel not found'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/payments/{id}',
  tags: ['Payments'],
  summary: 'Get a payment event by id',
  request: { params: idParam('id') },
  responses: {
    200: {
      description: 'Payment event',
      content: { 'application/json': { schema: z.object({ paymentEvent: paymentEventSchema }) } },
    },
    404: withError('Payment not found'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/payments/withdrawals',
  tags: ['Payments'],
  summary: 'Creator-initiated withdrawal — opens a SEP-24 interactive withdrawal',
  security: [{ bearerAuth: [] }],
  description: 'Accepts an optional `Idempotency-Key` header, same semantics as `/tips`.',
  request: {
    body: { content: { 'application/json': { schema: initiateWithdrawalSchema } }, required: true },
  },
  responses: {
    201: {
      description: 'Anchor withdrawal session opened',
      content: { 'application/json': { schema: paymentInitiationResponseSchema } },
    },
    403: withError('The channel belongs to a different user'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/payments',
  tags: ['Payments'],
  summary: 'Payment history for the authenticated creator',
  security: [{ bearerAuth: [] }],
  request: { query: paginationQuerySchema },
  responses: {
    200: {
      description: 'Payment events',
      content: {
        'application/json': {
          schema: z.object({
            paymentEvents: z.array(paymentEventSchema),
            pagination: paginationQuerySchema,
          }),
        },
      },
    },
  },
});

// ── Sponsorship ────────────────────────────────────────────────────────

registry.registerPath({
  method: 'post',
  path: '/api/sponsorship/deals',
  tags: ['Sponsorship'],
  summary: 'Record a new sponsorship deal',
  security: [{ bearerAuth: [] }],
  request: {
    body: { content: { 'application/json': { schema: createDealSchema } }, required: true },
  },
  responses: {
    201: {
      description: 'Deal created in NEGOTIATING status',
      content: { 'application/json': { schema: z.object({ deal: sponsorshipDealSchema }) } },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/sponsorship/deals',
  tags: ['Sponsorship'],
  summary: 'List sponsorship deals for the authenticated creator',
  security: [{ bearerAuth: [] }],
  request: { query: paginationQuerySchema },
  responses: {
    200: {
      description: 'Deals',
      content: {
        'application/json': {
          schema: z.object({
            deals: z.array(sponsorshipDealSchema),
            pagination: paginationQuerySchema,
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/sponsorship/deals/{dealId}',
  tags: ['Sponsorship'],
  summary: 'Get a sponsorship deal',
  security: [{ bearerAuth: [] }],
  request: { params: idParam('dealId') },
  responses: {
    200: {
      description: 'Deal',
      content: { 'application/json': { schema: z.object({ deal: sponsorshipDealSchema }) } },
    },
    404: withError('Deal not found'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/sponsorship/deals/{dealId}/escrow',
  tags: ['Sponsorship'],
  summary: 'Attach the on-chain escrow contract once a deal is funded',
  security: [{ bearerAuth: [] }],
  request: {
    params: idParam('dealId'),
    body: { content: { 'application/json': { schema: attachEscrowSchema } }, required: true },
  },
  responses: {
    200: {
      description: 'Deal moved to FUNDED',
      content: { 'application/json': { schema: z.object({ deal: sponsorshipDealSchema }) } },
    },
    409: withError('Deal is not in NEGOTIATING status'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/sponsorship/deals/{dealId}/detect-delivery',
  tags: ['Sponsorship'],
  summary: 'Check YouTube for the agreed deliverable; queue on-chain attestation if found',
  security: [{ bearerAuth: [] }],
  request: { params: idParam('dealId') },
  responses: {
    200: {
      description: 'No matching deliverable found yet',
      content: {
        'application/json': {
          schema: z.object({ deal: sponsorshipDealSchema, matched: z.literal(false) }),
        },
      },
    },
    202: {
      description: 'Deliverable found — attestation queued (attestationStatus: PENDING)',
      content: {
        'application/json': {
          schema: z.object({
            deal: sponsorshipDealSchema,
            matched: z.literal(true),
            evidenceUri: z.string().url(),
            pending: z.literal(true),
          }),
        },
      },
    },
    409: withError('Deal is not FUNDED, or has no escrow contract attached'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/sponsorship/ops/deals/{dealId}/dispute',
  tags: ['Sponsorship'],
  summary: 'File a dispute against a deal in its dispute window (ops-only)',
  security: [{ opsAuth: [] }],
  request: {
    params: idParam('dealId'),
    body: { content: { 'application/json': { schema: fileDisputeSchema } }, required: true },
  },
  responses: {
    200: {
      description: 'Deal moved to DISPUTED',
      content: { 'application/json': { schema: z.object({ deal: sponsorshipDealSchema }) } },
    },
    401: withError('Missing or invalid ops API key'),
    409: withError('Deal is not in its dispute window'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/sponsorship/ops/deals/{dealId}/resolve',
  tags: ['Sponsorship'],
  summary: 'Resolve a disputed deal by releasing to the creator or refunding the brand (ops-only)',
  security: [{ opsAuth: [] }],
  request: {
    params: idParam('dealId'),
    body: { content: { 'application/json': { schema: resolveDisputeSchema } }, required: true },
  },
  responses: {
    202: {
      description: 'Resolution recorded; on-chain release/refund queued (releaseStatus: PENDING)',
      content: {
        'application/json': {
          schema: z.object({ deal: sponsorshipDealSchema, pending: z.literal(true) }),
        },
      },
    },
    401: withError('Missing or invalid ops API key'),
    409: withError('Deal is not DISPUTED, or has no escrow contract attached'),
  },
});

export function generateOpenApiDocument() {
  const generator = new OpenApiGeneratorV3(registry.definitions);
  return generator.generateDocument({
    openapi: '3.0.0',
    info: {
      title: 'CreatorPesa Backend API',
      version: '0.1.0',
      description:
        'Identity verification, non-custodial payment orchestration, and sponsorship escrow for CreatorPesa.',
    },
    servers: [{ url: '/', description: 'Current host' }],
  });
}
