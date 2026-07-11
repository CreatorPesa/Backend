import { OAuth2Client } from 'google-auth-library';
import { google, youtube_v3 } from 'googleapis';
import { env } from '@/config/env';

// Read-only YouTube scope only — channel data is used for verification and
// display, never sold or used for creditworthiness, per Google API
// Services User Data Policy.
export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export function createOAuthClient(): OAuth2Client {
  return new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

export function getYoutubeClient(accessToken: string): youtube_v3.Youtube {
  const auth = createOAuthClient();
  auth.setCredentials({ access_token: accessToken });
  return google.youtube({ version: 'v3', auth });
}
