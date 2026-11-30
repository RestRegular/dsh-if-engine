// 测试基础设施：目标模块未落盘时自动注册 skip，落盘后同一命令转为真执行。
// 零 npm 依赖、零 DSH 依赖，仅用 Node 标准库。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

/** 加载仓库内 ESM 模块；文件不存在返回 null。 */
export async function loadModule(relPath) {
  const abs = path.resolve(ROOT, relPath);
  if (!existsSync(abs)) return null;
  return import(pathToFileURL(abs).href);
}

/**
 * 按候选名挑导出函数。架构文档只规定文件路径、契约只固定 reduce 签名，
 * 其余导出名未冻结（见 TEST_PLAN 的 F-01），故测试侧做多候选兼容。
 */
export function pick(mod, ...names) {
  if (!mod) return null;
  for (const name of names) {
    if (typeof mod[name] === 'function') return mod[name];
  }
  return null;
}

/** 模块到位则注册正常用例，否则注册 skip 用例。 */
export function registerTest(mod, name, fn, opts) {
  if (mod) test(name, opts ?? {}, fn);
  else test.skip(name, opts ?? {}, fn);
}

/** 递归收集源码文件（相对仓库根）。 */
export function listSourceFiles(relDir) {
  const abs = path.resolve(ROOT, relDir);
  if (!existsSync(abs)) return [];
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js') || name.endsWith('.mjs')) {
        out.push(path.relative(ROOT, p).split(path.sep).join('/'));
      }
    }
  };
  walk(abs);
  return out;
}

/** 去掉注释再扫描，避免把「本文件禁用 Math.random」这类文档注释误报为违规。 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** 静态扫描非确定性来源（契约 H3 / §1 硬约束）。 */
export function scanForbiddenSources(relDirs, patterns) {
  const hits = [];
  for (const dir of relDirs) {
    for (const rel of listSourceFiles(dir)) {
      const text = stripComments(readFileSync(path.resolve(ROOT, rel), 'utf8'));
      for (const { label, re } of patterns) {
        re.lastIndex = 0;
        if (re.test(text)) hits.push({ file: rel, label });
      }
    }
  }
  return hits;
}

/** 深冻结，用于验证「不修改输入对象」的硬约束（契约 §1 / §14.2）。 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/** 从 Result / ReduceResult 中提取错误码，兼容 ok:false 与直接 code 两种风格。 */
export function errorCode(result) {
  return result?.error?.code ?? result?.error ?? result?.code ?? null;
}

/** 把校验结果里的错误压成可断言文本。 */
export function errorText(result) {
  const err = result?.error ?? result;
  return JSON.stringify(err?.detail ?? err?.message ?? err ?? result);
}
