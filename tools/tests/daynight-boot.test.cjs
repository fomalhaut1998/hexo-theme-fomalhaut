'use strict';
// Dependency-free: node --test tools/tests/daynight-boot.test.cjs
// 覆盖 source/js/inject/daynight-boot.js 的站点旋钮（enabled / latLng / themeKey 与运行期 setConfig）、
// 手动选择优先与过期清理，以及 source/js/modules/settings.js 那段「8 小时自动切换」是否听总开关。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const bootSource = fs.readFileSync(path.join(root, 'source/js/inject/daynight-boot.js'), 'utf8');
const calendarSource = fs.readFileSync(path.join(root, 'source/js/aside-calendar.js'), 'utf8');
const navSource = fs.readFileSync(path.join(root, 'source/js/modules/nav.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(root, 'source/js/modules/settings.js'), 'utf8');
const configText = fs.readFileSync(path.join(root, '_config.fomalhaut.yml'), 'utf8');
const widgetText = fs.readFileSync(path.join(root, 'source/_data/widget.yml'), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, 'real source section exists: ' + start);
  return source.slice(from, to);
}

// 固定「现在」：脚本内部到处 new Date()，不钉住就没法定日 / 夜
function fakeDate(iso, tzOffsetMinutes) {
  const fixed = new Date(iso).getTime();
  class FixedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  }
  if (typeof tzOffsetMinutes === 'number') {
    FixedDate.prototype.getTimezoneOffset = function () { return tzOffsetMinutes; };
  }
  return FixedDate;
}

function fakeIntl(tz) {
  return {
    DateTimeFormat: () => ({
      resolvedOptions: () => ({ timeZone: tz })
    })
  };
}

// vm 里造出来的数组/对象跨 realm，deepStrictEqual 会因原型不同而失败 —— 先拉回本 realm 再比
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function mkBody(classes) {
  return {
    classList: {
      add: (n) => classes.add(n),
      remove: (n) => classes.delete(n),
      contains: (n) => classes.has(n)
    }
  };
}

function boot(options) {
  options = options || {};
  const store = new Map();
  Object.keys(options.storage || {}).forEach((k) => store.set(k, String(options.storage[k])));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); }
  };
  const attributes = {};
  const classes = new Set();
  const icons = [];
  const calls = [];
  const listeners = {};
  const doc = {
    readyState: 'loading',
    documentElement: {
      setAttribute: (n, v) => { attributes[n] = String(v); },
      getAttribute: (n) => (n in attributes ? attributes[n] : null)
    },
    body: options.bodyInitiallyNull ? null : mkBody(classes),
    // 真实页面里 #modeicon 在 <body> 里，head 阶段摸不到它
    getElementById: (id) => ((id === 'modeicon' && doc.body)
      ? { setAttribute: (n, v) => { if (n === 'xlink:href') icons.push(v); } }
      : null),
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); }
  };
  const win = {
    document: doc,
    localStorage,
    Date: fakeDate(options.now || '2026-10-14T23:00:00', options.tzOffsetMinutes),
    activateDarkMode: () => { calls.push('dark'); attributes['data-theme'] = 'dark'; },
    activateLightMode: () => { calls.push('light'); attributes['data-theme'] = 'light'; }
  };
  if ('tz' in options) win.Intl = fakeIntl(options.tz);
  if ('ipLoacation' in options) win.ipLoacation = options.ipLoacation;
  if ('fomalNightConfig' in options) win.fomalNightConfig = options.fomalNightConfig;
  win.window = win;
  vm.createContext(win);
  vm.runInContext(bootSource, win, { filename: 'daynight-boot.js' });
  return {
    win, doc, store, attributes, classes, icons, calls, api: win.fomalDayNight,
    theme: () => (('data-theme' in attributes) ? attributes['data-theme'] : null),
    fire: (ev) => (listeners[ev] || []).forEach((fn) => fn()),
    attachBody: () => { doc.body = mkBody(classes); }
  };
}

const CHOICE_LIGHT = JSON.stringify({ value: 'light', expiry: Date.now() + 86400000 });

/* ---------- 首屏：有选择听选择，没选择按日出日落 ---------- */

