/* global hexo */
/**
 * dev-api-proxy —— Hexo 本地开发服务器（hexo server）API 中间件
 * ---------------------------------------------------------------------------
 * 仅在运行 `hexo server` 时挂载，绝不写入 public/、绝不向浏览器暴露任何密钥：
 *   1) POST/GET /api/chat/completions
 *      服务端读取 DEEPSEEK_API_KEY 或 _config.fomalhaut.yml → ai_chat.api_key /
 *      .ai-chat-key，流式转发至 DeepSeek，与生产 Vercel/Cloudflare 函数行为一致。
 *   2) GET /api/ip-location
 *      优先复用 api/ip-location.js；本机回环 IP（127.0.0.1 / ::1）自动通过
 *      服务端探测当前出口公网 IP 的中文归属地（ip-api → vore → geojs），
 *      解决本地 hexo server 预览时欢迎卡片无法定位的问题。
 */

'use strict';

const fs = require('fs');
const path = require('path');

const MAX_BODY_BYTES = 400 * 1024;
const MAX_TOKENS_CAP = 8192;
const MAX_MESSAGES = 24;
const MAX_CONTENT_CHARS = 40000;
const DEV_GEO_TTL = 10 * 1000; // 短缓存 10s：去重并发的同时，切换代理后立即生效

let devGeoCache = { t: 0, data: null };
let devGeoInflight = null;

function sendJson(res, code, body, extraHeaders) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    Object.keys(extraHeaders).forEach(function (k) { res.setHeader(k, extraHeaders[k]); });
  }
  res.end(JSON.stringify(body));
}

