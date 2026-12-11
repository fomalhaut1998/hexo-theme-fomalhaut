'use strict';
// Run: node --test tools/tests/a11y-seo-bp.test.cjs
// 2026-12-07 无障碍 / SEO / 最佳实践「完全零影响」优化回归测试
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1. A11y meta-viewport 允许双指缩放，不再禁缩放', () => {
  const headPug = read('themes/fomalhaut/layout/includes/head.pug');
  assert.match(headPug, /meta\(name="viewport" content="width=device-width, initial-scale=1\.0"\)/);
  assert.doesNotMatch(headPug, /user-scalable=no|maximum-scale=1/);

  const indexHtml = read('public/index.html');
  assert.match(indexHtml, /<meta\s+name=viewport\s+content="width=device-width,\s*initial-scale=1(?:\.0)?"|<meta\s+name="viewport"\s+content="width=device-width,\s*initial-scale=1(?:\.0)?"/i);
  assert.doesNotMatch(indexHtml, /user-scalable\s*=\s*no/i);
});

test('2. A11y color-contrast 修复页脚 .btn-xz 接入 --on-theme，且未改动 #ai-chat-btn', () => {
  const siteCss = read('source/css/site-inject.css');
  assert.match(siteCss, /#footer-wrap\s+a\.btn-xz[\s\S]*?color:\s*var\(--on-theme\)\s*!important/);
  // 明确不改动 AI 助手按钮配色
  assert.doesNotMatch(siteCss, /#ai-chat-btn/);
  const minCss = read('public/css/site-inject.css');
  assert.match(minCss, /#footer-wrap a\.btn-xz[^{]*\{[^}]*color:var\(--on-theme\)!important/);
});

test('3. A11y target-size + 性能 unsized-images：友链头像、6 枚页脚徽章、摸鱼徽章均有显式尺寸且热区 ≥24px', () => {
  const footerPug = read('themes/fomalhaut/layout/includes/footer.pug');
  // 开源仓库实际分发的 6 枚徽章（私有站的萌ICP备 / 缤纷云徽章不随仓库分发）
  const expectedBadges = [
    ['Frame-Hexo-blue.svg', '101', '20'],
    ['Theme-Fomalhaut-6513df.svg', '133', '20'],
    ['Hosted-Vercel-brightgreen.svg', '111', '20'],
    ['Analytics-51la-3db1eb.svg', '109', '20'],
    ['CDN-npmmirror.svg', '121', '20'],
    ['Source-GitHub-d021d6.svg', '113', '20'],
  ];
  for (const [name, w, h] of expectedBadges) {
    assert.ok(
      footerPug.includes(name) && new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + `["']\\s+width=['"]${w}['"]\\s+height=['"]${h}['"]`).test(footerPug),
      `footer.pug 徽章 ${name} 应带 width='${w}' height='${h}'`
    );
  }

  // .ft-img-group 8 张图都有 width='70' height='70'
  const ftImgs = footerPug.match(/img\([^)]*width='70' height='70'/g) || [];
  assert.equal(ftImgs.length, 8, 'footer.pug .ft-img-group 8 张图应均有 width=70 height=70');

  // 摸鱼徽章 footer-time.js 带 136x20
  const ftJs = read('source/js/modules/footer-time.js');
  assert.match(ftJs, /class='boardsign'\s+width='136'\s+height='20'/);

  // #ghbdages 徽章热区样式 min-height: 24px
  const siteCss = read('source/css/site-inject.css');
  assert.match(siteCss, /#ghbdages\s*>\s*a\.github-badge[\s\S]*?min-height:\s*24px/);

  // 产物检查：public/index.html 中 #ghbdages 的 6 张 img 均带 width 与 height
  const indexHtml = read('public/index.html');
  const ghMatch = indexHtml.match(/<p[^>]*id=["']?ghbdages["']?[^>]*>([\s\S]*?)<\/p>/i);
  assert.ok(ghMatch, 'public/index.html 应包含 p#ghbdages');
  const badgeImgs = ghMatch[1].match(/<img\b[^>]*>/gi) || [];
  assert.equal(badgeImgs.length, 6);
  for (const img of badgeImgs) {
    assert.match(img, /\bwidth=["']?\d+["']?/i, '徽章 img 缺 width: ' + img);
    assert.match(img, /\bheight=["']?20["']?/i, '徽章 img 缺 height=20: ' + img);
  }
});

test('4. A11y link-name：首页轮播封面链接与翻页箭头均具可读 aria-label，封面图带标题 alt', () => {
  const indexHtml = read('public/index.html');

  // 开源示例站默认关闭轮播（swiper.enable:false）且文章少、无翻页；
  // 仅在相应结构存在时校验，避免对演示配置误报。
  const imgLinks = indexHtml.match(/<a\b[^>]*\bblog-slider__img\b[^>]*>/gi) || [];
  if (imgLinks.length >= 1) {
    for (const tag of imgLinks) {
      assert.match(tag, /\baria-label=["'][^"']+["']/i, '轮播封面链接缺 aria-label: ' + tag);
      assert.doesNotMatch(tag, /\balt=/i, '<a> 不应残留无效 alt 属性: ' + tag);
    }
  }

  // 分页下一页链接带 aria-label="下一页"（存在翻页时才校验）
  const nextLink = indexHtml.match(/<a\b[^>]*\bextend next\b[^>]*>/i);
  if (nextLink) {
    assert.match(nextLink[0], /\baria-label=["']?下一页["']?/i, '分页 next 链接缺 aria-label: ' + nextLink[0]);
  }

  // 第 2 页应同时包含 上一页 和 下一页 aria-label
  const p2Path = path.join(ROOT, 'public/page/2/index.html');
  if (fs.existsSync(p2Path)) {
    const p2 = fs.readFileSync(p2Path, 'utf8');
    const prevLink = p2.match(/<a\b[^>]*\bextend prev\b[^>]*>/i);
    assert.ok(prevLink && /\baria-label=["']?上一页["']?/i.test(prevLink[0]), '第 2 页 prev 链接缺 aria-label');
  }
});

test('5. SEO crawlable-anchors：消除 Lighthouse 报告中的不可抓取 <a>', () => {
  const indexHtml = read('public/index.html');

  // (a) 轮播内所有 blog-slider__img / title / button 均为标准 href="/posts/..."（存在轮播时才校验）
  const sliderLinks = indexHtml.match(/<a\b[^>]*\bblog-slider__(?:img|title|button)\b[^>]*>/gi) || [];
  if (sliderLinks.length >= 3) {
    for (const tag of sliderLinks) {
      assert.match(tag, /\bhref=["']?\/posts\/[^"'\s>]+/i, '轮播链接应为标准 /posts/... 路径: ' + tag);
      assert.doesNotMatch(tag, /javascript:void/i, '轮播链接不应残留 javascript:void: ' + tag);
      assert.doesNotMatch(tag, /pjax\.loadUrl/i, '轮播链接不应残留内联 onclick=pjax.loadUrl: ' + tag);
    }
  }

  // (b) 下拉菜单父项不再使用 <a>，改为 <span class="site-page group ..." role="button" tabindex="0">
  assert.doesNotMatch(indexHtml, /<a\b[^>]*\bsite-page group\b[^>]*>/i, '下拉菜单父项不应再是 <a>');
  const groupSpans = indexHtml.match(/<span\b[^>]*\bsite-page group\b[^>]*>/gi) || [];
  assert.equal(groupSpans.length, 8, '顶栏 + 侧边抽屉共 8 个下拉父项应为 <span role="button">');

  // (c) 顶栏搜索与菜单切换改为原生 <button>
  assert.doesNotMatch(indexHtml, /<div id=["']?search-button["']?><a\b/i, '#search-button 内不应再是 <a>');
  assert.match(indexHtml, /<div id=["']?search-button["']?><button\b[^>]*class=["'][^"']*\bsearch\b/i);
  assert.doesNotMatch(indexHtml, /<div id=["']?toggle-menu["']?><a\b/i, '#toggle-menu 内不应再是 <a>');
  assert.match(indexHtml, /<div id=["']?toggle-menu["']?><button\b[^>]*class=["']?toggle-menu-btn["']?/i);

  // (d) 侧栏标题装饰图标不再是空 <a>
  assert.doesNotMatch(indexHtml, /class=["']?item-headline["']?><a\b/i, '侧栏 .item-headline 不应再包含装饰性 <a>');

  // (e) 页脚「广告位招租」不再是 a(href="javascript:void(0)")
  assert.doesNotMatch(indexHtml, /<a\b[^>]*title=["']?广告位招租["']?/i, '广告位招租不应再是 <a>');
  const adSpans = indexHtml.match(/<span\b[^>]*class=["']?ft-ad-slot["']?[^>]*title=["']?广告位招租["']?/gi) || [];
  assert.equal(adSpans.length, 4, 'footer.pug 应渲染 4 个 span.ft-ad-slot（开源演示位；ft-ad-extra.js 运行时再克隆 1 个）');

  // (f) 右下角夜间模式切换改为 <button class="icon-V hidden">
  assert.doesNotMatch(indexHtml, /<a\b[^>]*class=["'][^"']*\bicon-V\b/i, 'rightside 夜间模式不应再是 <a>');
  assert.match(indexHtml, /<button\b[^>]*class=["'][^"']*\bicon-V\b[^>]*type=["']?button["']?|<button\b[^>]*type=["']?button["']?[^>]*class=["'][^"']*\bicon-V\b/i);

  // (g) 全局检查：首页不再出现任何 javascript:void(0) 链接
  assert.doesNotMatch(indexHtml, /href=["']?javascript:void\(0\)/i, '首页不应残留任何 href="javascript:void(0)"');
});

test('6. 运行时脚本回归：ft-ad-extra.js 正常克隆 span.ft-ad-slot，swiper-lazyload-fix 兼容克隆滑块 PJAX', () => {
  // VM 模拟 ft-ad-extra.js 在新 DOM 结构下正常运行
  const src = read('source/js/inject/ft-ad-extra.js');
  let appended = null;
  let marked = null;
  const fakeAdParent = {
    cloneNode(deep) {
      assert.equal(deep, true);
      return { cloned: true };
    },
  };
  const fakeAdSpan = { parentNode: fakeAdParent };
  const fakeGroup = {
    getAttribute() { return null; },
    setAttribute(k, v) { if (k === 'data-ad-extra') marked = v; },
    querySelectorAll(sel) {
      assert.equal(sel, '.img-group-item > [title="广告位招租"]');
      return [fakeAdSpan, fakeAdSpan];
    },
    appendChild(node) { appended = node; },
  };
  vm.runInNewContext(src, {
    document: {
      readyState: 'complete',
      querySelector(sel) { return sel === '.ft-img-group' ? fakeGroup : null; },
      addEventListener() {},
    },
    window: { addEventListener() {} },
  });
  assert.deepEqual(appended, { cloned: true }, 'ft-ad-extra.js 应成功克隆最后一个广告位');
  assert.equal(marked, '1', 'ft-ad-extra.js 应写入 data-ad-extra="1" 防重复');

  // swiper-lazyload-fix.js 对克隆滑块补 pjax.refresh
  const swFix = read('scripts/swiper-lazyload-fix.js');
  assert.match(swFix, /window\.pjax\.refresh\(c\)/);

  // mobile-drawer.css 匹配 span.site-page.group 而不仅限 a.site-page
  const drawerCss = read('source/css/mobile-drawer.css');
  assert.doesNotMatch(drawerCss, />\s*a\.site-page\b/, 'mobile-drawer.css 不应只限定 a.site-page');
  assert.match(drawerCss, />\s*\.site-page\.group:not\(\.hide\)\s*\+\s*\.menus_item_child/);
});

test('7. Best Practices 安全响应头已配置在 vercel.json，且原有缓存头与 51.la 统计未受影响', () => {
  const cfg = JSON.parse(read('vercel.json'));
  assert.ok(Array.isArray(cfg.headers));
  const globalRule = cfg.headers.find((h) => h.source === '/(.*)');
  assert.ok(globalRule, 'vercel.json 应存在 /(.*) 全局响应头规则');
  const map = Object.fromEntries(globalRule.headers.map((h) => [h.key, h.value]));
  assert.equal(map['X-Frame-Options'], 'SAMEORIGIN');
  assert.equal(map['X-Content-Type-Options'], 'nosniff');
  assert.equal(map['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(map['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
  assert.match(map['Strict-Transport-Security'], /max-age=31536000/);

  // 确认原有字体缓存规则保留
  assert.ok(cfg.headers.some((h) => h.source.includes('/fonts/lxgw-screen/')), '原有字体缓存头应完整保留');

  // 确认未改动 51.la 统计
  const indexHtml = read('public/index.html');
  assert.match(indexHtml, /51\.la/, '51.la 统计应按用户要求完整保留');
});
