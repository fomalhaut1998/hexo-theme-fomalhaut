const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');

test('mobile-home-polish.css 不再隐藏移动端 #fps 帧率胶囊', () => {
  const css = fs.readFileSync(path.join(ROOT, 'source/css/mobile-home-polish.css'), 'utf8');
  assert.doesNotMatch(css, /#fps\s*\{[^}]*display\s*:\s*none/i);
});

test('_config.fomalhaut.yml 已改用本地精简 iconfont-sprite.min.js（defer，且保留新包覆盖旧包优先级）', () => {
  const yml = fs.readFileSync(path.join(ROOT, '_config.fomalhaut.yml'), 'utf8');
  const activeLines = yml.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
  const alicdnLines = activeLines.filter((l) => /at\.alicdn\.com\/t\/c\/font_/.test(l));
  assert.equal(alicdnLines.length, 0, '不应再在首屏外部拉取 4 个阿里 iconfont 脚本');
  const spriteLine = activeLines.find((l) => l.includes('/js/iconfont-sprite.min.js'));
  assert.ok(spriteLine && /<script\s+defer\s+src=/.test(spriteLine), '应以 defer 加载 /js/iconfont-sprite.min.js');

  // 确认合并时保留了 font_5239918 覆盖 font_3586335 的精确优先级（如 icon-sousuo）
  const sprite = fs.readFileSync(path.join(ROOT, 'source/js/iconfont-sprite.min.js'), 'utf8');
  assert.match(sprite, /id=\\"icon-sousuo\\"/);
  assert.match(sprite, /id=\\"icon-tubiaozhizuomoban\\"/);
  assert.match(sprite, /id=\\"icon-fenlei\\"/);
});

function createNotifySandbox({ hoverNone, hasPointerEvent }) {
  const timers = [];
  let now = 0;
  const fakeSetTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, at: now + (ms || 0), cleared: false });
    return id;
  };
  const fakeClearTimeout = (id) => {
    const item = timers.find((t) => t.id === id);
    if (item) item.cleared = true;
  };
  const advance = (ms) => {
    now += ms;
    for (let guard = 0; guard < 50; guard++) {
      const due = timers.filter((t) => !t.cleared && t.at <= now).sort((a, b) => a.at - b.at);
      if (!due.length) break;
      due[0].cleared = true;
      due[0].fn();
    }
  };

  function makeEl(tag) {
    const classes = new Set();
    const listeners = {};
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      style: {},
      textContent: '',
      innerHTML: '',
      childNodes: [],
      parentNode: null,
      isConnected: false,
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c)
      },
      set className(v) {
        classes.clear();
        String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get className() { return [...classes].join(' '); },
      setAttribute() {},
      querySelector() { return null; },
      appendChild(child) {
        child.parentNode = el;
        child.isConnected = true;
        el.childNodes.push(child);
        return child;
      },
      removeChild(child) {
        const idx = el.childNodes.indexOf(child);
        if (idx >= 0) el.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.isConnected = false;
        return child;
      },
      addEventListener(type, fn) {
        (listeners[type] = listeners[type] || []).push(fn);
      },
      dispatch(type, ev = {}) {
        (listeners[type] || []).forEach((fn) => fn(ev));
      }
    };
    return el;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const styleById = new Map();
  const document = {
    head,
    body,
    documentElement: makeEl('html'),
    getElementById: (id) => styleById.get(id) || null,
    createElement: (tag) => {
      const el = makeEl(tag);
      const origAppend = head.appendChild;
      head.appendChild = (child) => {
        if (child.id) styleById.set(child.id, child);
        return origAppend.call(head, child);
      };
      return el;
    }
  };

  const win = {
    document,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    requestAnimationFrame: (fn) => fn(),
    matchMedia: (q) => ({ matches: q.includes('hover: none') ? !!hoverNone : !hoverNone })
  };
  if (hasPointerEvent) win.PointerEvent = function PointerEvent() {};
  win.window = win;

  const src = fs.readFileSync(path.join(ROOT, 'source/js/notify.js'), 'utf8');
  vm.runInNewContext(src, win);
  return { win, body, head, advance, styleById };
}

test('notify.js 窄屏触屏环境下不会因 hover/touch 指针事件卡死，必按时自动清除', () => {
  const { win, body, advance, styleById } = createNotifySandbox({ hoverNone: true, hasPointerEvent: true });
  win.fomalNotify({ title: '关灯啦🌙', message: 'test', duration: 5000, position: 'top-left', offset: 50 });

  const styleEl = styleById.get('fomal-notify-style');
  assert.ok(styleEl && styleEl.textContent.includes('max-width:calc(100vw - 32px)'), '窄屏需限制通知最大宽度');

  assert.equal(body.childNodes.length, 1);
  const wrap = body.childNodes[0];
  const box = wrap.childNodes[0];

  // 模拟移动端触摸触发 pointerenter/mouseenter，且不触发 leave
  box.dispatch('pointerenter', { pointerType: 'touch' });
  box.dispatch('mouseenter', {});

  advance(5000);
  assert.equal(box.classList.contains('is-leave'), true, '到 5000ms 时应进入退出动画');
  advance(350);
  assert.equal(body.childNodes.length, 0, '退出动画结束后应从 DOM 彻底移除');
});

