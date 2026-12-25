# Pi Extensions

面向 [Pi coding agent](https://pi.dev) 的 Extensions、Skills、Prompt Templates 和 Themes 集合。

## 当前状态

仓库目前是一个可扩展的 Pi package 骨架。当前运行环境无法读取 GitHub 远端的提交或文件树：公开页面、Raw、codeload 和 Git smart protocol 均未返回可用内容，但这也可能是仓库尚未创建、没有提交，或仓库为 private 且当前环境没有认证权限，不能据此判断远端为空。因此这里提供的是基于 Pi 官方约定的初始目录，不声称是对远端已有实现的复制。

## 目录

| 路径 | 用途 |
| --- | --- |
| `extensions/` | TypeScript/JavaScript extensions，默认导出 Extension factory |
| `skills/` | `SKILL.md` 及其 references、scripts、assets |
| `prompts/` | 可复用的 Prompt Templates |
| `themes/` | Pi theme JSON 文件 |
| `docs/` | 架构和开发文档 |
| `scripts/` | package 结构校验脚本 |
| `AGENTS.md` | AI coding agent 和贡献者的仓库规则 |

## 开发

环境要求：Node.js 22 或更高版本，Pi 1.2.0 或更高版本。

```bash
npm install
npm run check
npm run validate
npm test
```

`package.json` 中的 `pi` 字段会把四类资源暴露给 Pi。开发单个 extension 时，可以直接运行：

```bash
pi --extension ./extensions/example.ts
```

安装为 Pi package 前，请先审查 Extension 的系统权限、文件写入、命令执行和网络访问行为。

## 添加资源

- Extension：新增 `extensions/<name>.ts`，默认导出 `ExtensionAPI` factory。
- Skill：新增 `skills/<name>/SKILL.md`，包含合法 frontmatter。
- Prompt：新增 `prompts/<name>.md`。
- Theme：新增 `themes/<name>.json`。

命名使用小写 kebab-case；运行时依赖放在 `dependencies`，Pi core 依赖放在 `peerDependencies`。完整规则见 [`AGENTS.md`](AGENTS.md) 和 [`docs/development.md`](docs/development.md)。

## 工具曝光与上下文成本

Pi 每个请求都会带上所有已声明工具的 JSON Schema。低频但 schema 较大的工具（`generate_image`、`generate_video`、`image_job_status`、`media_usage`、`media_models`、`timer_schedule`、`timer_cancel`、`timer_list`、`listary_search`、`ask_user_question`、`get_user_answer`、`wait_user_answer`）以 `exposure: "deferred"` 注册：schema 不进请求，模型先用 `tool_search` 搜索，匹配到的工具在下一个请求才会声明。图片保留窗口工具 `image_pager_set_keep` 也按相同方式加载。

`extensions/lib/tool-exposure.ts` 的 `deferTools(pi, [...])` 依赖 Pi 1.2.0 起由 `pi.getAllTools()` 暴露的 `reachesTools` 元数据，并会在 `session_start` 时确保 `tool_search` 处于激活状态，因此无需额外配置即可生效；`deferred` 工具同时仍可被 `codemode` 脚本直接调用。若当前会话里没有任何可搜索工具（例如显式 `--tools` 允许清单排除了 `tool_search`），则改为激活这些工具本身，避免它们变成不可达。

模型并不知道被推迟工具的精确名字，建议在机器的 `AGENTS.md` 里列一份简短目录，提示用 `tool_search` 按名字加载。回归用例见 `scripts/test-tool-exposure.mjs`。

## Listary：本机文件搜索

`extensions/listary.ts` 注册 `listary_search`，让 agent 通过 Listary Local HTTP API 按名称/路径查找本机文件和目录，支持目录、类型、扩展名过滤与分页。需在同一主机启动 Listary 并启用其本地 API（`127.0.0.1:38431`，默认关闭）。

```bash
pi --extension ./extensions/listary.ts
```

工具只搜索位置，不读取或修改文件；源码内容搜索仍使用 `rg`，读取已选中文件使用 `read`。固定 loopback 目标，10 秒总超时，支持取消，无额外服务进程、启动探测、自动重试或全盘扫描降级。查询和返回的文件路径/元数据会进入 agent 上下文，使用私密目录前应考虑模型与会话记录的数据暴露。参数、分页、限制、安全影响和验证步骤详见 [`docs/listary-extension.md`](docs/listary-extension.md)。

## Voice：语音输入适配

`extensions/voice.ts` 默认关闭，通过 `/voice on` 启用 LLM 发音、单次收音和音色目录工具，通过 `/voice live on`（或 F2）单独开启持续语音输入。默认转写追加到草稿等待 Enter；`/voice stop` 取消现有工作但保留开关，`/voice off` 同时禁用后续调用。

**已知风险（本次按用户决定暂不修复）**：`voice_speak` 当前仍向 TtsGateway 发送 `concurrency: "preempt"`，取消时调用全局停播；网关缺少任务级取消和扬声器物理播放完成确认，可能打断其他终端或在尚未播完时恢复收音。不要将其视为多客户端安全。Live 为分段输入，并非无缝音频流。扩展会访问配置的网关并写入 `~/.pi/agent/voice.json`，录音及云端 ASR 风险取决于后端配置。详见 [已知问题](docs/known-issues.md)。

`/voice`（或 `/voice status`）打开支持窄屏换行和滚动的状态窗；`/voice help` 查看完整命令。`/voice voice [ID或关键词]` 独立搜索选择默认音色，兼容 `/voice set-voice`，不启用语音或自动试听；打开/确认实时查目录，逐键仅本地过滤。`/voice voices [关键词]` 最多展示20项，LLM 的 `voice_list_voices` 支持 `query/offset/limit` 分页，`voice_speak.voice_id` 单次覆盖默认。目录保留所属引擎，原配方180候选按 `voice-library` 路由，不静默改用 CosyVoice；5秒快照和并发请求合并避免大目录反复拉取。用 `/voice speed 1.2`、`/voice gateway http://127.0.0.1:5234`、`/voice default on|off` 保存语速、网关和新会话默认开关。切换网关取消旧任务及 Live，默认开关只影响新会话；不会自动录音。若完全找不到 `/voice`，先检查 package 资源过滤中是否有 `-extensions/voice.ts`：精确禁用优先于启用项，修正后需 `/reload` 或重启。

失败的语音工具结果会设置 `isError: true`；可用旧缓存的刷新 warning 与用户取消保持独立状态。加载、操作、限制和测试详见 [`docs/voice-extension.md`](docs/voice-extension.md)。

## Stream Read Retry

`extensions/stream-read-retry.ts` fixes a gap in Pi's built-in retry classification. Pi already has agent-level retry with exponential backoff, but its transient-error matcher (`isRetryableAssistantError` in `pi-ai/dist/utils/retry.js`) does not cover every premature stream ending. In particular, a stream that closes before its terminal completion event — for example `stream error: stream disconnected before completion: stream closed before response.completed` — is not recognized, so the run ends immediately instead of retrying.

This extension matches a set of transport-level premature-stream-end signatures (stream/connection resets, unexpected end of stream, `closed before response.completed`, ...) and rewrites only those assistant errors to include `Network error`, which lets Pi's existing retry flow handle them. Existing retryable transport markers are not prefixed twice. Deterministic quota/billing/invalid-request failures and explicit permanent HTTP client statuses (including 413/422) are left untouched; potentially transient 408/409/425/429 statuses retain the existing transport-retry behavior. The original error text is preserved after the prefix.

Load the package or the extension directly:

```bash
pi --extension .
pi --extension ./extensions/stream-read-retry.ts
```

Keep agent-level retry enabled in `settings.json` (the default), and configure its budget if needed:

```json
{
  "retry": {
    "enabled": true,
    "maxRetries": 3,
    "baseDelayMs": 2000
  }
}
```

`retry.provider.maxRetries` controls provider SDK retries and does not enable Pi's agent-level retry. The extension has no network, file, or command side effects; it only changes the final assistant error text, which Pi may persist in session history.

## Compact：Agent 主动压缩上下文

`extensions/compact.ts` 将 Pi 的 `ctx.compact()` 封装为 LLM 可直接调用的 `compact` 工具。工具不接受参数，使用 `{}` 调用，沿用 Pi 默认摘要，不传附加保留指令。需要 Pi 1.2+ 的 turn boundary API；加载整个 package 时自动发现，也可以单独加载：

```bash
pi --extension ./extensions/compact.ts
```

工具先返回排队确认，等本轮所有工具结果落盘后才启动压缩；成功后自动继续原任务。取消、失败、会话切换或新用户任务不会触发旧任务恢复。它是 `model-only` 工具，需由模型直接调用，不能从 `codemode` 脚本嵌套调用。压缩使用 Pi 原有的模型、配置与 hooks，会产生摘要模型请求/费用并写入会话记录；旧历史不会被删除，摘要可能丢失细节，自动续跑也可能继续执行现有工具。调用方式、生命周期和验证步骤见 [`docs/compact-extension.md`](docs/compact-extension.md)。

## Todo Loop

`extensions/todo-loop.ts` continues the agent when the latest structured todo state still contains unfinished items. It requires Pi's `agent_before_settle` boundary API (verified with Pi 1.2/1.3). It reads `details.tasks` from `@juicesharp/rpiv-todo` and also accepts the `details.todos` format used by Pi's example todo extension. It also understands the `plan-mode` execution state used by Pi's example extension.

After core retries, compaction, and queued work finish, the extension uses `agent_before_settle` to append a `todo-loop-followup` context message and request one continuation. It also reads `todo-tree-state`, so UI completion, `/todo clear`, and `/todo off` override stale tool state. An explicit `plan-mode` snapshot with `executing: false` clears the old execution state instead of reviving an abandoned plan. It stops requesting follow-ups when all todos are complete/disabled, every actionable task is blocked or waiting on a registered native background run, the operation was aborted/errored, or the follow-up limit is reached. Assistant prose (including quoted prompts and “cannot continue”) never controls settlement. The default limit is 20 automatic follow-ups. Explicit reload or session transitions renew the count. Set a persistent local limit in `~/.pi/agent/todo-loop/config.json` (for example, `{ "maxFollowups": 100 }`), or use the CLI flag when no local override is set:

```bash
pi --todo-loop-max-followups 50
```

The count includes persisted `todo-loop-followup` messages and legacy follow-up user messages in the current branch, so it survives `/reload` and session resume. Set it to `0` to disable automatic follow-ups.

The model-only `todo_loop_control` tool supports `status`, `report_blocker` and `clear_blocker`. Blockers require actionable task IDs, a category, a concrete reason and a resume condition. A blocked child does not stop unrelated tasks; pending parents are containers while they have unfinished children. Successful tool-result details persist blockers in the active branch. New user messages, changes to the corresponding task, and task clear/disable invalidate blockers; reload/fork reconstruct branch-local state. Blockers never complete or cancel tasks.

When every leaf is externally blocked, todo-loop spends one available follow-up to review local work against recent handoffs. If all leaves remain blocked, it posts the task IDs, reasons and resume conditions directly in the conversation.

When a task must await a native async `subagent` run, bind the task and run IDs using `todo_loop_control wait_for_background`. Other runnable work continues; the subagent's native completion notice releases the corresponding wait and wakes the parent. Use `/todo-loop status` for a TUI modal showing blockers, waits, the budget and the last recorded boundary decision (non-TUI environments fall back to a notification). Each boundary with known todo state records a `todo-loop-decision` session entry explaining continuation or non-continuation. See [Todo Loop control protocol](docs/todo-loop.md) for examples, invalidation rules and verification.

The extension has no network, external file, command execution, or background-resource side effects. It registers a tool and a slash command and adds control results, decisions and continuation messages to Pi session history. It runs with Pi’s full system permissions. The todo extension that owns the `todo` tool must be loaded separately; this extension observes its persisted task state (`details.tasks` or `details.todos`) without modifying it.

## Rolling Tools

`extensions/rolling-tools.ts` displays a compact rolling widget for tool executions above the input editor while silencing verbose tool calls in the chat transcript.

- **Thinking visibility follows Pi settings**: When Pi's native `hideThinkingBlock` setting (`/settings`) is enabled, rolling-tools hides thinking blocks completely, including the native `Thinking...` placeholder and its spacing. This is display-only: full thinking text and signatures remain unchanged in stream messages, session history, and model context, and are available again when thinking is shown. The thinking status header remains available regardless of that setting. `/rolling-tools off` restores native thinking placeholders, tool rendering, and notifications. Shutdown releases runtime-owned hook handlers.
- **All tools silenced by default**: Every tool (built-ins, `edit`, `write`, `codemode`, MCP proxies, SoL-Pi `recall`, Trellis `subagent`, and arbitrary third-party tools) is hidden from the transcript by default and rolled into the widget. Tune with `silencedTools` / `widgetTools` (supports `*` wildcards).
- **Non-intrusive transcript**: Managed tools occupy 0 lines when collapsed, preventing terminal scroll floods. Press `Ctrl+O` to expand if full outputs are needed.
- **History overlay dialog (`➕`)**: A persistent header row sits above the tool list and carries a `➕` button on its right edge. Clicking it opens a large bordered two-pane overlay dialog showing the full history on the left and the selected tool's complete content on the right — including `edit` diffs, `write` file bodies, full commands, and outputs. The overlay updates live while the agent is still running. Narrow or short viewports use a single detail column instead of clipping the right pane; ↑/↓ still selects every tool, and PgUp/PgDn or the wheel scrolls details.
- **Responsive history details**: ANSI/grapheme-aware wrapping runs in one pass. Detail layout is cached by selected item, content revision, width and theme invalidation; unchanged 100ms refreshes do not rewrap the entire output or reset manual scrolling. Keyboard/wheel detail scrolling suspends tail following; clicking the latest list item restores it. Only primary clicks inside the visible left list select/copy; clicks in the detail pane do not.
- **View mode toggle button (`🔽` / `⏏️`)**: Positioned directly to the left of `➕`, this button toggles the widget between two display modes:
  1. **Running tasks only (`running` - `⏏️`)**: Active running tasks are merged directly into the header status line alongside a live elapsed timer (`(19ms)`, `(2.4s)`). The widget remains strictly 1-line high to eliminate any vertical height flicker.
  2. **Fixed recent rows (`fixed` - `🔽`)**: Displays the most recent `maxRecentTools` executions (default 3 rows, customizable via config). Running tasks in this list also display live ticking durations.
- **Accurate tool lifecycle**: Streamed tool-call drafts show `✎ [生成参数]`, not an executing `read`. The waiting clock starts on actual dispatch and finalized duration prefers core's measured `execute()` duration. Native execution-end events finish fast tools immediately, even while another tool in the parallel batch is still running. Failed/aborted model responses close their unexecuted drafts; run/settlement/shutdown boundaries close orphan records before persistence. No tool is declared finished just because of its age or index.
- **Persistent header status line**: The status row (waiting for server → thinking → thinking done) is always visible as the fixed header of the rolling block, and keeps showing `思考完成` after a turn completes.
- **Sticky history across `/reload`**: The widget, view mode, and its `➕` dialog keep working after `/reload`; history and view state are re-read from the current session's persisted entries because a reload constructs a fresh extension instance.
- **Lazy loading with wheel scroll**: The overlay supports native mouse-wheel scrolling. Scrolling up past the top of the list lazily loads the next `lazyLoadStep` (default 10) older entries, so long histories stay responsive without loading everything at once.
- **Persistent across turns and sessions**: The rolling block no longer resets on each new task. History is kept in memory across turns and persisted to the session via `pi.appendEntry()` (custom type `rolling-tools-history`), so it is restored on `reload`, `resume`, and `fork` when `persistAcrossSessions` is enabled.
- **Bounded snapshots**: Stored input, command, output and detail previews are capped at 20,000 characters. Complete top-level inputs are recovered from the original tool-call entries in the active branch; nested calls without transcript entries keep an explicitly truncated preview. Original call arguments and result entries are not rewritten.
- **Renderer reuse**: Call/result decorators unwrap `context.lastComponent` before invoking the native or third-party renderer, preserving component reuse. Focus/blur is forwarded only for focusable children, preserving native input cursors and IME placement without making plain text focusable. Header stripping follows on/off and unload changes even for existing rows.
- **Universal tool & MCP support**: Uses dynamic in-place decoration on `ToolExecutionComponent`, supporting built-ins, MCP proxies (`mcp`, `mcp__*`), Rider MCP tools (`rider_execute_tool`), SoL-Pi tools, and arbitrary third-party tools with generic parameter heuristics.
- **Unified tips handling**: Plugin tips (`ui.notify`) are suppressed from the transcript. `ui.setStatus` tips stay in the footer and are colorized, but are only auto-cleared when their rule sets `durationMs`. Each key has an independent deadline; off, config reload and shutdown clean up transient effects without erasing persistent keys. Persistent keys (`persistentKeys`, default `["blackhole", "mcp"]`) pass through untouched so long-lived gauges such as pi-blackhole's footer bar and the MCP server status keep working. `error` / `warning` messages and any message containing a `notificationKeywords` word always pass through. Plugin headers such as SoL-Pi's `⚡ SoL-Pi · …` / `Money saved · …` are stripped from tool rows.
- **Configuration file support**: Supports global configuration (`~/.pi/agent/extensions/rolling-tools/config.json`) and local project overrides (`./.pi/rolling-tools.json`).
- **Clickable pi-web controls**: The browser dock uses a native, read-only widget that stays clickable while the agent runs. See [Pi Web controls](#pi-web-controls).
- **Active-call retention**: Genuine preparing/running calls are not evicted by newer completed history. Snapshots retain the recent history tail plus active calls; reload reconciles old orphan spinners against actual results.
- **Fixed-dock rolling widget**: Shows the latest running/completed tools in a fixed dock above the editor with status (`⏳`/`✓`/`✗`), duration, and arguments summary.
- **Click-to-expand details**: Click any tool item to toggle details (`▸` / `▾`) such as full paths, multiline commands, and execution outputs without mouse hover flickering. Click details to copy to clipboard, or `Ctrl+Left-click` on paths to open existing local files.
- **Desktop action safety**: File paths are passed as literal data, never concatenated into `cmd`. Windows uses a fixed Windows PowerShell script with the path in an environment variable; macOS/Linux use `open`/`xdg-open` argv. Clipboard helpers are `clip.exe`/`pbcopy`/`xclip`. Missing programs, pipe errors, nonzero exits and five-second timeouts show local failure feedback instead of terminating Pi; success is shown only after the helper succeeds. Shutdown cancels in-flight helpers. Opening files still invokes their OS associations, so only open trusted files.
- **File path metadata**: Display/copy/open paths follow Pi conventions, including `~`, `@`, file URLs, Unicode spaces and Windows shell drive paths. Old metadata is repaired in memory on restore when its original arguments are available. Invalid or incomplete file URLs are omitted from actionable path metadata without blocking tool execution; original argument text remains available.
- **Strict display widths**: Fixed mode wraps complete tool names and command/path summaries; running/error/status/feedback rows are bounded by visible terminal columns, including Chinese, emoji, ANSI styles and narrow panes.
- **Commands**:
  - `/rolling-tools`: Toggle widget and transcript silencing on/off.
  - `/rolling-tools on` / `/rolling-tools off`: Explicitly enable or disable.
  - `/rolling-tools mode [running|fixed]`: Switch display mode between running tasks only and fixed recent rows.
  - `/rolling-tools reload`: Hot-reload configuration from disk without restarting Pi.
  - `/rolling-tools status`: Display current active configuration, view mode, tool rules, lazy-load step, and persistence state.
  - `/rolling-tools history` (alias `/rolling-tools open`): Open the history overlay dialog directly.
  - `/rolling-tools clear`: Clear the widget/history view, including an open overlay. This does not cancel dispatched tools or remove historical JSONL entries; late results do not repopulate the cleared history.
  - `/rolling-tools migrate`: Upgrade a legacy config (schema v1) to the new all-tools semantics (`["*"]`), writing `configVersion: 2`.
  - Hotkeys: Press `Ctrl+O` in interactive mode to expand the entire transcript and inspect raw tool executions. Inside the overlay: `↑`/`↓` or `j`/`k` select, `PgUp`/`PgDn` scroll details, `Esc`/`q` close.

### Config migration (v1 → v2)

Earlier versions configured tools via a `managedTools` whitelist only. v2 introduces `silencedTools` / `widgetTools` and defaults all three to `["*"]` (all tools hidden and rolled into the widget).

Upgrading is **non-destructive**: a legacy config (no `configVersion`, or `< 2`) keeps its original whitelist semantics, and the extension shows a one-time warning notice explaining how to opt in. To adopt the new behavior, either set `managedTools` / `silencedTools` / `widgetTools` to `["*"]` manually, or run:

```
/rolling-tools migrate
```

which rewrites the config (`configVersion: 2`) while preserving your other settings.

Example configuration (`~/.pi/agent/extensions/rolling-tools/config.json`):

> Every field is optional. Omit the file entirely to use the defaults below.

```json
{
  "enabled": true,
  "maxRecentTools": 3,
  "defaultViewMode": "fixed",
  "lazyLoadStep": 10,
  "persistAcrossSessions": true,
  "configVersion": 3,
  "disableInPiWeb": false,
  "managedTools": ["*"],
  "silencedTools": ["*"],
  "widgetTools": ["*"],
  "genericPropertyFallbacks": [
    "command",
    "path",
    "pattern",
    "query",
    "url",
    "tool",
    "prompt"
  ],
  "interceptNotifications": [{ "match": "*", "suppressToast": true }],
  "statusEnhancements": [
    {
      "keyPattern": "*",
      "showRelativeTime": false,
      "colorize": true,
      "persistentKeys": ["blackhole", "mcp"]
    }
  ],
  "notificationKeywords": [
    "error",
    "failed",
    "failure",
    "warning",
    "错误",
    "失败",
    "警告",
    "⚠",
    "❌",
    "🔴"
  ],
  "stripToolNotificationHeaders": true
}
```

### Pi Web controls

**Tool details** and **📋 Todos** are [native pi-web widgets](https://github.com/agegr/pi-web/blob/v0.17.0/components/ExtensionWidgets.tsx). Click a tab to expand its preview, click it again to collapse, or switch to the other tab. These are browser-local actions: they work while the agent is running, send no command or prompt, and add no chat message. No pi-web patch or browser add-on is required.

| Preview | Display |
| --- | --- |
| **Tool details** | Newest calls first, including running calls, input summaries and output excerpts. Shows `maxRecentTools` entries (up to 20); the native tab itself replaces the separate Show/Hide commands button. |
| **📋 Todos** | Enable with `/todo on`. Shows progress, up to 30 indented tasks with statuses and descriptions, and the last two notes per task, marked **[Agent]** or **[User]**. |

Scroll within the panel to read the published preview. It updates on tool/task changes; pi-web 0.17.0 sends no widget scroll events to extensions, so scrolling does not fetch older entries. For full details when idle, **type** `/rolling-tools history` or `/todo open`. A multi-page index has direct **Next page** / **Previous page** buttons; **View this page** opens its collapsible rows. The TUI retains its wheel-based history loader and its own view mode.

To check the busy state, start a run, click each widget twice, and verify that it opens/closes without a new chat entry. A `command:` status from another extension may be disabled during the same run. Chat tool cards are controlled independently by pi-web's **Process details** (处理详情).

The web dock is enabled by default. An existing `"disableInPiWeb": true` still opts out; change it to `false` and run `/rolling-tools reload`, or use `/rolling-tools on` for the current session. `PI_ROLLING_TOOLS_PI_WEB=on|off` overrides the host gate at launch. `/rolling-tools status` shows the detected host. Only RPC sessions with a pi-web process marker use this UI; terminal and other RPC clients keep their existing views.

### Notification and tips handling

Plugins commonly emit tips through two channels. Rolling Tools unifies both so they no longer clutter the transcript:

| Channel | Behavior |
| --- | --- |
| `ui.notify(message, "info")` | Suppressed by default (`interceptNotifications: [{ "match": "*" }]`). It never reaches the transcript. |
| `ui.setStatus(key, text)` | Kept and colorized. It is **not** auto-cleared unless the matching rule sets `durationMs`. |

**Persistent status keys** (`persistentKeys`, default `["blackhole", "mcp"]`) are passed through completely untouched: no countdown, no forced colorization, and their own clear calls (`setStatus(key, undefined)`) are never swallowed. This protects long-lived gauges such as pi-blackhole's footer bar and the MCP adapter's server status.

To make a transient tip disappear on its own, add `durationMs` to its rule:

```json
"statusEnhancements": [
  { "keyPattern": "*", "colorize": true, "persistentKeys": ["blackhole", "mcp"] },
  { "keyPattern": "sol-pi*", "durationMs": 8000, "colorize": true }
]
```

Rules are matched in order, so put the more specific `durationMs` rule before or after the wildcard as needed (the first match wins). `persistentKeys` from the defaults are always unioned into your rules, so you cannot accidentally drop that protection.

Two escape hatches keep important messages visible:

1. **Type-based** — `error` and `warning` notifications always pass through (Pi routes them to `showError` / `showWarning`).
2. **Keyword-based** — any `info` message containing a word from `notificationKeywords` (default: `error`, `failed`, `failure`, `warning`, `错误`, `失败`, `警告`, `⚠`, `❌`, `🔴`) also passes through.

Additionally, `stripToolNotificationHeaders` (default `true`) removes plugin-inserted headers such as SoL-Pi's `⚡ SoL-Pi · Action Fusion` / `Money saved · …` lines from tool rows, so the same information is not repeated next to the tool. Only known prefixes in the leading header block are removed, ignoring ANSI decoration; quoted/source-code matches and later body rows remain visible. This uses `pi.registerToolRenderer` and degrades silently on Pi versions that lack it.

> **Note on widget vs. overlay scrolling**: Pi's dock does not forward mouse-wheel events to widgets, so the small rolling widget itself is not scrollable. Mouse-wheel scrolling and top-edge lazy loading are provided inside the `[⤢]` overlay dialog, where the TUI dispatches wheel events directly to the overlay component.

> **Overlay interactions**: The dialog is drawn as a centered box on a full-screen canvas. Click a row in the left list to copy that tool's detail (diff, codemode script, command, path, or output) to the clipboard — the bottom hint line shows a short confirmation. Click anywhere outside the box, or press `Esc`/`q`, to close it. This is the reliable way to grab long content, because terminal text selection is owned by the host and would otherwise span the transcript behind the dialog.

Load directly:

```bash
pi --extension ./extensions/rolling-tools.ts
```

## Image Pager (Virtual Memory Paging for Multimodal Images)

`extensions/image-pager.ts` 借鉴操作系统**虚拟内存换页（Virtual Memory Paging / Page-Out & Page-In）**思想，解决与多模态大模型（如 Google Gemini / OpenAI）多轮交互时历史图像累积引发的 **Payload 爆炸**与 **TPU 显存/注意力算力墙（128 秒+ 严重超时）**。

### 痛点与根因

1. **图像 Payload 累积**: 多轮交互中读取多张高清插图（例如 34 张 JPEG）会导致请求包膨胀至 40MB+，Base64 数据几乎占满 99% 的请求体积。
2. **zstd 等压缩无效**: JPEG 本身已经过 Huffman 与离散余弦变换极限压缩，信息熵极高，通用压缩算法无法对其进行有效压缩。
3. **TPU KV-Cache 算力墙**: 几十张高清图切片后突破数十万视觉 Token，大模型后端（如 Google TPU 集群）在跨芯片分布式调度 40GB+ KV-Cache 时耗时超过 120 秒。
4. **历史模型回答完整**: 在前序轮次中，模型通常已经生成了详尽的文字分析与分镜描述，后续绝大多数问题完全依靠文本记忆即可解答。

### 架构设计：智能指针与自愈唤醒

- **热页与冷页分离 (Hot Pages vs Cold Pages)**:
  - 队列中最新的一张或数张图片（默认 `keepRecentImages: 1`）作为活跃工作集（Hot Page），完整保留 Base64 像素供当轮深度推理。
  - 更早的历史图片作为冷数据（Cold Page），在发给模型前进行非破坏性换出（Page-Out）。
- **智能指针 (Smart Pointer)**:
  - 自动通过 `toolCallId` 回溯定位 `read` 工具读取的原始物理文件路径（如 `d:/novel/分镜插图/shot_01.jpg`）。
  - 将庞大的 Base64 替换为百字节的轻量自愈占位符，清晰记录文件路径与文件名。
- **缺页自愈 (Page Fault & Page-In)**:
  - 占位符内包含明确的自愈指令：*“If you need to inspect raw pixels of this image again, please invoke the 'read' tool on this path.”*
  - 当第 N 轮用户需要模型重新核验像素微小细节时，模型可自主触发 `read` 工具重新将图片读回当前轮活跃上下文（Page-In）。
- **前缀缓存友好（Prefix-Cache-Friendly / 轮次边界不可变性）**:
  - 采用 **`strategy: "turn-boundary"`**（默认推荐）：当前活跃轮次（最后一条用户提问后读取的图片）保留原始 Base64 像素供模型当轮睁眼分析；
  - 历史已完成轮次的图片在跨入新轮次时**立即固化为静态智能指针并永久冻结**；
  - 彻底规避传统滑动窗口在第 50 轮突然加入新图时破坏第 1 轮前缀、导致全量 KV-Cache 毁灭性击穿的隐患。历史长前缀在数十轮文字交互中 100% 保持幂等命中。
- **零破坏性 (Non-destructive)**:
  - 仅在 `pi.on("context")` 阶段针对发往大模型的上下文进行替换；本地 session JSONL 文件中的原始执行记录毫发无损，随时可全量回溯。

### 占位符示例

```markdown
[System Note: Image "shot_01_14.jpg" has been paged out from context to save memory and inference time.
• Original File Path: "d:/novel/分镜插图/第0001章_重制版/shot_01_14.jpg"
• MIME Type: image/jpeg
• Paged-out Size: 1.25 MB (Base64)
• Self-Healing Guideline: The raw pixel data of this image is currently paged out from working memory. If you need to re-inspect or verify visual pixel details of this image that are not already documented in the conversation text above, invoke the 'read' tool on this path. If images keep being paged out, call image_pager_set_keep once with a window large enough for the comparison, then inspect the next context before reading again.]
```

### 命令与配置

Agent 可先用 `tool_search` 搜索 `image_pager_set_keep`，再调用 `image_pager_set_keep({"keepRecentImages": 3})`，从下一次模型请求起跨轮保留最近 3 张图片。例如对比最近 3 张截图时，调用一次即可直接核对仍在上下文中的原图。`0` 会换出所有达到大小阈值的图片；窗口越大，请求体积越大。

工具仅在当前会话内临时采用 FIFO 窗口，沿用启用开关、模型过滤与大小阈值。`/image-pager status` 显示当前窗口；执行 `keep`、`strategy`、`reload` 或重新启动会话后，恢复使用配置文件的策略和数量。

提供交互式斜杠命令 `/image-pager`（别名 `/image-paging`）：

| 命令 | 说明 |
| --- | --- |
| `/image-pager [status]` | 模态窗口查看换页状态、策略、带宽与 Token 统计（RPC/无 UI 降级通知） |
| `/image-pager on` / `off` | 启用或禁用智能图片换页 |
| `/image-pager strategy <turn-boundary\|fifo>` | 切换换页策略（默认 `turn-boundary` 前缀缓存友好模式） |
| `/image-pager keep <n>` | 设置保留活跃图片数（默认 `1`） |
| `/image-pager lang en` / `zh` | 切换智能指针自愈提示词语言（支持英文与中文） |
| `/image-pager reload` | 重新从磁盘载入配置 |
| `/image-pager reset` | 重置统计计数器 |

全局配置文件路径：`~/.pi/agent/extensions/image-pager/config.json`（工作区亦支持 `.pi/image-pager.json` 覆盖）：

```json
{
  "enabled": true,
  "strategy": "turn-boundary",
  "keepRecentImages": 1,
  "models": ["*"],
  "excludeModels": [],
  "minBytesThreshold": 0,
  "noticeLanguage": "en",
  "notifyOnPageOut": false,
  "debug": false
}
```

Load directly:

```bash
pi --extension ./extensions/image-pager.ts
```

## Request Compress

`extensions/request-compress.ts` 为 Pi 调用大模型 API 的 POST 请求透明注入上行请求体压缩（Request Body Compression），大幅降低 Prompt / Context 上传带宽和传输延迟。

- **算法支持**: 默认使用 **`zstd`**（高性能且为官方 Codex 网关原生接受标准），同时支持 `gzip`、`deflate` 和 `br`。
- **开箱即用**: 基于 Node.js 内置 `node:zlib`，零第三方运行时依赖，零 C++ 原生编译。
- **智能策略**:
  - 按 `models.json` 中 API 地址的 origin 和路径边界识别请求，优先匹配最长路径前缀；同域名不同路径的 provider 独立识别，黑白名单不会互相覆盖；
  - 多个 provider 共用同一 API 前缀时保守透传，不使用模型名或默认 provider 猜测归属，`targetHosts` 也不会解除此歧义；
  - 未知 API 地址（包括同域名下前缀之外的接口）或不含 `model` 的接口必须通过 `targetHosts` 显式允许，仍需确保服务器支持所选 `Content-Encoding`；
  - 支持通配符匹配（`yqdcc-*`, `gemini-*`）与黑白名单过滤；
  - 内置大小阈值（`minBytesThreshold`，默认 1KB），小请求自动忽略，避免小包负收益。
- **TUI 状态命令**: 提供 `/request-compress [status|on|off|reload]`，状态使用模态窗口，避免被通知静音吞掉；非 TUI 模式降级通知。
- **生命周期**: fetch hook 在 `session_start` 安装，关闭/卸载时恢复或变为透传，不覆盖其他扩展后来安装的 wrapper。
- **透明参数兼容**: 保留原生 `fetch(url, null)` 的空选项语义；压缩开关打开或关闭时均适用于字符串、URL 和 Request 输入。

### 配置文件

全局配置文件路径：`~/.pi/agent/extensions/request-compress/config.json`（扩展首次启动自动生成默认配置）；亦支持当前工作区覆盖配置 `.pi/request-compress.json`。

```json
{
  "enabled": true,
  "algorithm": "zstd",
  "providers": ["default"],
  "models": ["*"],
  "excludeProviders": [],
  "excludeModels": [],
  "minBytesThreshold": 1024,
  "zstdLevel": 3,
  "gzipLevel": 6,
  "brotliQuality": 4,
  "targetHosts": [],
  "debug": false
}
```

## Ask User Question

`extensions/ask-user.ts` 实现了轻量、友好且功能完善的交互式问答工具 `ask_user_question`，完全替代死板的三方实现，解决遮挡上下文和固定选项限制：

- **原生交互区挂载（绝不遮挡底部信息）**：直接占用终端底部的交互区域（非浮层覆盖），将终端聊天历史自然推至上方紧贴问答框，彻底杜绝浮层盖住底部关键信息的问题。
- **按需阻塞**：默认等待答案；`blocking: false` 立即返回 `requestId`，LLM 可继续不依赖答案的工作。`get_user_answer` 只查询，`wait_user_answer` 在必须依赖答案时才等待。多个问卷按 FIFO 展示，不互相覆盖。
- **答案自动交付**：非阻塞问卷完成、取消或失败后，通过 `steer`（steering）在下一个可处理边界通知 LLM，不必等当前任务结束；可能跳过尚未执行的工具，但不会强制中止已经运行的工具，空闲时可自动继续一轮。已完成答案按会话分支恢复，未完成问卷在重新加载或切换分支后标记取消，不默认批准任何操作。
- **可比较的选项说明**：提示词要求每项写清实际做法、影响范围、收益、代价/风险和适用场景；推荐项必须结合当前需求说明推荐理由，不能仅标记“推荐”。
- **灵活的选项数量 (1 ~ 12 项)**：彻底放开 4 个选项的死板限制，支持 1 项确认至 12 项复杂选择，内置平滑虚拟滚动视口（默认展示 4 项，高度控制在约 40% 紧凑区域，随光标上下滚动）。
- **多选支持 (`multiSelect`)**：当 Agent 提出非互斥问题时，支持空格键自由勾选/反选 `[x]` 或 `[ ]`，数字键快速勾选，回车提交已选项。
- **自定义回答**：每题自动追加 `Type something...` 行，支持按数字键、回车或空格直接拉起内嵌编辑器输入任意自定义回答或补充要求。
- **语音提问/呼叫**：同时加载 voice 并执行 `/voice on` 时，问卷展示会自动播报可选 `voice_prompt`，由 LLM 判断具体说什么；省略则简短呼叫用户。无需另调语音工具，不阻塞窗口、不自动录音；音频忙或失败不影响答题。继承上文 VOICE-001 网关限制。
- **全方位通知提醒**：仅在 TUI 模式触发 OSC 9 终端系统弹窗通知（Windows Terminal / WezTerm / iTerm2 原生支持）、终端提示蜂鸣（`\x07`）以及 Pi 应用内状态栏通知，后台等待不漏看。
- **宽度与取消安全**：题目、选项及 Review 按可见列宽折行；阻塞提问的工具取消信号会关闭问答。非阻塞问卷独立于原调用存活，取消 `wait_user_answer` 只停止等待，用户仍可回答；会话关闭会统一清理。JSON/RPC 输出不写终端控制字节。
- **最小化与折叠**：支持 `Ctrl+]` 或 `Alt+H` 极速最小化为单行提示条，按任意键展开；`Esc` 可取消提问。
- **全环境降级兼容**：在 RPC 模式（VSCode 插件端 / Zed）下自动降级为顺序 Dialog 提问，保证无交互环境不中断。

工具参数、调用示例、安全边界和手工验证步骤见 [Ask User 使用说明](docs/ask-user.md)。

### Todo Tree (层次化任务清单与弹窗交互)

`extensions/todo-tree.ts` 为复杂开发任务提供层次化任务拆解（Hierarchy / Parent-Child Subtasks）、主窗体极简状态条与全功能居中弹出窗口（Modal Overlay with Scrollbar）：

- **pi-web 原生预览**：输入 `/todo on` 后，点输入框下方的 **📋 Todos** 可直接查看缩进任务树、状态、描述和带 `[Agent]` / `[User]` 标记的备注。运行中可点；再点一次收起。面板滚动浏览已送达的前 30 个任务，每项最多展示最近两条备注。
- **完整任务树与编辑**：空闲时手动输入 `/todo open`。单页弹窗内可以逐项展开；点 **确认** 再选任务即可修改状态或添加备注。多页时直接点 **Next page / Previous page** 翻页，选 **View this page** 浏览本页的折叠树；跨页任务保留父级路径。备注保存在当前分支，在 “Remind Agent?” 中确认后才发送给模型。
- **分支与批次一致性**：快照深拷贝，空分支恢复为空；`batch_create` 整批验证成功后再提交，包括自动清理全部已完成/取消的旧计划（也支持全部取消）；仍有未完成父项时不会清理，失败不留下半棵树。
- **分层级任务模型与动态演进**：支持多层级树状结构（如 `#1` $\rightarrow$ `#1.1` $\rightarrow$ `#1.1.1`），支持任务随进度中途追加小项或放弃取消（`cancelled`），取消项自动从进度有效项剔除，绝不阻塞整体推进。
- **主窗体聚焦（仅展示进行中小项）**：输入栏上方仅展示总体进度、字符进度条（`[████░░░░░]`）以及当前所有正在执行的叶子小项（带父级面包屑，如 `[数据层] > 编写测试`）；多并行任务全行展开，不限死组件高度。
- **右侧固定交互按钮 `[📋 ]`**：主行右端常驻 `[📋 ]` 按钮，支持鼠标直接点击以及键盘快捷键（默认 `Ctrl+Shift+T`）呼出任务树弹窗。
- **全功能居中弹窗（内置字符滚动条）**：采用 `ctx.ui.custom({ overlay: true })` 居中悬浮绘制；深层树压缩缩进与 ID 预览，保留任务标题。少于 50 列或 16 行时改用单列详情，仍可用 ↑/↓ 选择任务、PgUp/PgDn 或滚轮翻阅完整标题/描述/备注，以及 `Space` 折叠、`n` 备注、`c` 完成、`x` 取消、Esc 关闭；所有输出按实际终端宽高约束。
- **长文本与窗口清理**：描述、备注使用线性分行和内容/选中项/宽度/主题感知的详情缓存；重复重绘不重新排版、不重置滚动。普通关闭、进入备注输入和原生 `dispose()` 均释放 Store 订阅，避免旧弹窗累计刷新回调。
- **只读状态窗**：`/todo status` 按实际终端宽高换行并支持滚动，长配置值不会被固定最小宽度裁掉；↑/↓、PgUp/PgDn 翻阅，Enter/Esc 或点击关闭。
- **零破坏 Prompt Cache 的批注体系**：
  - **本地便签 (Local Note)**：弹窗按 `n` 键就地添加备注，数据仅在扩展内部与分支快照保存，**0 Token 消耗，0 缓存破坏**；
  - **主动提醒 (Steer Hint)**：按需将提示作为标准 User 消息追加在**对话最末尾**，100% 保持此前所有对话的前缀缓存命中！
- **最小化主 Agent 上下文污染**：LLM 工具调用成功后仅返回单行操作摘要（绝不在 `content` dump 全量树）；全量数据写入 `details`，天然与仓库现有 `todo-loop.ts` 形成自动推进闭环。
- **与 `rolling-tools` 优雅共存**：采用单例状态驱动渲染（避免重复 `setWidget` 引发 Map 键序跳动），确保界面层次稳定位于 `rolling-tools` 滚动块的正上方。
- **快速开关（默认关闭）**：一般小任务无需开启，默认处于关闭状态（Disabled）。通过 `/todo on`、`/todo off`、`/todo toggle` 随时切换。关闭状态下自动从 Provider Payload 中剥离 `todo` 工具，主窗体完全隐蔽，0 提示词干扰。

```bash
# 常用命令与快捷键
/todo on          # 开启任务清单工具与主窗体 Widget
/todo off         # 关闭任务清单（向 LLM 隐身）
/todo toggle      # 快速翻转状态
/todo open        # 展开完整任务树大弹窗
/todo status      # 查看当前统计与开关状态
Ctrl+Shift+T      # 快速呼出/关闭任务树弹窗
```

## IDM Download (Skill)

`skills/idm-download` 提供将大文件、模型权重（`.safetensors`, `.pth` 等）和数据集自动化推送到 Windows 本地 **Internet Download Manager (IDM / `IDMan.exe`)** 进行多线程后台下载的能力：

- **零外部依赖**: 内置纯标准库 Python 脚本 `scripts/idm_push.py`，支持单任务直推、仅入队（`/a`）、批量文件/JSON 解析与启动队列（`/s`）。
- **可执行文件自动发现**: 自动扫描默认安装路径、`PATH`、Windows Registry 及环境变量 `IDM_PATH`，同时支持通过 `--idm-path` 显式指定。
- **ComfyUI 目录映射**: 内置 Diffusion Models, Checkpoints, Text Encoders, VAE, LoRA, ControlNet 等分类的推荐存放子目录。
- **镜像源解析指引**: 针对 ModelScope CDN、Hugging Face (含国内镜像) 及 Civitai 提供直接下载链接格式规范。

## Scheduled Timer (定时发送/计划任务)

`extensions/timer.ts` 提供定时发送消息（启动 Agent 任务）的功能。用户或 Agent 设定延迟时间与提示词后，时间到达时会自动向会话发送该消息并启动 Agent 执行任务。

### 核心亮点
- **全格式智能时间解析**：
  - 用户指定「秒 分 时」格式：`/timer 30 2 0 检查并修复单元测试`（表示 30秒 2分 0时 = 150秒）；
  - 自然时间语法：`/timer 5m 执行代码重构`、`/timer 30s 提醒我提交代码`、`/timer 1h 30m 发布版本`、`/timer 1小时30分钟 测试`；
  - 裸数字按秒解析：`/timer 5 help me`、`/timer 5 merge branches` 均为 5 秒，不会吞掉英文提示词开头的 h/m/s；工具 `timeExpression` 和交互弹窗的时间字段与提示词独立解析；
  - 标准冒号时钟：`/timer 00:05:00 运行检查` 或 `/timer 02:30 启动构建`；
  - 无参数交互式创建：直接运行 `/timer`，弹出输入框引导输入时间与提示词。
- **长时长安全**：超过 Node 单次计时上限（约 24.9 天）时分段等待，到期前重新检查目标时间，避免大数溢出后立即执行。定时器只在当前进程/扩展运行时内有效，退出或 reload 不自动恢复待执行任务。
- **Widget 实时秒级跳动倒计时**：
  - 在输入框上方常驻 Widget 实时跳动显示最近待触发任务的倒计时（如 `⏳ [定时任务倒计时] [#t-1] 02:30 后触发`），视觉聚焦且绝不刷屏污染会话流；任务归零或取消后自动清理。
- **正文结构化卡片提示 (Entry Renderer)**：
  - 任务创建、取消以及时间到达触发时，均在会话正文输出美观的结构化持久卡片，清楚记录任务 ID、预定/触发时间、延迟时长与提示词。
- **可选消息交付模式**：
  - `/timer`、`/schedule` 和 `timer_schedule` 默认使用 `steer`（steering）：Agent 忙时在下一个可处理边界插入消息，可能跳过尚未执行的工具，而非等待当前任务全部结束。
  - LLM 可通过 `timer_schedule` 的可选参数 `deliverAs: "followUp"` 选择等当前任务结束后再处理，不打断当前任务；`deliverAs: "steer"` 显式选择默认模式。Agent 空闲时，两种模式均立即启动新一轮。
  - 示例：`timer_schedule({ seconds: 60, prompt: "检查构建结果", deliverAs: "followUp" })`。创建结果、`timer_list` 的文本及 `details`、状态窗与持久化记录均包含所选模式。到期后会以用户消息交付提示词并启动 Agent，因此提示词可能触发工具、文件修改或网络访问，应只安排可信任务。
- **规范模态窗口与工具集成**：
  - `/timer status` 和 `/timer list` 使用自适应宽高的 `ctx.ui.custom()` 模态窗，完整提示词可换行、用 ↑/↓、PgUp/PgDn 或鼠标滚轮浏览，Enter/Esc 或点击关闭；
  - 注册 `timer_schedule`、`timer_cancel`、`timer_list` 工具，Agent 自身亦可灵活安排延迟计划任务。

```bash
# 常用命令
/timer 30 2 0 检查代码测试           # 2分30秒后发送消息启动 Agent
/timer 5m 总结当前进度               # 5分钟后触发
/timer 00:10:00 执行每日健康检查     # 10分钟后触发
/timer status                        # 呼出居中悬浮状态模态窗口
/timer list                          # 查看所有等待中任务列表
/timer cancel t-1                    # 取消指定任务 (或 /timer cancel all)
```

## Media Gen (Image & Video Generation)

`extensions/media-gen.ts` 为 LLM 提供轻量、高可用、开箱即用的多模态多媒体生成套件，包含 `generate_image`、`generate_video` 两个生成工具，以及异步生图查询工具 `image_job_status` 和额度查询工具 `media_usage`。

### Magpie / GFlow（可选）

Pi 启用名为 `magpie` 的 MCP 服务后，执行 `/reload`。原有 HTTP 配置无需修改；单次生成指定 `backend: "mcp"` 即可改用 GFlow。要默认使用 GFlow，在项目或全局 `media-gen.json` 中配置，例如：

```json
{
  "mcp": { "instances": ["gflow01", "gflow02", "gflow03"], "strategy": "round-robin", "profile": "default" },
  "image": { "backend": "mcp", "mcp": { "model": "nano3", "aspect": "16:9", "count": 1 } },
  "video": { "backend": "mcp", "mcp": { "model": "omni_1_2_flash", "aspect": "9:16", "maxCredits": 20 } }
}
```

- 图片、视频可独立选择后端。纯 MCP 不需要 `models.json`。按既有规则读取首个匹配的配置文件；调用参数优先于分项 `mcp`、文件顶层 `mcp` 和服务默认值。默认轮询上述三个实例；`strategy: "first"` 固定首个。可临时指定 `instance`、`model`、`aspect`、`resolution`、`count`（1–4）；显式宽高可推导比例。视频可在配置中设 `duration`（秒）、`maxCredits`（积分上限，示例非报价）。
- 生成经 Pi 的 `mcp__magpie__call_tool` 发送提示词与参考信息，可能打开浏览器并扣费。图片生成直接提交不弹窗，视频生成仍需交互确认；均同步等待，不走 HTTP 异步队列、回退或扩展自动重试。超时不代表未扣费，先检查服务端。适当增大 Pi 的 MCP 超时。HTTP 专属图片选项不可混用。
- `image` 传 GFlow 可见的路径或可用资产 ID（视频作为首帧）；关联操作指定同一实例。默认只返回服务端路径。可在**全局** `~/.pi/agent/media-gen.json` 顶层添加 `"scp": { "gflow01": { "host": "flow-host", "root": "/srv/flow/01/outputs" } }`，每个实例分别设置 SSH 别名和对应容器 `/data/outputs` 的宿主机绝对目录（各级目录仅字母、数字、下划线、短横线）。项目不能指定 SSH 目标。需预先配置本机 OpenSSH 非交互登录、主机密钥和文件读取权限。
- 开启后，视频生成确认中会提示下载，图片和视频成功后都会用系统 `scp` 严格校验主机密钥，按实例取回 `/data/outputs/{images,videos}/YYYY-MM-DD/文件名` 下的常规图片或视频，保存到对应 `image.outputDir` / `video.outputDir`（默认 `.pi/media`）。只自动下载本次生成结果，不删除远程文件。下载失败仍保留服务端结果，不要重新生成。
- GFlow 图片默认 `nano3`，视频默认 `omni_1_2_flash`，可通过 `image.mcp.model`、`video.mcp.model` 或调用参数 `model` 覆盖；原 HTTP 默认模型不变。用 `/media-models`、`/media-models gflow02` 或 `media_models({ instance: "gflow02" })` 查服务端模型名称、别名、参考图上限、可选时长和下线日期，默认查首个实例。目录可能来自缓存或静态数据，不保证当前账号可用。
- 直接输入 `/media-gen image 窗边晒太阳的橘猫` 或 `/media-gen video 海浪拍打礁石，镜头缓慢推进`。这条命令始终走 GFlow，使用对应分项的 MCP 默认参数，不调用聊天模型；图片直接提交，视频交互确认后发送提示词，等待最多 10 分钟。结果显示服务端返回内容。
- `/media-usage` 查全部实例，`/media-usage gflow01 2` 查指定实例近两周；工具为 `media_usage({ instance, weeks })`，默认 1 周，范围 1–52。分别展示 Flow 积分、24 小时本地图片窗口、实例级本地生成记录；本地记录不是官方剩余配额。余额查询可能访问 Flow 或启动浏览器。
- 命令没有嵌套工具上下文，仅在 Pi 已注册 Magpie 时用 peer 依赖 `@earendil-works/pi-mcp` 短暂连接全局 agent 目录 `mcp.json` 的 `mcpServers.magpie`（HTTP URL 和 headers，支持环境引用，不执行命令），不使用项目端点。Git 安装若没有本地 `pi-mcp`，在 Node 22.14+ 下自动从 Pi 主程序的依赖目录加载。命令直连不经过 Pi 嵌套工具权限检查；OAuth、stdio 或其他连接方式请用对应工具，它们复用 Pi 会话。

### HTTP 后端核心亮点
- **直观参数，按需扩展**：面向 LLM 提供符合直觉的标准参数（`prompt`, `image`, `width`, `height`），去除了死板的 `aspectRatio` 枚举与多余的 `duration` 参数，由扩展内部自动推导最匹配的标准比例（`1:1`, `16:9`, `9:16`, `4:3`, `3:4`, `21:9`）以及上游所需的分辨率。
- **显式配置**：按会话 `ctx.cwd` 查找 `media-gen.json`、`.pi/media-gen.json`，然后回退到 `${PI_CODING_AGENT_DIR}/media-gen.json`（未设置时为 `~/.pi/agent`）。provider 从同一 agent 目录的 `models.json` 解析，支持 `$NAME` / `${NAME}` 环境引用；不执行 `!command` 凭据命令。
- **显式图片端点**：`image.apiMode` 默认为 `"images"`，文生图只请求 `/images/generations`，参考图只请求 `/images/edits`，失败不会自动探测聊天接口。只有明确支持聊天生图的模型才配置 `"chat"`，这时直接使用 `/chat/completions`，同样不自动换端点。
- **GPT Image 参数**：支持 `complexity`、`quality`（含 `xhigh` / `max`）、`background`、`outputFormat`、`outputCompression`、`moderation`。可在 `media-gen.json` 的 `image` 中配置默认值，也可在 `generate_image` 调用时覆盖；`safetyIdentifier` 仅通过配置提供。所有新增参数均可选，调用和配置都未指定时不会发送给上游，保持原有行为；`apiMode: "chat"` 不允许这些 Images API 专属参数。GPT Image 使用 `1024x1024`、`1536x1024`、`1024x1536`，不再发送旧模型的 `response_format`。
- **多图与高级输出**：`image` 接受单张路径/URL或最多 16 张的数组；编辑支持 `mask` 和 GPT Image 2.5/2.6 的透明 PNG `markup` 标注层（二者互斥）。`outputFormat: "svg"` 支持 `svg.model` 与 `svg.reasoning.effort`，仅限文生图；`outputFormat: "gif"` 支持 `frameCount`（2–16）和 `frameDurationMs`（20–2000ms）。`outputCompression` 仅配合 JPEG/WebP，暂不支持多图结果 `n`、流式中间图和 `input_fidelity`。
- **受控模型降级（Fallback）**：必须配置 `primaryModel`，后备模型按 `fallbackModels` 顺序尝试，没有硬编码默认模型。图片 API 的模型不存在／不支持等模型级错误可尝试显式后备模型；政策拒绝、认证失败、无效请求、HTTP 429 和 5xx 直接返回，不自动追加请求，由调用方决定重试与等待。图片下载／媒体签名错误仍允许尝试显式后备模型。生图总等待上限 **10 分钟**（所有模型尝试、参考图获取及结果下载共用一个 deadline），视频保持 5 分钟；取消或超时不继续 fallback，也不写入迟到结果。上游、代理或 HTTP 传输层仍可能更早超时，扩展不能延长其限制。
- **生图默认异步**：`generate_image` 完成提示词／配置基本校验后，立即返回 `details.status: "started"`、`jobId`、`toolCallId` 和 `timeoutMs: 600000`，不等待生成完成；此状态仅表示本地任务已启动，不代表上游已受理或出图成功。成功／失败（包括超时）通过 `media-gen-image-result` 自定义消息回传同一 `jobId`，附带 `completed`／`failed` 状态及文件路径或错误信息。使用 `deliverAs: "followUp"`、`triggerTurn: true`：Agent 忙时排队，空闲时启动后续回合，无需轮询或重复提交。设置 `async: false` 保留同步最终结果／tool error 行为。
- **按需查询生图任务**：`image_job_status({ jobId: "启动回执中的 ID" })` 立即返回当前状态，不等待完成、不请求上游，也不重试或取消任务。`running` 表示本地执行尚未结束（不代表已知上游进度）；`completed` 返回图片路径、模型、尺寸；`failed` 返回错误及已有的 HTTP 诊断。记录包含开始时间、完成时间（若已结束）及超时上限。查询失败的生成任务本身仍是一次成功查询，以 `details.status` 判断生成是否成功；未知／已清理 ID 返回 `not_found` 和 tool error，不能据此断言上游失败或自动重提。完成结果可重复查询，不因查询或自动消息投递而删除；即使自动消息投递失败，已保存的结果仍可查。自动回传保持不变，不需要频繁轮询。不提供停止工具。
- **可追溯错误**：图片失败在 `details.attempts[].http` 保留端点、HTTP 状态、请求 ID（若服务端提供）、完整响应正文与错误类别；不再只截取前100字符。实际配置的 API key 及 Bearer 凭据会脱敏。服务端错误正文仍可能包含提示词等私人内容，不应公开日志。
- **图视联动（Image-to-Video）**：等待异步完成消息中的文件路径，或使用 `generate_image({ prompt: "...", async: false })` 同步获取路径，再作为 `generate_video` 的首帧或参考输入（`image`）。启动回执没有图片路径，不能直接交给视频工具。
- **视频接口**：调用配置 provider 的 `/videos/generations`；本地参考图读取为 data URI，不将本机路径直接发送给远程服务。当前没有 ComfyUI 驱动或异步视频任务轮询。
- **参考图 MIME**：需要上传或编码的 PNG/JPEG/GIF/WebP 参考图，其 MIME、multipart 文件名和 data URI 均按已验证的文件头生成，不依赖可能错误的 HTTP `Content-Type` 或本地扩展名；对象存储的 `application/octet-stream` 响应可正常用于图片上传或显式聊天生图。
- **本地落盘管理**：默认写入会话工作区 `.pi/media/`，可设置 `outputDir`。图片下载检查 HTTP 状态及 PNG/JPEG/GIF/WebP/SVG 文件签名；视频的下载和 Base64 返回均检查 MP4/WebM 容器签名，校验失败会尝试后备模型，不把 HTML、空数据或错误对象写成成功媒体。文件头检查不代替完整解码验证，全部模型失败时同步调用返回 tool error，异步调用发送 `failed` 完成消息。
- **后台生命周期**：已启动的异步任务独立于调用工具的取消信号，当前 Agent 回合结束或中止不会撤销生成。退出、`/reload`、切换／派生会话及 `/tree` 导航会取消尚未完成的本地请求，抑制迟到写入和跨会话结果回传；取消不保证上游停止计算或计费。任务仅存活于当前 Pi 进程，不是远程持久队列，重启／恢复／fork 不会重放任务。运行中及已完成任务的查询缓存仅保留在当前进程的会话／分支内，退出、重载、切换／派生会话及 `/tree` 导航时清空；不从历史消息重建查询缓存。启动与完成信息仍保存在会话结果／消息 `details` 中；只有 `started` 记录而没有完成记录不表示恢复后仍在运行。一次性 print／脚本调用请使用 `async: false`，否则进程可能在收到结果前退出。
- **安全影响**：提示词、参考图会发送给配置的网关及其返回的下载地址，文件写入 `outputDir`；仅使用可信服务。异步完成消息会自动唤起 Agent，可能产生后续模型调用费用。

最小配置示例（模型 ID 请填写网关实际支持的值）：

```json
{
  "provider": "your-provider",
  "image": { "primaryModel": "your-image-model", "apiMode": "images", "fallbackModels": [] },
  "video": { "primaryModel": "your-video-model", "fallbackModels": [] }
}
```

`image` 的可选默认参数示例（不需要的字段应省略）：

```json
{
  "provider": "your-provider",
  "image": {
    "primaryModel": "gpt-image-2.6-sunburst",
    "complexity": "high",
    "quality": "auto",
    "background": "auto",
    "outputFormat": "png"
  }
}
```

图片、视频可只配置其中一种。过去依赖隐式聊天端点回退的图片模型，需在 `image` 中显式设置 `"apiMode": "chat"`；此设置适用于该图片模型列表，不做跨端点降级。修改扩展代码后执行 `/reload` 才加载新实现；配置在每次工具调用时按会话工作目录读取。无需个人配置或真实 API 的测试：`node scripts/test-media-gen.mjs`。

### 工具清单
1. `generate_image`:
   - `async` (boolean, optional, default: true): Return a background job acknowledgement immediately; completion/failure is delivered automatically. Set false to wait for the final result.
   - `prompt` (string, required): Detailed prompt describing the image to generate or edits to perform.
   - `image` (string or string[], optional): One local path/URL or up to 16 input images; the first is the primary edit target.
   - `mask`, `markup`, `complexity`, `quality`, `background`, `outputFormat`, `outputCompression`, `moderation`, `svg`, `frameCount`, `frameDurationMs` (optional): Images API options described above; omitted values are inherited from configuration when present, otherwise not sent.
   - `width` (number, optional, default: 1024): Desired width in pixels.
   - `height` (number, optional, default: 1024): Desired height in pixels.
2. `generate_video`:
   - `prompt` (string, required): Motion and scene prompt describing camera movements and dynamics.
   - `image` (string, optional): Reference image or first frame path/URL (Image-to-Video).
   - `width` (number, optional, default: 1280): Desired video width in pixels.
   - `height` (number, optional, default: 720): Desired video height in pixels.
3. `image_job_status`:
   - `jobId` (string, required): Job ID from an asynchronous `generate_image` acknowledgement in the current session/branch.
   - Immediately returns `running`, `completed`, or `failed`; unknown/cleared IDs return `not_found` as a tool error. Final results are repeatable snapshots; no cancellation, waiting, retry or generation is performed.

### Optional same-session `bg_wait` bridge

When `pi-subagents` exposing `pi-subagents/background-work` is installed, async image jobs register with its public background-work provider API. Resolution first uses the extension's module root, then Pi's npm directory under `getAgentDir()`; this integration does not install packages or emulate the provider registry. Each extension instance has a distinct provider, with jobs owned by the exact session-file identity (session ID fallback) used by pi-subagents. Only pending image jobs are listed. Final results remain queryable by `image_job_status`; one follow-up is attempted before emitting a completion wake event, including on failure. Shutdown/tree navigation aborts and clears jobs, unregisters the provider, and wakes waiters; it does not confirm remote cancellation or refund.

For one-shot generating children, explicitly load this extension, allow `bg_wait`, enable the parent's wait tool, and set `image.requireBackgroundWorkProvider: true` in that child's `media-gen.json`. This optional flag defaults to false to preserve independent Pi usage. When true, missing/invalid API or registration fails **before** creating/submitting an async job; `async:false` remains unchanged. Async acknowledgements report `backgroundWorkProvider: registered|unavailable`; a started acknowledgement is not a final image result.

After submitting the desired async jobs, call `bg_wait({ all: true, timeoutMs: 660000 })` **in the generating session, without `id`** (image IDs are not subagent run IDs). This native blocking call keeps the child alive for the current snapshot of pending work. If its wait window expires or attention interrupts it with work still pending, continue waiting in the same session, not by sleeping, polling `image_job_status`, or resubmitting. Completion events wake native waiters; pi-subagents retains its own reconciliation timer fallback. No extension busy-poll loop or extra completion promise is introduced. New jobs submitted after a wait snapshot need a subsequent wait. A fresh child loading the updated explicit extension file needs no parent/global reload; an already-loaded instance keeps its old code until its own normal reload/restart.

桥接回归测试：`node scripts/test-media-background-work.mjs`（已纳入 `npm test`）。测试在临时 agent 目录创建模拟的 `pi-subagents/background-work` 公开导出，覆盖并发注册、准确的会话归属、结果落库／消息投递后唤醒、投递失败仍唤醒、缺失／无效 API、强制模式提交前拒绝、可选降级、同步兼容及注册期间切换／取消竞态；不读取个人配置、不请求真实生图服务。`node scripts/test-media-gen.mjs` 覆盖原有生成与状态查询行为。此类隔离测试不等同于真实网关出图或完整子会话 `bg_wait` 端到端验证。

## Pi package

```bash
# 从本地目录临时加载
pi --extension .

# 发布前检查 package 内容
npm pack --dry-run
```

本项目暂不声明具体 License；确定开源授权后，请补充 `LICENSE` 和 package metadata。
