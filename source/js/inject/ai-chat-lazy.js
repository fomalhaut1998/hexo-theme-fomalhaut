/* ============================================================================
 * source/js/inject/ai-chat-lazy.js —— AI 助手按需加载器（首屏只挂按钮，点击才下本体）
 * ----------------------------------------------------------------------------
 * 配合 scripts/ai-chat-inject.js：
 *   - 首屏立即挂出与 ai-chat.js 100% 像素一致的 #ai-chat-btn 按钮及按钮样式，
 *     并在 PJAX 换页 / #rightside 重建后自动补挂，视觉零变化；
 *   - 不下载 10 KB 的 ai-chat-config.js 与 62 KB 的 ai-chat.js，直到用户真正点击「AI」按钮；
 *   - 点击后顺序加载配置与本体，并透传 __AI_CHAT_OPEN_ON_INIT__ 自动打开面板。
 * ========================================================================== */
(function () {
  'use strict';

  var META = window.__AI_CHAT_LAZY__;
  if (!META || !META.app) return;

  var BTN_ID = 'ai-chat-btn';
  var BTN_STYLE_ID = 'ai-chat-btn-style';
  var FULL_STYLE_ID = 'ai-chat-style';
  var BTN_CSS = [
    '#' + BTN_ID + '{font-family:inherit;font-size:13px;font-weight:700;letter-spacing:.5px;position:relative;overflow:visible}',
    '#' + BTN_ID + ' svg{width:22px;height:22px;display:block;margin:0 auto;pointer-events:none}',
    '#' + BTN_ID + ':hover{background:var(--btn-hover-color)}',
    '#' + BTN_ID + '.ai-on{background:var(--btn-hover-color);color:var(--btn-color)}',
    '#' + BTN_ID + '.ai-on::after{content:"";position:absolute;right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:var(--theme-color);box-shadow:0 0 0 2px var(--card-bg);animation:aiPulse 1.8s ease-in-out infinite}',
    '@keyframes aiPulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1)}}'
  ].join('');

  var loadingPromise = null;

  function ensureBtnStyle() {
    if (document.getElementById(FULL_STYLE_ID) || document.getElementById(BTN_STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = BTN_STYLE_ID;
    st.textContent = BTN_CSS;
    document.head.appendChild(st);
  }

  function ensureButton() {
    if (window.__AI_CHAT_READY__) return;
    ensureBtnStyle();
    if (document.getElementById(BTN_ID)) return;
    var host = document.querySelector('#rightside-config-show') || document.querySelector('#rightside');
    if (!host) return;
    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.textContent = 'AI';
    btn.title = 'AI 助手：总结本页 / 继续追问（再点一下收起）';
    btn.setAttribute('aria-label', 'AI 助手');
    var gear = host.querySelector('#rightside_config');
    if (gear && gear.parentNode === host) host.insertBefore(btn, gear.nextSibling);
    else host.insertBefore(btn, host.firstChild);
  }

  function watchRightside() {
    var host = document.querySelector('#rightside');
    if (!host || !window.MutationObserver || host.__aiLazyWatched) return;
    host.__aiLazyWatched = true;
    new MutationObserver(function () {
      if (!window.__AI_CHAT_READY__ && !document.getElementById(BTN_ID)) ensureButton();
    }).observe(host, { childList: true, subtree: true });
  }

  function loadScript(src) {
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

  function loadFull() {
    if (window.__AI_CHAT_READY__) return Promise.resolve();
    if (loadingPromise) return loadingPromise;
    var chain = META.cfg ? loadScript(META.cfg) : Promise.resolve();
    loadingPromise = chain.then(function () {
      return loadScript(META.app);
    }).catch(function (err) {
      loadingPromise = null;
      throw err;
    });
    return loadingPromise;
  }

  function onClick(e) {
    if (window.__AI_CHAT_READY__) return;
    var t = e.target;
    if (!t || !t.closest) return;
    var btn = t.closest('#' + BTN_ID);
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    window.__AI_CHAT_OPEN_ON_INIT__ = true;
    btn.classList.add('ai-on');
    loadFull().catch(function () {
      window.__AI_CHAT_OPEN_ON_INIT__ = false;
      btn.classList.remove('ai-on');
      if (typeof window.fomalNotify === 'function') {
        window.fomalNotify({
          title: 'AI 助手',
          message: '脚本加载失败，请稍后重试。',
          position: 'top-left',
          offset: 50,
          showClose: true,
          type: 'warning',
          duration: 3500
        });
      }
    });
  }

  function init() {
    ensureButton();
    watchRightside();
    document.addEventListener('click', onClick, false);
    document.addEventListener('pjax:complete', function () {
      if (window.__AI_CHAT_READY__) return;
      ensureButton();
      watchRightside();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, false);
  else init();
})();
