import { z } from 'zod';

export const oauthCallbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().optional(),
});

export const exchangeRequestSchema = z.object({
  code: z.string().min(1),
});

export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(1),
});

export const logoutRequestSchema = z.object({
  refreshToken: z.string().min(1),
});

export interface GoogleProfile {
  googleId: string;
  email: string;
  name?: string;
  avatarUrl?: string;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}
