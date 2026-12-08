/*
 * 冒烟测试：stub 最小 DOM + 原生 emby-slider + Emby.importModule，
 * 直接执行 dist 产物（IIFE）验证 seek 手势驱动原生进度条。
 *
 * 用法：node tools/gesture-smoke.mjs [dist/stash-gesture.js 路径]
 *
 * 与老版（emby-client/tools/gesture-smoke-test.js）的区别：
 *   · 老版的输入是 AMD 插件，靠注入 define 拿依赖；
 *   · 服务端注入版没有 AMD 上下文，stub 的是 Emby.importModule，
 *     并且多等一拍让 Promise 链把 touch 监听装上。
 *
 * 拖动必须分步（每步 16ms，模拟 60Hz touchmove）：seek 的灵敏度按手速算，
 * 一步甩到终点会被当成「极快」吃满增益，测不出真实手感。
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(process.argv[2] || join(HERE, 'dist', 'stash-gesture.js'), 'utf8');

function makeEl(tag) {
    const el = {
        tagName: tag, id: '', className: '', textContent: '', innerHTML: '',
        style: { cssText: '' }, children: [],
        classList: {
            _s: new Set(),
            add(c) { this._s.add(c); },
            remove(c) { this._s.delete(c); },
            contains(c) { return this._s.has(c); }
        },
        appendChild(c) { this.children.push(c); if (c && c.id) byId[c.id] = c; return c; },
        querySelector() { return null; },
        getAttribute() { return null; }
    };
    return el;
}

const byId = {};
const handlers = {};
const body = makeEl('body');
const head = makeEl('head');
byId.body = body;
byId.head = head;

// ---- 原生 OSD 进度条（emby-slider）桩 ----
const slider = {
    value: 10, min: 0, max: 100, dragging: false, disabled: false,
    calls: [],
    beginEditing(v) { this.dragging = true; this.value = v; this.calls.push(['begin', v]); },
    setValue(v) { this.value = v; this.calls.push(['set', v]); },
    endEditing(triggerChange, v) {
        this.dragging = false;
        if (triggerChange) { this.value = v; this.calls.push(['change', v]); }
        this.calls.push(['endediting']);
    },
    cancelEditing() { this.dragging = false; this.calls.push(['cancel']); }
};

const views = { previewOpen: false, bottom: null };
const documentStub = {
    head, body,
    createElement: makeEl,
    getElementById: (id) => byId[id] || null,
    querySelector: (sel) => {
        if (sel === '.videoOsdPositionSlider') return slider;
        if (sel === '.sjpPtlOpen') return views.previewOpen ? { id: 'ptl' } : null;
        if (sel === '.videoOsdBottom') return views.bottom;
        return null;
    },
    addEventListener: (ev, fn) => { handlers[ev] = fn; }
};

// ---- playbackManager 桩：1 秒 = 1e7 ticks（.NET TimeSpan；osdcontroller.getStep 亦按 1e7 算）----
const TPS = 10000000;
let durSec = 600;
let curSec = 60;
const setMedia = (cur, dur) => { curSec = cur; durSec = dur; };
let rate = 1, vol = 50, br = 50;
const calls = { setPlaybackRate: [] };
const player = { isLocalPlayer: true };
const playbackManager = {
    getCurrentPlayer: () => player,
    isPlayingVideo: () => true,
    getCurrentTicks: () => Math.round(curSec * TPS),
    duration: () => Math.round(durSec * TPS),
    seekPercent: () => { /* 由原生 change 事件触发，这里只记录滑块值 */ },
    getPlaybackRate: () => rate,
    setPlaybackRate: (r) => { calls.setPlaybackRate.push(r); rate = r; },
    getVolume: () => vol,
    setVolume: (v) => { vol = v; },
    getBrightness: () => br,
    setBrightness: (v) => { br = v; }
};

const vibrated = [];
const windowStub = {
    innerWidth: 1000,
    innerHeight: 2000,
    document: documentStub,
    navigator: { vibrate: (ms) => vibrated.push(ms), maxTouchPoints: 5 },
    Emby: {
        importModule: (path) => {
            if (path.indexOf('playbackmanager') >= 0) return Promise.resolve(playbackManager);
            if (path.indexOf('layoutmanager') >= 0) return Promise.resolve({ tv: false });
            if (path.indexOf('viewmanager') >= 0) return Promise.resolve({ currentViewController: () => ({ showOsd() {} }) });
            return Promise.reject(new Error('unknown module ' + path));
        }
    }
};

const sandbox = {
    window: windowStub,
    document: documentStub,
    navigator: windowStub.navigator,
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Promise, Date, Math, isFinite, parseInt, JSON
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'stash-gesture.js' });

