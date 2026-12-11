'use strict';
// Run: node --test tools/tests/swiper-layout.test.cjs
// 回归测试：验证首页轮播（hexo-butterfly-swiper）在异步 swiper.min.css / swiperstyle.css
// 晚于 defer swiper_init.js 生效，或容器宽度变化（如收起/展开侧栏）时，不再把当前页挤到最右侧边缘。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1. site-inject.css 前置轮播关键布局，防止异步 swiper.min.css / swiperstyle.css 晚到导致 fade 偏移算错', () => {
  const css = read('source/css/site-inject.css');

  // 容器本身具备 relative + width:100% + padding:10px + border-box + overflow:hidden
  assert.match(
    css,
    /\.blog-slider\s*\{[^}]*position:\s*relative[^}]*padding:\s*10px[^}]*box-sizing:\s*border-box/s,
    'site-inject.css 应前置 .blog-slider 的 relative / padding:10px / border-box'
  );
  // wrapper 具备 relative + display:flex + content-box
  assert.match(
    css,
    /\.blog-slider\s*>\s*\.blog-slider__wrp\.swiper-wrapper\s*\{[^}]*position:\s*relative[^}]*display:\s*flex[^}]*box-sizing:\s*content-box/s,
    'site-inject.css 应前置 .blog-slider__wrp.swiper-wrapper 的 relative / display:flex / content-box'
  );
  // slide 具备 relative + flex-shrink:0 + width:100% + display:flex
  assert.match(
    css,
    /\.blog-slider\s+\.blog-slider__item\.swiper-slide\s*\{[^}]*position:\s*relative[^}]*flex-shrink:\s*0[^}]*width:\s*100%[^}]*display:\s*flex/s,
    'site-inject.css 应前置 .blog-slider__item.swiper-slide 的 relative / flex-shrink:0 / width:100% / display:flex'
  );

  // 确认不破坏原有 transition 精确化与移动端 !important 覆盖
  assert.match(css, /#swiper_container\s+\.blog-slider__content\s*>\s*\*\s*\{\s*transition:\s*opacity\s+\.4s,\s*transform\s+\.4s;/);
  const mobileCss = read('source/css/mobile-home-polish.css');
  assert.match(mobileCss, /#swiper_container\.blog-slider\s*\{[^}]*padding:\s*14px\s+14px\s+12px\s*!important/s);
});

function extractSwiperFixJs() {
  let injected = '';
  const src = read('scripts/swiper-lazyload-fix.js');
  vm.runInNewContext(src, {
    hexo: {
      extend: {
        injector: {
          register(_pos, html) { injected = html; }
        }
      }
    }
  });
  const m = injected.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(m, 'scripts/swiper-lazyload-fix.js 应注入内联 <script>');
  return m[1];
}

function createSwiperRuntimeHarness({ containerWidth, padLeft, padRight, wrpDisplay, swiperState, styleLinkMedia }) {
  const timers = [];
  let now = 0;
  let nextId = 1;
  const setT = (fn, ms) => {
    const id = nextId++;
    timers.push({ id, fn, at: now + (ms || 0), cleared: false });
    return id;
  };
  const clrT = (id) => {
    const item = timers.find((t) => t.id === id);
    if (item) item.cleared = true;
  };
  const advance = (ms) => {
    const end = now + ms;
    for (let guard = 0; guard < 200; guard++) {
      const due = timers.filter((t) => !t.cleared && t.at <= end).sort((a, b) => a.at - b.at);
      if (!due.length) break;
      due[0].cleared = true;
      now = due[0].at;
      due[0].fn();
    }
    now = end;
  };

  const docListeners = {};
  const winListeners = {};
  const moInstances = [];
  const roInstances = [];
  let lazyUpdates = 0;
  let pjaxRefreshes = 0;

  const styleLink = {
    media: styleLinkMedia || 'print',
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    fireLoad() {
      this.media = 'all';
      (this.listeners.load || []).slice().forEach((fn) => fn());
    }
  };

  const wrp = { _tag: 'wrp' };
  const container = {
    id: 'swiper_container',
    get clientWidth() { return state.containerWidth; },
    swiper: swiperState,
    querySelector(sel) {
      if (sel === '.blog-slider__wrp') return wrp;
      if (sel === 'a[href]:not([data-pjax-state])') return { href: '/posts/test.html' };
      return null;
    }
  };

  const state = {
    containerWidth,
    padLeft,
    padRight,
    wrpDisplay
  };

  class FakeMO {
    constructor(cb) { this.cb = cb; this.disconnected = false; moInstances.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
    disconnect() { this.disconnected = true; }
  }
  class FakeRO {
    constructor(cb) { this.cb = cb; this.disconnected = false; roInstances.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }

  const doc = {
    readyState: 'complete',
    getElementById: (id) => (id === 'swiper_container' ? container : null),
    querySelector: (sel) => (sel === '.blog-slider__wrp' ? wrp : null),
    querySelectorAll: (sel) => (sel.includes('link[rel="stylesheet"]') ? [styleLink] : []),
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); }
  };

  const win = {
    document: doc,
    lazyLoadInstance: { update() { lazyUpdates++; } },
    pjax: { refresh() { pjaxRefreshes++; } },
    getComputedStyle(el) {
      if (el === container) return { paddingLeft: state.padLeft + 'px', paddingRight: state.padRight + 'px' };
      if (el === wrp) return { display: state.wrpDisplay };
      return {};
    },
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
    requestAnimationFrame: (fn) => setT(fn, 0)
  };

  const ctx = vm.createContext({
    window: win,
    document: doc,
    MutationObserver: FakeMO,
    ResizeObserver: FakeRO,
    setTimeout: setT,
    clearTimeout: clrT,
    requestAnimationFrame: win.requestAnimationFrame
  });
  vm.runInContext(extractSwiperFixJs(), ctx);

  return {
    state,
    styleLink,
    docListeners,
    winListeners,
    moInstances,
    roInstances,
    advance,
    getLazyUpdates: () => lazyUpdates,
    getPjaxRefreshes: () => pjaxRefreshes
  };
}

