/* ============================================================================
 * source/js/inject/settings-lazy.js —— 美化设置面板按需加载器 + 首屏轻量同步
 * ----------------------------------------------------------------------------
 * 目的：
 *   避免全站每页首屏下载并解析 ~111 KB 的美化面板相关脚本：
 *     - /js/winbox.bundle.min.js (15.6 KB)
 *     - /js/modules/appearance-fonts.js (7.1 KB)
 *     - /js/modules/appearance-backgrounds.js (29.8 KB)
 *     - /js/modules/settings.js (58.9 KB)
 *   同时保留首屏必须生效的轻量状态恢复（代码块字体、主题色派生变量、星空/雪花显隐、
 *   顶栏常驻类、FPS 采样、霓虹动画、8 小时日夜同步、reset_8 一次性迁移），
 *   并在首次调用 toggleWinbox() 时按精确依赖顺序加载上述 4 个脚本并打开面板。
 * ========================================================================== */
(function () {
  'use strict';

  var PANEL_SCRIPTS = [
    '/js/winbox.bundle.min.js',
    '/js/modules/appearance-fonts.js?v=20261010-preview1',
    '/js/modules/appearance-backgrounds.js?v=20261011-bgflash1',
    '/js/modules/settings.js?v=20261211-wb1'
  ];

  var FONT_LIST = ['LXGWScreen', 'LXGW', 'LXGWNeoXiHei', 'SourceHanSerif', 'ZhuZiAWan', 'HYTMR', 'TTQHB', 'default'];
  var FONT_DEFAULT = 'LXGWScreen';
  var CODE_FONT_LIST = ['Monaco_1', 'Consolas_1', 'MapleMono_1', 'Hack_1'];
  var CODE_FONT_DEFAULT = 'Monaco_1';
  var SYS_FONT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Lato, Roboto, 'PingFang SC', 'Microsoft JhengHei', 'Microsoft YaHei', sans-serif";
  var PRESET_KEYS = ['red', 'orange', 'yellow', 'matcha', 'green', 'puregreen', 'blue', 'heoblue', 'darkblue', 'purepurple', 'pink'];

  function lsGet(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, String(v)); } catch (e) {}
  }
  function lsDel(k) {
    try { localStorage.removeItem(k); } catch (e) {}
  }

  function initDefaults() {
    lsSet('blogbg', 'default');
    lsSet('universe', 'block');
    lsSet('fpson', '1');
    lsSet('transNum', '98');
    lsSet('font', FONT_DEFAULT);
    lsSet('codeFont', CODE_FONT_DEFAULT);
    lsSet('themeColor', 'green');
    lsSet('themeCustomColor', '#c74bd0');
    lsSet('rs', 'block');
    lsSet('mouse', 'on');
    lsSet('nekoOn', '1');
    lsSet('cursorOn', '1');
    lsSet('rippleOn', '0');
    lsSet('light', 'true');
    lsSet('snow', 'none');
    lsSet('fireflies', '0');
    lsSet('aside', '1');
    lsSet('asidePos', '1');
    lsSet('nav', '1');
    lsSet('bgFilterOn', '1');
    lsSet('bgFilterVal', 'blur(0px) saturate(108%) contrast(105%)');
  }

  // 1) 版本迁移标记（与 settings.js:84-102 保持一致；写入 reset_8='1' 后后续懒加载不会重复触发）
  if (lsGet('reset_8') == null) {
    lsSet('reset_8', '1');
    for (var i = 1; i <= 7; i++) lsDel('reset_' + i);
    initDefaults();
    setTimeout(function () {
      if (typeof window.fomalNotify === 'function') {
        window.fomalNotify({
          title: '提示🍒',
          message: ' (｡･∀･)ﾉﾞ由于网站部分设置项更新，当前已为您重置所有设置，祝您愉快！',
          position: 'top-left',
          offset: 50,
          showClose: true,
          type: 'success',
          duration: 8000
        });
      }
    }, 1500);
  }

  // 2) 常规字体 & 代码块字体（beauty-boot.js 仅预置了 --global-font，此处补白名单校验 + --code-font）
  var savedFont = lsGet('font');
  if (FONT_LIST.indexOf(savedFont) < 0) {
    savedFont = FONT_DEFAULT;
    lsSet('font', savedFont);
  }
  if (savedFont === 'default') {
    document.documentElement.style.setProperty('--global-font', SYS_FONT_STACK);
    if (document.body) document.body.style.fontFamily = SYS_FONT_STACK;
  } else {
    document.documentElement.style.setProperty('--global-font', savedFont);
    if (document.body) {
      document.body.style.fontFamily = "var(--global-font),-apple-system, IBM Plex Mono ,monosapce,'微软雅黑', sans-serif";
    }
  }
  var savedCodeFont = lsGet('codeFont');
  if (CODE_FONT_LIST.indexOf(savedCodeFont) < 0) {
    savedCodeFont = CODE_FONT_DEFAULT;
    lsSet('codeFont', savedCodeFont);
  }
  document.documentElement.style.setProperty('--code-font', savedCodeFont);

  // 3) 主题色及派生透明度变量（--text-bg-hover / --high-trans-color / --hh-trans-color）
  function validThemeHex(v) {
    return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  }
  function hexToRgb(hex) {
    return 'rgb(' + [1, 3, 5].map(function (pos) { return parseInt(hex.slice(pos, pos + 2), 16); }).join(', ') + ')';
  }
  function onColorInk(rgb) {
    var m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(String(rgb).trim());
    if (!m) return '#ffffff';
    var lin = function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    var L = 0.2126 * lin(+m[1]) + 0.7152 * lin(+m[2]) + 0.0722 * lin(+m[3]);
    return L > 0.19 ? '#141a1c' : '#ffffff';
  }
  function applyThemeColor(c) {
    if (typeof window.normalizeThemePreset === 'function') c = window.normalizeThemePreset(c);
    else if (c === 'purple') c = 'purepurple';
    else if (c === 'gray' || c === 'black') c = 'darkblue';

    var hex = lsGet('themeCustomColor');
    var palette = typeof map !== 'undefined' && map && typeof map.get === 'function' ? map : null;
    if (c === 'custom' && validThemeHex(hex)) {
      if (palette) palette.set('custom', hexToRgb(hex));
    } else if (PRESET_KEYS.indexOf(c) < 0) {
      c = 'green';
    }
    var rgb = (c === 'custom' && validThemeHex(hex))
      ? hexToRgb(hex)
      : ((palette && palette.get(c)) || 'rgb(57, 197, 187)');

    var tcEl = document.getElementById('themeColor');
    if (tcEl) tcEl.innerText = ':root{--theme-color:' + rgb + ' !important}';
    var ink = onColorInk(rgb);
    document.documentElement.style.setProperty('--on-theme', ink);
    document.documentElement.style.setProperty('--on-theme-away', ink === '#ffffff' ? '#000000' : '#ffffff');
    lsSet('themeColor', c);

    if (typeof window.GitCalendarRefresh === 'function') window.GitCalendarRefresh();
    if (window.__cursorColor !== rgb) {
      window.__cursorColor = rgb;
      if (typeof CURSOR !== 'undefined' && CURSOR && typeof CURSOR.refresh === 'function') {
        CURSOR.refresh();
      }
    }
    var channels = rgb.slice(4, -1);
    document.documentElement.style.setProperty('--text-bg-hover', 'rgba(' + channels + ', 0.7)');
    document.documentElement.style.setProperty('--high-trans-color', 'rgba(' + channels + ', 0.5)');
    document.documentElement.style.setProperty('--hh-trans-color', 'rgba(' + channels + ', 0.1)');
  }
  window.setColor = applyThemeColor;
  applyThemeColor(lsGet('themeColor'));

  // 4) 星空 / 雪花画布初始显隐
  if (lsGet('universe') == null) lsSet('universe', 'block');
  var uniEl = document.getElementById('universe');
  if (uniEl) uniEl.style.display = lsGet('universe');

  if (lsGet('snow') == null) lsSet('snow', 'none');
  var snowVal = lsGet('snow');
  var snowEl = document.getElementById('snow');
  if (snowEl) snowEl.style.display = snowVal;
  if (snowVal === 'block' && window.FOMAL_SNOW && typeof window.FOMAL_SNOW.refresh === 'function') {
    window.FOMAL_SNOW.refresh();
  }

  // 5) 顶栏常驻类（PJAX 换页需重挂；完整 settings.js 加载后自动让位）
  if (lsGet('nav') == null) lsSet('nav', '1');
  function applyNavClass() {
    var navEl = document.getElementById('nav');
    var navStyle = document.getElementById('nav-display');
    if (lsGet('nav') === '1') {
      if (navEl) { navEl.classList.add('nav_fixed'); navEl.classList.remove('nav_visible'); }
      if (navStyle) navStyle.innerText = ':root{--nav-visible-display:none;--nav-fixed-display:inline-flex;--sticky-top:76px;}';
    } else {
      if (navEl) { navEl.classList.add('nav_visible'); navEl.classList.remove('nav_fixed'); }
      if (navStyle) navStyle.innerText = ':root{--nav-visible-display:inline-flex;--nav-fixed-display:none;--sticky-top:20px;}';
    }
  }
  applyNavClass();
  document.addEventListener('pjax:complete', function () {
    if (window.__SETTINGS_LOADED__) return;
    applyNavClass();
  });

  // 6) 帧率监测（reading.js 不自启，由这里按 fpson 偏好启停）
  if (lsGet('fpson') == null) lsSet('fpson', '1');
  var fpsPanel = document.getElementById('fps');
  var fpsEnabled = lsGet('fpson') == 1;
  if (document.documentElement && document.documentElement.classList) {
    document.documentElement.classList.toggle('beauty-fps-off', !fpsEnabled);
  }
  if (fpsEnabled) {
    if (typeof window.startFps === 'function') window.startFps();
    if (fpsPanel) fpsPanel.style.display = 'block';
  } else {
    if (typeof window.stopFps === 'function') window.stopFps();
    if (fpsPanel) fpsPanel.style.display = 'none';
  }

  // 7) 背景滤镜默认值兜底（beauty-boot.js 在 bgFilterVal 缺失时留空）
  if (lsGet('bgFilterOn') == null) lsSet('bgFilterOn', '1');
  var bgFilterStyle = document.getElementById('bgFilterParam');
  if (bgFilterStyle && !bgFilterStyle.textContent) {
    var bfv = lsGet('bgFilterVal') || 'blur(0px) saturate(108%) contrast(105%)';
    bgFilterStyle.textContent = ':root{--bg-filter:' + (lsGet('bgFilterOn') === '0' ? 'none' : bfv) + ';}';
  }

  // 8) 黑夜霓虹灯动画（PJAX 换页需重挂；完整 settings.js 加载后自动让位）
  if (lsGet('light') == null) lsSet('light', 'true');
  function applyLight(flag) {
    var el;
    if ((el = document.getElementById('site-name'))) el.style.animation = flag ? 'light_15px 10s linear infinite' : 'none';
    if ((el = document.getElementById('site-title'))) el.style.animation = flag ? 'light_15px 10s linear infinite' : 'none';
    if ((el = document.getElementById('site-subtitle'))) el.style.animation = flag ? 'light_10px 10s linear infinite' : 'none';
    if ((el = document.getElementById('post-info'))) el.style.animation = flag ? 'light_5px 10s linear infinite' : 'none';
    var ms = document.getElementById('menu_shadow');
    if (ms) ms.innerText = flag ? ':root{--menu-shadow: 0 0 1px var(--theme-color);}' : ':root{--menu-shadow: none;}';
  }
  applyLight(lsGet('light') === 'true');
  document.addEventListener('pjax:complete', function () {
    if (window.__SETTINGS_LOADED__) return;
    applyLight(lsGet('light') === 'true');
  });

  // 9) 超过 8 小时自动日夜同步（与 settings.js:672-705 保持一致）
  var autoNightOff = !!(window.fomalDayNight && window.fomalDayNight.config && window.fomalDayNight.config.enabled === false);
  if (lsGet('lastTime') == null) lsSet('lastTime', Date.now() - 8.1 * 60 * 60 * 1000);
  var deltaSeconds = (Date.now() - Number(lsGet('lastTime'))) / 1000;
  if (deltaSeconds > 60 * 60 * 8 && !autoNightOff) {
    lsSet('lastTime', Date.now());
    var curHour = new Date().getHours();
    var curMode = document.documentElement.getAttribute('data-theme');
    var isDayNow = (window.fomalDayNight && typeof window.fomalDayNight.isDayNow === 'function')
      ? window.fomalDayNight.isDayNow()
      : (window.fomalAsideCalendar && typeof window.fomalAsideCalendar.isDayNow === 'function')
        ? window.fomalAsideCalendar.isDayNow()
        : (curHour >= 7 && curHour < 19);
    var modeIcons = document.querySelectorAll('[id="modeicon"]');
    if (!isDayNow && curMode !== 'dark') {
      if (typeof window.activateDarkMode === 'function') window.activateDarkMode();
      if (typeof window.saveToLocal !== 'undefined' && window.saveToLocal) window.saveToLocal.set('theme', 'dark', 2);
      if (document.body) document.body.classList.add('DarkMode');
      for (var mi1 = 0; mi1 < modeIcons.length; mi1++) modeIcons[mi1].setAttribute('xlink:href', '#icon-sun');
    } else if (isDayNow && curMode !== 'light') {
      if (typeof window.activateLightMode === 'function') window.activateLightMode();
      if (typeof window.saveToLocal !== 'undefined' && window.saveToLocal) window.saveToLocal.set('theme', 'light', 2);
      if (document.body) document.body.classList.remove('DarkMode');
      for (var mi2 = 0; mi2 < modeIcons.length; mi2++) modeIcons[mi2].setAttribute('xlink:href', '#icon-moon');
    }
  }

  // 10) 全局入口轻量桩：供 __fomal.check() 及模板内联 onclick 调用
  window.toggleRightside = function () {
    var el = document.getElementById('rightSideSet');
    var styleEl = document.getElementById('rightSide');
    if (!el || !styleEl) return;
    if (el.checked) {
      lsSet('rs', 'block');
      styleEl.innerText = ':root{--rightside-display: block}';
    } else {
      lsSet('rs', 'none');
      styleEl.innerText = ':root{--rightside-display: none}';
    }
  };

  // 11) 按需串行加载美化面板依赖（WinBox → 字体 → 背景 → settings.js）
  var loadPromise = null;
  var pendingOpen = false;

  function loadOne(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = function () { resolve(); };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('Failed to load ' + src));
      };
      (document.body || document.head).appendChild(s);
    });
  }

  function loadSettingsPanel() {
    if (window.__SETTINGS_LOADED__) return Promise.resolve();
    if (loadPromise) return loadPromise;
    loadPromise = PANEL_SCRIPTS.reduce(function (chain, src) {
      return chain.then(function () { return loadOne(src); });
    }, Promise.resolve()).then(function () {
      window.__SETTINGS_LOADED__ = true;
    }).catch(function (err) {
      loadPromise = null;
      throw err;
    });
    return loadPromise;
  }

  window.__loadSettingsPanel = loadSettingsPanel;

  function lazyToggleWinbox() {
    if (pendingOpen) return;
    pendingOpen = true;
    loadSettingsPanel().then(function () {
      pendingOpen = false;
      if (typeof window.toggleWinbox === 'function' && !window.toggleWinbox.__lazy) {
        window.toggleWinbox();
      }
    }).catch(function () {
      pendingOpen = false;
      if (typeof window.fomalNotify === 'function') {
        window.fomalNotify({
          title: '美化设置',
          message: '美化面板脚本加载失败，请稍后重试。',
          position: 'top-left',
          offset: 50,
          showClose: true,
          type: 'warning',
          duration: 3500
        });
      }
    });
  }
  lazyToggleWinbox.__lazy = true;
  window.toggleWinbox = lazyToggleWinbox;
})();
