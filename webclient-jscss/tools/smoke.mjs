/*
 * 冒烟对比：同一套「假 Emby 环境」里分别跑「原样文件」和「dist 产物」，
 * 比较它们吐出的全局、console 输出和异常。两边行为一致 = 拆分/打包没改行为。
 *
 * 这个假环境只实现各脚本用到的 DOM/定时器表面，重点不是「功能对不对」
 * （那要靠真浏览器看页面），而是「同一段代码换个包装还做不做同样的事」。
 *
 * 用法：node tools/smoke.mjs [id ...]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeDom() {
  const make = (tag = 'div') => {
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      dataset: {},
      style: {
        setProperty() {},
        getPropertyValue() {
          return '';
        },
        removeProperty() {},
      },
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains() {
          return false;
        },
      },
      childNodes: [],
      children: [],
      attributes: {},
      parentNode: null,
      firstChild: null,
      nextSibling: null,
      appendChild(child) {
        this.childNodes.push(child);
        this.children.push(child);
        if (child && typeof child === 'object') child.parentNode = this;
        return child;
      },
      insertBefore(child) {
        return this.appendChild(child);
      },
      removeChild(child) {
        const i = this.childNodes.indexOf(child);
        if (i >= 0) this.childNodes.splice(i, 1);
        return child;
      },
      remove() {},
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
      },
      removeAttribute(k) {
        delete this.attributes[k];
      },
      hasAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k);
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      getElementsByTagName() {
        return [];
      },
      closest() {
        return null;
      },
      contains() {
        return false;
      },
      getBoundingClientRect() {
        return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 };
      },
      focus() {},
      blur() {},
      click() {},
      scrollTo() {},
      animate() {
        return { finished: Promise.resolve(), cancel() {}, onfinish: null, play() {} };
      },
      cloneNode: () => make(tag),
    };
    el.style.element = el;
    return el;
  };

  const body = make('body');
  const head = make('head');
  const documentElement = make('html');
  const doc = {
    readyState: 'complete',
    head,
    body,
    documentElement,
    title: 'Emby',
    location: { hash: '#/home', href: 'http://emby.local/web/index.html', pathname: '/web/index.html', search: '', origin: 'http://emby.local' },
    createElement: (tag) => make(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    createDocumentFragment: () => make('fragment'),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    elementFromPoint: () => null,
  };
  doc.defaultView = null;
  return { make, doc };
}

function makeContext() {
  const { make, doc } = makeDom();
  const logs = [];
  const timers = [];
  const record = (level) => (...args) => logs.push(level + ': ' + args.map((a) => safe(a)).join(' '));
  const api = {
    getCurrentUserId: () => 'user-1',
    serverId: () => 'server-1',
    getCurrentUser: () => ({ Id: 'user-1' }),
    getUrl: (path) => 'http://emby.local' + path,
    ajax: (opts) => {
      logs.push('ajax: ' + (opts && opts.url));
      if (opts && typeof opts.success === 'function') opts.success({ Items: [], TotalRecordCount: 0 });
      if (opts && typeof opts.complete === 'function') opts.complete();
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    getItem: (id, cb) => cb && cb(null),
    getCurrentItemId: () => '',
  };
  const win = {
    document: doc,
    console: { log: record('log'), warn: record('warn'), error: record('error'), info: record('info'), debug: record('debug') },
    setTimeout: (fn, ms) => {
      timers.push(['timeout', ms]);
      return timers.length;
    },
    clearTimeout: () => {},
    setInterval: (fn, ms) => {
      timers.push(['interval', ms]);
      return timers.length;
    },
    clearInterval: () => {},
    requestAnimationFrame: (fn) => {
      timers.push(['raf', 0]);
      return timers.length;
    },
    cancelAnimationFrame: () => {},
    location: doc.location,
    history: { replaceState() {}, pushState() {}, back() {} },
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', platform: 'Win32', maxTouchPoints: 0 },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 },
    MutationObserver: class {
      constructor(cb) {
        this.cb = cb;
      }
      observe() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
    IntersectionObserver: class {
      constructor(cb) {
        this.cb = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '', width: '0px', height: '0px', display: 'block', visibility: 'visible', opacity: '1', transform: 'none' }),
    Events: { on: () => {}, off: () => {}, trigger: () => {} },
    ApiClient: api,
    jQuery: undefined,
    innerWidth: 1600,
    innerHeight: 900,
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    performance: { now: () => 0 },
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  win.top = win;
  win.parent = win;
  win.scrollTo = () => {};
  const context = vm.createContext(win);
  return { win, doc, make, logs, timers, context };
}

function safe(value) {
  try {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (value instanceof Error) return value.name + ': ' + value.message;
    if (typeof value === 'object') return JSON.stringify(value).slice(0, 120);
    return String(value).slice(0, 120);
  } catch (error) {
    return '[unprintable]';
  }
}

/** 各脚本暴露的对外入口：载入后按顺序调用一遍，比较行为 */
const EXERCISE = {
  'preview-timeline': ['SJPPreviewTimeline'],
};

