/**
 * Deterministic RNG (xorshift32) and dice checks. Pure layer.
 * Contract: docs/contracts.md §6. D-003: no Math.random / Date.now.
 */

/** xorshift32: [value01 in [0,1), newRng]. Algorithm is contract-fixed. */
export function nextRandom(rng) {
  let x = rng >>> 0;
  x = ((x << 13) >>> 0) ^ x;
  x = x ^ (x >>> 17);
  x = ((x << 5) >>> 0) ^ x;
  x = x >>> 0;
  return [x / 4294967296, x];
}

/** Parse "NdM" / "NdM+K" / "NdM-K". Returns null on invalid input. */
export function parseDice(expression) {
  if (typeof expression !== 'string') return null;
  const m = /^(\d+)d(\d+)(?:([+-])(\d+))?$/.exec(expression);
  if (!m) return null;
  const n = Number(m[1]);
  const sides = Number(m[2]);
  const constant = m[3] === '-' ? -Number(m[4]) : (m[4] ? Number(m[4]) : 0);
  if (n < 1 || n > 100 || sides < 2 || sides > 1000) return null;
  return { n, sides, constant };
}

/**
 * Roll a DiceCheck from a GameState rng.
 * Returns { result, rng } or throws with code INVALID_DICE.
 * Caller advances state.rng with the returned rng.
 */
export function rollCheck(check, rng, modifier = 0) {
  const parsed = parseDice(check?.dice);
  if (!parsed) throw Object.assign(new Error(`invalid dice expression: ${check?.dice}`), { code: 'INVALID_DICE' });
  let current = rng >>> 0;
  const rolls = [];
  for (let i = 0; i < parsed.n; i += 1) {
    const [value, next] = nextRandom(current);
    current = next;
    rolls.push(Math.floor(value * parsed.sides) + 1);
  }
  const sum = rolls.reduce((a, b) => a + b, 0) + parsed.constant + modifier;
  const result = {
    expression: check.dice,
    dice: check.dice,
    rolls,
    modifier: parsed.constant + modifier,
    difficulty: check.difficulty,
    total: sum,
    pass: sum >= check.difficulty,
  };
  return { result, rng: current };
}
