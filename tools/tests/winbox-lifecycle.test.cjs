/* 美化面板 WinBox 生命周期回归（2026-12-11 bug：最大化后叉掉再点开 → 面板右移、无法缩小）
 *
 * 根因：onmaximize 往 body 下的匿名 div 注入 <style>div#meihuaBox{width:100%!important}</style>，
 * 而 WinBox 的 close() 只走 onclose、不走 onrestore → 样式残留到下一代窗口：
 * 渲染宽度被锁满宽、居中却按内容宽算 → 右移出屏；拖拽缩放的 inline width 输给 !important → 缩不小。
 * 这里把 settings.js 的「创建窗口 → 美化模块 end」一段放进 vm 沙箱，配最小 DOM / WinBox 桩跑真实源码。
 * 跑法：node --test tools/tests/winbox-lifecycle.test.cjs
 */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const SETTINGS = path.join(ROOT, "source", "js", "modules", "settings.js");
const LAZY = path.join(ROOT, "source", "js", "inject", "settings-lazy.js");

/* ---------- 最小 DOM ---------- */
class El {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.parentNode = null;
    this.className = ""; this.id = ""; this._html = ""; this.textContent = "";
  }
  set innerHTML(v) {
    this._html = v; this.children = [];
    const re = /<style[^>]*>([\s\S]*?)<\/style>/g; let m;
    while ((m = re.exec(v))) {
      const s = new El("style"); s.textContent = m[1]; this.appendChild(s);
    }
  }
  get innerHTML() { return this._html; }
  appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; }
  walk(fn) { fn(this); this.children.forEach(c => c.walk(fn)); }
  match(sel) {
    if (sel[0] === "#") return this.id === sel.slice(1);
    if (sel[0] === ".") return this.className.split(/\s+/).includes(sel.slice(1));
    return this.tagName === sel;
  }
  querySelectorAll(sel) { const out = []; this.walk(n => { if (n !== this && n.match(sel)) out.push(n); }); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { let n = this; while (n) { if (n.match && n.match(sel)) return n; n = n.parentNode; } return null; }
  getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }; }
}

function makeSandbox() {
  const body = new El("body");
  const document = {
    body,
    documentElement: { clientWidth: 1600, clientHeight: 900 },
    createElement: t => new El(t),
    getElementById: id => {
      const hit = body.querySelector("#" + id);
      if (hit) return hit;
      const ph = new El("input"); ph.id = id; return ph; // 面板开关占位：切片里不真建这些节点
    },
    querySelector: sel => body.querySelector(sel),
  };
  const listeners = {};
  const window = {
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    removeEventListener(t, f) { const a = listeners[t] || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); },
  };
  function WinBox(opts) {
    const g = new El("div"); g.id = opts.id; g.className = "winbox";
    const wbBody = new El("div"); wbBody.className = "wb-body"; g.appendChild(wbBody);
    body.appendChild(g);
    return {
      id: opts.id, g, body: wbBody, opts,
      max: false, min: false, full: false, left: 0, right: 0, top: 0, bottom: 0,
      width: 0, height: 0, resizeCalls: [], moveCalls: [], hidden: false,
      resize(w, h, force) { this.width = w; this.height = h; this.resizeCalls.push([w, h, !!force]); return this; },
      move(x, y, force) { this.moveCalls.push([x, y, !!force]); return this; },
      toggleClass() { this.hidden = !this.hidden; return this; },
      maximize() { this.max = true; if (opts.onmaximize) opts.onmaximize(); return this; },
      restore() { this.max = false; if (opts.onrestore) opts.onrestore(); return this; },
      close() { if (opts.onclose && opts.onclose()) return this; if (g.parentNode) g.parentNode.removeChild(g); return this; },
    };
  }
  const sandbox = {
    document, window, WinBox, listeners,
    getComputedStyle: () => ({ paddingLeft: "12px", paddingRight: "12px", paddingBottom: "12px" }),
    bgFilterMarkup: () => "", themeColorMarkup: () => "", appearanceFontMarkup: () => "",
    appearanceBackgroundMarkup: () => "", curTransNum: 98,
    // createWinbox 尾部的同步/初始化调用：切片沙箱里用空桩顶替
    initRangeJump: () => {}, syncTransControls: () => {}, syncInteractionControls: () => {},
    syncThemeColorControls: () => {}, readBgFilter: () => {}, applyBgFilter: () => {},
    syncBgFilterControls: () => {}, setFontBorder: () => {}, setCodeFontBorder: () => {},
    initAppearanceFonts: () => {}, initAppearanceBackgrounds: () => {},
    localStorage: { getItem: () => null, setItem: () => {} },
    console,
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(SETTINGS, "utf8");
  const a = src.indexOf("// 创建窗口");
  const b = src.indexOf("/* 美化模块 end */");
  assert.ok(a > 0 && b > a, "settings.js 里应能截出「创建窗口 → 美化模块 end」一段");
  vm.runInContext(src.slice(a, b), sandbox, { filename: "settings.js#winbox" });
  sandbox.sigStyles = () => { const out = []; body.walk(n => { if (n.tagName === "style" && n.textContent.indexOf("div#meihuaBox") !== -1) out.push(n); }); return out; };
  return sandbox;
}

