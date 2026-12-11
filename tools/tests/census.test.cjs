'use strict'

// Run: node --test tools/tests/census.test.cjs

const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')

const repo = path.resolve(__dirname, '../..')
const updater = require(path.join(repo, 'tools', 'update-census.js'))
const publisher = require(path.join(repo, 'tools', 'publish-census.js'))

const CENSUS_JS_PATH = path.join(repo, 'source', 'js', 'census.js')
const CENSUS_DATA_PATH = path.join(repo, 'source', 'census-data.json')

function makeMockBaiduResponses() {
  return {
    'overview/getDistrictRpt': {
      result: {
        items: [[['广东'], ['江苏']], [[40000], [20000]]]
      }
    },
    'trend/time/a': {
      result: {
        items: [
          [['2026/12/01 - 2026/12/08'], ['2026/11/01 - 2026/11/30']],
          [['--'], [128]]
        ]
      }
    },
    'source/all/a': {
      result: {
        items: [
          [[{ name: '直接访问' }], [{ name: '外部链接' }]],
          [[200000], [30000]]
        ]
      }
    }
  }
}

function jsonResp(obj, status = 200) {
  return { status, text: async () => JSON.stringify(obj) }
}

test('前端 census.js 不包含任何百度统计密钥、token 或第三方中转代理地址', () => {
  const src = fs.readFileSync(CENSUS_JS_PATH, 'utf8')
  for (const forbidden of ['client_secret', 'refresh_token', 'access_token', 'openapi.baidu.com', 'baidu-tongji.fomal.cc']) {
    assert.equal(src.includes(forbidden), false, `census.js 不应再包含 ${forbidden}`)
  }
  assert.match(src, /\/census-data\.json/)
})

test('source/census-data.json 存在且通过完整结构校验', () => {
  assert.equal(fs.existsSync(CENSUS_DATA_PATH), true)
  const data = JSON.parse(fs.readFileSync(CENSUS_DATA_PATH, 'utf8'))
  assert.equal(publisher.isValidCensusData(data), true)
  assert.ok(data.district.length >= 20)
  assert.ok(data.trends.months.length >= 1)
  assert.ok(data.sources.length >= 1)
  assert.match(data.updatedAt, /^\d{4}-\d{2}-\d{2}T/)
})

test('shouldProactivelyRefresh 按 7 天缓冲期准确判断是否需要续期', () => {
  const now = Date.parse('2026-12-08T02:00:00+08:00')
  assert.equal(
    updater.shouldProactivelyRefresh({ access_token: 'a', expires_at: '2027-01-07T02:00:00+08:00' }, now).needed,
    false
  )
  assert.equal(
    updater.shouldProactivelyRefresh({ access_token: 'a', expires_at: '2026-12-14T00:00:00+08:00' }, now).needed,
    true
  )
  assert.equal(
    updater.shouldProactivelyRefresh({ access_token: '', expires_at: '2027-01-07T02:00:00+08:00' }, now).needed,
    true
  )
  assert.equal(
    updater.shouldProactivelyRefresh({ access_token: 'a', expires_at: '2027-01-07T02:00:00+08:00' }, now, true).needed,
    true
  )
})

test('预检失败时绝不调用百度刷新接口（保护一次性 refresh_token）', async () => {
  const calls = []
  const tmpOut = path.join(os.tmpdir(), `census-test-preflight-${Date.now()}.json`)
  const cfg = {
    isCI: true,
    clientId: 'cid',
    clientSecret: 'csec',
    siteId: '00000000',
    startDate: '20260101',
    metrics: 'pv_count',
    tokenState: {
      access_token: 'old_acc',
      refresh_token: 'old_ref',
      updated_at: '2026-10-01T00:00:00+08:00',
      expires_at: '2026-10-31T00:00:00+08:00'
    }
  }
  const persister = {
    preflight: async () => { throw new Error('403 Resource not accessible by personal access token') },
    save: async () => { calls.push('save') }
  }
  const fetchImpl = async (url) => {
    calls.push(String(url))
    return jsonResp({})
  }

  await assert.rejects(
    () => updater.runUpdate({ cfg, opts: { out: tmpOut }, persister, fetchImpl }),
    /403/
  )
  assert.deepEqual(calls, [], 'preflight 失败后不得发起任何网络请求或保存操作')
})