test('notify.js 桌面端：touch pointerenter 不暂停，mouse pointerenter 暂停、pointerleave 恢复', () => {
  const { win, body, advance } = createNotifySandbox({ hoverNone: false, hasPointerEvent: true });
  win.fomalNotify({ title: '桌面测试', message: 'hover', duration: 3000 });
  const box = body.childNodes[0].childNodes[0];

  // 触控输入不应暂停
  box.dispatch('pointerenter', { pointerType: 'touch' });
  advance(1000);
  assert.equal(box.classList.contains('is-leave'), false);

  // 鼠标移入应暂停
  box.dispatch('pointerenter', { pointerType: 'mouse' });
  advance(10000);
  assert.equal(box.classList.contains('is-leave'), false, '鼠标悬停期间不应自动消失');

  // 鼠标移出后恢复倒计时
  box.dispatch('pointerleave', { pointerType: 'mouse' });
  advance(3000);
  assert.equal(box.classList.contains('is-leave'), true, '鼠标移出后应按 duration 自动消失');
  advance(350);
  assert.equal(body.childNodes.length, 0);
});

test('shell.js switchNightMode 连续切换两次会取消旧通知定时器，只保留最终状态通知且同步全部 #modeicon', () => {
  const shellSrc = fs.readFileSync(path.join(ROOT, 'source/js/modules/shell.js'), 'utf8');
  const start = shellSrc.indexOf('/* ------------------------------ 夜间模式切换动画');
  const end = shellSrc.indexOf('/* 夜间模式切换动画 end */');
  assert.ok(start > 0 && end > start, '应能截取夜间模式切换段落');
  const snippet = shellSrc.slice(start, end);

  const timers = [];
  let now = 0;
  const fakeSetTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, at: now + (ms || 0), cleared: false });
    return id;
  };
  const fakeClearTimeout = (id) => {
    const item = timers.find((t) => t.id === id);
    if (item) item.cleared = true;
  };
  const advance = (ms) => {
    now += ms;
    for (let guard = 0; guard < 100; guard++) {
      const due = timers.filter((t) => !t.cleared && t.at <= now).sort((a, b) => a.at - b.at);
      if (!due.length) break;
      due[0].cleared = true;
      due[0].fn();
    }
  };

  let theme = 'dark';
  const bodyClasses = new Set(['DarkMode']);
  const ls = new Map();
  const icons = [
    { href: '#icon-sun', setAttribute(k, v) { this.href = v; } },
    { href: '#icon-sun', setAttribute(k, v) { this.href = v; } }
  ];
  const notifications = [];
  const closedHandles = [];

  const bodyEl = {
    classList: {
      contains: (c) => bodyClasses.has(c),
      add: (c) => bodyClasses.add(c),
      remove: (c) => bodyClasses.delete(c),
      toggle: (c, force) => (force ? bodyClasses.add(c) : bodyClasses.delete(c))
    },
    appendChild(node) { node.parentNode = bodyEl; return node; },
    removeChild(node) { node.parentNode = null; return node; }
  };

  const makeStageNode = () => ({
    className: '',
    style: { setProperty() {} },
    classList: { add() {} },
    setAttribute() {},
    querySelector: () => ({ appendChild() {} }),
    appendChild() {},
    parentNode: null
  });

  const docListeners = {};
  const ctx = {
    window: null,
    document: {
      readyState: 'complete',
      documentElement: {
        getAttribute: (k) => (k === 'data-theme' ? theme : null)
      },
      body: bodyEl,
      querySelector: (sel) => (sel === 'body' ? bodyEl : null),
      querySelectorAll: (sel) => (sel === '[id="modeicon"]' ? icons : []),
      getElementById: () => null,
      createElement: () => makeStageNode(),
      createDocumentFragment: () => ({ appendChild() {} }),
      addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); }
    },
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v))
    },
    saveToLocal: { set() {} },
    activateDarkMode: () => { theme = 'dark'; },
    activateLightMode: () => { theme = 'light'; },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    fomalNotify: (opt) => {
      const id = notifications.length + 1;
      notifications.push({ id, ...opt });
      return { close: () => closedHandles.push(id) };
    }
  };
  ctx.window = ctx;
  ctx.window.innerWidth = 390;

  vm.runInNewContext(snippet, ctx);

  // 第一次点击：dark -> light（启动过场动画，延迟 ~1088ms 弹「开灯啦🌞」）
  ctx.switchNightMode();
  assert.equal(theme, 'light');
  assert.equal(bodyClasses.has('DarkMode'), false);
  assert.deepEqual(icons.map((i) => i.href), ['#icon-moon', '#icon-moon']);

  // 400ms 后（第一次通知尚未弹出前）立即第二次点击：light -> dark
  advance(400);
  ctx.switchNightMode();
  assert.equal(theme, 'dark');
  assert.equal(bodyClasses.has('DarkMode'), true);
  assert.equal(ls.get('isDark'), '1');
  assert.deepEqual(icons.map((i) => i.href), ['#icon-sun', '#icon-sun']);

  // 推进 3000ms，验证旧的「开灯啦🌞」定时器已被彻底取消，只弹出 1 条「关灯啦🌙」
  advance(3000);
  assert.equal(notifications.length, 1, '不应再弹出已被覆盖的旧状态通知');
  assert.equal(notifications[0].title, '关灯啦🌙');

  // 第三次点击：此时第 1 条通知仍显示中，应主动关闭它并弹出新状态通知
  ctx.switchNightMode();
  assert.deepEqual(closedHandles, [1], '再次切换时应主动收起上一条仍在显示的通知');
  advance(2000);
  assert.equal(notifications.length, 2);
  assert.equal(notifications[1].title, '开灯啦🌞');

  // 第四次切回夜间后模拟 PJAX 换页（新 DOM 里的 #modeicon 恢复为模板默认 #icon-moon）
  ctx.switchNightMode();
  assert.equal(theme, 'dark');
  icons[0].href = '#icon-moon';
  icons[1].href = '#icon-moon';
  (docListeners['pjax:complete'] || []).forEach((fn) => fn());
  assert.deepEqual(icons.map((i) => i.href), ['#icon-sun', '#icon-sun'], 'PJAX 换页后夜间模式应把所有 #modeicon 同步回 #icon-sun');
});

