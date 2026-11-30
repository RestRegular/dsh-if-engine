# dsh-if-engine 数据契约与接口定义（v1.3 · MVP 实现权威依据）

> 本文是 backend / frontend / qa 的唯一契约来源。架构背景见 `docs/architecture.md`。
> 类型用 TypeScript 语法表述，**运行时不引入编译链**，JS 实现按同等结构返回普通对象。
> 凡标注「硬约束」的条目不得更改；有歧义时以本文为准，需变更先找 architect 裁决并 bump `GameState.version`。
> **v1.1 变更（仅澄清，不改语义）**：按 QA 首轮反馈冻结纯函数层导出名与 `rollCheck` 返回结构（Q-01/Q-02）；明确 CHOOSE 的空 state 判定优先于定义解析（Q-05）；补充投影必须从头重放、全局 definitions Map 仅内置单剧本使用，并登记 P1 技术债（Q-06）。`GameState.version` 与 `PROJECTION_STATE_VERSION` 均保持 1。
> **v1.2 变更（UI 槽位）**：panel 追加专用游戏界面需求，推翻 Q2 的 Chat row 降级；§11 改为「专用面板为主（四 slot 模式）、Chat row 为辅」。数据结构与 Host 接口不变，无需改 `GameState.version`。
> **v1.3 变更（实测更正，语义不变）**：UI 报错根因源码调研推翻了本契约此前关于命令 API 的 TODO 猜测。§8/§10 命令注册名去掉点号前缀、handler 改从 `invocation.rawInput` 解析并返回 `CommandResult`；§9 投影改为折叠 `command/run` + `command/done` log-only 事件；§11 删除不存在的 `currentSessionId` 服务并给出 main slot 的正确 sessionId 取法。全部依据见记忆 `0f99ea8b`（DSH 0.2.2-rc.5 源码实测）。R2 风险随之标记为已解决。

---

## 0. 包名与硬约束

npm 包名是 `@restregular/dsh-if-engine`（lead 裁决 Q1，凭据走 devcred 的 npm-agent-use）。
<!-- canon:V-001@r1 -->

| # | 硬约束 | 来源 |
|---|---|---|
| H1 | 单个 bundle 同时含 Host 与 Client 两半，不拆包 | D-001 |
| H2 | 条件用谓词 AST，禁止内嵌 JS 脚本 | D-002 |
| H3 | 权威状态 = 会话投影重放 + 状态内 xorshift32 RNG；纯函数层禁 `Math.random()` / `Date.now()` | D-003 |
| H4 | `client.js` 整个文件包进 IIFE | 记忆 7266ccbd |
| H5 | Client 不自行折叠会话事件，只消费 Host 投影的只读视图 | practices §38 |
| H6 | 一次操作两条调用路径（Agent 工具 / UI 按钮）共用同一个 `GameService` 方法 | user-actions |
| H7 | 不新增会话事件 `type`；玩家动作只通过工具调用进入会话日志 | practices §21 |
| H8 | 所有可见文案走 Client locale；样式只用 `--dsw-alias-*` token | practices §33/§35 |
| H9 | 玩家动作仅工具调用 + 按钮；自由文本映射不在核心实现 | lead 裁决 Q4 |
| H10 | MVP 只内置 1 个示例剧本，导入 JSON 推到 P1 | lead 裁决 Q5 |

---

## 1. 通用约定

- 所有 ID 为非空字符串；同一剧本内 ID 全局唯一（角色、物品、场景、选项）。建议 `^[a-zA-Z0-9_-]{1,64}$`。
- 所有状态更新返回**新对象**，不得原地修改（QA 可据此写冻结测试）。
- 纯函数层（`src/domain/**`、`src/engine/**`）不得 import 任何 DSH 模块，不得访问 `ctx`、`Date`、`Math.random`。
- 错误统一用 `Result`，不抛异常（除编程错误）。