test('夜里没手动选择 → 首屏写 dark，DOM 就绪后补 body.DarkMode 与图标', () => {
  const h = boot({ now: '2026-10-14T23:00:00', bodyInitiallyNull: true });
  assert.equal(h.theme(), 'dark');
  assert.deepEqual(h.calls, ['dark']);
  assert.deepEqual(h.icons, [], 'head 阶段还没有 body，#modeicon 摸不到');
  h.attachBody();
  h.fire('DOMContentLoaded');
  assert.equal(h.classes.has('DarkMode'), true);
  assert.deepEqual(h.icons, ['#icon-sun']);
});

test('白天没手动选择 → light，且不给 body 留 DarkMode', () => {
  const h = boot({ now: '2026-10-14T12:00:00' });
  assert.equal(h.theme(), 'light');
  assert.deepEqual(h.calls, ['light']);
  assert.equal(h.classes.has('DarkMode'), false);
});

test('未过期的手动选择优先：自动模式一个属性都不写', () => {
  const h = boot({ now: '2026-10-14T23:00:00', storage: { theme: CHOICE_LIGHT } });
  assert.equal(h.api.hasChoice(), true);
  assert.equal(h.api.apply(), null);
  assert.equal(h.theme(), null);
  assert.deepEqual(h.calls, []);
  assert.equal(h.store.get('theme'), CHOICE_LIGHT, '手动选择原样保留');
});

test('手动选择过期 → 键被清掉，自动模式重新接管', () => {
  const stale = JSON.stringify({ value: 'dark', expiry: 1 });
  const h = boot({ now: '2026-10-14T23:00:00', storage: { theme: stale } });
  assert.equal(h.api.hasChoice(), false);
  assert.equal(h.store.has('theme'), false);
  assert.equal(h.theme(), 'dark');
});

/* ---------- 旋钮：enabled / latLng / themeKey ---------- */

test('地理兜底：没写坐标时用访客时区推的经度', () => {
  const h = boot({ now: '2026-10-14T12:00:00' });
  const g = h.api.geo();
  assert.equal(g.src, 'tz');
  assert.equal(g.lat, 22.5319);
  assert.equal(g.lng, -new Date().getTimezoneOffset() / 4);
});

test('enabled:false 关掉自动模式：日夜都不动手，重复执行也不动手', () => {
  const h = boot({ now: '2026-10-14T23:00:00', fomalNightConfig: { enabled: false } });
  assert.equal(h.api.config.enabled, false);
  assert.equal(h.api.apply(), null);
  assert.equal(h.theme(), null);
  assert.deepEqual(h.calls, []);
  assert.equal(h.classes.has('DarkMode'), false);
  h.fire('DOMContentLoaded');
  assert.equal(h.theme(), null);
});

test('latLng 写死坐标：geo() 用它，日出日落按站点算而不是按访客', () => {
  const h = boot({ now: '2026-10-14T12:00:00', fomalNightConfig: { latLng: [43.8, 87.6] } });
  assert.deepEqual(plain(h.api.geo()), { lat: 43.8, lng: 87.6, src: 'config' });
  const d = new Date(2026, 9, 14, 12, 0, 0);
  const site = h.api.sunTimes(d, 43.8, 87.6);
  const fallback = h.api.sunTimes(d, 22.5319, 120);
  const lenSite = (site.set - site.rise) / 3600000;
  const lenFallback = (fallback.set - fallback.rise) / 3600000;
  // 独立参照：10-14 北纬 43.8° 白昼约 11.1h，北纬 22.5° 约 11.7h（纬度越高秋天白昼越短）
  assert.ok(lenSite > 10.5 && lenSite < 11.7, '站点坐标白昼 ' + lenSite.toFixed(2) + 'h 应在 11.1h 附近');
  assert.ok(lenFallback > 11.0 && lenFallback < 12.4, '兜底坐标白昼 ' + lenFallback.toFixed(2) + 'h 应在 11.7h 附近');
  assert.ok(lenSite < lenFallback, '同一时刻、两套坐标必须给出不同的白天长度');
});

