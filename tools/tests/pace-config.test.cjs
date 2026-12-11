'use strict';
// Dependency-free: node --test tools/tests/pace-config.test.cjs
// 覆盖 _config.fomalhaut.yml 中 paceOptions 注入顺序与选项、
// 以及 source/js/inject/pace-pjax.js 的 PJAX 联动与首屏 DCL 超时收口。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const configText = fs.readFileSync(path.join(root, '_config.fomalhaut.yml'), 'utf8');
const bridgeSource = fs.readFileSync(path.join(root, 'source/js/inject/pace-pjax.js'), 'utf8');

function createHarness(initialReadyState = 'interactive') {
  const docListeners = Object.create(null);
  const winListeners = Object.create(null);
  const timers = [];
  let nextTimerId = 1;

  const doc = {
    readyState: initialReadyState,
    querySelector: () => null,
    addEventListener(ev, fn) { (docListeners[ev] = docListeners[ev] || []).push(fn); },
    dispatch(ev) { for (const fn of (docListeners[ev] || [])) fn({ type: ev }); }
  };

  let restartCount = 0;
  const pace = {
    running: true,
    options: {
      eventLag: false,
      elements: false,
      ajax: false,
      restartOnPushState: false,
      restartOnRequestAfter: false
    },
    sources: [{ states: { loading: 0, interactive: 50, complete: 100 }, progress: 50 }],
    restart() {
      restartCount++;
      this.running = true;
      const extras = (this.options.extraSources || []).map((Ctor) => new Ctor());
      this.sources = [{ states: { loading: 0, interactive: 50, complete: 100 }, progress: 100 }, ...extras];
    }
  };

  const win = {
    document: doc,
    Pace: pace,
    addEventListener(ev, fn) { (winListeners[ev] = winListeners[ev] || []).push(fn); },
    dispatch(ev) { for (const fn of (winListeners[ev] || [])) fn({ type: ev }); },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    }
  };
  win.window = win;

  vm.runInNewContext(bridgeSource, win, { filename: 'pace-pjax.js' });

  return {
    doc,
    win,
    pace,
    timers,
    getRestartCount: () => restartCount,
    flushTimer(ms) {
      for (const t of timers.slice()) {
        if (!t.cleared && t.ms === ms) {
          t.cleared = true;
          t.fn();
        }
      }
    }
  };
}

test('config injects window.paceOptions synchronously BEFORE async pace.min.js and loads pace-pjax.js', () => {
  const optIdx = configText.indexOf('window.paceOptions=');
  const paceIdx = configText.indexOf('pace-js@1.2.4/pace.min.js');
  const bridgeIdx = configText.indexOf('/js/inject/pace-pjax.js?v=20261207-pace1');

  assert.ok(optIdx > 0, 'window.paceOptions inline tag exists');
  assert.ok(paceIdx > optIdx, 'window.paceOptions must appear strictly before async pace.min.js');
  assert.ok(bridgeIdx > paceIdx, 'pace-pjax.js appears after pace.min.js');

  const m = configText.match(/window\.paceOptions=(\{[^}]+\})/);
  assert.ok(m, 'inline paceOptions object parses cleanly');
  const opts = vm.runInNewContext('(' + m[1] + ')');
  assert.equal(opts.eventLag, false);
  assert.equal(opts.elements, false);
  assert.equal(opts.ajax, false);
  assert.equal(opts.restartOnPushState, false);
  assert.equal(opts.restartOnRequestAfter, false);
});

test('DCL safety cap completes stalled DocumentMonitor after 2000ms if window.load has not fired', () => {
  const h = createHarness('interactive');
  assert.equal(h.pace.sources[0].progress, 50);

  h.flushTimer(2000);
  assert.equal(h.pace.sources[0].progress, 100, 'stalled DocumentMonitor must be finalized to 100');
});

test('normal window.load clears DCL safety timer', () => {
  const h = createHarness('interactive');
  h.doc.readyState = 'complete';
  h.win.dispatch('load');

  const active2s = h.timers.filter((t) => t.ms === 2000 && !t.cleared);
  assert.equal(active2s.length, 0, 'window.load should cancel pending DCL safety timer');
});

test('PJAX send starts Pace once via extraSources and complete/error finishes source to 100 immediately', () => {
  const h = createHarness('complete');

  // First PJAX navigation
  h.doc.dispatch('pjax:send');
  assert.equal(h.getRestartCount(), 1);
  assert.equal(h.pace.options.extraSources.length, 1);
  assert.equal(h.pace.sources.length, 2);
  assert.equal(h.pace.sources[1].progress, 15);
  assert.equal(h.win.__fomalPaceTest.isInFlight(), true);

  h.doc.dispatch('pjax:complete');
  assert.equal(h.pace.sources[1].progress, 100);
  assert.equal(h.win.__fomalPaceTest.isInFlight(), false);

  // Second PJAX navigation does not duplicate extraSources; error also finishes cleanly
  h.doc.dispatch('pjax:send');
  assert.equal(h.getRestartCount(), 2);
  assert.equal(h.pace.options.extraSources.length, 1, 'extraSources must not duplicate');
  assert.equal(h.pace.sources[1].progress, 15);

  h.doc.dispatch('pjax:error');
  assert.equal(h.pace.sources[1].progress, 100);
  assert.equal(h.win.__fomalPaceTest.isInFlight(), false);
});

test('PJAX 10s safety timeout finishes stuck source if neither complete nor error fires', () => {
  const h = createHarness('complete');
  h.doc.dispatch('pjax:send');
  assert.equal(h.pace.sources[1].progress, 15);

  h.flushTimer(10000);
  assert.equal(h.pace.sources[1].progress, 100);
  assert.equal(h.win.__fomalPaceTest.isInFlight(), false);
});