function run(plan, code) {
  const env = makeContext();
  const errors = [];
  const before = new Set(Object.keys(env.win));
  try {
    vm.runInContext(code, env.context, { timeout: 10000, filename: plan.id });
  } catch (error) {
    errors.push('load: ' + safe(error));
  }

  // 载入后调用对外入口（init / sync / tick / destroy）
  for (const name of EXERCISE[plan.id] || []) {
    const target = env.win[name];
    if (!target) continue;
    for (const method of ['init', 'sync', 'tick', 'start', 'mount', 'destroy']) {
      if (typeof target[method] === 'function') {
        try {
          target[method]({
            Features: { DailyRecommend: true, ActorWall: true, ExtraFanart: true, ActorStills: true },
            Settings: {
              HomeHeroItemCount: 4,
              HomeHeroStyle: 'spotlight',
              ActorWallRows: 1,
              ActorStillsDesktopColumns: 3,
              ActorStillsDesktopRows: 1,
            },
            apiClient: env.win.ApiClient,
            serverId: 'server-1',
            events: env.win.Events,
          });
        } catch (error) {
          errors.push(`${name}.${method}: ` + safe(error));
        }
      }
    }
  }

  const globals = Object.keys(env.win)
    .filter((k) => !before.has(k))
    .sort();
  return { globals, logs: env.logs, errors, timers: env.timers.length };
}

function compare(plan) {
  const sourceCode = readFileSync(resolve(root, plan.source), 'utf8');
  const distCode = readFileSync(join(root, 'dist', plan.dist), 'utf8');
  // src/<id>/main.js 这类 ESM 源码没有「原样单文件」可比（vm 里跑 import 直接语法错），跳过
  if (/^\s*import\s/m.test(sourceCode)) {
    console.log(`– ${plan.id.padEnd(18)} 跳过：source 是 ESM 模块，没有原样单文件可比`);
    return true;
  }
  const a = run(plan, sourceCode);
  const b = run(plan, distCode);

  const problems = [];
  const diffList = (label, x, y) => {
    const onlyA = x.filter((v) => !y.includes(v));
    const onlyB = y.filter((v) => !x.includes(v));
    if (onlyA.length) problems.push(`${label} 只在原文件：${onlyA.slice(0, 6).join(' | ')}`);
    if (onlyB.length) problems.push(`${label} 只在产物：${onlyB.slice(0, 6).join(' | ')}`);
    if (!onlyA.length && !onlyB.length && x.length !== y.length) {
      problems.push(`${label} 顺序/次数不同：${x.length} vs ${y.length}`);
    }
  };
  diffList('全局', a.globals, b.globals);
  diffList('异常', a.errors, b.errors);
  diffList('日志', a.logs, b.logs);
  if (a.timers !== b.timers) problems.push(`定时器数量 ${a.timers} vs ${b.timers}`);

  const tag = problems.length ? '✗' : '✓';
  const globals = b.globals.length ? b.globals.join(', ') : '(无)';
  console.log(`${tag} ${plan.id.padEnd(18)} 全局: ${globals}  日志 ${a.logs.length}/${b.logs.length}  异常 ${a.errors.length}/${b.errors.length}`);
  for (const p of problems.slice(0, 10)) console.log('    ' + p);
  return problems.length === 0;
}

const ids = process.argv.slice(2);
const plans = readdirSync(join(root, 'entries'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(root, 'entries', f), 'utf8')))
  .filter((p) => !ids.length || ids.includes(p.id));

let ok = true;
for (const plan of plans) ok = compare(plan) && ok;
process.exit(ok ? 0 : 1);
