// 示例剧本 fixture：逐字对齐 docs/contracts.md v1.0 §13「地牢一夜」。
// 纯数据，无 DSH / npm 依赖。测试不修改此对象（用 structuredClone 产生副本）。

export const DEFAULT_SEED = 1;

/** 契约 §13 的示例剧本（完整可运行）。每次调用返回新对象。 */
export function makeDemoGame() {
  return structuredClone({
    id: 'demo-dungeon',
    title: '地牢一夜',
    version: 1,
    startSceneId: 'hall',
    characters: {
      player: {
        id: 'player', name: '冒险者', isPlayer: true,
        description: '一位初出茅庐的冒险者。',
        attributes: { str: 10, luck: 3 },
        flags: [], inventory: ['torch'],
      },
    },
    items: {
      torch: { id: 'torch', name: '火把', description: '一根还在燃烧的火把。', portable: true, properties: { light: 1 } },
      coin: { id: 'coin', name: '古币', description: '刻着未知纹样的古币。', portable: true, properties: {} },
    },
    scenes: {
      hall: {
        id: 'hall', title: '大厅', description: '火把映着斑驳的石壁。',
        choices: [
          {
            id: 'open-door', label: '推开沉重的门',
            when: { kind: 'hasItem', itemId: 'torch' },
            check: {
              dice: '1d20', modifierAttr: 'str', difficulty: 12,
              onSuccess: [
                { kind: 'narrate', text: '门开了，尘埃簌簌落下。' },
                { kind: 'gotoScene', sceneId: 'vault' },
              ],
              onFailure: [{ kind: 'narrate', text: '门纹丝不动。' }],
            },
            effects: [],
          },
          {
            id: 'take-coin', label: '捡起地上的古币',
            effects: [
              { kind: 'moveItem', itemId: 'coin', from: 'scene:hall', to: 'char:player' },
              { kind: 'narrate', text: '你捡起一枚冰凉的古币。' },
            ],
          },
        ],
      },
      vault: {
        id: 'vault', title: '密室', description: '金币的香气扑面而来。',
        onEnter: [{ kind: 'setFlag', flag: 'found-vault', value: true }],
        choices: [
          { id: 'leave', label: '带着战利品离开', effects: [{ kind: 'endGame', outcome: '你带着秘密离开了地牢。' }] },
        ],
      },
    },
    rules: [],
  });
}

/**
 * 按契约 §3「初始化（START）」语义构造初始 GameState：
 * rng = DEFAULT_SEED；未被角色持有的物品放入 startSceneId 场景（coin → hall）。
 */
export function makeInitialState(definition = makeDemoGame(), overrides = {}) {
  const held = new Set();
  for (const c of Object.values(definition.characters)) for (const id of c.inventory ?? []) held.add(id);
  const sceneItems = {};
  for (const id of Object.keys(definition.scenes)) sceneItems[id] = [];
  for (const itemId of Object.keys(definition.items)) {
    if (!held.has(itemId)) sceneItems[definition.startSceneId].push(itemId);
  }
  const characters = {};
  for (const [id, c] of Object.entries(definition.characters)) {
    characters[id] = {
      id: c.id, name: c.name, isPlayer: c.isPlayer,
      attributes: structuredClone(c.attributes ?? {}),
      flags: structuredClone(c.flags ?? []),
      inventory: structuredClone(c.inventory ?? []),
    };
  }
  return {
    version: 1,
    definitionId: definition.id,
    sceneId: definition.startSceneId,
    characters,
    sceneItems,
    flags: [],
    rng: DEFAULT_SEED,
    turn: 0,
    status: 'playing',
    ...structuredClone(overrides),
  };
}

/** 便捷：构造一个带指定 lastCheck 的状态，供 dicePassed 条件测试。 */
export function withLastCheck(state, pass) {
  return {
    ...structuredClone(state),
    lastCheck: {
      expression: '1d20', dice: '1d20', rolls: [13], modifier: 10,
      difficulty: 12, total: 23, pass,
    },
  };
}
