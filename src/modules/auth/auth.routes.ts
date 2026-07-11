import { Router } from 'express';
import { asyncHandler } from '@/lib/async-handler';
import {
  exchangeLoginCode,
  handleGoogleCallback,
  logout,
  refreshSession,
  startGoogleLogin,
} from '@/modules/auth/auth.controller';

export const authRouter = Router();

authRouter.get('/google', startGoogleLogin);
authRouter.get('/google/callback', asyncHandler(handleGoogleCallback));
authRouter.post('/exchange', asyncHandler(exchangeLoginCode));
authRouter.post('/refresh', asyncHandler(refreshSession));
authRouter.post('/logout', asyncHandler(logout));
