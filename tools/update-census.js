#!/usr/bin/env node
/**
 * update-census —— 百度统计静态数据抓取 + OAuth Token 自动续期脚本
 * ---------------------------------------------------------------------------
 * 为什么要这个脚本：
 *   百度统计开放平台 API 的 access_token 有效期只有 30 天，且 refresh_token
 *   是一次性的（每换一次旧的立刻作废）。以前把 access_token 硬编码在前端
 *   source/js/census.js 里，不仅每月过期，还会把凭据暴露到前端。
 *
 *   现在改为由本脚本抓取（可自配 GitHub Actions 定时运行，仓库不内置该工作流）：
 *     1. 在 access_token 距离过期不足 7 天（或接口返回 110/111）时自动刷新；
 *     2. 刷新前先做持久化预检（CI 下先试写旧 BAIDU_TOKEN_STATE Secret，确认
 *        GH_TOKEN 具备 Secrets 写权限后才消耗一次性 refresh_token，避免丢 token）；
 *     3. 刷新成功后立刻原子持久化新 token 状态（CI 下用 gh secret set 写回
 *        BAIDU_TOKEN_STATE，本地原子写入 .baidu-tongji.json）；
 *     4. 拉取「地域分布 / 按月趋势 / 访问来源」三项报表，校验通过后输出纯净
 *        的静态 census-data.json（不含任何密钥与 token）。
 *
 * 环境变量（CI 模式）：
 *   BAIDU_CLIENT_ID       百度应用 API Key
 *   BAIDU_CLIENT_SECRET   百度应用 Secret Key
 *   BAIDU_TOKEN_STATE     JSON 字符串：{ access_token, refresh_token, updated_at, expires_at }
 *   BAIDU_SITE_ID         站点 ID，默认 00000000（请改成你自己的百度统计站点 ID）
 *   BAIDU_START_DATE      统计起始日期 YYYYMMDD，默认 20260101
 *   BAIDU_METRICS         统计指标，默认 pv_count
 *   GITHUB_REPOSITORY     owner/repo（CI 自动注入，或通过 --repo 指定）
 *   GH_TOKEN              具备当前仓库 Actions Secrets 写权限的 PAT（CI 自动回写用）
 *
 * 本地用法（自动读取根目录 .baidu-tongji.json，已加入 .gitignore）：
 *   node tools/update-census.js                           抓取并更新 source/census-data.json
 *   node tools/update-census.js --force-refresh           强制刷新一次 token 再抓取
 *   node tools/update-census.js --sync-secrets            将本地凭据与 token 状态同步到 GitHub Secrets
 *   node tools/update-census.js --auth-url                打印重新授权 URL（仅当 refresh_token 彻底失效时用）
 *   node tools/update-census.js --auth-code <CODE>        用授权码重新换取 token 并落盘
 *   node tools/update-census.js --out <file>              指定输出 JSON 路径
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const BASE = path.resolve(__dirname, '..');
const DEFAULT_LOCAL_STATE = path.join(BASE, '.baidu-tongji.json');
const DEFAULT_OUT = path.join(BASE, 'source', 'census-data.json');
const DEFAULT_SITE_ID = '00000000';
const DEFAULT_START_DATE = '20260101';
const DEFAULT_METRICS = 'pv_count';
const DEFAULT_REPO = 'yourname/hexo-source-Repo';

const OAUTH_TOKEN_URL = 'https://openapi.baidu.com/oauth/2.0/token';
const OAUTH_AUTH_URL = 'https://openapi.baidu.com/oauth/2.0/authorize';
const TONGJI_DATA_URL = 'https://openapi.baidu.com/rest/2.0/tongji/report/getData';

const REFRESH_BEFORE_MS = 7 * 24 * 60 * 60 * 1000; // 距过期不足 7 天即提前续期
const DEFAULT_EXPIRES_IN_SEC = 2592000;            // 30 天兜底
const HTTP_TIMEOUT_MS = 15000;
const HTTP_RETRIES = 3;
const SECRET_WRITE_RETRIES = 5;

const TOKEN_ERROR_CODES = new Set([110, 111]);     // 110: invalid, 111: expired

/* ------------------------------------------------------------------ 小工具 */

