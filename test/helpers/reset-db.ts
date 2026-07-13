import { prisma } from '@/lib/prisma';

// Hardcoded against the @@map names in prisma/schema.prisma rather than
// introspected at runtime — a truncate helper that silently drops a table
// because a migration renamed it is worse than one that fails loudly when
// this list goes stale.
const TABLES = [
  'audit_logs',
  'tips',
  'payment_events',
  'unmatched_payments',
  'sponsorship_deals',
  'splits',
  'channels',
  'refresh_tokens',
  'users',
  'indexer_cursor',
];

export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${TABLES.join(', ')} RESTART IDENTITY CASCADE;`);
}
