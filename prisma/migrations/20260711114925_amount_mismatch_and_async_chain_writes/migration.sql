-- CreateEnum
CREATE TYPE "ChainWriteStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');

-- AlterEnum
ALTER TYPE "PaymentEventStatus" ADD VALUE 'AMOUNT_MISMATCH';

-- AlterTable
ALTER TABLE "channels" ADD COLUMN     "registryStatus" "ChainWriteStatus";

-- AlterTable
ALTER TABLE "sponsorship_deals" ADD COLUMN     "attestationStatus" "ChainWriteStatus";
