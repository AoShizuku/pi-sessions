# pi-sessions

`/sessions`（别名 `/talks`，好打、不和 `/se…` 开头的命令挤在一起）：会话列表 + 最后一轮预览。左栏列出会话，右侧方框显示选中会话恢复后所在分支的最后一条 user 消息和之后的 assistant 回复，下框是 cwd 的后两段。设计取舍见 `DESIGN.md`。

## 安装

```bash
pi install npm:@aoshizuku/pi-sessions                # 从 npm 安装
pi install git:github.com/AoShizuku/pi-sessions     # 或从 GitHub 安装
pi install ./pi-sessions
```

## 用法

| 键 | 作用 |
|---|---|
| 直接打字 | 搜索：空格分词、`"..."` 短语，匹配标题、消息正文、cwd |
| ↑ ↓ / PgUp PgDn / 滚轮 | 选择 |
| Enter | 恢复会话 |
| Tab | 当前项目 ⇄ 全部项目 |
| Ctrl+R | 重命名（复用 pi 的 `app.session.rename` 绑定） |
| Ctrl+D 连按两次 | 删除，即移入 `<agentDir>/pi-sessions/trash/`（复用 `app.session.delete`；Ctrl+Backspace 同效） |
| Esc | 有搜索词时清空，否则关闭 |

- 终端不到 80 列时不画预览框，选中行下面显示一行最后的 user 消息。
- 不能删除当前会话。删除会连同 pi-subagent 的 `subagents/<sessionId>/` 一起移走；回收目录不会自动清空。
- 非 TUI 模式下 `/sessions` 输出当前项目的纯文本列表。

## 开发

```bash
npm install
npm run typecheck
npm test
```

---

本插件属于 Shizuku 系列 pi 插件（[pi-shizuku](https://github.com/AoShizuku/pi-shizuku)）：共用的左栏、设计语言与跨插件约定见总仓库。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。
