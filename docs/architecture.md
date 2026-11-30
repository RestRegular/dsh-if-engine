# dsh-if-engine 架构设计（v0.4 · lead 裁决已落 + v0.2.0 专用面板 + v0.2.1 热修命令 API 更正）

> 状态：架构定稿。六项开放问题已由 lead 逐条裁决（见 §8），核心裁决 D1/D2/D3 与包名 V-001 已登记口径库并用带版本标记钉在本文件对应段落。
> 本文所有「需实测确认」项均因当前会话无 `cordis_inspect_*` 工具而无法验证，落地前由 backend/frontend 用 inspection 或包源码确认；lead 裁决 Q6 不强制 inspection 环境，保留降级路径即可，不阻塞开发。
> 依据：`dsh-doc` skill 的 `plugin-development.md` / `host-plugin.md` / `ui-plugin.md` / `practices.md` / `user-actions.md` / `configuration.md` / `tool-design.md`，以及模板 `templates/decoration/`。
> 项目定位来源：记忆 `25be370a`（dsh-if-engine 是把 DSH 变成文字游戏平台的插件项目，当前仅占位）。

---

## 0. 一句话定位

dsh-if-engine 是一个 **DSH bundle 插件**：把 DSH 的会话变成可玩的文字游戏——用户提供/加载一部「游戏剧本」（场景图 + 角色 + 物品 + 规则），通过对话与按钮驱动剧情；插件负责状态推演、条件判定、骰子判定与叙事呈现。

设计基调：**Host 持有权威状态并把推演做成纯函数，Client 只做呈现与输入；一次操作，两条调用路径（Agent 工具 / UI 按钮），同一套 Host 服务方法。**

---

## 1. 设计约束（来自 DSH 机制，不可违背）

| # | 约束 | 出处 | 对设计的含义 |
|---|---|---|---|
| C1 | 会话日志是唯一事实源；fork/resume/replay 都从日志派生 | practices §1 | 游戏状态必须能从已提交的事件重放出来，不能只存在内存 |
| C2 | 不要用新 `type` 追加会话事件；`appendPluginRecord()` 保留给实验包 | practices §21 | 玩家动作走 **Agent 工具调用**（`tools/execute` 等既有事件），不造 `game/action` 事件 |
| C3 | 注册即用 `ctx.effect`/`ctx.on` 拥有，返回清理函数 | practices §2、host-plugin §65 | 所有服务、工具、slot 注册都挂在自己的 effect 上 |
| C4 | 扩展点用刚够用的最弱机制 | practices §4 | 优先提供工具 + 纯服务；不劫持 `system-prompt/assemble`，不乱改 waterfall |
| C5 | Client bundle 被拼进同一 `<script>` 批次，顶层 `const/let` 共享全局词法作用域 | 记忆 `7266ccbd` | `client.js` **整个文件必须包进 IIFE**，避免与其他插件顶层标识符冲突 |
| C6 | UI 是 React 组件放进 slot；不要 iframe、不要写 `document.body` | ui-plugin、practices §33/§36 | 用 `ctx.slots.inject/register`，继承主题 token 与 Client locale |
| C7 | 不要 `require('@deepseek-ai/dsh-client-ui-primitives')` 等 Client 包 | practices §35 | 自行实现控件（参照宿主组件 markup/CSS，class 加本插件前缀） |
| C8 | 一次操作两条调用路径共用同一 Host 服务方法 | user-actions | UI 按钮通过 session command 调 Host；Agent 工具调同一个方法 |
| C9 | 用户信息写入用 config editor / credentials，不改 profile 的 `cordis.patch.yml` | configuration | 可调参数进 `Config` schema；本插件 MVP 不需要凭据 |
| C10 | 每个 `plugin_manager` 操作、profile 写都需要审批；发布按流程 | dsh-doc | 本文只做设计；安装/发布由 lead 另行派活 |

---

## 2. 插件形态与技术栈选型

### 2.1 形态：单 bundle、双半体（Host + Client）

```
dsh-if-engine (bundle)
├── Host 半体 index.js     → 权威游戏状态、规则引擎、Agent 工具、Config、持久化
└── Client 半体 client.js  → 叙事/选择/角色卡/物品栏 UI，状态来自 Host projection
```

**决策 D1：一个 bundle 同时包含 Host 与 Client 两半，而不是拆成两个包。**
理由：二者共享同一份领域模型与数据契约，拆包会引入版本对齐成本；DSH 的 bundle 天然支持 `dsh.bundle.patch` + `dsh.client` 双声明。
<!-- canon:D-001@r1 -->

