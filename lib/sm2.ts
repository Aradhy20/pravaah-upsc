/**
 * SuperMemo-2 (SM-2) Spaced Repetition Algorithm Implementation
 *
 * References:
 * - P. A. Wozniak, "Optimization of learning", Master's Thesis, University of Technology in Poznan, 1990.
 * - Algorithm SM-2 specifications:
 *   EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
 *   If q < 3: repetitions = 0, interval = 1
 *   If q >= 3:
 *     If repetitions == 0 -> interval = 1
 *     If repetitions == 1 -> interval = 6
 *     If repetitions >= 2 -> interval = round(previousInterval * EF')
 *     repetitions = repetitions + 1
 */

export interface SM2Input {
  repetitions: number;
  interval: number; // in days
  easeFactor: number; // float >= 1.3, default 2.5
  quality: number; // integer 0 to 5
}

export interface SM2Result {
  repetitions: number;
  interval: number;
  easeFactor: number;
  nextReviewDate: Date;
}

/**
 * Calculates next review interval, repetitions, and ease factor using SM-2.
 */
export function calculateSM2(
  { repetitions, interval, easeFactor, quality }: SM2Input,
  now: Date = new Date()
): SM2Result {
  if (typeof quality !== "number" || quality < 0 || quality > 5 || !Number.isInteger(quality)) {
    throw new Error("SM-2 Quality must be an integer between 0 and 5.");
  }

  const currentEF = typeof easeFactor === "number" && easeFactor >= 1.3 ? easeFactor : 2.5;
  const currentInterval = typeof interval === "number" && interval >= 1 ? interval : 1;
  const currentReps = typeof repetitions === "number" && repetitions >= 0 ? repetitions : 0;

  // 1. Calculate new Ease Factor (EF')
  // EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  let newEaseFactor =
    currentEF + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  if (newEaseFactor < 1.3) {
    newEaseFactor = 1.3;
  }
  // Round to 2 decimal places to prevent floating-point drift
  newEaseFactor = Math.round(newEaseFactor * 100) / 100;

  // 2. Calculate new Repetitions and Interval
  let newRepetitions: number;
  let newInterval: number;

  if (quality < 3) {
    // Failure / lapse: reset repetitions to 0 and interval to 1 day
    newRepetitions = 0;
    newInterval = 1;
  } else {
    // Successful recall (quality 3, 4, or 5)
    if (currentReps === 0) {
      newInterval = 1;
    } else if (currentReps === 1) {
      newInterval = 6;
    } else {
      newInterval = Math.round(currentInterval * newEaseFactor);
    }
    newRepetitions = currentReps + 1;
  }

  // Ensure minimum interval is 1 day
  newInterval = Math.max(1, newInterval);

  const nextReviewDate = new Date(now.getTime() + newInterval * 24 * 60 * 60 * 1000);

  return {
    repetitions: newRepetitions,
    interval: newInterval,
    easeFactor: newEaseFactor,
    nextReviewDate,
  };
}
