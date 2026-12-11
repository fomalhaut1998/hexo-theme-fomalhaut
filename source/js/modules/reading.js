/* ============================================================================
 * modules/reading.js —— 阅读进度 + FPS 检测
 * ----------------------------------------------------------------------------
 * 本文件由 source/js/fomal.js 拆出（2026-10-03 屎山重构）。
 * 【重要】这里故意不套 IIFE：主题 pug 模板里有大量内联 onclick="xxx()"，
 *        以及别的脚本会直接调全局函数，所以本文件里的声明必须留在全局作用域。
 * ----------------------------------------------------------------------------
 * 包含的模块（括号内为拆分前在 fomal.js 里的行号）：
 *   · 阅读进度（1-33）—— 右下角 FPS 上方那条细进度条：随滚动条增长，回到顶部时淡出
 *   · fps检测（1698-1749）—— 右下角 FPS 计数器，用 requestAnimationFrame 统计回调采样频率（非实际显示帧率），写着玩的性能小玩具
 * ----------------------------------------------------------------------------
 * 页面读到哪里、浏览器跑多少帧，都在这。两个模块互不依赖，只是都属于"页面状态指示"。
 * 加载方式：_config.fomalhaut.yml 的 inject.bottom 列表里以 <script defer> 引用。
 * ----------------------------------------------------------------------------
 * 【本文件目录】按函数名搜索（行号随编辑漂移）
 *   percent() / percentUpdate()：阅读百分比
 *   startFps() / stopFps()：启动 / 停止 rAF 采样
 * ========================================================================== */

/* ------------------------------ 阅读进度 ------------------------------ */
/* 原 fomal.js 1-33 行，原样搬运，未改逻辑 */
/* 阅读进度 start */
var __pctBound = false;
function bindPercentScroll() {
  if (__pctBound) return;
  __pctBound = true;
  window.addEventListener('scroll', percent, { passive: true });
}
document.addEventListener('pjax:complete', function () {
  bindPercentScroll();
  // pjax 会换掉 #rightside-container（#go-up 在其中），缓存的「已经写过什么」要作废
  __pctLast = -1; __pctTop = false;
});
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindPercentScroll, { once: true });
} else {
  bindPercentScroll();
}
/* ---- 2026-10-04 / 2026-12-06 性能修复：被动滚动 + rAF 合流 + 先读后写零回流 ----
 * 只在右键菜单确实打开时才关闭它，避免每次滚动都在读取布局前写 DOM 引发强制同步回流；
 * 同时移除对 jQuery $('.rmMask') 的依赖。
 */
var __pctTick = 0;
var __pctLast = -1;
var __pctTop = false;

// 页面百分比
function percent() {
  if (__pctTick) return;
  __pctTick = window.requestAnimationFrame(function () {
    __pctTick = 0;
    percentUpdate();
  });
}

function percentUpdate() {
  // 读阶段：先统一读取滚动几何，避免在写入 DOM 之后读布局触发强制同步回流
  var docEl = document.documentElement;
  var a = window.scrollY || docEl.scrollTop || 0;
  var b = Math.max(
    document.body ? document.body.scrollHeight : 0,
    docEl.scrollHeight,
    document.body ? document.body.offsetHeight : 0,
    docEl.offsetHeight,
    document.body ? document.body.clientHeight : 0,
    docEl.clientHeight
  ) - docEl.clientHeight;
  var result = b > 0 ? Math.round(a / b * 100) : 0;
  var btn = document.querySelector("#go-up");

  // 写阶段 1：仅在右键菜单确实打开时才关闭，平常滚动零 DOM 写入
  try {
    if (typeof rmf !== 'undefined' && rmf.isOpen) {
      rmf.showRightMenu(false);
    }
  } catch (err) {}

  // 写阶段 2：更新百分比 / 回顶图标
  if (!btn || !btn.childNodes[0] || !btn.childNodes[1]) return; // pjax 换页中途可能不在

  if (result < 95) { // 如果阅读进度小于95% 就显示百分比
    if (!__pctTop && result === __pctLast) return; // 数字没变就别再写一遍 DOM
    btn.childNodes[0].style.display = 'none';
    btn.childNodes[1].style.display = 'block';
    btn.childNodes[1].innerHTML = result + '<span>%</span>';
    __pctLast = result;
    __pctTop = false;
  } else { // 如果大于95%就显示回到顶部图标
    if (__pctTop) return; // 已经切过回顶图标了
    btn.childNodes[1].style.display = 'none';
    btn.childNodes[0].style.display = 'block';
    __pctTop = true;
  }
}
/* 阅读进度 end */

