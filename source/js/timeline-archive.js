/* ======================================================================
 * timeline-archive.js —— 「旧时光」(/site/time/) 时间轴改版（行为层）
 * ----------------------------------------------------------------------
 * 外观在 /css/timeline-archive.css，两边都只认一个开关：timeline 上的
 * .tl-ready 类（本文件加）。不改主题源码：只读主题渲染好的 DOM，再插
 * 入自己的包装节点。
 *
 * 改版做五件事（都在浏览器里完成，markdown 源文件保持标准 timeline 写法）：
 *   1) .timeline-item.headline（"小站建设进程"）改造成头部：小标签 +
 *      标题 + 时间跨度统计（起止 / 历时 / 更新天数 / 记录条数 / 年份数）
 *      + 年份筛选胶囊（「全部」+ 各年份；年份胶囊底部细条＝该年条数占比）
 *      + 顶部紧凑分页状态条；
 *   2) 每个 .timeline-item 的日期 <p>2026-10-03</p> 拆成
 *      <span class="tl-y">2026</span><span class="tl-md">10-03</span>，
 *      并给条目挂 id="tl-YYYY-MM-DD"；
 *   3) 按当前页实际出现的年份动态放置 .tl-year 分隔器（大号年份 + 细线 +
 *      "M 条记录 · N 天"）；
 *   4) 最早一条（"诞生初期(部分记录缺失) 2022-08-09 ~ 2022-08-30"）不是
 *      规整日期：日期轨只放年份与起始月日，整段标题挪到卡片内侧；
 *   5) 前端均衡分页（2026-12-06 新增）：单页按「最多 15 天 + 估算内容高度
 *      上限」均衡切分，避免 2026 长卡片堆成超长一页，也避免 2022/2023 短卡片
 *      碎成太多页；顶部状态条 + 底部页码条双向翻页；URL hash（#page=N /
 *      #year=YYYY&page=N / #tl-year-YYYY / #tl-YYYY-MM-DD）支持刷新保持与
 *      直达深链，且写入 hash 时绕开 pace.js 的 replaceState 补丁避免闪烁。
 *
 * 两套计数别混（2026-10-08 修：原来头部把「日期卡数」直接写成了「记录条数」）：
 *   days  = .timeline-item 的个数 = 记下一次更新的日子；2022-08-09 那条其实
 *           是一段区间（标题里已注明「部分记录缺失」），也按 1 天算。
 *   items = 日期卡正文里 markdown 列表的条目数，这才是真正写下的「条记录」。
 *   span  = minD 与 maxD 的日期差（天）；跟出来的「约 X 年 Y 个月」＝天数 ÷ 30.4375
 *           四舍五入到月，只求体感，别当精确历法看。
 *
 * 生效范围（双保险，两道都过才动手）：
 *   a. #article-container 只包着这一条 .timeline —— 全站只有 /site/time/
 *      这一页符合（示例文章里那 3 条 timeline 所在的文章还有别的内容）；
 *   b. 条目数 ≥ 8 且跨年份 ≥ 2。
 * 触发时机：首屏 + pjax 换页（pjax:complete / pjax:success / pjax:end）。
 * 幂等：靠 timeline 上的 data-tl-archive 标记，重复调用直接返回；全局监听
 * 只挂一次并通过 activeState 指向当前页实例，PJAX 往返零泄漏。
 * 回滚：删掉 _config.fomalhaut.yml 里引本文件的 <script> 一行即可。
 * ====================================================================== */
