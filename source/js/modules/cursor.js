/* ============================================================================
 * modules/cursor.js —— 鼠标相关：右键菜单 / 小猫咪 / 听话鼠标
 * ----------------------------------------------------------------------------
 * 本文件由 source/js/fomal.js 拆出（2026-10-03 屎山重构）。
 * 【重要】这里故意不套 IIFE：主题 pug 模板里有大量内联 onclick="xxx()"，
 *        以及别的脚本会直接调全局函数，所以本文件里的声明必须留在全局作用域。
 * ----------------------------------------------------------------------------
 * 包含的模块（括号内为拆分前在 fomal.js 里的行号）：
 *   · 小猫咪（529-752）—— 页面右下角跟着鼠标走的小猫 + 整点报时气泡（.neko）
 *   · 右键菜单（756-1063）—— 自定义右键菜单（rmf 对象是菜单项表，popupMenu 负责拼 HTML）
 *   · 听话鼠标（1337-1436）—— class Cursor：鼠标指针带缓动拖尾、hover 可点元素时变形
 * ----------------------------------------------------------------------------
 * 三个都跟"指针"有关，所以放一起；其实互相独立，可以单独删。
 * 加载方式：_config.fomalhaut.yml 的 inject.bottom 列表里以 <script defer> 引用。
 * ----------------------------------------------------------------------------
 * 【本文件目录】共 12 个顶层声明（行号可能随后续编辑漂移，找不到就 Ctrl+F 搜函数名）
 *    263  setMask()
 *    282  insertAtCursor(myField, myValue)
 *    314  rmf
 *    368  popupMenu()
 *    500  box
 *    502  addLongtabListener(target, callback)
 *    537  mouseMode
 *    538  changeMouseMode()
 *    574  CURSOR
 *    578  getStyle2
 *    588  map
 *    602  Cursor
 * ========================================================================== */

/* ------------------------------ 小猫咪 ------------------------------ */
// 独立于右键菜单 mouse 偏好；缺失的新设置默认开启，不重置旧设置。
var nekoEnabled = localStorage.getItem('nekoOn') !== '0';
function setNekoEnabled(enabled) {
  nekoEnabled = !!enabled;
  document.documentElement.classList.toggle('beauty-neko-off', !nekoEnabled);
  if (typeof nekoState === 'undefined' || !nekoState) return;
  if (!nekoEnabled) {
    if (nekoState.raf !== null) cancelAnimationFrame(nekoState.raf);
    nekoState.raf = null;
    clearInterval(window.__nekoClockTimer);
    window.__nekoClockTimer = null;
    nekoState.pointer = null;
    nekoState.rect = null;
    var cat = nekoElement();
    nekoStyle(cat, 'display', 'none');
    nekoClass(cat, 'hoverOn', false);
    nekoClass(cat, 'showMsg', false);
  } else {
    if (!window.__nekoClockTimer) window.__nekoClockTimer = setInterval(nekoClockTick, 1000);
    nekoClockTick();
    nekoQueue(true, true);
  }
}
/* 高频输入只记录最新值；统一在下一帧先读几何、再增量写入。 */
// 优先使用 window.innerWidth 避免脚本初始化阶段读取 body.clientWidth 触发强制同步回流（无 innerWidth 的单测环境自动回退）
var nekoViewportWidth = (typeof window.innerWidth === 'number' && window.innerWidth > 0)
  ? window.innerWidth
  : document.body.clientWidth;