### 2.2 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 包格式 | ESM，`"type": "module"` | DSH bundle 标准，`index.js` 导出 `apply(ctx, config)` |
| Host 实现 | 纯 ESM，无构建步骤 | 依赖只有 DSH 注入的 service；不引入运行时 npm 依赖 |
| Client 实现 | React（来自浏览器 module table，`require('react')`），`window.__ModuleLoader__.load({...})` 注册 lazy factory | 禁止自带 React/CDN/UMD；非基线依赖需在 `dsh.client.external` 声明 |
| Client 包裹 | **整个 client.js 包进 IIFE**（C5） | 硬约束 |
| 状态推演 | TypeScript 风格的纯函数契约，运行时用 JS 实现 | 类型契约写在 `docs/contracts.md`，MVP 不引入编译链 |
| 持久化 | 会话投影（sessionProjection）为主；跨会话存档用 storage service（P1，需 inspection 定位） | 见 §5.5 |
| 随机数 | 状态内携带种子的确定性 PRNG（xorshift32） | 保证重放一致，见 §5.6 |
| 本地化 | `locale/en.json` + `locale/zh.json`，走 Client locale service | 标题/描述/UI 文案都进 locale |
| 图标/详情 | `icon.svg` + `docs/DETAIL.md`，`exports`/`files` 完整列出 | 见 host-plugin 展示清单 |
| 打包/发布 | pnpm + npm publish + GitHub（按全局流程规则） | 包名见 §8 Q1（已裁决） |

### 2.3 不做什么（明确边界）

- 不做独立后端/数据库服务；状态在 DSH 会话内闭环。
- 不做自建路由页面或 iframe；UI 全部在 DSH slot 内。
- 不做通用规则引擎 DSL 的完整编译器；MVP 用结构化 JSON 规则（AST），不是图灵完备脚本语言。
- 不写具体业务代码（本 Agent 职责边界）；本文只给契约与模块边界。

---

## 3. 目录结构与模块划分

```
dsh-if-engine/
├── package.json                  # bundle 声明：dsh.bundle.patch + dsh.client
├── cordis.patch.yml              # insert 插件行；config 放这里
├── index.js                      # Host apply(ctx, config)：装配服务/工具/投影/config
├── client.js                     # Client factory（IIFE 包裹）：装配 React UI 到 slot
├── locale/
│   ├── en.json                   # meta.title/description + UI 文案
│   └── zh.json
├── docs/
│   ├── architecture.md           # 本文
│   ├── contracts.md              # 数据契约详细定义（由本文 §5 展开）
│   ├── DETAIL.md                 # 插件详情页
│   └── preview.svg
├── icon.svg
├── src/                          # 纯逻辑模块（无 DSH 依赖，可被 Host 直接 import）
│   ├── domain/
│   │   ├── scene.js              # 场景模型与场景图
│   │   ├── character.js          # 角色、属性、背包
│   │   ├── item.js               # 物品与容器
│   │   ├── condition.js          # 条件 AST 求值器
│   │   ├── dice.js               # 骰子判定与种子 PRNG
│   │   └── state.js              # GameState 结构与不可变更新
│   ├── engine/
│   │   ├── reduce.js             # 纯函数：reduce(state, action) -> {state, events}
│   │   ├── resolve-choice.js     # 选择解析：条件过滤 + 骰子 + 效果
│   │   └── validate.js           # 剧本/动作校验
│   ├── host/
│   │   ├── service.js            # GameService：权威状态、命令入口
│   │   ├── projection.js         # sessionProjection 定义（stateVersion）
│   │   ├── tools.js              # Agent 工具注册
│   │   └── commands.js           # Client 可调用的 session command 注册
│   └── client/
│       ├── components/           # SceneView / ChoiceList / CharSheet / Inventory / DiceResult
│       └── views/                # ChatRow 渲染器、GamePanel 渲染器
└── test/                         # 纯逻辑单测（reduce/condition/dice），QA 接手
```

**模块边界原则**

- `src/domain/**` 与 `src/engine/**` 是**纯函数层**：无 `ctx`、无 DSH import、无副作用。可独立单测、可重放。
- `src/host/**` 是**适配层**：把纯引擎接到 DSH 的 service/tool/projection/command 机制上。
- `src/client/**` 是**呈现层**：只消费 Host 投影出的只读视图，本地只保留 UI 临时状态（展开/折叠、输入框内容）。
- 依赖方向单向：`client → host 投影视图 → engine → domain`。禁止反向依赖。

