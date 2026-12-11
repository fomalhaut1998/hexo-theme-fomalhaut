/* Cloudflare Pages Function —— /api/ip-location 的等价实现
 * ---------------------------------------------------------------------------
 * 为什么要两份：Vercel 认仓库根目录的 api/*.js，Cloudflare Pages 只认 functions/，
 * 本站两边都部署，所以两边各放一份等价实现（与 api/chat/completions.js 同一套做法）。
 * 逻辑与 api/ip-location.js 完全一致：服务端多源取 IPv4/IPv6 归属地，
 * 单源失败即换下一源、按 IP 缓存 12 小时、来源白名单；只是把 req/res 换成 Pages 的
 * Request/Response。改一边记得同步另一边。
 *
 * 路由：functions/api/ip-location.js → /api/ip-location
 * 响应：{ ok, ip, cached, location:{nation,province,city,district,lng,lat,source} }
 *      失败也是 200 + ok:false（前端据此静默降级，不在控制台报错）
 *
 * 环境变量（Pages → 项目 → 设置 → 变量和密钥，全部可选）：
 *   IP_LOCATION_MAX_PER_HOUR  每个 IP 每小时上限，默认 30
 *   AI_PROXY_ORIGINS / AI_PROXY_ALLOW_SUFFIXES  与 chat 代理共用来源白名单
 *
 * 注意：Pages 每个 isolate 各自持有内存，缓存/限流都只在单实例内生效
 * （对本站这个用量足够；要全局配额得接 KV 或 Durable Objects）。
 */

const PROVIDER_TIMEOUT = 2500;
const TOTAL_BUDGET = 6000;
const CACHE_TTL = 12 * 60 * 60 * 1000;
const CACHE_MAX = 2000;
const WINDOW_MS = 60 * 60 * 1000;
const UA = 'FomalBlog-IPLocation/1.0 (+https://www.example.com)';

const cache = new Map();
const inflight = new Map();
const hits = new Map();

/* ------------------------------------------------------------------ 来源白名单
 * 默认放行 example.com / example.com 及其所有子域；AI_PROXY_ORIGINS 可额外放行，
 * AI_PROXY_ALLOW_SUFFIXES 可改默认后缀。始终放行 localhost / *.local /
 * *.vercel.app / *.pages.dev（本地与预览环境）。规则与 chat 代理一致。 */
const DEFAULT_SUFFIXES = 'example.com,example.com';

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
function originAllowed(request, env) {
  const o = request.headers.get('origin') || '';
  const ref = request.headers.get('referer') || '';
  if (!o && !ref) return true;                    // curl / 健康检查这类没有来源的调用
  let host = '';
  try { host = new URL(o || ref).hostname; } catch (e) { return false; }
  return hostOk(host, env);
}

function clientIp(request) {
  const cf = String(request.headers.get('cf-connecting-ip') || '').trim();
  if (cf) return cf;
  const fwd = String(request.headers.get('x-forwarded-for') || '');
  return (fwd.split(',')[0] || '').trim() || 'unknown';
}