function maskSecret(s) {
  const str = String(s || '');
  if (!str) return '(empty)';
  if (str.length <= 12) return '***';
  return str.slice(0, 6) + '...' + str.slice(-4);
}

/** 按北京时间（UTC+8）格式化 YYYYMMDD */
function formatBeijingDate(date = new Date()) {
  const bj = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return '' + y + m + d;
}

/** 北京时间 ISO 字符串（例如 2026-12-08T02:00:00+08:00） */
function formatBeijingISO(date = new Date()) {
  const bj = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mm = String(bj.getUTCMinutes()).padStart(2, '0');
  const ss = String(bj.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}+08:00`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function parseArgs(argv) {
  const opts = {
    out: DEFAULT_OUT,
    stateFile: DEFAULT_LOCAL_STATE,
    repo: process.env.GITHUB_REPOSITORY || DEFAULT_REPO,
    forceRefresh: false,
    syncSecrets: false,
    authUrl: false,
    authCode: '',
    skipFetch: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force-refresh') opts.forceRefresh = true;
    else if (a === '--sync-secrets') opts.syncSecrets = true;
    else if (a === '--auth-url') opts.authUrl = true;
    else if (a === '--skip-fetch') opts.skipFetch = true;
    else if (a === '--auth-code' && argv[i + 1]) opts.authCode = String(argv[++i]).trim();
    else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === '--state-file' && argv[i + 1]) opts.stateFile = path.resolve(argv[++i]);
    else if (a === '--repo' && argv[i + 1]) opts.repo = String(argv[++i]).trim();
  }
  return opts;
}

/* ----------------------------------------------------------- Token 状态判断 */

function normalizeTokenState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { access_token: '', refresh_token: '', updated_at: '', expires_at: '' };
  }
  return {
    access_token: String(raw.access_token || '').trim(),
    refresh_token: String(raw.refresh_token || '').trim(),
    updated_at: String(raw.updated_at || '').trim(),
    expires_at: String(raw.expires_at || '').trim()
  };
}

function shouldProactivelyRefresh(state, nowMs = Date.now(), forceRefresh = false) {
  if (forceRefresh) return { needed: true, reason: 'forced' };
  if (!state || !state.access_token) return { needed: true, reason: 'missing-access-token' };
  const expMs = Date.parse(state.expires_at || '');
  if (!Number.isFinite(expMs)) return { needed: true, reason: 'missing-expires-at' };
  const remainMs = expMs - nowMs;
  if (remainMs <= REFRESH_BEFORE_MS) {
    const remainDays = (remainMs / (24 * 60 * 60 * 1000)).toFixed(1);
    return { needed: true, reason: `expiring-soon (${remainDays}d left)` };
  }
  return { needed: false, reason: 'fresh', remainMs };
}

function buildNextTokenState(oauthJson, now = new Date()) {
  const accessToken = String((oauthJson && oauthJson.access_token) || '').trim();
  const refreshToken = String((oauthJson && oauthJson.refresh_token) || '').trim();
  if (!accessToken || !refreshToken) {
    throw new Error('百度 OAuth 响应缺少 access_token 或 refresh_token');
  }
  const expiresInSec = Number(oauthJson.expires_in) > 0 ? Number(oauthJson.expires_in) : DEFAULT_EXPIRES_IN_SEC;
  const expiresAt = new Date(now.getTime() + expiresInSec * 1000);
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    updated_at: formatBeijingISO(now),
    expires_at: formatBeijingISO(expiresAt)
  };
}

/* ------------------------------------------------------------- HTTP 请求层 */

async function httpGetJson(url, { timeoutMs = HTTP_TIMEOUT_MS, retries = HTTP_RETRIES, fetchImpl = fetch } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { 'Accept': 'application/json', 'User-Agent': 'Fomalhaut-CensusUpdater/1.0' },
        signal: ctrl.signal
      });
      const text = await res.text();
      clearTimeout(timer);
      let json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new Error(`HTTP ${res.status}: 响应不是有效 JSON`);
      }
      // 百度接口即使 HTTP 400/401 也可能携带 JSON 错误体（如 error / error_code），交给上层精确判断
      return { status: res.status, json };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await sleep(1000 * attempt);
      }
    }
  }
  throw lastErr;
}

async function exchangeOAuthToken(params, fetchImpl = fetch) {
  const qs = new URLSearchParams(params);
  // 刷新请求不允许自动重试多次，避免一次性 refresh_token 在超时临界点被二次消费
  const { status, json } = await httpGetJson(`${OAUTH_TOKEN_URL}?${qs.toString()}`, {
    timeoutMs: 20000,
    retries: 1,
    fetchImpl
  });
  if (json && (json.error || json.error_code)) {
    const code = json.error || json.error_code;
    const desc = json.error_description || json.error_msg || '';
    throw new Error(`百度 OAuth 失败 (${status}): ${code} ${desc}`.trim());
  }
  if (status >= 400) {
    throw new Error(`百度 OAuth HTTP ${status}`);
  }
  return buildNextTokenState(json);
}

/* ------------------------------------------------------------- 报表解析层 */

function unwrapTongjiResult(data, label) {
  if (!data || typeof data !== 'object') {
    throw new Error(`${label} 返回空数据`);
  }
  if (data.error_code) {
    const err = new Error(`百度统计接口 ${label} 报错: ${data.error_code} ${data.error_msg || ''}`.trim());
    err.baiduErrorCode = Number(data.error_code);
    throw err;
  }
  const result = data.result;
  if (!result || !Array.isArray(result.items) || result.items.length < 2) {
    throw new Error(`${label} 返回数据结构异常（缺少 result.items）`);
  }
  return result;
}

function toMetricNumber(raw) {
  if (raw === '--' || raw === '' || raw === null || raw === undefined) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parseDistrict(data) {
  const result = unwrapTongjiResult(data, '地域分布');
  const names = result.items[0] || [];
  const values = result.items[1] || [];
  const out = [];
  for (let i = 0; i < names.length; i++) {
    const rawName = Array.isArray(names[i]) ? names[i][0] : names[i];
    const name = typeof rawName === 'object' && rawName !== null ? String(rawName.name || '').trim() : String(rawName || '').trim();
    const rawVal = Array.isArray(values[i]) ? values[i][0] : values[i];
    if (!name) continue;
    out.push({ name, value: toMetricNumber(rawVal) });
  }
  if (out.length === 0) throw new Error('地域分布数据为空');
  return out;
}

function parseTrends(data) {
  const result = unwrapTongjiResult(data, '访问趋势');
  const names = result.items[0] || [];
  const values = result.items[1] || [];
  const months = [];
  const vals = [];
  for (let i = names.length - 1; i >= 0; i--) {
    const rawLabel = Array.isArray(names[i]) ? names[i][0] : names[i];
    const label = String(rawLabel || '').trim();
    const month = label.substring(0, 7).replace('/', '-');
    if (!month) continue;
    const rawVal = Array.isArray(values[i]) ? values[i][0] : values[i];
    months.push(month);
    vals.push(toMetricNumber(rawVal));
  }
  if (months.length === 0 || months.length !== vals.length) {
    throw new Error('访问趋势数据为空或长度不一致');
  }
  return { months, values: vals };
}

function parseSources(data) {
  const result = unwrapTongjiResult(data, '访问来源');
  const names = result.items[0] || [];
  const values = result.items[1] || [];
  const out = [];
  for (let i = 0; i < names.length; i++) {
    const rawName = Array.isArray(names[i]) ? names[i][0] : names[i];
    const name = typeof rawName === 'object' && rawName !== null ? String(rawName.name || '').trim() : String(rawName || '').trim();
    const rawVal = Array.isArray(values[i]) ? values[i][0] : values[i];
    if (!name) continue;
    out.push({ name, value: toMetricNumber(rawVal) });
  }
  if (out.length === 0) throw new Error('访问来源数据为空');
  return out;
}

async function fetchReport({ accessToken, siteId, startDate, endDate, metrics, method, extraParams = {}, fetchImpl = fetch }) {
  const qs = new URLSearchParams({
    access_token: accessToken,
    site_id: siteId,
    start_date: startDate,
    end_date: endDate,
    metrics,
    method,
    ...extraParams
  });
  const { status, json } = await httpGetJson(`${TONGJI_DATA_URL}?${qs.toString()}`, { fetchImpl });
  if (json && json.error_code) {
    const err = new Error(`百度统计 ${method} 失败: ${json.error_code} ${json.error_msg || ''}`.trim());
    err.baiduErrorCode = Number(json.error_code);
    throw err;
  }
  if (status >= 400) {
    throw new Error(`百度统计 ${method} HTTP ${status}`);
  }
  return json;
}

async function fetchAllReports({ accessToken, siteId, startDate, endDate, metrics, fetchImpl = fetch }) {
  const [districtRaw, trendsRaw, sourcesRaw] = await Promise.all([
    fetchReport({ accessToken, siteId, startDate, endDate, metrics, method: 'overview/getDistrictRpt', fetchImpl }),
    fetchReport({ accessToken, siteId, startDate, endDate, metrics, method: 'trend/time/a', extraParams: { gran: 'month' }, fetchImpl }),
    fetchReport({ accessToken, siteId, startDate, endDate, metrics, method: 'source/all/a', fetchImpl })
  ]);
  return {
    version: 1,
    source: 'baidu-tongji',
    siteId,
    metrics,
    startDate,
    endDate,
    updatedAt: formatBeijingISO(),
    district: parseDistrict(districtRaw),
    trends: parseTrends(trendsRaw),
    sources: parseSources(sourcesRaw)
  };
}

/* ----------------------------------------------------- 凭据加载与持久化层 */

function setGitHubSecret(name, value, repo) {
  const r = spawnSync('gh', ['secret', 'set', name, '--repo', repo], {
    input: String(value),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  });
  if (r.error) throw new Error(`执行 gh secret set ${name} 失败: ${r.error.message}`);
  if (r.status !== 0) {
    const msg = (r.stderr || r.stdout || '').trim();
    throw new Error(`gh secret set ${name} 返回 ${r.status}: ${msg}`);
  }
}

async function setGitHubSecretWithRetry(name, value, repo, retries = SECRET_WRITE_RETRIES) {
  let lastErr;
  for (let i = 1; i <= retries; i++) {
    try {
      setGitHubSecret(name, value, repo);
      return;
    } catch (err) {
      lastErr = err;
      if (i < retries) {
        await sleep(2000 * Math.pow(2, i - 1));
      }
    }
  }
  throw lastErr;
}

function loadConfig(opts) {
  const isCI = Boolean(process.env.GITHUB_ACTIONS === 'true' || process.env.BAIDU_TOKEN_STATE);
  let local = {};
  if (!isCI && fs.existsSync(opts.stateFile)) {
    try {
      local = JSON.parse(fs.readFileSync(opts.stateFile, 'utf8'));
    } catch (err) {
      throw new Error(`读取本地凭据文件 ${opts.stateFile} 失败: ${err.message}`);
    }
  }

  let envTokenState = null;
  if (process.env.BAIDU_TOKEN_STATE) {
    try {
      envTokenState = JSON.parse(process.env.BAIDU_TOKEN_STATE);
    } catch (err) {
      throw new Error(`环境变量 BAIDU_TOKEN_STATE 不是合法 JSON: ${err.message}`);
    }
  }

  const clientId = String(process.env.BAIDU_CLIENT_ID || local.client_id || '').trim();
  const clientSecret = String(process.env.BAIDU_CLIENT_SECRET || local.client_secret || '').trim();
  const siteId = String(process.env.BAIDU_SITE_ID || local.site_id || DEFAULT_SITE_ID).trim();
  const startDate = String(process.env.BAIDU_START_DATE || local.start_date || DEFAULT_START_DATE).trim();
  const metrics = String(process.env.BAIDU_METRICS || local.metrics || DEFAULT_METRICS).trim();
  const tokenState = normalizeTokenState(envTokenState || local);

  return { isCI, clientId, clientSecret, siteId, startDate, metrics, tokenState, localRaw: local };
}

function createPersister(cfg, opts) {
  const shouldWriteSecret = cfg.isCI || opts.syncSecrets;
  const shouldWriteLocal = !cfg.isCI;

  return {
    /**
     * 消耗一次性 refresh_token 之前调用：
     *   - CI 模式下先把“当前的旧状态”通过 gh secret set 原样写回一次，
     *     实打实验证 GH_TOKEN 对 BAIDU_TOKEN_STATE 具备写权限；
     *     如果无权限直接抛错中止，保护一次性 refresh_token 毫发无损！
     *   - 本地模式下验证 .baidu-tongji.json 所在目录可写。
     */
    async preflight(currentState) {
      if (shouldWriteSecret) {
        console.log(`→ 预检 GitHub Secret 写权限（${opts.repo} / BAIDU_TOKEN_STATE）...`);
        setGitHubSecret('BAIDU_TOKEN_STATE', JSON.stringify(currentState), opts.repo);
        console.log('✓ Secret 写权限预检通过，可以安全刷新 refresh_token。');
      }
      if (shouldWriteLocal) {
        fs.accessSync(path.dirname(opts.stateFile), fs.constants.W_OK);
      }
    },

    async save(nextState) {
      if (shouldWriteLocal) {
        const merged = {
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          site_id: cfg.siteId,
          start_date: cfg.startDate,
          metrics: cfg.metrics,
          ...nextState
        };
        writeFileAtomic(opts.stateFile, JSON.stringify(merged, null, 2) + '\n');
        console.log(`✓ 已原子保存最新 token 状态到本地 ${path.basename(opts.stateFile)}（到期：${nextState.expires_at}）`);
      }
      if (shouldWriteSecret) {
        await setGitHubSecretWithRetry('BAIDU_TOKEN_STATE', JSON.stringify(nextState), opts.repo);
        console.log(`✓ 已原子回写 GitHub Secret: BAIDU_TOKEN_STATE（${opts.repo}）`);
      }
    }
  };
}

/** 核心流程（可注入依赖便于单测） */
async function runUpdate({ cfg, opts, persister, fetchImpl = fetch, now = new Date() }) {
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error('缺少 BAIDU_CLIENT_ID 或 BAIDU_CLIENT_SECRET（请配置环境变量或根目录 .baidu-tongji.json）');
  }

  let state = normalizeTokenState(cfg.tokenState);
  let refreshedThisRun = false;

  async function doRefresh(reason) {
    if (refreshedThisRun) {
      throw new Error('本轮已刷新过一次 token，中止重复刷新以防死循环');
    }
    if (!state.refresh_token) {
      throw new Error('缺少 refresh_token，请用 --auth-url 获取授权码后执行 --auth-code <CODE>');
    }
    console.log(`→ 触发 token 刷新（原因：${reason}，旧 refresh_token=${maskSecret(state.refresh_token)}）`);
    // 关键保险：先确认能持久化，再调百度接口消耗一次性 refresh_token
    await persister.preflight(state);
    const nextState = await exchangeOAuthToken({
      grant_type: 'refresh_token',
      refresh_token: state.refresh_token,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret
    }, fetchImpl);
    refreshedThisRun = true;
    await persister.save(nextState);
    state = nextState;
    console.log(`✓ token 刷新完成：access=${maskSecret(state.access_token)}, expires_at=${state.expires_at}`);
  }

  if (opts.authCode) {
    console.log('→ 使用授权码（authorization_code）换取新的 access_token / refresh_token...');
    if (cfg.isCI || opts.syncSecrets) {
      await persister.preflight(state);
    }
    const nextState = await exchangeOAuthToken({
      grant_type: 'authorization_code',
      code: opts.authCode,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: 'oob'
    }, fetchImpl);
    refreshedThisRun = true;
    await persister.save(nextState);
    state = nextState;
    console.log(`✓ 授权码换取成功：expires_at=${state.expires_at}`);
  } else {
    const check = shouldProactivelyRefresh(state, now.getTime(), opts.forceRefresh);
    if (check.needed) {
      await doRefresh(check.reason);
    } else {
      const days = (check.remainMs / (24 * 60 * 60 * 1000)).toFixed(1);
      console.log(`✓ 当前 access_token 仍有效（约剩余 ${days} 天），跳过刷新。`);
    }
  }

  if (opts.skipFetch) {
    return { state, data: null };
  }

  const endDate = formatBeijingDate(now);
  let data;
  try {
    console.log(`→ 拉取百度统计报表（site_id=${cfg.siteId}, ${cfg.startDate} ~ ${endDate}, metrics=${cfg.metrics}）...`);
    data = await fetchAllReports({
      accessToken: state.access_token,
      siteId: cfg.siteId,
      startDate: cfg.startDate,
      endDate,
      metrics: cfg.metrics,
      fetchImpl
    });
  } catch (err) {
    if (TOKEN_ERROR_CODES.has(err && err.baiduErrorCode) && !refreshedThisRun) {
      console.warn(`! 百度统计返回 token 异常（${err.baiduErrorCode}），尝试自动续期后重试...`);
      await doRefresh(`api-error-${err.baiduErrorCode}`);
      data = await fetchAllReports({
        accessToken: state.access_token,
        siteId: cfg.siteId,
        startDate: cfg.startDate,
        endDate,
        metrics: cfg.metrics,
        fetchImpl
      });
    } else {
      throw err;
    }
  }

  writeFileAtomic(opts.out, JSON.stringify(data, null, 2) + '\n');
  console.log(
    `✓ 已写出 ${opts.out}：省份 ${data.district.length} 项、月份 ${data.trends.months.length} 个、来源 ${data.sources.length} 类（更新于 ${data.updatedAt}）`
  );
  return { state, data };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadConfig(opts);

  if (opts.authUrl) {
    if (!cfg.clientId) throw new Error('缺少 client_id，无法生成授权链接');
    const url = `${OAUTH_AUTH_URL}?response_type=code&client_id=${encodeURIComponent(cfg.clientId)}&redirect_uri=oob&scope=basic&display=popup`;
    console.log('请在已登录百度统计账号的浏览器中打开以下链接获取一次性 CODE：\n');
    console.log(url);
    console.log('\n拿到 CODE 后执行：\n  node tools/update-census.js --auth-code <CODE> --sync-secrets');
    return;
  }

  const persister = createPersister(cfg, opts);

  if (opts.syncSecrets && !cfg.isCI) {
    console.log(`→ 同步静态应用凭据到 GitHub Secrets（${opts.repo}）...`);
    await setGitHubSecretWithRetry('BAIDU_CLIENT_ID', cfg.clientId, opts.repo);
    await setGitHubSecretWithRetry('BAIDU_CLIENT_SECRET', cfg.clientSecret, opts.repo);
  }

  const result = await runUpdate({ cfg, opts, persister });

  if (opts.syncSecrets && !cfg.isCI) {
    // 若本轮未触发刷新，也确保最新 BAIDU_TOKEN_STATE 同步到 GitHub Secrets
    await setGitHubSecretWithRetry('BAIDU_TOKEN_STATE', JSON.stringify(result.state), opts.repo);
    console.log(`✓ 已同步全部百度统计 Secrets 到 ${opts.repo}`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('✗ update-census 执行失败：' + (err && err.message ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = {
  REFRESH_BEFORE_MS,
  maskSecret,
  formatBeijingDate,
  formatBeijingISO,
  normalizeTokenState,
  shouldProactivelyRefresh,
  buildNextTokenState,
  parseDistrict,
  parseTrends,
  parseSources,
  runUpdate
};