```ts
type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: GameError };

interface GameError {
  code: GameErrorCode;
  message: string;            // 可直接展示给用户
  detail?: Record<string, unknown>;
}

type GameErrorCode =
  | 'INVALID_DEFINITION'      // 剧本校验失败
  | 'NOT_STARTED'             // 尚未 START
  | 'ALREADY_STARTED'
  | 'GAME_ENDED'
  | 'UNKNOWN_CHOICE'
  | 'CHOICE_UNAVAILABLE'      // when 求值 false
  | 'INVALID_LOCATION'        // moveItem 的 from/to 不合法
  | 'ITEM_NOT_PORTABLE'
  | 'INVALID_DICE'            // 骰子表达式无法解析
  | 'INVALID_ACTION'
  | 'VERSION_MISMATCH';
```

---

## 2. 剧本定义 GameDefinition（P0 仅内置，P1 支持导入）

```ts
interface GameDefinition {
  id: string;                          // 剧本唯一 ID
  title: string;
  version: number;                     // 剧本格式版本，MVP = 1
  startSceneId: string;
  scenes: Record<string, Scene>;
  characters: Record<string, CharacterDef>;
  items: Record<string, ItemDef>;
  rules?: Rule[];                      // MVP 可为空；预留
}

interface Scene {
  id: string;                          // 必须与 Record 的 key 一致
  title: string;
  description: string;                 // 进入场景时叙述
  choices: Choice[];
  onEnter?: Effect[];                  // 进入场景时结算
  tags?: string[];
}

interface Choice {
  id: string;                          // 剧本内唯一
  label: string;
  toSceneId?: string;                  // 便捷跳转；等价于末尾 gotoScene
  when?: Condition;                    // 省略 = 恒真
  check?: DiceCheck;
  effects?: Effect[];                  // 省略 = []
}

interface CharacterDef {
  id: string;
  name: string;
  isPlayer: boolean;                   // 必须恰好一个为 true
  description?: string;
  attributes?: Record<string, number>; // 省略 = {}
  flags?: string[];                    // 角色私有标记，省略 = []
  inventory?: string[];                // 初始物品 ID，省略 = []
}

interface ItemDef {
  id: string;
  name: string;
  description?: string;
  portable?: boolean;                  // 默认 true；false 不可移入角色背包
  properties?: Record<string, string | number | boolean>;
}

interface Rule {                       // 预留给 P1，MVP 不参与求值
  id: string;
  when: Condition;
  effects: Effect[];
}
```

**校验规则（`validate.js`，`start` 时执行）**

1. `id` / `title` / `startSceneId` 非空；`version === 1`。
2. `scenes[sceneId].id === sceneId`，`characters`/`items` 同理。
3. 恰好一个角色 `isPlayer: true`；玩家默认 ID 常量 `PLAYER_ID = 'player'`（不强制，取实际那个角色）。
4. 所有 `toSceneId` / `gotoScene.sceneId` / `Choice.check` 引用的场景存在。
5. 所有 `itemId` / `characterId` 引用存在。
6. `inventory` 中的物品 `portable !== false`。
7. `Condition` / `Effect` 的 `kind` 必须在本文枚举内，且必填字段齐全。
8. `onEnter` 中禁止 `gotoScene`（防递归）。
9. 非法骰子表达式在 `start` 时不报错（允许运行时才用），但运行时返回 `INVALID_DICE`。

任一条失败返回 `INVALID_DEFINITION`，`message` 指明具体字段路径。

**校验模式（Q-A 补充）：fail-fast。** 命中第一条错误即返回，不聚合全部错误；QA 断言按此写。

**纯函数层导出签名冻结表（Q-01，实现方不得改名）**

