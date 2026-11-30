// TC-V：剧本校验（契约 §2 校验规则 1~9、§14.8）
import assert from 'node:assert/strict';
import { loadModule, registerTest, pick, errorCode, errorText } from './helpers.mjs';
import { makeDemoGame } from './fixtures/demo-game.mjs';

const vmod = await loadModule('src/engine/validate.js');
const validate = pick(vmod, 'validateDefinition', 'validate', 'validateGameDefinition');

/** 断言校验失败并返回 INVALID_DEFINITION。 */
function expectInvalid(g, why) {
  const r = validate(g);
  assert.equal(errorCode(r), 'INVALID_DEFINITION', `${why} → 应为 INVALID_DEFINITION；实际 ${errorText(r)}`);
}

registerTest(vmod, 'TC-V-00 合法示例剧本通过校验', () => {
  if (!validate) return;
  const r = validate(makeDemoGame());
  assert.ok(r === true || r?.ok === true || r?.valid === true || errorCode(r) === null,
    `合法剧本应通过；实际 ${errorText(r)}`);
});

registerTest(vmod, 'TC-V-01 ID 冲突：Record key 与实体 id 不一致', () => {
  if (!validate) return;
  const g = makeDemoGame();
  g.scenes.vault.id = 'hall';
  expectInvalid(g, 'scene.id 与 key 不一致');
});

registerTest(vmod, 'TC-V-02 startSceneId 指向不存在的场景', () => {
  if (!validate) return;
  const g = makeDemoGame();
  g.startSceneId = 'nowhere';
  expectInvalid(g, 'startSceneId 悬空');
});

registerTest(vmod, 'TC-V-03 悬空引用：gotoScene / toSceneId / itemId / characterId', () => {
  if (!validate) return;
  const cases = [
    ['gotoScene', (g) => { g.scenes.hall.choices[0].check.onSuccess[1].sceneId = 'nowhere'; }],
    ['itemId', (g) => { g.scenes.hall.choices[1].effects[0].itemId = 'ghost-item'; }],
    ['characterId', (g) => { g.scenes.hall.choices.push({ id: 'x', label: 'x', effects: [{ kind: 'adjustAttr', characterId: 'ghost', attr: 'str', delta: 1 }] }); }],
  ];
  for (const [label, mutate] of cases) {
    const g = makeDemoGame();
    mutate(g);
    expectInvalid(g, label);
  }
});

registerTest(vmod, 'TC-V-04 非法 Condition / Effect kind', () => {
  if (!validate) return;
  const badCond = makeDemoGame();
  badCond.scenes.hall.choices[0].when = { kind: 'bogus' };
  expectInvalid(badCond, '非法 condition kind');
  const badEffect = makeDemoGame();
  badEffect.scenes.vault.onEnter = [{ kind: 'teleport' }];
  expectInvalid(badEffect, '非法 effect kind');
});

registerTest(vmod, 'TC-V-05 恰好一个 isPlayer=true', () => {
  if (!validate) return;
  const none = makeDemoGame();
  none.characters.player.isPlayer = false;
  expectInvalid(none, '没有玩家角色');
  const two = makeDemoGame();
  two.characters.npc = { id: 'npc', name: 'NPC', isPlayer: true, attributes: {}, flags: [], inventory: [] };
  expectInvalid(two, '两个玩家角色');
});

registerTest(vmod, 'TC-V-06 onEnter 禁止 gotoScene（防递归）', () => {
  if (!validate) return;
  const g = makeDemoGame();
  g.scenes.vault.onEnter.push({ kind: 'gotoScene', sceneId: 'hall' });
  expectInvalid(g, 'onEnter 含 gotoScene');
});

registerTest(vmod, 'TC-V-07 version !== 1 / 必填字段缺失被拒', () => {
  if (!validate) return;
  const badVersion = makeDemoGame();
  badVersion.version = 2;
  expectInvalid(badVersion, 'version=2');
  const noTitle = makeDemoGame();
  delete noTitle.title;
  expectInvalid(noTitle, '缺 title');
});

registerTest(vmod, 'TC-V-08 错误含可定位字段路径（契约 §2：message 指明字段路径）', () => {
  if (!validate) return;
  // 契约 v1.0 是 fail-fast（首错即返），不要求一次返回全部错误；
  // 这里只断言首个错误带字段路径，避免与实现策略过度耦合。
  const g = makeDemoGame();
  g.scenes.hall.choices[0].when = { kind: 'bogus' };
  const r = validate(g);
  assert.equal(errorCode(r), 'INVALID_DEFINITION');
  assert.match(errorText(r), /bogus|when|kind/i);
  assert.ok(r?.error?.detail?.path, '错误 detail 应含 path 字段');
});
