/* ============================================================================
 * modules/effects.js —— 页面装饰特效（雪花 / 星空 / 表情放大）
 * ----------------------------------------------------------------------------
 * 本文件由 source/js/fomal.js 拆出（2026-10-03 屎山重构）。
 * 【重要】这里故意不套 IIFE：主题 pug 模板里有大量内联 onclick="xxx()"，
 *        以及别的脚本会直接调全局函数，所以本文件里的声明必须留在全局作用域。
 * ----------------------------------------------------------------------------
 * 包含的模块（括号内为拆分前在 fomal.js 里的行号）：
 *   · 自然落雪由 modules/snow.js 管理（#snow），本文件保留星空与表情放大
 *   · 星空特效（381-435）—— 首页夜空星星 + 随机流星（#universe）
 *   · 表情放大（439-500）—— 点击正文里的 emoji，原地放大再看一眼
 * ----------------------------------------------------------------------------
 * 纯视觉特效，都可以单独删掉不影响其他功能。
 * 加载方式：_config.fomalhaut.yml 的 inject.bottom 列表里以 <script defer> 引用。
 * ----------------------------------------------------------------------------
 * 【本文件目录】共 2 个顶层声明（行号可能随后续编辑漂移，找不到就 Ctrl+F 搜函数名）
 *    137  dark()
 *    203  owoBig()
 * ========================================================================== */

/* ------------------------------ 雪花特效 ------------------------------ */
/* 落雪与薄积雪由 snow.js 独立管理；这里不再创建第二个动画循环。 */

