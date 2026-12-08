/*
 * 运行环境
 * ------------------------------------------------------------------------
 * 本条目由 CustomCssJS 的 `new Function(content)()` 直接执行，拿到的是网页端/客户端
 * WebView 的同一个 window；包成 ESM 只是为了本地拆分与构建，产物仍是单文件 IIFE。
 */

export const global = window;
export const doc = global.document;
