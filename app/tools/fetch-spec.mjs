#!/usr/bin/env node
/**
 * 抓取 CommonMark / GFM 一致性测试语料。
 *
 * 用法（在 app 目录）：
 *   node tools/fetch-spec.mjs           # 缺什么下什么，已存在的跳过
 *   node tools/fetch-spec.mjs --force   # 忽略已有文件，重新下载
 *
 * 输出目录：<repo>/temp/spec/（可用 MDLEAF_SPEC_DIR 覆盖）
 *   commonmark.json  https://spec.commonmark.org/0.31.2/spec.json
 *   gfm.json         https://github.github.com/gfm/spec.json
 *                    └ 该地址目前 404，自动回退 cmark-gfm 官方 test/spec.txt 并转换为同样的 JSON 结构
 *
 * 特性：零依赖、幂等、离线可重跑。
 * GFM 抓不到只打印提示，不影响 CommonMark 主流程（退出码取决于必需语料）。
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = resolve(appRoot, '..');
/** 归档主题目录名（与 app 的父目录同名），保证 temp 落在工作区内。 */
const topic = 'spec';

const SPEC_DIR = process.env.MDLEAF_SPEC_DIR ?? join(workspaceRoot, 'temp', 'spec');

const TARGETS = [
  {
    file: 'commonmark.json',
    label: 'CommonMark 0.31.2',
    required: true,
    sources: [{ url: 'https://spec.commonmark.org/0.31.2/spec.json', kind: 'json' }],
  },
  {
    file: 'gfm.json',
    label: 'GFM 0.29 (cmark-gfm)',
    required: false,
    sources: [
      { url: 'https://github.github.com/gfm/spec.json', kind: 'json' },
      {
        url: 'https://raw.githubusercontent.com/github/cmark-gfm/master/test/spec.txt',
        kind: 'spec-txt',
      },
    ],
  },
];

const FORCE = process.argv.includes('--force');
const TIMEOUT_MS = 60_000;

/** 读取并校验语料：必须是含 markdown/html 的 JSON 数组。 */
function loadCorpus(path) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(data)) throw new Error('顶层不是数组');
  if (data.length === 0) throw new Error('语料为空');
  for (const item of data) {
    if (typeof item?.markdown !== 'string' || typeof item?.html !== 'string') {
      throw new Error('用例缺少 markdown/html 字段');
    }
  }
  return data;
}

function describe(path) {
  return `${(statSync(path).size / 1024).toFixed(1)} KB`;
}

/**
 * 把 cmark-gfm 的 test/spec.txt 转成与 spec.json 相同的结构。
 * 格式：
 *   ``````...```` example   ← 32 个反引号 + " example"
 *   <markdown>
 *   .
 *   <html>
 *   ``````...````
 * 说明：`→` 是制表符占位符（上游 spec_tests.py 同样替换）。
 */
function parseSpecTxt(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const examples = [];
  let section = 'Unspecified';
  let i = 0;
  let example = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = /^(`{3,}|~{3,}) +example(?: +([^\s]+))?\s*$/.exec(line);
    if (fence) {
      const marker = fence[1];
      const extra = (fence[2] ?? '').trim();
      const body = [];
      let j = i + 1;
      while (j < lines.length && (lines[j] ?? '').trim() !== marker) {
        body.push(lines[j] ?? '');
        j += 1;
      }
      const dot = body.indexOf('.');
      const md = (dot === -1 ? body : body.slice(0, dot)).join('\n');
      const html = (dot === -1 ? [] : body.slice(dot + 1)).join('\n');
      example += 1;
      examples.push({
        example,
        section,
        // `example disabled` 的用例与实现无关（cmark 自身也不跑），保留标记交给测试跳过。
        ...(extra ? { extension: extra } : {}),
        ...(extra === 'disabled' ? { disabled: true } : {}),
        markdown: `${md.replace(/→/g, '\t')}\n`,
        html: `${html.replace(/→/g, '\t')}\n`,
      });
      i = j + 1;
      continue;
    }
    const heading = /^#{2,4} +(.*)$/.exec(line);
    if (heading) {
      section = heading[1]
        .replace(/<a\s+name="[^"]*"\s*><\/a>/gi, '')
        .replace(/[`*_]/g, '')
        .trim() || section;
    }
    i += 1;
  }
  return examples;
}