(function () {
  'use strict'

  var MIN_ITEMS = 8
  var MAX_DAYS_PER_PAGE = 15
  var MIN_DAYS_PER_PAGE = 2
  var MAX_PAGE_WEIGHT = 4500

  // 当前挂在文档里的旧时光状态（PJAX 换页后会替换为新实例，全局监听器只绑一次）
  var activeState = null
  var globalBound = false
  var railTimer = null

  function pad2(n) {
    n = String(n)
    return n.length < 2 ? '0' + n : n
  }

  // 把条目的日期文字解析成 { year, md, date, annotated }；完全不是日期就返回 null 系列。
  // annotated = 匹配到日期，但标题里还带别的字（"诞生初期(部分记录缺失) 2022-08-09 ~ 2022-08-30"）：
  // 这种条目日期轨照给，但原文必须留在卡片里，不能像纯日期那样被清掉。
  function parseTitle(raw) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw)
    if (m) {
      return { year: m[1], md: pad2(m[2]) + '-' + pad2(m[3]), date: m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]), annotated: false }
    }
    var m2 = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw)
    if (m2) {
      return { year: m2[1], md: pad2(m2[2]) + '-' + pad2(m2[3]), date: m2[1] + '-' + pad2(m2[2]) + '-' + pad2(m2[3]), annotated: true }
    }
    return { year: null, md: null, date: null, annotated: false }
  }

  function span(cls, text) {
    var el = document.createElement('span')
    el.className = cls
    el.textContent = text
    return el
  }

  // 一条日期卡里的「正文条目」数：卡片正文 markdown 列表的 <li>。
  // 结构意外（没有列表 / 不是列表）就退回 0，宁可少数不瞎猜。
  function countEntries(el) {
    var content = el.querySelector('.timeline-item-content')
    if (!content) return 0
    var top = content.querySelectorAll(':scope > ol > li, :scope > ul > li')
    if (top.length) return top.length
    return content.querySelectorAll('li').length
  }

  function countChars(el) {
    var content = el.querySelector('.timeline-item-content')
    if (!content) return 0
    return String(content.textContent || '').replace(/\s+/g, ' ').trim().length
  }

  // 估算单张卡片的视觉权重（零布局读取，跨桌面/手机完全确定，保证 #page=N 指向同一批记录）
  function rowWeight(row) {
    var cnt = row.cnt || 0
    var chars = row.chars || 0
    return 68 + cnt * 14 + Math.ceil(chars / 42) * 27
  }

  // 均衡分页：每页最多 MAX_DAYS_PER_PAGE 天，且在达到至少 MIN_DAYS_PER_PAGE 天后
  // 若追加下一天会超过 MAX_PAGE_WEIGHT 则翻到下一页。
  function paginateRows(list) {
    var pages = []
    if (!list || !list.length) return pages
    var cur = []
    var w = 0
    for (var i = 0; i < list.length; i++) {
      var r = list[i]
      var rw = rowWeight(r)
      if (cur.length > 0 && (cur.length >= MAX_DAYS_PER_PAGE || (w + rw > MAX_PAGE_WEIGHT && cur.length >= MIN_DAYS_PER_PAGE))) {
        pages.push(cur)
        cur = []
        w = 0
      }
      cur.push(r)
      w += rw
    }
    if (cur.length) pages.push(cur)
    // 末页若只剩极短的 1 天且前一页有余量，并回前一页，避免出现单条孤儿尾页
    if (pages.length >= 2) {
      var last = pages[pages.length - 1]
      var prev = pages[pages.length - 2]
      if (last.length === 1 && prev.length < MAX_DAYS_PER_PAGE + 2 && rowWeight(last[0]) < MAX_PAGE_WEIGHT * 0.45) {
        prev.push(last[0])
        pages.pop()
      }
    }
    return pages
  }

  // 生成页码序列（最多 7 槽：首尾 + 当前页左右各 1 页 + 省略号），桌面与 390px 窄屏均单行不挤
  function buildPageNumbers(current, total) {
    var out = []
    if (total <= 7) {
      for (var i = 1; i <= total; i++) out.push(i)
      return out
    }
    out.push(1)
    var left = Math.max(2, current - 1)
    var right = Math.min(total - 1, current + 1)
    if (current <= 3) {
      left = 2
      right = 4
    } else if (current >= total - 2) {
      left = total - 3
      right = total - 1
    }
    if (left > 2) out.push('ellipsis')
    for (var p = left; p <= right; p++) out.push(p)
    if (right < total - 1) out.push('ellipsis')
    out.push(total)
    return out
  }

  // 写入 hash 时临时关掉 pace.js 的 restartOnPushState，避免翻页/切年份时顶栏闪出「加载中」
  function setHashSilent(hash) {
    if (!window.history || !history.replaceState) return
    var P = window.Pace
    var old
    if (P && P.options) {
      old = P.options.restartOnPushState
      P.options.restartOnPushState = false
    }
    try {
      if (hash) {
        history.replaceState(null, '', hash)
      } else {
        history.replaceState(null, '', (window.location.pathname || '') + (window.location.search || ''))
      }
    } catch (err) {}
    if (P && P.options && old !== undefined) {
      P.options.restartOnPushState = old
    }
  }

  function formatHash(year, page) {
    var hasYear = year && year !== 'all'
    if (!hasYear && page <= 1) return ''
    if (!hasYear) return '#page=' + page
    if (page <= 1) return '#year=' + year
    return '#year=' + year + '&page=' + page
  }

  function parseHash(rawHash, validYears) {
    var h = String(rawHash || '').replace(/^#/, '').trim()
    if (!h) return { kind: 'state', year: 'all', page: 1 }

    // 兼容旧版年份锚点：#tl-year-2023
    var ym = /^tl-year-(\d{4})$/.exec(h)
    if (ym && validYears.indexOf(ym[1]) >= 0) {
      return { kind: 'state', year: ym[1], page: 1 }
    }

    // 兼容具体日期锚点：#tl-2026-10-11
    if (h.indexOf('tl-') === 0) {
      return { kind: 'anchor', id: h }
    }

    // 分页 / 年份筛选状态：#page=2 / #year=2023 / #year=2023&page=2
    var year = 'all'
    var page = 1
    var matched = false
    var parts = h.split('&')
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=')
      if (kv.length !== 2) continue
      var k = kv[0].trim()
      var v = kv[1].trim()
      if (k === 'year' && validYears.indexOf(v) >= 0) {
        year = v
        matched = true
      } else if (k === 'page') {
        var n = parseInt(v, 10)
        if (!isNaN(n) && n >= 1) {
          page = n
          matched = true
        }
      }
    }
    if (matched) return { kind: 'state', year: year, page: page }
    return { kind: 'state', year: 'all', page: 1 }
  }

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch (err) {
      return false
    }
  }

  function scrollToElement(el) {
    if (!el || !el.getBoundingClientRect) return
    var top = el.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop || 0) - 76
    if (top < 0) top = 0
    if (prefersReducedMotion()) {
      window.scrollTo(0, top)
      return
    }
    try {
      window.scrollTo({ top: top, behavior: 'smooth' })
    } catch (err) {
      window.scrollTo(0, top)
    }
  }

  function createPagerBtn(label, opts) {
    var btn = document.createElement('button')
    btn.type = 'button'
    btn.className = opts.cls || 'tl-page-btn'
    btn.textContent = label
    if (opts.page != null) btn.setAttribute('data-tl-page', String(opts.page))
    if (opts.scroll) btn.setAttribute('data-tl-scroll', opts.scroll)
    if (opts.ariaLabel) btn.setAttribute('aria-label', opts.ariaLabel)
    if (opts.current) btn.setAttribute('aria-current', 'page')
    if (opts.disabled) btn.disabled = true
    return btn
  }

  function bindGlobalListeners() {
    if (globalBound) return
    globalBound = true

    window.addEventListener('load', function () {
      if (activeState) activeState.setRail()
    })

    window.addEventListener('resize', function () {
      if (railTimer) clearTimeout(railTimer)
      railTimer = setTimeout(function () {
        if (activeState) activeState.setRail()
      }, 200)
    }, { passive: true })

    window.addEventListener('hashchange', function () {
      if (activeState && document.contains(activeState.tl)) {
        activeState.applyHash(window.location.hash, false)
      }
    })
  }

  function build() {
    var container = document.getElementById('article-container')
    if (!container) return

    // 守卫 a：正文容器里只有这一条 timeline
    var kids = container.children
    if (kids.length !== 1 || !kids[0] || kids[0].className.indexOf('timeline') < 0) return
    var tl = kids[0]
    if (tl.getAttribute('data-tl-archive') === '1') return

    // 拆 headline 与普通条目
    var all = tl.querySelectorAll(':scope > .timeline-item')
    var head = null
    var items = []
    for (var i = 0; i < all.length; i++) {
      if (all[i].className.indexOf('headline') >= 0) {
        if (!head) head = all[i]
      } else {
        items.push(all[i])
      }
    }
    // 守卫 b：长档案页才改（示例文章里的 timeline 只有几条）
    if (items.length < MIN_ITEMS) return

    // 逐条解析
    var rows = []
    for (var j = 0; j < items.length; j++) {
      var el = items[j]
      var p = el.querySelector('.timeline-item-title .item-circle > p') || el.querySelector('.timeline-item-title p')
      var raw = p ? String(p.textContent || '').replace(/\s+/g, ' ').trim() : ''
      var info = parseTitle(raw)
      rows.push({
        el: el,
        p: p,
        raw: raw,
        year: info.year,
        md: info.md,
        date: info.date,
        annotated: info.annotated,
        cnt: countEntries(el),
        chars: countChars(el)
      })
    }

    // 按出现顺序（新 → 旧）分组年份
    var order = []
    var byYear = {}
    for (var k = 0; k < rows.length; k++) {
      var y = rows[k].year
      if (!y) continue
      if (!byYear[y]) { byYear[y] = []; order.push(y) }
      byYear[y].push(rows[k])
    }
    if (order.length < 2) return

    // days 与 items 分开算：年份分隔器与年份胶囊两个数都要用
    var totalItems = 0
    for (var t = 0; t < rows.length; t++) totalItems += rows[t].cnt
    var itemsByYear = {}
    for (var yy in byYear) {
      if (!Object.prototype.hasOwnProperty.call(byYear, yy)) continue
      var sum = 0
      for (var q = 0; q < byYear[yy].length; q++) sum += byYear[yy][q].cnt
      itemsByYear[yy] = sum
    }

    var dates = []
    for (var d = 0; d < rows.length; d++) if (rows[d].date) dates.push(rows[d].date)
    dates.sort()
    var minD = dates[0] || ''
    var maxD = dates[dates.length - 1] || ''

    // 相距多少天（日期差，不是首尾各算一天的口径）+ 给人看的「约 X 年 Y 个月」
    var spanDays = 0
    if (minD && maxD) {
      var t0 = Date.parse(minD + 'T00:00:00')
      var t1 = Date.parse(maxD + 'T00:00:00')
      if (!isNaN(t0) && !isNaN(t1) && t1 > t0) spanDays = Math.round((t1 - t0) / 86400000)
    }
    var spanHuman = ''
    if (spanDays > 0) {
      var spanMons = Math.round(spanDays / 30.4375)
      var spanY = Math.floor(spanMons / 12)
      var spanM = spanMons % 12
      spanHuman = spanY > 0 ? spanY + ' 年' + (spanM > 0 ? ' ' + spanM + ' 个月' : '') : spanM + ' 个月'
    }

    // 1) 条目本身：类名 / id / 日期拆分
    for (var n = 0; n < rows.length; n++) {
      var r = rows[n]
      r.el.className += ' tl-item'
      if (r.date) {
        var id = 'tl-' + r.date
        if (document.getElementById(id)) id = id + '-' + n
        r.el.id = id
        r.id = id
      }
      // 没有日期、或标题里除日期外还有说明文字的，都走“里程碑”样式
      if (!r.date || r.annotated) r.el.className += ' tl-item--mile'
      if (r.p && r.year) {
        r.p.textContent = ''
        r.p.appendChild(span('tl-y', r.year))
        r.p.appendChild(span('tl-md', r.md))
      }
      // 说明文字不能丢：整段原文搬到卡片顶部（日期轨只有一列，放不下）
      if (r.annotated && r.raw) {
        var content = r.el.querySelector('.timeline-item-content')
        if (content) {
          var note = document.createElement('p')
          note.className = 'tl-mile-title'
          note.textContent = r.raw
          content.insertBefore(note, content.firstChild)
        }
      }
    }
    rows[0].el.className += ' tl-item--latest'

    // 2) 年份分隔器（每年一个节点，翻页时动态挪到该年在当前页的首条之前，未出现的年份隐藏）
    var yearDivs = {}
    for (var g = 0; g < order.length; g++) {
      var yr = order[g]
      var div = document.createElement('div')
      div.className = 'tl-year' + (g === 0 ? ' tl-year--now' : '')
      div.id = 'tl-year-' + yr
      var num = document.createElement('span')
      num.className = 'tl-year-num'
      num.textContent = yr
      var line = document.createElement('span')
      line.className = 'tl-year-line'
      line.appendChild(document.createElement('i'))
      var label = document.createElement('em')
      label.textContent = itemsByYear[yr] + ' 条记录 · ' + byYear[yr].length + ' 天'
      line.appendChild(label)
      div.appendChild(num)
      div.appendChild(line)
      tl.insertBefore(div, byYear[yr][0].el)
      yearDivs[yr] = div
    }

    // 3) 头部（含年份筛选胶囊 + 顶部紧凑翻页条）
    var chipButtons = []
    var topBar = null
    var topInfo = null
    var topNav = null

    if (head) {
      var titleText = ''
      var hp = head.querySelector('.item-circle > p') || head.querySelector('p')
      if (hp) titleText = String(hp.textContent || '').trim()
      while (head.firstChild) head.removeChild(head.firstChild)

      var hero = document.createElement('div')
      hero.className = 'tl-head'

      var kicker = document.createElement('p')
      kicker.className = 'tl-head-kicker'
      kicker.textContent = 'SITE CHANGELOG'

      var title = document.createElement('div')
      title.className = 'tl-head-title'
      title.textContent = titleText || '小站建设进程'

      var sub = document.createElement('p')
      sub.className = 'tl-head-sub'
      // 各就各位：起止 / 历时（天数 + 约数年月）/ 更新天数（日期卡数）/ 记录条数（正文条目数）+ 年份数
      sub.innerHTML = '从 <b>' + minD + '</b> 记到 <b>' + maxD + '</b>　·　' +
        (spanHuman ? '历时 <b>' + spanDays + '</b> 天（约 <b>' + spanHuman + '</b>）　·　' : '') +
        '更新 <b>' + rows.length + '</b> 天　·　共 <b>' + totalItems + '</b> 条记录　·　横跨 <b>' + order.length + '</b> 个年份'

      var chips = document.createElement('nav')
      chips.className = 'tl-head-chips'
      chips.setAttribute('aria-label', '按年份筛选')

      // 「全部」胶囊
      var allBtn = document.createElement('button')
      allBtn.type = 'button'
      allBtn.className = 'tl-chip tl-chip--all tl-chip--active'
      allBtn.setAttribute('data-tl-year', 'all')
      allBtn.setAttribute('aria-pressed', 'true')
      allBtn.title = '查看全部 ' + order.length + ' 个年份 · 更新 ' + rows.length + ' 天 · 共 ' + totalItems + ' 条记录'
      var allB = document.createElement('b')
      allB.textContent = '全部'
      var allS = document.createElement('span')
      allS.textContent = totalItems + ' 条'
      var allTrack = document.createElement('i')
      allTrack.className = 'tl-chip-track'
      allTrack.setAttribute('aria-hidden', 'true')
      var allBar = document.createElement('i')
      allBar.className = 'tl-chip-bar'
      allBar.style.width = '100%'
      allTrack.appendChild(allBar)
      allBtn.appendChild(allB)
      allBtn.appendChild(allS)
      allBtn.appendChild(allTrack)
      chips.appendChild(allBtn)
      chipButtons.push(allBtn)

      for (var c = 0; c < order.length; c++) {
        var btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'tl-chip'
        var chipYr = order[c]
        btn.setAttribute('data-tl-year', chipYr)
        btn.setAttribute('aria-pressed', 'false')
        var chipDays = byYear[chipYr].length
        var chipItems = itemsByYear[chipYr]
        // 细条的分母是全部条数
        var pct = totalItems ? Math.round(chipItems / totalItems * 1000) / 10 : 0
        var b = document.createElement('b')
        b.textContent = chipYr
        var s = document.createElement('span')
        s.textContent = chipItems + ' 条'
        var track = document.createElement('i')
        track.className = 'tl-chip-track'
        track.setAttribute('aria-hidden', 'true')
        var bar = document.createElement('i')
        bar.className = 'tl-chip-bar'
        bar.style.width = pct + '%'
        track.appendChild(bar)
        btn.title = '只看 ' + chipYr + ' 年 · 更新 ' + chipDays + ' 天 · ' + chipItems + ' 条记录（占全部 ' +
          totalItems + ' 条的 ' + Math.round(pct) + '%）'
        btn.appendChild(b)
        btn.appendChild(s)
        btn.appendChild(track)
        chips.appendChild(btn)
        chipButtons.push(btn)
      }

      topBar = document.createElement('div')
      topBar.className = 'tl-bar'
      topInfo = document.createElement('div')
      topInfo.className = 'tl-bar-info'
      topNav = document.createElement('div')
      topNav.className = 'tl-bar-nav'
      topBar.appendChild(topInfo)
      topBar.appendChild(topNav)

      hero.appendChild(kicker)
      hero.appendChild(title)
      hero.appendChild(sub)
      hero.appendChild(chips)
      hero.appendChild(topBar)
      head.appendChild(hero)
    }

    // 4) 底部完整分页条（放进 .timeline 末尾，轨道线由 setRail 截止在末条圆点处、不会穿进分页条）
    var pager = document.createElement('nav')
    pager.className = 'tl-pager'
    pager.setAttribute('aria-label', '旧时光分页')
    tl.appendChild(pager)

    // 5) 预建各视图分页表（all + 每年）
    var pageMap = { all: paginateRows(rows) }
    for (var m = 0; m < order.length; m++) {
      pageMap[order[m]] = paginateRows(byYear[order[m]])
    }

    var state = {
      tl: tl,
      year: 'all',
      page: 1,
      visibleRows: [],
      setRail: setRail,
      applyHash: applyHash
    }

    // 轨道线的起止点：从当前页第一条可见年份分隔器起，到当前页最后一条可见记录的圆点止。
    function setRail() {
      try {
        if (!document.contains(tl)) return
        var tlRect = tl.getBoundingClientRect()
        var firstYear = null
        var allYears = tl.querySelectorAll(':scope > .tl-year')
        for (var yi = 0; yi < allYears.length; yi++) {
          if (!allYears[yi].hidden) { firstYear = allYears[yi]; break }
        }
        if (firstYear) {
          var yrRect = firstYear.getBoundingClientRect()
          tl.style.setProperty('--tl-rail-top', Math.round(yrRect.top + yrRect.height / 2 - tlRect.top) + 'px')
        } else if (state.visibleRows.length) {
          var frRect = state.visibleRows[0].el.getBoundingClientRect()
          tl.style.setProperty('--tl-rail-top', Math.round(frRect.top + 20 - tlRect.top) + 'px')
        }
        var lastRow = state.visibleRows.length ? state.visibleRows[state.visibleRows.length - 1] : rows[rows.length - 1]
        if (lastRow) {
          var lastTitle = lastRow.el.querySelector('.timeline-item-title') || lastRow.el
          var lt = lastTitle.getBoundingClientRect()
          var dotOffset = window.innerWidth <= 768 ? 8 : 22
          tl.style.setProperty('--tl-rail-bottom', Math.max(0, Math.round(tlRect.bottom - lt.top - dotOffset)) + 'px')
        }
      } catch (err) {}
    }

    function updateChips() {
      for (var ci = 0; ci < chipButtons.length; ci++) {
        var b = chipButtons[ci]
        var isActive = b.getAttribute('data-tl-year') === state.year
        b.classList.toggle('tl-chip--active', isActive)
        b.setAttribute('aria-pressed', isActive ? 'true' : 'false')
      }
    }

    function renderTopBar(pageRows, totalPages) {
      if (!topInfo || !topNav) return
      var pageItems = 0
      for (var i = 0; i < pageRows.length; i++) pageItems += pageRows[i].cnt
      var firstD = pageRows[0] && pageRows[0].date ? pageRows[0].date : ''
      var lastD = pageRows[pageRows.length - 1] && pageRows[pageRows.length - 1].date ? pageRows[pageRows.length - 1].date : ''
      var range = firstD && lastD ? (firstD === lastD ? firstD : firstD + ' ～ ' + lastD) : ''
      var scopePrefix = state.year === 'all' ? '' : state.year + ' 年 · '
      topInfo.innerHTML = scopePrefix +
        '第 <b>' + state.page + '</b> / ' + totalPages + ' 页' +
        (range ? '<span class="tl-bar-range">　·　' + range + '</span>' : '') +
        '　·　本页 <b>' + pageRows.length + '</b> 天 / <b>' + pageItems + '</b> 条'

      while (topNav.firstChild) topNav.removeChild(topNav.firstChild)
      if (totalPages > 1) {
        topNav.hidden = false
        topNav.appendChild(createPagerBtn('‹ 上一页', {
          cls: 'tl-mini-btn',
          page: state.page - 1,
          scroll: 'none',
          ariaLabel: '上一页',
          disabled: state.page <= 1
        }))
        topNav.appendChild(createPagerBtn('下一页 ›', {
          cls: 'tl-mini-btn',
          page: state.page + 1,
          scroll: 'none',
          ariaLabel: '下一页',
          disabled: state.page >= totalPages
        }))
      } else {
        topNav.hidden = true
      }
    }

    function renderPager(pageRows, totalPages, scopeRows) {
      while (pager.firstChild) pager.removeChild(pager.firstChild)
      if (totalPages <= 1) {
        pager.hidden = true
        return
      }
      pager.hidden = false

      var controls = document.createElement('div')
      controls.className = 'tl-pager-row'

      controls.appendChild(createPagerBtn('‹ 上一页', {
        cls: 'tl-page-btn tl-page-nav',
        page: state.page - 1,
        scroll: 'top',
        ariaLabel: '上一页',
        disabled: state.page <= 1
      }))

      var nums = buildPageNumbers(state.page, totalPages)
      for (var i = 0; i < nums.length; i++) {
        var token = nums[i]
        if (token === 'ellipsis') {
          var ell = document.createElement('span')
          ell.className = 'tl-page-ellipsis'
          ell.setAttribute('aria-hidden', 'true')
          ell.textContent = '…'
          controls.appendChild(ell)
        } else {
          controls.appendChild(createPagerBtn(String(token), {
            cls: 'tl-page-btn tl-page-num' + (token === state.page ? ' is-current' : ''),
            page: token,
            scroll: 'top',
            ariaLabel: '第 ' + token + ' 页',
            current: token === state.page
          }))
        }
      }

      controls.appendChild(createPagerBtn('下一页 ›', {
        cls: 'tl-page-btn tl-page-nav',
        page: state.page + 1,
        scroll: 'top',
        ariaLabel: '下一页',
        disabled: state.page >= totalPages
      }))

      var meta = document.createElement('div')
      meta.className = 'tl-pager-meta'
      var scopeItems = state.year === 'all' ? totalItems : (itemsByYear[state.year] || 0)
      var scopeLabel = state.year === 'all' ? '全部记录' : state.year + ' 年'
      meta.textContent = scopeLabel + ' · 第 ' + state.page + ' / ' + totalPages + ' 页 · 共 ' +
        scopeRows.length + ' 天 / ' + scopeItems + ' 条'

      pager.appendChild(controls)
      pager.appendChild(meta)
    }

    function render(year, page, opts) {
      opts = opts || {}
      var nextYear = (year && pageMap[year]) ? year : 'all'
      var pages = pageMap[nextYear] || []
      var totalPages = Math.max(1, pages.length)
      var nextPage = parseInt(page, 10)
      if (isNaN(nextPage) || nextPage < 1) nextPage = 1
      if (nextPage > totalPages) nextPage = totalPages

      state.year = nextYear
      state.page = nextPage
      var pageRows = pages[nextPage - 1] || []
      state.visibleRows = pageRows

      // 1) 显示本页条目，隐藏其余条目
      var visibleSet = []
      for (var v = 0; v < pageRows.length; v++) visibleSet.push(pageRows[v].el)
      for (var ri = 0; ri < rows.length; ri++) {
        var isVis = visibleSet.indexOf(rows[ri].el) >= 0
        rows[ri].el.hidden = !isVis
        rows[ri].el.classList.toggle('tl-hidden', !isVis)
      }

      // 2) 动态归位年份分隔器：只显示本页出现的年份，并放在该年本页第一条之前
      var firstOfYear = {}
      for (var pi = 0; pi < pageRows.length; pi++) {
        var py = pageRows[pi].year
        if (py && !firstOfYear[py]) firstOfYear[py] = pageRows[pi].el
      }
      for (var gi = 0; gi < order.length; gi++) {
        var gy = order[gi]
        var yDiv = yearDivs[gy]
        if (firstOfYear[gy]) {
          tl.insertBefore(yDiv, firstOfYear[gy])
          yDiv.hidden = false
          yDiv.classList.remove('tl-hidden')
        } else {
          yDiv.hidden = true
          yDiv.classList.add('tl-hidden')
        }
      }

      // 3) 更新头部筛选态、顶部状态条与底部页码条
      var scopeRows = nextYear === 'all' ? rows : byYear[nextYear]
      updateChips()
      renderTopBar(pageRows, totalPages)
      renderPager(pageRows, totalPages, scopeRows)

      // 4) 同步 URL hash（不惊动 pace.js）
      if (opts.syncHash !== false) {
        setHashSilent(formatHash(nextYear, nextPage))
      }

      // 5) 翻页后回到时间轴顶部（仅当来自底部分页条或头部已滚出视口时）
      if (opts.scroll === 'top') {
        var anchor = topBar || tl.querySelector('.tl-year:not(.tl-hidden)') || tl
        scrollToElement(anchor)
      } else if (opts.scroll === 'target' && opts.targetEl) {
        scrollToElement(opts.targetEl)
      }

      // 6) 重算纵向轨道起止点
      setRail()
    }

    function findRowPageInAll(id) {
      var allPages = pageMap.all || []
      for (var p = 0; p < allPages.length; p++) {
        var list = allPages[p]
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === id) return { page: p + 1, el: list[i].el }
        }
      }
      return null
    }

    function applyHash(rawHash, isInit) {
      var parsed = parseHash(rawHash, order)
      if (parsed.kind === 'anchor') {
        var found = findRowPageInAll(parsed.id)
        if (found) {
          render('all', found.page, { syncHash: false, scroll: 'target', targetEl: found.el })
          return
        }
        render('all', 1, { syncHash: false })
        return
      }
      render(parsed.year, parsed.page, { syncHash: false, scroll: isInit ? 'none' : 'none' })
    }

    // 事件委托：处理年份筛选胶囊与上/下分页按钮点击
    tl.addEventListener('click', function (e) {
      var target = e.target
      while (target && target !== tl && target.nodeName !== 'BUTTON') target = target.parentNode
      if (!target || target === tl || target.disabled) return

      var yearAttr = target.getAttribute('data-tl-year')
      if (yearAttr) {
        e.preventDefault()
        if (yearAttr === state.year && state.page === 1) return
        render(yearAttr, 1, { syncHash: true, scroll: 'none' })
        return
      }

      var pageAttr = target.getAttribute('data-tl-page')
      if (pageAttr) {
        e.preventDefault()
        var targetPage = parseInt(pageAttr, 10)
        if (isNaN(targetPage) || targetPage === state.page) return
        var scrollMode = target.getAttribute('data-tl-scroll') || 'top'
        render(state.year, targetPage, { syncHash: true, scroll: scrollMode })
      }
    })

    // 首次渲染（按当前地址栏 hash 还原页码 / 年份 / 日期锚点）
    tl.setAttribute('data-tl-archive', '1')
    tl.className += ' tl-ready'
    activeState = state
    bindGlobalListeners()
    applyHash(window.location.hash, true)

    // 等 web 字体就绪后再复量轨道起止点
    setTimeout(setRail, 400)
    setTimeout(setRail, 1500)
    try {
      if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
        document.fonts.ready.then(function () { setRail() })
      }
    } catch (err) {}
  }

  // 暴露少量纯函数用于回归单测（不影响站点全局命名空间）
  window.__timelineArchive = {
    parseTitle: parseTitle,
    paginateRows: paginateRows,
    buildPageNumbers: buildPageNumbers,
    parseHash: parseHash,
    formatHash: formatHash,
    build: build
  }

  function boot() {
    try {
      build()
    } catch (err) {
      if (window.console && console.warn) console.warn('[timeline-archive]', err)
    }
  }

  function later() {
    setTimeout(boot, 30)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot)
  } else {
    boot()
  }
  // pjax 换页：DOM 会被整块换掉，多听几个事件 + 让主题内联脚本先跑完
  document.addEventListener('pjax:complete', later)
  document.addEventListener('pjax:success', later)
  document.addEventListener('pjax:end', later)
})()
