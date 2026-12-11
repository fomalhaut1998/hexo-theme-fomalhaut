'use strict';
/**
 * api/ip-location.js —— 访客 IP 归属地（Vercel Serverless Function，路由 /api/ip-location）
 * ---------------------------------------------------------------------------
 * 为什么要有它：侧栏「欢迎信息」原来在浏览器里直连腾讯地图 IP 定位，那个 key 的每日
 * 免费额度（10k 次）一用完就只回 {"status":121,"message":"此key每日调用量已达到上限"}，
 * 卡片于是永远停在「正在加载中...」，10 秒后变成「加载失败，请刷新重试」。
 * 浏览器直连第三方还有别的毛病：key 暴露、CORS 各说各话、被墙/被限流无从兜底。
 * 现在改由服务端统一取数：多源串行兜底 + 单源失败冷却 + 按 IP 缓存 12 小时。
 *
 * 用法：
 *   GET /api/ip-location             → 调用方自己 IP 的归属地（站点正常用这个）
 *   GET /api/ip-location?ip=8.8.8.8  → 指定 IP（仅白名单来源可用，便于调试）
 *
 * 成功（HTTP 200）：
 *   { "ok": true, "ip": "1.2.3.4", "cached": false,
 *     "location": { "nation": "中国", "province": "广东省", "city": "深圳市",
 *                   "district": "", "lng": 114.06, "lat": 22.54, "source": "ip-api" } }
 * 失败（HTTP 200，前端据此静默降级，控制台不报错）：
 *   { "ok": false, "ip": "1.2.3.4", "reason": "private-ip" | "no-provider", "location": null }
 *
 * 环境变量（全部可选）：
 *   IP_LOCATION_TIMEOUT_MS    单源超时，默认 2500
 *   IP_LOCATION_BUDGET_MS     本次取数总预算，默认 6000
 *   IP_LOCATION_MAX_PER_HOUR  每个 IP 每小时的调用上限，默认 30
 *   AI_PROXY_ORIGINS / AI_PROXY_ALLOW_SUFFIXES  与 api/chat/completions.js 共用来源白名单
 *
 * 部署：scripts/vercel-api-copy.js 会把本文件拷进 public/，Vercel 只认仓库根目录
 * 的 api/*.js，不拷就 404。Cloudflare Pages 的同名函数见 functions/api/ip-location.js。
 */

const DEFAULT_SUFFIXES = 'example.com,example.com';
const PROVIDER_TIMEOUT = parseInt(process.env.IP_LOCATION_TIMEOUT_MS, 10) || 2500;
const TOTAL_BUDGET = parseInt(process.env.IP_LOCATION_BUDGET_MS, 10) || 6000;
const MAX_PER_HOUR = parseInt(process.env.IP_LOCATION_MAX_PER_HOUR, 10) || 60;
const CACHE_TTL = 12 * 60 * 60 * 1000;
const CACHE_MAX = 2000;
const WINDOW_MS = 60 * 60 * 1000;
const UA = 'FomalBlog-IPLocation/1.0 (+https://www.example.com)';

/* ---------------------------------------------------------------- 进程内状态
 * serverless 实例是「热」的：同一实例上的后续请求可以直接吃缓存。
 * 缓存只存公网 IP 的归属地（12 小时有效），不做任何跨实例共享，冷启动就没了也无所谓。 */
const cache = new Map();     // ip -> { t, data }
const inflight = new Map();  // ip -> Promise（同一个 IP 并发只打一次上游）
const hits = new Map();      // ip -> [timestamp]