| 模块 | 导出 | 签名 |
|---|---|---|
| `src/engine/validate.js` | `validateDefinition` | `(definition) => Result<void>` |
| `src/domain/dice.js` | `nextRandom` | `(rng: uint32) => [value01, newRng]` |
| `src/domain/dice.js` | `parseDice` | `(expr: string) => {n, sides, constant} | null` |
| `src/domain/dice.js` | `rollCheck` | `(check, rng, modifier = 0) => {result: DiceResult, rng}` |
| `src/domain/state.js` | `initialState` | `(definition) => GameState` |
| `src/domain/state.js` | `cloneState` | `(state) => GameState` |
| `src/domain/state.js` | `withFlag` | `(state, flag, value, characterId?) => GameState` |
| `src/domain/state.js` | `withAdjustedAttr` | `(state, characterId, attr, delta) => GameState` |
| `src/domain/state.js` | `withMovedItem` | `(state, itemId, from, to, definition) => GameState`（非法时抛带 `code` 的 Error） |
| `src/domain/state.js` | `playerIdOf` | `(state) => string` |
| `src/domain/state.js` | `STATE_VERSION` / `DEFAULT_SEED` | 常量，均为 `1` |
| `src/domain/condition.js` | `evaluateCondition` | `(cond, state) => boolean` |
| `src/engine/reduce.js` | `reduce` | `(state, action, definitionOverride?) => ReduceResult` |
| `src/engine/reduce.js` | `registerDefinition` / `getDefinition` / `clearDefinitions` | 注册表三函数（见 §9） |

---

## 3. 运行时状态 GameState

```ts
interface GameState {
  version: number;                     // = 1，schema 变化时 bump
  definitionId: string;
  sceneId: string;
  characters: Record<string, CharacterState>;
  sceneItems: Record<string, string[]>;     // sceneId -> itemId[]，覆盖所有场景
  flags: string[];                          // 全局剧情标记
  rng: number;                              // uint32，0 表示未初始化（START 时置种子）
  turn: number;                             // 从 0 开始，每次成功 CHOOSE +1
  status: 'playing' | 'ended';
  lastCheck?: DiceResult;
  outcome?: string;                         // endGame 时写入
}

interface CharacterState {
  id: string;
  name: string;
  isPlayer: boolean;
  attributes: Record<string, number>;
  flags: string[];
  inventory: string[];
}

interface DiceResult {
  expression: string;                       // 原始表达式，如 "1d20"
  dice: string;                             // 规整后的表达式，如 "1d20"
  rolls: number[];                          // 每颗骰子的原始点数
  modifier: number;                         // 来自 modifierAttr 的属性值
  difficulty: number;
  total: number;                            // sum(rolls) + modifier
  pass: boolean;                            // total >= difficulty
}
```

**初始化（`START`）**

- `rng` 取固定种子常量 `DEFAULT_SEED = 1`（重放确定性；用户可选种子推到 P1）。
- `sceneItems` 按剧本全部场景初始化为 `[]`；角色 `inventory` 从 `CharacterDef.inventory` 复制，其余物品默认放在 `startSceneId` 场景中（即 `sceneItems[startSceneId]` 包含所有未被角色持有的物品）。
- `flags = []`，`turn = 0`，`status = 'playing'`。
- 随后结算 `startScene` 的 `onEnter`。

---

## 4. Condition 谓词 AST

条件分支用结构化谓词 AST 表达，不内嵌 JS 脚本，以保证可校验、可序列化、可重放且无任意代码执行。
<!-- canon:D-002@r1 -->

```ts
type Condition =
  | { kind: 'all'; of: Condition[] }                              // 空数组 = true
  | { kind: 'any'; of: Condition[] }                              // 空数组 = false
  | { kind: 'not'; of: Condition }
  | { kind: 'cmp'; left: AttrRef; op: CompareOp; right: number }
  | { kind: 'hasItem'; itemId: string; characterId?: string }     // 省略 characterId = 玩家
  | { kind: 'hasFlag'; flag: string; characterId?: string }       // 省略 characterId = 全局 flags
  | { kind: 'dicePassed' };                                       // 读取 lastCheck.pass

type AttrRef = { characterId: string; attr: string };
type CompareOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte';
```

**求值语义（精确定义，QA 照此写测试）**