---

## 4. 文字游戏核心组件抽象

### 4.1 领域模型总览

```mermaid
classDiagram
    class GameDefinition {
      +id: string
      +title: string
      +startSceneId: string
      +scenes: Record~string, Scene~
      +characters: Record~string, Character~
      +items: Record~string, Item~
      +rules: Rule[]
    }
    class Scene {
      +id: string
      +title: string
      +description: string
      +choices: Choice[]
      +onEnter: Effect[]
      +tags: string[]
    }
    class Choice {
      +id: string
      +label: string
      +toSceneId: string?
      +when: Condition?
      +check: DiceCheck?
      +effects: Effect[]
    }
    class Character {
      +id: string
      +name: string
      +isPlayer: boolean
      +attributes: Record~string, number~
      +inventory: string[]
      +flags: string[]
      +relationships: Record~string, number~
    }
    class Item {
      +id: string
      +name: string
      +description: string
      +properties: Record~string, any~
      +portable: boolean
      +containerOf: string[]
    }
    class Condition {
      +kind: 'all'|'any'|'not'|'cmp'|'hasItem'|'hasFlag'|'dicePassed'
    }
    class Effect {
      +kind: 'setFlag'|'adjustAttr'|'moveItem'|'gotoScene'|'narrate'|'endGame'
    }
    class DiceCheck {
      +dice: string
      +modifierAttr: string?
      +difficulty: number
      +onSuccess: Effect[]
      +onFailure: Effect[]
    }
    GameDefinition "1" *-- "many" Scene
    GameDefinition "1" *-- "many" Character
    GameDefinition "1" *-- "many" Item
    Scene "1" *-- "many" Choice
    Choice "1" *-- "0..1" DiceCheck
    Choice "1" *-- "0..1" Condition
    Choice "1" *-- "many" Effect
```

### 4.2 五个核心组件的定义与职责

| 组件 | 抽象 | 职责 | 与其他组件的关系 |
|---|---|---|---|
| **场景 Scene** | 场景图节点 | 提供叙事上下文与可选动作集合；`onEnter` 在进入时结算 | 通过 `Choice.toSceneId` 连成图；可引用物品/角色 ID |
| **角色 Character** | 属性包 + 背包 + 标记 | 玩家与 NPC 的状态载体；属性是条件判定与骰子修正的输入 | 属性被 Condition/DiceCheck 读取；背包由 Item 填充 |
| **物品 Item** | 带属性的实体 + 容器 | 被获取/使用/转移/消耗；可嵌套容器 | 通过 Effect.moveItem 在角色背包与场景间流动；hasItem 条件读取 |
| **条件分支 Condition** | 结构化谓词 AST | 决定某选择是否可见/可用、某规则是否触发 | 读取 Character 属性、flags、背包、骰子结果；不产生副作用 |
| **骰子判定 DiceCheck** | 带修正与难度的随机检定 | 在结果不确定时产生可重放的随机结果，并分流到成功/失败效果 | 消费属性修正；产出 `dicePassed` 事实供后续条件读取 |

**关键裁决 D2：条件分支用「谓词 AST」而不是内嵌 JS 脚本。**
理由：(1) 可校验、可序列化、可安全来自外部剧本；(2) 纯函数易测、易重放；(3) 避免任意代码执行。代价是表达力有限——复杂逻辑通过组合 `all/any/not` 与多个规则实现。若后续确实需要脚本，作为 P2 的「自定义判定插件点」而不是内置。
<!-- canon:D-002@r1 -->

### 4.3 它们如何组合成一部游戏

```
GameDefinition（剧本）
   └─ startSceneId 指向入口场景
       └─ 玩家从当前 Scene 的 choices 中挑一个（或输入自由文本，由 Agent 映射成 choice）
           ├─ 求值 choice.when（条件分支）→ 不满足则不可选
           ├─ 若 choice.check 存在 → 掷骰（种子来自 GameState）→ 得到 pass/fail
           ├─ 按 pass/fail 应用 effects：
           │    ├─ gotoScene       → 切换场景（触发新场景 onEnter）
           │    ├─ adjustAttr      → 改角色属性
           │    ├─ setFlag         → 置标记
           │    ├─ moveItem        → 物品在场景/角色间转移
           │    └─ narrate         → 产出叙事文本（进 Chat row）
           └─ 产出新 GameState + 叙事事件 → 投影到 Client；同时作为工具结果写回会话日志
```