test('latLng 非法 / 越界 / 字符串一律按没写处理（坏配置不该毁掉页面）', () => {
  const bad = boot({ now: '2026-10-14T12:00:00', fomalNightConfig: { latLng: 'nonsense' } });
  assert.equal(bad.api.config.latLng, null);
  assert.equal(bad.api.geo().src, 'tz');
  const range = boot({ now: '2026-10-14T12:00:00', fomalNightConfig: { latLng: [999, 0] } });
  assert.equal(range.api.config.latLng, null);
  const ok = boot({ now: '2026-10-14T12:00:00', fomalNightConfig: { latLng: '[22.5, 114.06]' } });
  assert.deepEqual(plain(ok.api.config.latLng), [22.5, 114.06], '写成一整条 JSON 字符串也认');
});

test('themeKey 可改：手动选择存在别的键里也认，默认键里的残留不会误判', () => {
  const cfg = { themeKey: 'themeX' };
  const custom = boot({ now: '2026-10-14T23:00:00', fomalNightConfig: cfg, storage: { themeX: CHOICE_LIGHT } });
  assert.equal(custom.api.themeKey, 'themeX');
  assert.equal(custom.api.hasChoice(), true);
  assert.equal(custom.api.apply(), null);
  assert.equal(custom.theme(), null);
  const legacyKeyOnly = boot({ now: '2026-10-14T23:00:00', fomalNightConfig: cfg, storage: { theme: CHOICE_LIGHT } });
  assert.equal(legacyKeyOnly.api.hasChoice(), false);
  assert.equal(legacyKeyOnly.theme(), 'dark', '换了键名，旧键里的内容就不算「访客选过」');
});

test('setConfig：运行期改旋钮立刻重算，非法值保持原值', () => {
  const h = boot({ now: '2026-10-14T23:00:00' });
  assert.equal(h.theme(), 'dark');
  assert.deepEqual(plain(h.api.setConfig({ latLng: [22.5, 114.06] }).latLng), [22.5, 114.06]);
  assert.deepEqual(plain(h.api.setConfig({ latLng: [999, 0] }).latLng), [22.5, 114.06], '越界坐标不覆盖已有值');
  assert.deepEqual(h.api.setConfig({ latLng: null }).latLng, null, '显式写 null 才清掉坐标');
  assert.equal(h.api.setConfig({ enabled: false }).enabled, false);
  assert.equal(h.api.setConfig({ themeKey: 'other' }).themeKey, 'other');
});

test('极昼极夜算不出日出日落 → 什么都不做', () => {
  const h = boot({ now: '2026-06-21T12:00:00', fomalNightConfig: { latLng: [89.9, 0] } });
  assert.equal(h.api.sunTimes(new Date(2026, 5, 21, 12, 0, 0), 89.9, 0), null);
  assert.equal(h.api.apply(), null);
  assert.equal(h.theme(), null);
});

/* ---------- 接线：_config、aside-calendar.js、settings.js ---------- */

test('_config.fomalhaut.yml：旋钮脚本排在 daynight-boot.js 之前，且是原样 HTML', () => {
  const iCfg = configText.indexOf('window.fomalNightConfig=window.fomalNightConfig||');
  // 上面注释里也提到了 daynight-boot.js，所以要认准真正的注入行
  const iBoot = configText.indexOf('<script src="/js/inject/daynight-boot.js');
  assert.ok(iCfg > 0 && iBoot > 0 && iCfg < iBoot, '配置那行必须在 daynight-boot.js 之前执行');
  assert.match(configText, /daynight-boot\.js\?v=20261122-tzguard/);
  assert.match(configText, /nav\.js\?v=20261208-navflex2/);
  assert.match(widgetText, /aside-calendar\.js\?v=20261122-tzguard/);
  assert.match(configText, /\{enabled:true,latLng:null,themeKey:'theme'\}/);
  assert.ok(!configText.includes('&lt;script'), '注入内容不该被转义成实体');
});

test('aside-calendar.js：启动时把旧旋钮报给共享实现，且地理判定交给它', () => {
  const iDef = calendarSource.indexOf('function syncSharedConfig()');
  const iCall = calendarSource.indexOf('\n  syncSharedConfig();');
  const iInit = calendarSource.lastIndexOf('applyDayNight();');
  assert.ok(iDef > 0 && iCall > iDef, 'syncSharedConfig 先定义后调用');
  assert.ok(iCall < iInit, '汇报必须排在解析期那次 applyDayNight() 之前');
  assert.match(calendarSource, /if \(fdn\) return fdn\.geo\(\);/);
  assert.match(calendarSource, /patch\.latLng = \[\+c\[0\], \+c\[1\]\]/);
});

