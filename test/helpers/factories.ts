import { randomBytes, randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import type { Channel, User } from '@prisma/client';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// Structurally valid against the `^G[A-Z2-7]{55}$` address format the app
// validates against — not a real signable Stellar keypair, which is fine
// for tests that never actually submit a transaction.
export function fakeStellarAddress(): string {
  let suffix = '';
  for (let i = 0; i < 55; i += 1) {
    suffix += BASE32_ALPHABET[Math.floor(Math.random() * BASE32_ALPHABET.length)];
  }
  return `G${suffix}`;
}

export function fakeMemo(): string {
  return randomBytes(10).toString('hex');
}

export async function createUser(overrides: Partial<User> = {}): Promise<User> {
  const suffix = randomUUID();
  return prisma.user.create({
    data: {
      googleId: overrides.googleId ?? `google-${suffix}`,
      email: overrides.email ?? `${suffix}@test.dev`,
      name: overrides.name ?? 'Test Creator',
      ...overrides,
    },
  });
}

export async function createChannel(
  userId: string,
  overrides: Partial<Channel> = {},
): Promise<Channel> {
  const suffix = randomUUID();
  return prisma.channel.create({
    data: {
      userId,
      youtubeChannelId: overrides.youtubeChannelId ?? `UC-${suffix}`,
      title: overrides.title ?? 'Test Channel',
      verifiedAt: overrides.verifiedAt ?? new Date(),
      ...overrides,
    },
  });
}

export async function createVerifiedChannelWithWallet(
  userId: string,
  overrides: Partial<Channel> = {},
): Promise<Channel> {
  return createChannel(userId, { stellarAddress: fakeStellarAddress(), ...overrides });
}