const ts = (x, y, target) => handlers.touchstart({ touches: [{ clientX: x, clientY: y }], target });
const tm = (x, y) => handlers.touchmove({ touches: [{ clientX: x, clientY: y }] });
const te = (x, y) => handlers.touchend({ touches: [{ clientX: x, clientY: y }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let curX = 0, curY = 0;
const down = (x, y, target) => { curX = x; curY = y; ts(x, y, target); };
const up = (x, y) => { curX = x; curY = y; te(x, y); };
// 分步拖动：真实 touchmove 约 16ms 一帧，速度 = stepPx/ms px/ms 决定动态增益，
// 慢速（<0.15）走 SEEK_GAIN_SLOW，快速（>0.9）走 SEEK_GAIN_FAST。
async function swipe(x2, y2, stepPx = 50, ms = 16) {
    const dx = x2 - curX, dy = y2 - curY;
    const dist = Math.max(Math.abs(dx), Math.abs(dy));
    const n = Math.max(1, Math.ceil(dist / stepPx));
    for (let i = 1; i <= n; i++) {
        await sleep(ms);
        tm(curX + (dx * i) / n, curY + (dy * i) / n);
    }
    curX = x2; curY = y2;
}

let fail = 0, total = 0;
function check(name, cond, extra) {
    total++;
    console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + extra : ''));
    if (!cond) fail++;
}
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;

(async () => {
    await sleep(30);   // 等 whenReady → layout → playbackManager 的 Promise 链装好监听
    check('touchstart 监听已安装', typeof handlers.touchstart === 'function');

    // 600s 片一屏跨度 = clamp(120, 60, 900) = 120s（满屏 = 片长 1/5）
    // 快划（每步 50px / 16ms ≈ 3.1 px/ms）吃满 3 倍增益；慢拖（4px / 16ms = 0.25）约 0.8 倍。

    // 1) 快划半屏 = 500px × 3 = 180s = +30% → 40%
    slider.calls.length = 0;
    setMedia(60, 600);
    down(100, 1000);
    await swipe(600, 1010);
    check('半屏快划调用 beginEditing', slider.calls.length > 0 && slider.calls[0][0] === 'begin', JSON.stringify(slider.calls));
    check('600s 片半屏快划 => 40%（120s/屏 × 3 倍）', near(slider.value, 40), slider.value);
    check('原生 dragging 置位', slider.dragging === true);
    up(600, 1010);
    const ch = slider.calls.filter((c) => c[0] === 'change').pop();
    check('松手走原生 endEditing(true, pct)', !!ch && near(ch[1], 40), JSON.stringify(ch));
    check('松手已退出 dragging', slider.dragging === false);
    check('松手震动 10ms', vibrated.includes(10));

    // 2) 整屏快划 = 1000px × 3 = 360s = +60% → 70%
    slider.calls.length = 0;
    setMedia(60, 600);
    down(0, 1000); await swipe(1000, 1000); up(1000, 1000);
    check('整屏快划 => 70%', near(slider.value, 70), slider.value);

    // 3) 反向整屏被夹到片头 0%
    slider.calls.length = 0;
    setMedia(60, 600);
    down(1000, 1000); await swipe(0, 1000); up(0, 1000);
    check('反向整屏 => 0%（夹住）', near(slider.value, 0), slider.value);

    // 4) 拖到片尾被夹到 100%
    slider.calls.length = 0;
    setMedia(570, 600);
    down(0, 1000); await swipe(1000, 1000); up(1000, 1000);
    check('正向整屏 => 100%（夹住）', near(slider.value, 100), slider.value);

    // 5) 跨度随片长放大：2h 片 → 900s/屏（上限），半屏快划 = 1350s = 18.75% → 28.75%
    slider.calls.length = 0;
    setMedia(720, 7200);
    down(0, 500); await swipe(500, 500); up(500, 500);
    check('7200s 片半屏快划 => 28.75%（900s/屏 × 3）', near(slider.value, 28.75, 0.6), slider.value);

    // 6) 短片走 60s 下限：180s 片半屏快划 = 90s = 50% → 60%
    slider.calls.length = 0;
    setMedia(18, 180);
    down(0, 500); await swipe(500, 500); up(500, 500);
    check('180s 片半屏快划 => 60%（60s 下限 × 3）', near(slider.value, 60, 0.6), slider.value);

    // 7) 竖滑仍归音量/亮度，不碰滑块
    slider.calls.length = 0; vol = 50; br = 50;
    setMedia(60, 600);
    down(800, 1000); await swipe(805, 500); up(805, 500);
    check('右半屏上滑 500px => 音量 80', vol === 80, vol);
    down(200, 1000); await swipe(195, 500); up(195, 500);
    check('左半屏上滑 500px => 亮度 80', br === 80, br);
    check('竖滑没碰原生滑块', slider.calls.length === 0, JSON.stringify(slider.calls));

    // 8) 15px 抖动不算滑动
    slider.calls.length = 0;
    down(500, 1000); await swipe(510, 1010); up(510, 1010);
    check('15px 抖动不 seek', slider.calls.length === 0, JSON.stringify(slider.calls));

    // 9) 落在 OSD 自带滑块上的拖动让给 OSD
    slider.calls.length = 0;
    const osdTarget = { tagName: 'DIV', classList: { contains: (c) => c === 'sliderContainer' }, parentNode: null };
    down(500, 1800, osdTarget);
    await swipe(900, 1800);
    up(900, 1800);
    check('OSD 滑块上拖动不触发手势', slider.calls.length === 0, JSON.stringify(slider.calls));

    // 9b) 预览时间轴打开时整块让位
    slider.calls.length = 0;
    views.previewOpen = true;
    down(100, 1000); await swipe(900, 1000); up(900, 1000);
    check('预览面板打开时不 seek', slider.calls.length === 0, JSON.stringify(slider.calls));
    views.previewOpen = false;

    // 10) 边缘续拖：顶到右边缘（clientX ≥ 0.9w）按住 700ms 应继续推进
    slider.calls.length = 0;
    setMedia(60, 600);
    down(500, 1000);
    await swipe(950, 1000);               // dx=450 快划 → +162s = +27% → 37%
    check('顶边缘瞬时值 37%', near(slider.value, 37, 0.6), slider.value);
    await sleep(150);                     // 还没到 400ms 驻留门槛
    check('400ms 内不加速', near(slider.value, 37, 0.6), slider.value);
    await sleep(550);                     // 累计 700ms → 加速约 300ms × 120s/s × 0.2 ≈ +7s = +1.2%
    const accelerated = slider.value;
    check('驻留后按 0.2 倍/秒推进（约 +1.2%）', accelerated > 37.6 && accelerated < 39.2, accelerated);
    up(950, 1000);
    const committed = slider.value;
    check('松手提交加速后的位置', near(committed, accelerated, 0.2), committed + ' vs ' + accelerated);
    await sleep(200);
    check('松手后定时器已停', near(slider.value, committed, 0.2), slider.value);

    // 11) 顶到边缘但很快松手 → 不加速
    slider.calls.length = 0;
    setMedia(60, 600);
    down(500, 1000); await swipe(950, 1000); up(950, 1000);
    check('边缘快速松手 => 37%（未加速）', near(slider.value, 37, 0.6), slider.value);

    // 12) 动态灵敏度：同样 100px，快划明显比慢拖走得远
    slider.calls.length = 0;
    setMedia(60, 600);
    down(200, 1000); await swipe(300, 1000, 50); up(300, 1000);
    const fastVal = slider.value;
    check('快划 100px => 16%（+6%）', near(fastVal, 16, 0.5), fastVal);

    slider.calls.length = 0;
    setMedia(60, 600);
    down(200, 1000); await swipe(300, 1000, 4); up(300, 1000);
    const slowVal = slider.value;
    check('慢拖 100px => 约 11.6%（更精细）', slowVal > 11.2 && slowVal < 12.5, slowVal);
    check('快划比慢拖走得远 3% 以上', fastVal - slowVal > 3, fastVal + ' vs ' + slowVal);

    // 13) 长按 2x 优先，横滑不再 seek
    calls.setPlaybackRate.length = 0; slider.calls.length = 0;
    setMedia(60, 600);
    down(500, 1000);
    await sleep(750);
    check('长按 => 2x', calls.setPlaybackRate[0] === 2, JSON.stringify(calls.setPlaybackRate));
    check('2× 角标显示', !!byId.stashGestureMultiply && byId.stashGestureMultiply.classList.contains('show'));
    await swipe(950, 1010);
    check('长按后横滑不 seek', slider.calls.length === 0, JSON.stringify(slider.calls));
    up(950, 1010);
    check('松手还原 1x', calls.setPlaybackRate[1] === 1, JSON.stringify(calls.setPlaybackRate));
    check('松手后角标隐藏', !byId.stashGestureMultiply.classList.contains('show'));

    console.log(fail ? '\n' + fail + '/' + total + ' FAILED' : '\nALL PASS (' + total + ' 项)');
    process.exit(fail ? 1 : 0);
})();
