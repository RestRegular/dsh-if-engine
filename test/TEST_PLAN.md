# dsh-if-engine 测试计划（QA · MVP/P0 + v0.2.0 面板 + v0.2.1 回归）

> 状态：v1.3，依据 `docs/contracts.md` v1.1（导出签名冻结表 §2、rollCheck 返回 §6、Q-05 硬约束 §7 第 1 步、Q-06 从头重放 §9、fail-fast §2；§14 九条验收要点未变）复核；追加 v0.2.0 专用面板测试范围（记忆 `7a5a7ba0`：panel 需求推翻 Q2 的 Chat row 降级，改为 GamePanel + 四 slot）；追加 v0.2.1 UI 报错回归测试（记忆 `0f99ea8b` / `e4d2945c`：命令名非法、rawInput 解析、CommandResult 返回、command/run 折叠、sessionId 来源、execute 返回值形状——核心教训是 fake ctx 不得模拟不存在的 API）。架构背景见 `docs/architecture.md`。
> 负责人：qa（测试验收 Agent）。文件所有权：`test/**`。不修改 `src/**`、`docs/**` 等他人负责文件。
> 契约变化时本计划与测试骨架需同步复核。

---

## 1. 测试目标

验证架构主张「一次操作、两条调用路径、同一套 Host 服务方法、纯函数确定性推演」在 MVP 范围内成立，并在 backend/frontend 交付后给出可复现的验收结论。

核心质量属性（按优先级）：

1. **确定性 / 可重放性**：同 `(state, action)` 必得深相等的 `(newState, events)`；RNG 在 state 内推进（`DEFAULT_SEED = 1`），禁 `Math.random()` / `Date.now()`（H3）。
2. **契约一致性**：Action / Condition / Effect / DiceCheck / GameState / Result / NarrativeEvent 的字段与分支行为与契约 v1.0 逐条一致。
3. **边界与错误路径**：失败返回原 state 引用（严格 `===`）、错误码来自契约枚举、非法剧本 `INVALID_DEFINITION`。
4. **闭环可用性**：示例剧本「地牢一夜」能从「开始 → 选择 → 掷骰 → 切场景 → 结束」走通，Agent 工具与 UI 按钮两条路径产生相同状态。

---

## 2. 分层测试策略

| 层 | 被测对象 | 依赖 | 手段 | 当前产出 |
|---|---|---|---|---|
| L1 纯函数层 | `src/domain/**`、`src/engine/**`（condition / dice / reduce / validate / state） | 仅 Node 标准库 | `node --test`，ESM（`.mjs`，零 npm 依赖）；黄金向量 + 深比较 + 边界矩阵 + 冻结测试 | 用例清单 + 可执行骨架（现 skip，模块到位自动启用） |
| L2 Host 服务层 | `src/host/service.js`、`tools.js`、`commands.js`、`projection.js` | DSH 注入 ctx / service | fake ctx 注入单测；工具与 command 走同一 `GameService.choose()` 的同一性断言 | 待 backend 交付接口后补 |
| L3 Client 呈现层 | `src/client/**` React 组件、Chat row | 浏览器 module table、slot、locale | 组件 props→DOM 断言 + 静态合规检查（IIFE / token / class 前缀） | 静态骨架已落（`client-static.test.mjs`） |
| L4 端到端闭环 | 安装后的真实 DSH 会话 | DSH 实例、插件已启用 | 会话内工具路径跑一遍、UI 按钮路径跑一遍，逐步比对 `game_status` 视图 | 验收步骤（安装验证阶段执行） |

**入口唯一性（H6）**：L2/L4 必须证明 Agent 工具路径与 UI session command 路径最终调用同一个 `GameService` 方法，否则「两条路径」设计不成立。

---

## 3. 环境与运行约定