| 节点 | 语义 |
|---|---|
| `all` | 所有子项为 true；空数组返回 `true` |
| `any` | 任一子项为 true；空数组返回 `false` |
| `not` | 子项取反 |
| `cmp` | 属性缺失按 `0`；`right` 只接受 number；字符串比较不在 MVP 内 |
| `hasItem` | 检查目标角色 `inventory` 是否含 `itemId` |
| `hasFlag` | 省略 `characterId` 读 `GameState.flags`；给出则读该角色 `flags` |
| `dicePassed` | `lastCheck` 不存在时返回 `false` |

- 求值是**纯函数** `evaluateCondition(cond, state): boolean`，不修改 state。
- 未知 `kind` 视为 `false`（防御性），但 `validate.js` 会在 `start` 时拒绝未知 kind。

---

## 5. Effect AST

```ts
type Effect =
  | { kind: 'setFlag'; flag: string; value?: boolean; characterId?: string }
      // value 默认 true；省略 characterId = 全局 flags；false = 从数组移除
  | { kind: 'adjustAttr'; characterId: string; attr: string; delta: number }
      // 缺失属性按 0 起算；允许负数
  | { kind: 'moveItem'; itemId: string; from: LocationRef; to: LocationRef }
  | { kind: 'gotoScene'; sceneId: string }
  | { kind: 'narrate'; text: string }
  | { kind: 'endGame'; outcome?: string };

type LocationRef = `scene:${string}` | `char:${string}`;
```

**执行语义**

- Effect 按数组顺序执行，全部成功或整步失败（`reduce` 出错时返回原 state）。
- `moveItem`：`from` / `to` 必须格式合法且双方容器存在；物品当前不在 `from` → `INVALID_LOCATION`；`portable === false` 且 `to` 是 `char:` → `ITEM_NOT_PORTABLE`。
- `gotoScene`：立即更新 `state.sceneId`；**场景切换后的 `onEnter` 在所有 Effect 执行完毕后统一结算一次**（避免中途再次切场景）。`onEnter` 内禁止 `gotoScene`（校验期已拒绝）。
- `endGame`：`status = 'ended'`；后续 `CHOOSE` 返回 `GAME_ENDED`。
- `narrate`：产出 `NarrativeEvent`，不改变 state。

---

## 6. DiceCheck 与确定性 RNG

权威游戏状态以会话日志投影重放加状态内确定性 RNG（xorshift32）为唯一事实源，纯函数层禁止调用 Math.random 与 Date.now。
<!-- canon:D-003@r1 -->

```ts
interface DiceCheck {
  dice: string;                          // "NdM" 或 "NdM+K"，如 "1d20" / "2d6+1"
  modifierAttr?: string;                 // 取自角色的属性值，加到 total
  difficulty: number;                    // total >= difficulty 判定成功
  onSuccess?: Effect[];
  onFailure?: Effect[];
}
```

**RNG（`nextRandom`）**

```js
// 返回 [value01, newRng]，value01 ∈ [0, 1)
function nextRandom(rng) {
  let x = rng >>> 0;
  x = ((x << 13) >>> 0) ^ x;
  x = x ^ (x >>> 17);
  x = ((x << 5) >>> 0) ^ x;
  x = x >>> 0;
  return [x / 4294967296, x];
}
```

**`rollCheck` 返回结构（Q-02，签名已冻结）**

```js
// rollCheck(check, rng, modifier = 0) -> { result: DiceResult, rng: uint32 }
// 非法表达式抛 Error{code:'INVALID_DICE'}；调用方负责把返回的 rng 写回 state.rng。
function rollCheck(check, rng, modifier = 0) { /* ... */ }
```