**执行流水线（纯函数 `reduce`）**

```
reduce(state, action) -> { state: newState, events: NarrativeEvent[] }
  1. validate(action)          动作合法性
  2. matchChoice(state, action) 找到目标 Choice
  3. evaluate(when, state)      条件过滤
  4. roll(check, state.rng)     骰子判定（返回新 rng）
  5. applyEffects(...)         不可变更新状态
  6. emit(events)              叙事/UI 事件
```

确定性要求：同样的 `(state, action)` 必须得到同样的 `(newState, events)`。RNG 种子在 state 内推进（§5.6），因此可从会话日志完整重放。

### 4.4 组合示例（伪剧本，说明契约如何串起来）

```json
{
  "id": "demo-dungeon",
  "startSceneId": "hall",
  "characters": { "hero": { "name": "冒险者", "isPlayer": true,
                            "attributes": { "str": 10, "luck": 3 },
                            "inventory": ["torch"], "flags": [] } },
  "items": { "torch": { "name": "火把", "portable": true, "properties": { "light": 1 } } },
  "scenes": {
    "hall": {
      "title": "大厅",
      "description": "火把映着斑驳的石壁。",
      "choices": [{
        "id": "open-door", "label": "推开沉重的门",
        "when": { "kind": "hasItem", "itemId": "torch" },
        "check": { "dice": "1d20", "modifierAttr": "str", "difficulty": 12,
                   "onSuccess": [{ "kind": "gotoScene", "sceneId": "vault" }],
                   "onFailure": [{ "kind": "narrate", "text": "门纹丝不动。" }] }
      }]
    },
    "vault": { "title": "密室", "description": "金币的香气扑面而来。", "choices": [] }
  }
}
```

---

## 5. 关键数据契约与接口定义

> 完整版落到 `docs/contracts.md`；此处给出骨架与裁决点。所有 ID 用字符串，状态更新用不可变结构。

### 5.1 GameState（运行时）

```ts
interface GameState {
  version: number;              // stateVersion，契约变化时 bump
  definitionId: string;         // 指向 GameDefinition
  sceneId: string;              // 当前场景
  characters: Record<string, CharacterState>;
  sceneItems: Record<string, string[]>;   // sceneId -> itemId[]
  flags: string[];              // 全局标记
  rng: number;                  // 当前 PRNG 状态（uint32）
  turn: number;                 // 动作计数
  status: 'playing' | 'ended';
  lastCheck?: DiceResult;       // 供 UI 展示与 dicePassed 条件读取
}
```

### 5.2 Condition AST（谓词）

```ts
type Condition =
  | { kind: 'all'; of: Condition[] }
  | { kind: 'any'; of: Condition[] }
  | { kind: 'not'; of: Condition }
  | { kind: 'cmp'; left: AttrRef; op: 'eq'|'ne'|'gt'|'gte'|'lt'|'lte'; right: number|string }
  | { kind: 'hasItem'; characterId?: string; itemId: string }
  | { kind: 'hasFlag'; flag: string }
  | { kind: 'dicePassed' };     // 引用 lastCheck

type AttrRef = { characterId: string; attr: string };
```

### 5.3 Effect AST（状态变更）

```ts
type Effect =
  | { kind: 'setFlag'; flag: string; value?: boolean }
  | { kind: 'adjustAttr'; characterId: string; attr: string; delta: number }
  | { kind: 'moveItem'; itemId: string; from: string; to: string }  // from/to 为 'scene:<id>' 或 'char:<id>'
  | { kind: 'gotoScene'; sceneId: string }
  | { kind: 'narrate'; text: string }
  | { kind: 'endGame'; outcome?: string };
```

### 5.4 Action（玩家意图）

```ts
type Action =
  | { type: 'START'; definition: GameDefinition }
  | { type: 'CHOOSE'; choiceId: string }
  | { type: 'ROLL'; check: DiceCheck }          // 自由检定，可选
  | { type: 'LOAD'; state: GameState }         // 存档载入
  | { type: 'RESET' };
```

### 5.5 Host 服务接口（权威入口，一条操作两条路径）

```ts
interface GameService {
  start(definition: GameDefinition): Result<GameStateView>;
  choose(choiceId: string): Result<GameStateView>;   // UI 与工具共用
  status(): Result<GameStateView>;
  save?(): Result<SaveRef>;                          // P1
  load?(ref: SaveRef): Result<GameStateView>;        // P1
}
```

