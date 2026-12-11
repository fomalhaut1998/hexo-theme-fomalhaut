/* ============================================================================
 * modules/nav.js —— 导航栏 / 首屏欢迎语 / 随便逛逛 / 分享按钮
 * ----------------------------------------------------------------------------
 * 本文件由 source/js/fomal.js 拆出（2026-10-03 屎山重构）。
 * 【重要】这里故意不套 IIFE：主题 pug 模板里有大量内联 onclick="xxx()"，
 *        以及别的脚本会直接调全局函数，所以本文件里的声明必须留在全局作用域。
 * ----------------------------------------------------------------------------
 * 包含的模块（括号内为拆分前在 fomal.js 里的行号）：
 *   · 导航栏显示标题（37-66）—— 滚动到正文后，顶栏中间淡入文章标题（原来只有站点名）
 *   · 欢迎信息（70-165，2026-10-23 重写）—— 侧栏公告卡的访客归属地 / 问候语 / 距站长距离；
 *        取数顺序：同源 /api/ip-location → 浏览器兜底源 → 降级问候语（永不停在「加载中」）
 *   · 随便逛逛（504-525）—— 右下角"随便逛逛"按钮，随机跳一篇文章
 *   · 分享按钮（1237-1267）—— 文章页分享：复制链接 / 调起系统分享面板
 * ----------------------------------------------------------------------------
 * 和「顶栏 + 首屏 + 分享」有关的交互都在这。
 * 加载方式：_config.fomalhaut.yml 的 inject.bottom 列表里以 <script defer> 引用。
 * ----------------------------------------------------------------------------
 * 【本文件目录】顶层声明（行号可能随后续编辑漂移，找不到就 Ctrl+F 搜函数名）
 *     38  tonav()
 *     64  scrollToTop()
 *    107  getDistance(e1, n1, e2, n2)
 *    500  showWelcomeLoading()
 *    514  showWelcome()
 *    537  randomPost()
 *    560  share_()
 *    584  share()
 *   另有欢迎信息段的 welcome* 辅助函数（welcomeFetchJson / welcomeFromServer /
 *   welcomeFromBrowser / loadWelcomeGeo / welcomeProxyHint 等），见第 72 行起的段注释。
 * ========================================================================== */

/* ------------------------------ 导航栏显示标题 ------------------------------ */
/* 原 fomal.js 37-66 行，原样搬运，未改逻辑 */
/* 导航栏显示标题 start */

document.addEventListener('pjax:complete', tonav);
document.addEventListener('DOMContentLoaded', tonav);
//响应pjax
var __fomalNavTitleHandler = null;
function tonav() {
  // Replace only this module's listener; keep other scroll handlers intact.
  if (__fomalNavTitleHandler) {
    window.removeEventListener('scroll', __fomalNavTitleHandler);
    __fomalNavTitleHandler = null;
  }
  var nameContainer = document.getElementById("name-container");
  var menusItems = document.getElementsByClassName("menus_items")[1];
  var pageName = document.getElementById("page-name");
  if (!nameContainer || !menusItems || !pageName) return;

  var titleText = document.title.split(" | Demo")[0].trim();
  var siteNameEl = document.getElementById("site-name");
  var siteNameText = siteNameEl ? (siteNameEl.textContent || siteNameEl.innerText || "").trim() : "";
  var isHomeOrDuplicate = (typeof GLOBAL_CONFIG_SITE !== "undefined" && GLOBAL_CONFIG_SITE && GLOBAL_CONFIG_SITE.isHome)
    || !titleText
    || (siteNameText && titleText === siteNameText);

  nameContainer.setAttribute("style", "display:none");
  menusItems.setAttribute("style", "");
  if (isHomeOrDuplicate) {
    pageName.innerText = "";
    return;
  }

  var position = window.scrollY || document.documentElement.scrollTop || 0;
  var showingTitle = false;
  __fomalNavTitleHandler = function () {
    var scroll = window.scrollY || document.documentElement.scrollTop || 0;
    var down = scroll > position;
    if (down !== showingTitle) {
      showingTitle = down;
      if (down) {
        nameContainer.setAttribute("style", "");
        menusItems.setAttribute("style", "display:none!important");
      } else {
        menusItems.setAttribute("style", "");
        nameContainer.setAttribute("style", "display:none");
      }
    }
    position = scroll;
  };
  window.addEventListener('scroll', __fomalNavTitleHandler, { passive: true });
  //修复没有弄右键菜单的童鞋无法回顶部的问题
  pageName.innerText = titleText;
}

function scrollToTop() {
  document.getElementsByClassName("menus_items")[1].setAttribute("style", "");
  document.getElementById("name-container").setAttribute("style", "display:none");
  btf.scrollToDest(0, 500);
}

/* 导航栏显示标题 end */

/* 顶栏二级菜单焦点收口 start */
/* 从非 PJAX 页面（如天文馆）点浏览器返回（BFCache 恢复）或按 Esc 时，清除残留在 #nav 下拉菜单里的焦点，防止子菜单保持展开 */
function blurNavMenuFocus() {
  var active = document.activeElement;
  if (active && typeof active.blur === 'function' && active.closest && active.closest('#nav .menus_item')) {
    active.blur();
  }
}
window.addEventListener('pagehide', blurNavMenuFocus);
window.addEventListener('pageshow', function (e) {
  if (e && e.persisted) blurNavMenuFocus();
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') blurNavMenuFocus();
});
/* 顶栏二级菜单焦点收口 end */

