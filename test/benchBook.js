// 基准测试：加载《剑来》真实测内存 / 翻页流畅度 / 编码正确性
// 运行：node --expose-gc test/benchBook.js
"use strict";

const Module = require("module");
const origRequire = Module.prototype.require;
const path = require("path");
const fs = require("fs");

const configMap = {
  "thief-book-turbo.filePath":
    process.argv[2] || path.join(__dirname, "..", "data", "《剑 来 》（精校版全本）.txt"),
  "thief-book-turbo.pageSize": 50,
  "thief-book-turbo.isEnglish": false,
  "thief-book-turbo.encoding": "auto",
  "thief-book-turbo.lineBreak": " ",
  "thief-book-turbo.currPageNumber": 1,
};
const updatedConfig = {};

const mockVscode = {
  workspace: {
    getConfiguration: () => ({
      get: (k, d) => (k in configMap ? configMap[k] : d),
      update: async (k, v) => {
        updatedConfig[k] = v;
      },
    }),
    fs: {
      readFile: async (uri) => fs.readFileSync(uri),
    },
  },
  window: {
    showWarningMessage: () => {},
    showErrorMessage: () => {},
    showInformationMessage: () => {},
    showInputBox: async () => "1",
    createQuickPick: () => ({
      items: [],
      buttons: [],
      show: () => {},
      hide: () => {},
      onDidAccept: () => {},
      onDidTriggerButton: () => {},
      onDidTriggerItemButton: () => {},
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

function mem() {
  const m = process.memoryUsage();
  return {
    rss: m.rss / 1048576,
    heap: m.heapUsed / 1048576,
    external: m.external / 1048576,
    arrayBuffers: (m.arrayBuffers || 0) / 1048576,
  };
}

function fmt(m) {
  return `RSS ${m.rss.toFixed(1)}MB | heap ${m.heap.toFixed(1)}MB | external ${m.external.toFixed(1)}MB`;
}

async function main() {
  const filePath = configMap["thief-book-turbo.filePath"];
  const stat = fs.statSync(filePath);
  console.log("======== thief-book-turbo 基准测试 ========");
  console.log(`文件: ${path.basename(filePath)}`);
  console.log(`磁盘大小: ${(stat.size / 1048576).toFixed(2)} MB`);
  console.log(`文件头: ${fs.readFileSync(filePath).slice(0, 8).toString("hex")}`);

  // ---- 加载 ----
  const t0 = performance.now();
  const book = new Book({ globalState: { get: () => [], update: async () => {} } });
  await book.init();
  const loadMs = performance.now() - t0;

  console.log(`\n[加载] 耗时 ${loadMs.toFixed(0)} ms`);
  console.log(`[编码] 识别为 ${book.encoding}（源: 自动检测）`);
  console.log(`[全书] ${book.text.length} 字符 | 总页数 ${book.totalPage}`);
  console.log(`[加载后内存] ${fmt(mem())}`);

  // ---- 第一页乱码检查 ----
  const page1 = book.getJumpingPage(1);
  console.log(`\n[第1页预览] ${JSON.stringify(page1.slice(0, 60))}`);
  console.log(`[乱码检查] ${page1.includes("\uFFFD") ? "FAIL 含 U+FFFD 替换符" : "OK 无乱码"}`);

  // 抽几页做全内容乱码率检查
  const probes = [1, Math.floor(book.totalPage * 0.25), Math.floor(book.totalPage * 0.5), book.totalPage - 1];
  let bad = 0;
  for (const p of probes) {
    const c = book.getJumpingPage(p);
    const fffd = (c.match(/\uFFFD/g) || []).length;
    if (fffd > 0) bad++;
    console.log(`[乱码抽样] 第 ${p} 页 U+FFFD 数量: ${fffd}`);
  }
  console.log(`[乱码抽样] ${bad === 0 ? "OK 抽样页全部无乱码" : "FAIL 存在乱码页"}`);

  // ---- 翻页性能 ----
  const N = 2000;
  const t1 = performance.now();
  for (let i = 0; i < N; i++) book.getNextPage();
  const nextMs = (performance.now() - t1) / N;
  console.log(`\n[下一页] 连续 ${N} 次平均 ${nextMs.toFixed(3)} ms/次`);

  const t2 = performance.now();
  for (let i = 0; i < N; i++) book.getPreviousPage();
  const prevMs = (performance.now() - t2) / N;
  console.log(`[上一页] 连续 ${N} 次平均 ${prevMs.toFixed(3)} ms/次`);

  const t3 = performance.now();
  for (let i = 0; i < 200; i++) {
    book.getJumpingPage(Math.floor(Math.random() * book.totalPage) + 1);
  }
  const jumpMs = (performance.now() - t3) / 200;
  console.log(`[跳页] 200 次随机跳转平均 ${jumpMs.toFixed(3)} ms/次`);

  // ---- 常驻内存（GC 后）----
  if (global.gc) {
    global.gc();
    global.gc();
  }
  console.log(`\n[GC 后常驻内存] ${fmt(mem())}`);
  console.log("============================================");
}

main().catch((e) => {
  console.error("基准测试失败:", e);
  process.exit(1);
});
