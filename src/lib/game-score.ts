// Shared final score calculation. The rounding, tie handling and top adjustment
// match the original manual-entry implementation.
export type ScoreSettings = { return_point: string | number; uma: string; split_uma: string; bankruptcy: string; tip: string };
export type Result = {
  memberId: number;
  rawScore: number;
  rank: number;
  basePoint: number;
  umaPoint: number;
  finalScore: number;
  chip: number;
};

const getUmaValues = (uma: string, playerCount: number) => {
  if (playerCount === 3) {
    if (uma === "なし") return [0, 0, 0];

    const firstUma = Number(uma);
    if (Number.isNaN(firstUma)) return [0, 0, 0];

    return [firstUma, 0, -firstUma];
  }

  if (uma === "なし") return [0, 0, 0, 0];
  if (uma === "5-10") return [10, 5, -5, -10];
  if (uma === "10-20") return [20, 10, -10, -20];
  if (uma === "10-30") return [30, 10, -10, -30];

  if (uma.includes("-")) {
    const [first, second] = uma.split("-");
    const firstUma = Number(first);
    const secondUma = Number(second);

    if (!Number.isNaN(firstUma) && !Number.isNaN(secondUma)) {
      return [secondUma, firstUma, -firstUma, -secondUma];
    }
  }

  return [0, 0, 0, 0];
};

const roundScoreByMyRule = (score: number, returnPoint: number) => {
  if (score > returnPoint) {
    return Math.floor(score / 1000) * 1000;
  }

  return Math.ceil(score / 1000) * 1000;
};

const getRank = (
  score: number,
  allResults: { memberId: number; rawScore: number }[]
) => {
  return allResults.filter((result) => result.rawScore > score).length + 1;
};

const getUmaPoint = (
  rawScore: number,
  sortedResults: { memberId: number; rawScore: number }[],
  umaValues: number[],
  splitUma: string
) => {
  const sameScoreIndexes = sortedResults
    .map((result, index) => ({ result, index }))
    .filter((item) => item.result.rawScore === rawScore)
    .map((item) => item.index);

  if (splitUma !== "あり") {
    return umaValues[sameScoreIndexes[0]] ?? 0;
  }

  const umaTotal = sameScoreIndexes.reduce((sum, index) => {
    return sum + (umaValues[index] ?? 0);
  }, 0);

  return umaTotal / sameScoreIndexes.length;
};

export function calculateGameScores(
  match: ScoreSettings,
  rawResults: { memberId: number; rawScore: number }[],
  chips: Record<number, number>,
): Result[] {
  const returnPoint = Number(match.return_point);
  const playerCount = rawResults.length;
  const results = rawResults.map((row) => ({ ...row, rawScore: match.bankruptcy === "なし" ? Math.max(0, row.rawScore) : row.rawScore }));
  const sorted = [...results].sort((a, b) => b.rawScore - a.rawScore);
  const umaValues = getUmaValues(match.uma, playerCount);

  const calculated: Result[] = sorted.map((result) => {
    const rank = getRank(result.rawScore, sorted);
    const roundedScore = roundScoreByMyRule(result.rawScore, returnPoint);
    const basePoint = (roundedScore - returnPoint) / 1000;
    const umaPoint = getUmaPoint(
      result.rawScore,
      sorted,
      umaValues,
      match.split_uma
    );
    const chip = chips[result.memberId] ?? 0;

    return {
      memberId: result.memberId,
      rawScore: result.rawScore,
      rank,
      basePoint,
      umaPoint,
      finalScore: basePoint + umaPoint,
      chip,
    };
  });

  const total = calculated.reduce(
    (sum, result) => sum + result.finalScore,
    0
  );

  const topResults = calculated.filter((result) => result.rank === 1);

  if (topResults.length > 0 && total !== 0) {
    const adjustment = -total / topResults.length;

    calculated.forEach((result) => {
      if (result.rank === 1) {
        result.finalScore += adjustment;
      }
    });
  }

  return calculated;
}
