/*
 * 时间格式化
 * ------------------------------------------------------------------------
 * pad2 / fmtTime（h:mm:ss）。
 * 原始位置：assets/preview-timeline/sjp-preview-timeline.js L191-L201
 * 导出：pad2, fmtTime
 */


// ---------------------------------------------------------------- 工具
function pad2(n) {
    return n < 10 ? "0" + n : String(n);
}

function fmtTime(seconds) {
    seconds = Math.max(0, Math.round(seconds || 0));
    var h = Math.floor(seconds / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    var s = seconds % 60;
    return (h ? h + ":" + pad2(m) : String(m)) + ":" + pad2(s);
}

export { pad2, fmtTime };
