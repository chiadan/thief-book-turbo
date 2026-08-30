// 运行时国际化：根据 vscode.env.language 在中文/英文之间切换。
// 与 package.nls.json (英文 fallback) + package.nls.zh-CN.json (中文) 配合：
// - 静态文案（命令标题、配置描述）由 VSCode 通过 nls 包自动处理
// - 动态文案（状态栏 tooltip、错误消息、输入框提示、QuickPick 文本等）通过本模块
const { env } = require("vscode");

// 英文 (fallback，与 package.nls.json 一致)
const en = {
  "warning.noFilePath": "Please set the TXT book path in settings.",
  "error.readFailed": "Failed to read book: ",
  "loading": "Book is loading, please wait...",
  "noBook": "Please load a book via the \"Reload\" command first.",
  "input.pageNumber": "Enter a page number",
  "input.pageNumberEmpty": "Please enter a page number",
  "input.pageNumberInvalid": "Please enter a number",
  "input.bookmarkDesc": "Enter a bookmark description",
  "input.bookmarkDescEmpty": "Please enter a bookmark description",
  "input.keyword": "Enter a keyword to search",
  "input.keywordEmpty": "Please enter a keyword",
  "search.notFound": (k) => `Not found: ${k}`,
  "search.resultsTitle": (n) => `Found ${n} match(es) (max 50), pick one to jump`,
  "chapter.title": (n) => `${n} chapters, pick one to jump`,
  "chapter.notFound": "No chapters detected (need the pattern \"第X章/回/卷/节\").",
  "bookmark.added": (title) => `Bookmark added for ${title}`,
  "bookmark.none": "No bookmarks",
  "bookmark.deleted": "Bookmark deleted",
  "bookmark.allDeleted": "All bookmarks deleted",
  "tooltip.encoding": (enc) => `Encoding: ${enc}`,
};

// 中文
const zhCN = {
  "warning.noFilePath": "请在设置中填写 TXT 小说路径。",
  "error.readFailed": "书籍读取失败: ",
  "loading": "书籍加载中，请稍候…",
  "noBook": "请先通过「重新加载」加载书籍。",
  "input.pageNumber": "请输入页码",
  "input.pageNumberEmpty": "请输入页码",
  "input.pageNumberInvalid": "请输入数字",
  "input.bookmarkDesc": "请输入书签描述",
  "input.bookmarkDescEmpty": "请输入书签描述",
  "input.keyword": "请输入要搜索的关键词",
  "input.keywordEmpty": "请输入关键词",
  "search.notFound": (k) => `未找到「${k}」`,
  "search.resultsTitle": (n) => `找到 ${n} 处（最多显示 50 处），选择跳转`,
  "chapter.title": (n) => `共 ${n} 章，选择跳转`,
  "chapter.notFound": "未识别到章节（需包含“第X章/回/卷/节”格式）",
  "bookmark.added": (title) => `为 ${title} 添加书签成功`,
  "bookmark.none": "没有书签",
  "bookmark.deleted": "删除书签成功",
  "bookmark.allDeleted": "删除所有书签成功",
  "tooltip.encoding": (enc) => `编码: ${enc}`,
};

const bundles = { en, "zh-cn": zhCN, "zh": zhCN };

let cachedLang = null;
function currentLang() {
  if (cachedLang !== null) return cachedLang;
  try {
    const lang = String(env.language || "").toLowerCase();
    cachedLang = lang.startsWith("zh") ? "zh-cn" : "en";
  } catch (_e) {
    cachedLang = "en";
  }
  return cachedLang;
}

/** 翻译函数：t('input.pageNumber') 或 t('search.notFound', keyword) */
function t(key, ...args) {
  const lang = currentLang();
  const bundle = bundles[lang] || bundles.en;
  const v = bundle[key] ?? bundles.en[key] ?? key;
  return typeof v === "function" ? v(...args) : v;
}

/** 测试钩子：注入语言而无需 mock vscode.env */
function setLanguageForTest(lang) {
  cachedLang = lang;
}

module.exports = { t, currentLang, setLanguageForTest };