- 种子 `DEFAULT_SEED = 1`。QA 测试向量（已在本机实测）：`1 → 270369 → 67634689 → 2647435461 → 307599695 → 2398689233`。
- 单骰点数 `floor(value01 * M) + 1`；多骰连续取 `N` 次 RNG。
- 表达式解析：正则 `^(\d+)d(\d+)(?:([+-])(\d+))?$`，`1 <= N <= 100`，`2 <= M <= 1000`；常数修正 `K` 与 `modifierAttr` 属性值相加得到 `modifier`。
- **成功判定严格为 `total >= difficulty`**；不做天然 20 必成 / 天然 1 必败规则（MVP 简化，P1 可加）。
- 每次掷骰后写入 `state.lastCheck`，并把该次 `DiceResult` 附到工具结果与叙事事件，供 UI 展示与 `dicePassed` 条件读取。
- RNG 状态随每次取数推进并写回 `state.rng`，保证重放一致。

---

## 7. Action 与 reduce

```ts
type Action =
  | { type: 'START'; definition: GameDefinition }
  | { type: 'CHOOSE'; choiceId: string }
  | { type: 'ROLL'; check: DiceCheck }              // 自由检定，P0 可选实现
  | { type: 'RESET' };

interface ReduceSuccess {
  ok: true;
  state: GameState;                                  // 新对象
  events: NarrativeEvent[];
}

interface ReduceFailure {
  ok: false;
  error: GameError;
  state: GameState;                                  // 原 state，未修改
}

type ReduceResult = ReduceSuccess | ReduceFailure;

type NarrativeEvent =
  | { type: 'narrate'; text: string }
  | { type: 'scene'; sceneId: string; title: string; description: string }
  | { type: 'dice'; result: DiceResult }
  | { type: 'status'; status: 'playing' | 'ended'; outcome?: string };

function reduce(state: GameState | null, action: Action): ReduceResult;
```

**执行流水线（严格顺序）**

```
START:
  validate(definition) → 初始化 state → 结算 startScene.onEnter → emit scene/narrate

CHOOSE:
  1. state 为空          → NOT_STARTED（硬约束：空 state 判定必须先于任何剧本注册表解析；禁止先查 definition 再判空。Q-05）
  2. status === 'ended'  → GAME_ENDED
  3. 当前场景找到 choiceId，未找到 → UNKNOWN_CHOICE
  4. evaluateCondition(choice.when) === false → CHOICE_UNAVAILABLE
  5. 若 choice.check → roll(check, state.rng) → 写入 lastCheck，推进 rng，emit dice
  6. 先结算 check.onSuccess / onFailure 的 effects（若有）
  7. 再结算 choice.effects 与 choice.toSceneId（若有）
  8. 若 sceneId 改变 → 结算新场景 onEnter → emit scene
  9. turn += 1；emit narrate（场景描述 / narrate effects）
  10. 返回新 state
```

- `ROLL` 独立检定：只走掷骰与 `lastCheck`，不改变 `sceneId`，`turn` 不增。
- `RESET`：返回 `null` 状态由宿主处理（投影清空）。
- 失败路径返回原 state 引用（便于 QA 断言不可变性与投影稳定性）。

---

## 8. Host 服务与接口

```ts
interface GameService {
  start(definition: GameDefinition): Result<GameStateView>;
  choose(choiceId: string): Result<GameStateView>;
  roll(check: DiceCheck): Result<GameStateView>;
  status(): Result<GameStateView>;
  // P1: save(): Result<SaveRef>; load(ref: SaveRef): Result<GameStateView>;
}
```

- `GameService` 是**唯一权威入口**：Agent 工具与 UI 按钮都调用同一方法（H6）。
- 方法内部调用 `reduce`，把新的完整 `GameState` 交给投影层，再返回**有界**的 `GameStateView`。
- 不修改 profile 的 `cordis.patch.yml`；可调参数放 `Config`。

**Host 命令注册契约（v1.3 实测更正，替代此前 TODO 猜测）**

UI 按钮经 `ctx.commands.register()` 注册的 session command 走 Host。以下为 DSH 0.2.2-rc.5 的真实 API 事实：

