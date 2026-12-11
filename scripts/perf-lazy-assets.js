/* global hexo */
/**
 * perf-lazy-assets.js —— 构建期 HTML 优化（不动 node_modules 插件源码）
 * ---------------------------------------------------------------------------
 * 1. 给 hexo-butterfly-tag-plugins-plus 注入在 <head> 里的同步外部脚本
 *    carousel-touch.js 补上 defer，防止第三方 CDN 抖动阻塞首屏解析。
 * 2. 将 hexo-filter-gitcalendar 在全站每页注入的 <script data-pjax src="/js/gitcalendar.js">
 *    改为按需懒加载：只有当前页（或 PJAX 切入的 /site/census/）存在 #gitZone 时才加载
 *    gitcalendar.js 并执行 GitCalendarInit，首页和文章页零额外请求。
 * 3. 将 <head> 里 3 个必须首帧前同步执行的极小启动脚本（beauty-boot.js / daynight-boot.js /
 *    typewriter.js，合计 ~5 KB）构建期内联进 HTML，执行时机与原样完全一致但消除 3 次
 *    渲染阻塞网络往返（源文件与 _config.fomalhaut.yml 写法保持不变，便于维护与测试）。
 * 4. 无障碍与 SEO 增强（同样不动 node_modules 插件源码）：
 *    - 将 hexo-butterfly-swiper 生成的 onclick="pjax.loadUrl(...)" + href="javascript:void(0);"
 *      改写为标准可抓取的 href="/posts/..."（移除无效 alt="" 与内联 onclick，PJAX 自动接管），
 *      并给无文本的封面链接 a.blog-slider__img 与内部 <img> 补齐 aria-label / alt（文章标题）；
 *    - 给翻页箭头 a.extend.prev / a.extend.next 补齐 aria-label="上一页" / "下一页"。
 */
'use strict';

const fs = require('fs');
const path = require('path');

function escapeHtmlAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeSwiperHref(raw) {
  const url = String(raw || '').trim();
  if (!url) return '/';
  if (/^(?:https?:)?\/\//i.test(url) || url.startsWith('/')) return url;
  return '/' + url;
}

function fixSwiperSlide(slideHtml) {
  // 提取该滑块文章标题用于无障碍名称（aria-label / img alt）
  const titleMatch = slideHtml.match(/<a\b[^>]*\bclass=["'][^"']*\bblog-slider__title\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
  const rawTitle = titleMatch
    ? titleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    : '';
  const safeTitle = rawTitle ? escapeHtmlAttr(rawTitle) : '';

  // 1) 改写滑块内 3 个 pjax.loadUrl 伪链接（blog-slider__img / title / button）为真实 href
  let out = slideHtml.replace(/<a\b([^>]*)>/gi, function (full, attrs) {
    if (!/\bblog-slider__(?:img|title|button)\b/i.test(attrs)) return full;
    const urlMatch = attrs.match(/\bonclick=["'][^"']*pjax\.loadUrl\(\s*(?:&quot;|&#39;|\\?["'])([^"'&\\)]+)(?:&quot;|&#39;|\\?["'])\s*\)[^"']*["']/i);
    let next = attrs;
    if (urlMatch) {
      const href = escapeHtmlAttr(normalizeSwiperHref(urlMatch[1]));
      next = next
        .replace(/\s*\bonclick=["'][^"']*["']/gi, '')
        .replace(/\s*\bhref=["']javascript:void\(0\);?["']/gi, '');
      next = ' href="' + href + '"' + next;
    }
    // 移除 <a> 上无效的 alt=""
    next = next.replace(/\s*\balt=["'][^"']*["']/gi, '');
    // 给仅含图片的封面链接补 aria-label
    if (/\bblog-slider__img\b/i.test(next) && safeTitle && !/\baria-label=/i.test(next)) {
      next += ' aria-label="' + safeTitle + '"';
    }
    return '<a' + next + '>';
  });

  // 2) 给封面图补上有意义的 alt
  if (safeTitle) {
    out = out.replace(
      /(<a\b[^>]*\bblog-slider__img\b[^>]*>\s*<img\b[^>]*?)\balt=["']["']/i,
      '$1alt="' + safeTitle + '"'
    );
  }
  return out;
}

const INLINE_HEAD_SCRIPTS = [
  { key: 'beauty-boot', re: /<script(?![^>]*\b(?:defer|async)\b)[^>]*\bsrc=["']\/js\/inject\/beauty-boot\.js(?:\?[^"']*)?["'][^>]*><\/script>/gi, file: 'source/js/inject/beauty-boot.js' },
  { key: 'daynight-boot', re: /<script(?![^>]*\b(?:defer|async)\b)[^>]*\bsrc=["']\/js\/inject\/daynight-boot\.js(?:\?[^"']*)?["'][^>]*><\/script>/gi, file: 'source/js/inject/daynight-boot.js' },
  { key: 'typewriter', re: /<script(?![^>]*\b(?:defer|async)\b)[^>]*\bsrc=["']\/js\/inject\/typewriter\.js(?:\?[^"']*)?["'][^>]*><\/script>/gi, file: 'source/js/inject/typewriter.js' }
];

const inlineCache = new Map();
function readInlineScript(relPath) {
  const base = hexo.base_dir || process.cwd();
  const abs = path.join(base, relPath);
  try {
    const stat = fs.statSync(abs);
    const hit = inlineCache.get(abs);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.code;
    const raw = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
    const safe = raw.replace(/<\/script/gi, '<\\/script');
    inlineCache.set(abs, { mtimeMs: stat.mtimeMs, code: safe });
    return safe;
  } catch (e) {
    return null;
  }
}

hexo.extend.filter.register('after_render:html', function (html) {
  if (typeof html !== 'string') return html;

  // 1) carousel-touch.js 补 defer（仅改不带 defer/async 的同步引入）
  html = html.replace(
    /<script(?![^>]*\b(?:defer|async)\b)([^>]*\bsrc=["'][^"']*carousel-touch\.js["'][^>]*)><\/script>/gi,
    '<script defer$1></script>'
  );

  // 2) gitcalendar.js 按需加载（移除全局同步加载，改在调用 GitCalendarInit 前按需注入）
  const gcTagRe = /<script\b[^>]*\bsrc=["']([^"']*\/gitcalendar\.js(?:\?[^"']*)?)["'][^>]*><\/script>/i;
  const gcMatch = html.match(gcTagRe);
  if (gcMatch) {
    const gcSrc = gcMatch[1];
    html = html.replace(gcTagRe, '');
    html = html.replace(
      /GitCalendarInit\s*\(([^)]+)\)/g,
      function (full, args) {
        return ';(function(){function run(){if(typeof GitCalendarInit==="function")GitCalendarInit(' + args + ');}' +
          'if(typeof GitCalendarInit==="function"){run();return;}' +
          'var s=document.querySelector("script[data-gc-lazy]");' +
          'if(s){s.addEventListener("load",run,{once:true});return;}' +
          's=document.createElement("script");s.dataset.gcLazy="1";s.src=' + JSON.stringify(gcSrc) + ';s.addEventListener("load",run,{once:true});document.body.appendChild(s);})();';
      }
    );
  }

  // 3) 内联 3 个极小 <head> 同步启动脚本，省去 3 次渲染阻塞 RTT
  for (let i = 0; i < INLINE_HEAD_SCRIPTS.length; i++) {
    const item = INLINE_HEAD_SCRIPTS[i];
    const code = readInlineScript(item.file);
    if (!code) continue;
    html = html.replace(item.re, function () {
      return '<script data-inline="' + item.key + '">' + code + '</script>';
    });
  }

  // 4) 首页轮播滑块链接可抓取化 + 封面链接无障碍名称
  if (html.indexOf('blog-slider__item') !== -1) {
    html = html.replace(
      /<div\b[^>]*\bblog-slider__item\b[^>]*>[\s\S]*?<a\b[^>]*\bblog-slider__button\b[^>]*>[\s\S]*?<\/a>\s*<\/div>\s*<\/div>/gi,
      fixSwiperSlide
    );
  }

  // 5) 分页上下页纯图标链接补 aria-label
  if (html.indexOf('extend next') !== -1 || html.indexOf('extend prev') !== -1) {
    html = html.replace(/<a\b([^>]*\bclass=["'][^"']*\bextend\s+(prev|next)\b[^"']*["'][^>]*)>/gi, function (full, attrs, dir) {
      if (/\baria-label=/i.test(attrs)) return full;
      const label = dir.toLowerCase() === 'prev' ? '上一页' : '下一页';
      return '<a' + attrs + ' aria-label="' + label + '">';
    });
  }

  return html;
}, 95);
