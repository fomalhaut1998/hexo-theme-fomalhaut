/*!
 * swiper-lazyload-fix.js  —— 站点级脚本（不改 themes/ 与 node_modules/）
 * ---------------------------------------------------------------------------
 * 症状：首页顶部轮播（hexo-butterfly-swiper 注入的那张大卡片）在站内 pjax 往返
 *      回到首页后，轮播绕回的那一下图片区域是空白的（"有时候轮播着图出不来"）。
 *
 * 原因链（全部实测确认）：
 *  1) 主题开了图片懒加载：_config.fomalhaut.yml:1131-1135 lazyload.field: site，
 *     themes/fomalhaut/scripts/filters/post_lazyload.js 会把页面里所有
 *     `<img ... src=...>` 改写成 src=1x1 占位 gif + data-lazy-src=真图。
 *  2) 真正把真图填回去的是 vanilla-lazyload 实例：
 *     themes/fomalhaut/source/js/main.js:716-722
 *       const lazyloadImg = () => { window.lazyLoadInstance = new LazyLoad({
 *         elements_selector: 'img', threshold: 0, data_src: 'lazy-src' }) }
 *     它只在构造时登记当时的 <img>；之后新插入 DOM 的元素必须 update() 才会被登记。
 *  3) pjax 跳转完成时 themes/fomalhaut/layout/includes/third-party/pjax.pug:53-64
 *     先重新注入并【异步】执行所有 <script data-pjax>（swiper_init.js 就在其中），
 *     紧接着【同步】调用 window.lazyLoadInstance.update()。
 *     而 swiper_init.js 的 new Swiper({effect:'fade', loop:true}) 稍后才会克隆出
 *     .swiper-slide-duplicate 节点 —— 克隆比 update() 更晚，于是永远停在 1x1 占位图。
 *  4) 轮播循环到克隆位（也就是"绕回"那一下）时图片就是空的。
 *     直接刷新首页不复现（defer 脚本先于 main.js 的 LazyLoad 构造执行，克隆已被登记），
 *     只有站内 pjax 往返后才复现 —— 所以是"有时候"。
 *
 * 修法：在 页面加载完成 / pjax 完成 / Swiper 重建循环克隆（MutationObserver 监听
 *      .blog-slider__wrp 子节点增删）之后，补一次 window.lazyLoadInstance.update()，
 *      把后来插入的 <img> 登记进 LazyLoad；同时校验 Swiper 实例的容器宽度与每个滑块的
 *      swiperSlideOffset 是否与真实 offsetLeft 一致（防止异步 swiper.min.css /
 *      swiperstyle.css 晚到或侧栏显隐切宽后 fade 偏移错位把当前页挤到最右侧），
 *      失配时自动触发 swiper.update() 自愈，并用 ResizeObserver 跟踪容器尺寸变化。
 *
 * 卸载：删除本文件即可，不产生任何其它构建产物依赖。
 */
'use strict';

