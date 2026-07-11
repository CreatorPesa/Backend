import { prisma } from '@/lib/prisma';

const CURSOR_ID = 'horizon-payments';

export async function getCursor(): Promise<string> {
  const row = await prisma.indexerCursor.findUnique({ where: { id: CURSOR_ID } });
  return row?.cursor ?? 'now';
}

export async function saveCursor(cursor: string): Promise<void> {
  await prisma.indexerCursor.upsert({
    where: { id: CURSOR_ID },
    create: { id: CURSOR_ID, cursor },
    update: { cursor },
  });
}