function getAiConfig() {
  const themeCfg = (hexo.theme && hexo.theme.config && hexo.theme.config.ai_chat) || {};
  const siteCfg = (hexo.config && hexo.config.ai_chat) || {};
  const cfg = Object.assign({
    api_base: 'https://api.deepseek.com',
    api_key: '',
    api_key_file: '.ai-chat-key',
    model: 'deepseek-chat'
  }, themeCfg, siteCfg);

  let key = String(process.env.DEEPSEEK_API_KEY || '').trim();
  if (!key && cfg.api_key) key = String(cfg.api_key).trim();
  if (!key && cfg.api_key_file) {
    try {
      const baseDir = hexo.base_dir || process.cwd();
      const p = path.isAbsolute(cfg.api_key_file) ? cfg.api_key_file : path.join(baseDir, cfg.api_key_file);
      key = fs.readFileSync(p, 'utf8').trim();
    } catch (e) {
      key = '';
    }
  }

  return {
    upstream: String(process.env.DEEPSEEK_API_BASE || cfg.api_base || 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: String(process.env.DEEPSEEK_MODEL || cfg.model || 'deepseek-chat'),
    key: key
  };
}

function clampNum(v, dflt, lo, hi) {
  const n = Number(v);
  return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
}

function readRequestBody(req, limitBytes) {
  return new Promise(function (resolve, reject) {
    if (req.body !== undefined) {
      resolve(req.body);
      return;
    }
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', function (chunk) {
      if (settled) return;
      size += chunk.length;
      if (size > limitBytes) {
        settled = true;
        reject(Object.assign(new Error('请求体太大。'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (err) {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function handleChatCompletions(req, res) {
  const conf = getAiConfig();
  if (req.method === 'GET' || req.method === 'HEAD') {
    return sendJson(res, 200, {
      ok: !!conf.key,
      mode: 'hexo-dev-proxy',
      model: conf.model,
      hasKey: !!conf.key
    });
  }
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'POST, GET, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: { message: '只接受 POST。', type: 'proxy' } });
  }
  if (!conf.key) {
    return sendJson(res, 500, {
      error: {
        message: '本地未找到 DeepSeek API Key：请在站点根目录放置 .ai-chat-key 或设置环境变量 DEEPSEEK_API_KEY。',
        type: 'proxy'
      }
    });
  }

  let body;
  try {
    const raw = await readRequestBody(req, MAX_BODY_BYTES);
    body = typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : (raw || {});
  } catch (err) {
    const code = (err && err.statusCode) || 400;
    return sendJson(res, code, { error: { message: code === 413 ? '请求体太大。' : '请求体不是合法 JSON。', type: 'proxy' } });
  }

  const msgs = Array.isArray(body.messages) ? body.messages.slice(-MAX_MESSAGES) : null;
  if (!msgs || !msgs.length) {
    return sendJson(res, 400, { error: { message: '缺少 messages。', type: 'proxy' } });
  }

  const payload = {
    model: conf.model,
    stream: true,
    temperature: clampNum(body.temperature, 0.7, 0, 2),
    max_tokens: clampNum(body.max_tokens, 2048, 1, MAX_TOKENS_CAP),
    messages: msgs.map(function (m) {
      const role = m && (m.role === 'assistant' || m.role === 'system') ? m.role : 'user';
      return { role: role, content: String((m && m.content) || '').slice(0, MAX_CONTENT_CHARS) };
    })
  };

  const ctrl = new AbortController();
  req.on('close', function () { try { ctrl.abort(); } catch (e) {} });

  let up;
  try {
    up = await fetch(conf.upstream + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + conf.key,
        'Accept': 'text/event-stream'
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
  } catch (e) {
    return sendJson(res, 502, {
      error: { message: '连不上 DeepSeek：' + String((e && e.message) || e).slice(0, 160), type: 'proxy' }
    });
  }

  if (!up.ok) {
    const txt = await up.text().catch(function () { return ''; });
    res.statusCode = up.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(txt || JSON.stringify({ error: { message: 'DeepSeek 返回 ' + up.status } }));
    return;
  }

  res.writeHead(200, {
    'Content-Type': up.headers.get('content-type') || 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  });
  if (typeof res.flushHeaders === 'function') { try { res.flushHeaders(); } catch (e) {} }

  try {
    const reader = up.body.getReader();
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      res.write(Buffer.from(r.value));
    }
  } catch (e) {
    /* 客户端主动断开或停止生成，静默收尾 */
  } finally {
    if (!res.writableEnded) res.end();
  }
}

/* ------------------------------------------------------ 本地 /api/ip-location */
const PROVINCE_SUFFIX = {
  '北京': '北京市', '天津': '天津市', '上海': '上海市', '重庆': '重庆市',
  '河北': '河北省', '山西': '山西省', '辽宁': '辽宁省', '吉林': '吉林省', '黑龙江': '黑龙江省',
  '江苏': '江苏省', '浙江': '浙江省', '安徽': '安徽省', '福建': '福建省', '江西': '江西省',
  '山东': '山东省', '河南': '河南省', '湖北': '湖北省', '湖南': '湖南省', '广东': '广东省',
  '海南': '海南省', '四川': '四川省', '贵州': '贵州省', '云南': '云南省', '陕西': '陕西省',
  '甘肃': '甘肃省', '青海': '青海省', '台湾': '台湾省',
  '内蒙古': '内蒙古自治区', '广西': '广西壮族自治区', '西藏': '西藏自治区',
  '宁夏': '宁夏回族自治区', '新疆': '新疆维吾尔自治区'
};

function zhProvince(s) {
  const k = String(s || '').trim();
  return PROVINCE_SUFFIX[k] || k;
}

function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

async function fetchJsonTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms || 3000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'Accept': 'application/json', 'User-Agent': 'FomalBlog-DevProxy/1.0' }
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSelfPublicLocation() {
  const providers = [
    async function () {
      const j = await fetchJsonTimeout(
        'http://ip-api.com/json/?lang=zh-CN&fields=status,message,country,regionName,city,district,lat,lon,query',
        3000
      );
      if (!j || j.status !== 'success') throw new Error('ip-api-fail');
      return {
        ip: String(j.query || ''),
        location: {
          nation: String(j.country || '').trim(),
          province: zhProvince(j.regionName),
          city: String(j.city || '').trim(),
          district: String(j.district || '').trim(),
          lng: toNum(j.lon),
          lat: toNum(j.lat),
          source: 'ip-api'
        }
      };
    },
    async function () {
      const j = await fetchJsonTimeout('https://api.vore.top/api/IPdata', 3000);
      if (!j || j.code !== 200 || !j.ipdata) throw new Error('vore-fail');
      const cn = !!(j.ipinfo && j.ipinfo.cnip);
      const d = j.detail || {};
      return {
        ip: String((j.ipinfo && j.ipinfo.text) || ''),
        location: {
          nation: cn ? '中国' : String(d.country || j.ipdata.info1 || '').trim(),
          province: zhProvince(cn ? j.ipdata.info1 : (d.state || j.ipdata.info2 || '')),
          city: String(cn ? (j.ipdata.info2 || '') : (d.city || j.ipdata.info3 || '')).trim(),
          district: String(cn ? (j.ipdata.info3 || '') : '').trim(),
          lng: toNum(d.longitude),
          lat: toNum(d.latitude),
          source: 'vore'
        }
      };
    },
    async function () {
      const j = await fetchJsonTimeout('https://get.geojs.io/v1/ip/geo.json', 3000);
      if (!j || (!j.country && !j.city)) throw new Error('geojs-fail');
      return {
        ip: String(j.ip || ''),
        location: {
          nation: String(j.country || '').trim(),
          province: String(j.region || '').trim(),
          city: String(j.city || '').trim(),
          district: '',
          lng: toNum(j.longitude),
          lat: toNum(j.latitude),
          source: 'geojs'
        }
      };
    }
  ];

  for (let i = 0; i < providers.length; i++) {
    try {
      const out = await providers[i]();
      if (out && out.location && (out.location.nation || out.location.province || out.location.city)) {
        return out;
      }
    } catch (e) {
      /* 单源失败自动尝试下一个 */
    }
  }
  return null;
}

async function handleIpLocation(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { ok: false, reason: 'method', location: null }, { 'Allow': 'GET, HEAD, OPTIONS' });
  }

  // 如果显式传了 ?ip=<公网IP>，直接委托生产版 api/ip-location.js 处理
  const qs = String(req.url || '').split('?')[1] || '';
  if (/(?:^|&)ip=[^&]+/.test(qs)) {
    try {
      const prodHandler = require(path.join(hexo.base_dir || process.cwd(), 'api/ip-location.js'));
      return await prodHandler(req, res);
    } catch (e) {
      /* 失败则走下面的本机出口探测 */
    }
  }

  const now = Date.now();
  if (devGeoCache.data && now - devGeoCache.t < DEV_GEO_TTL) {
    return sendJson(res, 200, {
      ok: true,
      ip: devGeoCache.data.ip,
      cached: true,
      location: devGeoCache.data.location
    });
  }

  if (!devGeoInflight) {
    devGeoInflight = resolveSelfPublicLocation().then(function (data) {
      if (data) devGeoCache = { t: Date.now(), data: data };
      return data;
    }).finally(function () {
      devGeoInflight = null;
    });
  }

  const data = await devGeoInflight;
  if (!data) {
    return sendJson(res, 200, { ok: false, ip: 'localhost', reason: 'no-provider', location: null });
  }
  return sendJson(res, 200, {
    ok: true,
    ip: data.ip,
    cached: false,
    location: data.location
  });
}

hexo.extend.filter.register('server_middleware', function (app) {
  app.use(function (req, res, next) {
    const pathname = String(req.url || '').split('?')[0];
    if (pathname === '/api/chat/completions') {
      handleChatCompletions(req, res).catch(function (err) {
        if (!res.headersSent) {
          sendJson(res, 500, { error: { message: '本地代理异常：' + String((err && err.message) || err), type: 'proxy' } });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      return;
    }
    if (pathname === '/api/ip-location') {
      handleIpLocation(req, res).catch(function () {
        if (!res.headersSent) {
          sendJson(res, 200, { ok: false, ip: 'localhost', reason: 'error', location: null });
        }
      });
      return;
    }
    next();
  });
}, 1);