1. **命令名**：正则 `^[a-z][a-z0-9_-]*$`，**禁止点号**。注册名必须是 `game_start` / `game_choose` / `game_roll` / `game_status`；不得写成 `dsh-if-engine.game_start`（此类带点号名会让 `register` 抛错，若被 try/catch 吞掉则命令根本没注册）。
2. **handler 参数**：`CommandInvocation`（dsh-commands/src/types.ts:40-58）只有 `{ commandId, agent, rawInput, attachments, signal }`，**没有 input / args / definitionId**。业务参数必须从 `invocation.rawInput` 字符串解析（含分隔空格）。
3. **handler 返回**：`CommandResult` = `{ kind: 'success' | 'error', text?: string }`，**不是 Result 对象**。`GameService` 返回的 `Result` 需在 handler 内映射成 `CommandResult`（成功填 `kind:'success'` + 有界视图文本，失败填 `kind:'error'` + `error.message`）。
4. **Client 调用**：`ctx.remote.commands.execute(sessionId, line, attachments)` 三个业务参数；`inject` 必须同时写 `remote` 与 `remote.commands`（记忆 0f99ea8b ④，签名本身正确）。

> 证据：`dsh-commands/src/index.ts:180-209,360-388`；`dsh-commands/src/types.ts:40-58`；`dsh-client-ui-plan/src/client/index.ts:119-125`。

---

## 9. 投影与会话重放

```ts
interface GameProjection {
  stateVersion: 1;
  apply(state: GameState | null, event: SessionEvent): GameState | null;
  view(): GameStateView;                  // wire.view 暴露给 Client
}
```

- `apply` 是纯同步函数；对无关事件返回**同一引用**。
- **折叠依据有两条来源（v1.3 实测更正）**：
  1. **Agent 工具路径**：工具调用事件携带工具名与参数，映射为 `Action` 后调用 `reduce`（`game_start` → `START`、`game_choose` → `CHOOSE`、`game_roll` → `ROLL`）。
  2. **UI 命令路径**：命令执行产生 `command/run` + `command/done` 两个 **log-only** 事件（不是 `tool/call`）。`command/run.data.name` = 命令名（`game_start` / `game_choose` / `game_roll`），`command/run.data.args` = `rawInput` 字符串。**投影必须额外折叠 `command/run` 才能刷新专用面板**——此前只折叠 `tool/call`，导致 UI 操作后面板不刷新。
- 工具结果只给模型看有界视图；**投影从工具参数 / `command/run.data.args` 重算**，不依赖结果文本（H3/H7）。
- **已知简化（v1.3）**：`command/run` 在 handler 执行前写入日志；命令失败时 `command/done` 携带的 error 当前**不做状态回滚**。即失败命令的 `command/run` 仍会被折叠尝试。MVP 接受此简化；若后续需要严格回滚，作为 P1 技术债处理。
- `stateVersion` 变化时 bump，旧的 projection checkpoint 作废。
- 事件类型名已由源码实测确认（记忆 0f99ea8b），不再是 TODO：`tool/call`（工具路径）与 `command/run` / `command/done`（命令路径）。
- Client 通过 Host 投影的 `wire.view` 拿视图，**不自行折叠事件**（H5）。

**定义解析约束（Q-06 · MVP 边界）**

- **投影必须从会话开头完整重放，不得跳过 START 从中间 checkpoint 恢复 CHOOSE/ROLL。** 每次重放遇到 START 都会重新注册剧本，从而保证后续 CHOOSE/ROLL 的定义来自本次重放自身。
- 全局 `definitions` Map **仅供 MVP 内置单剧本使用**；不得依赖它支撑多会话或多剧本并存。
- 实现现状：`reduce.js` 同时用 `WeakMap` 把 state 对象绑定到 definition，解析优先级为「显式 override > state 绑定 > 全局 Map」；该绑定随 `cloneState` 后的 `bindDefinition` 传播，但**不随 JSON 序列化持久化**，因此不能替代从头重放约束。
- **P1 必办技术债**：改为由 `GameState` 携带不可变的 definition 引用（或等价的、随投影状态持久化的绑定），去掉模块级全局 `definitions` Map，以消除多会话/多剧本串定义风险。MVP 不为此重构（lead 裁决）。

