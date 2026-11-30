# Client 半体实现说明

本目录是 dsh-if-engine 的 Client 呈现层。按 `docs/contracts.md` 实现 MVP/P0：

- `client.js`（根目录）是实际被 DSH 加载的唯一 Client 入口，整个文件包在 IIFE 中（H4）。React 从浏览器 module table `require('react')` 取得；用 `window.__ModuleLoader__.load({ id, factory })` 注册 lazy factory。
- 本目录保存与 Client 呈现相关的纯逻辑/说明源码，便于 QA 与后端对照；`client.js` 里的 helper（`narrativeOf` / `toolNameOf` / `callIdOf` / `fmt` / `gameOf`）就是这些逻辑的运行时形态，避免浏览器端再引入 chunk 依赖（Client module table 的 `require('./chunk')` 只有构建后才可解析）。

## 落地形态（与契约 §11 对应）

1. **Chat row**：`ctx.uiConversation.events.register` 注册 `kind: 'if-narrative'`，`target: 'chat'`；匹配 `game_start` / `game_choose` / `game_roll` / `game_status` 的 `tool/call`（start）与 `tool/result`（update），`buildViewNode` 产出 `conversation.chat.node` 的自定义 kind。没有新增会话事件 type（H7）。
2. **slot**：`ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({ name, key: 'if-narrative', locale }))` 渲染器只消费 Host 投影 `useProjection('ifGame')` 的 `GameStateView`（H5）。
3. **组件**：`SceneView`（标题+描述）、`ChoiceList`（按钮，disabled 来自 `choices[].enabled`）、`DiceResult`（`lastCheck`），最小可用样式由 `dsh-if-` class + `--dsw-alias-*` token 提供（H8）。
4. **按钮**：通过 `ctx.remote.commands.execute(sessionId, '/game_choose ' + choiceId, [])` 调 Host `GameService.choose()`，与 Agent 工具 `game_choose` 共用同一方法（H6）。

## 待实测 TODO（无 `cordis_inspect_*`，按裁决 Q6 降级）

- `ctx.remote.commands.execute()` 的精确参数/命令名与 sessionId 来源：按 host 插件 `dsh-client-ui-plan` 的 `ctx.remote.commands.execute(sessionId, '/plan off', [])` 推断；需 inspection 复核。
- session-scoped 渲染器标准 props 的 `sessionId` / `useProjection('ifGame')` 是否按预期注入：按 `dsh-client-ui-tool` 的 BashRow / AskQuestionRow 推断。
- 专用 GamePanel slot 不在 MVP 范围；P1 再实测 `Slots.listSubTree`。

## 口径

npm 包名 `@restregular/dsh-if-engine`（canon V-001）；单 bundle 双半体（D-001）；权威状态投影重放（D-003）。
