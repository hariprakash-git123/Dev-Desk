-- CreateEnum
CREATE TYPE "check_outcome" AS ENUM ('up', 'down');

-- CreateTable
CREATE TABLE "monitored_urls" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "project_id" UUID,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "interval_seconds" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "next_check_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_checked_at" TIMESTAMPTZ(3),
    "failure_streak" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "monitored_urls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "health_checks" (
    "id" UUID NOT NULL,
    "monitored_url_id" UUID NOT NULL,
    "outcome" "check_outcome" NOT NULL,
    "status_code" INTEGER,
    "response_ms" INTEGER,
    "failure_reason" TEXT,
    "checked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "health_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "monitored_url_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "cause" TEXT NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "monitored_urls_user_id_idx" ON "monitored_urls"("user_id");

-- CreateIndex
CREATE INDEX "monitored_urls_enabled_next_check_at_idx" ON "monitored_urls"("enabled", "next_check_at");

-- CreateIndex
CREATE INDEX "monitored_urls_project_id_idx" ON "monitored_urls"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "monitored_urls_user_id_url_key" ON "monitored_urls"("user_id", "url");

-- CreateIndex
CREATE INDEX "health_checks_monitored_url_id_checked_at_idx" ON "health_checks"("monitored_url_id", "checked_at");

-- CreateIndex
CREATE INDEX "incidents_monitored_url_id_started_at_idx" ON "incidents"("monitored_url_id", "started_at");

-- AddForeignKey
ALTER TABLE "monitored_urls" ADD CONSTRAINT "monitored_urls_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitored_urls" ADD CONSTRAINT "monitored_urls_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_checks" ADD CONSTRAINT "health_checks_monitored_url_id_fkey" FOREIGN KEY ("monitored_url_id") REFERENCES "monitored_urls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_monitored_url_id_fkey" FOREIGN KEY ("monitored_url_id") REFERENCES "monitored_urls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