- 运行时：Node v24，ESM。测试文件用 `.mjs` 后缀，不依赖 backend 的 `package.json`（`"type": "module"`）是否落盘。
- 框架：`node:test` + `node:assert/strict`，零运行时依赖。
- 运行：逐个直接执行 `node test/<file>.mjs`。**本机沙箱下 `node --test test/` 会因 test runner 用管道 spawn 子进程触发 `EPERM`（工具边界，非测试失败）**；CI 无此限制时可用 `node --test test/*.test.mjs`。
- 骨架启用：`test/helpers.mjs` 的 `loadModule()` 在模块缺失时返回 `null`，对应 `registerTest()` 注册为 `test.skip`；backend 落盘后同一命令自动转为真执行。
- 断言纪律：期望值全部来自契约硬编码常量（如 RNG 向量），不从被测函数反推；测试内禁止 `Math.random()` / `Date.now()`。

---

## 4. 用例清单

### 4.1 确定性引擎（TC-R · 契约 §1/§7/§14.1/§14.2）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-R-01 | 两次同 `(state,action)` | `reduce` 结果深相等（state + events） |
| TC-R-02 | RNG 推进一致 | 两次调用 `newState.rng` 相同且已推进 |
| TC-R-03 | 不可变 | `deepFreeze(state)` 后仍能 reduce，成功路径返回新对象 |
| TC-R-04 | 失败路径 | `NOT_STARTED` / `UNKNOWN_CHOICE` / `GAME_ENDED` 返回原 state 引用（严格 `===`）+ 正确错误码 |
| TC-R-05 | 静态扫描 | `src/domain/**`、`src/engine/**` 无 `Math.random` / `Date.now` |
| TC-R-06 | START 初始化 | `rng=1`、`sceneId=startSceneId`、`turn=0`、未持有物品放入起始场景 |

### 4.2 Condition AST（TC-C · 契约 §4/§14.4）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-C-01 | `all` | 全真为真、任一假为假、空数组为真 |
| TC-C-02 | `any` | 任一真为真、全假为假、空数组为假 |
| TC-C-03 | `not` | 取反、双重否定还原 |
| TC-C-04 | `cmp` | 六算子边界；缺失属性按 0；字符串比较不在 MVP（契约明确拒绝） |
| TC-C-05 | `hasItem` | 省略 `characterId` = 玩家；显式角色 |
| TC-C-06 | `hasFlag` | 省略角色读全局 flags；给出角色读角色 flags（两者不串） |
| TC-C-07 | `dicePassed` | 无 `lastCheck` = false；`pass` 直读 |
| TC-C-08 | 未知 kind | 防御性返回 false |
| TC-C-09 | 无副作用 | 求值后 state 不变 |

### 4.3 DiceCheck / RNG（TC-D · 契约 §6/§14.3）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-D-01 | RNG 状态链 | `1 → 270369 → 67634689 → 2647435461 → 307599695 → 2398689233` |
| TC-D-02 | 1d20 点数 | `1 / 1 / 13 / 2 / 12` |
| TC-D-03 | 确定性 | 同种子两次掷骰深相等 |
| TC-D-04 | 表达式边界 | `NdM` / `NdM+K` 合法；`0d20`/`101d20`/`1d1`/`1d1001`/格式错 → `INVALID_DICE` |
| TC-D-05 | 成功判定 | 严格 `total >= difficulty`（等于也成功）；首骰 `1+10=11 < 12` 失败、`difficulty=11` 恰好成功 |
| TC-D-06 | 分支隔离 | pass 只应用 `onSuccess`，fail 只应用 `onFailure` |
| TC-D-07 | DiceResult | `expression/dice/rolls/modifier/difficulty/total/pass` 齐全，`total=sum(rolls)+modifier` |

### 4.4 validate（TC-V · 契约 §2/§14.8）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-V-00 | 合法剧本 | 示例「地牢一夜」通过 |
| TC-V-01 | ID 一致 | `scenes[key].id === key`（characters/items 同理） |
| TC-V-02 | startSceneId | 存在 |
| TC-V-03 | 悬空引用 | `gotoScene` / `itemId` / `characterId` 均报错 |
| TC-V-04 | 非法 kind | Condition / Effect 未知 kind 报错 |
| TC-V-05 | 玩家唯一 | 恰好一个 `isPlayer: true` |
| TC-V-06 | onEnter 禁 gotoScene | 防递归 |
| TC-V-07 | version / 必填字段 | `version !== 1`、缺 `title` 报错 |
| TC-V-08 | 错误可定位 | fail-fast 首个错误含字段路径（Q-03 已澄清） |

