#!/usr/bin/env node
/**
 * publish-census —— census-data.json 产物同步工具（零外部依赖）
 * ---------------------------------------------------------------------------
 * 两个用途：
 *   1. 定时更新工作流（update-census.yml）：
 *      将新抓到的 census-data.json 直接通过 GitHub Contents API 单文件提交到
 *      产物仓库（yourname/yourname.github.io），无需克隆整仓，也
 *      不污染源码仓库 main 分支历史。核心统计数据未变化时自动跳过无意义提交。
 *
 *      用法：
 *        node tools/publish-census.js --push --file /tmp/census-data.json \
 *          --repo yourname/yourname.github.io --path census-data.json
 *
 *   2. 站点全量部署工作流（autodeploy.yml）：
 *      在 hexo generate + gulp 之后，把线上最新一份 census-data.json 合并进
 *      public/census-data.json（仅当线上快照合法且 updatedAt 比本地更新时覆盖），
 *      防止发文章部署时用源码仓库里的旧兜底快照把定时任务拉的新数据覆盖回去。
 *
 *      用法：
 *        node tools/publish-census.js --pull-newer public/census-data.json \
 *          --repo yourname/yourname.github.io --path census-data.json
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_REPO = 'yourname/yourname.github.io';
const DEFAULT_BRANCH = 'main';
const DEFAULT_PATH = 'census-data.json';
const S3_FALLBACK_URL = ''; // 可选的第二快照源（如你自己的对象存储）；留空 = 仅用 GitHub raw
const UA = 'Fomalhaut-CensusPublisher/1.0';

function parseArgs(argv) {
  const opts = {
    mode: '',
    file: '',
    repo: DEFAULT_REPO,
    branch: DEFAULT_BRANCH,
    remotePath: DEFAULT_PATH
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--push') opts.mode = 'push';
    else if (a === '--pull-newer' && argv[i + 1]) { opts.mode = 'pull-newer'; opts.file = path.resolve(argv[++i]); }
    else if (a === '--file' && argv[i + 1]) opts.file = path.resolve(argv[++i]);
    else if (a === '--repo' && argv[i + 1]) opts.repo = String(argv[++i]).trim();
    else if (a === '--branch' && argv[i + 1]) opts.branch = String(argv[++i]).trim();
    else if (a === '--path' && argv[i + 1]) opts.remotePath = String(argv[++i]).replace(/^\/+/, '');
  }
  return opts;
}

function isValidCensusData(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (!Array.isArray(obj.district) || obj.district.length === 0) return false;
  if (!obj.trends || !Array.isArray(obj.trends.months) || !Array.isArray(obj.trends.values)) return false;
  if (obj.trends.months.length === 0 || obj.trends.months.length !== obj.trends.values.length) return false;
  if (!Array.isArray(obj.sources) || obj.sources.length === 0) return false;
  return true;
}

/** 提取用于变更比对的核心载荷（忽略仅时间戳变动的 updatedAt） */
function coreFingerprint(obj) {
  return JSON.stringify({
    version: obj.version,
    siteId: obj.siteId,
    metrics: obj.metrics,
    startDate: obj.startDate,
    endDate: obj.endDate,
    district: obj.district,
    trends: obj.trends,
    sources: obj.sources
  });
}

function isNewerSnapshot(remoteObj, localObj) {
  if (!isValidCensusData(remoteObj)) return false;
  if (!isValidCensusData(localObj)) return true;
  const rTime = Date.parse(remoteObj.updatedAt || '');
  const lTime = Date.parse(localObj.updatedAt || '');
  if (Number.isFinite(rTime) && Number.isFinite(lTime)) return rTime > lTime;
  return Number.isFinite(rTime);
}

