// 模拟用户真实阅读会话测试
// 对 data/ 目录（或传入的文件）下每本 txt 依次模拟：
// 打开书 → 翻页 → 上一页 → 随机跳页 → 搜索 → 章节解析 → 添加书签 → 老板键 → reload
// 运行：node --expose-gc test/simulateUser.js [文件或目录，默认 data/]
"use strict";

const Module = require("module");
const origRequire = Module.prototype.require;
const path = require("path");
const fs = require("fs");

const configMap = {
  "thief-book-turbo.pageSize": 50,
  "thief-book-turbo.isEnglish": false,
  "thief-book-turbo.encoding": "auto",
  "thief-book-turbo.lineBreak": " ",
  "thief-book-turbo.currPageNumber": 1,
};
const updatedConfig = {};
const store = {};
let readBuffer = null;
let inputValue = "模拟书签";

const mockGlobalState = {
  get: (k, d) => (k in store ? store[k] : d),
  update: async (k, v) => {
    if (v === undefined) delete store[k];
    else store[k] = v;
  },
};

const mockVscode = {
  workspace: {
    getConfiguration: () => ({
      get: (key, def) => (key in configMap ? configMap[key] : def),
      update: async (key, value) => {
        updatedConfig[key] = value;
      },
    }),
    fs: { readFile: async () => readBuffer },
    onDidChangeConfiguration: () => ({ dispose: () => {} }),
  },
  window: {
    showWarningMessage: () => {},
    showErrorMessage: () => {},
    showInformationMessage: (m) => m,
    showInputBox: async () => inputValue,
    createQuickPick: () => ({
      items: [],
      buttons: [],
      placeholder: "",
      matchOnDescription: false,
      selectedItems: [],
      show() {},
      hide() {},
      onDidAccept() {},
      onDidHide() {},
      onDidTriggerButton() {},
      onDidTriggerItemButton() {},
    }),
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

function mem() {
  const m = process.memoryUsage();
  return { rss: m.rss / 1048576 };
}

function resetBook() {
  delete Book.instance;
}

/** 从书里提取一个搜索关键词：优先中文连续串，英文书取单词 */
function extractKeyword(text) {
  const cn = text.match(/[\u4e00-\u9fa5]{2,4}/);
  if (cn) return cn[0];
  const en = text.match(/[A-Za-z]{4,}/);
  return en ? en[0] : "the";
}

async function simulateUser(filePath) {
  resetBook();
  configMap["thief-book-turbo.filePath"] = filePath;
  readBuffer = fs.readFileSync(filePath);
  const stat = fs.statSync(filePath);

  const book = new Book(mockCtx);
  const t0 = performance.now();
  await book.init();
  const loadMs = performance.now() - t0;

  const r = {
    file: path.basename(filePath),
    sizeMB: stat.size / 1048576,
    encoding: book.encoding,
    loadMs: Math.round(loadMs),
    chars: book.text.length,
    totalPage: book.totalPage,
  };

  // 1. 第一页
  const page1 = book.getJumpingPage(1);
  r.page1Ok = page1.length > 0 && !page1.includes("\uFFFD");

  // 2. 连续下一页 × 20
  const t1 = performance.now();
  let last = "";
  for (let i = 0; i < 20; i++) last = book.getNextPage();
  r.nextMs = ((performance.now() - t1) / 20).toFixed(3);
  r.nextOk = !last.includes("\uFFFD") && last.endsWith(book.curr_page_number + "/" + book.totalPage);

  // 3. 上一页 × 10
  const t2 = performance.now();
  for (let i = 0; i < 10; i++) last = book.getPreviousPage();
  r.prevMs = ((performance.now() - t2) / 10).toFixed(3);

  // 4. 随机跳页 × 5（中后段抽查乱码）
  let jumpOk = true;
  const t3 = performance.now();
  const probes = [1, Math.floor(book.totalPage * 0.3), Math.floor(book.totalPage * 0.7), book.totalPage - 1];
  for (const p of probes) {
    const c = book.getJumpingPage(p);
    if (!c || c.includes("\uFFFD")) jumpOk = false;
  }
  r.jumpMs = ((performance.now() - t3) / probes.length).toFixed(3);
  r.jumpOk = jumpOk;

  // 5. 搜索（取书中真实关键词）
  const keyword = extractKeyword(book.text);
  const hits = book.findKeyword(keyword, 10);
  r.keyword = keyword;
  r.searchHits = hits.length;
  r.searchOk = hits.length > 0 && hits[0].page >= 1 && hits[0].page <= book.totalPage;

  // 6. 章节解析
  const t4 = performance.now();
  const chapters = book.parseChapters();
  r.chapters = chapters.length;
  r.chapterMs = Math.round(performance.now() - t4);

  // 7. 添加书签
  inputValue = "模拟书签-" + r.file;
  await book.addBookMark();
  r.bookmarkOk = Array.isArray(store.bookmarks) && store.bookmarks.length > 0;

  // 8. 老板键切换
  const fake = book.displayCode();
  const real = book.displayCode();
  r.bossKeyOk =
    typeof fake === "string" &&
    fake.length > 0 &&
    !fake.includes(book.pageInfo()) && // 伪装不应混入正文页码
    real.includes(book.pageInfo()); // 切回正文应带页码

  // 9. reload 重置
  const reloadContent = await book.reloadBook();
  r.reloadOk = book.curr_page_number === 1 && reloadContent.includes("1/" + book.totalPage);

  // 内存（GC 后）
  if (global.gc) {
    global.gc();
    global.gc();
  }
  r.rssMB = mem().rss.toFixed(1);

  return r;
}

function fmtReport(r) {
  return [
    `${r.file}`,
    `  大小 ${r.sizeMB.toFixed(2)}MB | 编码 ${r.encoding} | ${r.chars.toLocaleString()} 字符 | ${r.totalPage.toLocaleString()} 页`,
    `  加载 ${r.loadMs}ms | 下一页 ${r.nextMs}ms | 上一页 ${r.prevMs}ms | 跳页 ${r.jumpMs}ms | 章节 ${r.chapters} 个(${r.chapterMs}ms) | GC后 RSS ${r.rssMB}MB`,
    `  第一页[${r.page1Ok ? "OK" : "FAIL"}] 翻页[${r.nextOk ? "OK" : "FAIL"}] 跳页乱码[${r.jumpOk ? "OK" : "FAIL"}] 搜索「${r.keyword}」${r.searchHits}处[${r.searchOk ? "OK" : "FAIL"}] 书签[${r.bookmarkOk ? "OK" : "FAIL"}] 老板键[${r.bossKeyOk ? "OK" : "FAIL"}] reload[${r.reloadOk ? "OK" : "FAIL"}]`,
  ].join("\n");
}

async function main() {
  const target = process.argv[2] || path.join(__dirname, "..", "data");
  const stat = fs.statSync(target);
  const files = stat.isDirectory()
    ? fs.readdirSync(target).filter((f) => f.endsWith(".txt")).map((f) => path.join(target, f))
    : [target];

  console.log("======== thief-book-turbo 模拟用户测试 ========");
  console.log(`测试集: ${target}（${files.length} 本书）\n`);

  let allOk = true;
  const reports = [];
  for (const f of files) {
    try {
      const r = await simulateUser(f);
      reports.push(r);
      console.log(fmtReport(r));
      allOk =
        allOk && r.page1Ok && r.nextOk && r.jumpOk && r.searchOk && r.bookmarkOk && r.bossKeyOk && r.reloadOk;
    } catch (e) {
      allOk = false;
      console.log(`${path.basename(f)}  FAIL  ->  ${e.message}`);
    }
  }

  console.log("\n========================================");
  console.log(`全部通过: ${allOk ? "YES" : "NO"}（${reports.length}/${files.length} 本完成）`);
  console.log("========================================");
  if (!allOk) process.exitCode = 1;
}

main();