// settings.js 那段「8 小时自动切换」是顶层代码，抽出来在 vm 里跑 —— 只用它自己的依赖项打桩
const scheduleBlock = section(settingsSource, '// 每12小时强制切换一次夜间模式', '// 切换自定义颜色');

function runSchedule(opts) {
  const writes = [];
  const calls = [];
  const attrs = { 'data-theme': opts.mode || 'light' };
  const classes = new Set(opts.darkClass ? ['DarkMode'] : []);
  const store = new Map([['lastTime', String(Date.now() - (opts.hoursAgo || 0) * 3600000)]]);
  const win = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); writes.push([k, String(v)]); }
    },
    document: {
      getElementsByTagName: () => [{ getAttribute: (n) => (n in attrs ? attrs[n] : null) }],
      getElementById: (id) => ({ setAttribute: (n, v) => { calls.push([id, n, v]); } }),
      querySelector: () => ({
        classList: {
          add: (n) => classes.add(n),
          remove: (n) => classes.delete(n),
          contains: (n) => classes.has(n)
        }
      })
    },
    activateDarkMode: () => { calls.push(['dark']); attrs['data-theme'] = 'dark'; },
    activateLightMode: () => { calls.push(['light']); attrs['data-theme'] = 'light'; },
    saveToLocal: { set: (k, v, ttl) => writes.push([k, String(v), ttl]) },
    Date
  };
  if (opts.fomalDayNight !== undefined) win.fomalDayNight = opts.fomalDayNight;
  if (opts.fomalAsideCalendar !== undefined) win.fomalAsideCalendar = opts.fomalAsideCalendar;
  win.window = win;
  vm.createContext(win);
  vm.runInContext(scheduleBlock, win, { filename: 'settings-schedule.js' });
  return { writes, calls, attrs, classes, store };
}

test('8 小时自动切换：模式不对时会切，并且按共享实现给的日夜判断走', () => {
  const night = runSchedule({
    mode: 'light', hoursAgo: 9,
    fomalDayNight: { config: { enabled: true }, isDayNow: () => false },
    fomalAsideCalendar: { isDayNow: () => true }   // 故意打架：必须听 fomalDayNight
  });
  assert.equal(night.attrs['data-theme'], 'dark');
  assert.ok(night.writes.some(([k, v, ttl]) => k === 'theme' && v === 'dark' && ttl === 2));
  assert.ok(night.calls.some((c) => c[0] === 'dark'));

  const day = runSchedule({
    mode: 'dark', hoursAgo: 9, darkClass: true,
    fomalDayNight: { config: { enabled: true }, isDayNow: () => true }
  });
  assert.equal(day.attrs['data-theme'], 'light');
  assert.equal(day.classes.has('DarkMode'), false, '切到白天要摘掉 body.DarkMode（原来写成了 add）');
  assert.ok(day.writes.some(([k, v, ttl]) => k === 'theme' && v === 'light' && ttl === 2));
});

test('8 小时自动切换：enabled:false 时这一段也不许动手', () => {
  const off = runSchedule({
    mode: 'light', hoursAgo: 9,
    fomalDayNight: { config: { enabled: false }, isDayNow: () => false }
  });
  assert.deepEqual(off.writes, []);
  assert.deepEqual(off.calls, []);
  assert.equal(off.attrs['data-theme'], 'light');
});

test('8 小时自动切换：8 小时内不动手', () => {
  const fresh = runSchedule({
    mode: 'light', hoursAgo: 1,
    fomalDayNight: { config: { enabled: true }, isDayNow: () => false }
  });
  assert.deepEqual(fresh.writes, []);
  assert.deepEqual(fresh.calls, []);
});

/* ---------- 代理出口 / 时区经度守卫 / 脏缓存清理 ---------- */