if (nekoViewportWidth > 992) {
  var nekoState = { raf: null, geometryDirty: true, rectDirty: true, pointer: null,
    cat: null, rope: null, rect: null, info: null, top: null, setting: null, styles: new WeakMap() };

  function getBasicInfo() {
    var ViewH = window.innerHeight || document.documentElement.clientHeight || 0;
    var ScrollTop = window.scrollY || document.documentElement.scrollTop || 0;
    // 页面在顶部时小猫咪与绳子必然隐藏（Band_H=0），无需读取 document.body.scrollHeight 避免首屏强制回流
    if (ScrollTop <= 0.001) {
      return { ViewH: ViewH, DocH: ViewH, ScrollTop: ScrollTop, S_V: 0, Band_H: 0 };
    }
    var DocH = document.body.scrollHeight;
    var S_V = Math.max(0, DocH - ViewH);
    return { ViewH: ViewH, DocH: DocH, ScrollTop: ScrollTop, S_V: S_V,
      Band_H: S_V > 0 ? Math.max(0, Math.min(100, ScrollTop / S_V * 100)) : 0 };
  }
  function nekoElement() {
    if (!nekoState.cat || !nekoState.cat.isConnected) {
      nekoState.cat = document.querySelector('.neko');
      nekoState.rect = null;
      nekoState.rectDirty = true;
    }
    return nekoState.cat;
  }
  function nekoStyle(el, name, value) {
    if (!el) return;
    var values = nekoState.styles.get(el);
    if (!values) { values = Object.create(null); nekoState.styles.set(el, values); }
    // CSSOM 会规范化小数和单位，缓存目标值而不是反复比较序列化后的 style。
    if (values[name] === value) return;
    if (el.style[name] !== value) el.style[name] = value;
    values[name] = value;
  }
  function nekoClass(el, name, enabled) {
    if (el && el.classList.contains(name) !== enabled) el.classList.toggle(name, enabled);
  }
  function show(basicInfo) {
    nekoStyle(nekoElement(), 'display', basicInfo.ScrollTop > 0.001 ? 'block' : 'none');
  }
  function nekoTimeMsg() {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function nekoClockTick() {
    if (!nekoEnabled || document.hidden) return;
    var cat = nekoElement(), msg = nekoTimeMsg();
    if (cat && cat.getAttribute('data-msg') !== msg) cat.setAttribute('data-msg', msg);
  }
  function nekoQueue(geometry, rect) {
    nekoState.geometryDirty = nekoState.geometryDirty || !!geometry;
    nekoState.rectDirty = nekoState.rectDirty || !!rect;
    if (!nekoEnabled || nekoState.raf !== null || document.hidden) return;
    nekoState.raf = requestAnimationFrame(nekoFlush);
  }
  function nekoHoverTick(clientX, clientY) {
    if (!nekoEnabled) return;
    nekoState.pointer = { x: clientX, y: clientY };
    nekoQueue(false, false);
  }
  function nekoFlush() {
    nekoState.raf = null;
    if (!nekoEnabled || document.hidden) return;
    var cat = nekoElement(), setting = nekoState.setting;
    if (!cat || !setting) return;
    // 读阶段：mousemove 不重读 scrollHeight，也不每次重读猫咪矩形。
    var info = nekoState.geometryDirty || !nekoState.info ? getBasicInfo() : nekoState.info;
    var rect = nekoState.rect;
    if (nekoState.rectDirty && cat.style.display === 'block') {
      var measured = cat.getBoundingClientRect();
      rect = { left: measured.left, right: measured.right, top: measured.top, bottom: measured.bottom };
      nekoState.rectDirty = false;
    }
    var height = info.Band_H * setting.zoom * info.ViewH * 0.01;
    var top = height - 50;
    if (rect && nekoState.top !== null) {
      var delta = top - nekoState.top;
      rect = { left: rect.left, right: rect.right, top: rect.top + delta, bottom: rect.bottom + delta };
    }
    var visible = info.ScrollTop > 0.001;
    var p = nekoState.pointer;
    var hover = !!(visible && rect && p && p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom);
    // 写阶段：静态样式只在插件初始化时写，滚动仅更新高度、位置和状态。
    nekoStyle(nekoState.rope, 'height', height + 'px');
    nekoStyle(cat, 'top', top + 'px');
    show(info);
    nekoClass(cat, 'showMsg', visible && info.S_V > 0 && info.ScrollTop >= info.S_V - 1);
    nekoClass(cat, 'hoverOn', hover);
    if (hover) nekoClockTick();
    nekoState.info = info;
    nekoState.top = top;
    nekoState.rect = visible ? rect : null;
    nekoState.geometryDirty = false;
    // 从 display:none 恢复后的真实 CSS 矩形在下一帧读，避免强制同步布局。
    if (visible && !rect) nekoQueue(false, true);
  }
  setNekoEnabled(nekoEnabled);
  document.addEventListener('mousemove', function (e) { nekoHoverTick(e.clientX, e.clientY); });
  window.addEventListener('scroll', function () { nekoQueue(true, false); }, { passive: true });
  window.addEventListener('resize', function () { nekoQueue(true, true); }, { passive: true });
  window.addEventListener('mouseout', function (e) {
    if (!e.relatedTarget) { nekoState.pointer = null; nekoQueue(false, false); }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (nekoState.raf !== null) cancelAnimationFrame(nekoState.raf);
      nekoState.raf = null;
    } else { nekoClockTick(); nekoQueue(true, true); }
  });
  if (typeof ResizeObserver !== 'undefined') {
    nekoState.observer = new ResizeObserver(function () { nekoQueue(true, true); });
    nekoState.observer.observe(document.body);
  }
  // 猫咪不挡下方按钮；点击只有在下方没有控件时才回顶部。
  var nekoHitSelector = "a, button, input, select, textarea, label, summary, [onclick], [role='button'], [role='link'], #rightside, .search-mask, .search-dialog, #local-search, .neko, #myscoll";
  function nekoToTop() {
    if (!nekoEnabled) return;
    if (window.btf && typeof btf.scrollToDest === 'function') btf.scrollToDest(0, 500);
    else if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.addEventListener('click', function (e) {
    var cat = nekoElement();
    if (!nekoEnabled || !cat || cat.style.display !== 'block') return;
    var r = cat.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    var hit = document.elementFromPoint(e.clientX, e.clientY);
    if (hit && hit.closest && hit.closest(nekoHitSelector)) return;
    nekoToTop();
  });
  function initNekoScroll(ropeEl, option) {
    var setting = Object.assign({ top: '0', scroWidth: '6px', z_index: 9999, zoom: 0.9,
      borderRadius: '5px', right: '55.6px',
      nekoImg: 'https://bu.dusays.com/2022/07/20/62d812db74be9.png' }, option || {});
    if (!ropeEl) return;
    var cat = nekoElement();
    if (!cat) {
      cat = document.createElement('div');
      cat.className = 'neko';
      if (setting.nekoname) cat.id = setting.nekoname;
      cat.setAttribute('data-msg', nekoTimeMsg());
      if (ropeEl.parentNode) ropeEl.parentNode.insertBefore(cat, ropeEl.nextSibling);
      else if (ropeEl.parentElement) ropeEl.parentElement.appendChild(cat);
    }
    nekoState.cat = cat;
    nekoState.rope = ropeEl;
    nekoState.setting = setting;
    nekoState.styles = new WeakMap();
    nekoState.top = Number.isFinite(parseFloat(cat.style.top)) ? parseFloat(cat.style.top) : null;
    nekoState.rect = null;
    Object.assign(ropeEl.style, {
      position: 'fixed', width: setting.scroWidth, top: setting.top,
      zIndex: String(setting.z_index), backgroundColor: setting.bgcolor || '',
      borderRadius: setting.borderRadius, right: setting.right,
      backgroundImage: '-webkit-linear-gradient(45deg, rgba(255, 255, 255, 0.1) 25%, transparent 25%, transparent 50%, rgba(255, 255, 255, 0.1) 50%, rgba(255, 255, 255, 0.1) 75%, transparent 75%, transparent)',
      backgroundSize: 'contain'
    });
    Object.assign(cat.style, {
      position: 'fixed', zIndex: String(setting.z_index * 10),
      right: setting.right, backgroundImage: 'url(' + setting.nekoImg + ')'
    });
    if (ropeEl.removeEventListener) ropeEl.removeEventListener('click', nekoToTop);
    if (ropeEl.addEventListener) ropeEl.addEventListener('click', nekoToTop);
    if (cat.removeEventListener) cat.removeEventListener('click', nekoToTop);
    if (cat.addEventListener) cat.addEventListener('click', nekoToTop);
    if (!nekoEnabled) nekoStyle(cat, 'display', 'none');
    nekoQueue(true, true);
  }
  function bootNeko() {
    initNekoScroll(document.querySelector('#myscoll'), { bgcolor: 'rgb(0 0 0 / .5)', borderRadius: '2em', zoom: 0.9 });
    nekoClockTick();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootNeko, { once: true });
  else bootNeko();
  document.addEventListener('pjax:complete', function () {
    initNekoScroll(document.querySelector('#myscoll'), nekoState.setting || { bgcolor: 'rgb(0 0 0 / .5)', borderRadius: '2em', zoom: 0.9 });
    nekoClockTick();
    nekoQueue(true, true);
  });
}

/* 小猫咪 end */

/* ------------------------------ 右键菜单 ------------------------------ */
/* 原 fomal.js 756-1063 行，原样搬运，未改逻辑 */
/* 右键菜单 start */
function setMask() {
  //设置遮罩
  if (document.getElementsByClassName("rmMask")[0] != undefined)
    return document.getElementsByClassName("rmMask")[0];
  mask = document.createElement('div');
  mask.className = "rmMask";
  mask.style.width = window.innerWidth + 'px';
  mask.style.height = window.innerHeight + 'px';
  mask.style.background = '#fff';
  mask.style.opacity = '.0';
  mask.style.position = 'fixed';
  mask.style.top = '0';
  mask.style.left = '0';
  mask.style.zIndex = 998;
  document.body.appendChild(mask);
  document.getElementById("rightMenu").style.zIndex = 19198;
  return mask;
}

function insertAtCursor(myField, myValue) {

  //IE 浏览器
  if (document.selection) {
    myField.focus();
    sel = document.selection.createRange();
    sel.text = myValue;
    sel.select();
  }

  //FireFox、Chrome等
  else if (myField.selectionStart || myField.selectionStart == '0') {
    var startPos = myField.selectionStart;
    var endPos = myField.selectionEnd;

    // 保存滚动条
    var restoreTop = myField.scrollTop;
    myField.value = myField.value.substring(0, startPos) + myValue + myField.value.substring(endPos, myField.value.length);

    if (restoreTop > 0) {
      myField.scrollTop = restoreTop;
    }

    myField.focus();
    myField.selectionStart = startPos + myValue.length;
    myField.selectionEnd = startPos + myValue.length;
  } else {
    myField.value += myValue;
    myField.focus();
  }
}

let rmf = { isOpen: false };
function hideRmMask() {
  var masks = document.getElementsByClassName('rmMask');
  for (var i = 0; i < masks.length; i++) masks[i].style.display = 'none';
}
rmf.showRightMenu = function (isTrue, x = 0, y = 0) {
  let rightMenu = document.getElementById('rightMenu');
  rmf.isOpen = !!isTrue;
  if (!rightMenu) {
    if (!isTrue) hideRmMask();
    return;
  }
  rightMenu.style.top = x + 'px';
  rightMenu.style.left = y + 'px';

  if (isTrue) {
    rightMenu.style.display = 'block';
  } else {
    rightMenu.style.display = 'none';
    hideRmMask();
  }
}

rmf.copyWordsLink = function () {
  let url = window.location.href
  let txa = document.createElement("textarea");
  txa.value = url;
  document.body.appendChild(txa)
  txa.select();
  document.execCommand("Copy");
  document.body.removeChild(txa);
}
rmf.switchReadMode = function () {
  const $body = document.body
  $body.classList.add('read-mode')
  const newEle = document.createElement('button')
  newEle.type = 'button'
  newEle.className = 'fas fa-sign-out-alt exit-readmode'
  $body.appendChild(newEle)

  function clickFn() {
    $body.classList.remove('read-mode')
    newEle.remove()
    newEle.removeEventListener('click', clickFn)
  }

  newEle.addEventListener('click', clickFn)
}

//复制选中文字
rmf.copySelect = function () {
  document.execCommand('Copy', false, null);
}

//回到顶部
rmf.scrollToTop = function () {
  document.getElementsByClassName("menus_items")[1].setAttribute("style", "");
  document.getElementById("name-container").setAttribute("style", "display:none");
  btf.scrollToDest(0, 500);
}

/* 移除空体 { passive: false } 的 touchmove 监听：它不拦截任何事件，却会让移动端浏览器退回主线程滚动。 */

function popupMenu() {
  function showGroup(id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'block';
  }
  window.oncontextmenu = function (event) {
    // if (event.ctrlKey) return true;

    // 当关掉自定义右键时候直接返回
    if (mouseMode == "off") return true;

    var hiddenGroups = document.querySelectorAll('.rightMenu-group.hide');
    for (var i = 0; i < hiddenGroups.length; i++) hiddenGroups[i].style.display = 'none';
    if (document.getSelection().toString()) {
      showGroup('menu-text');
    }
    if (document.getElementById('post') || document.getElementById('page')) {
      showGroup('menu-post');
    }
    var el = event.target || window.document.body;
    var linkEl = (el && el.closest) ? el.closest('a[href]') : (el && el.tagName === 'A' ? el : null);
    var a = /^(?:http(s)?:\/\/)?[\w.-]+(?:\.[\w\.-]+)+[\w\-\._~:/?#[\]@!\$&'\*\+,;=.]+$/
    if (a.test(window.getSelection().toString()) && !linkEl) {
      showGroup('menu-too');
    }
    if (el && el.tagName == 'IMG') {
      showGroup('menu-img');
      rmf.openWithNewTab = function () {
        window.open(el.src);
        // window.location.reload();
      }
      rmf.click = function () {
        el.click()
      }
      rmf.copyLink = function () {
        let url = el.src
        let txa = document.createElement("textarea");
        txa.value = url;
        document.body.appendChild(txa)
        txa.select();
        document.execCommand("Copy");
        document.body.removeChild(txa);
      }
      rmf.saveAs = function () {
        var a = document.createElement('a');
        var url = el.src;
        var filename = url.split("/").pop() || 'image';
        a.href = url;
        a.download = filename;
        a.click();
        window.URL.revokeObjectURL(url);
      }
    } else if (linkEl) {
      showGroup('menu-to');
      rmf.open = function () {
        if (linkEl.href.indexOf("http://") == -1 && linkEl.href.indexOf("https://") == -1 || linkEl.href.indexOf("yisous.xyz") != -1) {
          pjax.loadUrl(linkEl.href)
        }
        else {
          location.href = linkEl.href
        }
      }
      rmf.openWithNewTab = function () {
        window.open(linkEl.href);
        // window.location.reload();
      }
      rmf.copyLink = function () {
        let url = linkEl.href
        let txa = document.createElement("textarea");
        txa.value = url;
        document.body.appendChild(txa)
        txa.select();
        document.execCommand("Copy");
        document.body.removeChild(txa);
      }
    } else if (el && (el.tagName == "TEXTAREA" || el.tagName == "INPUT")) {
      showGroup('menu-paste');
      rmf.paste = function () {
        navigator.permissions
          .query({
            name: 'clipboard-read'
          })
          .then(result => {
            if (result.state == 'granted' || result.state == 'prompt') {
              //读取剪贴板
              navigator.clipboard.readText().then(text => {
                insertAtCursor(el, text)
              })
            } else {
              Snackbar.show({
                text: '请允许读取剪贴板！',
                pos: 'top-center',
                showAction: false,
              })
            }
          })
      }
    }
    let pageX = event.clientX + 10;
    let pageY = event.clientY;
    var rmEl = document.getElementById('rightMenu');
    var rmWidth = 0, rmHeight = 0;
    if (rmEl) {
      var prevVis = rmEl.style.visibility;
      rmEl.style.visibility = 'hidden';
      rmEl.style.display = 'block';
      rmWidth = rmEl.offsetWidth;
      rmHeight = rmEl.offsetHeight;
      rmEl.style.visibility = prevVis;
    }
    if (pageX + rmWidth > window.innerWidth) {
      pageX -= rmWidth + 10;
    }
    if (pageY + rmHeight > window.innerHeight) {
      pageY -= pageY + rmHeight - window.innerHeight;
    }
    mask = setMask();
    mask.onclick = () => {
      rmf.showRightMenu(false);
    };
    rmf.showRightMenu(true, pageY, pageX);
    mask.style.display = 'flex';
    return false;
  };

  if (!popupMenu.__bound) {
    popupMenu.__bound = true;
    document.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.rightMenu-item')) {
        hideRmMask();
      }
    });
    window.addEventListener('resize', function () {
      if (rmf.isOpen) rmf.showRightMenu(false);
    }, { passive: true });
    window.addEventListener('click', function () {
      if (rmf.isOpen) rmf.showRightMenu(false);
    });
  }
}
if (!(navigator.userAgent.match(/(phone|pad|pod|iPhone|iPod|ios|iPad|Android|Mobile|BlackBerry|IEMobile|MQQBrowser|JUC|Fennec|wOSBrowser|BrowserNG|WebOS|Symbian|Windows Phone)/i))) {
  popupMenu()
}
const box = document.documentElement

