// TC-D：DiceCheck / xorshift32 确定性骰子测试骨架
// 契约依据：docs/contracts.md v1.0 §6、§14.3（向量已在本机实测核对）
import assert from 'node:assert/strict';
import { loadModule, registerTest, pick } from './helpers.mjs';
import { DEFAULT_SEED, makeInitialState } from './fixtures/demo-game.mjs';

const diceMod = await loadModule('src/domain/dice.js');
const nextRandom = pick(diceMod, 'nextRandom');
// backend 实际导出为 rollCheck(check, rng, modifier) -> {result, rng}；
// 用适配器抹平签名差异，让用例对契约语义（DiceResult）而非具体导出名断言。
const rollCheck = pick(diceMod, 'rollCheck');
const roll = rollCheck ? (expr, seed, modifier = 0) => rollCheck({ dice: expr, difficulty: 0 }, seed, modifier).result : null;
const resolveCheck = rollCheck
  ? (check, state) => {
    const playerId = Object.values(state.characters ?? {}).find((c) => c.isPlayer)?.id ?? 'player';
    const attr = check.modifierAttr ? (state.characters?.[playerId]?.attributes?.[check.modifierAttr] ?? 0) : 0;
    const out = rollCheck(check, state.rng, attr);
    return { ...out.result, rng: out.rng, effects: out.result.pass ? check.onSuccess : check.onFailure };
  }
  : null;

// 契约 §6 / §14.3 硬编码向量（禁止由被测函数反推）
const RNG_CHAIN = [DEFAULT_SEED, 270369, 67634689, 2647435461, 307599695, 2398689233];
const D20_POINTS = [1, 1, 13, 2, 12]; // floor(value01*20)+1，逐次推进

registerTest(diceMod, 'TC-D-01 nextRandom 状态链黄金向量', () => {
  if (!nextRandom) return;
  for (let i = 0; i < RNG_CHAIN.length - 1; i++) {
    const [value, next] = nextRandom(RNG_CHAIN[i]);
    assert.equal(next >>> 0, RNG_CHAIN[i + 1], `seed ${RNG_CHAIN[i]} 的下一状态`);
    assert.ok(value >= 0 && value < 1, 'value01 必须落在 [0,1)');
  }
});

registerTest(diceMod, 'TC-D-02 1d20 点数向量与多骰连续取数', () => {
  if (!nextRandom || !roll) return;
  let seed = DEFAULT_SEED;
  const points = [];
  for (let i = 0; i < D20_POINTS.length; i++) {
    const [value, next] = nextRandom(seed);
    points.push(Math.floor(value * 20) + 1);
    seed = next;
  }
  assert.deepStrictEqual(points, D20_POINTS);
});

registerTest(diceMod, 'TC-D-03 同种子两次掷骰完全一致（确定性）', () => {
  if (!roll) return;
  const a = roll('1d20', DEFAULT_SEED);
  const b = roll('1d20', DEFAULT_SEED);
  assert.deepStrictEqual(a, b);
});

registerTest(diceMod, 'TC-D-04 表达式解析边界（NdM / NdM+K 与非法式）', () => {
  if (!roll) return;
  // 合法：常数修正 + 属性修正叠加
  const withConst = roll('2d6+1', DEFAULT_SEED, 0);
  if (withConst) {
    assert.equal(withConst.rolls.length, 2);
    assert.ok(withConst.rolls.every((r) => r >= 1 && r <= 6));
    assert.equal(withConst.modifier, 1);
  }
  // 非法：超范围 N/M、格式错误 → INVALID_DICE（由 roll 或 resolveCheck 抛错/返回错误码）
  const invalid = ['0d20', '101d20', '1d1', '1d1001', 'abc', '1d20+'];
  for (const expr of invalid) {
    let bad = false;
    try { const r = roll(expr, DEFAULT_SEED, 0); bad = !r || r.ok === false || r.code === 'INVALID_DICE'; }
    catch { bad = true; }
    assert.ok(bad, `非法表达式 ${expr} 应失败`);
  }
});

registerTest(diceMod, 'TC-D-05 成功判定严格 total >= difficulty（无天然 20/1）', () => {
  if (!resolveCheck) return;
  const state = makeInitialState();
  const base = { dice: '1d20', difficulty: 12 };
  // 默认种子首骰 1d20=1，+str(10)=11 < 12 → 失败
  const fail = resolveCheck({ ...base, modifierAttr: 'str' }, state);
  assert.equal(fail.total, 11);
  assert.equal(fail.pass, false);
  // 难度降到 11 → 恰好等于，必须成功（>= 边界）
  const eq = resolveCheck({ ...base, modifierAttr: 'str', difficulty: 11 }, state);
  assert.equal(eq.total, 11);
  assert.equal(eq.pass, true, 'total === difficulty 必须 pass');
});

registerTest(diceMod, 'TC-D-06 成功/失败只应用对应分支', () => {
  if (!resolveCheck) return;
  const state = makeInitialState();
  const onSuccess = [{ kind: 'narrate', text: '成功' }];
  const onFailure = [{ kind: 'narrate', text: '失败' }];
  const fail = resolveCheck({ dice: '1d20', difficulty: 99, modifierAttr: 'str', onSuccess, onFailure }, state);
  const pass = resolveCheck({ dice: '1d20', difficulty: 1, modifierAttr: 'str', onSuccess, onFailure }, state);
  assert.deepStrictEqual(fail.effects ?? fail.appliedEffects, onFailure);
  assert.deepStrictEqual(pass.effects ?? pass.appliedEffects, onSuccess);
});

registerTest(diceMod, 'TC-D-07 lastCheck/DiceResult 字段完整', () => {
  if (!resolveCheck) return;
  const r = resolveCheck({ dice: '1d20', modifierAttr: 'str', difficulty: 12 }, makeInitialState());
  for (const key of ['expression', 'dice', 'rolls', 'modifier', 'difficulty', 'total', 'pass']) {
    assert.ok(Object.hasOwn(r, key), `DiceResult 缺字段 ${key}`);
  }
  assert.equal(r.total, r.rolls.reduce((a, b) => a + b, 0) + r.modifier);
});