function hmUtc8(dt) {
  const hh = (dt.getUTCHours() + 8) % 24;
  const mm = dt.getUTCMinutes();
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

test('代理出口 / 跨时区 IP 坐标被拒绝，小雪日回退到时区兜底而非东京 05:23 / 15:31', () => {
  const tokyo = boot({
    now: '2026-11-22T12:00:00+08:00',
    tzOffsetMinutes: -480,
    tz: 'Asia/Shanghai',
    ipLoacation: { result: { location: { lat: 35.6762, lng: 139.6503 } } }
  });
  const g = tokyo.api.geo();
  assert.equal(g.src, 'tz');
  assert.equal(g.lng, 120);
  const nov22 = new Date(2026, 10, 22, 12, 0, 0);
  const s = tokyo.api.sunTimes(nov22, g.lat, g.lng);
  assert.equal(hmUtc8(s.rise), '06:17');
  assert.equal(hmUtc8(s.set), '17:15');
  assert.notEqual(hmUtc8(s.rise), '05:23');
  assert.notEqual(hmUtc8(s.set), '15:31');

  for (const [label, ip] of [
    ['美西', { result: { location: { lat: 37.3382, lng: -121.8863 } } }],
    ['伦敦', { result: { location: { lat: 51.5074, lng: -0.1278 } } }],
    ['显式 proxySuspect', { proxySuspect: true, result: { location: { lat: 22.5319, lng: 114.06 } } }]
  ]) {
    const h = boot({
      now: '2026-11-22T12:00:00+08:00',
      tzOffsetMinutes: -480,
      tz: 'Asia/Shanghai',
      ipLoacation: ip
    });
    assert.equal(h.api.geo().src, 'tz', label + ' 必须回退到 tz');
  }
});

test('asideCalGeo 缓存校验：旧版无版本号脏缓存清掉，同区 v2 缓存保留，跨区清掉', () => {
  const oldTokyo = boot({
    now: '2026-11-22T12:00:00+08:00',
    tzOffsetMinutes: -480,
    tz: 'Asia/Shanghai',
    storage: { asideCalGeo: JSON.stringify({ lat: 35.6762, lng: 139.6503 }) }
  });
  assert.equal(oldTokyo.api.geo().src, 'tz');
  assert.equal(oldTokyo.store.has('asideCalGeo'), false, '旧版东京缓存必须被清掉');

  const oldShenzhen = boot({
    now: '2026-11-22T12:00:00+08:00',
    tzOffsetMinutes: -480,
    tz: 'Asia/Shanghai',
    storage: { asideCalGeo: JSON.stringify({ lat: 22.5319, lng: 114.06 }) }
  });
  assert.equal(oldShenzhen.api.geo().src, 'tz');
  assert.equal(oldShenzhen.store.has('asideCalGeo'), false, '无版本号历史缓存统一重建');

  for (const [city, lat, lng] of [
    ['深圳', 22.5319, 114.06],
    ['北京', 39.9042, 116.4074],
    ['哈尔滨', 45.8038, 126.535],
    ['抚远', 48.3647, 135.08],
    ['喀什', 39.4704, 75.9897]
  ]) {
    const ok = boot({
      now: '2026-11-22T12:00:00+08:00',
      tzOffsetMinutes: -480,
      tz: 'Asia/Shanghai',
      storage: { asideCalGeo: JSON.stringify({ lat, lng, tz: 'Asia/Shanghai', v: 2 }) }
    });
    const g = ok.api.geo();
    assert.equal(g.src, 'cache', city + ' v2 缓存应命中');
    assert.equal(g.lat, lat);
    assert.equal(g.lng, lng);
  }

  const wrongTz = boot({
    now: '2026-11-22T12:00:00+08:00',
    tzOffsetMinutes: -480,
    tz: 'Asia/Shanghai',
    storage: { asideCalGeo: JSON.stringify({ lat: 22.5319, lng: 114.06, tz: 'America/New_York', v: 2 }) }
  });
  assert.equal(wrongTz.api.geo().src, 'tz');
  assert.equal(wrongTz.store.has('asideCalGeo'), false, '时区变化后旧缓存应被清理');
});

test('站点显式配置 fomalNightConfig.latLng 始终优先，不受访客时区过滤限制', () => {
  const h = boot({
    now: '2026-11-22T12:00:00+08:00',
    tzOffsetMinutes: -480,
    tz: 'Asia/Shanghai',
    fomalNightConfig: { latLng: [51.5074, -0.1278] }
  });
  assert.deepEqual(plain(h.api.geo()), { lat: 51.5074, lng: -0.1278, src: 'config' });
});

// nav.js 欢迎信息段的纯函数/发布层，抽到 vm 里验证代理过滤与联动通知
const welcomeBlock = section(navSource, '/* 欢迎信息 start */', '/* 后台核对：');

function runWelcomePublish(opts) {
  const store = new Map();
  Object.keys(opts.storage || {}).forEach((k) => store.set(k, String(opts.storage[k])));
  const events = [];
  const win = {
    Intl: fakeIntl(opts.tz || 'Asia/Shanghai'),
    Date: fakeDate(opts.now || '2026-11-22T12:00:00+08:00', opts.tzOffsetMinutes ?? -480),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); }
    },
    fomalAsideCalendar: {
      renderAll: () => events.push('renderAll'),
      applyDayNight: () => events.push('calApply')
    },
    fomalDayNight: {
      apply: () => events.push('bootApply')
    }
  };
  if ('initialIpLoacation' in opts) win.ipLoacation = opts.initialIpLoacation;
  win.window = win;
  vm.createContext(win);
  vm.runInContext(welcomeBlock, win, { filename: 'nav-welcome.js' });
  win.welcomePublish(opts.data, opts.writeCache !== false);
  return { win, store, events, ipLoacation: win.ipLoacation };
}

