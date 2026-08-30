# thief-book-turbo

[English](README.en.md) | 中文

一款 VSCode 摸鱼看书扩展：把 TXT 小说渲染在状态栏，**多编码不乱码、秒翻页、低内存**，并自带书签、全文搜索、章节跳转。

---

## 如何使用

1. **安装扩展**
   - 在 VSCode 扩展面板搜索 `thief-book-turbo` 并安装；或参考下方[本地安装与打包](#本地安装与打包)用 `vsix` 离线安装。
2. **设置书本路径**
   打开设置（macOS `Cmd+,` / Windows & Linux `Ctrl+,`），搜索 `thief-book-turbo.filePath`，填入本地 TXT **绝对路径**。例如：
   - Windows：`C:\Users\you\books\demo.txt`
   - macOS / Linux：`/Users/you/books/demo.txt`
   - 切书时改这个配置并执行命令 `thief-book-turbo.reloadBook`，或修改后让"配置变更自动重载"接管。
3. **打开命令面板**
   按 `Cmd+Shift+P`（macOS）或 `Ctrl+Shift+P`（Windows / Linux），输入 `thief-book-turbo`，即可看到所有命令：
   ![命令面板](doc/usage.png)
4. **开始翻页（默认快捷键）**
   | macOS | Windows / Linux | 功能 |
   |---|---|---|
   | `Cmd + ,` | `Ctrl + Alt + ,` | 上一页 |
   | `Cmd + .` | `Ctrl + Alt + .` | 下一页 |
   | `Cmd + ;` | `Ctrl + Alt + ;` | 快捷翻页（输入页码） |
   | `Cmd + '` | `Ctrl + Alt + '` | 添加书签 |
   | `Cmd + M` | `Ctrl + M` | 老板键（切换为工作区/Git 状态） |

   Windows 也可以直接打开 `Ctrl+Shift+P` 命令面板查看对应快捷键。

---

## 相对旧版（Thief-Book）的新增与改善

本扩展由原版 `better-thief-book`（Thief Book）改造而来，在保留"状态栏摸鱼看书"核心用法的基础上，补齐了编码兼容与性能短板。

### 🆕 新增功能

| 功能 | 说明 |
|---|---|
| 章节跳转 | 自动解析**中英文章节**（`第X章/回/卷/节`、`序章/楔子/番外`、`Chapter/Part/Volume + 数字/罗马数字`），QuickPick 一键定位 |
| 全文搜索 | 书内关键词搜索（最多 50 处、带上下文摘要），结果**按距当前页最近排序**，选择即跳转 |
| 进度按书隔离 | 每本书独立记忆页码（`globalState`），换书互不干扰，重启自动续读 |
| 配置变更自动重载 | 修改 `filePath` / `encoding` / `pageSize` 后自动重新加载，无需手动 reload |
| 多语言支持 | 跟随 VSCode 界面语言自动切换**中文 / 英文**（含命令标题、配置描述、状态栏提示） |
| 手动编码指定 | 自动检测失败时可强制指定 `gbk / big5 / utf-16le` 等编码，兜底解决顽固乱码 |
| 老板键伪装升级 | 一键切换为"工作区/Git 状态"（`文件 · modified`、`分支 · N changes`），不再暴露固定假文本 |

### ⚡ 性能与健壮性改善

| 改善点 | 原版（Thief-Book） | 本版（thief-book-turbo） |
|---|---|---|
| 编码支持 | 仅 UTF-8，GBK/Big5 必乱码 | `jschardet` + `iconv-lite` 自动检测，GBK/Big5/Shift-JIS/EUC-KR 等 30+ 编码不乱码 |
| 内存占用 | 全文多次 `replace` 生成多份副本 | 全书**单副本**，清洗只在翻页时对当前页执行；1250 万字 GC 后常驻仅 ~72MB |
| 翻页体验 | `setStatusBarMessage` 频繁闪烁、抢消息 | 常驻 `StatusBarItem`，翻页 **0.002ms/次**，亚毫秒级连续翻页 |
| 启动速度 | 同步读取阻塞界面 | 异步读取 + **分片解码**（让出事件循环）+ 编码检测仅采样 64KB，38MB 全本 300ms 加载 |
| 页码正确性 | off-by-one：第 1 页丢失开头 50 字 | 页码从 1 正确开始 |
| 健壮性 | — | 路径首尾空格防御（trim）、页码写入防抖（1s 合并）、书签删除按引用匹配（防同名误删） |

> 实测（7 本真实小说，含 3 本 500 万+ 大部头）：编码自动识别全部正确、零乱码、翻页亚毫秒级、GC 后常驻内存 48~78MB。详见[测试数据](#测试书籍集data-目录)。

---

## 核心特性

### 1. 多编码 TXT 不乱码
自动检测 TXT 文件编码（`jschardet` + `iconv-lite`），支持：
- UTF-8（含带 BOM）
- GBK / GB2312 / GB18030（最常见的国标中文编码）
- Big5（繁体）
- Shift-JIS / EUC-JP（日文）
- EUC-KR（韩文）
- UTF-16LE / UTF-16BE（带 BOM 自动识别）
- ISO-8859 / windows-125x 等单字节编码

检测策略（`src/textEncoding.js`）：BOM 优先 → UTF-8 严格校验（采样 1MB）→ jschardet 采样检测（前 64KB，置信度 ≥0.8 才信任）→ 回退链 `utf-8 → gbk → big5` 按解码质量择优。小样本（几 KB）检测不可靠的问题由回退链兜底。

如果自动检测仍不理想，可在设置中手动指定编码（见下方配置表）。

### 2. 性能优化
- **吃内存更少**：全书只保留一份解码后的文本，不做全文正则清洗生成副本；换行等清洗只在翻页时对当前页执行
- **翻页更流畅**：状态栏使用常驻 `StatusBarItem`（连续翻页不闪烁、不抢其他扩展的消息），翻页为 O(每页字符数) 纯内存截取
- **启动不卡顿**：`workspace.fs.readFile` 异步读取；编码检测仅采样 64KB（全量检测慢 13 倍）
- **进度记忆**：页码实时写回全局配置，重启后自动恢复到上次阅读位置

### 3. 新增实用功能
- **章节跳转**：自动解析"第X章/回/卷/节"（懒加载并缓存索引），QuickPick 列表一键定位
- **全文搜索**：书内关键词搜索（最多 50 处命中，带上下文摘要），选择后直接跳到所在页
- **进度按书隔离**：每本书独立记忆页码（`globalState`），换书互不干扰
- **页码写入防抖**：连续翻页时 1 秒合并写一次，减少持久化 IO
- **配置变更自动重载**：修改 `filePath` / `encoding` / `pageSize` 后自动重新加载，无需手动 reload
- **分片解码**：大文件解码分块进行并让出事件循环，加载全程 UI 不冻结

### 4. 修复的原版问题
- 页码从 1 开始，不再丢掉每本书的开头内容（原版 off-by-one bug）
- `getJumpingPage(0)` 正确视为跳转到第 1 页（原版会误走输入框分支）
- 书签删除按对象引用匹配，同名书签不会误删

## 命令（Cmd/Ctrl+Shift+P → `thief-book-turbo`）

| 命令 ID | 说明 |
|---|---|
| `thief-book-turbo.getNextPage` | 下一页 |
| `thief-book-turbo.getPreviousPage` | 上一页 |
| `thief-book-turbo.getJumpingPage` | 快捷翻页（输入页码） |
| `thief-book-turbo.displayCode` | 老板键（切换工作区/Git 状态 / 正文） |
| `thief-book-turbo.reloadBook` | 重新加载（更换书籍后使用） |
| `thief-book-turbo.addBookMark` | 添加书签 |
| `thief-book-turbo.showBookMarkList` | 打开书签列表（支持跳转/删除） |
| `thief-book-turbo.jumpToChapter` | 章节跳转（解析"第X章/回/卷/节"） |
| `thief-book-turbo.searchInBook` | 全文搜索（书内找词跳转） |

## 快捷键

| 快捷键 (mac) | 快捷键 (win) | 功能 |
|---|---|---|
| `cmd + ,` | `ctrl + alt + ,` | 上一页 |
| `cmd + .` | `ctrl + alt + .` | 下一页 |
| `cmd + ;` | `ctrl + alt + ;` | 快捷翻页 |
| `cmd + '` | `ctrl + alt + '` | 添加书签 |
| `cmd + m` | `ctrl + m` | 老板键 |

## 配置项（设置 → 搜索 `thief-book-turbo`）

| 配置 | 默认值 | 说明 |
|---|---|---|
| `thief-book-turbo.filePath` | （空） | TXT 小说绝对路径 |
| `thief-book-turbo.pageSize` | `50` | 每页字符数（英文书自动 ×2） |
| `thief-book-turbo.isEnglish` | `false` | 是否为英文书籍 |
| `thief-book-turbo.encoding` | `auto` | `auto` 自动检测；或手动 `utf-8 / gbk / gb2312 / big5 / shift_jis / euc-jp / euc-kr / utf-16le / utf-16be` |
| `thief-book-turbo.lineBreak` | `" "` | 换行在状态栏中的替代符号 |
| `thief-book-turbo.currPageNumber` | `1` | 兼容回退页码（新版本每本书独立记忆进度，优先使用 `globalState`） |

## 本地安装与打包

```bash
# 本地安装已打包好的 vsix（也可以在 VSCode 扩展面板 → ... → 从 VSIX 安装）
code --install-extension build/thief-book-turbo-0.1.3.vsix

# 重新打包（--no-yarn 是因为项目有 yarn.lock 但使用 npm）
npx --yes @vscode/vsce package --no-yarn --out build/thief-book-turbo-0.1.3.vsix

# 提示：若 npm 缓存目录被锁定（EPERM），指定全新缓存目录即可：
# npm_config_cache="C:/Users/dan/AppData/Local/Temp/npm-cache-turbo" npx --yes @vscode/vsce package --no-yarn --out build/thief-book-turbo-0.1.3.vsix
```

打包产物约 690KB，已通过 `.vscodeignore` 排除测试书籍（data/）、测试代码（test/）等，仅包含运行时依赖（iconv-lite / jschardet）与 src/。

## 开发调试

```bash
# 依赖安装（jschardet / iconv-lite）；npm 走本地代理 127.0.0.1:7897（见 .npmrc）
npm install

# 编码 + 分页逻辑单元测试（31 项，不依赖 vscode）
node test/runEncodingTest.js

# 模拟用户真实阅读会话（遍历 data/ 下所有 txt：翻页/跳页/搜索/章节/书签/老板键/reload）
node --expose-gc test/simulateUser.js
node --expose-gc test/simulateUser.js "D:/books/任意小说.txt"

# 性能基准（默认测 data/ 下最大的测试书，可传任意 txt 路径）
node --expose-gc test/benchBook.js
node --expose-gc test/benchBook.js "D:/books/任意小说.txt"

# 在 VSCode 中调试：F5 启动扩展宿主（需 devDependencies 已安装）
```

## 测试书籍集（data/ 目录）

> 测试书籍已做脱敏处理（统一编号，不标注真实书名与来源）。所有书籍 txt 已被 `.gitignore` 的 `*.txt` 规则排除，不会入库。

| 编号 | 大小 | 编码 | 说明 |
|---|---|---|---|
| 测试书-01 | 37.9MB | UTF-8 | **1344 万字符**全本，极限场景 |
| 测试书-02 | 14.4MB | **GBK** | 校对版全本（761 万字符），真实 GBK 大部头 |
| 测试书-03 | 14.8MB | UTF-8 | 收录全文（538 万字符） |
| 测试书-04 | 1.7MB | UTF-8 | 公版古典（60 万字符） |
| 测试书-05 | 1.2MB | GBK | 公版古典 GBK 字节流副本，验证非 UTF-8 |
| 测试书-06 | 2.5MB | UTF-8 | 公版古典（90 万字符） |
| 测试书-07 | 0.7MB | UTF-8/ASCII | 英文公版，英文阅读场景 |

## 模拟用户测试结果（2026-08-30，7/7 全部通过）

| 书 | 编码 | 加载 | 翻页 | 跳页 | 章节 | 搜索/书签/老板键/reload |
|---|---|---|---|---|---|---|
| 测试书-01（1344万字） | utf-8 | 306ms | 0.004ms | 0.011ms | 1149 个 | 全部 OK |
| 测试书-02（761万字） | **gbk 自动识别** | 199ms | 0.005ms | 0.006ms | 1283 个 | 全部 OK（无乱码） |
| 测试书-03（538万字） | utf-8 | 100ms | 0.006ms | 0.013ms | 783 个 | 全部 OK |
| 测试书-05（GBK 副本） | **gbk 自动识别** | 46ms | 0.006ms | 0.007ms | 120 个 | 全部 OK（无乱码） |
| 测试书-06 | utf-8 | 35ms | 0.003ms | 0.014ms | 120 个 | 全部 OK |
| 测试书-04 | utf-8 | 34ms | 0.003ms | 0.007ms | 120 个 | 全部 OK |
| 测试书-07（英文） | utf-8 | 16ms | 0.024ms | 0.010ms | 61 个（Chapter/Part） | 全部 OK |

## 实测性能

### 极限场景（测试书-01）— 37.94MB，UTF-8，1344 万字符，268,863 页

| 指标 | 结果 |
|---|---|
| 编码识别 | utf-8 自动识别正确，全书无乱码（抽样页 U+FFFD = 0） |
| 加载耗时 | 307 ms（分片解码，UI 全程不冻结） |
| 翻页速度 | 下一页 0.004 ms/次，上一页 0.002 ms/次（60fps 标准为 16ms） |
| 随机跳页 | 0.003 ms/次 |
| 常驻内存 | GC 后 RSS 77.8 MB（文本 26.9 MB，V8 堆 32.5 MB） |

### 1250 万字 GBK 模拟文件 — 22.1MB，加载 290ms，常驻 72MB

两种最典型的真实场景（GBK 简体 / UTF-8 全本）均验证：自动识别正确、零乱码、翻页亚毫秒级、常驻约 72MB。

## FAQ

**Q: 打开书后状态栏没显示内容？**
A: 检查 `thief-book-turbo.filePath` 是否指向正确的 TXT 绝对路径，然后执行 `thief-book-turbo.reloadBook`。

**Q: 显示乱码怎么办？**
A: 先在设置里看插件状态栏 tooltip 显示的识别编码是否正确；不对的话手动设置 `thief-book-turbo.encoding` 为实际编码（如 `gbk`），再 reloadBook。

**Q: 为什么每次只显示 50 个字？**
A: 状态栏空间有限，这是刻意的分页设计。连续按快捷键即可"连续翻页"，或调大 `pageSize`。

**Q: 换书之后页码不对？**
A: 执行 `thief-book-turbo.reloadBook` 会重置页码并重新加载新书。修改设置后配置变更也会自动重载。
