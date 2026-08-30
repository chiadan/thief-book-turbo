# AGENTS.md

本文件为 AI 代理 / 自动化工具（harness）与开发者协作提供项目上下文。修改代码前请先通读。

## 项目概述

thief-book-turbo 是一个 **VSCode 扩展**：把 TXT 小说渲染在编辑器**状态栏**上阅读（"摸鱼看书"）。
- 定位：优化版——多编码 TXT 不乱码、秒翻页、连续翻页、低内存、书签
- 技术栈：JavaScript (CommonJS)、VSCode Extension API、纯 JS 依赖 jschardet + iconv-lite（无原生模块）
- 运行环境：Node ≥ 16（开发机 Node v24.20.0，由 fnm 管理）

## 目录结构

```
src/
  extension.js     扩展入口：注册 9 个命令 + 常驻 StatusBarItem + 配置变更自动重载
  bookUtils.js     Book 单例类：加载/分页/跳页/书签/老板键/章节/搜索（核心业务）
  textEncoding.js  编码检测与解码（纯逻辑，不依赖 vscode，可独立单测）
test/
  runEncodingTest.js  31 项单元测试：9 种编码 + 手动指定 + 分页边界 + 持久化/防抖/进度隔离 + 老板键/reload/章节/搜索/书签
  simulateUser.js     模拟用户真实阅读会话：遍历 data/ 下所有 txt（翻页/跳页/搜索/章节/书签/老板键/reload + 乱码检查 + 内存）
  benchBook.js        性能基准：内存/翻页/跳页/乱码抽样，可传任意 txt 路径
  runTest.js          VSCode 集成测试入口（@vscode/test-electron，devDeps 未安装时不可用）
data/               测试书籍集（*.txt 已被 .gitignore 排除，不入库）
package.json       命令/快捷键/配置注册；dependencies 仅 iconv-lite + jschardet
.npmrc             npm 走本地代理 http://127.0.0.1:7897
.gitignore         node_modules、*.vsix、*.txt（书籍不入库）
```

## 常用命令

```bash
npm install                                  # 装依赖（代理已配好）
node test/runEncodingTest.js                 # 单元测试（31/31 应通过）
node --expose-gc test/simulateUser.js        # 模拟用户会话（data/ 下全部书，7/7 应通过）
node --expose-gc test/benchBook.js           # 基准：默认测 data/ 下最大的测试书（已脱敏编号）
node --expose-gc test/benchBook.js "<路径>"  # 基准：测任意 txt
node --check src/*.js                        # 语法检查
npx --yes @vscode/vsce package --no-yarn --out build/thief-book-turbo-0.1.2.vsix     # 打包 vsix（--no-yarn：项目有 yarn.lock 但用 npm）
code --install-extension build/thief-book-turbo-0.1.2.vsix  # 本地安装 vsix
```

## 核心架构与关键设计决策

### 1. Book 单例（bookUtils.js）
- 构造返回 `Book.instance`（模块级单例），9 个命令共享同一实例与同一份文本缓存
- `init()` 是异步：读配置 → `workspace.fs.readFile`（异步，不阻塞 UI）→ `decodeBookAsync`（分片解码，块间 setImmediate 让出事件循环）→ 建索引
- **内存策略（重要，勿轻易改）**：全书只保留**一份解码后的完整字符串** `this.text`；不做全文正则清洗副本；换行/空白清洗只在翻页时对当页执行（`getPageContent`）。不要改成"只保留部分文本/按需分片"——会破坏 O(1) 跳页、页码持久化、进度语义，且省下的内存（约 32MB）相对 VSCode 扩展宿主（300MB+）无意义。
- 分页模型：字符级固定页大小，`start = (page-1) * page_size`（**注意不是 page \* size**，这是修过的 off-by-one）
- 进度持久化：`updatePage()` 防抖 1s（`this._pageFlushMs` 可调），写入 `globalState` 的 `bookProgress:<书名>`（**按书隔离**，换书互不干扰）；`reloadBook` 会清除当前书进度并从第 1 页开始
- 章节索引：`parseChapters()` 懒解析（正则 `^第[0-9一二三四五六七八九十百千万零〇]{1,6}[章回卷节]`，结果缓存于 `this._chapters`，换书置 null）
- 全文搜索：`findKeyword(keyword, limit)` 为纯逻辑（返回 {snippet, page}），`searchInBook()` 仅负责 UI 层

