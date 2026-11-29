-- AlterTable: Add lastQuality to ReviewSchedule
ALTER TABLE "ReviewSchedule" ADD COLUMN IF NOT EXISTS "lastQuality" INTEGER DEFAULT 3;

-- Backfill: Ensure all existing rows have valid easeFactor (>= 1.3), intervalDays (>= 1), and lastQuality
UPDATE "ReviewSchedule"
SET
  "easeFactor" = CASE WHEN "easeFactor" < 1.3 OR "easeFactor" IS NULL THEN 2.5 ELSE "easeFactor" END,
  "intervalDays" = CASE WHEN "intervalDays" < 1 OR "intervalDays" IS NULL THEN 1 ELSE "intervalDays" END,
  "lastQuality" = COALESCE("lastQuality", 3)
WHERE "lastQuality" IS NULL OR "easeFactor" < 1.3 OR "intervalDays" < 1;