test('reveal.js 切到窄屏（≤768px）时清理残留 .fomal-reveal，site-inject.css 提供移动端兜底', () => {
  const css = fs.readFileSync(path.join(ROOT, 'source/css/site-inject.css'), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.fomal-reveal\s*\{[^}]*opacity:\s*1\s*!important/i);

  const src = fs.readFileSync(path.join(ROOT, 'source/js/inject/reveal.js'), 'utf8');
  const elClasses = new Set(['recent-post-item', 'fomal-reveal']);
  const fakeEl = {
    classList: {
      contains: (c) => elClasses.has(c),
      add: (...cs) => cs.forEach((c) => elClasses.add(c)),
      remove: (...cs) => cs.forEach((c) => elClasses.delete(c))
    },
    getBoundingClientRect: () => ({ top: 1200 })
  };
  const winListeners = {};
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    IntersectionObserver: function () {
      return { observe() {}, unobserve() {}, disconnect() {} };
    },
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
    requestAnimationFrame: (fn) => fn()
  };
  const doc = {
    readyState: 'complete',
    documentElement: { clientHeight: 900 },
    getElementById: () => ({ querySelectorAll: () => [fakeEl] }),
    querySelectorAll: (sel) => (sel === '.fomal-reveal' ? (elClasses.has('fomal-reveal') ? [fakeEl] : []) : []),
    addEventListener() {}
  };
  vm.runInNewContext(src, { window: win, document: doc, setTimeout });
  assert.equal(elClasses.has('fomal-reveal'), true);

  // 缩放到移动端宽度，触发 resize
  win.innerWidth = 390;
  (winListeners.resize || []).forEach((fn) => fn());
  assert.equal(elClasses.has('fomal-reveal'), false, '缩放到 ≤768px 后残留 .fomal-reveal 必须清理');
});

test('right-menu-state-boot.js 以 defer 在 interactive 阶段执行后，仍能在 DOMContentLoaded 包裹晚到的 changeMouseMode', () => {
  const src = fs.readFileSync(path.join(ROOT, 'source/js/inject/right-menu-state-boot.js'), 'utf8');
  const listeners = {};
  const attrs = {};
  const ls = new Map([['mouse', 'on']]);
  const ctx = {
    window: null,
    document: {
      readyState: 'interactive',
      documentElement: { setAttribute: (k, v) => { attrs[k] = v; } },
      querySelectorAll: () => [],
      addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); }
    },
    localStorage: { getItem: (k) => ls.get(k) || null },
    setTimeout
  };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);

  // 模拟位于 body 尾部的 deferred cursor.js 稍后才定义 window.changeMouseMode
  let origCalled = 0;
  ctx.changeMouseMode = function () {
    origCalled++;
    ls.set('mouse', 'off');
  };

  // 所有 defer 脚本跑完后触发 DOMContentLoaded
  (listeners.DOMContentLoaded || []).forEach((fn) => fn());
  assert.equal(ctx.changeMouseMode.__rmStateWrapped, true, 'DOMContentLoaded 后应完成对 changeMouseMode 的包裹');

  ctx.changeMouseMode();
  assert.equal(origCalled, 1);
  assert.equal(attrs['data-rm'], 'off', '调用 changeMouseMode 后应同步更新 data-rm');
});

