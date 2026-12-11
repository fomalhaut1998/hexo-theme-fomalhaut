'use strict';
// Run: node --test tools/tests/perf-tier2.test.cjs
// 回归测试：验证 2026-12-07 第二层性能优化：
//   1. effects.js 星空 Canvas 零 getComputedStyle 回流、定时 30fps 节流、延后启动与交互即时唤醒
//   2. function.styl 背景淡入 4s -> 1s
//   3. ping-route.js IntersectionObserver 可见时探测 + sessionStorage 短期缓存 + 点击强制重测
//   4. search-lazy.js 悬停/聚焦意图预取（不再首屏自动 prefetch）+ 点击依然正常加载
//   5. iconfont-sprite.min.js 完整覆盖全站已渲染的所有非内置 SVG 图标，且优先级与原 4 包一致
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1. effects.js 星空：零 getComputedStyle 回流、load 后延后启动、按帧间隔定时唤醒、切后台/切浅色立刻停止', () => {
  const src = read('source/js/modules/effects.js');
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(codeOnly, /getComputedStyle/, 'effects.js 代码中不应再调用 getComputedStyle 触发强制回流');

  // VM 实测运行生命周期
  const timers = new Map();
  let nextTimer = 1, now = 0, rafs = new Map(), nextRaf = 1, drawCalls = 0, ctxCreated = 0;
  const docListeners = {}, winListeners = {}, observers = [];

  const universeEl = {
    id: 'universe',
    style: { display: 'block' },
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getContext() {
      ctxCreated++;
      return {
        clearRect() { drawCalls++; },
        beginPath() {}, arc() {}, closePath() {}, fill() {}, fillRect() {},
        fillStyle: ''
      };
    }
  };
  let theme = 'dark';
  const docEl = { getAttribute: (k) => (k === 'data-theme' ? theme : null) };
  const doc = {
    readyState: 'interactive',
    hidden: false,
    documentElement: docEl,
    body: { clientWidth: 1440 },
    getElementById: (id) => (id === 'universe' ? universeEl : null),
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    document: doc,
    addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
    requestAnimationFrame(fn) { const id = nextRaf++; rafs.set(id, fn); return id; },
    cancelAnimationFrame(id) { rafs.delete(id); }
  };
  class MO {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
  }
  const setT = (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, at: now + (ms || 0) }); return id; };
  const clrT = (id) => { timers.delete(id); };
  const runRafs = () => { const list = [...rafs.values()]; rafs.clear(); list.forEach((f) => f(now)); };
  const advance = (ms) => {
    const end = now + ms;
    while (true) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at);
      if (!due.length) break;
      const [id, t] = due[0];
      timers.delete(id);
      now = t.at;
      t.fn();
    }
    now = end;
  };

  const ctx = vm.createContext({
    window: win, document: doc, MutationObserver: MO,
    setTimeout: setT, clearTimeout: clrT
  });
  vm.runInContext(src, ctx);

  // load 前不提前初始化、不抢首屏绘制
  assert.equal(ctxCreated, 0, 'window.load 前不应抢先初始化 canvas');
  assert.equal(drawCalls, 0);
  assert.equal(rafs.size, 0);

  // 触发 window.load -> 350ms 后才启动
  (winListeners.load || []).forEach((fn) => fn());
  advance(300);
  assert.equal(drawCalls, 0, '350ms 延迟前不应起画');
  advance(60);
  assert.equal(rafs.size, 1, '延迟到期后应排队 1 帧 rAF');
  runRafs();
  assert.equal(ctxCreated, 1);
  assert.equal(drawCalls, 1, '首帧应完成一次星空绘制');
  // 绘制完后不是立刻再排 rAF（避免 120Hz 空转），而是等 ~33ms 定时器
  assert.equal(rafs.size, 0, '绘制后应由 33ms 定时器节流唤醒，而非每帧空跑 rAF');

  // 34ms 后定时唤醒排下一帧 rAF
  advance(34);
  assert.equal(rafs.size, 1);
  runRafs();
  assert.equal(drawCalls, 2);

  // 切到浅色主题立刻停掉全部定时器与 rAF
  theme = 'light';
  observers.find((o) => o.target === docEl).cb([]);
  assert.equal(rafs.size, 0);
  advance(500);
  assert.equal(drawCalls, 2, '浅色模式下不应继续绘制');

  // 切回暗色立刻恢复
  theme = 'dark';
  observers.find((o) => o.target === docEl).cb([]);
  assert.equal(rafs.size, 1);
  runRafs();
  assert.equal(drawCalls, 3, '切回暗色应立刻恢复绘制');

  // 切后台立刻停止
  doc.hidden = true;
  (docListeners.visibilitychange || []).forEach((fn) => fn());
  assert.equal(rafs.size, 0);
  advance(500);
  assert.equal(drawCalls, 3, '隐藏标签页不应继续绘制');
});

