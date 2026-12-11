/* ============================================================================
 * source/js/inject/reveal.js —— 原生 IntersectionObserver 入场渐显（替代 wow.js + animate.min.css）
 * ----------------------------------------------------------------------------
 * 相比 hexo-butterfly-wowjs（~80KB animate.min.css + wow.min.js + 50ms 轮询）：
 *   1. 零第三方请求、零轮询定时器；
 *   2. 首屏已在视口内的卡片直接可见，不再「先空白再慢半拍淡入」；
 *   3. 视口下方的 .recent-post-item / .card-widget 进入前 40px 时走纯合成层
 *      opacity + transform 轻柔入场，动画结束后自动清理类，不留常驻合成层；
 *   4. 自动兼容 PJAX 换页、移动端（≤768px 禁用）与 prefers-reduced-motion。
 * ========================================================================== */
(function (w, d) {
  'use strict';
  if (w.__fomalRevealInit) return;
  w.__fomalRevealInit = true;

  var observer = null;
  var reduced = w.matchMedia ? w.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function revealNow(el) {
    if (!el || !el.classList) return;
    el.classList.add('is-in');
    setTimeout(function () {
      el.classList.remove('fomal-reveal', 'is-in');
    }, 520);
  }

  function clearAllReveal() {
    var leftover = d.querySelectorAll('.fomal-reveal');
    for (var i = 0; i < leftover.length; i++) {
      leftover[i].classList.remove('fomal-reveal', 'is-in');
    }
  }

  function setupReveal() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (w.innerWidth <= 768 || (reduced && reduced.matches)) {
      clearAllReveal();
      return;
    }
    if (typeof w.IntersectionObserver !== 'function') {
      clearAllReveal();
      return;
    }

    var root = d.getElementById('content-inner');
    if (!root) return;
    var items = root.querySelectorAll('.recent-post-item, .card-widget');
    if (!items.length) return;

    var vh = w.innerHeight || d.documentElement.clientHeight || 800;
    var pending = [];
    for (var i = 0; i < items.length; i++) {
      var el = items[i];
      if (el.classList.contains('fomal-reveal')) continue;
      var rect = el.getBoundingClientRect();
      // 已在首屏视口内或视口上方的卡片保持立刻可见，避免首屏闪烁/空洞
      if (rect.top < vh * 0.96) continue;
      el.classList.add('fomal-reveal');
      pending.push(el);
    }
    if (!pending.length) return;

    observer = new w.IntersectionObserver(function (entries) {
      for (var j = 0; j < entries.length; j++) {
        var entry = entries[j];
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        revealNow(entry.target);
      }
    }, { rootMargin: '0px 0px 40px 0px', threshold: 0.01 });

    for (var k = 0; k < pending.length; k++) observer.observe(pending[k]);
  }

  function schedule() {
    // 延后一帧，等待磁贴/轮播脚本注入完毕后再扫描
    if (typeof w.requestAnimationFrame === 'function') {
      w.requestAnimationFrame(setupReveal);
    } else {
      setupReveal();
    }
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', schedule, { once: true });
  else schedule();
  w.addEventListener('resize', function () {
    if (w.innerWidth <= 768) {
      if (observer) { observer.disconnect(); observer = null; }
      clearAllReveal();
    }
  }, { passive: true });
  d.addEventListener('pjax:complete', function () {
    setTimeout(schedule, 0);
  });
})(window, document);