### 4.5 示例剧本端到端（TC-E · 契约 §7/§13/§14.5~§14.7）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-E-01 | START | hall / playing / turn=0 / rng=1 |
| TC-E-02 | 物品流转 | `take-coin` 移 coin 到玩家；重复 → `INVALID_LOCATION` 且原 state 引用 |
| TC-E-03 | 掷骰失败分流 | 首骰 `1+10=11<12` → 留 hall、narrate「门纹丝不动」 |
| TC-E-04 | 掷骰成功分流 | 第三骰 `13+10=23≥12` → 进 vault、narrate「门开了」+ scene 事件（同时验证失败也推进 rng） |
| TC-E-05 | onEnter 时机 | `found-vault` 标记在所有 effect 后置位 |
| TC-E-06 | 终局 | `leave` → ended + outcome；随后 choose → `GAME_ENDED` |
| TC-E-07 | 重放一致 | 同 action 序列两次执行末态深相等 |
| TC-E-08 | 坏剧本 | START 返回 `INVALID_DEFINITION` |

### 4.6 Client 静态合规（TC-S · 契约 H4/§14.9 + v0.2 面板）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-S-01 | IIFE | `client.js` 整体包裹在 IIFE |
| TC-S-02 | 无顶层泄漏 | 顶层无 `const` / `let` |
| TC-S-03 | 面板四 slot 存在 | `sidebar.right.pane.tab` / `.tab.title` / `main` / `sidebar.panellist` 注册代码存在（skip 直至 frontend 落盘） |
| TC-S-04 | 面板 key 唯一 | 注册 key 无重复 |
| TC-S-05 | IIFE 回归 | 面板代码未破坏 IIFE 整体包裹（以 `})()` 结尾） |

### 4.6b Client 运行时（TC-CR · v0.2 面板，依赖 fake ctx harness）

| ID | 用例 | 断言要点 |
|---|---|---|
| TC-CR-01 | IIFE 加载 | `client.js` 向 module loader 注册 |
| TC-CR-02 | apply 注册 | locale / narrative / chat slot |
| TC-CR-03 | 事件过滤 | narrative 只认 game_* 工具事件（H7） |
| TC-CR-04 | Chat row | 选项按钮走 `/game_choose` |
| TC-CR-05 | 面板四 slot | 四个 slot 均已注册 |
| TC-CR-06 | GamePanel 渲染 | 场景/选项/骰子/属性背包文本齐全 |
| TC-CR-07 | 面板选项按钮 | 走 `/game_choose`（H6） |
| TC-CR-08 | 面板开始按钮 | 无投影时显示 `data-action="start"`，走 `/game_start`（H6；已按 frontend 约定收紧为必断言） |
| TC-CR-09 | 终局态 | 显示 outcome；选项不可点击 |
| TC-CR-10 | disabled 态 | when=false 选项 disabled 且无 onClick |
| TC-CR-11 | 空态 | 无 projection 时四 slot 不崩 |
| TC-CR-12 | 开始按钮显隐 | 有投影时不显示开始按钮（frontend v0.2 约定） |

> 面板用例（TC-S-03/04、TC-CR-05~11）通过 `panelDelivered()` 特性检测自动 skip：frontend 在 `client.js` 写入任一 panel slot 名后，同一命令自动转为真执行。

### 4.7 Host / E2E（后续补）

- Host：`start/choose/status` 与工具/command 的同一方法调用；`projection.apply` 折叠一致性与无关事件同引用；`stateVersion` bump。
- E2E：真实会话中工具路径与 UI 路径各跑一遍示例剧本，逐步比对 `game_status` 视图。