---

## 10. Agent 工具定义（Host 注册）

工具命名前缀 `game_`，参数与 `GameService` 方法一一对应。工具结果返回 `Result<GameStateView>` 的 JSON，且只包含有界视图（tool-design：bounded output）。**注意：Agent 工具名与 UI 命令注册名同名（均为 `game_start` / `game_choose` / `game_roll` / `game_status`），命令名不得带点号前缀（见 §8 命令注册契约）。**

| 工具 | 参数 | 返回 |
|---|---|---|
| `game_start` | `definition: GameDefinition`（P0 由服务端内置示例填充，模型只需传 `definitionId`） | `GameStateView` |
| `game_choose` | `choiceId: string` | `GameStateView` |
| `game_roll` | `check: DiceCheck` | `GameStateView`（含 lastCheck） |
| `game_status` | 无 | `GameStateView` |

**工具描述要点（给模型的 system 侧）**

- 先 `game_start` 再 `game_choose`；`game_status` 随时可查。
- 失败时把 `error.message` 原样告知用户，不要猜测状态。
- 不要在工具结果外自行推算骰子结果。

---

## 11. Client 契约

```ts
interface GameStateView {
  definitionId: string;
  scene: { id: string; title: string; description: string };
  choices: Array<{ id: string; label: string; enabled: boolean }>;
  characters: Array<{ id: string; name: string; isPlayer: boolean;
                      attributes: Record<string, number>; inventory: string[] }>;
  sceneItems: string[];                    // 当前场景可拾取物品 ID
  flags: string[];
  lastCheck?: DiceResult;
  status: 'playing' | 'ended';
  outcome?: string;
  turn: number;
}
```

- `choices.enabled` 由 `evaluateCondition(choice.when, state)` 决定；禁用选项仍展示但不可点击（可附禁用原因文案，MVP 可省）。
- **专用面板（主，v0.2.0 起）**：panel 追加需求推翻 Q2 降级。用 dsh-team-hub 已实测的四 slot 模式 `sidebar.right.pane.tab` + `sidebar.right.pane.tab.title` + `main` + `sidebar.panellist`（注册样例 `@restregular/dsh-team-hub/client.js:3214-3225`，记忆 864c5446 已验证侧栏真实渲染），承载场景叙事、选项、角色卡、背包与骰子结果。
- **Chat row（辅，保留）**：`ctx.uiConversation.events.register()` 注册 `kind: 'if-narrative'`，view 在 `conversation.chat.node` slot；承载 `narrate` / `scene` / `dice` 三类事件。
- 组件：`SceneView` / `ChoiceList` / `CharSheet` / `Inventory` / `DiceResult`；本地只保留 UI 临时状态（展开/折叠、输入框内容）。
- UI 按钮经 `ctx.remote.commands.execute(sessionId, line, attachments)` 调用 Host（入口已实测确认，`inject` 写 `remote` 与 `remote.commands`），走 §8 的 `GameService.choose()`，展示返回的 `error.message`。
- **sessionId 取法（v1.3 实测更正）**：`ctx.get('currentSessionId')` 服务**不存在**，禁止使用。
  - `sidebar.right.pane.tab` 是 session scope，直接用 `props.sessionId`。
  - `main` 是 root scope，没有 sessionId，用：
    ```js
    useSessions(state => Object.values(state.byId).find(s => (s.retainedBy?.mainView ?? 0) > 0)?.id)
    ```
  - 证据：`dsh-client-ui-cordis/src/client/CordisPanel.tsx:128-129`、`docs/subsystems/slots.md:107-118`。
- 可见文案走 Client locale service；样式只用 `--dsw-alias-*` token；class 统一 `dsh-if-` 前缀。
- `client.js` 必须整体 IIFE 包裹（H4）。

---

## 12. 本地化键（locale/en.json、locale/zh.json）

