/* ============================================================================
 * source/js/inject/twikoo-owo-keep-open.js —— 评论区表情面板的两处手感修补
 * ----------------------------------------------------------------------------
 * 一、点选表情后不收起，可以连点（2026-10-25）
 *   现象：点一个表情面板就关，想连点几个得反复点 😀 重新打开。
 *   原因（读 twikoo 2.0.12 dist 确认，不是猜的）：
 *     OwO 组件的 onItemClick() 末尾固定调 this.toggle()，而 toggle() 就是
 *     classList.toggle('OwO-open')；面板显隐全靠 .OwO 上的这个类
 *     （CSS: .OwO.OwO-open .OwO-body{display:block}，否则 display:none）。
 *     「点完收起」是写死的行为，2.x 没有任何配置项能关掉。
 *   做法：在 document 的冒泡阶段挂 click 监听。事件顺序天然是
 *     目标 li → .OwO-body（Twikoo 自己的 onItemClick，插入表情 + 收面板）
 *     → … → document（本脚本），等它跑完，这里再把 .OwO-open 补回去。
 *     - 插入逻辑完全交给 Twikoo 本体，本脚本不碰 textarea，不改短码、不改光标；
 *     - 补类与收类在同一个事件循环里，浏览器还没重绘，看不到闪一下；
 *     - 「点面板外收起」是 Twikoo 指令里的 document 捕获阶段监听，只判断点击
 *       是否落在 .OwO 容器内，点面板内部本来就不触发，所以点外面照样关；
 *     - 点 😀 图标（.OwO-logo）走它自己的 toggle，本脚本不拦，照样手动开合。
 *
 * 二、手机上栏目标签单行横滑后，把当前分类滚到可见处（2026-10-25）
 *   17 个表情包在手机上如果折行会占掉 4~5 行、把表情本体挤出屏幕，所以
 *   source/css/twikoo.css 里把标签条改成了「单行 + 横向滚动」。代价是选中的
 *   分类可能落在可视区外（比如上次停在「大肥鱼-日常」，重新打开只看到「颜文字」）。
 *   这里在面板展开、切换分类后，把 .OwO-package-active 居中滚进可视区。
 *   窄屏才需要，宽屏 scrollWidth <= clientWidth 时直接返回。
 *
 * 只依赖 .OwO / .OwO-item / .OwO-packages / .OwO-package-active 这些类名
 * （面板 DOM 是 Twikoo 运行时 innerHTML 生成的）。以后升级 Twikoo 若改了类名
 * 或改了收起方式，本脚本自动变成空操作 —— 最差就是退回原生行为，不报错。
 *
 * 回滚：删掉 _config.fomalhaut.yml 里对应的那一行 <script> 即可
 *       （改前备份见 bak/20261025-owo-keep-open/before/_config.fomalhaut.yml）。
 * ========================================================================== */
(function () {
  "use strict";

  // 向上找最近的带指定 class 的祖先（不依赖 Element.closest，老内核也能跑）
  function closestByClass(node, className) {
    for (var el = node; el && el.nodeType === 1; el = el.parentNode) {
      if (el.classList && el.classList.contains(className)) return el;
    }
    return null;
  }

  function keepPanelOpen(event) {
    var target = event.target;
    if (!target || target.nodeType !== 1) return;

    // 只处理「点了某个表情格子」；点栏目标签、点滚动条、点空白都不管
    var item = closestByClass(target, "OwO-item");
    if (!item) return;

    var owo = closestByClass(item, "OwO");
    if (!owo) return;

    // Twikoo 的 onItemClick() 刚刚 toggle 掉了这个类，补回来
    if (!owo.classList.contains("OwO-open")) owo.classList.add("OwO-open");
  }

  // 把当前分类滚到标签条可视区中间；不需要横滑（宽屏）时什么都不做
  function centerActivePackage(owo) {
    var bar = owo && owo.querySelector(".OwO-packages");
    if (!bar || bar.scrollWidth <= bar.clientWidth + 1) return;

    var active = bar.querySelector(".OwO-package-active");
    if (!active) return;

    // 用 rect 相减算相对滚动容器的左偏移，不依赖 offsetParent 是谁
    var barRect = bar.getBoundingClientRect();
    var activeRect = active.getBoundingClientRect();
    var leftInScroll = activeRect.left - barRect.left + bar.scrollLeft;
    var max = bar.scrollWidth - bar.clientWidth;
    var target = leftInScroll - (bar.clientWidth - activeRect.width) / 2;
    bar.scrollLeft = Math.max(0, Math.min(target, max));
  }

  function onPanelClick(event) {
    var target = event.target;
    if (!target || target.nodeType !== 1) return;

    // 展开面板 / 切换分类这两种点击之后，把选中分类滚进可视区
    var trigger = closestByClass(target, "OwO-logo") || closestByClass(target, "OwO-packages");
    if (!trigger) return;

    var owo = closestByClass(trigger, "OwO");
    if (!owo) return;

    // 等 Twikoo 自己的处理跑完（它同步改 class），下一帧再读布局
    var run = function () { centerActivePackage(owo); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  document.addEventListener("click", keepPanelOpen, false);
  document.addEventListener("click", onPanelClick, false);
})();