function addLongtabListener(target, callback) {
  let timer = 0 // 初始化timer

  target.ontouchstart = () => {
    timer = 0 // 重置timer
    timer = setTimeout(() => {
      callback();
      timer = 0
    }, 380) // 超时器能成功执行，说明是长按
  }

  target.ontouchmove = () => {
    clearTimeout(timer) // 如果来到这里，说明是滑动
    timer = 0
  }

  target.ontouchend = () => { // 到这里如果timer有值，说明此触摸时间不足380ms，是点击
    if (timer) {
      clearTimeout(timer)
    }
  }
}

addLongtabListener(box, popupMenu)

// 全屏
rmf.fullScreen = function () {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
}

// 右键开关
if (localStorage.getItem("mouse") == undefined) {
  localStorage.setItem("mouse", "on");
}
var mouseMode = localStorage.getItem("mouse");
function changeMouseMode() {
  if (localStorage.getItem("mouse") == "on") {
    mouseMode = "off";
    localStorage.setItem("mouse", "off");
    debounce(function () {
      fomalNotify({
            title: "切换右键模式成功🍔",
            message: "当前鼠标右键已恢复为系统默认！",
            position: 'top-left',
            offset: 50,
            showClose: true,
            type: "success",
            duration: 5000
          })
    }, 300);
  } else {
    mouseMode = "on";
    localStorage.setItem("mouse", "on");
    debounce(function () {
      fomalNotify({
            title: "切换右键模式成功🍔",
            message: "当前鼠标右键已更换为网站指定样式！",
            position: 'top-left',
            offset: 50,
            showClose: true,
            type: "success",
            duration: 5000
          })
    }, 300);
  }
}
/* 右键菜单 end */