```json
{
  "meta": { "title": "...", "description": "...", "detail": "docs/DETAIL.md" },
  "ui": {
    "scene.title": "...",
    "choice.available": "...",
    "choice.disabled": "...",
    "dice.result": "...",
    "game.ended": "...",
    "error.NOT_STARTED": "...",
    "error.CHOICE_UNAVAILABLE": "..."
  }
}
```

英文标题与标签用 sentence case（仅首词和专有名词大写）。

---

## 13. 示例剧本（MVP 内置，完整可运行）

```json
{
  "id": "demo-dungeon",
  "title": "地牢一夜",
  "version": 1,
  "startSceneId": "hall",
  "characters": {
    "player": {
      "id": "player", "name": "冒险者", "isPlayer": true,
      "description": "一位初出茅庐的冒险者。",
      "attributes": { "str": 10, "luck": 3 },
      "flags": [], "inventory": ["torch"]
    }
  },
  "items": {
    "torch": { "id": "torch", "name": "火把", "description": "一根还在燃烧的火把。", "portable": true, "properties": { "light": 1 } },
    "coin": { "id": "coin", "name": "古币", "description": "刻着未知纹样的古币。", "portable": true, "properties": {} }
  },
  "scenes": {
    "hall": {
      "id": "hall", "title": "大厅", "description": "火把映着斑驳的石壁。",
      "choices": [
        {
          "id": "open-door", "label": "推开沉重的门",
          "when": { "kind": "hasItem", "itemId": "torch" },
          "check": {
            "dice": "1d20", "modifierAttr": "str", "difficulty": 12,
            "onSuccess": [{ "kind": "narrate", "text": "门开了，尘埃簌簌落下。" }, { "kind": "gotoScene", "sceneId": "vault" }],
            "onFailure": [{ "kind": "narrate", "text": "门纹丝不动。" }]
          },
          "effects": []
        },
        {
          "id": "take-coin", "label": "捡起地上的古币",
          "effects": [{ "kind": "moveItem", "itemId": "coin", "from": "scene:hall", "to": "char:player" }, { "kind": "narrate", "text": "你捡起一枚冰凉的古币。" }]
        }
      ]
    },
    "vault": {
      "id": "vault", "title": "密室", "description": "金币的香气扑面而来。",
      "onEnter": [{ "kind": "setFlag", "flag": "found-vault", "value": true }],
      "choices": [
        { "id": "leave", "label": "带着战利品离开", "effects": [{ "kind": "endGame", "outcome": "你带着秘密离开了地牢。" }] }
      ]
    }
  },
  "rules": []
}
```

---

## 14. QA 验收要点（节选）

1. **确定性**：同 `(state, action)` 连续执行两次，得到深相等的 `state` 与 `events`。
2. **不可变**：失败路径返回原 state 引用；成功路径不修改输入对象（`Object.freeze` 深冻结后仍能跑通）。
3. **RNG 向量**：`DEFAULT_SEED = 1`，前五次 `nextRandom` 状态为 `270369 / 67634689 / 2647435461 / 307599695 / 2398689233`，对应 `1d20` 点数 `1 / 1 / 13 / 2 / 12`。
4. **条件矩阵**：`all/any/not` 空数组、缺失属性按 0、`dicePassed` 无 lastCheck 为 false。
5. **场景流转**：示例剧本 `open-door` 成功进 `vault` 且 `found-vault` 标记置位；失败留在 `hall`。
6. **物品流转**：`take-coin` 后 `coin` 从 `scene:hall` 移到 `char:player`；重复执行返回 `INVALID_LOCATION`。
7. **终局**：`endGame` 后 `game_choose` 返回 `GAME_ENDED`。
8. **契约校验**：非法剧本（重复 ID / 不存在的 sceneId / 两个玩家）在 `start` 返回 `INVALID_DEFINITION`。
9. **IIFE**：`client.js` 全文包裹在 IIFE 中，顶层无 `const` / `let` 泄漏。

---

_文档结束。任何契约变更需由 architect 发起并同步 lead；实现方不得自行改字段。_