/* ------------------------------ 星空特效 ------------------------------ */
/* 原 fomal.js 381-435 行，原样搬运，未改逻辑 */
/* 星空特效 start */
function dark() {
  window.requestAnimationFrame = window.requestAnimationFrame || window.mozRequestAnimationFrame || window.webkitRequestAnimationFrame || window.msRequestAnimationFrame;
  var n, e, i, h, t = .05,
    s = document.getElementById("universe"),
    o = !0,
    a = "180,184,240",
    r = "226,225,142",
    d = "226,225,224",
    c = [],
    initialized = false;
  if (!s) return;

  function f() {
    n = window.innerWidth, e = window.innerHeight, i = .216 * n, s.setAttribute("width", n), s.setAttribute("height", e)
  }
  function u() {
    h.clearRect(0, 0, n, e);
    for (var t = c.length, i = 0; i < t; i++) {
      var s = c[i];
      s.move(), s.fadeIn(), s.fadeOut(), s.draw()
    }
  }
  function y() {
    this.reset = function () {
      this.giant = m(3), this.comet = !this.giant && !o && m(10), this.x = l(0, n - 10), this.y = l(0, e), this.r = l(1.1, 2.6), this.dx = l(t, 6 * t) + (this.comet + 1 - 1) * t * l(50, 120) + 2 * t, this.dy = -l(t, 6 * t) - (this.comet + 1 - 1) * t * l(50, 120), this.fadingOut = null, this.fadingIn = !0, this.opacity = 0, this.opacityTresh = l(.2, 1 - .4 * (this.comet + 1 - 1)), this.do = l(5e-4, .002) + .001 * (this.comet + 1 - 1)
    }, this.fadeIn = function () {
      this.fadingIn && (this.fadingIn = !(this.opacity > this.opacityTresh), this.opacity += this.do)
    }, this.fadeOut = function () {
      this.fadingOut && (this.fadingOut = !(this.opacity < 0), this.opacity -= this.do / 2, (this.x > n || this.y < 0) && (this.fadingOut = !1, this.reset()))
    }, this.draw = function () {
      if (this.giant) {
        h.beginPath(), h.fillStyle = "rgba(" + a + "," + this.opacity + ")", h.arc(this.x, this.y, 2, 0, 2 * Math.PI, !1), h.closePath(), h.fill();
      } else if (this.comet) {
        h.beginPath(), h.fillStyle = "rgba(" + d + "," + this.opacity + ")", h.arc(this.x, this.y, 1.5, 0, 2 * Math.PI, !1), h.closePath(), h.fill();
        for (var t = 0; t < 30; t++) {
          var alpha = this.opacity - this.opacity / 20 * t;
          if (alpha <= 0) break;
          h.fillStyle = "rgba(" + d + "," + alpha + ")";
          h.fillRect(this.x - this.dx / 4 * t, this.y - this.dy / 4 * t - 2, 2, 2);
        }
      } else {
        h.fillStyle = "rgba(" + r + "," + this.opacity + ")";
        h.fillRect(this.x, this.y, this.r, this.r);
      }
    }, this.move = function () {
      this.x += this.dx, this.y += this.dy, !1 === this.fadingOut && this.reset(), (this.x > n - n / 4 || this.y < 0) && (this.fadingOut = !0);
    };
  }
  function m(t) {
    return Math.floor(1e3 * Math.random()) + 1 < 10 * t
  }
  function l(t, i) {
    return Math.random() * (i - t) + t
  }
  function ensureInit() {
    if (initialized) return;
    initialized = true;
    f();
    h = s.getContext("2d");
    for (var idx = 0; idx < i; idx++) {
      c[idx] = new y();
      c[idx].reset();
    }
    setTimeout(function () { o = !1; }, 50);
  }
  var resizeTimer = null;
  function onResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = null;
      if (initialized) f();
      if (typeof starSync === "function") starSync();
    }, 150);
  }
  window.addEventListener("resize", onResize, { passive: true });
  var starSync = null;
  (function () {
    /* ---- 2026-10-04 性能修复：画布不可见就不画 ----
     * 原来这里是一句 function t() { ...data-theme == "dark" && u(); requestAnimationFrame(t) }()，
     * 循环只看主题、不看画布到底有没有在显示。于是用美化设置把星空关掉之后
     * （settings.js 把 #universe 的 style.display 改成 none），暗色模式下 u() 依然每帧
     * 重绘整页 canvas —— 纯属白干的重绘。现在加一层可见性判断，不可见时直接跳过 u()。
     * 判定用计算样式而不是 offsetParent：#universe 是 position:fixed，offsetParent 恒为 null。
     * 结果缓存进 starOn，靠 MutationObserver（data-theme / class / style）+ resize + pjax:complete
     * 失效。主题判断（dark）保留，与原逻辑完全一致。
     *
     * 2026-10-05 第二轮：把「不可见就跳过绘制」再升级成「不可见就彻底退出循环」。
     * 原来 rAF 永远在排下一帧、每帧回来问一次「暗色吗 / 可见吗」；而本站 CSS 只在
     * [data-theme="dark"] 下显示 #universe，浅色主题（很多人常驻的状态）下这一问一答
     * 每秒要发生 60~90 次，纯空转。现在条件不成立就 return 且不再排帧，循环归零；
     * 状态一变（切主题 / 开关星空 / resize / pjax）由 starInvalidate 重新起循环，
     * 与上面雪花那段是同一套路。停/起都不降频：暗色下的重绘间隔仍由 STAR_DRAW_INTERVAL 控制。
     */
    /* ---- 2026-12-07 星空底层调度优化（保留全部星星数、闪烁与流星效果）----
     * 1. 零强制回流可见性判定：custom.css 仅在 [data-theme="dark"] 且视口 >768px 且
     *    #universe 内联 display !== "none" 时显示星空，不再反复调用 getComputedStyle。
     * 2. 真按帧间隔（30fps ≈ 33ms）定时唤醒 + 单帧 rAF 对齐 vsync：
     *    不再在 90Hz/120Hz 屏幕上每 8~11ms 空跑 rAF 检查时间差，大幅降低空闲期主线程唤醒。
     * 3. 首屏延后至 load 后 350ms 再初始化并起画（浅色/移动端零分配）；交互切模式时立刻响应。
     */
    var STAR_DRAW_INTERVAL = 1000 / 30;
    var starRunning = false;
    var starRaf = null;
    var starTimer = null;
    var bootArmed = false;

    function starCanRun() {
      if (document.hidden) return false;
      if (document.documentElement.getAttribute("data-theme") !== "dark") return false;
      if (window.innerWidth <= 768) return false;
      if (s.style && s.style.display === "none") return false;
      return true;
    }

    function starStop() {
      starRunning = false;
      if (starTimer !== null) { clearTimeout(starTimer); starTimer = null; }
      if (starRaf !== null && window.cancelAnimationFrame) { window.cancelAnimationFrame(starRaf); starRaf = null; }
    }

    function starStep() {
      starRaf = null;
      if (!starCanRun()) { starStop(); return; }
      ensureInit();
      u();
      starTimer = setTimeout(function () {
        starTimer = null;
        if (!starRunning || !starCanRun()) { starStop(); return; }
        starRaf = window.requestAnimationFrame(starStep);
      }, STAR_DRAW_INTERVAL);
    }

    function starStart() {
      if (starRunning || !starCanRun()) return;
      starRunning = true;
      starRaf = window.requestAnimationFrame(starStep);
    }

    starSync = function () {
      if (!starCanRun()) { starStop(); return; }
      if (!bootArmed) return;
      starStart();
    };

    function armBoot() {
      if (bootArmed) return;
      bootArmed = true;
      starSync();
    }

    if (typeof MutationObserver !== "undefined") {
      new MutationObserver(function () {
        if (!bootArmed && starCanRun()) bootArmed = true;
        starSync();
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      new MutationObserver(function () {
        if (!bootArmed && starCanRun()) bootArmed = true;
        starSync();
      }).observe(s, { attributes: true, attributeFilter: ["style"] });
    }
    document.addEventListener("visibilitychange", starSync);
    document.addEventListener("pjax:complete", starSync);

    if (document.readyState === "complete") {
      setTimeout(armBoot, 350);
    } else {
      window.addEventListener("load", function () { setTimeout(armBoot, 350); }, { once: true });
    }
  })();
};
dark()
/* 星空特效 end */

/* ------------------------------ 表情放大 ------------------------------ */
/* 原 fomal.js 439-500 行，原样搬运，未改逻辑 */
/* 表情放大 start */
document.addEventListener('pjax:complete', function () {
  if (document.getElementById('post-comment')) owoBig();
});
function bootOwoBig() {
  if (document.getElementById('post-comment')) owoBig();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootOwoBig, { once: true });
} else {
  bootOwoBig();
}