test('nav.js welcomePublish：疑似代理不污染 asideCalGeo / ipLoacation，保留已有同区 v2 缓存并通知重算', () => {
  const tokyoData = {
    ip: '1.2.3.4', nation: '日本', province: '东京都', city: '东京', district: '',
    lat: 35.6762, lng: 139.6503, source: 'ip-api'
  };

  // 1) 无旧缓存：清掉旧脏缓存、location 置 null、标记 proxySuspect、触发重绘
  const r1 = runWelcomePublish({
    data: tokyoData,
    storage: { asideCalGeo: JSON.stringify({ lat: 35.6762, lng: 139.6503 }) }
  });
  assert.equal(r1.ipLoacation.proxySuspect, true);
  assert.equal(r1.ipLoacation.result.location, null);
  assert.equal(r1.store.has('asideCalGeo'), false, '历史无版本号缓存应被清理');
  assert.deepEqual(r1.events, ['renderAll', 'bootApply']);

  // 2) 此前直连时缓存过深圳 v2：开代理后保留深圳 v2 缓存不被东京覆盖
  const validShenzhen = JSON.stringify({ lat: 22.5319, lng: 114.06, tz: 'Asia/Shanghai', v: 2 });
  const r2 = runWelcomePublish({
    data: tokyoData,
    storage: { asideCalGeo: validShenzhen }
  });
  assert.equal(r2.ipLoacation.proxySuspect, true);
  assert.equal(r2.ipLoacation.result.location, null);
  assert.equal(r2.store.get('asideCalGeo'), validShenzhen);
  assert.deepEqual(r2.events, ['renderAll', 'bootApply']);

  // 3) 重复拿到同样代理位置（proxySuspect 无坐标）：不再多余触发重绘
  const r3 = runWelcomePublish({
    data: tokyoData,
    initialIpLoacation: { proxySuspect: true, result: { location: null } },
    storage: { asideCalGeo: validShenzhen }
  });
  assert.deepEqual(r3.events, []);
});

test('nav.js welcomePublish：直连可信 IP 写入 v2 asideCalGeo 并立刻触发日历与日夜重算', () => {
  const szData = {
    ip: '5.6.7.8', nation: '中国', province: '广东省', city: '深圳市', district: '南山区',
    lat: 22.5319, lng: 114.06, source: 'ip-api'
  };
  const r = runWelcomePublish({
    data: szData,
    initialIpLoacation: { proxySuspect: true, result: { location: null } }
  });
  assert.equal(r.ipLoacation.proxySuspect, false);
  assert.deepEqual(plain(r.ipLoacation.result.location), { lat: 22.5319, lng: 114.06 });
  assert.deepEqual(plain(JSON.parse(r.store.get('asideCalGeo'))), {
    lat: 22.5319, lng: 114.06, tz: 'Asia/Shanghai', v: 2
  });
  assert.deepEqual(r.events, ['renderAll', 'bootApply']);
});
