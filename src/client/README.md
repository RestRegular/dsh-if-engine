# Client 半体实现说明

本目录是 dsh-if-engine 的 Client 呈现层。按 `docs/contracts.md` v1.2 实现：

- `client.js`（根目录）是实际被 DSH 加载的唯一 Client 入口，整个文件包在 IIFE 中（H4）。React 从浏览器 module table `require('react')` 取得；用 `window.__ModuleLoader__.load({ id, factory })` 注册 lazy factory。
- 本目录保存与 Client 呈现相关的纯逻辑/说明源码，便于 QA 与后端对照；`client.js` 里的 helper（`narrativeOf` / `toolNameOf` / `callIdOf` / `fmt` / `gameOf` / `commandError`）就是这些逻辑的运行时形态，避免浏览器端再引入 chunk 依赖（Client module table 的 `require('./chunk')` 只有构建后才可解析）。

## 落地形态

### v0.1.0 — Chat row（保留共存）

1. `ctx.uiConversation.events.register` 注册 `kind: 'if-narrative'`，`target: 'chat'`；匹配 `game_start` / `game_choose` / `game_roll` / `game_status` 的 `tool/call`（start）与 `tool/result`（update），`buildViewNode` 产出 `conversation.chat.node` 的自定义 kind。没有新增会话事件 type（H7）。
2. slot：`ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({ name, key: 'if-narrative', locale }))`。

### v0.2.0 — 专用游戏面板（主路径）

四个 slot（key/id 唯一为 `dsh-if-engine.game`）：

- `sidebar.right.pane.tab`（session-scoped，右侧栏真实面板）
- `sidebar.right.pane.tab.title`
- `main`（root-scoped，中央专用界面）
- `sidebar.panellist`（左侧栏入口图标）

面板组件 `GamePanel` 分区：标题 + 回合数、场景标题/描述、骰子结果、角色属性/背包网格、终局 outcome。比 Chat row 更丰富。`CompactPanel` 在侧栏复用同一渲染器。

**开始按钮约定**（供 QA）：无投影（`useProjection('ifGame')` 返回 `null`/`undefined`）时显示，带 `data-action="start"`，文案 `panel.start` / `panel.starting`，点击调 `/game_start`。有投影且 `status === 'playing'` 显示选项；`status === 'ended'` 显示 outcome 且无选项按钮。

### 共用约束

- 数据：`useProjection('ifGame')` 的 `GameStateView`（H5，Client 不折叠事件）。
- 组件：`SceneView` / `ChoiceList`（按钮 disabled 读 `choices[].enabled`，禁用时无 `onClick`）/ `DiceResult` / `StartButton` / `CharSection`；class 统一 `dsh-if-` 前缀，样式用 `--dsw-alias-*` token（H8）。
- 按钮：`ctx.remote.commands.execute(sessionId, '/game_choose ' + id, [])` 与 `/game_start`，调 Host 同一 `GameService` 方法（H6）。

## 待实测 TODO（无 `cordis_inspect_*`，按裁决 Q6 降级）

- `ctx.remote.commands.execute()` 的精确参数/命令名与 sessionId 来源：按 host 插件 `dsh-client-ui-plan` 的 `ctx.remote.commands.execute(sessionId, '/plan off', [])` 推断；需 inspection 复核。
- session-scoped 渲染器标准 props 的 `sessionId` / `useProjection('ifGame')` 是否按预期注入：按 `dsh-client-ui-tool` 的 BashRow / AskQuestionRow 推断。
- `main` 为 root-scoped slot，其 sessionId 走 `ctx.get('currentSessionId')` fallback；真实注入路径需 inspection 复核。

## 口径

npm 包名 `@restregular/dsh-if-engine`（canon V-001）；单 bundle 双半体（D-001）；权威状态投影重放（D-003）。
