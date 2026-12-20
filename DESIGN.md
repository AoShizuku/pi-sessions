# pi-sessions 设计方案

> 状态：**Phase 1 实现中**。命令 `/sessions`：左栏会话列表，右侧预览最后一轮对话，可搜索、恢复、重命名、删除（移入回收目录）。
> Phase 0 的四家调研保留在附录 A，其中"痛点是跨 harness 的"那条结论已被推翻，见 §1.2。
> 代码事实基于`pi` v1.5.2（`b4afdddf44`），引用写成 `pi/packages/...`。

---

## 0. 结论

1. **痛点不是跨 harness，也不是性能，是"认不出会话"和"清理不方便"。** 标题只是第一轮的快照，会话跑题后就对不上；列表里除了标题什么都看不到。
2. **右侧预览最后一轮：最后一条 user 消息 + 最后一条 assistant 回复，原样展示、不做筛选。** "直接提交 push 吧"这类没信息量的收尾本身就是"使命已结束"的信号，不能被启发式藏掉；需要恢复的会话，最后一轮恰恰有信息量。
3. **布局照 pi-provider 的 Providers 页**：左栏列表，右侧方框预览；cwd 只取后两段，放在预览框下框上；不显示模型。
4. **不做跑题重命名。** 预览只展示原文，不调模型、不会过时，也不碰手动起的名字。
5. **预览按"恢复后会看到的分支"取数**：从文件最后一条记录顺着 `parentId` 往回走（pi 打开会话时就把最后一条记录当 leaf）。只读选中项，异步读、按 (路径, mtime) 缓存。
6. **删除 = 移入 `<agentDir>/pi-sessions/trash/`，连同 pi-subagent 的子会话目录。** 不调 `trash` 命令（Windows 上通常没有，pi 内置和 vanillagreen 都会因此退化成硬删）。
7. **列表元信息照用 `SessionManager.list()` / `listAll()`，不建索引。** 本机实测 18 个会话 32–41ms、46 个会话 76ms，量级远没到要索引的程度。
8. **入口叫 `/sessions`，另注册别名 `/talks`，不替换内置 `/resume`。** 扩展命令换不掉内置命令（附录 A.2 第 1 条），两者并存。`/se` 开头的命令太多，补全时难联想，`/talks` 好打。

---

## 1. 问题

### 1.1 用户的三条痛点

1. 一个工作区开了很多对话，autotitle 按第一轮生成标题，后续话题转移后，翻找时认不出哪个会话聊了什么。
2. 想删掉临时会话。
3. 怀疑 pi 内置 `/resume` 有性能问题。

### 1.2 逐条核对（2026-11-13，本机数据）

| 痛点 | 核对结果 |
|---|---|
| 1. 认不出会话 | 一个项目下 18 个会话全有 autotitle 名字，但存在跑题：如"确认 pi-betterTUI 圆点字符码位"后来在修 failed 展示并提交；"审查 pi-ask-user 工作区改动"后来在测读图。内置 `/resume` 的搜索其实覆盖正文（`allMessagesText` 含全部 user / assistant 文本），记得关键词就能搜到；缺的是**列表里看不到"最后在聊什么"** |
| 2. 删除 | pi 内置 `/resume` 有 Ctrl+D 删除，vanillagreen 也有；minimax 只有归档。真正的问题是：Windows 上没有 `trash` 命令，两者都会退化成硬删（vanillagreen 只在 trash **超时**时保留文件，找不到命令时照样 unlink）；All 视图 46 个会话里有 23 个是测试残留在 `%TEMP%` 下的会话，至少 15 个的 cwd 已不存在 |
| 3. 性能 | `SessionManager.list` 当前项目 18 个 32–41ms，`listAll` 46 个 76ms。确实每次全量读 + 逐行 `JSON.parse`，但按吞吐估算要到几百 MB 主会话文件才到秒级。`~/.pi/agent/sessions` 共 44MB，大头是 57 个子代理会话，而列表扫描不递归、不读它们 |

---

## 2. 方案

### 2.1 界面

底部面板（不带 `overlay` 的 `ctx.ui.custom`，占编辑器位置，对话记录保持可见），和 `/provider` 同一套设计语言：选中行 accent 色竖标 `▎` + `selectedBg` 底色，危险操作连按两次，底部一行按键提示。界面文案用英文（与 `/provider`、`/background`、`/agents` 一致）。

