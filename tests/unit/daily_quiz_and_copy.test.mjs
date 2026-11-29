import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  getKolkataDate,
  dateSeededShuffle,
} from "../../lib/daily-quiz.ts";
import { getHomepageStats } from "../../lib/homepage-stats.ts";

test("Daily Quiz Cron: Computes 'today' in Asia/Kolkata (IST = UTC+5:30)", () => {
  // 18:30 UTC on Nov 28 is midnight 00:00 IST on Nov 29
  const utcEvening = new Date("2026-11-28T18:30:00Z");
  const kolkataDate = getKolkataDate(utcEvening);

  assert.equal(kolkataDate.dateString, "2026-11-29");
  assert.equal(kolkataDate.year, 2026);
  assert.equal(kolkataDate.month, 11);
  assert.equal(kolkataDate.day, 29);

  // Start of day in IST is 18:30 UTC on previous calendar date
  assert.equal(kolkataDate.startOfDay.toISOString(), "2026-11-28T18:30:00.000Z");
  // End of day in IST is 18:29:59.999 UTC on date
  assert.equal(kolkataDate.endOfDay.toISOString(), "2026-11-29T18:29:59.999Z");
});

test("Daily Quiz Cron: Date-seeded shuffle is strictly deterministic and idempotent", () => {
  const questions = [
    { id: "q1", title: "Polity Question 1" },
    { id: "q2", title: "Polity Question 2" },
    { id: "q3", title: "Economy Question 3" },
    { id: "q4", title: "History Question 4" },
    { id: "q5", title: "Geography Question 5" },
    { id: "q6", title: "Environment Question 6" },
    { id: "q7", title: "CSAT Question 7" },
  ];

  const dateA = "2026-11-29";
  const run1 = dateSeededShuffle(questions, dateA);
  const run2 = dateSeededShuffle(questions, dateA);

  assert.deepEqual(
    run1.map((q) => q.id),
    run2.map((q) => q.id),
    "Shuffling with identical date string must produce identical order"
  );

  const dateB = "2026-11-30";
  const runB = dateSeededShuffle(questions, dateB);
  // Ensure different dates produce different sequence
  assert.notDeepEqual(
    run1.map((q) => q.id),
    runB.map((q) => q.id),
    "Shuffling with different date string should produce different order"
  );
});

test("Vercel Cron: vercel.json contains daily-ingest cron scheduled at 18:30 UTC (00:00 IST)", () => {
  const vercelJsonPath = path.resolve(process.cwd(), "vercel.json");
  assert.ok(fs.existsSync(vercelJsonPath), "vercel.json must exist");
  const config = JSON.parse(fs.readFileSync(vercelJsonPath, "utf-8"));
  assert.ok(Array.isArray(config.crons), "crons array must be defined in vercel.json");

  const dailyIngestCron = config.crons.find((c) => c.path === "/api/v1/cron/daily-ingest");
  assert.ok(dailyIngestCron, "cron for /api/v1/cron/daily-ingest must be defined");
  assert.equal(dailyIngestCron.schedule, "30 18 * * *", "schedule must be 18:30 UTC (= 00:00 IST)");
});

test("Homepage Stats: Returns structured data with honest bounds", async () => {
  const stats = await getHomepageStats();
  assert.ok(stats.totalPublished >= 0);
  assert.ok(typeof stats.yearRange === "string");
  assert.ok(stats.bilingualPercentage >= 0 && stats.bilingualPercentage <= 100);
  assert.ok(typeof stats.subjectCounts === "object");
});

test("Honest Copy: Site UI files and README have zero references to 'SM-2'", () => {
  const filesToCheck = [
    "README.md",
    "components/home-page-client.tsx",
    "components/Footer.tsx",
    "components/UpgradeModal.tsx",
    "app/revision/page.tsx",
    "app/analytics/page.tsx",
    "app/dashboard/page.tsx",
    "app/mission-control/page.tsx",
    "app/system-flow/page.tsx",
    "app/pricing/page.tsx",
    "app/syllabus/page.tsx",
    "lib/i18n/en.ts",
    "lib/i18n/hi.ts",
    "app/api/v1/ai/mentor/route.ts",
    "app/api/v1/mission-control/route.ts",
    "app/api/v1/study-planner/today/route.ts",
  ];

  for (const relPath of filesToCheck) {
    const fullPath = path.resolve(process.cwd(), relPath);
    if (!fs.existsSync(fullPath)) continue;
    const content = fs.readFileSync(fullPath, "utf-8");
    const hasSM2 = /\bSM-2\b/i.test(content) || /\bSuperMemo\b/i.test(content);
    assert.equal(
      hasSM2,
      false,
      `File ${relPath} must not contain user-facing SM-2 or SuperMemo claims, found violation.`
    );
  }
});
