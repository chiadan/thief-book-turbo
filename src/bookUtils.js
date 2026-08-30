const { workspace, window, ThemeIcon, Uri } = require("vscode");
const { decodeBookAsync } = require("./textEncoding");
const { t } = require("./i18n");

// 老板键伪装用的"工作区/Git 状态"素材池：
// 随机组合出"正在处理代码变更"的状态栏内容，比固定字符串更像真的
const FAKE_FILES = [
  "package.json",
  "src/App.tsx",
  "index.ts",
  "README.md",
  "lib/core.ts",
  "components/Button.tsx",
  "src/main.go",
  "api/routes.py",
  "models/user.py",
  "test/app.test.ts",
  "web/tsconfig.json",
  "scripts/deploy.sh",
  "config.yaml",
  "src/i18n.ts",
];
const FAKE_BRANCHES = [
  "main",
  "develop",
  "feature/login",
  "feat/reader",
  "hotfix/security",
  "release/v1.2.0",
  "fix/navbar",
  "chore/deps",
  "feat/search",
  "refactor/store",
];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** 随机生成一段"工作区/Git 状态" */
function fakeWorkStatus() {
  const file = pick(FAKE_FILES);
  const branch = pick(FAKE_BRANCHES);
  const r = Math.random();
  if (r < 0.35) return `${file} · modified`;
  if (r < 0.55) return `${file} · +${randInt(1, 20)} changes`;
  if (r < 0.75) return `${branch} · ${randInt(1, 30)} changes`;
  if (r < 0.9) return `${branch} · ⇡${randInt(1, 9)} ahead · ⇣${randInt(0, 5)} behind`;
  return `${file} · ${Math.random() < 0.5 ? "M" : "A"} ${randInt(10, 999)}`; // diff 行号
}

class Book {
  constructor(extensionContext) {
    this.curr_page_number = 1;
    this.page_size = 50;
    this.totalPage = 0; // 总页数
    this.start = 0;
    this.end = this.page_size;
    this.filePath = "";
    this.extensionContext = extensionContext;
    this.bookTitle = "";
    this.showBook = true;

    // 优化点：只保留一份解码后的文本（不做全文 replace 生成清洗副本）
    this.text = "";
    this.encoding = "utf-8"; // 实际检测到的编码（用于状态栏展示）
    this.encodingSetting = "auto"; // 配置的编码
    this.loading = false; // 是否正在加载
    this._chapters = null; // 章节索引缓存（懒解析）
    this._pageTimer = null; // 页码防抖定时器
    this._pageDirty = null; // 待写入的页码
    this._pageFlushMs = 1000; // 页码写入防抖间隔（测试可设 0）

    if (!Book.instance) {
      console.log("Book.instance init");
      Book.instance = this;
    }
    return Book.instance;
  }

  getSize() {
    let size = this.text.length;
    this.totalPage = Math.max(1, Math.ceil(size / this.page_size));
  }

  getFileName() {
    var file_name = this.filePath.split(/[\\/]/).pop();
    return file_name;
  }

  getPage(type) {
    var curr_page = this.curr_page_number;
    var page = 0;

    if (type === "previous") {
      page = curr_page <= 1 ? 1 : curr_page - 1;
    } else if (type === "next") {
      page = curr_page >= this.totalPage ? this.totalPage : curr_page + 1;
    } else if (type === "curr") {
      page = curr_page;
    }

    this.curr_page_number = page;
  }

  /**
   * 页码持久化：按书隔离（globalState: "bookProgress:<书名>"）+ 防抖写入。
   * 优化点：连续翻页时不再每次写配置，1 秒内合并为一次，减少 IO。
   */
  updatePage() {
    if (!this.extensionContext || !this.extensionContext.globalState || !this.bookTitle) {
      return;
    }
    this._pageDirty = this.curr_page_number;
    if (this._pageTimer) clearTimeout(this._pageTimer);
    this._pageTimer = setTimeout(() => {
      const dirty = this._pageDirty;
      this._pageDirty = null;
      if (dirty != null) {
        this.extensionContext.globalState.update("bookProgress:" + this.bookTitle, dirty);
      }
    }, this._pageFlushMs);
  }