// 表情放大（复用单一弹层 + 回收旧 Observer + 修复 Chrome 109+ 移除 e.path 导致的报错）
function owoBig() {
  var commentRoot = document.getElementById('post-comment');
  if (!commentRoot) return;
  if (window.__owoBigObserver) {
    try { window.__owoBigObserver.disconnect(); } catch (e) {}
    window.__owoBigObserver = null;
  }
  let flag = 1, // 设置节流阀
    owo_time = null, // 设置计时器
    m = 3; // 设置放大倍数
  let body = document.body;
  let div = document.getElementById('owo-big');
  if (!div) {
    div = document.createElement('div');
    div.id = 'owo-big';
    body.appendChild(div);
  }
  div.style.display = 'none';

  // 构造observer
  let observer = new MutationObserver(mutations => {
    for (let i = 0; i < mutations.length; i++) {
      let dom = mutations[i].addedNodes,
        owo_body = '';
      if (dom.length == 2 && dom[1].className == 'OwO-body') owo_body = dom[1];
      else continue;

      // 禁用右键（手机端长按会出现右键菜单，为了体验给禁用掉）
      if (document.body.clientWidth <= 768) owo_body.addEventListener('contextmenu', e => e.preventDefault());
      // 鼠标移入
      owo_body.onmouseover = (e) => {
        var target = e.target;
        if (flag && target && target.tagName == 'IMG') {
          flag = 0;
          // 移入300毫秒后显示盒子
          owo_time = setTimeout(() => {
            var rect = target.getBoundingClientRect();
            let height = target.clientHeight * m, // 盒子高
              width = target.clientWidth * m, // 盒子宽
              left = rect.left - (width - target.clientWidth) / 2, // 盒子与屏幕左边距离
              top = rect.top; // 盒子与屏幕顶部距离

            if ((left + width) > body.clientWidth) left -= ((left + width) - body.clientWidth + 10); // 右边缘检测，防止超出屏幕
            if (left < 0) left = 10; // 左边缘检测，防止超出屏幕
            div.style.cssText = `display:flex; height:${height}px; width:${width}px; left:${left}px; top:${top}px;`;
            div.innerHTML = `<img src="${target.src}">`;
          }, 300);
        }
      };
      // 鼠标移出隐藏盒子
      owo_body.onmouseout = () => { div.style.display = 'none'; flag = 1; clearTimeout(owo_time); };
    }
  });
  window.__owoBigObserver = observer;
  observer.observe(commentRoot, { subtree: true, childList: true });
}
/* 表情放大 end */