/* ------------------------------ 欢迎信息 ------------------------------ */
/* 原 fomal.js 70-165 行；2026-10-23 重写取数链路
 * ----------------------------------------------------------------------------
 * 旧实现是浏览器直接 JSONP 调腾讯地图 IP 定位。那个 key 的 IP 定位额度是 0，
 * 一调就只回 {"status":121,"message":"此key每日调用量已达到上限"}，
 * 没有 result → 侧栏「欢迎信息」永远停在「正在加载中...」，10 秒后变成
 * 「加载失败，请刷新重试」（刷新也没用，个人开发者的配额还得企业主体才能买）。
 * 顺带还有两个毛病：key 直接暴露在页面里；第三方接口一慢/一挂也没有第二条路。
 *
 * 现在的取数顺序（任何一步失败都不会停在加载态，最差也会显示问候语 + 时间）：
 *   ① 同源 GET /api/ip-location
 *      —— api/ip-location.js（Vercel）+ functions/api/ip-location.js（Cloudflare Pages）
 *         服务端串行试 ip-api(中文) → ipwho.is → ipapi.co → 百度，
 *         单源超时、失败即换下一个、按 IP 缓存 12 小时，浏览器不用碰第三方 key；
 *   ② ① 失败就浏览器直连 ipapi.co / ipwho.is / ipinfo.io（这三家都发 CORS 头，
 *      不依赖自家函数，纯静态托管也照样能用）；
 *   ③ 全都失败 → 只显示「来自远方的访客 + 问候语 + 时间」，不再有「加载失败」。
 *
 * 拿到的结果写 localStorage 'welcomeGeo'（12 小时有效），并顺手刷新
 * 'asideCalGeo'（日历卡 / 日夜判断用的坐标缓存，见 aside-calendar.js）与
 * window.ipLoacation（兼容旧脚本读 result.location 的写法）。
 *
 * 出口 IP 的归属国和浏览器时区不在同一个国家时（常见于代理 / VPN），
 * 位置降级成「海外」、附一枚「疑似代理出口」小标记，并且不计算距离
 * （判断见 welcomeProxyHint / welcomeTzCountry / welcomeCountryCode）。
 * ------------------------------------------------------------------------- */
/* 欢迎信息 start */

// 站长坐标（示例值：北京 116.397428, 39.90923）。换成你自己的经纬度，或删掉距离部分
var WELCOME_SITE = { lng: 116.397428, lat: 39.90923 };
var WELCOME_CACHE_KEY = 'welcomeGeo';          // { t: 时间戳, data: {…} }
var WELCOME_CACHE_TTL = 12 * 60 * 60 * 1000;   // 缓存只用来「先画出来」，不代表不核对（见欢迎信息 loadWelcomeGeo）
var WELCOME_GEO_KEY = 'asideCalGeo';           // 与 aside-calendar.js / daynight-boot.js 共用
var welcomeGeoState = { data: null, promise: null, revalidating: false, lastCheck: 0 };
var WELCOME_RECHECK_MIN = 15 * 1000;            // 自动核对的最小间隔：切标签页/切窗口别把接口打爆

function getDistance(e1, n1, e2, n2) {
  const R = 6371
  const { sin, cos, asin, PI, hypot } = Math
  let getPoint = (e, n) => {
    e *= PI / 180
    n *= PI / 180
    return { x: cos(n) * cos(e), y: cos(n) * sin(e), z: sin(n) }
  }

  let a = getPoint(e1, n1)
  let b = getPoint(e2, n2)
  let c = hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  let r = asin(c / 2) * 2 * R
  return Math.round(r);
}

