// thief-book-turbo 单一自动化测试脚本
// 覆盖：多编码检测/解码、分页边界、页码持久化、防抖、进度按书隔离、
//       老板键、reload、章节解析/跳转、全文搜索、书签
// 运行：node test/runEncodingTest.js
"use strict";

const assert = require("assert");
const iconv = require("iconv-lite");
const { decodeBook } = require("../src/textEncoding");

// ---------- mock vscode，以便测试 Book 业务逻辑 ----------
const Module = require("module");
const origRequire = Module.prototype.require;

const configMap = {};
const updatedConfig = {};
const store = {}; // 模拟 extensionContext.globalState
let readBuffer = null;
let inputValue = null; // 模拟 showInputBox 返回值
let lastQuickPick = null; // 最近创建的 QuickPick

const mockGlobalState = {
  get: (k, d) => (k in store ? store[k] : d),
  update: async (k, v) => {
    if (v === undefined) delete store[k];
    else store[k] = v;
  },
};

const mockVscode = {
  env: { language: "zh-cn" }, // 注入语言，让 i18n.t() 返回中文，保持中文断言
  workspace: {
    getConfiguration: () => ({
      get: (key, def) => (key in configMap ? configMap[key] : def),
      update: async (key, value) => {
        updatedConfig[key] = value;
      },
    }),
    fs: {
      readFile: async () => readBuffer,
    },
    onDidChangeConfiguration: () => ({ dispose: () => {} }),
  },
  window: {
    showWarningMessage: () => {},
    showErrorMessage: (m) => {
      throw new Error("showErrorMessage: " + m);
    },
    showInformationMessage: (m) => m,
    showInputBox: async () => inputValue,
    createQuickPick: () => {
      lastQuickPick = {
        items: [],
        buttons: [],
        placeholder: "",
        matchOnDescription: false,
        selectedItems: [],
        _accept: null,
        _hide: null,
        show() {},
        hide() {},
        onDidAccept(cb) {
          this._accept = cb;
        },
        onDidHide(cb) {
          this._hide = cb;
        },
        onDidTriggerButton() {},
        onDidTriggerItemButton() {},
      };
      return lastQuickPick;
    },
  },
  ThemeIcon: class {},
  Uri: { file: (p) => p },
};

Module.prototype.require = function (id) {
  if (id === "vscode") return mockVscode;
  return origRequire.apply(this, arguments);
};

const Book = require("../src/bookUtils");
const mockCtx = { globalState: mockGlobalState };

// ---------- 测试框架 ----------
let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass++;
    console.log("PASS  " + name);
  } catch (e) {
    fail++;
    console.log("FAIL  " + name + "  ->  " + (e && e.message ? e.message : e));
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5));

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const UTF16LE_BOM = Buffer.from([0xff, 0xfe]);

// ---------- 编码测试 ----------
const CN = "第一章 风雪夜归人。他走进客栈，要了一壶热酒。\n\n第二章 江湖路远，来日方长。";
const TW = "第一章 風雪夜歸人。他走進客棧，要了一壺熱酒。";
const JP = "こんにちは、世界。日本語のテキストです。";
const KR = "안녕하세요. 한국어 텍스트입니다.";

const encCases = [
  ["UTF-8 无BOM 中文", iconv.encode(CN, "utf-8"), CN],
  ["UTF-8 带BOM 中文", Buffer.concat([UTF8_BOM, iconv.encode(CN, "utf-8")]), CN],
  ["GBK 简体中文", iconv.encode(CN, "gbk"), CN],
  ["GB2312 简体中文", iconv.encode(CN, "gb2312"), CN],
  ["Big5 繁体中文", iconv.encode(TW, "big5"), TW],
  ["Shift-JIS 日文", iconv.encode(JP, "shift_jis"), JP],
  ["EUC-KR 韩文", iconv.encode(KR, "euc-kr"), KR],
  ["UTF-16LE+BOM 中文", Buffer.concat([UTF16LE_BOM, iconv.encode(CN, "utf-16le")]), CN],
  ["纯英文 ASCII", Buffer.from("The quick brown fox jumps over the lazy dog."), "The quick brown fox"],
];

