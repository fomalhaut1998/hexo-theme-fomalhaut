'use strict';
// Run: node --test tools/tests/perf-tier1.test.cjs
// 回归测试：验证 2026-12-07 第一层性能优化（字体分包、解除脚本阻塞、现代 CSS 压缩、
// preconnect 精简、GPU 合成动画、cursor 零首屏回流、swiper 事件驱动、ip-location 缓存优先与串行兜底）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1. 霞鹜文楷Screen 分包产物完整覆盖站点标题与常用汉字（原始整包备份仅私有站保留）', () => {
  // 原始 1.73MB 整包备份与回滚说明只存在于私有站 bak/，开源仓库不分发；存在时才校验。
  const bakDir = path.join(ROOT, 'bak/20261207-perf-tier1');
  if (fs.existsSync(bakDir)) {
    const bakFont = path.join(bakDir, 'fonts/霞鹜文楷Screen.woff2');
    assert.ok(fs.existsSync(bakFont), '原始字体备份必须存在');
    assert.ok(fs.statSync(bakFont).size > 1700000, '原始字体大小应约 1.7MB');
    assert.ok(fs.existsSync(path.join(bakDir, 'ROLLBACK.txt')), '回滚说明必须存在');
  }

  const fontDir = path.join(ROOT, 'source/fonts/lxgw-screen');
  const css = fs.readFileSync(path.join(fontDir, 'result.css'), 'utf8');
  const blocks = css.match(/@font-face\{[^}]+\}/g) || [];
  assert.ok(blocks.length >= 50, '分包 @font-face 数量应 >= 50');

  // 验证每个引用的 woff2 文件真实存在且后缀正确
  for (const b of blocks) {
    assert.match(b, /font-family:"LXGWScreen"/);
    assert.match(b, /font-display:swap/);
    const m = b.match(/url\("\.\/([^"]+\.woff2)"\)/);
    assert.ok(m, '每个 @font-face 必须指向 .woff2 文件: ' + b.slice(0, 120));
    assert.ok(fs.existsSync(path.join(fontDir, m[1])), '缺少字体分片: ' + m[1]);
  }

  // 验证 custom.css 中原全量 @font-face 已注释，避免遇到 emoji 时回退下载 1.73 MB 整包
  const customCss = read('themes/fomalhaut/source/css/_custom/custom.css');
  const uncommentedCustom = customCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(uncommentedCustom, /霞鹜文楷Screen\.woff2/, '未注释的 custom.css 不应再引用整包霞鹜文楷Screen.woff2');
  // aurora.webp 缤纷云缩放参数仅私有站使用；开源版若引用 aurora.webp 才校验。
  if (/aurora\.webp/.test(uncommentedCustom)) {
    assert.match(customCss, /aurora\.webp\?w=660&fmt=webp&q=82/, 'aurora.webp 应带缤纷云缩放压缩参数');
  }

  // 验证 vercel.json 已为分包字体配置 immutable 缓存头
  const vercel = JSON.parse(read('vercel.json'));
  assert.ok(Array.isArray(vercel.headers) && vercel.headers.some((h) => h.source.includes('/fonts/lxgw-screen/')), 'vercel.json 应配置字体长期缓存');
});