/* ---------- 行为回归 ---------- */
test("最大化后叉掉：辅助样式、容器 div、resize 监听全部回收", () => {
  const s = makeSandbox();
  s.createWinbox();
  s.winbox.maximize();
  assert.equal(s.sigStyles().length, 1, "最大化应注入辅助样式");
  s.winbox.close();
  assert.equal(s.sigStyles().length, 0, "close 后 width:100%!important 不得残留");
  assert.equal(s.document.body.children.length, 0, "匿名容器 div 应随窗口一起移除");
  assert.equal((s.listeners.resize || []).length, 0, "resize 监听应随窗口移除");
});

test("叉掉再点开：无残留样式，几何按内容宽居中（不再右移/锁满宽）", () => {
  const s = makeSandbox();
  s.createWinbox(); s.winbox.maximize(); s.winbox.close();
  s.createWinbox();
  assert.equal(s.sigStyles().length, 0);
  const mv = s.winbox.moveCalls[s.winbox.moveCalls.length - 1];
  assert.deepEqual(mv, ["center", "center", false]);
  const rz = s.winbox.resizeCalls[s.winbox.resizeCalls.length - 1];
  assert.equal(rz[0], "780px", "内部宽度应是内容宽而非视口满宽");
  assert.equal(rz[2], false);
  assert.equal((s.listeners.resize || []).length, 1);
});

test("旧版本留在 body 的残留样式：建窗时兜底扫掉", () => {
  const s = makeSandbox();
  const d = s.document.createElement("div");
  d.innerHTML = "<style>body::-webkit-scrollbar {display: none;} div#meihuaBox {width: 100% !important;}</style>";
  s.document.body.appendChild(d);
  s.createWinbox();
  assert.equal(s.sigStyles().length, 0);
});

test("最大化期间视口变化：重铺最大化几何（force），不按内容居中", () => {
  const s = makeSandbox();
  s.createWinbox(); s.winbox.maximize();
  const before = s.winbox.resizeCalls.length;
  s.winResize();
  assert.equal(s.winbox.resizeCalls.length, before + 1);
  assert.deepEqual(s.winbox.resizeCalls[s.winbox.resizeCalls.length - 1], [1600, 900, true]);
  assert.deepEqual(s.winbox.moveCalls[s.winbox.moveCalls.length - 1], [0, 0, true]);
});

test("最小化 / 全屏期间 winResize 不动几何", () => {
  const s = makeSandbox();
  s.createWinbox();
  s.winbox.min = true;
  let n = s.winbox.resizeCalls.length;
  s.winResize();
  assert.equal(s.winbox.resizeCalls.length, n);
  s.winbox.min = false; s.winbox.full = true;
  s.winResize();
  assert.equal(s.winbox.resizeCalls.length, n);
});

test("隐藏再显示保留最大化样式；close 仍回收；反复开关监听不累积", () => {
  const s = makeSandbox();
  s.createWinbox(); s.winbox.maximize();
  s.toggleWinbox(); s.toggleWinbox(); // hide → show
  assert.equal(s.sigStyles().length, 1);
  s.winbox.close();
  assert.equal(s.sigStyles().length, 0);
  for (let i = 0; i < 3; i++) {
    s.createWinbox();
    assert.equal((s.listeners.resize || []).length, 1, "第 " + (i + 1) + " 次重开监听仍只有一份");
    s.winbox.close();
  }
});

/* ---------- 源码 / 缓存戳断言 ---------- */
test("源码契约：onclose 清理 + 残留清扫 + 状态守卫都在", () => {
  const src = fs.readFileSync(SETTINGS, "utf8");
  assert.match(src, /onclose: \(\) => \{[\s\S]{0,400}?removeEventListener\("resize", winResize\)/);
  assert.match(src, /function clearWinboxMaxStyle\(\)/);
  assert.match(src, /if \(winbox && winbox\.max\) \{/);
  assert.match(src, /if \(winbox && \(winbox\.full \|\| winbox\.min\)\) return;/);
});

test("缓存戳已更新（settings-lazy.js 不再指旧版 settings.js）", () => {
  const lazy = fs.readFileSync(LAZY, "utf8");
  assert.ok(lazy.includes("/js/modules/settings.js?v=20261211-wb1"));
  assert.ok(!lazy.includes("?v=20261206-p0"));
});
