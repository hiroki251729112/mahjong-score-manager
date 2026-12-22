// A die's outcome is independent of animation, sound, and previous rolls.
export type DieFace = 1 | 2 | 3 | 4 | 5 | 6;
export type DicePair = [DieFace, DieFace];
type RandomFill = (value: Uint32Array) => void;

const UINT32_RANGE = 0x100000000;
const ACCEPT_BELOW = UINT32_RANGE - UINT32_RANGE % 6;

export function rollDie(fill: RandomFill = value => { globalThis.crypto.getRandomValues(value); }): DieFace {
  const value = new Uint32Array(1);
  // Reject the last four integers rather than introduce modulo bias.
  do { fill(value); } while (value[0] >= ACCEPT_BELOW);
  return (value[0] % 6 + 1) as DieFace;
}

export function rollDice(fill?: RandomFill): DicePair {
  return [rollDie(fill), rollDie(fill)];
}

// Front=1, up=2, right=3; opposing faces add to seven.
export const DIE_ORIENTATION: Record<DieFace, readonly [number, number]> = {
  1: [0, 0],
  2: [-90, 0],
  3: [0, -90],
  4: [0, 90],
  5: [90, 0],
  6: [0, 180],
};

// Standard four-player, one-roll opening: count the dealer as one,
// then South, West, North. Count stacks from the wall owner's right.
export type WallOpening = { seatIndex: number; memberId: number; relative: number; skip: number; first: number };
export function wallOpening(order: readonly number[], dealerId: number, dice: DicePair): WallOpening | null {
  const dealerIndex = order.indexOf(dealerId);
  if (order.length !== 4 || new Set(order).size !== 4 || dealerIndex < 0 ||
      !dice.every(d => Number.isInteger(d) && d >= 1 && d <= 6)) return null;
  const skip = dice[0] + dice[1];
  const relative = (skip - 1) % 4;
  const seatIndex = (dealerIndex + relative) % 4;
  return { seatIndex, memberId: order[seatIndex], relative, skip, first: skip + 1 };
}