- **Agent 路径**：`tools.js` 注册 `game_start` / `game_choose` / `game_status` / `game_roll` 工具，参数与上面方法一致；工具结果返回**有界**视图（当前场景描述 + 选项 ID/标签 + 骰子结果 + 简短状态），不 dump 整个 JSON（tool-design：bounded output）。
- **UI 路径**：`commands.js` 注册 session command，Client 通过 `ctx.remote.commands.execute(sessionId, line, attachments)`（入口已实测确认，见 R2）调用同一个 `GameService.choose()`，展示返回的失败原因。命令注册名无点号前缀（`game_start` 等）、handler 从 `invocation.rawInput` 解析、返回 `CommandResult`；详见 contracts.md §8。
- **投影**：`projection.js` 定义 `sessionProjection`，`apply(state, event)` 纯同步折叠 tool-call 事件得到 `GameState`；`stateVersion` bump 触发缓存失效。Client 通过 Host 投影上的 `wire.view` 拿已算好的只读视图（practices §38），**Client 不自行折叠事件**。

### 5.6 确定性 RNG

权威游戏状态以会话日志投影重放加状态内确定性 RNG（xorshift32）为唯一事实源，纯函数层禁止调用 Math.random 与 Date.now（lead 裁决 Q3 采纳）。
<!-- canon:D-003@r1 -->

- `nextRandom(state.rng) -> [value01, newRng]`，xorshift32。
- 每次骰子把 `(dice, modifier, difficulty, roll, total, pass)` 写入 `lastCheck` 并随工具结果进入会话日志。
- 禁止在纯函数层调用 `Math.random()` / `Date.now()`。

### 5.7 Client 契约

**v0.2.0 需求变更（panel 追加）：专用游戏界面成为主路径，推翻裁决 Q2 的 Chat row 降级。**

- **专用面板（主，v0.2.0 起）**：复用 dsh-team-hub 已实测的四 slot 模式——`sidebar.right.pane.tab` + `sidebar.right.pane.tab.title` + `main` + `sidebar.panellist`。slot 注册样例见 `~/.dsh/profiles/desktop/node_modules/@restregular/dsh-team-hub/client.js:3214-3225`；同一组件在侧栏真实渲染的可用性已由记忆 `864c5446` 验证（侧栏与主面板共享同一组件与数据，compact 模式缩小默认 zoom 与控件）。游戏面板承载场景叙事、选项按钮、角色卡、背包与骰子结果。
- **Chat row（辅，保留）**：`ctx.uiConversation.events.register()` 注册 `kind: 'if-narrative'`，view 放 `conversation.chat.node` slot；承载叙事文本与骰子结果，作为会话内的轻量补充，不再是唯一落地。
- 组件：`SceneView`（标题+描述）、`ChoiceList`（按钮，禁用态由条件求值结果决定）、`CharSheet`、`Inventory`、`DiceResult`；同一套组件在专用面板与 Chat row 中复用。
- 所有可见文案走 Client locale service；样式只用 `--dsw-alias-*` token。
- UI 操作与工具调用仍共用同一 `GameService` 方法（H6 不变）；UI 按钮经 `ctx.remote.commands.execute()` 调 Host（入口已实测确认，R2 已解决）。sessionId 取法：session scope 用 `props.sessionId`，root scope（`main`）用 `useSessions(... retainedBy.mainView ...)`；禁止使用不存在的 `ctx.get('currentSessionId')`。详见 contracts.md §11。

### 5.8 剧本格式与校验

- 剧本 = `GameDefinition` JSON；MVP 内置 1 个示例剧本作为 `assets/examples/`。
- `validate.js` 校验：ID 唯一、`startSceneId` 存在、所有 `toSceneId`/`itemId`/`characterId` 可解析、Condition/Effect kind 合法。校验失败在 `start` 时返回明确错误。

---

