-- CreateEnum
CREATE TYPE "UnmatchedPaymentReason" AS ENUM ('NO_MEMO', 'NO_MATCHING_PAYMENT_EVENT');

-- CreateTable
CREATE TABLE "unmatched_payments" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "stellarAddress" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "amount" DECIMAL(20,7) NOT NULL,
    "assetCode" TEXT,
    "memo" TEXT,
    "transactionHash" TEXT NOT NULL,
    "reason" "UnmatchedPaymentReason" NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unmatched_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "unmatched_payments_channelId_idx" ON "unmatched_payments"("channelId");

-- CreateIndex
CREATE INDEX "unmatched_payments_resolvedAt_idx" ON "unmatched_payments"("resolvedAt");

-- AddForeignKey
ALTER TABLE "unmatched_payments" ADD CONSTRAINT "unmatched_payments_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