### 2. 编码检测流程（textEncoding.js，最核心的领域逻辑）
优先级链：
1. 手动指定 `thief-book-turbo.encoding`（非 auto）→ 直接按该编码解码（source: manual）
2. BOM 检测（UTF-8 / UTF-16LE / UTF-16BE）→ 按 BOM 解码（source: bom）
3. UTF-8 严格校验（TextDecoder fatal，采样前 1MB）→ 通过则按 UTF-8（source: detect）
4. jschardet 采样检测（前 64KB，**不是全量**——全量检测 12MB 需 3.6s，采样后 <10ms）
5. 置信度 ≥0.8 才信任检测结果；否则回退链 `utf-8 → gbk → big5`（+检测候选）按 `evaluateQuality`（U+FFFD 计数）选最优（source: fallback）

坑：jschardet 对小样本（几 KB）不可靠（GBK 中文可能误判 KOI8-R），阈值与回退链就是为了兜这个。

### 3. 状态栏渲染（extension.js）
- 常驻 `StatusBarItem`（右对齐，priority 100），翻页只更新 `.text`
- 不用 `setStatusBarMessage`：会被覆盖、闪烁、频繁调用有开销
- tooltip 显示当前识别到的编码，用于排查乱码

### 4. 持久化
- 页码：`globalState` 的 `bookProgress:<书名>`（按书隔离），防抖 1s 写入；`workspace` 配置 `currPageNumber` 仅作兼容回退
- 书签：`extensionContext.globalState` 的 `bookmarks` 数组（含 bookTitle/页码/filePath）；删除按对象引用匹配（防同名误删）

### 5. 配置变更自动重载（extension.js）
- 监听 `workspace.onDidChangeConfiguration`，`filePath / encoding / pageSize / isEnglish` 变化时自动 `init()` 并恢复当前页

## 测试与基准要求

- 改动编码逻辑后必须跑 `node test/runEncodingTest.js`（31 项：9 种编码 + 回退链 + 手动指定 + 分页边界 + 持久化/防抖/进度隔离 + 老板键/reload/章节/搜索/书签）
- 改动分页/跳页逻辑后同样跑单元测试（含 off-by-one、clamp、持久化断言）
- 性能回归用 `benchBook.js` 对照 README 基线：加载 <400ms、翻页 <0.01ms/次、GC 后常驻 <80MB、抽样页 U+FFFD=0
- 测试通过 mock 拦截 `require("vscode")`（见 runEncodingTest.js 顶部），因此**无需真实 VSCode 即可测业务逻辑**；mock 提供：真实 globalState（store）、可配置 showInputBox（inputValue）、可触发的 QuickPick（lastQuickPick._accept()）

## 代码约定

- CommonJS（`require`/`module.exports`），与 package.json `main: ./src/extension.js` 一致
- 命令 ID 以 `thief-book-turbo.` 前缀；新增命令需同步注册到 package.json `contributes.commands` 与 `context.subscriptions`
- 新增配置需在 `contributes.configuration.properties` 注册（含中英双语 description）
- 状态栏文本有长度上限，翻页内容保持 pageSize 量级

## 环境注意事项（Windows + Git Bash）

- Node 由 fnm 管理：`FNM_DIR=C:\Users\dan\.workbuddy\binaries\fnm`，node 位于 `node-versions/v24.20.0/installation`，需手动加 PATH
- npm 代理：项目 `.npmrc` 已配 `http-proxy/https-proxy=http://127.0.0.1:7897`，**联网操作（npm install 等）依赖该代理**
- 已知坑：
  - Windows 原生 curl 不认 POSIX 路径：`-o` 必须用 `C:/...`（`/tmp`、`/dev/null` 会 write error 退出码 23）
  - Git Bash 的 tar 不认 `C:/` 前缀，要用 `/c/...`
  - 若 npm install 长时间无响应（无代理时）：curl 直接下载 `registry.npmjs.org` 的 .tgz + `tar -xzf --strip-components=1` 手动解压到 node_modules（两个依赖均为零依赖纯 JS 包）
- devDependencies（eslint/mocha/@vscode/test-electron）目前未安装；F5 集成调试前需补装

## 已知限制（勿误解为 bug）

- 首次加载 38MB 全本需约 300ms 同步解码（一次性，可接受）
- 换书后页码为全局配置，需要手动 `reloadBook` 重置
- 状态栏无法渲染多行/富文本，阅读载体受限于单行状态栏