  // 修复：页码从 1 开始，start 应为 (page-1)*page_size，否则第 1 页会丢失开头
  getStartEnd() {
    const page = Math.max(1, this.curr_page_number);
    this.start = (page - 1) * this.page_size;
    this.end = this.start + this.page_size;
  }

  pageInfo() {
    return this.curr_page_number.toString() + "/" + this.totalPage.toString();
  }

  // 内存优化：全书不做全文清洗，仅对当前页做轻量替换（O(pageSize)）
  getPageContent() {
    if (this.loading) return t("loading");
    if (!this.text) return "";
    const lineBreak = workspace
      .getConfiguration()
      .get("thief-book-turbo.lineBreak", " ");
    return this.text
      .substring(this.start, this.end)
      .replace(/\r\n|\r|\n/g, lineBreak)
      .replace(/[ \t\u3000]+/g, " ");
  }

  /**
   * 异步分片解码加载：workspace.fs.readFile 异步读取 + decodeBookAsync 分块解码，
   * 大文件（1250 万字）加载过程中让出事件循环，不冻结 UI。
   */
  async loadBook() {
    if (!this.filePath || typeof this.filePath === "undefined") {
      window.showWarningMessage(t("warning.noFilePath"));
      return;
    }
    this.loading = true;
    try {
      const bytes = await workspace.fs.readFile(Uri.file(this.filePath));
      const result = await decodeBookAsync(Buffer.from(bytes), this.encodingSetting);
      this.text = result.text;
      this.encoding = result.encoding;
      this._chapters = null; // 换书后章节缓存失效
      this.getSize();
      this.bookTitle = this.getFileName();

      // 按书恢复进度（读不到时沿用配置里的旧值作为回退）
      const progressKey = "bookProgress:" + this.bookTitle;
      const saved =
        this.extensionContext && this.extensionContext.globalState
          ? this.extensionContext.globalState.get(progressKey)
          : undefined;
      if (typeof saved === "number" && saved >= 1 && saved <= this.totalPage) {
        this.curr_page_number = saved;
      }
      console.log(
        `thief-book-turbo loaded: ${this.bookTitle}, encoding=${result.encoding}, source=${result.source}, totalPage=${this.totalPage}`
      );
    } catch (err) {
      this.text = "";
      this.totalPage = 0;
      window.showErrorMessage(t("error.readFailed") + (err && err.message ? err.message : err));
    } finally {
      this.loading = false;
    }
  }

  async init() {
    const cfg = workspace.getConfiguration();
    // trim：粘贴路径常带首尾空格，不清理会导致 ENOENT 找不到文件
    this.filePath = String(cfg.get("thief-book-turbo.filePath", "") || "").trim();
    const is_english = cfg.get("thief-book-turbo.isEnglish", false);
    const pageSize = cfg.get("thief-book-turbo.pageSize", 50);
    this.page_size = is_english ? pageSize * 2 : pageSize;
    this.encodingSetting = cfg.get("thief-book-turbo.encoding", "auto");
    this.curr_page_number = cfg.get("thief-book-turbo.currPageNumber", 1);
    await this.loadBook();
  }

  getPreviousPage() {
    this.getPage("previous");
    this.getStartEnd();
    this.updatePage();
    const content = this.getPageContent();
    return content ? content + "    " + this.pageInfo() : t("noBook");
  }

  getNextPage() {
    this.getPage("next");
    this.getStartEnd();
    this.updatePage();
    const content = this.getPageContent();
    return content ? content + "    " + this.pageInfo() : t("noBook");
  }

  getJumpingPage(pageNum) {
    const doJump = (page) => {
      if (page === undefined || page === null || page === "") return "";
      const clamped = Math.max(1, Math.min(Number(page), this.totalPage));
      this.curr_page_number = clamped;
      this.getStartEnd();
      this.updatePage();
      const content = this.getPageContent();
      return content ? content + "    " + this.pageInfo() : "";
    };

    // 传入页码（含 0）：同步返回（老板键、书签跳转、reload 用）
    if (pageNum !== undefined && pageNum !== null && pageNum !== "") {
      return doJump(pageNum);
    }

    // 无参数：弹出输入框
    return window
      .showInputBox({
        placeHolder: t("input.pageNumber"),
        validateInput: (text) => {
          if (text === "") return t("input.pageNumberEmpty");
          if (isNaN(Number(text))) return t("input.pageNumberInvalid");
          return undefined;
        },
      })
      .then((value) => {
        if (value === undefined) return undefined;
        return doJump(value);
      });
  }

