import type { Request, Response } from 'express';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';
import {
  buildGoogleAuthUrl,
  completeGoogleLogin,
  generateOAuthState,
} from '@/modules/auth/auth.service';
import { issueSession, revokeSession, rotateSession } from '@/modules/auth/session.service';
import { createExchangeCode, redeemExchangeCode } from '@/modules/auth/login-exchange.service';
import {
  exchangeRequestSchema,
  logoutRequestSchema,
  oauthCallbackQuerySchema,
  refreshRequestSchema,
} from '@/modules/auth/auth.types';

const OAUTH_STATE_COOKIE = 'cp_oauth_state';

export function startGoogleLogin(req: Request, res: Response): void {
  const state = generateOAuthState();
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
  });
  res.redirect(buildGoogleAuthUrl(state));
}

export async function handleGoogleCallback(req: Request, res: Response): Promise<void> {
  const { code, state } = oauthCallbackQuerySchema.parse(req.query);
  const cookieState = req.cookies?.[OAUTH_STATE_COOKIE];

  if (!cookieState || cookieState !== state) {
    logger.warn(
      { hasCookie: Boolean(cookieState) },
      'oauth state mismatch — possible CSRF attempt',
    );
    res.redirect(`${env.FRONTEND_URL}/auth/error?reason=state_mismatch`);
    return;
  }
  res.clearCookie(OAUTH_STATE_COOKIE);

  const { user } = await completeGoogleLogin(code);
  const tokens = await issueSession(user.id, user.email);

  // Tokens never travel in the URL — that's browser history, server access
  // logs, and Referer headers on a payments product. The redirect instead
  // carries a single-use opaque code; the frontend exchanges it for the
  // real tokens via POST /auth/exchange within 60 seconds.
  const exchangeCode = await createExchangeCode(tokens);
  const redirectUrl = new URL('/auth/callback', env.FRONTEND_URL);
  redirectUrl.searchParams.set('code', exchangeCode);
  res.redirect(redirectUrl.toString());
}

export async function exchangeLoginCode(req: Request, res: Response): Promise<void> {
  const { code } = exchangeRequestSchema.parse(req.body);
  const tokens = await redeemExchangeCode(code);
  res.status(200).json(tokens);
}

export async function refreshSession(req: Request, res: Response): Promise<void> {
  const { refreshToken } = refreshRequestSchema.parse(req.body);
  const tokens = await rotateSession(refreshToken);
  res.status(200).json(tokens);
}

export async function logout(req: Request, res: Response): Promise<void> {
  const { refreshToken } = logoutRequestSchema.parse(req.body);
  await revokeSession(refreshToken);
  res.status(204).send();
}
