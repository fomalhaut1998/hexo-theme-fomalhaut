'use strict';
// Dependency-free: node --test tools/tests/timeline-archive.test.cjs
// 覆盖 source/js/timeline-archive.js 的均衡分页、页码窗口、年份筛选、
// URL hash 深链与 Pace 静默写入、动态年份分隔器归位，以及 PJAX 重建不泄漏监听。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const scriptSource = fs.readFileSync(path.join(root, 'source/js/timeline-archive.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'source/css/timeline-archive.css'), 'utf8');
const timeMd = fs.readFileSync(path.join(root, 'source/site/time/index.md'), 'utf8');
const configText = fs.readFileSync(path.join(root, '_config.fomalhaut.yml'), 'utf8');

class FakeClassList {
  constructor(el) { this.el = el; }
  _parts() { return String(this.el._className || '').trim().split(/\s+/).filter(Boolean); }
  _save(arr) { this.el._className = arr.join(' '); }
  contains(c) { return this._parts().includes(c); }
  add(...cs) {
    const arr = this._parts();
    for (const c of cs) if (c && !arr.includes(c)) arr.push(c);
    this._save(arr);
  }
  remove(...cs) {
    this._save(this._parts().filter((x) => !cs.includes(x)));
  }
  toggle(c, force) {
    const has = this.contains(c);
    const want = force === undefined ? !has : !!force;
    if (want) this.add(c); else this.remove(c);
    return want;
  }
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this.attributes = Object.create(null);
    this._className = '';
    this.classList = new FakeClassList(this);
    this._text = '';
    this._html = '';
    this.hidden = false;
    this.disabled = false;
    this.id = '';
    this.title = '';
    this.type = '';
    this._props = Object.create(null);
    this.style = {
      setProperty: (k, v) => { this._props[k] = String(v); },
      getPropertyValue: (k) => this._props[k] || ''
    };
    this._listeners = Object.create(null);
    this._rect = { top: 100, bottom: 500, height: 40, left: 0, width: 600 };
  }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ''); }
  get firstChild() { return this.children[0] || null; }
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent).join('');
    return this._text;
  }
  set textContent(v) {
    this.children = [];
    this._text = String(v == null ? '' : v);
  }
  get innerHTML() { return this._html || this.textContent; }
  set innerHTML(v) { this._html = String(v == null ? '' : v); this.children = []; this._text = this._html.replace(/<[^>]+>/g, ''); }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  insertBefore(node, ref) {
    if (node.parentNode) node.parentNode.removeChild(node);
    if (!ref) return this.appendChild(node);
    const idx = this.children.indexOf(ref);
    if (idx < 0) return this.appendChild(node);
    node.parentNode = this;
    this.children.splice(idx, 0, node);
    return node;
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'id') this.id = String(v);
  }
  getAttribute(k) {
    if (k === 'id') return this.id || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  addEventListener(ev, fn) {
    (this._listeners[ev] = this._listeners[ev] || []).push(fn);
  }
  dispatchEvent(ev) {
    let cur = ev.target || this;
    while (cur) {
      const list = cur._listeners[ev.type] || [];
      for (const fn of list) fn.call(cur, ev);
      cur = cur.parentNode;
    }
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
  }
  getBoundingClientRect() { return this._rect; }
  _matches(sel) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.includes(':not(.tl-hidden)')) {
      const base = sel.replace(':not(.tl-hidden)', '');
      return !this.classList.contains('tl-hidden') && this._matches(base);
    }
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) {
      const classes = sel.slice(1).split('.');
      return classes.every((c) => this.classList.contains(c));
    }
    return this.tagName === sel.toUpperCase();
  }
  _walk(out) {
    for (const c of this.children) {
      out.push(c);
      c._walk(out);
    }
  }
  querySelectorAll(selector) {
    const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
    const matched = [];
    for (const part of parts) {
      if (part.startsWith(':scope >')) {
        const sub = part.replace(/^:scope\s*>\s*/, '');
        const segs = sub.split(/\s*>\s*/);
        const matchChain = (nodes, depth) => {
          for (const n of nodes) {
            if (n._matches(segs[depth])) {
              if (depth === segs.length - 1) {
                if (!matched.includes(n)) matched.push(n);
              } else {
                matchChain(n.children, depth + 1);
              }
            }
          }
        };
        matchChain(this.children, 0);
      } else {
        const segs = part.split(/\s+/).filter((s) => s !== '>');
        const all = [];
        this._walk(all);
        for (const n of all) {
          if (!n._matches(segs[segs.length - 1])) continue;
          let ok = true;
          let cur = n.parentNode;
          for (let i = segs.length - 2; i >= 0; i--) {
            let found = false;
            while (cur && cur !== this.parentNode) {
              if (cur._matches(segs[i])) { found = true; cur = cur.parentNode; break; }
              cur = cur.parentNode;
            }
            if (!found) { ok = false; break; }
          }
          if (ok && !matched.includes(n)) matched.push(n);
        }
      }
    }
    return matched;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function createEnv(initialHash = '') {
  const docListeners = Object.create(null);
  const winListeners = Object.create(null);
  const scrollCalls = [];
  const replaceCalls = [];
  let paceSawRestartDisabled = false;

  const doc = {
    readyState: 'complete',
    documentElement: { scrollTop: 0 },
    body: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    getElementById(id) {
      if (!doc.body) return null;
      const all = [doc.body];
      doc.body._walk(all);
      return all.find((n) => n.id === id) || null;
    },
    contains(el) {
      if (!doc.body) return false;
      const all = [doc.body];
      doc.body._walk(all);
      return all.includes(el);
    },
    addEventListener(ev, fn) { (docListeners[ev] = docListeners[ev] || []).push(fn); },
    dispatch(ev) { for (const fn of (docListeners[ev] || [])) fn({ type: ev }); }
  };
  doc.body = new FakeElement('body', doc);

  const win = {
    document: doc,
    innerWidth: 1280,
    pageYOffset: 0,
    location: { pathname: '/site/time/', search: '', hash: initialHash },
    Pace: { options: { restartOnPushState: true } },
    history: {
      replaceState(_s, _t, url) {
        if (win.Pace.options.restartOnPushState === false) paceSawRestartDisabled = true;
        replaceCalls.push(url);
        if (String(url).startsWith('#')) {
          win.location.hash = url;
        } else {
          win.location.hash = '';
        }
      }
    },
    matchMedia: () => ({ matches: false }),
    scrollTo(arg1, arg2) { scrollCalls.push([arg1, arg2]); },
    addEventListener(ev, fn, opts) { (winListeners[ev] = winListeners[ev] || []).push({ fn, opts }); },
    setTimeout: () => 0,
    clearTimeout: () => {},
    console
  };
  win.window = win;

  function buildTimelineDom(entries) {
    doc.body.children = [];
    const container = doc.createElement('div');
    container.id = 'article-container';
    const tl = doc.createElement('div');
    tl.className = 'timeline blue';

    const headline = doc.createElement('div');
    headline.className = 'timeline-item headline';
    const ht = doc.createElement('div');
    ht.className = 'timeline-item-title';
    const hc = doc.createElement('div');
    hc.className = 'item-circle';
    const hp = doc.createElement('p');
    hp.textContent = '小站建设进程';
    hc.appendChild(hp);
    ht.appendChild(hc);
    headline.appendChild(ht);
    tl.appendChild(headline);

    for (const entry of entries) {
      const item = doc.createElement('div');
      item.className = 'timeline-item';
      const title = doc.createElement('div');
      title.className = 'timeline-item-title';
      const circle = doc.createElement('div');
      circle.className = 'item-circle';
      const p = doc.createElement('p');
      p.textContent = entry.title;
      circle.appendChild(p);
      title.appendChild(circle);

      const content = doc.createElement('div');
      content.className = 'timeline-item-content';
      const ol = doc.createElement('ol');
      for (const txt of entry.items) {
        const li = doc.createElement('li');
        li.textContent = txt;
        ol.appendChild(li);
      }
      content.appendChild(ol);

      item.appendChild(title);
      item.appendChild(content);
      tl.appendChild(item);
    }

    container.appendChild(tl);
    doc.body.appendChild(container);
    return { container, tl };
  }

  function runScript() {
    vm.runInNewContext(scriptSource, win, { filename: 'timeline-archive.js' });
  }

  return {
    doc,
    win,
    buildTimelineDom,
    runScript,
    getScrollCalls: () => scrollCalls,
    getReplaceCalls: () => replaceCalls,
    getWinListeners: () => winListeners,
    didGuardPace: () => paceSawRestartDisabled
  };
}

function makeSampleEntries() {
  const entries = [];
  // 8 heavy 2026 days (~1400 chars each) -> spans multiple pages
  for (let i = 8; i >= 1; i--) {
    entries.push({
      title: '2026-10-0' + i,
      items: Array.from({ length: 8 }, (_, k) => `2026-10-0${i} 第 ${k + 1} 条改动说明：${'性能与样式优化细节记录。'.repeat(15)}`)
    });
  }
  // 18 concise 2023 days -> 2 pages when filtered to 2023
  for (let i = 18; i >= 1; i--) {
    entries.push({
      title: '2023-05-' + String(i).padStart(2, '0'),
      items: ['日常维护更新', '小问题修复']
    });
  }
  // 4 concise 2022 days including annotated milestone
  entries.push({ title: '2022-12-01', items: ['初版优化'] });
  entries.push({ title: '2022-11-15', items: ['新增友链'] });
  entries.push({ title: '2022-09-01', items: ['样式调整'] });
  entries.push({ title: '诞生初期(部分记录缺失) 2022-08-09 ~ 2022-08-30', items: ['搭建 Hexo 博客'] });
  return entries;
}

const plain = (v) => JSON.parse(JSON.stringify(v));

test('pure helpers: buildPageNumbers keeps compact sliding window', () => {
  const env = createEnv();
  env.runScript();
  const api = env.win.__timelineArchive;

  assert.deepEqual(plain(api.buildPageNumbers(1, 5)), [1, 2, 3, 4, 5]);
  assert.deepEqual(plain(api.buildPageNumbers(1, 14)), [1, 2, 3, 4, 'ellipsis', 14]);
  assert.deepEqual(plain(api.buildPageNumbers(7, 14)), [1, 'ellipsis', 6, 7, 8, 'ellipsis', 14]);
  assert.deepEqual(plain(api.buildPageNumbers(14, 14)), [1, 'ellipsis', 11, 12, 13, 14]);
});

test('pure helpers: parseHash & formatHash cover page, year, legacy year and date anchors', () => {
  const env = createEnv();
  env.runScript();
  const api = env.win.__timelineArchive;
  const years = ['2026', '2023', '2022'];

  assert.deepEqual(plain(api.parseHash('', years)), { kind: 'state', year: 'all', page: 1 });
  assert.deepEqual(plain(api.parseHash('#page=3', years)), { kind: 'state', year: 'all', page: 3 });
  assert.deepEqual(plain(api.parseHash('#year=2023', years)), { kind: 'state', year: '2023', page: 1 });
  assert.deepEqual(plain(api.parseHash('#year=2023&page=2', years)), { kind: 'state', year: '2023', page: 2 });
  assert.deepEqual(plain(api.parseHash('#tl-year-2022', years)), { kind: 'state', year: '2022', page: 1 });
  assert.deepEqual(plain(api.parseHash('#tl-2026-10-05', years)), { kind: 'anchor', id: 'tl-2026-10-05' });

  assert.equal(api.formatHash('all', 1), '');
  assert.equal(api.formatHash('all', 3), '#page=3');
  assert.equal(api.formatHash('2023', 1), '#year=2023');
  assert.equal(api.formatHash('2023', 2), '#year=2023&page=2');
});

test('pagination splits long timeline, switches pages, repositions year dividers, and guards Pace', () => {
  const env = createEnv();
  const { tl } = env.buildTimelineDom(makeSampleEntries());
  env.runScript();

  assert.equal(tl.getAttribute('data-tl-archive'), '1');
  assert.ok(tl.classList.contains('tl-ready'));

  const visibleItems = () => tl.querySelectorAll(':scope > .tl-item').filter((el) => !el.hidden);
  const visibleYears = () => tl.querySelectorAll(':scope > .tl-year').filter((el) => !el.hidden);

  // Page 1 shows only a balanced subset of 2026 entries (not all 30!)
  const p1 = visibleItems();
  assert.ok(p1.length >= 2 && p1.length < 10, 'page 1 should be concise, got ' + p1.length);
  assert.equal(p1[0].id, 'tl-2026-10-08');
  assert.deepEqual(visibleYears().map((y) => y.id), ['tl-year-2026']);

  // Click bottom page 2 button -> switches page, keeps 2026 year divider visible above page 2's first item
  const p2Btn = tl.querySelectorAll('.tl-page-num').find((b) => b.getAttribute('data-tl-page') === '2');
  assert.ok(p2Btn, 'page 2 button exists');
  p2Btn.click();

  const p2 = visibleItems();
  assert.ok(p2.length >= 2);
  assert.notEqual(p2[0].id, p1[0].id);
  assert.equal(env.win.location.hash, '#page=2');
  assert.equal(env.didGuardPace(), true, 'Pace restartOnPushState must be suppressed during hash update');
  assert.equal(env.win.Pace.options.restartOnPushState, true, 'Pace option must be restored');
  assert.ok(env.getScrollCalls().length >= 1, 'bottom pager click scrolls back to timeline top');

  // Verify year divider sits immediately before page 2's first 2026 card
  const firstYearIdx = tl.children.indexOf(visibleYears()[0]);
  const firstItemIdx = tl.children.indexOf(p2[0]);
  assert.equal(firstYearIdx + 1, firstItemIdx, 'year divider must precede first visible card on page 2');
});

test('year filter chips narrow pages cleanly and deep-link anchor jumps to containing page', () => {
  const env = createEnv('#tl-2022-09-01');
  const { tl } = env.buildTimelineDom(makeSampleEntries());
  env.runScript();

  // Deep link #tl-2022-09-01 should auto-open the page containing tl-2022-09-01
  const target = env.doc.getElementById('tl-2022-09-01');
  assert.ok(target && !target.hidden, 'anchored 2022-09-01 card must be visible on initial load');

  // Filter to 2023 (18 concise days -> 2 pages: 15 + 3)
  const chip2023 = tl.querySelectorAll('.tl-chip').find((b) => b.getAttribute('data-tl-year') === '2023');
  assert.ok(chip2023);
  chip2023.click();
  assert.equal(env.win.location.hash, '#year=2023');
  assert.equal(chip2023.getAttribute('aria-pressed'), 'true');
  const vis2023P1 = tl.querySelectorAll(':scope > .tl-item').filter((el) => !el.hidden);
  assert.equal(vis2023P1.length, 15);
  assert.ok(vis2023P1.every((el) => el.id.startsWith('tl-2023-')));

  // Switch to page 2 of 2023 via top mini button (no scroll jump)
  const scrollsBefore = env.getScrollCalls().length;
  const miniNext = tl.querySelectorAll('.tl-mini-btn')[1];
  miniNext.click();
  assert.equal(env.win.location.hash, '#year=2023&page=2');
  assert.equal(env.getScrollCalls().length, scrollsBefore, 'top mini pager should not force scroll');
  const vis2023P2 = tl.querySelectorAll(':scope > .tl-item').filter((el) => !el.hidden);
  assert.equal(vis2023P2.length, 3);

  // Back to 全部 resets hash cleanly
  const chipAll = tl.querySelectorAll('.tl-chip').find((b) => b.getAttribute('data-tl-year') === 'all');
  chipAll.click();
  assert.equal(env.win.location.hash, '');
});

test('PJAX rebuild does not duplicate global window listeners and guards skip short timelines', () => {
  const env = createEnv();
  env.buildTimelineDom(makeSampleEntries());
  env.runScript();

  const resizeCount1 = (env.getWinListeners().resize || []).length;
  const hashCount1 = (env.getWinListeners().hashchange || []).length;
  assert.equal(resizeCount1, 1);
  assert.equal(hashCount1, 1);
  assert.equal(env.getWinListeners().resize[0].opts.passive, true);

  // Simulate PJAX navigation to a fresh /site/time/ DOM and rebuild
  env.buildTimelineDom(makeSampleEntries());
  env.win.__timelineArchive.build();
  assert.equal((env.getWinListeners().resize || []).length, 1, 'must not duplicate resize listener on PJAX');
  assert.equal((env.getWinListeners().hashchange || []).length, 1, 'must not duplicate hashchange listener on PJAX');

  // Guard check: timeline with < 8 items must remain untouched
  const short = env.buildTimelineDom([
    { title: '2026-10-01', items: ['a'] },
    { title: '2023-10-01', items: ['b'] }
  ]);
  env.win.__timelineArchive.build();
  assert.equal(short.tl.getAttribute('data-tl-archive'), null);
});

test('real source/site/time/index.md paginates completely; config cache versions match', () => {
  // 开源演示页是「主题功能里程碑」（非私有站日记），不钉具体日期/页数，
  // 只校验 CSS/config 不变量与分页完整性（条目不丢不重）。
  assert.match(cssSource, /\.tl-hidden[\s\S]*display:\s*none\s*!important/, 'CSS hides paginated items over grid');
  assert.doesNotMatch(cssSource, /@container\b/, 'CSS avoids @container due to gulp-clean-css ie11 compatibility');
  assert.match(configText, /timeline-archive\.css\?v=20261206-page1/);
  assert.match(configText, /timeline-archive\.js\?v=20261206-page1/);

  const re = /<!--\s*timeline\s+([^\r\n>]+?)\s*-->([\s\S]*?)<!--\s*endtimeline\s*-->/g;
  const rows = [];
  let m;
  while ((m = re.exec(timeMd))) {
    const body = m[2].trim();
    rows.push({
      title: m[1].trim(),
      cnt: (body.match(/^\s*\d+\.\s/gm) || []).length,
      chars: body.length
    });
  }

  assert.ok(rows.length >= 1, '时间轴页应至少有一个 timeline 条目');

  const env = createEnv();
  env.runScript();
  const pages = env.win.__timelineArchive.paginateRows(rows);
  assert.ok(pages.length >= 1, '分页结果非空');
  const flat = pages.flat().map((r) => r.title).sort();
  const orig = rows.map((r) => r.title).sort();
  // paginateRows 在 vm 上下文里执行，返回的数组带 vm 的 Array.prototype；
  // 展开成宿主数组再比较，避免 deepStrictEqual 因原型不同而误判（内容一致即通过）。
  assert.deepEqual([...flat], [...orig], '分页后条目应与原始条目一一对应（不丢不重）');
});
