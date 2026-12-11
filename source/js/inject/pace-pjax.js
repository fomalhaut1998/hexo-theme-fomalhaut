/* ============================================================================
 * source/js/inject/pace-pjax.js —— 顶部 Pace 进度条生命周期桥接 + 防卡死兜底
 * ----------------------------------------------------------------------------
 * 背景（2026-12-07 排查线上进度条加载完后仍卡顿数秒）：
 *   1. pace-js@1.2.4 默认开启 eventLag（要求 setInterval(50) 抖动连续 < 3ms），
 *      在星空 Canvas / 打字机 / 扩展或稍高负载下，页面 window.load 早已结束，
 *      进度条仍会在 90%–96% 悬停 2–6 秒；
 *   2. 默认 restartOnPushState: true 与 restartOnRequestAfter: 500 会导致：
 *      - 单次 PJAX 切页连续触发 2–3 次 Pace.restart()（pushState 甚至在
 *        pjax:complete 前 1ms 把进度条归零重跑）；
 *      - 51.la 等后台 XHR 慢于 500ms 时在加载完成后再次拉起进度条。
 *
 * 本方案由两部分配合（不改主题源码）：
 *   1. _config.fomalhaut.yml 在 pace.min.js（async）之前同步设置 window.paceOptions：
 *      关闭 eventLag / elements / ajax / restartOnPushState / restartOnRequestAfter，
 *      只保留 document 监听用于首屏加载；
 *   2. 本文件负责两件事：
 *      a) 首屏防卡死兜底：DOMContentLoaded 后若超过 DCL_CAP_MS（2000ms）仍有
 *         第三方 async 脚本（如 iconfont / 51.la / vercount）拖住 window.load，
 *         自动将 DocumentMonitor 推到 100%，让进度条平滑收起而不空卡；
 *      b) PJAX 精准联动：通过 Pace extraSources 在 pjax:send 启动、
 *         pjax:complete / pjax:error 立即置 100% 平滑淡出（外加 10s 异常超时保护）。
 * ========================================================================== */
(function () {
  'use strict';

  if (window.__fomalPaceBridge) return;
  window.__fomalPaceBridge = true;

  var DCL_CAP_MS = 2000;
  var PJAX_CAP_MS = 10000;

  var pjaxInFlight = false;
  var activePjaxSource = null;
  var pjaxTimer = null;
  var dclTimer = null;
  var dclCapped = false;

  function PjaxSource() {
    this.progress = pjaxInFlight ? 15 : 100;
    activePjaxSource = this;
  }

  function ensureExtraSource(P) {
    if (!P || !P.options) return;
    var list = P.options.extraSources;
    if (!Array.isArray(list)) {
      P.options.extraSources = [PjaxSource];
      return;
    }
    if (list.indexOf(PjaxSource) === -1) {
      list.push(PjaxSource);
    }
  }

  function finishDocumentMonitors() {
    var P = window.Pace;
    if (!P || !P.running || !Array.isArray(P.sources)) return;
    for (var i = 0; i < P.sources.length; i++) {
      var s = P.sources[i];
      // DocumentMonitor 带有 states.complete === 100，仅收口首屏文档源，不动 PJAX 源
      if (s && s.states && s.states.complete === 100 && s.progress < 100) {
        s.progress = 100;
      }
    }
  }

  function clearDclTimer() {
    if (dclTimer) {
      clearTimeout(dclTimer);
      dclTimer = null;
    }
  }

  function scheduleDclCap() {
    clearDclTimer();
    if (document.readyState === 'complete') return;
    dclTimer = setTimeout(function () {
      dclTimer = null;
      dclCapped = true;
      if (!pjaxInFlight) finishDocumentMonitors();
    }, DCL_CAP_MS);
  }

  var paceScript = document.querySelector && document.querySelector('script[src*="pace"]');
  if (paceScript && paceScript.addEventListener) {
    paceScript.addEventListener('load', function () {
      if (dclCapped && !pjaxInFlight) {
        setTimeout(finishDocumentMonitors, 0);
      }
    }, { once: true });
  }

  function onPjaxStart() {
    clearDclTimer();
    pjaxInFlight = true;
    if (pjaxTimer) clearTimeout(pjaxTimer);
    pjaxTimer = setTimeout(onPjaxFinish, PJAX_CAP_MS);

    var P = window.Pace;
    if (!P || typeof P.restart !== 'function') return;
    ensureExtraSource(P);
    try { P.restart(); } catch (err) {}
  }

  function onPjaxFinish() {
    pjaxInFlight = false;
    if (pjaxTimer) {
      clearTimeout(pjaxTimer);
      pjaxTimer = null;
    }
    if (activePjaxSource) {
      activePjaxSource.progress = 100;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleDclCap, { once: true });
  } else {
    scheduleDclCap();
  }
  window.addEventListener('load', clearDclTimer, { once: true });

  document.addEventListener('pjax:send', onPjaxStart);
  document.addEventListener('pjax:complete', onPjaxFinish);
  document.addEventListener('pjax:error', onPjaxFinish);

  window.__fomalPaceTest = {
    PjaxSource: PjaxSource,
    finishDocumentMonitors: finishDocumentMonitors,
    onPjaxStart: onPjaxStart,
    onPjaxFinish: onPjaxFinish,
    isInFlight: function () { return pjaxInFlight; }
  };
})();