test('2. 背景淡入时长已从 4s 缩短为 1s，同时保留淡入动画', () => {
  const styl = read('themes/fomalhaut/source/css/_global/function.styl');
  assert.match(styl, /canvas:not\(#ribbon-canvas\),\s*\r?\n\s*#web_bg\s*\r?\n\s*animation:\s*to_show\s+1s/);
  assert.doesNotMatch(styl, /#web_bg[\s\S]{0,40}animation:\s*to_show\s+4s/);
});

test('3. ping-route.js 公告栏不可见时不探测，滚入视口再探测并写 sessionStorage 缓存', async () => {
  const src = read('source/js/inject/ping-route.js');
  const ss = new Map();
  const fetches = [];
  const ioInstances = [];
  const badges = [];

  function makeLink(href) {
    const a = {
      href,
      getAttribute: (k) => (k === 'href' ? href : null),
      insertAdjacentElement(pos, el) { badges.push(el); }
    };
    return a;
  }
  const links = [makeLink('https://www.fomal.cc'), makeLink('https://www.fomal.cn')];
  const rootEl = { querySelectorAll: () => links };
  const doc = {
    readyState: 'complete',
    hidden: false,
    querySelector: (sel) => (sel === '.card-announcement .anno2' ? rootEl : null),
    createElement: () => ({
      className: '', textContent: '', attrs: {}, listeners: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(t, fn) { this.listeners[t] = fn; }
    }),
    addEventListener() {}
  };
  class IO {
    constructor(cb, opts) { this.cb = cb; this.opts = opts; this.disconnected = false; ioInstances.push(this); }
    observe(el) { this.el = el; }
    disconnect() { this.disconnected = true; }
  }
  const win = {
    document: doc,
    IntersectionObserver: IO,
    sessionStorage: { getItem: (k) => ss.get(k) ?? null, setItem: (k, v) => ss.set(k, String(v)) },
    performance: { now: () => 100, getEntriesByName: () => [{ startTime: 10, responseStart: 92, responseStatus: 200 }] },
    addEventListener() {},
    __FOMAL_PING_ROUTE__: { initialDelay: 0, stagger: 0 }
  };
  const ctx = vm.createContext({
    window: win, document: doc, navigator: { onLine: true }, URL,
    location: { search: '', hostname: 'www.fomal.cc' },
    performance: win.performance,
    fetch: (url) => { fetches.push(url); return Promise.resolve({ body: { cancel() {} } }); },
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
    setInterval: () => 1, clearInterval() {}
  });
  vm.runInContext(src, ctx);

  // 未进入视口：挂好了徽标但 0 次 fetch
  assert.equal(badges.length, 2, '应先挂载 2 枚占位徽标');
  assert.equal(fetches.length, 0, '公告栏未进入视口时不应发起探测请求');
  assert.equal(ioInstances.length, 1);

  // 模拟滚入视口 -> 触发探测并写入 sessionStorage
  ioInstances[0].cb([{ isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ioInstances[0].disconnected, true);
  assert.equal(fetches.length, 2, '进入视口后应探测 2 条线路');
  assert.equal(badges[0].textContent, '82ms');
  assert.ok(ss.has('fomal-ping-route-v1'), '结果应写入 sessionStorage 缓存');

  // 模拟 PJAX 切页重建：命中短期缓存直接渲染，不再发请求
  fetches.length = 0;
  badges.length = 0;
  links.forEach((l) => { delete l.__prBadge; });
  win.__fomalRoutePing.start();
  assert.equal(badges.length, 2);
  assert.equal(badges[0].textContent, '82ms');
  assert.equal(fetches.length, 0, '4 分钟内命中 sessionStorage 缓存应直接显示、零网络请求');
});

test('4. search-lazy.js 不再首屏自动 prefetch，仅在悬停/聚焦 #search-button 时预取一次', () => {
  const src = read('source/js/inject/search-lazy.js');
  const headLinks = [];
  const docListeners = {};
  const doc = {
    readyState: 'complete',
    head: { appendChild(el) { headLinks.push(el); } },
    createElement: (tag) => ({ tagName: tag.toUpperCase() }),
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter((f) => f !== fn); }
  };
  const win = {
    document: doc,
    __SEARCH_LAZY__: ['/a.js', '/b.js', '/c.js'],
    addEventListener() {}
  };
  const ctx = vm.createContext({ window: win, document: doc, setTimeout });
  vm.runInContext(src, ctx);

  // 页面加载完成时不自动 prefetch
  assert.equal(headLinks.length, 0, '首屏空闲不应自动插入 prefetch');

  // 悬停非搜索元素也不触发
  (docListeners.pointerover || []).forEach((fn) => fn({ target: { closest: () => null } }));
  assert.equal(headLinks.length, 0);

  // 悬停到 #search-button 时触发一次 prefetch（3 条链接），且随后解绑监听
  (docListeners.pointerover || []).forEach((fn) => fn({ target: { closest: (sel) => (sel === '#search-button' ? {} : null) } }));
  assert.equal(headLinks.length, 3, '悬停搜索按钮时应预取 3 个脚本');
  assert.ok(headLinks.every((l) => l.rel === 'prefetch' && l.as === 'script'));
  assert.equal((docListeners.pointerover || []).length, 0, '预取一次后应解绑意图监听');
});

test('5. iconfont-sprite.min.js 完整包含全站构建产物引用的全部 icon-* 符号，且体积远小于原 4 包', () => {
  const spritePath = path.join(ROOT, 'source/js/iconfont-sprite.min.js');
  const spriteSrc = fs.readFileSync(spritePath, 'utf8');
  assert.ok(spriteSrc.length < 220000, '精简雪碧图源码应远小于原 517KB，当前 ' + spriteSrc.length);

  // 抽取雪碧图内所有 symbol id
  const spriteIds = new Set([...spriteSrc.matchAll(/id=\\"(icon-[^"\\]+)\\"/g)].map((m) => m[1]));
  assert.ok(spriteIds.size >= 50, '应包含 50+ 站内使用符号，当前 ' + spriteIds.size);

  // 验证 VM 执行能把 <svg id="fomal-iconfont-sprite"> 幂等挂载到 document.body 首位
  let mountedSvg = null;
  const fakeBody = {
    firstChild: { tag: 'existing' },
    insertBefore(node) { mountedSvg = node; }
  };
  const fakeDoc = {
    readyState: 'complete',
    body: fakeBody,
    getElementById: (id) => (id === 'fomal-iconfont-sprite' ? mountedSvg : null),
    createElement: () => ({
      set innerHTML(v) {
        this.firstElementChild = { raw: v, attrs: {}, setAttribute(k, val) { this.attrs[k] = val; } };
      }
    }),
    addEventListener() {}
  };
  vm.runInContext(spriteSrc, vm.createContext({ window: {}, document: fakeDoc }));
  assert.ok(mountedSvg && mountedSvg.raw.includes('id="fomal-iconfont-sprite"'), '应成功挂载 SVG sprite');
  assert.equal(mountedSvg.attrs['aria-hidden'], 'true');

  // 精确符号内容比对依赖私有站 bak/ 原 4 包备份，开源仓库不分发；存在时才校验。
  const pack4Path = path.join(ROOT, 'bak/20261207-perf-tier2/iconfont/font_5239918_ta23cg9gek.js');
  if (fs.existsSync(pack4Path)) {
    const pack4 = fs.readFileSync(pack4Path, 'utf8');
    const pack4Sousuo = pack4.match(/<symbol\b[^>]*\bid="icon-sousuo"[^>]*>[\s\S]*?<\/symbol>/)[0];
    assert.ok(mountedSvg.raw.includes(pack4Sousuo), 'icon-sousuo 必须采用最新包 font_5239918 的版本');
  }

  // 若已构建 public/，确认全站 HTML 中所有来自原 4 包的 <use xlink:href="#icon-..."> 100% 在新雪碧图中存在
  const pubDir = path.join(ROOT, 'public');
  if (!fs.existsSync(pubDir)) return;
  // 开源仓库无 bak/ 原 4 包；直接校验全站引用的每个 #icon-* 都有定义：
  // 要么在精简雪碧图里，要么由主题模板内联渲染（sun_moon.pug 的 icon-sun/icon-moon）。
  const missing = new Set();
  (function scan(dir) {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) scan(p);
      else if (name.endsWith('.html')) {
        const html = fs.readFileSync(p, 'utf8');
        const inlineIds = new Set([...html.matchAll(/<symbol[^>]*\bid=["'](icon-[^"']+)["']/g)].map((m) => m[1]));
        for (const m of html.matchAll(/href=["']#(icon-[a-zA-Z0-9_-]+)["']/g)) {
          if (!spriteIds.has(m[1]) && !inlineIds.has(m[1])) missing.add(m[1] + ' @ ' + p);
        }
      }
    }
  })(pubDir);
  assert.deepEqual([...missing], [], '全站任意页面都不能出现缺失图标');
});
