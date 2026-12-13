/**
 * 生成 ExtendScript 代码的小工具。
 * 注意：AE 的 ExtendScript 是 ES3，生成的所有代码都不能用箭头函数、
 * const/let、模板字符串、JSON、Array.prototype.map 等现代语法。
 */

/** 把任意 JSON 值变成合法的 JS 字面量（同时处理 U+2028/2029） */
export function lit(value) {
  const json = JSON.stringify(value);
  return (json === undefined ? "undefined" : json)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : String(fallback);
}

/** 包装成带 return 的 IIFE，面板用 new Function(body) 执行后可直接拿到返回值 */
export function wrap(body) {
  return `return (function(){\n${body}\n})();`;
}

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
    d.getMinutes()
  )}${p(d.getSeconds())}`;
}