test('2. 解除渲染阻塞脚本、FA6 font-display:swap、favicon 瘦身与 preconnect 收敛', () => {
  const yml = read('_config.fomalhaut.yml');
  const activeLines = yml.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));

  // preconnect 数量收敛：_config.fomalhaut.yml 仅 3 条 + preconnect.pug 1 条 = 4 条
  const preconnects = activeLines.filter((l) => /rel="preconnect"/.test(l));
  assert.equal(preconnects.length, 3, '_config.fomalhaut.yml 应恰好有 3 条 preconnect');
  const pugPre = read('themes/fomalhaut/layout/includes/head/preconnect.pug');
  assert.doesNotMatch(pugPre.replace(/\/\/-.*$/gm, ''), /cdn\.jsdelivr\.net/, '未使用的 cdn.jsdelivr.net preconnect 应已移除');

  // 4 个底部注入脚本均已加 defer
  for (const name of ['scroll-gap-fix.js', 'webinfo-card.js', 'ft-ad-extra.js', 'pc-local-link.js']) {
    const line = activeLines.find((l) => l.includes('/js/inject/' + name));
    assert.ok(line && /<script\s+defer\s+src=/.test(line), name + ' 应带 defer');
  }

  // additional-js.pug 中 utils / main / lazyload / pjax 均已加 defer，且 pjax 在 injectBottom 之前
  const addJs = read('themes/fomalhaut/layout/includes/additional-js.pug');
  assert.match(addJs, /script\(defer src=url_for\(theme\.asset\.utils\)\)/);
  assert.match(addJs, /script\(defer src=url_for\(theme\.asset\.main\)\)/);
  assert.match(addJs, /script\(defer src=url_for\(theme\.asset\.lazyload\)\)/);
  assert.match(addJs, /script\(defer src=url_for\(theme\.asset\.pjax\)\)/);
  assert.ok(addJs.indexOf('theme.asset.pjax') < addJs.indexOf('injectBottom'), 'pjax.min.js 应在 injectBottom (pjax-guard.js) 之前声明 defer');

  // pjax.pug 兼容 defer 初始化，twikoo.pug 兼容 btf 延迟就绪
  const pjaxPug = read('themes/fomalhaut/layout/includes/third-party/pjax.pug');
  assert.doesNotMatch(pjaxPug, /script\(src=url_for\(theme\.asset\.pjax\)\)/);
  assert.match(pjaxPug, /DOMContentLoaded/);
  const twikooPug = read('themes/fomalhaut/layout/includes/third-party/comments/twikoo.pug');
  assert.match(twikooPug, /typeof btf !== 'undefined'/);

  // widget.yml 已移除 body stylesheet 并给 aside-calendar.js 补 defer
  const widgetYml = read('source/_data/widget.yml');
  assert.doesNotMatch(widgetYml, /<link\s+rel="stylesheet"/);
  assert.match(widgetYml, /<script\s+defer\s+src="\/js\/aside-calendar\.js\?v=20261122-tzguard"/);

  // FA6 自托管样式已将全部 font-display:block 替换为 swap
  const fa6 = read('source/css/fa6-all.min.css');
  assert.doesNotMatch(fa6, /font-display\s*:\s*block/i, 'fa6-all.min.css 不应残留 font-display:block');
  assert.match(fa6, /font-display\s*:\s*swap/i);
  assert.match(fa6, /registry\.npmmirror\.com\/@fortawesome\/fontawesome-free\/6\.0\.0\/files\/webfonts\/fa-solid-900\.woff2/);

  // favicon.ico 已瘦身到 < 8 KB 且为合法多帧 ICO
  const ico = fs.readFileSync(path.join(ROOT, 'source/favicon.ico'));
  assert.ok(ico.length > 500 && ico.length < 8192, 'favicon.ico 应 < 8KB，当前 ' + ico.length);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 2, 'favicon.ico 应含多尺寸帧');
});

