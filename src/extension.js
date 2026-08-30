// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
const Book = require("./bookUtils");
const { commands, window, workspace, StatusBarAlignment } = require("vscode");
const { t } = require("./i18n");

// 优化点：常驻 StatusBarItem 替代每次 setStatusBarMessage
// 连续翻页只更新 .text，不重建消息、不闪烁、不抢其他扩展的状态栏消息
let statusBarItem = null;

function show(content, tooltip) {
  if (!content) return;
  if (!statusBarItem) {
    // 左侧对齐：把小说内容放在状态栏最左（"前面"），VSCode 内置的 Ln/Col/UTF-8/Markdown 在右
    statusBarItem = window.createStatusBarItem(StatusBarAlignment.Left, 200);
    statusBarItem.show();
  }
  statusBarItem.text = content;
  if (tooltip) {
    statusBarItem.tooltip = tooltip;
  }
}

// 配置变更时自动重载，免去手动执行 reloadBook
const AUTO_RELOAD_KEYS = [
  "thief-book-turbo.filePath",
  "thief-book-turbo.encoding",
  "thief-book-turbo.pageSize",
  "thief-book-turbo.isEnglish",
];

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  console.log(
    'Congratulations, your extension "thief-book-turbo" is now active!'
  );

  const getBook = () => new Book(context);

  context.subscriptions.push(
    // 老板键
    commands.registerCommand("thief-book-turbo.displayCode", () => {
      const book = getBook();
      show(book.displayCode(), t("tooltip.encoding", book.encoding));
    }),
    // 下一页
    commands.registerCommand("thief-book-turbo.getNextPage", () => {
      const book = getBook();
      show(book.getNextPage(), t("tooltip.encoding", book.encoding));
    }),
    // 上一页
    commands.registerCommand("thief-book-turbo.getPreviousPage", () => {
      const book = getBook();
      show(book.getPreviousPage(), t("tooltip.encoding", book.encoding));
    }),
    // 跳转某个页面
    commands.registerCommand("thief-book-turbo.getJumpingPage", async () => {
      const book = getBook();
      const content = await book.getJumpingPage();
      show(content, t("tooltip.encoding", book.encoding));
    }),
    // 重新加载数据（更换书籍时使用）
    commands.registerCommand("thief-book-turbo.reloadBook", async () => {
      const book = getBook();
      const content = await book.reloadBook();
      show(content, t("tooltip.encoding", book.encoding));
    }),
    // 添加书签
    commands.registerCommand("thief-book-turbo.addBookMark", async () => {
      const book = getBook();
      const message = await book.addBookMark();
      if (message) window.showInformationMessage(message);
    }),
    // 展示书签列表
    commands.registerCommand("thief-book-turbo.showBookMarkList", async () => {
      const book = getBook();
      const content = await book.getBookMarkList();
      if (typeof content === "string") {
        show(content, t("tooltip.encoding", book.encoding));
      }
    }),
    // 章节跳转
    commands.registerCommand("thief-book-turbo.jumpToChapter", async () => {
      const book = getBook();
      const content = await book.jumpToChapter();
      show(content, t("tooltip.encoding", book.encoding));
    }),
    // 全文搜索
    commands.registerCommand("thief-book-turbo.searchInBook", async () => {
      const book = getBook();
      const content = await book.searchInBook();
      show(content, t("tooltip.encoding", book.encoding));
    })
  );

  // 配置变更自动重载（filePath / encoding / pageSize / isEnglish）
  context.subscriptions.push(
    workspace.onDidChangeConfiguration((e) => {
      if (AUTO_RELOAD_KEYS.some((k) => e.affectsConfiguration(k))) {
        const book = getBook();
        book.init().then(() => {
          const b = getBook();
          if (b.text) {
            show(b.getJumpingPage(b.curr_page_number), t("tooltip.encoding", b.encoding));
          }
        });
      }
    })
  );

  if (statusBarItem) {
    context.subscriptions.push(statusBarItem);
  }

  // 激活时预加载书籍，加载完成后恢复到上次阅读位置
  getBook()
    .init()
    .then(() => {
      const book = getBook();
      if (book.text) {
        show(book.getJumpingPage(book.curr_page_number), t("tooltip.encoding", book.encoding));
      }
    });
}

// this method is called when your extension is deactivated
function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