async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = 15000, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA, ...headers }, signal: ctrl.signal });
    const text = await res.text();
    clearTimeout(timer);
    return { status: res.status, text };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function pushToRepo(opts, fetchImpl = fetch) {
  const token = String(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (!token) throw new Error('缺少 GH_TOKEN，无法推送到产物仓库');
  if (!opts.file || !fs.existsSync(opts.file)) throw new Error(`找不到本地文件：${opts.file}`);

  const rawText = fs.readFileSync(opts.file, 'utf8');
  const localObj = JSON.parse(rawText);
  if (!isValidCensusData(localObj)) throw new Error('本地 census-data.json 校验失败，拒绝推送');

  const apiUrl = `https://api.github.com/repos/${opts.repo}/contents/${opts.remotePath}`;
  const authHeaders = {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };

  let existingSha = '';
  const getRes = await fetchJsonWithTimeout(`${apiUrl}?ref=${encodeURIComponent(opts.branch)}`, authHeaders, 15000, fetchImpl);
  if (getRes.status === 200) {
    const meta = JSON.parse(getRes.text);
    existingSha = meta.sha || '';
    if (meta.content) {
      try {
        const remoteText = Buffer.from(String(meta.content).replace(/\s+/g, ''), 'base64').toString('utf8');
        const remoteObj = JSON.parse(remoteText);
        if (isValidCensusData(remoteObj) && coreFingerprint(remoteObj) === coreFingerprint(localObj)) {
          console.log(`✓ ${opts.repo}/${opts.remotePath} 核心统计数据无变化，跳过提交。`);
          return { updated: false };
        }
      } catch (e) {
        // 远程内容解析失败则直接覆写
      }
    }
  } else if (getRes.status !== 404) {
    throw new Error(`查询远程文件失败 (HTTP ${getRes.status}): ${getRes.text.slice(0, 300)}`);
  }

  const body = {
    message: `chore: 更新百度统计快照 (${localObj.endDate || ''})`.trim(),
    content: Buffer.from(rawText, 'utf8').toString('base64'),
    branch: opts.branch
  };
  if (existingSha) body.sha = existingSha;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  const putRes = await fetchImpl(apiUrl, {
    method: 'PUT',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(body),
    signal: ctrl.signal
  });
  const putText = await putRes.text();
  clearTimeout(timer);

  if (putRes.status < 200 || putRes.status >= 300) {
    throw new Error(`更新 ${opts.repo}/${opts.remotePath} 失败 (HTTP ${putRes.status}): ${putText.slice(0, 300)}`);
  }
  console.log(`✓ 已推送最新快照到 ${opts.repo}/${opts.remotePath}`);
  return { updated: true };
}

async function pullNewerSnapshot(opts, fetchImpl = fetch) {
  let localObj = null;
  if (opts.file && fs.existsSync(opts.file)) {
    try { localObj = JSON.parse(fs.readFileSync(opts.file, 'utf8')); } catch (e) { localObj = null; }
  }

  const candidates = [
    `https://raw.githubusercontent.com/${opts.repo}/${opts.branch}/${opts.remotePath}`,
    S3_FALLBACK_URL
  ].filter(Boolean);

  for (const url of candidates) {
    try {
      const res = await fetchJsonWithTimeout(url, { 'Accept': 'application/json' }, 10000, fetchImpl);
      if (res.status !== 200) continue;
      const remoteObj = JSON.parse(res.text);
      if (!isValidCensusData(remoteObj)) continue;
      if (isNewerSnapshot(remoteObj, localObj)) {
        fs.mkdirSync(path.dirname(opts.file), { recursive: true });
        fs.writeFileSync(opts.file, JSON.stringify(remoteObj, null, 2) + '\n', 'utf8');
        console.log(`✓ 已采用线上更新的统计快照（updatedAt=${remoteObj.updatedAt}，来源=${url}）`);
        return { replaced: true, source: url };
      }
      console.log(`✓ 本地统计快照已是最新（local=${localObj && localObj.updatedAt} >= remote=${remoteObj.updatedAt}），无需覆盖。`);
      return { replaced: false, source: url };
    } catch (e) {
      // 某个源拉不到则尝试下一个源，绝不阻塞全站部署
    }
  }
  console.log('! 未能拉取到更新的线上统计快照，保留本地构建产物中的默认快照。');
  return { replaced: false, source: null };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.mode === 'push') {
    await pushToRepo(opts);
  } else if (opts.mode === 'pull-newer') {
    await pullNewerSnapshot(opts);
  } else {
    throw new Error('请指定 --push 或 --pull-newer <file>');
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('✗ publish-census 执行失败：' + (err && err.message ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = {
  isValidCensusData,
  coreFingerprint,
  isNewerSnapshot,
  pushToRepo,
  pullNewerSnapshot
};