test('2. swiper-lazyload-fix.js 检测到 swiperSlideOffset 与真实 offsetLeft 失配时自动调用 sw.update()，对齐后不再空刷', () => {
  let updateCalls = 0;
  const slides = [
    { offsetLeft: 0, swiperSlideOffset: 37 },
    { offsetLeft: 945, swiperSlideOffset: 37 },
    { offsetLeft: 1890, swiperSlideOffset: 37 }
  ];
  const sw = {
    destroyed: false,
    initialized: true,
    width: 965,
    slides,
    isHorizontal: () => true,
    update() {
      updateCalls++;
      // 模拟 Swiper.update()：重算宽度并同步每个 slide 的 swiperSlideOffset = offsetLeft
      this.width = 945;
      for (const s of this.slides) s.swiperSlideOffset = s.offsetLeft;
    }
  };

  const h = createSwiperRuntimeHarness({
    containerWidth: 965,
    padLeft: 10,
    padRight: 10,
    wrpDisplay: 'flex',
    swiperState: sw,
    styleLinkMedia: 'print'
  });

  // 初始 burst 立即检出失配并修复一次
  h.advance(100);
  assert.equal(updateCalls, 1, '失配时应调用 sw.update() 修复一次');
  assert.equal(sw.width, 945);
  assert.equal(slides[1].swiperSlideOffset, 945);

  // 后续 burst 计时器到期时几何已完全一致，不应再重复调用 sw.update()
  h.advance(3000);
  assert.equal(updateCalls, 1, '已对齐后不应无谓重复调用 sw.update()');
  assert.ok(h.getLazyUpdates() >= 1);
  assert.ok(h.getPjaxRefreshes() >= 1);
});

test('3. 异步 swiper.min.css 晚到（由 block 变 flex）与容器缩宽/扩宽（如侧栏切换）均能自动自愈，并在 pjax:send 清理监听', () => {
  let updateCalls = 0;
  const slides = [
    { offsetLeft: 37, swiperSlideOffset: 37 },
    { offsetLeft: 37, swiperSlideOffset: 37 },
    { offsetLeft: 37, swiperSlideOffset: 37 }
  ];
  const sw = {
    destroyed: false,
    initialized: true,
    width: 965,
    slides,
    isHorizontal: () => true,
    update() {
      updateCalls++;
      const expected = h.state.containerWidth - h.state.padLeft - h.state.padRight;
      this.width = expected;
      this.slides.forEach((s, i) => {
        s.offsetLeft = i * expected;
        s.swiperSlideOffset = s.offsetLeft;
      });
    }
  };

  const h = createSwiperRuntimeHarness({
    containerWidth: 965,
    padLeft: 0,
    padRight: 0,
    wrpDisplay: 'block',
    swiperState: sw,
    styleLinkMedia: 'print'
  });

  // 样式未生效前（display: block，padding: 0），所有 slide 仍竖排，不应空刷
  h.advance(50);
  assert.equal(updateCalls, 0, '样式未切换为 flex 前不应空刷 sw.update()');

  // 模拟 swiper.min.css + swiperstyle.css 加载完成：wrp 变 flex，padding 变 10px，滑块横向排开
  h.state.wrpDisplay = 'flex';
  h.state.padLeft = 10;
  h.state.padRight = 10;
  slides[0].offsetLeft = 0;
  slides[1].offsetLeft = 945;
  slides[2].offsetLeft = 1890;
  h.styleLink.fireLoad();
  h.advance(120);
  assert.equal(updateCalls, 1, '异步样式 onload 后应自动触发 sw.update() 对齐偏移');
  assert.equal(slides[1].swiperSlideOffset, 945);

  // 模拟用户点「隐藏侧栏」导致容器变宽至 1320px（不触发 window.resize，由 ResizeObserver 捕获）
  assert.ok(h.roInstances.length >= 1, '应挂载 ResizeObserver 监听容器尺寸变化');
  h.state.containerWidth = 1320;
  h.roInstances[0].cb([]);
  h.advance(120);
  assert.equal(updateCalls, 2, '容器宽度变化后应自动触发 sw.update()');
  assert.equal(sw.width, 1300);

  // 模拟 PJAX 离开首页：ResizeObserver 与 MutationObserver 必须全部断开
  (h.docListeners['pjax:send'] || []).forEach((fn) => fn());
  assert.equal(h.moInstances.every((o) => o.disconnected), true);
  assert.equal(h.roInstances.every((o) => o.disconnected), true);
});