```
─ «Current»  All ─────────────────────────────────────────────── 18 sessions ─

▎确认 pi-betterTUI 圆点字符码位  2h  ╭─ 确认 pi-betterTUI 圆点字符码位 ──── 2h · 83 msgs ─╮
 设计 pi-hud shells 点击方案     1d  │ You  直接提交push吧。                              │
 随便问我三个问题                3d  │                                                    │
 研究 pi 上下文机制与双击 Esc…   5d  │ AI   已提交 3f2a1c 并推送到 origin/main。          │
                                     │      本次改动：                                    │
                                     │      - failed 命令改为红色圆点 …                   │
                                     ╰─ …/pi-working/demo-app ────────────────────────────╯
↑↓ select · enter resume · tab all projects · / search · r rename · x delete · esc close
```

- **左栏**：宽度 = 屏宽 35%，夹在 28–40 格之间。行内是标题 + 右对齐的相对时间（`now` / `5m` / `2h` / `3d` / `4mo` / `1y`）。标题取 session name，没有就取第一条 user 消息。当前会话在时间前标 `●`。
- **预览框**：屏宽 ≥ 80 时显示，宽 = 屏宽 − 左栏 − 2。
  - 上框：完整标题（左）+ `相对时间 · 消息数`（右）。
  - `You`：最后一条 user 消息，折行，最多 3 行。
  - `AI`：最后一条 assistant 回复**从开头起**显示，填满剩余高度，放不下时末行以 `…` 收尾。空行压掉以节省空间。
  - 状态：最后一轮被中断标 `(interrupted)`，出错标 `(error)`，user 之后没有带文字的回复标 `(no reply)`。
  - 下框：cwd 的后两段，如 `…/pi-working/demo-app`。路径只有一两段时原样显示。
- **窄屏（< 80 列）**：不画预览框，左栏占满全宽，选中行下面多一行灰字 `You: <最后一条 user 消息>`。
- **加载中**：列表加载时右上角显示 `loading 12/46`；预览未读完时框内显示 `loading…`。

### 2.2 预览取数

1. 只读**选中项**，`fs.promises.readFile` 异步读，读完用 pi 导出的 `parseSessionEntries` + `migrateSessionEntries` 在内存里解析，**不用 `SessionManager.open()`**：后者遇到旧版本格式会把迁移结果写回文件，预览不应有写副作用。
2. 从最后一条非 header 记录开始顺 `parentId` 往回走，得到恢复后所在的分支。理由：pi 打开会话时 `_buildIndex` 把文件里最后一条记录当 leaf（`pi/packages/coding-agent/src/core/session-manager.ts`）；`/tree` 里切分支但没发新消息就离开，这次切换不落盘，恢复时仍回到文件末尾那条分支。
3. 在这条分支上找最后一条 `role: "user"` 的消息作为"最后一轮"的起点；起点之后最后一条**带文字**的 assistant 消息作为回复，再看最后一条 assistant 的 `stopReason` 判断 interrupted / error。不往起点之前找回复，免得把上一轮的回复当成这一轮的。
4. 只取 text 部分；user 消息里的图片显示为 `[image]`。
5. 缓存键 = (路径, `SessionInfo.modified`)；同一时刻只有一个读取在跑，读完若选中项已变，再读最新选中的那个，中间滑过的不读。

### 2.3 搜索

默认命令态，按 `/`（静默兼容中文标点 `、`）进入搜索态，提示行原地变成 `search <query>█  enter keep · esc clear`；`enter` 锁定过滤词并退回命令态，`esc` 清空搜索词并退回命令态，空串按 `backspace` 退出搜索态。按空白切词，`"..."` 包起来的是整体短语；所有词都要命中（不区分大小写）。匹配范围是标题 + `allMessagesText` + cwd。排序：所有词都命中标题的排前面，其余按最近活动时间。不做 `re:` 正则（内置 `/resume` 有，需要时用内置）。

### 2.4 操作