async function main() {
  for (const [name, buf, expect] of encCases) {
    await check(name, () => {
      const r = decodeBook(buf, "auto");
      assert.ok(!r.text.includes("\uFFFD"), "解码结果含替换符 U+FFFD（乱码）");
      assert.ok(
        r.text.includes(expect.slice(0, 8)),
        "解码结果未包含预期片段: " + JSON.stringify(r.text.slice(0, 20))
      );
      assert.ok(r.encoding, "缺少 encoding");
    });
  }

  await check("手动指定 GBK 强制解码", () => {
    const r = decodeBook(iconv.encode(CN, "gbk"), "gbk");
    assert.strictEqual(r.source, "manual");
    assert.ok(r.text.includes(CN.slice(0, 8)));
  });

  await check("手动指定 UTF-16LE 无BOM（自动检测救不了的情况）", () => {
    const r = decodeBook(iconv.encode(CN, "utf-16le"), "utf-16le");
    assert.ok(r.text.includes(CN.slice(0, 8)));
  });

  await check("不支持的编码名抛错", () => {
    assert.throws(() => decodeBook(Buffer.from("x"), "klingon"));
  });

  // ---------- 分页逻辑测试 ----------
  // 构造 1100+ 字符的“书”，含换行（模拟真实 TXT）
  let longText = "";
  for (let i = 0; i < 100; i++) {
    longText += "段落" + String(i).padStart(2, "0") + "：" + "文".repeat(9) + "\n";
  }
  const PAGE = 50;

  function freshBook(text, pageSize, title) {
    const book = new Book(mockCtx);
    book.text = text;
    book.page_size = pageSize || PAGE;
    book.totalPage = Math.ceil(text.length / (pageSize || PAGE));
    book.curr_page_number = 1;
    book.bookTitle = title || "book.txt";
    book._pageFlushMs = 0; // 测试默认立即写入
    return book;
  }

  await check("分页：第1页从开头开始（off-by-one 修复）", () => {
    const book = freshBook(longText);
    book.getStartEnd();
    assert.strictEqual(book.start, 0, "第1页 start 应为 0");
    const page1 = book.getPageContent();
    assert.ok(page1.includes("段落00"), "第1页应包含书开头: " + JSON.stringify(page1.slice(0, 30)));
  });

  await check("分页：getNextPage 翻到第2页内容正确", () => {
    const book = freshBook(longText);
    const r = book.getNextPage();
    assert.strictEqual(book.curr_page_number, 2);
    const expected = longText
      .substring(50, 100)
      .replace(/\n/g, " ")
      .replace(/[ \t\u3000]+/g, " ");
    assert.ok(r.startsWith(expected), "第2页内容异常: " + JSON.stringify(r.slice(0, 30)));
    assert.ok(r.endsWith("2/" + book.totalPage), "页码信息异常: " + r.slice(-10));
  });

  await check("分页：连续翻页到最后一页不越界", () => {
    const book = freshBook(longText);
    for (let i = 1; i <= book.totalPage + 5; i++) book.getNextPage();
    assert.strictEqual(book.curr_page_number, book.totalPage, "应停在最后一页");
  });

  await check("分页：上一页到第1页不越界", () => {
    const book = freshBook(longText);
    book.curr_page_number = 1;
    book.getPreviousPage();
    assert.strictEqual(book.curr_page_number, 1);
  });

  await check("分页：跳页 clamp（0→1，99999→总页数）", () => {
    const book = freshBook(longText);
    book.getJumpingPage(99999);
    assert.strictEqual(book.curr_page_number, book.totalPage);
    book.getJumpingPage(0);
    assert.strictEqual(book.curr_page_number, 1);
  });

  await check("持久化：页码按书写入 globalState", async () => {
    const book = freshBook(longText, PAGE, "book.txt");
    book.getNextPage();
    await tick();
    assert.strictEqual(store["bookProgress:book.txt"], 2);
  });

  await check("持久化：防抖默认 1s 内不立即写入", async () => {
    const book = freshBook(longText, PAGE, "debounce.txt");
    book._pageFlushMs = 1000; // 恢复默认防抖
    book.getNextPage();
    await tick();
    assert.ok(!("bookProgress:debounce.txt" in store), "1s 内不应写入");
    book._pageFlushMs = 0;
    book.updatePage();
    await tick();
    assert.strictEqual(store["bookProgress:debounce.txt"], 2);
  });

  await check("持久化：进度按书隔离（A/B 两本书互不干扰）", async () => {
    const a = freshBook(longText, PAGE, "a.txt");
    a.getNextPage();
    a.getNextPage(); // a 到第 3 页
    await tick();
    const b = freshBook(longText, PAGE, "b.txt");
    b.getPreviousPage(); // b 停在第 1 页
    await tick();
    assert.strictEqual(store["bookProgress:a.txt"], 3);
    assert.strictEqual(store["bookProgress:b.txt"], 1);
  });

  await check("内存：全文保留原始换行（不做全文清洗副本）", () => {
    const book = freshBook(longText);
    assert.ok(book.text.includes("\n"), "text 应保留原始换行，清洗只在翻页时进行");
    assert.ok(!book.getPageContent().includes("\n"), "翻页输出不应包含换行");
  });

  await check("老板键：一键切换伪装（工作区状态）/ 正文", () => {
    const book = freshBook(longText);
    const fake = book.displayCode(); // 第一次：切到伪装（工作区/Git 状态）
    assert.ok(typeof fake === "string" && fake.length > 0, "伪装应返回非空字符串");
    assert.ok(!fake.includes("Thief Mud Game"), "应已去除旧字样: " + fake.slice(0, 40));
    assert.ok(!fake.includes("段落00"), "伪装不应混入正文: " + fake.slice(0, 40));
    assert.ok(
      /·|changes|ahead|behind|modified/.test(fake),
      "伪装应呈工作区/Git 状态特征: " + fake.slice(0, 50)
    );
    const real = book.displayCode(); // 第二次：切回正文
    assert.ok(real.includes("段落00"), "应显示正文: " + real.slice(0, 40));
    assert.ok(real.includes("1/" + book.totalPage), "应带页码信息: " + real.slice(-10));
  });

  await check("章节：parseChapters 识别第X章/回/卷/节", () => {
    const book = freshBook("第一章 风雪\n第二章 江湖\n\n第三章 剑气\n番外篇 无章节", 5, "c.txt");
    const chapters = book.parseChapters();
    assert.strictEqual(chapters.length, 4); // 含"番外"
    assert.strictEqual(chapters[0].title, "第一章 风雪");
    assert.strictEqual(chapters[1].page, 2); // 第 7 字符起 → floor(7/5)+1 = 2
    assert.ok(chapters[3].title.startsWith("番外"), "番外也应识别为章节");
  });

  await check("章节：parseChapters 识别英文章节（Chapter/Part）", () => {
    const book = freshBook(
      "Chapter 1 Pride and Prejudice\nText text.\nCHAPTER II Some Title\nPart 1 The Beginning\nVolume 2 Second\n第1章 中文也能混排",
      20,
      "en.txt"
    );
    const chapters = book.parseChapters();
    assert.ok(chapters.length >= 5, "应识别英文+中文章节: " + chapters.length);
    assert.strictEqual(chapters[0].title, "Chapter 1 Pride and Prejudice");
    assert.ok(chapters.some((c) => c.title.startsWith("CHAPTER II")), "应识别全大写 CHAPTER");
    assert.ok(chapters.some((c) => c.title.startsWith("Part 1")), "应识别 Part");
    assert.ok(chapters.some((c) => c.title.startsWith("Volume 2")), "应识别 Volume");
    assert.ok(chapters.some((c) => c.title.startsWith("第1章")), "应同时识别中文章节");
  });

  await check("章节：jumpToChapter QuickPick 选择后跳页", async () => {
    const book = freshBook("第一章 风雪\n第二章 江湖\n第三章 剑气", 5, "c.txt");
    const p = book.jumpToChapter();
    await tick();
    assert.ok(lastQuickPick, "应创建 QuickPick");
    assert.strictEqual(lastQuickPick.items.length, 3);
    lastQuickPick.selectedItems = [lastQuickPick.items[1]]; // 第二章 → 第 2 页
    lastQuickPick._accept();
    const content = await p;
    assert.ok(content.includes("2/" + book.totalPage), "应跳到第 2 页: " + content.slice(-10));
  });

  await check("搜索：findKeyword 纯逻辑返回页码与摘要", () => {
    const book = freshBook("剑来剑去，来日方长。\n再来一剑。\n", 10, "s.txt");
    const results = book.findKeyword("剑", 50);
    assert.ok(results.length >= 2, "应找到多处: " + results.length);
    assert.strictEqual(results[0].page, 1);
  });

  await check("搜索：findKeyword 优先返回距当前页最近的命中", () => {
    // 构造 20 页文本：每段恰好 10 字符、段首放"剑"，page_size=10 → 第 i+1 段即第 i+1 页
    let text = "";
    for (let i = 0; i < 20; i++) text += "剑" + "x".repeat(9);
    const book = freshBook(text, 10, "s2.txt");
    book.curr_page_number = 15;
    const results = book.findKeyword("剑", 50);
    assert.strictEqual(results.length, 20, "应找到全部命中: " + results.length);
    assert.strictEqual(results[0].page, 15, "第一条应是当前页(15): " + results[0].page);
    assert.strictEqual(results[1].page, 14, "第二条应是上一页(14): " + results[1].page);
    assert.strictEqual(results[2].page, 16, "第三条应是下一页(16): " + results[2].page);
    // 距离应单调不减
    for (let i = 1; i < results.length; i++) {
      assert.ok(results[i].dist >= results[i - 1].dist, "距离应非递减排序");
    }
  });

  await check("搜索：QuickPick 命中后跳转到关键词所在页", async () => {
    const book = freshBook("剑来剑去，来日方长。\n再来一剑，剑起江湖。\n", 10, "s.txt");
    inputValue = "江湖";
    const p = book.searchInBook();
    await tick();
    assert.ok(lastQuickPick && lastQuickPick.items.length >= 1, "应弹出结果列表");
    lastQuickPick.selectedItems = [lastQuickPick.items[0]];
    lastQuickPick._accept();
    const content = await p;
    assert.ok(content.includes("江湖"), "跳转后的页应含关键词: " + content.slice(0, 30));
  });

  await check("搜索：未命中返回提示", async () => {
    const book = freshBook("剑来剑去，来日方长。\n", 10, "s.txt");
    inputValue = "不存在之词";
    const msg = await book.searchInBook();
    assert.ok(msg.includes("未找到"), "应提示未找到: " + msg);
  });

  await check("书签：添加书签写入 globalState", async () => {
    const book = freshBook(longText, PAGE, "bm.txt");
    book.curr_page_number = 3;
    inputValue = "第三章标记";
    const msg = await book.addBookMark();
    assert.ok(msg.includes("添加书签成功"), msg);
    assert.strictEqual(store.bookmarks.length, 1);
    assert.strictEqual(store.bookmarks[0].curr_page_number, 3);
    assert.strictEqual(store.bookmarks[0].bookTitle, "bm.txt");
  });

  await check("书签：空书签列表提示", async () => {
    store.bookmarks = [];
    const book = freshBook(longText, PAGE, "bm.txt");
    const msg = await book.getBookMarkList();
    assert.strictEqual(msg, "没有书签");
  });

  await check("集成：GBK 书 init 加载（异步分片解码路径）+ 编码识别", async () => {
    configMap["thief-book-turbo.filePath"] = "C:/fake/book.txt";
    configMap["thief-book-turbo.pageSize"] = PAGE;
    configMap["thief-book-turbo.isEnglish"] = false;
    configMap["thief-book-turbo.encoding"] = "auto";
    configMap["thief-book-turbo.lineBreak"] = " ";
    configMap["thief-book-turbo.currPageNumber"] = 1;
    readBuffer = iconv.encode(longText, "gbk");

    const book = new Book(mockCtx);
    await book.init();
    assert.strictEqual(book.encoding, "gbk");
    assert.ok(book.totalPage > 1);
    const first = book.getJumpingPage(1);
    assert.ok(!first.includes("\uFFFD"), "GBK 书第一页不应乱码");
  });

  await check("防御：filePath 带首尾空格也能正常加载（trim）", async () => {
    configMap["thief-book-turbo.filePath"] = "  C:/fake/book.txt  ";
    const book = new Book(mockCtx);
    await book.init();
    assert.strictEqual(book.filePath, "C:/fake/book.txt", "filePath 应被 trim");
    assert.ok(book.totalPage > 1, "trim 后应能正常加载");
  });

  await check("集成：reloadBook 重置页码到第 1 页", async () => {
    const book = new Book(mockCtx);
    await book.init();
    book._pageFlushMs = 0;
    book.getJumpingPage(7);
    await tick();
    assert.strictEqual(store["bookProgress:book.txt"], 7);
    const content = await book.reloadBook();
    assert.strictEqual(book.curr_page_number, 1);
    assert.ok(content.includes("1/" + book.totalPage), "reload 后应回到第 1 页");
  });

  // ---------- 汇总 ----------
  console.log("\n========================================");
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  console.log("========================================");
  if (fail > 0) process.exitCode = 1;
}

main();
