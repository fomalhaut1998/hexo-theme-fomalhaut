/* ============================================================================
 * modules/footer-time.js —— 页脚计时器
 * ----------------------------------------------------------------------------
 * 本文件由 source/js/fomal.js 拆出（2026-10-03 屎山重构）。
 * 【重要】这里故意不套 IIFE：主题 pug 模板里有大量内联 onclick="xxx()"，
 *        以及别的脚本会直接调全局函数，所以本文件里的声明必须留在全局作用域。
 * ----------------------------------------------------------------------------
 * 包含的模块（括号内为拆分前在 fomal.js 里的行号）：
 *   · 页脚计时器（计时主体）（1650-1693）—— createtime()：每秒刷新页脚那行文字，含中国标准时间、休息日倒计时、旅行者1号距离
 * ----------------------------------------------------------------------------
 * 页脚那行"现在是 …，距离下次休息还有 …，旅行者1号离我们 … 公里"。依赖 data/voyager1.js 和 data/holidays.js。
 * 加载方式：_config.fomalhaut.yml 的 inject.bottom 列表里以 <script defer> 引用。
 * ----------------------------------------------------------------------------
 * 【本文件目录】共 2 个顶层声明（行号可能随后续编辑漂移，找不到就 Ctrl+F 搜函数名）
 *     23  now
 *     24  createtime()
 * ========================================================================== */

/* ------------------------------ 页脚计时器（计时主体） ------------------------------ */
/* 原 fomal.js 1650-1693 行，原样搬运，未改逻辑 */
var now = new Date();
var __wbLastRest = null;
function createtime() {
  if (document.hidden) return;
  var board = document.getElementById("workboard");
  if (!board) return;
  // 每次基于真实时钟计算，切后台回来不漂移
  now = new Date();
  var vgd = vgDist(now.getTime());       // 几何距离（千米）
  var dis = vgFmt(vgd);                  // 千分位格式
  var unit = (vgd / vgAU).toFixed(6);    // 天文单位（1 AU = 149597870.7 km）
  var lt = vgLight(vgd);                 // 信号单程光行时
  // 网站诞生时间
  var grt = new Date("08/09/2022 00:00:00");
  var years = now.getFullYear() - grt.getFullYear(),
    anniv = new Date(grt.getTime());
  anniv.setFullYear(grt.getFullYear() + years);
  if (anniv.getTime() > now.getTime()) {
    years--;
    anniv.setFullYear(grt.getFullYear() + years);
  }
  var ynum = years,
    rest = now.getTime() - anniv.getTime();
  var dnum = Math.floor(rest / 86400000),
    hnum = Math.floor(rest / 3600000) % 24;
  1 == String(hnum).length && (hnum = "0" + hnum);
  var mnum = Math.floor(rest / 60000) % 60;
  1 == String(mnum).length && (mnum = "0" + mnum);
  var snum = Math.floor(rest / 1000) % 60;
  1 == String(snum).length && (snum = "0" + snum);

  var restToday = isRestDay(now);
  var runtimeEl = board.querySelector("#wb-runtime");
  var voyagerEl = board.querySelector("#wb-voyager");
  var badgeEl = board.querySelector("img.boardsign");
  // 只在首次挂载或 PJAX 换掉 DOM 后构建一次骨架，每秒仅更新纯文本节点，避免重复销毁重建 <img> 与 #heartbeat 动画
  if (!runtimeEl || !voyagerEl || !badgeEl) {
    board.innerHTML =
      "<img class='boardsign' width='136' height='20' alt='摸鱼状态'>" +
      "<br> <div style=\"font-size:13px;font-weight:bold\"><span id=\"wb-runtime\"></span> <i id=\"heartbeat\" class='fas fa-heartbeat'></i> <br> <span id=\"wb-voyager\"></span></div>";
    runtimeEl = board.querySelector("#wb-runtime");
    voyagerEl = board.querySelector("#wb-voyager");
    badgeEl = board.querySelector("img.boardsign");
    __wbLastRest = null;
  }
  if (__wbLastRest !== restToday) {
    __wbLastRest = restToday;
    badgeEl.src = restToday
      ? "/assets/badge/Fomalhaut-rest.svg"
      : "/assets/badge/Fomalhaut-work.svg";
    badgeEl.title = restToday
      ? "放假啦，光明正大地摸鱼~"
      : "上班偷偷摸鱼，别被发现~";
  }
  runtimeEl.textContent = `本站居然运行了 ${ynum} 年 ${dnum} 天 ${hnum} 小时 ${mnum} 分 ${snum} 秒`;
  voyagerEl.textContent = `旅行者 1 号当前距离地球 ${dis} 千米，约为 ${unit} 个天文单位（信号单程需 ${lt}）🚀`;

}
createtime();
setInterval(createtime, 1000);
document.addEventListener("visibilitychange", function () { if (!document.hidden) createtime(); });
document.addEventListener("pjax:complete", createtime);

/*页脚计时器 end */