/* ------------------------------ 听话鼠标 ------------------------------ */
/* 原 fomal.js 1337-1436 行；位移分层、目标按需识别、空闲停帧。 */
/* 听话鼠标 start */
var CURSOR;

Math.lerp = (a, b, n) => (1 - n) * a + n * b;

const getStyle2 = (el, attr) => {
  try {
    return window.getComputedStyle
      ? window.getComputedStyle(el)[attr]
      : el.currentStyle[attr];
  } catch (e) { }
  return "";
};

// 为了屏蔽异步加载导致无法读取颜色值，这里统一用哈希表预处理
const map = new Map();
map.set('red', "rgb(239, 90, 90)"); // 珊瑚红 #EF5A5A
map.set('orange', "rgb(215, 146, 77)"); // 暖杏橙 #D7924D
map.set('yellow', "rgb(196, 166, 74)"); // 蜂蜜金 #C4A64A
map.set('green', "rgb(57, 197, 187)"); // 青绿 #39C5BB
map.set('puregreen', "rgb(77, 175, 135)"); // 玉石绿 #4DAF87
map.set('blue', "rgb(74, 156, 199)"); // 晴空蓝 #4A9CC7
map.set('heoblue', "rgb(97, 106, 209)"); // 柔靛蓝 #616AD1（2026-10-14：色相 224°→235°，与晴空蓝拉开）
map.set('matcha', "rgb(102, 179, 77)"); // 抹茶绿 #66B34D（2026-10-14 新增：补 80°–150° 黄绿档，色相 105°）
map.set('darkblue', "rgb(113, 133, 156)"); // 雾蓝灰 #71859C
map.set('purepurple', "rgb(147, 90, 205)"); // 紫罗兰 #935ACD
map.set('pink', "rgb(237, 112, 155)"); // 樱花粉 #ED709B
// 下架的预设保留存储键迁移；首屏、鼠标与设置面板采用同一规则。
function normalizeThemePreset(c) {
  if (c === 'purple') return 'purepurple';
  if (c === 'gray' || c === 'black') return 'darkblue';
  return c;
}
class Cursor {
  constructor() {
    this.enabled = localStorage.getItem('cursorOn') !== '0';
    this.pos = { curr: null, prev: null };
    this.pointerCache = new WeakMap();
    this.controlCache = new WeakMap();
    this.ancestorPointerCache = new WeakMap();
    this.__raf = null;
    this.__hoverDirty = false;
    this.create();
    this.init();
  }