const SWIPER_LAZY_FIX_SCRIPT = `<script id="swiper-lazyload-fix">
(function () {
  if (window.__swiperLazyFix) return;
  window.__swiperLazyFix = true;

  function syncLayout () {
    try {
      var c = document.getElementById('swiper_container');
      if (!c) return;
      var sw = c.swiper;
      if (!sw || sw.destroyed || !sw.initialized || typeof sw.update !== 'function') return;
      var wrp = c.querySelector('.blog-slider__wrp');
      var slides = sw.slides;
      if (!wrp || !slides || !slides.length) return;

      var cw = c.clientWidth;
      if (!cw) return;
      var wcs = window.getComputedStyle ? window.getComputedStyle(wrp) : null;
      if (wcs && wcs.display && wcs.display.indexOf('flex') === -1 && wcs.display.indexOf('box') === -1) return;

      var cs = window.getComputedStyle ? window.getComputedStyle(c) : null;
      var padL = cs ? (parseFloat(cs.paddingLeft) || 0) : 0;
      var padR = cs ? (parseFloat(cs.paddingRight) || 0) : 0;
      var expectedW = Math.max(0, cw - padL - padR);
      if (!expectedW) return;

      var need = Math.abs((sw.width || 0) - expectedW) > 1.5;
      if (!need && slides.length > 1) {
        var isHoriz = typeof sw.isHorizontal === 'function' ? sw.isHorizontal() : true;
        for (var i = 0; i < slides.length; i++) {
          var el = slides[i];
          if (!el) continue;
          var actualOffset = isHoriz ? el.offsetLeft : el.offsetTop;
          if (typeof el.swiperSlideOffset !== 'number' || Math.abs(el.swiperSlideOffset - actualOffset) > 1.5) {
            need = true;
            break;
          }
        }
      }
      if (need) sw.update();
    } catch (e) {}
  }

  function scheduleLayoutSync () {
    if (window.__swiperLayoutRaf) return;
    var raf = window.requestAnimationFrame;
    if (typeof raf === 'function') {
      window.__swiperLayoutRaf = raf(function () {
        window.__swiperLayoutRaf = 0;
        syncLayout();
      });
    } else {
      syncLayout();
    }
  }

  function watchSwiperStyles () {
    try {
      var links = document.querySelectorAll('link[rel="stylesheet"][href*="swiper"]');
      for (var i = 0; i < links.length; i++) {
        var lk = links[i];
        if (lk.__swiperStyleWatched) continue;
        lk.__swiperStyleWatched = true;
        if (lk.media && lk.media !== 'all') {
          lk.addEventListener('load', function () {
            setTimeout(scheduleLayoutSync, 0);
            setTimeout(scheduleLayoutSync, 80);
          }, { once: true });
        }
      }
    } catch (e) {}
  }

  function sync () {
    try {
      var inst = window.lazyLoadInstance;
      if (inst && typeof inst.update === 'function') inst.update();
    } catch (e) {}
    try {
      var c = document.getElementById('swiper_container');
      if (c && window.pjax && typeof window.pjax.refresh === 'function' && c.querySelector('a[href]:not([data-pjax-state])')) {
        window.pjax.refresh(c);
      }
    } catch (e) {}
    scheduleLayoutSync();
  }

  function disconnectObservers () {
    try { if (window.__swiperLazyMo) window.__swiperLazyMo.disconnect(); } catch (e) {}
    try { if (window.__swiperLazyRo) window.__swiperLazyRo.disconnect(); } catch (e) {}
    clearTimeout(window.__swiperLazyTimer);
    clearTimeout(window.__swiperLayoutTimer);
    window.__swiperLazyMo = null;
    window.__swiperLazyWrp = null;
    window.__swiperLazyRo = null;
    window.__swiperLazyRoTarget = null;
  }

  function bindWrp () {
    watchSwiperStyles();
    var c = document.getElementById('swiper_container');
    var wrp = document.querySelector('.blog-slider__wrp');
    if (!wrp) {
      if (window.__swiperLazyMo || window.__swiperLazyRo) disconnectObservers();
      return;
    }
    if (wrp !== window.__swiperLazyWrp) {
      try { if (window.__swiperLazyMo) window.__swiperLazyMo.disconnect(); } catch (e) {}
      window.__swiperLazyWrp = wrp;
      try {
        window.__swiperLazyMo = new MutationObserver(function () {
          clearTimeout(window.__swiperLazyTimer);
          window.__swiperLazyTimer = setTimeout(sync, 100);
        });
        window.__swiperLazyMo.observe(wrp, { childList: true });
      } catch (e) {}
    }
    if (c && c !== window.__swiperLazyRoTarget && typeof ResizeObserver === 'function') {
      try { if (window.__swiperLazyRo) window.__swiperLazyRo.disconnect(); } catch (e) {}
      window.__swiperLazyRoTarget = c;
      try {
        window.__swiperLazyRo = new ResizeObserver(function () {
          clearTimeout(window.__swiperLayoutTimer);
          window.__swiperLayoutTimer = setTimeout(scheduleLayoutSync, 60);
        });
        window.__swiperLazyRo.observe(c);
      } catch (e) {}
    }
  }

  function burst () {
    bindWrp();
    [0, 120, 300, 700, 1500, 2600].forEach(function (d) {
      setTimeout(function () { bindWrp(); sync(); }, d);
    });
  }

  // 1) 首次加载 + 站内 pjax 返回后：按事件挂载 Observer 并补登记，取代原来的 800ms 永久轮询
  document.addEventListener('pjax:send', disconnectObservers);
  document.addEventListener('pjax:complete', burst);
  window.addEventListener('load', burst);
  if (document.readyState !== 'loading') burst();
  else document.addEventListener('DOMContentLoaded', burst);
})();
</script>`;

hexo.extend.injector.register('body_end', SWIPER_LAZY_FIX_SCRIPT, 'default');