/* 地名来自第三方接口，渲染前一律转义，别让某个源回一句 <script> 就进 DOM */
function welcomeEscape(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function welcomeNum(v) {
  if (v === null || v === undefined || v === '') return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

/* 把各家五花八门的返回统一成 { ip, nation, province, city, district, lat, lng, source } */
function welcomeNorm(o) {
  if (!o) return null;
  return {
    ip: String(o.ip || ''),
    nation: String(o.nation || '').trim(),
    province: String(o.province || '').trim(),
    city: String(o.city || '').trim(),
    district: String(o.district || '').trim(),
    lat: welcomeNum(o.lat),
    lng: welcomeNum(o.lng),
    source: String(o.source || '')
  };
}

/* 浏览器兜底源回的是 ISO 二字码 / 英文国名，翻成中文（认不出的原样保留，总比空着好） */
var WELCOME_NATION_ZH = {
  CN: '中国', CHN: '中国', CHINA: '中国', HK: '中国香港', 'HONG KONG': '中国香港',
  TW: '中国台湾', TAIWAN: '中国台湾', MO: '中国澳门', MACAO: '中国澳门', MACAU: '中国澳门',
  US: '美国', USA: '美国', 'UNITED STATES': '美国', JP: '日本', JAPAN: '日本',
  KR: '韩国', 'SOUTH KOREA': '韩国', SG: '新加坡', SINGAPORE: '新加坡',
  MY: '马来西亚', MALAYSIA: '马来西亚', TH: '泰国', THAILAND: '泰国',
  VN: '越南', VIETNAM: '越南', PH: '菲律宾', PHILIPPINES: '菲律宾',
  ID: '印度尼西亚', INDONESIA: '印度尼西亚', IN: '印度', INDIA: '印度',
  GB: '英国', UK: '英国', 'UNITED KINGDOM': '英国', DE: '德国', GERMANY: '德国',
  FR: '法国', FRANCE: '法国', IT: '意大利', ITALY: '意大利', ES: '西班牙', SPAIN: '西班牙',
  NL: '荷兰', NETHERLANDS: '荷兰', RU: '俄罗斯', RUSSIA: '俄罗斯',
  CA: '加拿大', CANADA: '加拿大', AU: '澳大利亚', AUSTRALIA: '澳大利亚',
  NZ: '新西兰', 'NEW ZEALAND': '新西兰', BR: '巴西', BRAZIL: '巴西',
  '美國': '美国', '英國': '英国', '法國': '法国', '德國': '德国', '韓國': '韩国',
  '澳大利亞': '澳大利亚', '澳洲': '澳大利亚'
};

function welcomeNation(s) {
  var k = String(s || '').trim();
  if (!k) return '';
  if (WELCOME_NATION_ZH[k.toUpperCase()]) return WELCOME_NATION_ZH[k.toUpperCase()];
  return k;
}

/* 浏览器兜底源（ipapi.co / ipwho.is / ipinfo.io）给的是英文省名，翻成中文；
 * 认不出来的原样返回，交给 welcomeAscii() 判断要不要连城市一起丢掉 */
var WELCOME_REGION_ZH = {
  BEIJING: '北京市', TIANJIN: '天津市', HEBEI: '河北省', SHANXI: '山西省', 'INNER MONGOLIA': '内蒙古自治区',
  LIAONING: '辽宁省', JILIN: '吉林省', HEILONGJIANG: '黑龙江省', SHANGHAI: '上海市', JIANGSU: '江苏省',
  ZHEJIANG: '浙江省', ANHUI: '安徽省', FUJIAN: '福建省', JIANGXI: '江西省', SHANDONG: '山东省',
  HENAN: '河南省', HUBEI: '湖北省', HUNAN: '湖南省', GUANGDONG: '广东省', GUANGXI: '广西壮族自治区',
  HAINAN: '海南省', CHONGQING: '重庆市', SICHUAN: '四川省', GUIZHOU: '贵州省', YUNNAN: '云南省',
  TIBET: '西藏自治区', XIZANG: '西藏自治区', SHAANXI: '陕西省', GANSU: '甘肃省', QINGHAI: '青海省',
  NINGXIA: '宁夏回族自治区', XINJIANG: '新疆维吾尔自治区',
  'HONG KONG': '中国香港', MACAU: '中国澳门', MACAO: '中国澳门', TAIWAN: '中国台湾'
};

function welcomeRegion(s) {
  var k = String(s || '').trim();
  if (!k) return '';
  return WELCOME_REGION_ZH[k.toUpperCase()] || k;
}

function welcomeAscii(s) {
  return /^[\x00-\x7F]*$/.test(String(s || ''));
}

/* ── 出口 IP 国家 vs 浏览器时区：判断是不是代理 / VPN 出口 ──────────────────
 * 只做「降级提示」，绝不改数据本身：两边都认得出、且不是同一个国家时才打标记。
 * 时区表只收常见地区，查不到就当作「不知道」，宁可少说一句也别误伤真·海外访客。 */
var WELCOME_TZ_COUNTRY = {
  'asia/shanghai': 'CN', 'asia/chongqing': 'CN', 'asia/harbin': 'CN', 'asia/urumqi': 'CN', 'prc': 'CN',
  'asia/hong_kong': 'HK', 'asia/macau': 'MO', 'asia/taipei': 'TW',
  'asia/tokyo': 'JP', 'asia/seoul': 'KR', 'asia/singapore': 'SG', 'asia/kuala_lumpur': 'MY',
  'asia/bangkok': 'TH', 'asia/jakarta': 'ID', 'asia/makassar': 'ID', 'asia/jayapura': 'ID',
  'asia/manila': 'PH', 'asia/ho_chi_minh': 'VN', 'asia/phnom_penh': 'KH', 'asia/yangon': 'MM',
  'asia/kathmandu': 'NP', 'asia/dhaka': 'BD', 'asia/colombo': 'LK', 'asia/karachi': 'PK',
  'asia/kolkata': 'IN', 'asia/calcutta': 'IN', 'asia/dubai': 'AE', 'asia/riyadh': 'SA',
  'asia/tehran': 'IR', 'asia/jerusalem': 'IL', 'asia/beirut': 'LB', 'asia/baghdad': 'IQ',
  'asia/almaty': 'KZ', 'asia/tashkent': 'UZ', 'asia/baku': 'AZ', 'asia/tbilisi': 'GE',
  'asia/yerevan': 'AM', 'asia/vladivostok': 'RU', 'asia/novosibirsk': 'RU', 'asia/krasnoyarsk': 'RU',
  'asia/irkutsk': 'RU', 'asia/yakutsk': 'RU', 'asia/omsk': 'RU',
  'europe/london': 'GB', 'europe/dublin': 'IE', 'europe/paris': 'FR', 'europe/berlin': 'DE',
  'europe/madrid': 'ES', 'europe/rome': 'IT', 'europe/amsterdam': 'NL', 'europe/brussels': 'BE',
  'europe/vienna': 'AT', 'europe/zurich': 'CH', 'europe/stockholm': 'SE', 'europe/oslo': 'NO',
  'europe/copenhagen': 'DK', 'europe/helsinki': 'FI', 'europe/warsaw': 'PL', 'europe/prague': 'CZ',
  'europe/budapest': 'HU', 'europe/bucharest': 'RO', 'europe/athens': 'GR', 'europe/lisbon': 'PT',
  'europe/moscow': 'RU', 'europe/kiev': 'UA', 'europe/kyiv': 'UA', 'europe/istanbul': 'TR',
  'europe/minsk': 'BY', 'europe/riga': 'LV', 'europe/vilnius': 'LT', 'europe/tallinn': 'EE',
  'europe/belgrade': 'RS', 'europe/zagreb': 'HR', 'europe/sofia': 'BG', 'europe/bratislava': 'SK',
  'america/new_york': 'US', 'america/chicago': 'US', 'america/denver': 'US', 'america/phoenix': 'US',
  'america/los_angeles': 'US', 'america/anchorage': 'US', 'america/detroit': 'US',
  'america/indianapolis': 'US', 'america/boise': 'US', 'pacific/honolulu': 'US',
  'america/toronto': 'CA', 'america/vancouver': 'CA', 'america/edmonton': 'CA',
  'america/winnipeg': 'CA', 'america/halifax': 'CA', 'america/montreal': 'CA',
  'america/mexico_city': 'MX', 'america/sao_paulo': 'BR', 'america/argentina/buenos_aires': 'AR',
  'america/santiago': 'CL', 'america/bogota': 'CO', 'america/lima': 'PE',
  'australia/sydney': 'AU', 'australia/melbourne': 'AU', 'australia/brisbane': 'AU',
  'australia/perth': 'AU', 'australia/adelaide': 'AU', 'australia/darwin': 'AU',
  'australia/hobart': 'AU', 'pacific/auckland': 'NZ',
  'africa/cairo': 'EG', 'africa/johannesburg': 'ZA', 'africa/lagos': 'NG', 'africa/nairobi': 'KE',
  'africa/casablanca': 'MA', 'africa/algiers': 'DZ', 'africa/tunis': 'TN', 'africa/accra': 'GH'
};

/* 中文国名 → ISO 二字码（WELCOME_NATION_ZH 是反方向的，两边一起用） */
var WELCOME_NATION_CODE = {
  '中国': 'CN', '中国大陆': 'CN', '中华人民共和国': 'CN', '中国香港': 'HK', '香港': 'HK',
  '中国澳门': 'MO', '澳门': 'MO', '中国台湾': 'TW', '台湾': 'TW',
  '美国': 'US', '日本': 'JP', '韩国': 'KR', '新加坡': 'SG', '马来西亚': 'MY', '泰国': 'TH',
  '越南': 'VN', '菲律宾': 'PH', '印度尼西亚': 'ID', '印度': 'IN', '英国': 'GB', '德国': 'DE',
  '法国': 'FR', '意大利': 'IT', '西班牙': 'ES', '荷兰': 'NL', '俄罗斯': 'RU', '加拿大': 'CA',
  '澳大利亚': 'AU', '新西兰': 'NZ', '巴西': 'BR', '瑞士': 'CH', '瑞典': 'SE', '挪威': 'NO',
  '丹麦': 'DK', '芬兰': 'FI', '波兰': 'PL', '爱尔兰': 'IE', '葡萄牙': 'PT', '希腊': 'GR',
  '土耳其': 'TR', '乌克兰': 'UA', '白俄罗斯': 'BY', '捷克': 'CZ', '奥地利': 'AT', '比利时': 'BE',
  '匈牙利': 'HU', '罗马尼亚': 'RO', '墨西哥': 'MX', '阿根廷': 'AR', '智利': 'CL', '哥伦比亚': 'CO',
  '秘鲁': 'PE', '南非': 'ZA', '埃及': 'EG', '尼日利亚': 'NG', '肯尼亚': 'KE', '阿联酋': 'AE',
  '沙特阿拉伯': 'SA', '以色列': 'IL', '伊朗': 'IR', '巴基斯坦': 'PK', '孟加拉国': 'BD',
  '斯里兰卡': 'LK', '尼泊尔': 'NP', '哈萨克斯坦': 'KZ', '乌兹别克斯坦': 'UZ'
};

function welcomeTzCountry() {
  var tz = '';
  try { tz = String(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); } catch (e) { tz = ''; }
  return { tz: tz, code: (tz && WELCOME_TZ_COUNTRY[tz.toLowerCase()]) || '' };
}

/* 国名可能来自任何一家源（中文 / 英文 / 二字码），统一翻成 ISO 码；认不出返回空 */
function welcomeCountryCode(nation) {
  var k = String(nation || '').trim();
  if (!k) return '';
  if (WELCOME_NATION_CODE[k]) return WELCOME_NATION_CODE[k];
  return WELCOME_NATION_CODE[welcomeNation(k)] || '';
}

/* {suspect, ipCode, tz}：IP 归属国与浏览器时区都能认出来、且不是同一个国家 → suspect */
function welcomeProxyHint(d) {
  var t = welcomeTzCountry();
  var ipCode = welcomeCountryCode(d && d.nation);
  return { suspect: !!(ipCode && t.code && ipCode !== t.code), ipCode: ipCode, tz: t.tz };
}

/* 按访客本地时间给问候语 */
function welcomeClock() {
  var now = new Date();
  var hour = now.getHours();
  var greeting;
  if (hour >= 5 && hour < 11) greeting = '上午好';
  else if (hour >= 11 && hour < 13) greeting = '中午好';
  else if (hour >= 13 && hour < 18) greeting = '下午好';
  else if (hour >= 18 && hour < 24) greeting = '晚上好';
  else greeting = '夜深了';
  return {
    greeting: greeting,
    clock: ('0' + hour).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2)
  };
}

/* 带超时的 JSON GET：超时/非 2xx/不是 JSON 都算失败，交给下一级兜底 */
function welcomeFetchJson(url, ms) {
  return new Promise(function (resolve, reject) {
    if (typeof fetch !== 'function') { reject(new Error('no-fetch')); return; }
    var done = false;
    var ctrl = null;
    var timer = null;
    function finish(ok, val) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (ok) resolve(val); else reject(val);
    }
    try { ctrl = typeof AbortController === 'function' ? new AbortController() : null; } catch (e) { ctrl = null; }
    timer = setTimeout(function () {
      if (ctrl) { try { ctrl.abort(); } catch (e) { } }
      finish(false, new Error('timeout'));
    }, ms || 4000);
    var opt = { cache: 'no-store', headers: { 'Accept': 'application/json' } };
    if (ctrl) opt.signal = ctrl.signal;
    fetch(url, opt).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (json) { finish(true, json); }, function (err) { finish(false, err); });
  });
}