/* ------------------------------ fps检测 ------------------------------ */
/* rAF 回调采样玩具，不是屏幕实际呈现帧率或 GPU 性能基准。 */
/* fps检测 start */
var __fpsMonitor = (function () {
  var enabled = false;
  var pending = null;
  var generation = 0;
  var frame = 0;
  var lastTime = null;
  var lastOutput = '';
  var lastNode = null;
  // 请求与取消成对选择；旧浏览器的 timer 分支也能真正停止。
  var nativeRequest = window.requestAnimationFrame || window.webkitRequestAnimationFrame;
  var nativeCancel = window.cancelAnimationFrame || window.webkitCancelAnimationFrame || window.webkitCancelRequestAnimationFrame;
  var useRaf = !!(nativeRequest && nativeCancel);
  function request(callback) {
    return useRaf ? nativeRequest.call(window, callback) : window.setTimeout(function () {
      callback(window.performance && window.performance.now ? window.performance.now() : Date.now());
    }, 1000 / 60);
  }
  function cancel(id) {
    if (useRaf) nativeCancel.call(window, id);
    else window.clearTimeout(id);
  }
  // 展示层单独排版；采样频率、阈值和启动/停止生命周期保持不变。
  // 状态色不再内联：只写 data-state（good/warn/low），颜色由 site-inject.css 一处定义。
  function readout(value, status, state) {
    return '<span class="fps-label">FPS</span><span class="fps-value">' + value + '</span>' +
      '<span class="fps-state" data-state="' + state + '">' + status + '</span>';
  }
  function write(output) {
    var node = document.getElementById('fps');
    if (!node) { lastNode = null; return; }
    if (node !== lastNode || output !== lastOutput) {
      node.innerHTML = output;
      node.title = 'requestAnimationFrame 回调采样，不是屏幕实际显示帧率';
      lastNode = node;
      lastOutput = output;
    }
  }
  function reset() { frame = 0; lastTime = null; }
  function suspend() {
    generation++;
    if (pending !== null) cancel(pending);
    pending = null;
    window.__fpsRunning = false;
    reset();
  }
  function schedule() {
    if (!enabled || document.hidden || pending !== null) return;
    var token = generation;
    window.__fpsRunning = true;
    pending = request(function (now) {
      // 已取消的回调即使被浏览器交付，也不能清掉新循环的句柄或重新排队。
      if (token !== generation) return;
      pending = null;
      if (!enabled || document.hidden) { suspend(); return; }
      if (lastTime === null) lastTime = now;
      else {
        frame++;
        if (now - lastTime > 1000) {
          var fps = Math.round(frame * 1000 / (now - lastTime));
          var status, state;
          if (fps <= 5) { status = '极低'; state = 'low'; }
          else if (fps <= 15) { status = '卡顿'; state = 'low'; }
          else if (fps <= 25) { status = '偏低'; state = 'warn'; }
          else if (fps < 35) { status = '一般'; state = 'warn'; }
          else if (fps <= 45) { status = '顺畅'; state = 'good'; }
          else { status = '流畅'; state = 'good'; }
          write(readout(fps, status, state));
          frame = 0;
          lastTime = now;
        }
      }
      schedule();
    });
  }
  document.addEventListener('visibilitychange', function () {
    suspend();
    if (enabled && !document.hidden) {
      write(readout('—', '采样', 'good'));
      schedule();
    }
  });
  return {
    start: function () {
      if (enabled) return;
      enabled = true;
      reset();
      write(readout('—', '采样', 'good'));
      schedule();
    },
    stop: function () {
      enabled = false;
      suspend();
    }
  };
})();
function startFps() { __fpsMonitor.start(); }
function stopFps() { __fpsMonitor.stop(); }
/* fps检测 end */