  move(left, top) {
    const value = 'translate3d(' + left + 'px, ' + top + 'px, 0)';
    if (this.__transform !== value) {
      this.layer.style.transform = value;
      this.__transform = value;
    }
  }

  create() {
    if (!this.cursor) {
      // 位移与 #cursor.hover/active 的 scale 分层：保留原来的 16px 尺寸与 0.2s 缩放。
      this.layer = document.createElement('div');
      this.layer.id = 'cursor-position';
      Object.assign(this.layer.style, { position: 'fixed', left: '0px', top: '0px',
        width: '16px', height: '16px', pointerEvents: 'none', zIndex: '10086' });
      this.cursor = document.createElement('div');
      this.cursor.id = 'cursor';
      this.cursor.classList.add('hidden');
      this.cursor.style.left = '0px';
      this.cursor.style.top = '0px';
      this.layer.appendChild(this.cursor);
    }
    if (!this.layer.isConnected) document.body.appendChild(this.layer);
    if (!this.scr) this.scr = document.createElement('style');
    const display = this.enabled ? '' : 'none';
    if (this.layer.style.display !== display) this.layer.style.display = display;
    // 原地改样式，不移除；任何时候都不能露出文字区域的系统 I 形光标。
    if (!this.scr.isConnected) document.body.appendChild(this.scr);
    const color = map.get(normalizeThemePreset(localStorage.getItem('themeColor'))) || map.get('green');
    if (this.color !== color) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="8px" height="8px"><circle cx="4" cy="4" r="4" fill="' + color + '"/></svg>';
      this.scr.textContent = '* {cursor: url("data:image/svg+xml,' + encodeURIComponent(svg) + '") 4 4, auto}';
      this.color = color;
    }
    // 插入/替换 CSS 文本会重新创建 CSSStyleSheet；必须最后设置 disabled。
    this.scr.disabled = !this.enabled;
  }

  setClass(name, enabled) {
    if (this.cursor.classList.contains(name) !== enabled) this.cursor.classList.toggle(name, enabled);
  }

  isPointer(target) {
    if (target && target.nodeType !== 1) target = target.parentElement;
    if (!target || !target.isConnected) return false;
    // 控件身份与 CSS 结果分开缓存：子元素往返不再重复 closest / 祖先样式查询。
    let control = this.controlCache.get(target);
    if (control === undefined) {
      control = target.closest('a[href], button, summary, label, input[type="button"], input[type="submit"], input[type="reset"], [onclick], [role="button"], [role="link"], .wb-control > span');
      this.controlCache.set(target, control);
    }
    // WinBox 的标题栏按钮本来就是 cursor:pointer；标题和缩放边缘不走此快路径。
    // disabled 读当前值，不能把已禁用按钮的旧结果复用。
    if (control) return !control.disabled;
    if (this.pointerCache.has(target)) return this.pointerCache.get(target);
    let pointer = false;
    const path = [];
    for (let el = target; el; el = el.parentElement) {
      if (this.ancestorPointerCache.has(el)) {
        pointer = this.ancestorPointerCache.get(el);
        break;
      }
      path.push(el);
      if (getStyle2(el, 'cursor') === 'pointer') { pointer = true; break; }
    }
    // 保留原来的“任意祖先 pointer”语义；只在同一 hover / 样式版本共享祖先链。
    for (const el of path) this.ancestorPointerCache.set(el, pointer);
    this.pointerCache.set(target, pointer);
    return pointer;
  }

  invalidatePointer(hitTest, clearCache = true) {
    if (!this.enabled) return;
    // 观察器可能在一帧内多次投递：这里只标脏，统一在 render 重建一次。
    this.__pointerInvalid = this.__pointerInvalid || clearCache;
    this.__hoverDirty = true;
    this.__hitTest = this.__hitTest || !!hitTest;
    if (this.pos.curr) this.start();
  }

  fpsOutputNode(node) {
    if (node.nodeType === 3) return true;
    if (node.nodeType !== 1 || node.tagName !== 'SPAN' || !node.getAttributeNames) return false;
    if (![...node.childNodes].every(child => child.nodeType === 3)) return false;
    const name = node.getAttribute('class');
    const attrs = node.getAttributeNames().sort().join(',');
    if (name === 'fps-label' || name === 'fps-value') return attrs === 'class';
    if (name !== 'fps-state') return false;
    if (attrs === 'class,data-state') return /^(?:good|warn|low)$/.test(node.getAttribute('data-state') || '');
    // 兼容仍可能被缓存的旧版 reading.js：它给状态 span 内联写 color。
    return attrs === 'class,style' &&
      /^\s*color\s*:\s*(?:#bd0000|red|orange|#9338e6|#08b7e4|#39c5bb)\s*;?\s*$/i.test(node.getAttribute('style'));
  }

  pointerMutation(record) {
    const target = record.target;
    if (target === this.scr || this.scr.contains(target) ||
      target === this.layer || this.layer.contains(target)) return 0;
    // 精确排除已知纯装饰数据；不能泛化为忽略所有 class / style / 文本变化。
    if (record.type === 'attributes' && record.attributeName === 'data-msg' &&
      target.nodeType === 1 && target.classList.contains('neko')) return 0;
    const element = target.nodeType === 1 ? target : target.parentElement;
    // 豁免高频纯装饰更新（页脚每秒计时器、首页打字机字幕、AI 对话流式文本），避免静置/打字时不断作废指针缓存
    if (element && element.closest) {
      if (element.closest('#workboard') && (record.type === 'characterData' || record.type === 'childList')) return 0;
      if (element.closest('#subtitle') && (record.type === 'characterData' || record.type === 'childList')) return 0;
    }
    const fps = element && element.closest('#fps');
    if (fps) {
      if (record.type === 'attributes' && record.attributeName === 'title' && target === fps) return 0;
      // 只豁免计数器已知的纯文字 / 着色 span 输出，未知控件或重排仍全失效。
      // 输出宽度变化可能改变命中元素，因此仍需重查位置。
      if (record.type === 'childList' && target === fps && record.addedNodes && record.removedNodes &&
        [...record.addedNodes, ...record.removedNodes].every(node => this.fpsOutputNode(node))) return 1;
      if (record.type === 'characterData' && (element === fps ||
        (element.parentElement === fps && this.fpsOutputNode(element)))) return 1;
    }
    return 2;
  }

  refresh() {
    this.create();
    this.setClass('active', false);
    this.invalidatePointer(true);
    // 不重绑事件、不重置位置、不创建第二条动画链；样式节点始终留在 DOM。
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    this.create();
    if (!this.enabled) {
      this.pause();
      this.pos.curr = this.pos.prev = null;
      if (this.observer) this.observer.disconnect();
    } else {
      this.refresh();
      this.observe();
    }
  }

  observe() {
    if (this.enabled && this.observer) {
      this.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    }
  }

  init() {
    if (this.__bound) return;
    this.__bound = true;
    const trackTarget = e => {
      if (!this.enabled) return;
      if (this.target !== e.target) {
        this.target = e.target;
        this.__styleInvalid = true;
        this.__hoverDirty = true;
      }
    };
    document.addEventListener('mousemove', e => {
      if (!this.enabled) return;
      trackTarget(e);
      this.pos.curr = { x: e.clientX - 8, y: e.clientY - 8 };
      this.setClass('hidden', false);
      this.start();
    }, { passive: true });
    document.addEventListener('mouseover', e => {
      if (!this.enabled) return;
      trackTarget(e);
      // :hover / 兄弟选择器可能改变非语义区域的 cursor，下一帧更新 CSS 版本；
      // 控件身份缓存不受纯 hover 切换影响。
      this.__styleInvalid = true;
      this.__hoverDirty = true;
      if (this.pos.curr) this.start();
    }, { passive: true });
    document.addEventListener('mouseout', e => {
      if (!this.enabled) return;
      this.target = e.relatedTarget;
      this.__styleInvalid = true;
      this.__hoverDirty = true;
      if (this.pos.curr) this.start();
    }, { passive: true });
    document.addEventListener('mouseenter', () => { if (this.enabled && this.pos.curr) this.setClass('hidden', false); });
    document.addEventListener('mouseleave', () => this.pause());
    window.addEventListener('blur', () => this.pause());
    document.addEventListener('mousedown', () => { if (this.enabled) this.setClass('active', true); });
    document.addEventListener('mouseup', () => this.setClass('active', false));
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
    window.addEventListener('scroll', () => this.invalidatePointer(true), { passive: true });
    window.addEventListener('resize', () => this.invalidatePointer(true), { passive: true });
    document.addEventListener('pjax:complete', () => this.refresh());
    document.addEventListener('load', e => {
      if (e.target && e.target.tagName === 'LINK') this.invalidatePointer(true);
    }, true);
    if (typeof MutationObserver !== 'undefined') {
      this.observer = new MutationObserver(records => {
        if (!this.enabled) return;
        let change = 0;
        for (const record of records) {
          change = Math.max(change, this.pointerMutation(record));
          if (change === 2) break;
        }
        if (change) this.invalidatePointer(true, change === 2);
      });
      this.observe();
    }
  }

  pause() {
    if (this.__raf !== null) cancelAnimationFrame(this.__raf);
    this.__raf = null;
    this.setClass('hidden', true);
    this.setClass('active', false);
    this.setClass('hover', false);
    this.target = null;
  }

  start() {
    if (!this.enabled || this.__raf !== null || document.hidden || !this.pos.curr || this.cursor.classList.contains('hidden')) return;
    this.__raf = requestAnimationFrame(() => { this.__raf = null; this.render(); });
  }

  render() {
    const curr = this.pos.curr;
    if (!this.enabled || !curr || document.hidden) return;
    // 样式读取必须在 transform / class 写入之前完成，且每帧只处理最后一个目标。
    if (this.__hoverDirty) {
      if (this.__hitTest) {
        const target = document.elementFromPoint(curr.x + 8, curr.y + 8);
        if (target !== this.target) this.__styleInvalid = true;
        this.target = target;
      }
      if (this.__pointerInvalid) this.controlCache = new WeakMap();
      if (this.__pointerInvalid || this.__styleInvalid) {
        this.pointerCache = new WeakMap();
        this.ancestorPointerCache = new WeakMap();
      }
      this.__pointerInvalid = this.__styleInvalid = false;
      const hover = this.isPointer(this.target);
      this.__hoverDirty = false;
      this.__hitTest = false;
      this.setClass('hover', hover);
    }
    if (!this.pos.prev) this.pos.prev = { x: curr.x, y: curr.y };
    const dx = curr.x - this.pos.prev.x, dy = curr.y - this.pos.prev.y;
    const moving = Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1;
    this.pos.prev.x = moving ? Math.lerp(this.pos.prev.x, curr.x, 0.15) : curr.x;
    this.pos.prev.y = moving ? Math.lerp(this.pos.prev.y, curr.y, 0.15) : curr.y;
    this.move(this.pos.prev.x, this.pos.prev.y);
    if (moving) this.start();
  }
}

(() => {
  CURSOR = new Cursor();
})();

/* 听话鼠标 end */