test('reading.js / effects.js / settings-lazy.js 具备 readyState 守卫与 body.DarkMode 同步', () => {
  const reading = fs.readFileSync(path.join(ROOT, 'source/js/modules/reading.js'), 'utf8');
  assert.match(reading, /document\.readyState\s*===\s*'loading'/);

  const effects = fs.readFileSync(path.join(ROOT, 'source/js/modules/effects.js'), 'utf8');
  assert.match(effects, /document\.readyState\s*===\s*'loading'/);

  const settingsLazy = fs.readFileSync(path.join(ROOT, 'source/js/inject/settings-lazy.js'), 'utf8');
  assert.match(settingsLazy, /classList\.add\('DarkMode'\)/);
});

test('site-inject.css 顶栏二级菜单仅对 :has(:focus-visible) 保持 display:flex 横向展开，且 nav.js 在 pagehide/BFCache pageshow/Escape 时收起焦点', () => {
  const css = fs.readFileSync(path.join(ROOT, 'source/css/site-inject.css'), 'utf8');
  assert.match(
    css,
    /#nav\s+\.menus_items\s+\.menus_item:has\(:focus-visible\)\s*>\s*\.menus_item_child\s*\{\s*display:\s*flex;/,
    'source/css/site-inject.css 应对顶栏二级菜单使用 :has(:focus-visible) + display: flex，避免鼠标点击/返回后常驻展开'
  );
  assert.match(
    css,
    /#nav\s+\.menus_items\s+\.menus_item:has\(:focus-visible\)\s*>\s*span\.site-page\.group\s*>\s*i:last-child\s*\{\s*transform:\s*rotate\(180deg\);/,
    '下拉箭头旋转也应同步改为 :has(:focus-visible)，与菜单收起状态一致'
  );
  assert.doesNotMatch(
    css,
    /#nav\s+\.menus_items\s+\.menus_item:focus-within\s*>\s*\.menus_item_child/i,
    '不应再对顶栏子菜单使用裸 :focus-within，避免从非 PJAX 页返回时保持展开'
  );

  // VM 验证 nav.js 的 blurNavMenuFocus 行为：pagehide / pageshow(persisted) / Escape 只清除 #nav .menus_item 内焦点
  const navSrc = fs.readFileSync(path.join(ROOT, 'source/js/modules/nav.js'), 'utf8');
  const start = navSrc.indexOf('/* 顶栏二级菜单焦点收口 start */');
  const end = navSrc.indexOf('/* 顶栏二级菜单焦点收口 end */');
  assert.ok(start > 0 && end > start, 'nav.js 应包含顶栏二级菜单焦点收口逻辑');
  const snippet = navSrc.slice(start, end);

  const winListeners = {};
  const docListeners = {};
  let navBlurCount = 0;
  let otherBlurCount = 0;
  const navLink = {
    closest: (sel) => (sel === '#nav .menus_item' ? {} : null),
    blur: () => { navBlurCount++; }
  };
  const otherInput = {
    closest: () => null,
    blur: () => { otherBlurCount++; }
  };
  const doc = {
    activeElement: navLink,
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  const win = {
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); }
  };
  vm.runInNewContext(snippet, { window: win, document: doc });

  // 1) pagehide 离开前主动清焦点（避免 BFCache 快照带着展开态）
  (winListeners.pagehide || []).forEach((fn) => fn());
  assert.equal(navBlurCount, 1);

  // 2) pageshow(persisted=false) 不误触，pageshow(persisted=true) 从 BFCache 返回时再兜底清一次
  (winListeners.pageshow || []).forEach((fn) => fn({ persisted: false }));
  assert.equal(navBlurCount, 1);
  (winListeners.pageshow || []).forEach((fn) => fn({ persisted: true }));
  assert.equal(navBlurCount, 2);

  // 3) 按 Escape 收起键盘展开的子菜单
  (docListeners.keydown || []).forEach((fn) => fn({ key: 'Escape' }));
  assert.equal(navBlurCount, 3);

  // 4) 焦点不在 #nav .menus_item 内时，绝不误 blur 其他输入框
  doc.activeElement = otherInput;
  (winListeners.pagehide || []).forEach((fn) => fn());
  (winListeners.pageshow || []).forEach((fn) => fn({ persisted: true }));
  (docListeners.keydown || []).forEach((fn) => fn({ key: 'Escape' }));
  assert.equal(otherBlurCount, 0);
});
