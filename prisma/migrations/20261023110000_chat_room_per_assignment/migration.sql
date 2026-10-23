-- DropIndex
DROP INDEX "chat_rooms_job_id_key";

-- CreateIndex
CREATE INDEX "chat_rooms_job_id_created_at_idx" ON "chat_rooms"("job_id", "created_at" DESC);


-- At most one open chat room per job.
CREATE UNIQUE INDEX "chat_rooms_one_open_per_job" ON "chat_rooms" ("job_id") WHERE "status" = 'OPEN';
