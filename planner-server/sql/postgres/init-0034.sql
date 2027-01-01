-- Only one processing meeting import may exist per user. Pre-existing
-- duplicates keep the oldest processing row and are marked as errors (their
-- persisted transcripts are preserved).
UPDATE dictation_jobs
SET "status" = 'error',
    "stage" = NULL,
    "error" = 'Superseded processing import',
    "revision" = "revision" + 1,
    "dateUpdated" = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
WHERE "jobKind" = 'meeting'
  AND "status" = 'processing'
  AND EXISTS (
    SELECT 1 FROM dictation_jobs AS older
    WHERE older."userId" = dictation_jobs."userId"
      AND older."jobKind" = 'meeting'
      AND older."status" = 'processing'
      AND (
        older."dateCreated" < dictation_jobs."dateCreated"
        OR (older."dateCreated" = dictation_jobs."dateCreated" AND older."id" < dictation_jobs."id")
      )
  );
CREATE UNIQUE INDEX IF NOT EXISTS "idx_dictation_jobs_user_processing_meeting"
  ON "dictation_jobs" ("userId")
  WHERE "jobKind" = 'meeting' AND "status" = 'processing';
