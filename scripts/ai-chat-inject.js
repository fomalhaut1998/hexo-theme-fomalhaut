/* global hexo */
/**
 * ai-chat-inject —— 博客 AI 助手（站点级注入器，不改主题源码）
 * ---------------------------------------------------------------------------
 * 作用：
 *   1) 通过 Hexo generator 生成一份可缓存的共享配置 /js/ai-chat-config.js
 *      （包含 _config.fomalhaut.yml 的 ai_chat: 配置与 system_prompt，
 *       不再把 ~10 KB 配置内联复制到全站 200+ 个 HTML 里）。
 *   2) 默认始终走同源代理 /api（页面与产物里不落明文 API Key）；
 *      仅当显式传入环境变量 AI_CHAT_DIRECT=1（且未设置 DEEPSEEK_API_KEY）
 *      并存在本地 Key 时才直连，避免本地 hexo generate 意外泄露 .ai-chat-key。
 *   3) 在每个带 #rightside 的 HTML 的 </body> 前仅注入 ~185 B 入口指针 +
 *      极轻量 /js/inject/ai-chat-lazy.js：首屏先挂出完全一致的「AI」按钮，
 *      真正点击时才按需下载 ai-chat-config.js 与 62 KB 的 ai-chat.js。
 *
 * 关闭方式：_config.fomalhaut.yml → ai_chat.enable: false（或删掉整个 ai_chat 段）。
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MARK = 'ai-chat-boot';
const CONFIG_ROUTE = 'js/ai-chat-config.js';
const CONFIG_URL = '/' + CONFIG_ROUTE;
const APP_SRC = '/js/ai-chat.js';
const LAZY_SRC = '/js/inject/ai-chat-lazy.js';

/** 给静态脚本带版本号（源文件 mtime + 字节数），改完即失效浏览器缓存。 */
function fileVer(relPath) {
  try {
    const st = fs.statSync(path.join(hexo.base_dir || process.cwd(), relPath));
    return '?v=' + Math.floor(st.mtimeMs).toString(36) + '-' + st.size.toString(36);
  } catch (e) { return ''; }
}

const DEFAULTS = {
  enable: true,
  api_base: 'https://api.deepseek.com',
  api_key: '',
  api_key_file: '.ai-chat-key',
  // 同源代理（Vercel /api/chat/completions）：默认始终走代理，前端产物不含真 key
  proxy_api_base: '/api',
  proxy_key_stub: 'via-proxy',
  model: 'deepseek-chat',
  temperature: 0.7,
  max_tokens: 8192,
  system_prompt: '',
  welcome: '',
  first_question: '',
  max_history: 12,
  max_page_chars: 6000,
  storage_key: 'ai_chat_history_v1',
  panel_width: 460,
  panel_height: 640,
  panel_right: 88,
  timeout_ms: 10000
};

/** API Key：先看 api_key，再看 api_key_file（相对站点根目录）。 */
function resolveKey(baseDir, cfg) {
  if (cfg.api_key) return String(cfg.api_key).trim();
  const file = cfg.api_key_file;
  if (!file) return '';
  try {
    const p = path.isAbsolute(file) ? file : path.join(baseDir, file);
    return fs.readFileSync(p, 'utf8').trim();
  } catch (e) {
    return '';
  }
}

/** 生成全站共享的 window.AI_CHAT_CONFIG 脚本与内容哈希版本号。 */
function buildConfigAsset() {
  const themeCfg = (hexo.theme && hexo.theme.config) || {};
  const siteCfg = (hexo.config && hexo.config.ai_chat) || {};
  const userCfg = themeCfg.ai_chat || {};
  const cfg = Object.assign({}, DEFAULTS, userCfg, siteCfg);
  if (cfg.enable === false) return null;

  // 安全默认：一律走同源代理 /api；仅当显式设置 AI_CHAT_DIRECT=1（且未配 DEEPSEEK_API_KEY）才允许本地直连
  const allowDirect = String(process.env.AI_CHAT_DIRECT || '').trim() === '1';
  const envKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
  const localKey = allowDirect ? resolveKey(hexo.base_dir || process.cwd(), cfg) : '';
  if (!allowDirect || envKey || !localKey) {
    cfg.api_base = cfg.proxy_api_base || '/api';
    cfg.api_key = cfg.proxy_key_stub || 'via-proxy';
    cfg.proxied = true;
  } else {
    cfg.api_key = localKey;
  }
  delete cfg.api_key_file;
  cfg.has_key = !!cfg.api_key;

  const json = JSON.stringify(cfg)
    .replace(/</g, '\\u003c')
    .replace(/\u2028|\u2029/g, '');
  const script = 'window.AI_CHAT_CONFIG=' + json + ';\n';
  const hash = crypto.createHash('sha1').update(script).digest('hex').slice(0, 10);
  return {
    script: script,
    cfgUrl: CONFIG_URL + '?v=' + hash
  };
}

// 1) 生成单份可缓存的共享配置 JS（全站复用，不再每页内联 10 KB）
hexo.extend.generator.register('ai_chat_config', function () {
  try {
    const asset = buildConfigAsset();
    if (!asset) return [];
    return [{ path: CONFIG_ROUTE, data: asset.script }];
  } catch (err) {
    try { hexo.log.warn('[ai-chat] 生成共享配置失败：' + (err && err.message)); } catch (e) {}
    return [];
  }
});

// 2) 每页仅注入极小入口指针 + 懒加载器（点击「AI」按钮时再拉取配置与本体）
hexo.extend.filter.register('after_render:html', function (html) {
  try {
    if (typeof html !== 'string' || html.indexOf('</body>') === -1) return html;
    if (html.indexOf(MARK) !== -1) return html;
    // 只有带右侧部件的页面才注入（没有 #rightside 就没有挂载点）
    if (!/id\s*=\s*["']?rightside["'\s>]/.test(html)) return html;

    const asset = buildConfigAsset();
    if (!asset) return html;

    const meta = JSON.stringify({
      cfg: asset.cfgUrl,
      app: APP_SRC + fileVer('source/js/ai-chat.js')
    }).replace(/</g, '\\u003c');

    const boot = '<script id="' + MARK + '">window.__AI_CHAT_LAZY__=' + meta + ';</script>'
      + '<script defer src="' + LAZY_SRC + fileVer('source/js/inject/ai-chat-lazy.js') + '"></script>';
    return html.replace(/<\/body>/i, boot + '</body>');
  } catch (err) {
    try { hexo.log.warn('[ai-chat] 注入失败：' + (err && err.message)); } catch (e) {}
    return html;
  }
}, 99);
