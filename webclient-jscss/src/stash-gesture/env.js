/*
 * 运行环境
 * ------------------------------------------------------------------------
 * 原文件是 Emby 客户端的 AMD 插件（`define(["playbackManager", "layoutManager"], …)`），
 * 迁移到「个性化管理」后由 CustomCssJS 的 `new Function(content)()` 直接执行，
 * 拿到的是同一个 window（客户端 WebView 与网页端都一样）。
 *
 * 模块路径（`Emby.importModule`）在此仓库里由各模块按需加载，见 20-modules.js。
 */

export const global = window;
export const doc = global.document;