/* 谁先成功用谁（不依赖 Promise.any，老浏览器也能跑） */
function welcomeFirstSuccess(promises) {
  return new Promise(function (resolve, reject) {
    var left = promises.length;
    var lastErr = null;
    if (!left) { reject(new Error('no-source')); return; }
    promises.forEach(function (p) {
      p.then(resolve, function (err) {
        lastErr = err;
        left -= 1;
        if (left === 0) reject(lastErr || new Error('all-failed'));
      });
    });
  });
}

/* ① 同源函数：正常部署（Vercel / Cloudflare Pages）走这条 */
function welcomeFromServer() {
  return welcomeFetchJson('/api/ip-location', 4000).then(function (json) {
    if (!json || json.ok !== true || !json.location) {
      throw new Error('server:' + ((json && json.reason) || 'unknown'));
    }
    var loc = json.location;
    var data = welcomeNorm({
      ip: json.ip || loc.ip,
      nation: loc.nation, province: loc.province, city: loc.city, district: loc.district,
      lat: loc.lat, lng: loc.lng, source: loc.source || 'server'
    });
    if (!data || (!data.nation && !data.province && !data.city)) throw new Error('server:empty');
    return data;
  });
}

/* ② 浏览器直连兜底：纯静态托管（GitHub Pages / 静态预览）没有自家函数时用。
 * 优先中文且支持 CORS 的 HTTPS 免费源（vore → geojs → freeipapi），串行按需降级，
 * 避免一次并发打多家外站且移除国内频繁 ERR_CONNECTION_CLOSED 的 ipwho.is。 */