| 操作 | 键 | 行为 |
|---|---|---|
| 恢复 | `enter` | 关面板后调 `ctx.switchSession(path)`；cwd 不存在时 pi 自己弹选择框（`handleResumeSession` 已处理 `MissingSessionCwdError`）。选中的是当前会话就只提示 |
| 切范围 | `tab` | Current（当前项目，`SessionManager.list(cwd, sessionDir)`）⇄ All（`listAll`）。两个范围各自懒加载、各自缓存 |
| 搜索 | `/` | 提示行变成搜索输入，`enter` 锁定过滤词退回命令态、`esc` 清空 |
| 重命名 | `r` | 提示行变成输入框，`enter` 提交、`esc` 取消。当前会话走 `pi.setSessionName()`，其他会话走 `SessionManager.open(path).appendSessionInfo(name)`（与内置 picker 相同） |
| 删除 | `x x`（连按两次） | 见 §2.5。拒绝删除当前会话 |
| 清空搜索 / 关闭 | `esc` / `q` | `esc` 在有搜索词时先清空搜索、再按一次关闭；`q` 直接关闭 |

快捷键对齐 Shizuku 系列所有底部面板的命令态约定（pi-shizuku 的 `design_style.md` §4.5、§6），不再同步 pi 内置 `/resume` 的 `ctrl+d` / `ctrl+r`。

### 2.5 删除 = 移入回收目录

- 会话文件移到 `<agentDir>/pi-sessions/trash/<会话目录名>/<文件名>`；同目录下 `subagents/<sessionId>/`（pi-subagent 的子会话）一起移到 `trash/<会话目录名>/subagents/<sessionId>/`。
- 先 `rename`；跨盘（`EXDEV`，自定义 session 目录在别的盘时）退化为复制后删除。
- 目标已存在时文件名加时间戳后缀，不覆盖。
- 回收目录不在 `sessions/` 下，`listAll` 扫不到，不会回流进列表。
- 回收目录不自动清空；要彻底删就手动删这个目录。

### 2.6 非 TUI 模式

print / json / rpc 下 `/sessions` 不开面板，只用 `notify` 输出当前项目的纯文本列表（标题、相对时间、cwd 后两段），不报错。

---

## 3. 明确不做

| 不做 | 理由 |
|---|---|
| 跑题后自动重命名 | 用户决定不做；预览原文已经回答"最后在聊什么" |
| 预览里显示模型 | 用户决定先不显示，留给对话内容 |
| 筛选"像样的"最后一条消息 | 见结论 2：没信息量的收尾本身就是信号 |
| 建索引 / sidecar 缓存 | 实测量级不需要（§1.2） |
| 替换内置 `/resume` | 扩展做不到，只能 fork 上游 |
| 跨进程占用保护 | 第一版只拒绝删除当前会话；别的 pi 进程开着的会话被移走后，那个进程继续写会重建文件。等真遇到再做（vanillagreen 的 live 标记文件方案可参考） |
| 跨 harness 会话 | 痛点不在这里（§1.2） |
| 正则搜索 | 内置 `/resume` 已有 |

## 4. 验证

1. ~~大会话的预览读取 + 解析耗时~~ → 本机实测 2.8MB 48ms、2.6MB 26ms、1.0MB 8ms（2026-11-13）。读是异步的，只有解析占主线程，选中切换不卡。
2. ~~正在写入的会话读到半行 JSON~~ → `parseSessionEntries` 逐行容错，坏行跳过，有测试覆盖（`preview.test.ts`）。
3. 待验证：删除后 pi-subagent 对已移走的 `subagents/<id>/` 不报错（它的 `cleanupOldSessions` 只在会话启动时扫描）。
4. 待验证：在真实 pi 里走一遍恢复、cwd 缺失时的选择框、重命名当前会话。

---

## 附录 A. Phase 0 调研（2026-11-12）

> 下面是 Phase 0 的调研记录，保留作参考。当时的结论"痛点是跨 harness 的、该做跨 harness 索引层"已被 §1.2 推翻；"列表时读全文迟早出事"在当前规模下也不成立（§1.2 实测）。

### A.1 四家的 session 管理长什么样

