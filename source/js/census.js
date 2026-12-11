/* ======================================================================
 * 网站统计页 /site/census/ 图表脚本（静态数据版）
 * ----------------------------------------------------------------------
 * 数据来源：同源静态快照 /census-data.json（由 GitHub Actions 定时从百度
 * 统计开放 API 抓取并自动续期 OAuth token，前端不持有任何密钥或 token）。
 *
 * 视觉与交互：
 *   - 配色由主题色 --theme-color 与明暗模式 <html data-theme> 实时派生；
 *   - 支持 PJAX 反复切入切出，切入前清理上一次的图表实例与监听器；
 *   - 单次 fetch 获取全部三张图表数据（地域分布 / 按月趋势 / 访问来源）。
 * ====================================================================== */
(function () {
  var DATA_URL = '/census-data.json'
  var METRICS_LABELS = {
    pv_count: '访问次数',
    visitor_count: '访客数'
  }

  // 如果之前（例如上一次 PJAX 进入本页）已经挂载过，先清理旧实例和监听器
  if (window.__fomalCensus && typeof window.__fomalCensus.cleanup === 'function') {
    try { window.__fomalCensus.cleanup() } catch (e) { }
  }

  var mapEl = document.getElementById('map-chart')
  var trendsEl = document.getElementById('trends-chart')
  var sourcesEl = document.getElementById('sources-chart')
  if (!mapEl && !trendsEl && !sourcesEl) return

  var disposed = false
  var charts = { map: null, trends: null, sources: null }
  var options = { map: null, trends: null, sources: null }
  var observers = []
  var resizeHandler = null
  var clickHandler = null
  var censusTimer = null

  // —— 明暗模式与主题色读取/派生 ——
  // 主题色由主题运行时写进 <style id="themeColor">，内容是 :root{--theme-color:rgb(57, 197, 187)}
  function censusIsDark() {
    return document.documentElement.getAttribute('data-theme') !== 'light'
  }

  function censusTextColor() {
    return censusIsDark() ? 'rgba(255,255,255,0.7)' : '#4c4948'
  }

  function censusThemeRgb() {
    var v = ''
    try {
      v = getComputedStyle(document.documentElement).getPropertyValue('--theme-color') || ''
    } catch (err) { }
    v = v.trim()
    var m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(v)
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
    var hex = /^#([0-9a-f]{6})$/i.exec(v)
    if (hex) {
      var n = parseInt(hex[1], 16)
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    }
    return [57, 197, 187] // 主题默认色 green，取不到变量时兜底
  }

  function censusCss(rgb) {
    return 'rgb(' + rgb.join(', ') + ')'
  }

  // 与白色混合（ratio 越大越浅），生成同色系的浅色调
  function censusTint(rgb, ratio) {
    return rgb.map(function (c) { return Math.round(c + (255 - c) * ratio) })
  }

  // 与黑色混合（ratio 越大越深），生成同色系的深色调
  function censusShade(rgb, ratio) {
    return rgb.map(function (c) { return Math.round(c * (1 - ratio)) })
  }

  // 按背景亮度挑一个读得清的文字颜色
  function censusReadable(rgb) {
    var l = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255
    return l > 0.6 ? '#2d2d2d' : '#ffffff'
  }

  // rgb -> hsl，用来围绕主题色相生成同色系序列
  function censusRgbToHsl(rgb) {
    var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255
    var max = Math.max(r, g, b), min = Math.min(r, g, b)
    var l = (max + min) / 2
    var d = max - min
    var h = 0, s = 0
    if (d) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
      else if (max === g) h = (b - r) / d + 2
      else h = (r - g) / d + 4
      h *= 60
    }
    return [h, s * 100, l * 100]
  }

  function censusHsl(h, s, l) {
    return 'hsl(' + Math.round(((h % 360) + 360) % 360) + ', ' +
      Math.round(Math.min(92, Math.max(30, s))) + '%, ' +
      Math.round(Math.min(78, Math.max(30, l))) + '%)'
  }

  // 地图配色：主色 / 浅色调（低值） / 深色调（悬浮高亮） / 无数据省份底色
  function censusMapPalette() {
    var rgb = censusThemeRgb()
    var hover = censusShade(rgb, 0.25)
    var dark = censusIsDark()
    return {
      strong: censusCss(rgb),
      pale: censusCss(censusTint(rgb, 0.65)),
      hover: censusCss(hover),
      hoverText: censusReadable(hover),
      none: dark ? '#1e1e1e' : 'rgb(230, 232, 234)',
      border: dark ? '#2b2b2b' : 'rgb(255, 255, 255)'
    }
  }

  // 卡片底色（环形图扇区间隙 / 描边用），读主题变量，读不到再按明暗兜底
  function censusCardBg() {
    var v = ''
    try {
      v = (getComputedStyle(document.documentElement).getPropertyValue('--card-bg') || '').trim()
    } catch (e) { }
    return v || (censusIsDark() ? '#121212' : '#ffffff')
  }

  // 折线图面积渐变：顶端用主题色本身（透明度 .34），底端收干净
  function censusAreaGradient() {
    var rgb = censusThemeRgb()
    return {
      color: censusCss(rgb),
      top: 'rgba(' + rgb.join(',') + ', 0.34)',
      bottom: 'rgba(' + rgb.join(',') + ', 0.02)'
    }
  }

  function censusGradient(line) {
    return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
      { offset: 0, color: line.top },
      { offset: 1, color: line.bottom }
    ])
  }

  // 来源饼图配色：围绕主题色相左右摆动 + 明度分层，保证相邻扇形能区分又同属一个色系
  function censusSeriesPalette() {
    var hsl = censusRgbToHsl(censusThemeRgb())
    var dark = censusIsDark()
    var steps = [
      [0, 0], [-20, -11], [16, 9], [-34, 15], [30, -6], [8, -17], [-46, 5], [46, 19]
    ]
    return steps.map(function (st) {
      var l = dark ? hsl[2] + st[1] + 8 : hsl[2] + st[1]
      return censusHsl(hsl[0] + st[0], hsl[1] * 0.95, l)
    })
  }

  // —— 图表加载兜底 ——
  function showChartFallback(el, error) {
    if (!el || el.getAttribute('data-census-fallback') === '1') return
    el.setAttribute('data-census-fallback', '1')
    var detail = (error && error.message) ? String(error.message) : '统计快照加载失败'
    var tip = document.createElement('div')
    tip.className = 'census-fallback'
    tip.setAttribute('style', 'display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;min-height:220px;gap:6px;text-align:center;color:' + censusTextColor() + ';opacity:.75;')
    var t1 = document.createElement('div')
    t1.setAttribute('style', 'font-size:15px;')
    t1.textContent = '📉 统计服务暂不可用'
    var t2 = document.createElement('div')
    t2.setAttribute('style', 'font-size:12px;opacity:.8;max-width:90%;word-break:break-all;')
    t2.textContent = detail
    var t3 = document.createElement('div')
    t3.setAttribute('style', 'font-size:12px;opacity:.6;')
    t3.textContent = '数据来源：百度统计 · 稍后刷新重试'
    tip.appendChild(t1); tip.appendChild(t2); tip.appendChild(t3)
    el.appendChild(tip)
  }

  function showAllFallbacks(error) {
    if (mapEl) showChartFallback(mapEl, error)
    if (trendsEl) showChartFallback(trendsEl, error)
    if (sourcesEl) showChartFallback(sourcesEl, error)
  }

  function formatUpdatedDate(iso) {
    if (!iso) return ''
    var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(iso))
    return m ? m[1] : ''
  }

  function updateBaiduTimestamp(iso) {
    var el = document.getElementById('census-baidu-updated')
    if (!el) return
    var d = formatUpdatedDate(iso)
    if (d) el.textContent = '（快照更新于 ' + d + '）'
  }

  // —— 三张图表渲染 ——
  function renderMap(district, metricsName) {
    if (!mapEl) return
    if (!Array.isArray(district) || district.length === 0) {
      showChartFallback(mapEl, new Error('地域分布数据为空'))
      return
    }
    var max = 1
    for (var i = 0; i < district.length; i++) {
      var v = Number(district[i].value) || 0
      if (v > max) max = v
    }
    var color = censusTextColor()
    var mapPalette = censusMapPalette()
    var chart = echarts.init(mapEl, 'light')
    var opt = {
      title: {
        show: false,
        text: '网站访客地域分布图🌏',
        x: 'center',
        textStyle: { color: color }
      },
      tooltip: { trigger: 'item' },
      visualMap: {
        min: 0,
        max: max,
        left: 'left',
        top: 'bottom',
        text: ['多', '少'],
        color: [mapPalette.strong, mapPalette.pale],
        textStyle: { color: color },
        calculable: true
      },
      series: [{
        name: metricsName,
        type: 'map',
        mapType: 'china',
        showLegendSymbol: false,
        label: {
          normal: { show: false },
          emphasis: { show: true, color: mapPalette.hoverText }
        },
        itemStyle: {
          normal: {
            areaColor: mapPalette.none,
            borderColor: mapPalette.border,
            borderWidth: 1
          },
          emphasis: {
            areaColor: mapPalette.hover
          }
        },
        data: district
      }]
    }
    chart.setOption(opt)
    charts.map = chart
    options.map = opt
  }

  function renderTrends(trends, metricsName) {
    if (!trendsEl) return
    if (!trends || !Array.isArray(trends.months) || !Array.isArray(trends.values) || trends.months.length === 0) {
      showChartFallback(trendsEl, new Error('访问趋势数据为空'))
      return
    }
    var color = censusTextColor()
    var line = censusAreaGradient()
    var chart = echarts.init(trendsEl, 'light')
    var opt = {
      title: {
        show: false,
        text: '网站访客日期分布图📅',
        x: 'center',
        textStyle: { color: color }
      },
      grid: { top: 16, left: 8, right: 18, bottom: 6, containLabel: true },
      tooltip: { trigger: 'axis' },
      xAxis: {
        name: '日期',
        type: 'category',
        boundaryGap: false,
        nameTextStyle: { color: color },
        axisTick: { show: false },
        axisLabel: { show: true, color: color },
        axisLine: { show: true, lineStyle: { color: color } },
        data: trends.months
      },
      yAxis: {
        name: metricsName,
        type: 'value',
        nameTextStyle: { color: color },
        splitLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: true, color: color },
        axisLine: { show: true, lineStyle: { color: color } }
      },
      series: [{
        name: metricsName,
        type: 'line',
        smooth: true,
        lineStyle: { width: 2, color: line.color },
        showSymbol: false,
        itemStyle: { opacity: 1, color: censusGradient(line) },
        areaStyle: { opacity: 1, color: censusGradient(line) },
        data: trends.values,
        markLine: {
          data: [{
            name: '平均值',
            type: 'average',
            label: { color: color }
          }]
        }
      }]
    }
    chart.setOption(opt)
    charts.trends = chart
    options.trends = opt
  }

  function renderSources(sources, metricsName) {
    if (!sourcesEl) return
    if (!Array.isArray(sources) || sources.length === 0) {
      showChartFallback(sourcesEl, new Error('访问来源数据为空'))
      return
    }
    var color = censusTextColor()
    var chart = echarts.init(sourcesEl, 'light')
    var opt = {
      title: {
        show: false,
        text: '网站访客来源分布图🎨',
        x: 'center',
        textStyle: { color: color }
      },
      color: censusSeriesPalette(),
      legend: {
        top: 'bottom',
        textStyle: { color: color }
      },
      tooltip: { trigger: 'item' },
      series: [{
        name: metricsName,
        type: 'pie',
        radius: ['52%', '80%'],
        center: ['50%', '47%'],
        minAngle: 6,
        avoidLabelOverlap: true,
        label: {
          color: color,
          formatter: '{b} : {c} ({d}%)'
        },
        labelLine: {
          lineStyle: { color: color }
        },
        data: sources,
        itemStyle: {
          borderColor: censusCardBg(),
          borderWidth: 2,
          emphasis: {
            shadowBlur: 10,
            shadowOffsetX: 0,
            shadowColor: 'rgba(255, 255, 255, 0.5)'
          }
        }
      }]
    }
    chart.setOption(opt)
    charts.sources = chart
    options.sources = opt
  }

  // —— 主题色 & 明暗模式同步 ——
  function applyCensusTheme() {
    if (disposed) return
    var color = censusTextColor()
    try {
      if (charts.map && options.map) {
        var p = censusMapPalette()
        options.map.title.textStyle.color = color
        options.map.visualMap.textStyle.color = color
        options.map.visualMap.color = [p.strong, p.pale]
        options.map.series[0].itemStyle.normal.areaColor = p.none
        options.map.series[0].itemStyle.normal.borderColor = p.border
        options.map.series[0].itemStyle.emphasis.areaColor = p.hover
        options.map.series[0].label.emphasis.color = p.hoverText
        charts.map.setOption(options.map)
      }
      if (charts.trends && options.trends) {
        var line = censusAreaGradient()
        options.trends.title.textStyle.color = color
        options.trends.xAxis.nameTextStyle.color = color
        options.trends.yAxis.nameTextStyle.color = color
        options.trends.xAxis.axisLabel.color = color
        options.trends.yAxis.axisLabel.color = color
        options.trends.xAxis.axisLine.lineStyle.color = color
        options.trends.yAxis.axisLine.lineStyle.color = color
        options.trends.series[0].markLine.data[0].label.color = color
        options.trends.series[0].lineStyle.color = line.color
        options.trends.series[0].itemStyle.color = censusGradient(line)
        options.trends.series[0].areaStyle.color = censusGradient(line)
        charts.trends.setOption(options.trends)
      }
      if (charts.sources && options.sources) {
        options.sources.title.textStyle.color = color
        options.sources.legend.textStyle.color = color
        options.sources.series[0].label.color = color
        options.sources.series[0].labelLine.lineStyle.color = color
        options.sources.color = censusSeriesPalette()
        if (options.sources.series[0].itemStyle) {
          options.sources.series[0].itemStyle.borderColor = censusCardBg()
        }
        charts.sources.setOption(options.sources)
      }
    } catch (error) {
      console.log('applyCensusTheme:', error)
    }
  }

  function watchThemeChanges() {
    if (window.MutationObserver) {
      var themeEl = document.getElementById('themeColor')
      if (themeEl) {
        var ob1 = new window.MutationObserver(applyCensusTheme)
        ob1.observe(themeEl, { childList: true, characterData: true, subtree: true })
        observers.push(ob1)
      }
      var ob2 = new window.MutationObserver(applyCensusTheme)
      ob2.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
      observers.push(ob2)
    }

    clickHandler = function () {
      clearTimeout(censusTimer)
      censusTimer = setTimeout(applyCensusTheme, 100)
    }
    document.addEventListener('click', clickHandler)

    resizeHandler = function () {
      if (charts.map) charts.map.resize()
      if (charts.trends) charts.trends.resize()
      if (charts.sources) charts.sources.resize()
    }
    window.addEventListener('resize', resizeHandler)
  }

  function cleanup() {
    disposed = true
    clearTimeout(censusTimer)
    if (resizeHandler) window.removeEventListener('resize', resizeHandler)
    if (clickHandler) document.removeEventListener('click', clickHandler)
    for (var i = 0; i < observers.length; i++) {
      try { observers[i].disconnect() } catch (e) { }
    }
    observers = []
    ;['map', 'trends', 'sources'].forEach(function (k) {
      if (charts[k]) {
        try { charts[k].dispose() } catch (e) { }
        charts[k] = null
      }
      options[k] = null
    })
  }

  window.__fomalCensus = { cleanup: cleanup, applyTheme: applyCensusTheme }

  // 轮询等待条件就绪（兼容 PJAX 动态脚本加载时序）
  function waitUntil(predicate, label, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (predicate()) return resolve()
      var deadline = Date.now() + (timeoutMs || 8000)
      var timer = setInterval(function () {
        if (disposed) { clearInterval(timer); return }
        if (predicate()) { clearInterval(timer); resolve(); return }
        if (Date.now() > deadline) {
          clearInterval(timer)
          reject(new Error(label || '依赖加载超时'))
        }
      }, 60)
    })
  }

  watchThemeChanges()

  Promise.all([
    waitUntil(function () { return typeof window.echarts !== 'undefined' }, '图表库加载超时', 8000),
    fetch(DATA_URL, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error('统计快照加载失败（HTTP ' + res.status + '）')
      return res.json()
    })
  ]).then(function (results) {
    if (disposed) return
    var data = results[1]
    if (!data || typeof data !== 'object') {
      throw new Error('统计快照格式异常')
    }
    var metricsName = METRICS_LABELS[data.metrics] || '访问次数'
    updateBaiduTimestamp(data.updatedAt)

    // 趋势图与来源图不依赖 china.js，拿到 echarts 立刻渲染，避免被地图外链拖慢
    try { renderTrends(data.trends, metricsName) } catch (e) { console.log('trendsChart:', e); showChartFallback(trendsEl, e) }
    try { renderSources(data.sources, metricsName) } catch (e) { console.log('sourcesChart:', e); showChartFallback(sourcesEl, e) }

    if (mapEl) {
      waitUntil(function () {
        return typeof window.echarts.getMap !== 'function' || Boolean(window.echarts.getMap('china'))
      }, '中国地图数据加载超时', 8000).then(function () {
        if (disposed) return
        try { renderMap(data.district, metricsName) } catch (e) { console.log('mapChart:', e); showChartFallback(mapEl, e) }
      }).catch(function (e) {
        if (disposed) return
        console.log('mapChart:', e)
        showChartFallback(mapEl, e)
      })
    }
  }).catch(function (error) {
    if (disposed) return
    console.log('census:', error)
    showAllFallbacks(error)
  })
})()
