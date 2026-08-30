// 文本编码检测与解码模块
// 不依赖 vscode API，可在纯 Node 环境下单测（test/runEncodingTest.js）
// 依赖：jschardet（检测编码）+ iconv-lite（转码），均为纯 JS 开源库
const jschardet = require("jschardet");
const iconv = require("iconv-lite");

// jschardet 返回的编码名 -> iconv-lite 支持的编码名
const DETECT_TO_ICONV = {
  "UTF-8": "utf-8",
  "UTF-16LE": "utf-16le",
  "UTF-16BE": "utf-16be",
  "GB2312": "gbk", // gbk 是 gb2312 的超集，统一按 gbk 解码更稳
  "GBK": "gbk",
  "GB18030": "gb18030",
  "BIG5": "big5",
  "Shift_JIS": "shift_jis",
  "EUC-JP": "euc-jp",
  "EUC-KR": "euc-kr",
  "ISO-8859-1": "iso-8859-1",
  "ISO-8859-2": "iso-8859-2",
  "ISO-8859-5": "iso-8859-5",
  "ISO-8859-6": "iso-8859-6",
  "ISO-8859-7": "iso-8859-7",
  "ISO-8859-8": "iso-8859-8",
  "ISO-8859-9": "iso-8859-9",
  "windows-1250": "win1250",
  "windows-1251": "win1251",
  "windows-1252": "win1252",
  "windows-1253": "win1253",
  "windows-1254": "win1254",
  "windows-1255": "win1255",
  "windows-1256": "win1256",
  "windows-1257": "win1257",
  "windows-1258": "win1258",
  "TIS-620": "tis-620",
  "KOI8-R": "koi8-r",
  "KOI8-U": "koi8-u",
  "IBM866": "ibm866",
  "MacRoman": "macintosh",
  "ascii": "ascii",
};

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

// 性能优化：编码检测只采样文件前 64KB，检测结果与全量几乎一致，但避免对
// 数十 MB 的大文件做全量统计（《剑来》12MB 全量检测约 3 秒，采样后 <10ms）
const DETECT_SAMPLE_BYTES = 64 * 1024;
// UTF-8 严格校验也采样前 1MB，足以排除 GBK/Big5 等非 UTF-8 文件
const UTF8_CHECK_BYTES = 1024 * 1024;
// 异步分片解码的块大小与"向后找换行避免切半字"的最大扩展量
const DEFAULT_CHUNK_BYTES = 1024 * 1024;
const CHUNK_MAX_EXTEND = 16 * 1024;

/**
 * 检测 BOM，返回对应编码名（utf-8 / utf-16le / utf-16be）或 null
 */
function detectBom(buffer) {
  if (buffer.length >= 3 && startsWith(buffer, UTF8_BOM)) return "utf-8";
  if (buffer.length >= 2 && startsWith(buffer, UTF16LE_BOM)) return "utf-16le";
  if (buffer.length >= 2 && startsWith(buffer, UTF16BE_BOM)) return "utf-16be";
  return null;
}

function startsWith(buffer, bytes) {
  for (let i = 0; i < bytes.length; i++) {
    if (buffer[i] !== bytes[i]) return false;
  }
  return true;
}

/**
 * 把 jschardet 的编码名归一化为 iconv-lite 支持的编码名
 */
function normalizeEncoding(raw) {
  if (!raw) return null;
  const mapped = DETECT_TO_ICONV[raw];
  if (mapped) return mapped;
  const lower = raw.toLowerCase();
  return iconv.encodingExists(lower) ? lower : null;
}

/**
 * 严格 UTF-8 校验：采样前 1MB，合法则返回 true（足以区分 GBK/Big5 等非 UTF-8 文件）
 */
function isStrictUtf8(buffer) {
  try {
    const sample =
      buffer.length > UTF8_CHECK_BYTES
        ? buffer.subarray(0, UTF8_CHECK_BYTES)
        : buffer;
    new TextDecoder("utf-8", { fatal: true }).decode(sample);
    return true;
  } catch (_e) {
    return false;
  }
}

/**
 * 解码质量评分：分数越低越像正常文本（U+FFFD 替换符、罕见控制字符视为错误信号）
 */
function evaluateQuality(text) {
  let score = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0xfffd) score += 10;
    else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) score += 3;
  }
  return score;
}

/**
 * 去除 BOM 后按指定编码解码。UTF-16 奇数长度等异常不抛错，尽量返回可读文本。
 * @param {Buffer} buffer
 * @param {string} encoding
 * @param {boolean} stripBom 是否允许剥离 BOM（分片解码时仅第一片为 true）
 */
function decodeWithStripBom(buffer, encoding, stripBom = true) {
  let b = buffer;
  if (stripBom) {
    const bom = detectBom(buffer);
    if (bom === "utf-8" && buffer.length >= 3) b = buffer.subarray(3);
    else if (bom === "utf-16le" && buffer.length >= 2) b = buffer.subarray(2);
    else if (bom === "utf-16be" && buffer.length >= 2) b = buffer.subarray(2);
  }

  try {
    if ((encoding === "utf-16le" || encoding === "utf-16be") && b.length % 2 !== 0) {
      b = b.subarray(0, b.length - 1);
    }
    return iconv.decode(b, encoding);
  } catch (_e) {
    try {
      return iconv.decode(b, "utf-8");
    } catch (_e2) {
      return "";
    }
  }
}