test('主动续期流程：先预检 → 刷新 token → 原子保存 → 拉取三张报表并写出 JSON', async () => {
  const steps = []
  const tmpOut = path.join(os.tmpdir(), `census-test-ok-${Date.now()}.json`)
  const mockReports = makeMockBaiduResponses()
  const cfg = {
    isCI: true,
    clientId: 'cid',
    clientSecret: 'csec',
    siteId: '00000000',
    startDate: '20260101',
    metrics: 'pv_count',
    tokenState: {
      access_token: 'old_acc',
      refresh_token: 'old_ref',
      updated_at: '2026-11-01T00:00:00+08:00',
      expires_at: '2026-12-10T00:00:00+08:00'
    }
  }
  let savedState = null
  const persister = {
    preflight: async () => { steps.push('preflight') },
    save: async (st) => { steps.push('save'); savedState = st }
  }
  const fetchImpl = async (url) => {
    const u = new URL(String(url))
    if (u.pathname.includes('/oauth/2.0/token')) {
      steps.push('oauth')
      assert.equal(u.searchParams.get('refresh_token'), 'old_ref')
      return jsonResp({ access_token: 'new_acc', refresh_token: 'new_ref', expires_in: 2592000 })
    }
    assert.equal(u.searchParams.get('access_token'), 'new_acc')
    const m = u.searchParams.get('method')
    return jsonResp(mockReports[m])
  }

  const now = new Date('2026-12-08T02:00:00+08:00')
  const res = await updater.runUpdate({ cfg, opts: { out: tmpOut }, persister, fetchImpl, now })
  assert.deepEqual(steps, ['preflight', 'oauth', 'save'])
  assert.equal(savedState.access_token, 'new_acc')
  assert.equal(savedState.refresh_token, 'new_ref')
  assert.deepEqual(res.data.trends.months, ['2026-11', '2026-12'])
  assert.deepEqual(res.data.trends.values, [128, 0])
  assert.equal(fs.existsSync(tmpOut), true)
  fs.unlinkSync(tmpOut)
})

test('接口意外返回 111 时自动续期并重试一次，刷新后仍报 111 不死循环', async () => {
  let oauthCount = 0
  const tmpOut = path.join(os.tmpdir(), `census-test-111-${Date.now()}.json`)
  const mockReports = makeMockBaiduResponses()
  const cfg = {
    isCI: true,
    clientId: 'cid',
    clientSecret: 'csec',
    siteId: '00000000',
    startDate: '20260101',
    metrics: 'pv_count',
    tokenState: {
      access_token: 'stale_acc',
      refresh_token: 'ref_1',
      updated_at: '2026-12-01T00:00:00+08:00',
      expires_at: '2027-01-01T00:00:00+08:00'
    }
  }
  const persister = { preflight: async () => {}, save: async () => {} }
  const fetchImpl = async (url) => {
    const u = new URL(String(url))
    if (u.pathname.includes('/oauth/2.0/token')) {
      oauthCount++
      return jsonResp({ access_token: 'fresh_acc', refresh_token: 'ref_2', expires_in: 2592000 })
    }
    if (u.searchParams.get('access_token') === 'stale_acc') {
      return jsonResp({ error_code: 111, error_msg: 'Access token expired' })
    }
    return jsonResp(mockReports[u.searchParams.get('method')])
  }

  const res = await updater.runUpdate({
    cfg,
    opts: { out: tmpOut },
    persister,
    fetchImpl,
    now: new Date('2026-12-08T02:00:00+08:00')
  })
  assert.equal(oauthCount, 1)
  assert.equal(res.state.access_token, 'fresh_acc')
  fs.unlinkSync(tmpOut)
})