## 6. 技术风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| R1：Client slot 不确定 | ~~UI 无处落地~~ **已解决** | slot 路径已由 dsh-team-hub 实测确认：`sidebar.right.pane.tab` + `.tab.title` + `main` + `sidebar.panellist`（记忆 864c5446，client.js:3214-3225）。v0.2.0 起以专用面板为主、Chat row 为辅；不再需要降级探测 |
| R2：`ctx.remote.commands.execute()` 入口未确认 | ~~UI 按钮打不通 Host~~ **已解决** | 入口已实测确认：`execute(sessionId, line, attachments)` 三业务参数 + `inject` 写 `remote` 与 `remote.commands`（证据 dsh-client-ui-plan/src/client/index.ts:119-125）。配套更正：命令名无点号、handler 读 rawInput、返回 CommandResult、投影折叠 command/run、sessionId 正确取法，详见 contracts.md §8/§9/§11 |
| R3：状态重放与 fork/resume 冲突 | 状态错乱 | 纯 reduce + 状态内 RNG；所有状态变更只经 tool-call 事件；`stateVersion` 治理兼容性；投影必须从头完整重放（禁止中间 checkpoint 恢复 CHOOSE/ROLL），见 contracts.md §9 |
| R8：全局 definitions Map 串定义 | 多会话/多剧本并存时定义错乱 | MVP 限内置单剧本 + 从头重放自洽（lead 裁决不阻塞）；P1 必办：state 携带不可变 definition 引用、去掉全局 Map，见 contracts.md §9 |
| R4：条件/效果 AST 表达力不足 | 复杂剧本写不出 | MVP 接受；P2 加「自定义判定插件点」，不内置脚本执行 |
| R5：顶层标识符冲突 | Client 加载崩溃 | C5 硬约束：client.js 全文件 IIFE |
| R6：AI 自由输入与结构化 choice 的映射 | 玩家输入无法对应选项 | MVP 以按钮/工具参数选择为主；自由文本由 Agent 侧提示词映射（不写进本插件核心） |
| R7：外部剧本安全 | 恶意剧本 | 只接受 JSON AST，无代码执行；validate 全量校验 |

---

## 7. 分期开发建议

### MVP（P0）— 证明闭环，先能玩一局

1. bundle 脚手架：package.json / cordis.patch.yml / index.js / client.js（IIFE）/ locale / icon / DETAIL。
2. domain + engine 纯逻辑：GameState、Scene/Character/Item、Condition AST、DiceCheck、reduce。
3. Host：`GameService.start/choose/status` + `game_start/game_choose/game_status` 工具 + sessionProjection。
4. Client：SceneView + ChoiceList + DiceResult 作为 Chat row；必要最小样式。
5. 内置 1 个示例剧本；纯逻辑单测覆盖 reduce/condition/dice。
6. 安装验证：在 DSH 里跑通「开始 → 选择 → 掷骰 → 切换场景 → 结束」。

**MVP 范围外**：跨会话存档、NPC 主动行为、地图可视化、多剧本管理、脚本判定、美术资源。

### P1 — 体验与留存

- 跨会话存档/读档（storage service，需 inspection 定位）。
- GamePanel 专用 slot（角色卡 + 背包 + 场景图可视化）。
- 更多骰子规则（优势/劣势、成功率展示）、条件组合增强。
- 剧本管理 UI（加载/切换内置剧本）。

### P2 — 生态

- 剧本作者工具链与 schema 文档、校验器独立发布。
- 自定义判定插件点（安全的扩展机制）。
- 事件/成就系统、多玩家协作。

---

## 8. lead 裁决记录（v0.2 · 已定案）

| # | 议题 | 裁决 |
|---|---|---|
| Q1 | npm scope / 包名 | `@restregular/dsh-if-engine`（依据本机既定 npm 账号，凭据走 devcred 的 npm-agent-use） |
| Q2 | Client 落地 slot | ~~接受「Chat row 为主、panel 待实测」的 MVP 降级~~ **v0.2.0 已推翻**：panel 追加专用游戏界面需求，改用 dsh-team-hub 四 slot 模式，专用面板为主、Chat row 为辅；R1 已解决 |
| Q3 | 权威状态存储 | 采纳「会话投影重放 + 状态内 RNG」为唯一事实源；纯函数层禁 `Math.random`/`Date.now`（硬约束） |
| Q4 | 玩家动作驱动 | MVP 只做工具调用 + 按钮；自由文本映射不在核心实现，仅作 Agent 提示词侧可选约定（R6 维持） |
| Q5 | 剧本来源 | MVP 只内置 1 个示例剧本；导入 JSON 推到 P1 |
| Q6 | inspection 授权 | 不强制配 `cordis_inspect_*` 环境；保留降级路径，确需探测可用轻量 probe，不阻塞开发 |

包名裁决（Q1）：
<!-- canon:V-001@r1 -->

---

_文档结束。契约已细化到 `docs/contracts.md`，backend/frontend/qa 以其为权威实现依据。_