var WELCOME_BROWSER_SOURCES = [
  {
    name: 'vore',
    url: 'https://api.vore.top/api/IPdata',
    read: function (j) {
      if (!j || j.code !== 200 || !j.ipdata) return null;
      var cn = !!(j.ipinfo && j.ipinfo.cnip);
      var d = j.detail || {};
      return {
        ip: (j.ipinfo && j.ipinfo.text) || '',
        nation: cn ? '中国' : (d.country || j.ipdata.info1),
        province: cn ? j.ipdata.info1 : (d.state || j.ipdata.info2),
        city: cn ? j.ipdata.info2 : (d.city || j.ipdata.info3),
        district: cn ? j.ipdata.info3 : '',
        lat: d.latitude,
        lng: d.longitude
      };
    }
  },
  {
    name: 'geojs',
    url: 'https://get.geojs.io/v1/ip/geo.json',
    read: function (j) {
      if (!j || (!j.country && !j.city)) return null;
      return { ip: j.ip, nation: j.country, province: j.region, city: j.city, lat: j.latitude, lng: j.longitude };
    }
  },
  {
    name: 'freeipapi',
    url: 'https://freeipapi.com/api/json',
    read: function (j) {
      if (!j || (!j.countryName && !j.cityName)) return null;
      return { ip: j.ipAddress, nation: j.countryName, province: j.regionName, city: j.cityName, lat: j.latitude, lng: j.longitude };
    }
  }
];

function welcomeFromBrowser() {
  var idx = 0;
  function next(lastErr) {
    if (idx >= WELCOME_BROWSER_SOURCES.length) return Promise.reject(lastErr || new Error('all-failed'));
    var src = WELCOME_BROWSER_SOURCES[idx++];
    return welcomeFetchJson(src.url, 3500).then(function (json) {
      var raw = src.read(json || {});
      if (!raw) throw new Error(src.name + ':empty');
      var data = welcomeNorm({
        ip: raw.ip, nation: welcomeNation(raw.nation), province: raw.province, city: raw.city,
        district: raw.district, lat: raw.lat, lng: raw.lng, source: src.name
      });
      if (!data || (!data.nation && !data.province && !data.city)) throw new Error(src.name + ':empty');
      return data;
    }).catch(next);
  }
  return next(null);
}

/* 读 / 写缓存：'welcomeGeo' 存归属地，'asideCalGeo' 给日历卡与日夜判断复用 */
var WELCOME_FRESH_SKIP_MS = 5 * 60 * 1000;     // 5 分钟内刚校验过则首屏不再重复打接口（切网/点击卡片仍会立即重测）
function welcomeReadCacheMeta() {
  try {
    var raw = localStorage.getItem(WELCOME_CACHE_KEY);
    if (!raw) return null;
    var o = JSON.parse(raw);
    if (!o || !o.data || !o.t) return null;
    if (Date.now() - o.t > WELCOME_CACHE_TTL) return null;
    var norm = welcomeNorm(o.data);
    return norm ? { t: o.t, data: norm } : null;
  } catch (e) { return null; }
}
function welcomeReadCache() {
  var m = welcomeReadCacheMeta();
  return m ? m.data : null;
}

