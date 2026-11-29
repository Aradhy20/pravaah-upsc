import test from "node:test";
import assert from "node:assert/strict";
import { calculateSM2 } from "../lib/sm2.ts";
import {
  getKolkataDate,
  dateSeededShuffle,
} from "../lib/daily-quiz.ts";
import { getHomepageStats } from "../lib/homepage-stats.ts";

test("SM-2: Known sequence verification with high quality ratings (q=5, 5, 4, 3)", () => {
  const baseTime = new Date("2026-01-01T00:00:00Z");

  // Step 1: First review, quality = 5
  // EF' = 2.5 + (0.1 - 0) = 2.6
  // Reps = 1, Interval = 1
  const step1 = calculateSM2(
    { repetitions: 0, interval: 1, easeFactor: 2.5, quality: 5 },
    baseTime
  );
  assert.equal(step1.repetitions, 1);
  assert.equal(step1.interval, 1);
  assert.equal(step1.easeFactor, 2.6);

  // Step 2: Second review, quality = 5
  // EF' = 2.6 + 0.1 = 2.7
  // Reps = 2, Interval = 6
  const step2 = calculateSM2(
    { repetitions: step1.repetitions, interval: step1.interval, easeFactor: step1.easeFactor, quality: 5 },
    baseTime
  );
  assert.equal(step2.repetitions, 2);
  assert.equal(step2.interval, 6);
  assert.equal(step2.easeFactor, 2.7);

  // Step 3: Third review, quality = 4
  // EF' = 2.7 + (0.1 - (1 * (0.08 + 0.02))) = 2.7 + 0 = 2.7
  // Reps = 3, Interval = round(6 * 2.7) = 16
  const step3 = calculateSM2(
    { repetitions: step2.repetitions, interval: step2.interval, easeFactor: step2.easeFactor, quality: 4 },
    baseTime
  );
  assert.equal(step3.repetitions, 3);
  assert.equal(step3.interval, 16);
  assert.equal(step3.easeFactor, 2.7);

  // Step 4: Fourth review, quality = 3
  // EF' = 2.7 + (0.1 - (2 * (0.08 + 0.04))) = 2.7 + (0.1 - 0.24) = 2.56
  // Reps = 4, Interval = round(16 * 2.56) = round(40.96) = 41
  const step4 = calculateSM2(
    { repetitions: step3.repetitions, interval: step3.interval, easeFactor: step3.easeFactor, quality: 3 },
    baseTime
  );
  assert.equal(step4.repetitions, 4);
  assert.equal(step4.interval, 41);
  assert.equal(step4.easeFactor, 2.56);
});

test("SM-2: Failed recall (q < 3) resets repetitions to 0 and interval to 1 day", () => {
  const failedReview = calculateSM2({
    repetitions: 4,
    interval: 41,
    easeFactor: 2.56,
    quality: 2, // Failed recall
  });

  assert.equal(failedReview.repetitions, 0);
  assert.equal(failedReview.interval, 1);
  assert.ok(failedReview.easeFactor < 2.56);
  assert.ok(failedReview.easeFactor >= 1.3);
});

test("SM-2: Ease factor strictly respects minimum floor of 1.3", () => {
  let ef = 1.4;
  for (let i = 0; i < 5; i++) {
    const res = calculateSM2({
      repetitions: 0,
      interval: 1,
      easeFactor: ef,
      quality: 0, // Complete blackout
    });
    ef = res.easeFactor;
  }
  assert.equal(ef, 1.3);
});

test("SM-2: Quality outside 0-5 throws error", () => {
  assert.throws(() => {
    calculateSM2({ repetitions: 0, interval: 1, easeFactor: 2.5, quality: 6 });
  }, /SM-2 Quality must be an integer between 0 and 5/);

  assert.throws(() => {
    calculateSM2({ repetitions: 0, interval: 1, easeFactor: 2.5, quality: -1 });
  }, /SM-2 Quality must be an integer between 0 and 5/);
});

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

test("Homepage Stats: Returns structured data with honest bounds", async () => {
  const stats = await getHomepageStats();
  assert.ok(stats.totalPublished >= 0);
  assert.ok(typeof stats.yearRange === "string");
  assert.ok(stats.bilingualPercentage >= 0 && stats.bilingualPercentage <= 100);
  assert.ok(typeof stats.subjectCounts === "object");
});