  displayCode() {
    this.showBook = !this.showBook;
    if (!this.showBook) {
      // 老板键伪装：随机生成一段"工作区/Git 状态"
      return fakeWorkStatus();
    } else {
      return this.getJumpingPage(this.curr_page_number);
    }
  }

  async reloadBook() {
    // 兼容旧版：配置里的页码也重置
    await workspace.getConfiguration().update("thief-book-turbo.currPageNumber", 1, true);
    // 清除当前书的独立进度，重新从第 1 页开始
    if (this.extensionContext && this.extensionContext.globalState && this.bookTitle) {
      await this.extensionContext.globalState.update("bookProgress:" + this.bookTitle, undefined);
    }
    await this.init();
    this.curr_page_number = 1;
    this.updatePage();
    return this.getJumpingPage(1);
  }

  /**
   * 懒解析章节索引：匹配行首的"第X章/回/卷/节"，换算成页码。
   * 首次调用全文本扫描（约几百 ms），结果缓存。
   */
  parseChapters() {
    const chapters = [];
    // 中英文章节标题：
    // - 中文：第X章/回/卷/节（数字或中文数字）、序章/楔子/尾声/番外
    // - 英文：Chapter/CHAPTER/Chap. + 数字或罗马数字；Part/Volume/Vol./Episode/Book
    const re =
      /^(?:(?:第[0-9一二三四五六七八九十百千万零〇]{1,6}[章回卷节])|(?:序章|楔子|尾声|番外)|(?:(?:Chapter|CHAPTER|Chap\.?|Part|Volume|Vol\.?|Episode|Book)\s+[0-9IVXLCivxlc]+))[^\r\n]{0,40}/gm;
    let m;
    while ((m = re.exec(this.text))) {
      chapters.push({
        title: m[0].trim(),
        page: Math.floor(m.index / this.page_size) + 1,
      });
      if (chapters.length >= 8000) break;
    }
    return chapters;
  }

  /** 章节跳转：QuickPick 列出章节，选择后跳到对应页 */
  async jumpToChapter() {
    if (this.loading || !this.text) return t("noBook");
    if (!this._chapters) {
      const t0 = performance.now();
      this._chapters = this.parseChapters();
      console.log(
        `thief-book-turbo chapters: ${this._chapters.length} (${(performance.now() - t0).toFixed(0)}ms)`
      );
    }
    if (this._chapters.length === 0) return t("chapter.notFound");

    return new Promise((resolve) => {
      const qp = window.createQuickPick();
      qp.placeholder = t("chapter.title", this._chapters.length);
      qp.matchOnDescription = true;
      qp.items = this._chapters.map((c) => ({
        label: c.title,
        description: `第${c.page}页`,
      }));
      qp.onDidAccept(() => {
        const s = qp.selectedItems[0];
        qp.hide();
        if (s) {
          resolve(this.getJumpingPage(s.description.replace(/[^0-9]/g, "")));
        }
      });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    });
  }

  /** 纯逻辑：找出关键词所有出现位置，按"距当前页最近"排序，取前 limit 条（供搜索与单测使用） */
  findKeyword(keyword, limit = 50, preferPage = this.curr_page_number) {
    const all = [];
    const MAX_COLLECT = 2000; // 防极端高频词导致扫描过慢
    const base = Math.max(1, Number(preferPage) || 1);
    let pos = 0;
    while (all.length < MAX_COLLECT) {
      const idx = this.text.indexOf(keyword, pos);
      if (idx === -1) break;
      const page = Math.floor(idx / this.page_size) + 1;
      const start = Math.max(0, idx - 15);
      const end = Math.min(this.text.length, idx + keyword.length + 15);
      all.push({
        snippet: this.text.substring(start, end).replace(/\r\n|\r|\n/g, " "),
        page,
        offset: idx,
        dist: Math.abs(page - base), // 与当前页的距离
      });
      pos = idx + keyword.length;
    }
    // 优先展示距当前页最近的命中；距离相同按出现顺序
    all.sort((a, b) => a.dist - b.dist || a.offset - b.offset);
    return all.slice(0, limit);
  }