var WELCOME_GEO_VERSION = 2;

function welcomeCurrentTz() {
  try {
    return (typeof Intl !== 'undefined' && Intl.DateTimeFormat)
      ? String(Intl.DateTimeFormat().resolvedOptions().timeZone || '')
      : '';
  } catch (e) { return ''; }
}

function welcomeLngPlausible(lng) {
  if (lng === null || lng === undefined || !isFinite(lng)) return false;
  var tzLng = -new Date().getTimezoneOffset() / 4;
  var diff = ((((lng - tzLng) + 180) % 360) + 360) % 360 - 180;
  return diff >= -48 && diff <= 18;
}

function welcomePublish(data, writeCache) {
  var hint = welcomeProxyHint(data);
  var hasCoords = !!(data && data.lat !== null && data.lng !== null && isFinite(data.lat) && isFinite(data.lng));
  var proxySuspect = !!(hint.suspect || (hasCoords && !welcomeLngPlausible(data.lng)));
  var geoTrusted = !!(hasCoords && !proxySuspect);
  var prevIp = window.ipLoacation;
  var prevLoc = prevIp && prevIp.result && prevIp.result.location;
  var prevLocKey = prevLoc ? (prevLoc.lat + ',' + prevLoc.lng) : (prevIp ? 'none' : 'init');
  var loc = geoTrusted ? { lat: data.lat, lng: data.lng } : null;
  var nextLocKey = loc ? (loc.lat + ',' + loc.lng) : 'none';
  var purgedOldCache = false;

  // 兼容旧脚本：aside-calendar.js / daynight-boot.js 读 global.ipLoacation.result.location；
  // 疑似代理出口（或经度明显偏离当前时区）时不把机房坐标塞给日历与日夜判断。
  try {
    window.ipLoacation = {
      ip: data.ip,
      nation: data.nation, province: data.province, city: data.city, district: data.district,
      lat: data.lat, lng: data.lng, source: data.source,
      proxySuspect: proxySuspect,
      result: {
        ip: data.ip,
        location: loc,
        ad_info: { nation: data.nation, province: data.province, city: data.city, district: data.district }
      }
    };
  } catch (e) { }
  // 日历卡 / 日夜判断的坐标缓存（aside-calendar.js 的 GEO_KEY）：
  // 只有直连可信坐标才写入；代理下只保留已有同区可信 v2 缓存，旧版/跨区脏缓存顺手清掉。
  try {
    var tz = welcomeCurrentTz();
    if (geoTrusted) {
      localStorage.setItem(WELCOME_GEO_KEY, JSON.stringify({
        lat: data.lat, lng: data.lng, tz: tz, v: WELCOME_GEO_VERSION
      }));
    } else {
      var rawPrev = localStorage.getItem(WELCOME_GEO_KEY);
      if (rawPrev) {
        var prevObj = null;
        try { prevObj = JSON.parse(rawPrev); } catch (e2) { prevObj = null; }
        var validPrev = !!(prevObj && isFinite(prevObj.lat) && isFinite(prevObj.lng) &&
          prevObj.v === WELCOME_GEO_VERSION &&
          (!tz || !prevObj.tz || prevObj.tz === tz) &&
          welcomeLngPlausible(+prevObj.lng));
        if (!validPrev) {
          localStorage.removeItem(WELCOME_GEO_KEY);
          purgedOldCache = true;
        }
      }
    }
  } catch (e) { }
  if (writeCache) {
    try { localStorage.setItem(WELCOME_CACHE_KEY, JSON.stringify({ t: Date.now(), data: data })); } catch (e) { }
  }
  if (prevLocKey !== nextLocKey || purgedOldCache) {
    try {
      if (window.fomalAsideCalendar && typeof window.fomalAsideCalendar.renderAll === 'function') {
        window.fomalAsideCalendar.renderAll();
      }
      if (window.fomalDayNight && typeof window.fomalDayNight.apply === 'function') {
        window.fomalDayNight.apply();
      } else if (window.fomalAsideCalendar && typeof window.fomalAsideCalendar.applyDayNight === 'function') {
        window.fomalAsideCalendar.applyDayNight();
      }
    } catch (e) { }
  }
}

/* 后台核对：缓存命中也悄悄再问一次服务端。
 * 缓存 12 小时本来是为了别每次进站都打接口，但代理开关是随时会变的 ——
 * 只信缓存的话，关掉梯子、ip.sb 已经显示本地了，卡片还能挂着「海外」到第二天。
 * 所以：先用缓存秒画（不闪加载中），再在后台问一次，只有变化时重画。 */
function welcomeRevalidate(force) {
  if (welcomeGeoState.revalidating) return Promise.resolve(welcomeGeoState.data);
  var now = Date.now();
  if (!force && now - welcomeGeoState.lastCheck < WELCOME_RECHECK_MIN) return Promise.resolve(welcomeGeoState.data);
  welcomeGeoState.revalidating = true;
  welcomeGeoState.lastCheck = now;
  var before = welcomeGeoState.data;
  return welcomeFromServer()
    .catch(function () { return welcomeFromBrowser(); })
    .catch(function () { return null; })       // 核对失败就继续用缓存，不打扰访客
    .then(function (data) {
      welcomeGeoState.revalidating = false;
      if (!data) return before;
      welcomeGeoState.data = data;
      welcomePublish(data, true);
      var changed = !before || before.ip !== data.ip || before.nation !== data.nation ||
        before.province !== data.province || before.city !== data.city ||
        before.district !== data.district;
      if (changed) renderWelcome();
      return data;
    });
}