async function fetchText(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'user-agent': 'mdleaf-conformance/0.1 (+https://spec.commonmark.org)' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (error?.name === 'AbortError') break;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 600 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error('unknown fetch error');
}

async function download(target) {
  const dest = join(SPEC_DIR, target.file);
  mkdirSync(SPEC_DIR, { recursive: true });

  if (existsSync(dest) && !FORCE) {
    try {
      const data = loadCorpus(dest);
      console.log(`[spec] 跳过 ${target.file}（已存在，${data.length} 个用例，${describe(dest)}）`);
      return { ...target, ok: true, skipped: true, count: data.length };
    } catch (error) {
      console.warn(`[spec] 已有 ${target.file} 不可用（${error.message}），重新下载`);
    }
  }

  const errors = [];
  for (const source of target.sources) {
    // spec.txt 类源先落地原始文本，后续可离线重跑（网络抖动时不必重新抓）。
    const rawCache = source.kind === 'spec-txt'
      ? join(SPEC_DIR, `${target.file.replace(/\.json$/, '')}-spec.txt`)
      : null;
    try {
      let text;
      if (rawCache && existsSync(rawCache)) {
        text = readFileSync(rawCache, 'utf8');
        console.log(`[spec] 使用本地原始文本 ${rawCache.split(/[\\/]/).pop()}（跳过下载）`);
      } else {
        text = await fetchText(source.url);
        if (rawCache) writeFileSync(rawCache, text, 'utf8');
      }
      let data;
      if (source.kind === 'json') {
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error(`响应不是合法 JSON（前 80 字符：${text.slice(0, 80)}）`);
        }
      } else {
        data = parseSpecTxt(text);
      }
      if (!Array.isArray(data) || data.length === 0) throw new Error('未解析出任何用例');
      for (const item of data) {
        if (typeof item?.markdown !== 'string' || typeof item?.html !== 'string') {
          throw new Error('用例缺少 markdown/html 字段');
        }
      }
      writeFileSync(dest, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
      const via = source.kind === 'json' ? 'spec.json' : 'spec.txt（已转换）';
      console.log(`[spec] 生成 ${target.file} ← ${via}（${data.length} 个用例，${describe(dest)}）`);
      return { ...target, ok: true, skipped: false, count: data.length, via };
    } catch (error) {
      const reason = error?.name === 'AbortError' ? '请求超时（60s）' : error?.message ?? String(error);
      errors.push(`${source.url} → ${reason}`);
      console.warn(`[spec] 源不可用：${source.url}（${reason}）`);
    }
  }

  const error = errors.join(' | ');
  if (target.required) {
    console.error(`[spec] FAILED ${target.label}：${error}`);
    console.error(`[spec] 可手动下载后放到：${dest}`);
    return { ...target, ok: false, error };
  }
  console.warn(`[spec] 跳过可选语料 ${target.label}：${error}`);
  return { ...target, ok: false, optional: true, error };
}

const results = [];
for (const target of TARGETS) results.push(await download(target));

console.log(`[spec] 目录：${SPEC_DIR}`);
for (const r of results) {
  const state = r.ok ? `OK${r.skipped ? '（跳过）' : ''} ${r.count} 用例` : `不可用（${r.error}）`;
  console.log(`[spec]   ${r.file.padEnd(16)} ${r.label.padEnd(18)} ${state}`);
}

const requiredFailed = results.filter((r) => r.required && !r.ok);
if (requiredFailed.length > 0) {
  console.error('[spec] 必需语料缺失，一致性测试将跳过。');
  process.exit(1);
}
console.log('[spec] done.');