| 维度 | pi v1.5.2 | codex | Claude Code | MiniMax Code |
|---|---|---|---|---|
| 入口 | `/resume`、`-r`、`-c` | `codex resume`、`--last`、`--all` | `--resume [值]`、`--continue` | `/sessions`（别名 `/resume`）、`--session [id]`、`-c` |
| 形态 | TUI 内嵌列表 | ratatui 全屏 picker | Ink 内联 modal | 100%×100% 覆盖层 + 右侧详情面板 |
| 行信息 | 名字或首条消息、消息数、相对时间 | 标题、相对日期、cwd、git 分支（两行式） | 标题、相对时间、git 分支、消息数或体积、tag、PR、所属项目 | 标题、相对时间、状态；详情面板另有 id / 路径 / 分支 / 模型 / effort / 创建更新时间 |
| 展开预览 | 无 | 有（Ctrl+E，显示会话元信息 + 最多 6 行对话） | 有（Ctrl+V 全量预览） | 无（靠 `/transcript` 另开） |
| 搜索 | 分词 + 引号短语 + `re:` 正则 + 三档打分，覆盖正文 | 客户端纯子串 | 即时子串 + 模糊全文 | 分词 AND 子串 + `id:` `path:` `model:` 等字段前缀，**只匹配元数据，不碰正文** |
| 删除 | Ctrl+D，trash 失败则 unlink | 归档 + 独立目录 | 无 | Ctrl+D 归档 / 恢复，面板里没有真删 |
| fork 树 | 有（header 的 parentSession） | 无 | 有（左右键展开分叉树） | 有（父子邻接排序） |
| 索引 | 无，每次全量扫描 | SQLite `threads` 表 + 文件回退 | 无，靠 stat + 头尾 64KB 抽取 | SQLite + FTS5 + keyset 分页 |
| 跨目录恢复 | 抛错让用户选当前 cwd | 弹窗选 current / session / remembered | 拒绝，改为把命令复制到剪贴板 | 不处理 |

### A.2 pi 侧硬约束

1. **扩展命令不能覆盖内置命令。** `/resume` 在交互模式的提交处理里是硬编码分支，早于扩展命令分发；同名扩展命令实际调用名退化成 `/resume:2`（`pi/packages/coding-agent/src/core/extensions/runner.ts`）。
2. **键位抢不走。** 内置动作 id 固定，扩展无法注册同名动作；但扩展组件可以用 `keybindings.matches(data, "app.session.delete")` 复用用户的绑定。
3. **切换只有一条路**：`ctx.switchSession(path)`，走完整生命周期（`session_before_switch` → `session_shutdown` → `session_start(reason: "resume")`），并由交互模式处理 `MissingSessionCwdError`。
4. **复用 pi 的解析，别自己写 JSONL 解析器。** `SessionManager`、`parseSessionEntries`、`migrateSessionEntries` 都是公开导出；文件格式有版本迁移。
5. **扩展上下文里的 `sessionManager` 是只读的**，没有列表能力，也没有 `usesDefaultSessionDir()`；列全部会话要自己调 `SessionManager.list*`。
6. **子代理会话**：pi-subagent 把子会话写在 `<sessionDir>/subagents/<parentSessionId>/` 下；`list` / `listAll` 不递归，所以不会混进列表。
7. **并发写入**：会话文件是 append-only JSONL，正在跑的会话会被读到半行，解析必须容忍坏行。

### A.3 生态现成方案

| 候选 | 覆盖度 | 对本方案 |
|---|---|---|
| `@vanillagreen/pi-session-manager` v2.0.4（源码在 `refs/pi-session-manager/pi-extensions/pi-session-manager/`） | 搜索 + 正则、fork 树、详情栏（cwd、保存的模型、搜索命中片段）、恢复时模型确认、trash 删除、跨进程占用保护 | 没有"最后一轮"预览；配置挂在 kendex 配置段下；Windows 上删除退化为硬删。live 标记文件方案可参考 |
| `pi-session-manager` v0.1.0 | 模糊搜索、删除、重命名（仅当前会话） | 无预览 |
| `@light4/pi-session-manager` | 只支持 macOS + Ghostty，聚焦正在跑的会话 | 不适用 |
| Pi Session Manager（PSM，Tauri 桌面端） | 跨 harness 索引 | 痛点不在跨 harness |

## 设置面板接入

会话是数据，不搬进 `/shizuku` 设置面板：那里只放一个跳到 `/sessions` 的入口，外加本项目的会话目录和回收目录两项只读信息。