  /** 全文搜索：找出关键词所有位置（最多 50 处），选择后跳页 */
  async searchInBook() {
    if (this.loading || !this.text) return t("noBook");
    const keyword = await window.showInputBox({
      placeHolder: t("input.keyword"),
      validateInput: (v) => (v ? undefined : t("input.keywordEmpty")),
    });
    if (keyword === undefined) return undefined;
    if (!keyword) return t("input.keywordEmpty");

    const results = this.findKeyword(keyword, 50);
    if (results.length === 0) return t("search.notFound", keyword);

    return new Promise((resolve) => {
      const qp = window.createQuickPick();
      qp.placeholder = t("search.resultsTitle", results.length);
      qp.matchOnDescription = true;
      qp.items = results.map((r) => ({
        label: r.snippet,
        description: `第${r.page}页`,
      }));
      qp.onDidAccept(() => {
        const s = qp.selectedItems[0];
        qp.hide();
        if (s) {
          resolve(this.getJumpingPage(s.description.replace(/[^0-9]/g, "")));
        }
      });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    });
  }

  // 添加书签
  addBookMark() {
    return window
      .showInputBox({
        placeHolder: t("input.bookmarkDesc"),
        validateInput: (text) => {
          if (text === "") return t("input.bookmarkDescEmpty");
          return undefined;
        },
      })
      .then((value) => {
        if (value === undefined) return undefined;
        let bookmark = {
          id: this.bookTitle + this.curr_page_number,
          describe: value,
          bookTitle: this.bookTitle,
          curr_page_number: this.curr_page_number,
          totalPage: this.totalPage,
          filePath: this.filePath,
        };

        let bookmarks = this.extensionContext.globalState.get("bookmarks", []);
        bookmarks.push(bookmark);
        return this.extensionContext.globalState
          .update("bookmarks", bookmarks)
          .then(() => {
            return t("bookmark.added", this.bookTitle);
          });
      });
  }

  // 展开书签列表，选择应用书签页码
  getBookMarkList() {
    let bookmarks = this.extensionContext.globalState.get("bookmarks", []);
    if (bookmarks.length === 0) {
      return window.showInformationMessage(t("bookmark.none"));
    }
    let items = bookmarks
      .filter((bookmark) => bookmark.bookTitle === this.bookTitle)
      .map((bookmark) => {
        return {
          label: bookmark.describe,
          description: bookmark.curr_page_number.toString(),
          bookmark, // 持有原始引用，删除时按引用匹配，避免同名误删
          buttons: [
            {
              iconPath: new ThemeIcon("trash"),
              tooltip: t("bookmark.deleted"),
            },
          ],
        };
      });

    const buttons = [
      {
        iconPath: new ThemeIcon("trash"),
        tooltip: t("bookmark.allDeleted"),
      },
    ];

    return new Promise((resolve) => {
      const quickPick = window.createQuickPick();
      quickPick.items = items;
      quickPick.buttons = buttons;

      quickPick.onDidAccept(() => {
        const selection = quickPick.selectedItems[0];
        if (selection) {
          quickPick.hide();
          resolve(this.getJumpingPage(selection.description));
        }
      });

      quickPick.onDidTriggerButton((button) => {
        if (button.tooltip === t("bookmark.allDeleted")) {
          this.extensionContext.globalState.update("bookmarks", []).then(() => {
            window.showInformationMessage(t("bookmark.allDeleted"));
            quickPick.hide();
          });
        }
      });

      quickPick.onDidTriggerItemButton(({ button, item }) => {
        if (button.tooltip === t("bookmark.deleted")) {
          let bookmarks = this.extensionContext.globalState.get("bookmarks", []);
          // 按对象引用过滤，同名书签也不会误删
          bookmarks = bookmarks.filter((b) => b !== item.bookmark);
          this.extensionContext.globalState
            .update("bookmarks", bookmarks)
            .then(() => {
              window.showInformationMessage(t("bookmark.deleted"));
              if (bookmarks.length > 0) {
                quickPick.items = items.filter((i) => i.bookmark !== item.bookmark);
              } else {
                quickPick.hide();
              }
            });
        }
      });

      quickPick.show();
    });
  }
}

module.exports = Book;
