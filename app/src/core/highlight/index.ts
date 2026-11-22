import { escapeHtml } from '../util.js';
import { scanCode, Tokens } from './engine.js';
import { codeConfigFor, scanCss, scanDiff, scanHtml, scanIni, scanMarkdown, scanShell, scanYaml } from './langs.js';

/** 语言别名表：每组第一个词是扫描器键，其余为别名（含常见扩展名写法）。 */
const ALIAS_GROUPS =
  'js js javascript mjs cjs es6 ecmascript node|ts ts typescript mts cts|jsx jsx|tsx tsx|' +
  'json json jsonc json5 geojson|yaml yaml yml|ini ini toml cfg conf config properties editorconfig gitconfig env|' +
  'python python py python3 gyp|sh sh shell bash zsh ksh fish console shellsession|' +
  'html html htm xml xhtml svg vue rss xsl|css css scss sass less|md md markdown mdx mkd|' +
  'rust rust rs|go go golang|java java|sql sql mysql postgres postgresql sqlite plsql|' +
  'c c h|cpp cpp c++ cc cxx hpp hxx objc objective-c|diff diff patch udiff';

const ALIASES = new Map<string, string>();
for (const group of ALIAS_GROUPS.split('|')) {
  const [key, ...names] = group.split(' ');
  for (const name of names) ALIASES.set(name, key);
}

/** 归一化：小写、去 `language-` 前缀、去 `{.js}` 一类包裹。 */
function normalizeLang(lang: string | null): string {
  if (lang === null) return '';
  const key = lang
    .trim()
    .toLowerCase()
    .replace(/^language-/, '')
    .replace(/^[.{]+/, '')
    .replace(/[}]+$/, '');
  return ALIASES.get(key) ?? '';
}

/**
 * 高亮入口。返回已转义的 HTML 片段（不含外层 <pre><code>）。
 *
 * - token 固定用 11 种 `<span class="tok-xxx">`；
 * - 未知语言（含 null）退化为纯转义文本；
 * - 线性单遍扫描，无嵌套量词回溯；未闭合的字符串/注释不破坏后续输出。
 */
export function highlight(code: string, lang: string | null): string {
  const key = normalizeLang(lang);
  if (key.length === 0) return escapeHtml(code);

  const tokens = new Tokens();
  switch (key) {
    case 'sh':
      scanShell(code, tokens);
      break;
    case 'html':
      scanHtml(code, tokens);
      break;
    case 'css':
      scanCss(code, tokens);
      break;
    case 'md':
      scanMarkdown(code, tokens);
      break;
    case 'yaml':
      scanYaml(code, tokens);
      break;
    case 'ini':
      scanIni(code, tokens);
      break;
    case 'diff':
      scanDiff(code, tokens);
      break;
    default: {
      const config = codeConfigFor(key);
      if (config === null) return escapeHtml(code);
      scanCode(code, config, tokens);
      break;
    }
  }
  return tokens.done();
}