function maxPerHour(env) {
  const n = parseInt(env && env.IP_LOCATION_MAX_PER_HOUR, 10);
  return isFinite(n) && n > 0 ? n : 60;
}
function rateOk(ip, limit) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(function (t) { return now - t < WINDOW_MS; });
  if (arr.length >= limit) { hits.set(ip, arr); return false; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

/* ------------------------------------------------------------ IP 与名称处理 */
function isPublicIp(raw) {
  let s = String(raw || '').trim();
  if (!s || s === 'unknown') return false;
  s = s.replace(/^\[|\]$/g, '');
  if (s.indexOf(':') >= 0) {
    const l = s.toLowerCase();
    if (l === '::1' || l === '::') return false;
    if (/^f[cd][0-9a-f]{2}:/.test(l)) return false;
    if (/^fe[89ab][0-9a-f]:/.test(l)) return false;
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
  '美國': '美国', '英國': '英国', '法國': '法国', '德國': '德国', '韓國': '韩国',
  '澳大利亞': '澳大利亚', '澳洲': '澳大利亚', '紐西蘭': '新西兰', '俄羅斯': '俄罗斯',
  '義大利': '意大利', '荷蘭': '荷兰', '印度尼西亞': '印度尼西亚', '馬來西亞': '马来西亚',
  '泰國': '泰国', '菲律賓': '菲律宾'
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

function zhNation(s) {
  const k = String(s || '').trim();
  if (!k) return '';
  if (NATION_ZH[k.toUpperCase()]) return NATION_ZH[k.toUpperCase()];
  return k;
}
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

/* ------------------------------------------------------------ 上游数据源清单
 * 顺序 = 优先级：先讲中文的（ip-api 用 lang=zh-CN 回中文省市），再通用国际源，
 * 百度垫底（只有文字没有坐标，所以排最后，只在前面全挂时兜底）。
 * 腾讯地图已移除：该 key 的 IP 定位额度为 0，每次都回 status 121。 */
function buildProviders() {
  return [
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
      // parse 必须拿到原始 ip —— 百度分支要把它原样回填（漏了第二个参数会 ReferenceError）
      parse: function (j, ip) {
        const d = j && j.data && j.data[0];
        if (!d || !d.location) throw new Error('baidu-empty');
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
}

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
  const providers = buildProviders();
  let textOnly = null;
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    const remain = deadline - Date.now();
    if (remain < 600) break;
    try {
      const json = await httpGetJson(p.build(ip), Math.min(PROVIDER_TIMEOUT, remain));
      const hit = normalizeLocation(ip, p.parse(json, ip), p.id);
      if (!hit) throw new Error('empty');
      if (hit.location.lat !== null && hit.location.lng !== null) return hit;
      if (!textOnly) textOnly = hit;
    } catch (e) {
      /* 单源失败就换下一个：不缓存失败（现在的源都是公共免费接口，坏了立刻重试更划算） */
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

/* ---------------------------------------------------------------- 请求入口 */
function reply(body, status, corsOrigin) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'vary': 'Origin'
  };
  if (corsOrigin) headers['access-control-allow-origin'] = corsOrigin;
  return new Response(JSON.stringify(body), { status: status || 200, headers: headers });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const allowed = originAllowed(request, env);
  const origin = request.headers.get('origin') || '';
  const corsOrigin = allowed && origin ? origin : '';

  if (!allowed) return reply({ ok: false, reason: 'origin', location: null }, 403);

  let url;
  try { url = new URL(request.url); } catch (e) { url = null; }
  const want = String((url && url.searchParams.get('ip')) || '').trim();
  const ip = isPublicIp(want) ? want : clientIp(request);

  if (!isPublicIp(ip)) {
    // 本机调试 / 内网访问：没有可查的公网 IP，前端会走浏览器直连兜底或直接降级
    return reply({ ok: false, ip: ip, reason: 'private-ip', location: null }, 200, corsOrigin);
  }
  // 命中 12 小时进程内缓存直接返回，不消耗上游配额也不计入限流
  const cachedHit = cacheGet(ip);
  if (cachedHit) {
    return reply({
      ok: true,
      ip: cachedHit.ip || ip,
      cached: true,
      location: cachedHit.location
    }, 200, corsOrigin);
  }
  if (!rateOk(ip, maxPerHour(env))) {
    return reply({ ok: false, ip: ip, reason: 'rate', location: null }, 429, corsOrigin);
  }

  let out;
  try {
    out = await cachedResolve(ip);
  } catch (e) {
    out = { data: null, cached: false };
  }
  if (!out.data) {
    return reply({ ok: false, ip: ip, reason: 'no-provider', location: null }, 200, corsOrigin);
  }
  return reply({
    ok: true,
    ip: out.data.ip || ip,
    cached: !!out.cached,
    location: out.data.location
  }, 200, corsOrigin);
}

export async function onRequestHead(context) {
  return onRequestGet(context);
}

export async function onRequestOptions(context) {
  const { request, env } = context;
  const allowed = originAllowed(request, env);
  const origin = request.headers.get('origin') || '';
  const headers = {
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'access-control-allow-headers': 'Accept, Content-Type',
    'access-control-max-age': '86400'
  };
  if (allowed && origin) headers['access-control-allow-origin'] = origin;
  return new Response(null, { status: 204, headers: headers });
}

export async function onRequest(context) {
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return reply({ ok: false, reason: 'method', location: null }, 405);
  }
  return onRequestGet(context);
}
