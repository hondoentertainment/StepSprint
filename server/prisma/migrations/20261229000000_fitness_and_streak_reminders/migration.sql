-- CreateEnum
CREATE TYPE "FitnessProvider" AS ENUM ('FITBIT', 'GOOGLE_FIT');

-- CreateEnum
CREATE TYPE "StepSubmissionSource" AS ENUM ('MANUAL', 'IMPORT');

-- DropForeignKey
ALTER TABLE "EmailVerificationToken" DROP CONSTRAINT "EmailVerificationToken_userId_fkey";

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN     "streakAtRiskReminder" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PushSubscription" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "StepSubmission" ADD COLUMN     "source" "StepSubmissionSource" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "FitnessOAuthState" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "FitnessProvider" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FitnessOAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FitnessConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "FitnessProvider" NOT NULL,
    "accessTokenEnc" TEXT NOT NULL,
    "refreshTokenEnc" TEXT,
    "expiresAt" TIMESTAMP(3),
    "externalUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FitnessConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FitnessOAuthState_expiresAt_idx" ON "FitnessOAuthState"("expiresAt");

-- CreateIndex
CREATE INDEX "FitnessConnection_userId_idx" ON "FitnessConnection"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "FitnessConnection_userId_provider_key" ON "FitnessConnection"("userId", "provider");

-- CreateIndex
CREATE INDEX "EmailVerificationToken_expiresAt_idx" ON "EmailVerificationToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "EmailVerificationToken" ADD CONSTRAINT "EmailVerificationToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FitnessOAuthState" ADD CONSTRAINT "FitnessOAuthState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FitnessConnection" ADD CONSTRAINT "FitnessConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