/* 取数总入口：缓存 → 同源函数 → 浏览器兜底 → null（null 时渲染降级版） */
function loadWelcomeGeo() {
  if (welcomeGeoState.promise) return welcomeGeoState.promise;
  var cachedMeta = welcomeReadCacheMeta();
  if (cachedMeta) {
    welcomeGeoState.data = cachedMeta.data;
    welcomePublish(cachedMeta.data, false);     // 用缓存时不刷新时间戳，避免永不过期
    welcomeGeoState.promise = Promise.resolve(cachedMeta.data);
    // 5 分钟内刚核对过就不再每次刷新都立即打接口；超过 5 分钟再后台核对
    if (Date.now() - cachedMeta.t > WELCOME_FRESH_SKIP_MS) {
      setTimeout(welcomeRevalidate, 0);
    }
    return welcomeGeoState.promise;
  }
  welcomeGeoState.promise = welcomeFromServer()
    .catch(function () { return welcomeFromBrowser(); })
    .then(function (data) {
      welcomeGeoState.data = data;
      welcomePublish(data, true);
      return data;
    })
    .catch(function () { return null; });        // 全失败：下次进站再试，不写缓存
  return welcomeGeoState.promise;
}

/* 真正往 #welcome-info 里写字：有位置就写完整版，没有就写降级版（永不显示「加载失败」） */
function renderWelcome() {
  var el = null;
  try { el = document.getElementById("welcome-info"); } catch (e) { return; }
  if (!el) return;                               // 首页以外 / 公告卡没渲染，静默跳过

  var c = welcomeClock();
  var d = welcomeGeoState.data;
  var html = '';

  if (d && (d.nation || d.province || d.city)) {
    var province = welcomeRegion(d.province);
    // 兜底源只给英文，翻成中文省名后城市还是英文（"广东省 Jinan"），宁可不写到市
    var dropCity = !!(province && province !== d.province && welcomeAscii(d.city));
    var parts = [];
    if (province) parts.push(province);
    if (d.city && !dropCity && d.city !== d.province && d.nation.indexOf(d.city) < 0) parts.push(d.city);
    if (d.district && d.district !== d.city && d.district !== d.province && parts.indexOf(d.district) < 0) parts.push(d.district);
    var pos = parts.join(' ');
    if (!pos) pos = d.nation || '远方';
    else if (d.nation && d.nation !== '中国' && d.nation.indexOf(pos.split(' ')[0]) < 0) pos = d.nation + ' ' + pos;

    /* 出口 IP 的归属国和浏览器时区不在同一个国家：城市和距离都是代理机房的位置，
     * 照原样写出来就是「来自 美国 Missouri Kansas City …… 距站长 12548 公里」这种误导。
     * 这里降级成「海外」+ 一枚小标记，真实归属与时区放进 title，鼠标悬停能看到。 */
    var hint = welcomeProxyHint(d);
    var tagHtml = '';
    if (hint.suspect) {
      pos = hint.ipCode === 'CN' ? '中国大陆' : '海外';
      var realPos = [welcomeNation(d.nation), welcomeRegion(d.province), d.city].filter(Boolean).join(' ');
      tagHtml = '<i class="welcome-tag" title="出口 IP 归属：' + welcomeEscape(realPos || '未知') +
        '；浏览器时区：' + welcomeEscape(hint.tz) +
        '。两者不在同一个国家，通常是代理 / VPN 出口，所以这里只写「' + pos + '」并且不计算距离">疑似代理出口</i>';
    }

    var distHtml = '';
    if (!hint.suspect && d.lat !== null && d.lng !== null) {
      distHtml = '，你目前距站长约 <span>' + getDistance(WELCOME_SITE.lng, WELCOME_SITE.lat, d.lng, d.lat) + '</span> 公里';
    }
    var ipHtml = d.ip ? '，IP地址：<span>' + welcomeEscape(String(d.ip).replace(/:/g, ":<wbr>")) + '</span>' : '';
    html = '<b><center>🎉 欢迎信息 🎉</center>来自 <span>' + welcomeEscape(pos) + '</span>' + tagHtml + ' 的访客，' +
      '<span>' + c.greeting + '</span>，现在是 <span>' + c.clock + '</span>' + distHtml + ipHtml + '</b>';
  } else {
    // 定位全失败（接口都挂了 / 访客拦了第三方请求）：不装作知道位置，只问候
    html = '<b><center>🎉 欢迎信息 🎉</center>来自远方的访客，<span>' + c.greeting +
      '</span>，现在是 <span>' + c.clock + '</span></b>';
  }

  try { el.innerHTML = html; el.title = "点击这里可以立刻重新获取位置"; } catch (e) { }
}

//还没拿到位置数据时先占个位：避免侧栏留一个空的蓝色盒子，也避免控制台报错
function showWelcomeLoading() {
  try {
    var el = document.getElementById("welcome-info");
    if (!el) return;
    if (welcomeGeoState.data) { renderWelcome(); return; }   // pjax 回来后已有数据，别闪一下加载中
    if (!el.innerHTML.trim() || el.innerHTML.indexOf("正在加载中") > -1) {
      el.innerHTML = '<b><center>欢迎信息正在加载中...</center></b>';
    }
  } catch (err) {
    // console.log("Pjax无法获取#welcome-info元素🙄🙄🙄")
  }
}