---

## 5. 确定性 / 可重放性专项

1. **黄金向量固定**：RNG 五步状态链与 1d20 点数写死为契约常量，任何变化必须显式改测试并说明契约变更。
2. **深冻结不可变**：成功路径在 `deepFreeze(state)` 输入下必须跑通并返回新对象。
3. **失败路径引用稳定**：失败返回原 state 引用（`===`），保证投影 checkpoint 不抖动。
4. **事件序列可比较**：events 按数组顺序比较，契约 §7 已固定 10 步执行顺序。

---

## 6. 设计可测性复核结论（对初版问题的跟踪）

初版 TEST_PLAN 曾列 F-001~F-008 八项疑问。对照定稿契约 v1.0，**大部分已关闭**：

| 原问题 | 结论 |
|---|---|
| F-001 初始 rng 来源 | ✅ 已定：`DEFAULT_SEED = 1`（§3） |
| F-002 Result / 事件结构 | ✅ 已定：`Result<T>` 判别联合、错误码枚举、`NarrativeEvent` 四型（§1/§7） |
| F-003 ROLL 内联 check 安全 | ✅ 契约明确 `ROLL` 为 P0 可选、只走掷骰不改状态；`game_roll` 参数由服务端收窄（§7/§10） |
| F-004 hasItem/hasFlag 主体、cmp 字符串 | ✅ 已定：省略 characterId = 玩家/全局；`right` 仅 number（§4） |
| F-005 moveItem/turn/ended 错误 | ✅ 已定：`INVALID_LOCATION`/`ITEM_NOT_PORTABLE`/`GAME_ENDED`，turn 每次成功 CHOOSE +1（§3/§5） |
| F-006 replay 协议 | ✅ 已定：从工具参数映射 Action 重算，不依赖结果文本（§9） |
| F-007 Effect/事件顺序 | ✅ 已定：数组顺序、onEnter 最后统一结算一次（§5/§7） |
| F-008 契约未落盘 | ✅ 已落盘 v1.0 |

**仍需关注的可测性/契约风险（新）**：

| ID | 严重度 | 问题 | 建议 |
|---|---|---|---|
| Q-01 | ✅ 已关闭 | 初版契约未冻结纯函数导出名；实测 `dice.js→rollCheck`、`validate.js→validateDefinition`、`state.js→initialState` 等。契约 v1.1 §2 末尾已补「导出签名冻结表」，骨架已对齐。 | 已关闭。 |
| Q-02 | ✅ 已关闭 | `rollCheck(check,rng,modifier) → {result,rng}` 返回结构初版未入契约；v1.1 §6 已补签名与结构，测试适配保留。 | 已关闭。 |
| Q-03 | 低 | 契约 §14.6 称「重复执行 take-coin 返回 INVALID_LOCATION」，§5 另有 `ITEM_NOT_PORTABLE`；示例剧本 coin 为 portable=true，测试按 `INVALID_LOCATION` 断言，实测通过。 | 无冲突，仅提示 backend 勿弄反。 |
| Q-04 | 低 | `client-static.test.mjs` 的 IIFE 检查为静态正则，无法覆盖所有写法。 | frontend 交付后用 L3 组件测试补充验证。 |
| **Q-05** | ✅ 已关闭 | 首轮实测 `reduce(null, CHOOSE)` 返回 `INVALID_DEFINITION`；backend 已把「state 为空 → NOT_STARTED」前置到查 definition 之前（reduce.js），契约 v1.1 §7 第 1 步已写成硬约束。复验 `reduce(null, CHOOSE) → NOT_STARTED`、`state === null` 通过；测试已去掉注入绕行，用标准两参调用锁定该分支（TC-R-04）。 | 已关闭，无需后续动作。 |
| Q-06 | 低（P1 技术债，不阻塞 MVP） | `reduce` 的模块级 `definitions` Map + state→definition WeakMap（override > WeakMap > Map）让重放依赖进程内状态；WeakMap 不随序列化持久化。契约 v1.1 §9 已补「从头重放」约束并登记 P1 技术债。lead 裁决不列入 MVP 阻塞。 | 按现状继续，不加额外用例阻塞交付。 |