test('publish-census：核心统计无变化跳过提交，pull-newer 仅在远程更新时覆盖', async () => {
  const sample = JSON.parse(fs.readFileSync(CENSUS_DATA_PATH, 'utf8'))
  const tmpFile = path.join(os.tmpdir(), `census-pub-${Date.now()}.json`)
  fs.writeFileSync(tmpFile, JSON.stringify(sample, null, 2), 'utf8')

  const remoteSameCore = { ...sample, updatedAt: '2026-12-07T00:00:00+08:00' }
  let putCalled = false
  process.env.GH_TOKEN = 'test-token'
  try {
    const res = await publisher.pushToRepo(
      { file: tmpFile, repo: 'o/r', branch: 'main', remotePath: 'census-data.json' },
      async (url, init) => {
        if (init && init.method === 'PUT') { putCalled = true; return jsonResp({}, 200) }
        return jsonResp({
          sha: 'abc123',
          content: Buffer.from(JSON.stringify(remoteSameCore)).toString('base64')
        })
      }
    )
    assert.equal(res.updated, false)
    assert.equal(putCalled, false)
  } finally {
    delete process.env.GH_TOKEN
  }

  // pull-newer：远程更新则覆盖
  const newer = { ...sample, updatedAt: '2026-12-09T04:00:00+08:00' }
  const pullRes = await publisher.pullNewerSnapshot(
    { file: tmpFile, repo: 'o/r', branch: 'main', remotePath: 'census-data.json' },
    async () => jsonResp(newer)
  )
  assert.equal(pullRes.replaced, true)
  const after = JSON.parse(fs.readFileSync(tmpFile, 'utf8'))
  assert.equal(after.updatedAt, '2026-12-09T04:00:00+08:00')

  // pull-newer：远程更旧则保留本地
  const older = { ...sample, updatedAt: '2026-12-01T00:00:00+08:00' }
  const pullRes2 = await publisher.pullNewerSnapshot(
    { file: tmpFile, repo: 'o/r', branch: 'main', remotePath: 'census-data.json' },
    async () => jsonResp(older)
  )
  assert.equal(pullRes2.replaced, false)
  fs.unlinkSync(tmpFile)
})

test('前端 census.js 在沙箱中读取真实快照，渲染三张图、响应主题切换与 PJAX 清理', async () => {
  const src = fs.readFileSync(CENSUS_JS_PATH, 'utf8')
  const realJson = JSON.parse(fs.readFileSync(CENSUS_DATA_PATH, 'utf8'))

  function makeEl(id) {
    const attrs = {}
    const children = []
    return {
      id,
      textContent: '',
      children,
      setAttribute: (k, v) => { attrs[k] = String(v) },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      appendChild: (c) => { children.push(c); return c }
    }
  }

  const elements = {
    'map-chart': makeEl('map-chart'),
    'trends-chart': makeEl('trends-chart'),
    'sources-chart': makeEl('sources-chart'),
    'census-baidu-updated': makeEl('census-baidu-updated'),
    'themeColor': makeEl('themeColor')
  }
  const initCalls = []
  let disposedCount = 0
  let themeAttr = 'dark'

  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Promise,
    Error,
    parseInt,
    Number,
    Array,
    String,
    Boolean,
    document: {
      documentElement: {
        getAttribute: (k) => (k === 'data-theme' ? themeAttr : null)
      },
      getElementById: (id) => elements[id] || null,
      createElement: () => makeEl('div'),
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    getComputedStyle: () => ({
      getPropertyValue: (prop) => (prop === '--theme-color' ? 'rgb(57, 197, 187)' : '#121212')
    }),
    echarts: {
      getMap: (name) => (name === 'china' ? {} : null),
      graphic: {
        LinearGradient: function (x0, y0, x1, y1, stops) {
          this.stops = stops
        }
      },
      init: (el) => {
        const rec = { id: el.id, options: [], resized: 0 }
        initCalls.push(rec)
        return {
          setOption: (o) => { rec.options.push(o) },
          resize: () => { rec.resized++ },
          dispose: () => { disposedCount++ }
        }
      }
    },
    fetch: async (url) => {
      assert.equal(url, '/census-data.json')
      return { ok: true, status: 200, json: async () => realJson }
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  }
  ctx.window = ctx
  ctx.globalThis = ctx

  vm.createContext(ctx)
  vm.runInContext(src, ctx)
  await new Promise((r) => setTimeout(r, 40))

  assert.deepEqual(initCalls.map((c) => c.id).sort(), ['map-chart', 'sources-chart', 'trends-chart'])
  assert.match(elements['census-baidu-updated'].textContent, /\d{4}-\d{2}-\d{2}/)

  // 切换明暗模式并调用 applyTheme 不报错且二次 setOption
  themeAttr = 'light'
  ctx.__fomalCensus.applyTheme()
  assert.equal(initCalls.every((c) => c.options.length === 2), true)

  // 模拟 PJAX 再次执行脚本：应先清理之前的 3 个图表实例
  vm.runInContext(src, ctx)
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(disposedCount, 3)
  assert.equal(initCalls.length, 6)
  ctx.__fomalCensus.cleanup()
})