/* 来源白名单：与 api/chat/completions.js 同一套规则与同一组环境变量 */
function normOrigin(s) {
  s = String(s == null ? '' : s).trim().replace(/\/+$/, '');
  if (!s) return '';
  if (s === '*') return '*';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.indexOf('*.') === 0) return s.toLowerCase();
  return 'https://' + s;
}
function extraOrigins(env) {
  return String((env && env.AI_PROXY_ORIGINS) || '').split(',').map(normOrigin).filter(Boolean);
}
function allowSuffixes(env) {
  return String((env && env.AI_PROXY_ALLOW_SUFFIXES) || DEFAULT_SUFFIXES)
    .split(',').map(function (s) { return String(s).trim().toLowerCase().replace(/^\.+/, ''); }).filter(Boolean);
}
function hostOk(host, env) {
  host = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || /\.local$/.test(host)) return true;
  const extra = extraOrigins(env);
  if (extra.indexOf('*') >= 0) return true;
  for (let i = 0; i < extra.length; i++) {
    const h = extra[i].replace(/^https?:\/\//i, '');
    if (h.indexOf('*.') === 0) { const base = h.slice(2); if (host === base || host.endsWith('.' + base)) return true; }
    else if (host === h) return true;
  }
  if (/\.vercel\.app$/.test(host) || /\.pages\.dev$/.test(host)) return true;
  const suf = allowSuffixes(env);
  for (let i = 0; i < suf.length; i++) { if (host === suf[i] || host.endsWith('.' + suf[i])) return true; }
  return false;
}
function originAllowed(req) {
  const origin = String(req.headers.origin || '');
  const ref = String(req.headers.referer || '');
  if (!origin && !ref) return true;               // curl / 健康检查这类没有来源的调用
  let host = '';
  try { host = new URL(origin || ref).hostname; } catch (e) { return false; }
  return hostOk(host, process.env);
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '');
  const ip = (fwd.split(',')[0] || req.headers['x-real-ip'] || '').trim();
  return ip || 'unknown';
}