### 当前实测状态（backend 纯函数层 + Host + Client 均已落盘）

| 文件 | pass | skip | fail | 层 |
|---|---|---|---|---|
| `test/dice.test.mjs` | 7 | 0 | 0 | L1 |
| `test/condition.test.mjs` | 9 | 0 | 0 | L1 |
| `test/validate.test.mjs` | 9 | 0 | 0 | L1 |
| `test/reduce.test.mjs` | 6 | 0 | 0 | L1 |
| `test/e2e.test.mjs` | 8 | 0 | 0 | L1 端到端 |
| `test/host.test.mjs` | 5 | 0 | 0 | L2 |
| `test/projection.test.mjs` | 5 | 0 | 0 | L4 投影重放 |
| `test/client-static.test.mjs` | 2 | 0 | 0 | L3 静态 |
| `test/client-runtime.test.mjs` | 4 | 0 | 0 | L3 运行时 |
| **合计** | **55** | **0** | **0** | |

TC-V-08 原写法假设 validate 一次返回全部错误，与契约 v1.1 §2 fail-fast 不符，已改为断言「首个错误含字段路径」。TC-S-01 首版未识别 IIFE 前的防御性分号，已修正。

以上问题已通过 `team_hub_send` 反馈 lead / architect，不自行修改他人文件。

---

## 7. 准入 / 退出标准

- **进入 L1 执行**：`src/domain/**`、`src/engine/**` 落盘且导出可被 `pick()` 命中。
- **进入 L2/L3**：`docs/contracts.md` v1.0 已定稿（已满足）；backend 暴露 `GameService` 接口、frontend 交付组件。
- **MVP 验收退出**：L1 全绿；L2 工具/UI 同一性通过；L4 示例剧本两路径各跑通、末态一致；Client 静态检查通过；Q-01/Q-02 已对齐。

---

## 8. 交付物清单

| 文件 | 状态 |
|---|---|
| `test/TEST_PLAN.md` | 本文 v1.3（对齐契约 v1.1 + v0.2 面板 + v0.2.1 回归） |
| `test/helpers.mjs` | 模块加载 + 选择导出 + 冻结 + 扫描等基础设施 |
| `test/fixtures/demo-game.mjs` | 契约 §13 示例剧本 + §3 初始化 state 工厂 |
| `test/dice.test.mjs` | TC-D-01~07 |
| `test/condition.test.mjs` | TC-C-01~09 |
| `test/validate.test.mjs` | TC-V-00~08 |
| `test/reduce.test.mjs` | TC-R-01~06 |
| `test/e2e.test.mjs` | TC-E-01~08 |
| `test/host.test.mjs` | TC-H-01~05（L2 同一性；backend 已扩至 8 项） |
| `test/projection.test.mjs` | TC-P-01~08（L4 投影重放 + v0.2.1 command/run/done） |
| `test/commands.test.mjs` | TC-CMD-01~04（v0.2.1 Host 命令真实性回归，严格 fake ctx） |
| `test/client-static.test.mjs` | TC-S-01~05（含 v0.2 面板静态检查） |
| `test/client-runtime.test.mjs` | TC-CR-01~17（含 v0.2 面板 + v0.2.1 sessionId/返回值回归） |

> 当前实测：**76 pass / 5 skip / 0 fail**。backend 的 v0.2.1 Host 修复（裸命令名 / rawInput 解析 / CommandResult 返回 / command/run 折叠）已落盘并真跑通过（TC-CMD-01~04、TC-P-06~08 全绿）。5 项 skip 为 TC-CR-13~17，门控在 frontend 修复 client.js（去掉 `ctx.get('currentSessionId')`、inject 加 sessions、正确识别 execute 的 undefined / kind:error 返回值）后自动启用。契约 v1.1 四项澄清与 §14 九条要点均已复核，引用仍准确。