test('3. 动画合成层、swiper-lazyload-fix 零轮询、cursor 首屏零强制回流', () => {
  // scroll-down-effect 改用 transform: translateY
  const fnStyl = read('themes/fomalhaut/source/css/_global/function.styl');
  const sdeBlock = fnStyl.slice(fnStyl.indexOf('@keyframes scroll-down-effect'), fnStyl.indexOf('@keyframes header-effect'));
  assert.match(sdeBlock, /transform:\s*translateY\(-16px\)/);
  assert.doesNotMatch(sdeBlock, /\btop:\s*-16px/);

  // site-inject.css 覆盖轮播 transition: all
  const siteCss = read('source/css/site-inject.css');
  assert.match(siteCss, /#swiper_container\s+\.blog-slider__content\s*>\s*\*\s*\{\s*transition:\s*opacity\s+\.4s,\s*transform\s+\.4s;/);

  // swiper-lazyload-fix 不再包含 800ms 永久轮询
  const swiperFix = read('scripts/swiper-lazyload-fix.js');
  assert.doesNotMatch(swiperFix, /setTimeout\(watchWrp,\s*800\)/, '不应再保留 800ms 永久轮询');
  assert.match(swiperFix, /pjax:send/);

  // cursor.js 在真实浏览器（window.innerWidth > 992）且 scrollY=0 时首屏零 clientWidth/scrollHeight 强制回流
  const cursorSrc = read('source/js/modules/cursor.js');
  const catSrc = cursorSrc.slice(cursorSrc.indexOf('/* ------------------------------ 小猫咪'), cursorSrc.indexOf('/* 小猫咪 end */'));
  let clientWidthReads = 0;
  let scrollHeightReads = 0;
  const frames = [];
  const body = {
    get clientWidth() { clientWidthReads++; return 1440; },
    get scrollHeight() { scrollHeightReads++; return 4000; },
    appendChild() {}
  };
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    scrollY: 0,
    addEventListener() {},
    removeEventListener() {}
  };
  const doc = {
    readyState: 'complete',
    hidden: false,
    body,
    documentElement: { clientHeight: 900, scrollTop: 0, classList: { toggle() {} } },
    querySelector: () => null,
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { contains: () => false, toggle() {} }, setAttribute() {}, getAttribute: () => null, addEventListener() {} })
  };
  const ctx = vm.createContext({
    window: win, document: doc,
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    setInterval: () => 1, clearInterval() {}
  });
  vm.runInContext(catSrc, ctx);
  while (frames.length) frames.shift()();
  assert.equal(clientWidthReads, 0, '真实浏览器环境初始化不应读取 document.body.clientWidth');
  assert.equal(scrollHeightReads, 0, 'scrollY=0 首屏首帧不应读取 document.body.scrollHeight');
});