// 取数 + 渲染：数据已到就直接画，没到就占位并触发取数，取完（哪怕失败）都画一次
function showWelcome() {
  if (!document.getElementById("welcome-info")) return;
  if (welcomeGeoState.data) { renderWelcome(); return; }
  showWelcomeLoading();
  loadWelcomeGeo().then(function () { renderWelcome(); });
}

// Pjax 换页后新插入的 #welcome-info 是空的：先占位，再按上面的逻辑补渲染
document.addEventListener('pjax:complete', showWelcome);
// 脚本是 defer 加载，执行时 DOM 已解析，直接跑就行（不再用 window.onload，免得覆盖别人的 onload）
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showWelcome);
else showWelcome();
// 兜底：9 秒还没数据就把降级版画出来，绝不停在「正在加载中...」
setTimeout(function () { if (!welcomeGeoState.data) renderWelcome(); }, 9000);

/* 网络换了也别逼访客刷新：
 * 开关代理后通常是「切回浏览器看一眼」而不是重新加载页面，
 * 所以标签页重新可见 / 窗口重新获得焦点 / 网络恢复时都核对一次（15 秒内不重复）。 */
function welcomeRevisit() {
  if (welcomeGeoState.data) welcomeRevalidate(false);
}
document.addEventListener('visibilitychange', function () {
  try { if (!document.hidden) welcomeRevisit(); } catch (e) { }
});
window.addEventListener('focus', welcomeRevisit);
window.addEventListener('online', function () { welcomeRevalidate(true); });

/* 手动补救：点一下卡片立刻重新定位（本地预览没有 /api 时、接口临时抽风时都好用） */
(function bindWelcomeRetry() {
  try {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== document && t.nodeType === 1) {
        if (t.id === 'welcome-info') break;
        t = t.parentNode;
      }
      if (!t || t === document || t.nodeType !== 1 || t.id !== 'welcome-info') return;
      // 只是选中文字（拖选结束也会派发 click）：别把人家选中的内容冲掉
      try {
        var sel = window.getSelection ? window.getSelection() : null;
        if (sel && !sel.isCollapsed && String(sel).replace(/\s/g, '')) return;
      } catch (e) { }
      if (welcomeGeoState.revalidating) return;
      var el = document.getElementById('welcome-info');
      // 接口快的时候不要闪文案：超过 250ms 还没回来才切「正在重新定位...」
      var pending = setTimeout(function () {
        if (el && welcomeGeoState.revalidating) el.innerHTML = '<b><center>正在重新定位...</center></b>';
      }, 250);
      var done = function () { clearTimeout(pending); renderWelcome(); };
      if (welcomeGeoState.data) {
        welcomeRevalidate(true).then(done, done);
      } else {
        // 上次全部失败的场景：重走一遍完整链路（同源 → 浏览器兜底）
        welcomeGeoState.promise = null;
        loadWelcomeGeo().then(done, done);
      }
    });
  } catch (e) { }
})();

/* 欢迎信息 end */

/* ------------------------------ 随便逛逛 ------------------------------ */
/* 原 fomal.js 504-525 行，原样搬运，未改逻辑 */
/* 随便逛逛 start */
// 随便逛逛
// sitemap 里的 <loc> 是绝对地址（域名由 _config.yml 的 url 决定），
// 直接跳转会导致本地预览 / 镜像域名下跳到生产站，所以统一转成同源相对路径。
function randomPost() {
  fetch('/baidusitemap.xml').then(res => res.text()).then(str => (new window.DOMParser()).parseFromString(str, "text/xml")).then(data => {
    const ls = [...data.querySelectorAll('url loc')].map(el => {
      try {
        const u = new URL(el.textContent.trim(), location.origin);
        return u.pathname + u.search + u.hash;
      } catch (e) { return null }
    }).filter(Boolean);
    if (!ls.length) return;
    // 发现有时会和当前页面重复，加一个判断
    let url = ls[Math.floor(Math.random() * ls.length)];
    for (let i = 0; i < 20 && url === decodeURI(location.pathname); i++) {
      url = ls[Math.floor(Math.random() * ls.length)];
    }
    location.href = url;
  })
}
/* 随便逛逛 end */

/* ------------------------------ 分享按钮 ------------------------------ */
/* 原 fomal.js 1237-1267 行，原样搬运，未改逻辑 */
/* 分享按钮 start */
// 分享本页
function share_() {
  let url = window.location.origin + window.location.pathname
  try {
    // 截取标题
    var title = document.title;
    var subTitle = title.endsWith("| Demo") ? title.substring(0, title.length - 7) : title;
    navigator.clipboard.writeText('Demo的站内分享\n标题：' + subTitle + '\n链接：' + url + '\n欢迎来访！🍭🍭🍭');
    fomalNotify({
          title: "成功复制分享信息🎉",
          message: "您现在可以通过粘贴直接跟小伙伴分享了！",
          position: 'top-left',
          offset: 50,
          showClose: true,
          type: "success",
          duration: 5000
        })
  } catch (err) {
    console.error('复制失败！', err);
  }
  // new ClipboardJS(".share", { text: function () { return '标题：' + document.title + '\n链接：' + url } });
  // btf.snackbarShow("本页链接已复制到剪切板，快去分享吧~")
}

// 防抖
function share() {
  debounce(share_, 300);
}

/* 分享按钮 end */