/*
  Warnings:

  - Added the required column `occurred_at` to the `activity_events` table without a default value. This is not possible if the table is not empty.
  - Added the required column `open_pulls` to the `repository_snapshots` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "activity_events_user_id_created_at_idx";

-- AlterTable
ALTER TABLE "activity_events" ADD COLUMN     "occurred_at" TIMESTAMPTZ(3) NOT NULL;

-- AlterTable
ALTER TABLE "repositories" ADD COLUMN     "language" TEXT;

-- AlterTable
ALTER TABLE "repository_snapshots" ADD COLUMN     "open_pulls" INTEGER NOT NULL;

-- CreateIndex
CREATE INDEX "activity_events_user_id_occurred_at_idx" ON "activity_events"("user_id", "occurred_at");