/**
 * 编码解析（检测阶段，不解码）：返回解码应使用的编码与来源。
 * @param {Buffer} buffer
 * @param {string} encodingSetting "auto" 或手动编码名
 * @returns {{encoding: string, source: string, confidence: number, original?: string}}
 */
function resolveEncoding(buffer, encodingSetting) {
  // 1. 手动指定编码（用户强制，用于自动检测失败的情况）
  if (encodingSetting && encodingSetting !== "auto") {
    const enc = encodingSetting.toLowerCase();
    if (!iconv.encodingExists(enc)) {
      throw new Error(`不支持的编码: ${encodingSetting}`);
    }
    return { encoding: enc, source: "manual", confidence: 1 };
  }

  // 2. BOM 优先（最可靠的信号）
  const bom = detectBom(buffer);
  if (bom) {
    return { encoding: bom, source: "bom", confidence: 1 };
  }

  // 3. 合法 UTF-8 直接按 UTF-8（纯英文/UTF-8 文件不受置信度影响）
  if (isStrictUtf8(buffer)) {
    return { encoding: "utf-8", source: "detect", confidence: 1 };
  }

  // 4. jschardet 检测（此时基本可判定非 UTF-8，如 GBK/Big5 等）
  let detection = null;
  try {
    const sample =
      buffer.length > DETECT_SAMPLE_BYTES ? buffer.subarray(0, DETECT_SAMPLE_BYTES) : buffer;
    detection = jschardet.detect(sample);
  } catch (_e) {
    detection = null;
  }
  const raw = detection && detection.encoding ? detection.encoding : null;
  const confidence = detection && typeof detection.confidence === "number" ? detection.confidence : 0;
  const normalized = normalizeEncoding(raw);

  // 置信度高才信任检测结果；小样本（几 KB）检测经常不准，宁可靠后
  if (normalized && iconv.encodingExists(normalized) && confidence >= 0.8) {
    return { encoding: normalized, source: "detect", confidence, original: raw };
  }

  // 5. 置信度过低或无结果：回退链（含检测候选）逐个尝试并挑选质量最好的
  const fallbackChain = ["utf-8", "gbk", "big5"];
  if (normalized && iconv.encodingExists(normalized) && !fallbackChain.includes(normalized)) {
    fallbackChain.push(normalized);
  }
  let best = null;
  for (const enc of fallbackChain) {
    const text = decodeWithStripBom(buffer, enc);
    const score = evaluateQuality(text);
    if (!best || score < best.score) {
      best = { text, encoding: enc, score };
    }
  }
  return { encoding: best.encoding, source: "fallback", confidence, original: raw };
}

/**
 * 同步解码（小文件 / 测试用）
 */
function decodeBook(buffer, encodingSetting) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const resolved = resolveEncoding(buf, encodingSetting);
  const text = decodeWithStripBom(buf, resolved.encoding);
  return { text, encoding: resolved.encoding, confidence: resolved.confidence, source: resolved.source, original: resolved.original };
}

/**
 * 异步分片解码：按 chunkSize 分块解码，块之间让出事件循环（setImmediate），
 * 避免大文件（1250 万字）解码时冻结扩展宿主 UI。
 *
 * 分片边界处理：
 * - UTF-16：按偶数块切（2 字节对齐，天然不切半字符）
 * - 其他编码：块边界向后扩展到最近的换行（单字节 0x0A，不会出现在多字节字符内部），
 *   若 CHUNK_MAX_EXTEND 内无换行（超长行）则硬切，最坏情况仅该页出现少量替换符
 *
 * @param {Buffer|Uint8Array} buffer
 * @param {string} encodingSetting
 * @param {{chunkSize?: number, onProgress?: (decodedChars: number) => void}} [options]
 * @returns {Promise<{text: string, encoding: string, source: string, confidence: number, original?: string}>}
 */
async function decodeBookAsync(buffer, encodingSetting, options = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const chunkSize = options.chunkSize || DEFAULT_CHUNK_BYTES;
  const onProgress = options.onProgress || (() => {});

  // 检测阶段（采样，很快）仍同步执行
  const resolved = resolveEncoding(buf, encodingSetting);
  const encoding = resolved.encoding;
  const isUtf16 = encoding === "utf-16le" || encoding === "utf-16be";

  const parts = [];
  let pos = 0;
  let first = true;
  while (pos < buf.length) {
    let end = Math.min(pos + chunkSize, buf.length);
    if (end < buf.length) {
      if (isUtf16) {
        // UTF-16：2 字节对齐
        if (end % 2 !== 0) end -= 1;
      } else {
        // 向后扩展到最近换行，避免切半多字节字符
        const nl = buf.indexOf(0x0a, end);
        if (nl !== -1 && nl - end <= CHUNK_MAX_EXTEND) {
          end = nl + 1;
        }
      }
    }
    parts.push(decodeWithStripBom(buf.subarray(pos, end), encoding, first));
    first = false;
    pos = end;
    if (pos < buf.length) {
      // 让出事件循环，UI 保持响应
      await new Promise((r) => setImmediate(r));
      onProgress(pos);
    }
  }

  return {
    text: parts.join(""),
    encoding,
    source: resolved.source,
    confidence: resolved.confidence,
    original: resolved.original,
  };
}

module.exports = {
  decodeBook,
  decodeBookAsync,
  resolveEncoding,
  detectBom,
  normalizeEncoding,
  evaluateQuality,
  DETECT_SAMPLE_BYTES,
};