test('4. /api/ip-location 缓存命中不消耗限流，nav.js 浏览器兜底串行且不再请求 ipwho.is', async () => {
  // 验证 nav.js 移除 ipwho.is 且改为串行降级
  const navSrc = read('source/js/modules/nav.js');
  assert.doesNotMatch(navSrc, /https:\/\/ipwho\.is\//, '浏览器兜底不应再请求频繁断连的 ipwho.is');
  assert.match(navSrc, /WELCOME_FRESH_SKIP_MS/);

  // 验证 api/ip-location.js：缓存命中先于 rateOk 检查
  const apiSrc = read('api/ip-location.js');
  const idxCache = apiSrc.indexOf('const cachedHit = cacheGet(ip)');
  const idxRate = apiSrc.indexOf('if (!rateOk(ip))');
  assert.ok(idxCache > 0 && idxRate > idxCache, 'api/ip-location.js 应先命中缓存再做限流判断');

  const cfSrc = read('functions/api/ip-location.js');
  const cfCache = cfSrc.indexOf('const cachedHit = cacheGet(ip)');
  const cfRate = cfSrc.indexOf('if (!rateOk(ip, maxPerHour(env)))');
  assert.ok(cfCache > 0 && cfRate > cfCache, 'functions/api/ip-location.js 应同步保持缓存先于限流');

  // 实测 api/ip-location.js 行为：同一 IP 连续调用 35 次在命中缓存时全部 200（不 429）
  const handler = require(path.join(ROOT, 'api/ip-location.js'));
  const origFetch = global.fetch;
  let upstreamCalls = 0;
  global.fetch = async () => {
    upstreamCalls++;
    return {
      status: 200,
      text: async () => JSON.stringify({
        status: 'success', query: '8.8.4.4', country: '美国', regionName: 'California', city: 'Mountain View', lat: 37.386, lon: -122.0838
      })
    };
  };
  try {
    for (let i = 0; i < 35; i++) {
      let status = 0;
      let body = '';
      const headers = {};
      await handler(
        { method: 'GET', url: '/api/ip-location?ip=8.8.4.4', headers: { origin: 'https://www.example.com' } },
        {
          set statusCode(c) { status = c; },
          get statusCode() { return status; },
          setHeader(k, v) { headers[k.toLowerCase()] = v; },
          end(s) { body = s; }
        }
      );
      assert.equal(status, 200, `第 ${i + 1} 次请求应返回 200 而非 429`);
      const parsed = JSON.parse(body);
      assert.equal(parsed.ok, true);
      if (i > 0) assert.equal(parsed.cached, true);
    }
    assert.equal(upstreamCalls, 1, '35 次相同 IP 请求仅应回源上游 1 次');
  } finally {
    global.fetch = origFetch;
  }
});

test('5. 构建产物校验（若已运行 hexo generate + gulp）', () => {
  const pubIndex = path.join(ROOT, 'public/index.html');
  if (!fs.existsSync(pubIndex)) return;
  const html = fs.readFileSync(pubIndex, 'utf8');

  // 3 个 <head> 启动脚本已内联，无对应外部阻塞 <script src>
  assert.match(html, /data-inline=["']?beauty-boot/);
  assert.match(html, /data-inline=["']?daynight-boot/);
  assert.match(html, /data-inline=["']?typewriter/);
  assert.doesNotMatch(html, /<script[^>]+src=["']\/js\/inject\/(?:beauty-boot|daynight-boot|typewriter)\.js/i);

  // 不再预加载 1.73 MB 整包字体，改为分包 CSS + 2 个小分片 preload
  assert.doesNotMatch(html, /霞鹜文楷Screen\.woff2/);
  assert.match(html, /\/fonts\/lxgw-screen\/result\.css/);

  // 关键脚本均已 defer
  assert.match(html, /<script[^>]*defer[^>]*src=["']\/js\/utils\.js/i);
  assert.match(html, /<script[^>]*defer[^>]*src=["']\/js\/main\.js/i);
  assert.match(html, /<script[^>]*defer[^>]*src=["'][^"']*pjax\.min\.js/i);
  assert.match(html, /<script[^>]*defer[^>]*src=["']\/js\/aside-calendar\.js/i);

  // postcss+cssnano 压缩后的 site-inject.css 体积缩小且完整保留 @container 与 .a-sect
  const minSiteCss = fs.readFileSync(path.join(ROOT, 'public/css/site-inject.css'), 'utf8');
  const srcSiteCss = read('source/css/site-inject.css');
  assert.ok(minSiteCss.length < srcSiteCss.length * 0.72, `site-inject.css 应被显著压缩: ${minSiteCss.length} vs ${srcSiteCss.length}`);
  assert.match(minSiteCss, /@container\s*\(/, '压缩后必须完整保留 @container 容器查询');
  assert.match(minSiteCss, /\.card-announcement\s+\.a-sect|\.a-sect/, '压缩后不得吞掉 @container 之后的 .a-sect 规则');

  const minTwikooCss = fs.readFileSync(path.join(ROOT, 'public/css/twikoo.css'), 'utf8');
  const srcTwikooCss = read('source/css/twikoo.css');
  assert.ok(minTwikooCss.length < srcTwikooCss.length * 0.75, `twikoo.css 应被显著压缩: ${minTwikooCss.length} vs ${srcTwikooCss.length}`);

  // public/fonts/lxgw-screen/result.css 与 public/vercel.json 均已就位
  assert.ok(fs.existsSync(path.join(ROOT, 'public/fonts/lxgw-screen/result.css')));
  assert.ok(fs.existsSync(path.join(ROOT, 'public/vercel.json')));
});