function rateOk(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(function (t) { return now - t < WINDOW_MS; });
  if (arr.length >= MAX_PER_HOUR) { hits.set(ip, arr); return false; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

/* ------------------------------------------------------------ IP 与名称处理 */
function isPublicIp(raw) {
  let s = String(raw || '').trim();
  if (!s || s === 'unknown') return false;
  s = s.replace(/^\[|\]$/g, '');
  if (s.indexOf(':') >= 0) {                       // IPv6（含 ::ffff:1.2.3.4 映射）
    const l = s.toLowerCase();
    if (l === '::1' || l === '::') return false;
    if (/^f[cd][0-9a-f]{2}:/.test(l)) return false; // fc00::/7 唯一本地地址
    if (/^fe[89ab][0-9a-f]:/.test(l)) return false; // fe80::/10 链路本地
    const mapped = l.replace(/^::ffff:/, '');
    if (mapped !== l) return isPublicIp(mapped);
    return true;
  }
  const p = s.split('.');
  if (p.length !== 4) return false;
  const n = p.map(Number);
  for (let i = 0; i < 4; i++) { if (!(n[i] >= 0 && n[i] <= 255) || p[i] === '') return false; }
  return !(n[0] === 0 || n[0] === 10 || n[0] === 127 ||
    (n[0] === 100 && n[1] >= 64 && n[1] <= 127) ||
    (n[0] === 169 && n[1] === 254) ||
    (n[0] === 172 && n[1] >= 16 && n[1] <= 31) ||
    (n[0] === 192 && n[1] === 168));
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

const NATION_ZH = {
  CN: '中国', CHN: '中国', CHINA: '中国', 'MAINLAND CHINA': '中国',
  HK: '中国香港', HKG: '中国香港', 'HONG KONG': '中国香港',
  TW: '中国台湾', TWN: '中国台湾', TAIWAN: '中国台湾',
  MO: '中国澳门', MACAO: '中国澳门', MACAU: '中国澳门',
  US: '美国', USA: '美国', 'UNITED STATES': '美国',
  JP: '日本', JPN: '日本', JAPAN: '日本',
  KR: '韩国', KOR: '韩国', 'SOUTH KOREA': '韩国',
  SG: '新加坡', SGP: '新加坡', SINGAPORE: '新加坡',
  MY: '马来西亚', MYS: '马来西亚', MALAYSIA: '马来西亚',
  TH: '泰国', THA: '泰国', THAILAND: '泰国',
  VN: '越南', VNM: '越南', VIETNAM: '越南',
  PH: '菲律宾', PHL: '菲律宾', PHILIPPINES: '菲律宾',
  ID: '印度尼西亚', IDN: '印度尼西亚', INDONESIA: '印度尼西亚',
  IN: '印度', IND: '印度', INDIA: '印度',
  GB: '英国', GBR: '英国', UK: '英国', 'UNITED KINGDOM': '英国',
  DE: '德国', DEU: '德国', GERMANY: '德国',
  FR: '法国', FRA: '法国', FRANCE: '法国',
  IT: '意大利', ITA: '意大利', ITALY: '意大利',
  ES: '西班牙', ESP: '西班牙', SPAIN: '西班牙',
  NL: '荷兰', NLD: '荷兰', NETHERLANDS: '荷兰',
  RU: '俄罗斯', RUS: '俄罗斯', RUSSIA: '俄罗斯',
  CA: '加拿大', CAN: '加拿大', CANADA: '加拿大',
  AU: '澳大利亚', AUS: '澳大利亚', AUSTRALIA: '澳大利亚',
  NZ: '新西兰', NZL: '新西兰', 'NEW ZEALAND': '新西兰',
  BR: '巴西', BRA: '巴西', BRAZIL: '巴西',
  AE: '阿联酋', ARE: '阿联酋', 'UNITED ARAB EMIRATES': '阿联酋',
  TR: '土耳其', TUR: '土耳其', TURKEY: '土耳其',
  // 部分源（ip-api 的 zh-CN）回的是繁体，统一成简体
  '美國': '美国', '英國': '英国', '法國': '法国', '德國': '德国', '韓國': '韩国',
  '澳大利亞': '澳大利亚', '澳洲': '澳大利亚', '紐西蘭': '新西兰', '俄羅斯': '俄罗斯',
  '義大利': '意大利', '荷蘭': '荷兰', '瑞士': '瑞士', '瑞典': '瑞典', '西班牙': '西班牙',
  '印度尼西亞': '印度尼西亚', '馬來西亞': '马来西亚', '泰國': '泰国', '菲律賓': '菲律宾',
  '新加坡': '新加坡', '日本': '日本', '印度': '印度', '巴西': '巴西', '加拿大': '加拿大'
};

const PROVINCE_ZH = {
  'beijing': '北京市', 'tianjin': '天津市', 'hebei': '河北省', 'shanxi': '山西省',
  'inner mongolia': '内蒙古自治区', 'neimenggu': '内蒙古自治区', 'liaoning': '辽宁省',
  'jilin': '吉林省', 'heilongjiang': '黑龙江省', 'shanghai': '上海市', 'jiangsu': '江苏省',
  'zhejiang': '浙江省', 'anhui': '安徽省', 'fujian': '福建省', 'jiangxi': '江西省',
  'shandong': '山东省', 'henan': '河南省', 'hubei': '湖北省', 'hunan': '湖南省',
  'guangdong': '广东省', 'guangxi': '广西壮族自治区', 'hainan': '海南省', 'chongqing': '重庆市',
  'sichuan': '四川省', 'guizhou': '贵州省', 'yunnan': '云南省', 'tibet': '西藏自治区',
  'xizang': '西藏自治区', 'shaanxi': '陕西省', 'gansu': '甘肃省', 'qinghai': '青海省',
  'ningxia': '宁夏回族自治区', 'xinjiang': '新疆维吾尔自治区'
};

function zhNation(s) {
  const k = String(s || '').trim();
  if (!k) return '';
  if (NATION_ZH[k.toUpperCase()]) return NATION_ZH[k.toUpperCase()];
  return k;                                        // 中文原样保留；认不出的英文名也比空着强
}

/* ip-api 的 lang=zh-CN 只回「广东」「内蒙古」这种短名，补上行政区后缀，
 * 让「来自 广东 广州市 的访客」读起来是「来自 广东省 广州市 的访客」 */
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
  if (!k) return '';
  const low = k.toLowerCase();
  if (PROVINCE_ZH[low]) return PROVINCE_ZH[low];
  if (PROVINCE_SUFFIX[k]) return PROVINCE_SUFFIX[k];
  return k;
}

/* -------------------------------------------------------------- HTTP 小工具 */
function httpGetJson(url, timeoutMs) {
  const ms = Math.max(500, Math.min(timeoutMs || PROVIDER_TIMEOUT, TOTAL_BUDGET));
  if (typeof fetch === 'function') {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, ms);
    return fetch(url, {
      signal: ctrl.signal,
      headers: { 'Accept': 'application/json', 'User-Agent': UA }
    }).then(function (r) {
      return r.text().then(function (t) {
        clearTimeout(timer);
        if (r.status >= 400) throw new Error('HTTP ' + r.status);
        try { return JSON.parse(t); } catch (e) { throw new Error('bad-json'); }
      });
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }
  // 老 Node（没有全局 fetch）兜底：用 http/https
  return new Promise(function (resolve, reject) {
    const lib = /^https:/i.test(url) ? require('https') : require('http');
    const req = lib.get(url, function (res) {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', function (c) { buf += c; if (buf.length > 256 * 1024) req.destroy(new Error('too-big')); });
      res.on('end', function () {
        if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('bad-json')); }
      });
    });
    req.setTimeout(ms, function () { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------ 上游数据源清单
 * 顺序 = 优先级：先讲中文的（ip-api 用 lang=zh-CN 回中文省市），再通用国际源，
 * 百度垫底（只有文字没有坐标，所以排最后，只在前面全挂时兜底）。
 * 腾讯地图已移除：该 key 的 IP 定位额度为 0，每次都回 status 121，留着只会白耗一次超时。 */
const PROVIDERS = [
  {
    id: 'ip-api',
    build: function (ip) {
      return 'http://ip-api.com/json/' + encodeURIComponent(ip) +
        '?lang=zh-CN&fields=status,message,country,regionName,city,district,lat,lon,query';
    },
    parse: function (j) {
      if (!j || j.status !== 'success') throw new Error((j && j.message) || 'ip-api-not-ok');
      return { ip: j.query, nation: j.country, province: j.regionName, city: j.city, district: j.district, lat: j.lat, lng: j.lon };
    }
  },
  {
    id: 'ipwho.is',
    build: function (ip) { return 'https://ipwho.is/' + encodeURIComponent(ip) + '?lang=zh'; },
    parse: function (j) {
      if (!j || j.success === false) throw new Error((j && j.message) || 'ipwho-not-ok');
      return { ip: j.ip, nation: j.country, province: j.region, city: j.city, lat: j.latitude, lng: j.longitude };
    }
  },
  {
    id: 'ipapi.co',
    build: function (ip) { return 'https://ipapi.co/' + encodeURIComponent(ip) + '/json/'; },
    parse: function (j) {
      if (!j || j.error) throw new Error((j && (j.reason || j.message)) || 'ipapi-not-ok');
      return { ip: j.ip, nation: j.country_name, province: j.region, city: j.city, lat: j.latitude, lng: j.longitude };
    }
  },
  {
    id: 'baidu',
    build: function (ip) {
      return 'https://opendata.baidu.com/api.php?query=' + encodeURIComponent(ip) + '&co=&resource_id=6006&oe=utf8';
    },
    // 注意：parse 必须拿到原始 ip —— 百度这条分支要把它原样回填（之前漏了第二个参数，
    // 这里引用 ip 会直接 ReferenceError，等于百度兜底从来没生效过）
    parse: function (j, ip) {
      const d = j && j.data && j.data[0];
      if (!d || !d.location) throw new Error('baidu-empty');
      // 百度只回一句「江苏省南京市 电信」，没有经纬度：能拆出省市就拆，拆不出就把整句当地名
      const geo = String(d.location).trim().split(/\s+/)[0] || '';
      let province = '', city = '', district = '';
      let rest = geo;
      const p1 = rest.match(/^(.+?(?:省|自治区|特别行政区))/);
      if (p1) { province = p1[1]; rest = rest.slice(p1[1].length); }
      const p2 = rest.match(/^(.+?(?:市|自治州|地区|盟))/);
      if (p2) { city = p2[1]; rest = rest.slice(p2[1].length); }
      const p3 = rest.match(/^(.+?(?:区|县|旗|市))/);
      if (p3) district = p3[1];
      if (!province && !city) return { ip: ip, nation: geo || '中国', province: '', city: '', district: '', lat: null, lng: null };
      return { ip: ip, nation: '中国', province: province, city: city, district: district, lat: null, lng: null };
    }
  }
];

function normalizeLocation(ip, raw, source) {
  if (!raw) return null;
  const location = {
    nation: zhNation(raw.nation),
    province: zhProvince(raw.province),
    city: raw.city ? String(raw.city).trim() : '',
    district: raw.district ? String(raw.district).trim() : '',
    lng: num(raw.lng),
    lat: num(raw.lat),
    source: source
  };
  if (!location.nation && !location.province && !location.city) return null;
  return { ip: raw.ip || ip, location: location };
}

async function resolveIpLocation(ip) {
  const deadline = Date.now() + TOTAL_BUDGET;
  let textOnly = null;
  for (let i = 0; i < PROVIDERS.length; i++) {
    const p = PROVIDERS[i];
    const remain = deadline - Date.now();
    if (remain < 600) break;
    try {
      const json = await httpGetJson(p.build(ip), Math.min(PROVIDER_TIMEOUT, remain));
      const hit = normalizeLocation(ip, p.parse(json, ip), p.id);
      if (!hit) throw new Error('empty');
      if (hit.location.lat !== null && hit.location.lng !== null) return hit;
      if (!textOnly) textOnly = hit;               // 只有文字没坐标：先留着，继续找带坐标的
    } catch (e) {
      /* 单源失败就换下一个：不缓存失败、不冷却（现在的源都是公共免费接口，坏了立刻重试更划算） */
    }
  }
  return textOnly;
}

function cacheGet(ip) {
  const hit = cache.get(ip);
  if (!hit) return null;
  if (Date.now() - hit.t > CACHE_TTL) { cache.delete(ip); return null; }
  return hit.data;
}

function cacheSet(ip, data) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(ip, { t: Date.now(), data: data });
}

async function cachedResolve(ip) {
  const hit = cacheGet(ip);
  if (hit) return { data: hit, cached: true };
  if (inflight.has(ip)) return { data: await inflight.get(ip), cached: false };
  const p = resolveIpLocation(ip).then(function (data) {
    if (data) cacheSet(ip, data);
    return data;
  }).finally(function () { inflight.delete(ip); });
  inflight.set(ip, p);
  return { data: await p, cached: false };
}

module.exports = async function handler(req, res) {
  const origin = String(req.headers.origin || '');
  const allowed = originAllowed(req);
  const baseHeaders = { 'Cache-Control': 'no-store', 'Vary': 'Origin' };
  if (allowed && origin) baseHeaders['Access-Control-Allow-Origin'] = origin;

  function send(code, body, extra) {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    Object.keys(baseHeaders).forEach(function (k) { res.setHeader(k, baseHeaders[k]); });
    if (extra) Object.keys(extra).forEach(function (k) { res.setHeader(k, extra[k]); });
    res.end(JSON.stringify(body));
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    if (allowed && origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(405, { ok: false, reason: 'method', location: null }, { 'Allow': 'GET, HEAD, OPTIONS' });
  }
  if (!allowed) {
    return send(403, { ok: false, reason: 'origin', location: null });
  }

  /* 查询参数：以 URL 上的为准，req.query 只作补充 —— Vercel 的 Node runtime 不一定
   * 把 query 挂到 req 上（本地/自测时更是完全没有），只读 req.query 会让 ?ip= 静默失效。 */
  const query = {};
  (String(req.url || '').split('?')[1] || '').split('&').forEach(function (kv) {
    if (!kv) return;
    const i = kv.indexOf('=');
    let k = i < 0 ? kv : kv.slice(0, i);
    let v = i < 0 ? '' : kv.slice(i + 1);
    try { k = decodeURIComponent(k); v = decodeURIComponent(v); } catch (err) { return; }
    if (k) query[k] = v;
  });
  const extraQuery = req.query;
  if (extraQuery && typeof extraQuery === 'object') {
    Object.keys(extraQuery).forEach(function (k) {
      if (query[k] === undefined && extraQuery[k] != null) query[k] = String(extraQuery[k]);
    });
  }

  const want = String(query.ip || '').trim();
  const ip = isPublicIp(want) ? want : clientIp(req);

  if (!isPublicIp(ip)) {
    // 本机调试 / 内网访问：没有可查的公网 IP，前端会走浏览器直连兜底或直接降级
    return send(200, { ok: false, ip: ip, reason: 'private-ip', location: null });
  }
  // 命中 12 小时进程内缓存直接返回，不消耗上游配额也不计入限流（避免高频刷新/测速触发 429）
  const cachedHit = cacheGet(ip);
  if (cachedHit) {
    return send(200, {
      ok: true,
      ip: cachedHit.ip || ip,
      cached: true,
      location: cachedHit.location
    });
  }
  if (!rateOk(ip)) {
    return send(429, { ok: false, ip: ip, reason: 'rate', location: null });
  }

  let out;
  try {
    out = await cachedResolve(ip);
  } catch (e) {
    out = { data: null, cached: false };
  }
  if (!out.data) {
    return send(200, { ok: false, ip: ip, reason: 'no-provider', location: null });
  }
  return send(200, {
    ok: true,
    ip: out.data.ip || ip,
    cached: !!out.cached,
    location: out.data.location
  });
};
