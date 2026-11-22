import assert from 'node:assert/strict';
import test from 'node:test';
import { highlight } from '../dist/core/highlight/index.js';

const unescape = (value) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** 去掉 span 外壳、还原实体，用于验证「高亮不改变源码文本」。 */
const textOf = (html) => unescape(html.replace(/<\/?span[^>]*>/g, ''));

const TOKENS = ['com', 'str', 'num', 'key', 'fn', 'typ', 'var', 'op', 'tag', 'attr', 'builtin'];
const TOKEN_RE = new RegExp(`class="tok-(?:${TOKENS.join('|')})"`, 'g');

test('js：关键字 / 字符串 / 注释 / 数字各自包裹', () => {
  const out = highlight('const n = 42; // note\nconst s = "hi";\n', 'js');
  assert.match(out, /<span class="tok-key">const<\/span>/);
  assert.match(out, /<span class="tok-num">42<\/span>/);
  assert.match(out, /<span class="tok-com">\/\/ note<\/span>/);
  assert.match(out, /<span class="tok-str">"hi"<\/span>/);
});

test('js：函数名与内建对象着色', () => {
  const out = highlight('console.log(foo(1));', 'js');
  assert.match(out, /<span class="tok-builtin">console<\/span>/);
  assert.match(out, /<span class="tok-fn">log<\/span>/);
  assert.match(out, /<span class="tok-fn">foo<\/span>/);
});

test('所有 span 类名都在固定的 11 种之内', () => {
  const samples = [
    ['js', 'const a = `t${1}`; class A {}\n'],
    ['python', '@dec\ndef f(x: int) -> str:\n    return f"{x}"\n'],
    ['rust', 'fn main() { let r = r#"a"b"#; }\n'],
    ['html', '<div class="x">t</div>\n'],
    ['css', ':root { --a: #fff; }\n'],
    ['yaml', 'a: 1\nb: "x"\n'],
    ['diff', '@@ -1 +1 @@\n-a\n+b\n'],
  ];
  for (const [lang, code] of samples) {
    const out = highlight(code, lang);
    for (const found of out.match(TOKEN_RE) ?? []) {
      const name = /tok-([a-z]+)/.exec(found)[1];
      assert.ok(TOKENS.includes(name), `${lang} 出现非法 token 类名 ${name}`);
    }
  }
});

test('HTML 一律转义，不产生可执行标签', () => {
  const code = '<script>alert(1)</script> & <b>';
  const out = highlight(code, 'js');
  assert.doesNotMatch(out, /<script/i);
  assert.doesNotMatch(out, /<\/script/i);
  assert.match(out, /&lt;/);
  assert.match(out, /&gt;/);
  assert.match(out, /&amp;/);
  // 除自身 span 外不允许出现裸标签
  assert.doesNotMatch(out, /<(?!\/?span\b)/);
  assert.equal(textOf(out), code);

  // 未知语言同样只做转义
  assert.doesNotMatch(highlight(code, 'nope'), /<(?!\/?span\b)/);
});

test('未知语言与 null 退化为纯转义文本', () => {
  const code = 'const x = 1 < 2 && "s";';
  assert.equal(highlight(code, 'brainfuck'), highlight(code, null));
  assert.equal(highlight(code, 'brainfuck'), 'const x = 1 &lt; 2 &amp;&amp; "s";');
  assert.doesNotMatch(highlight(code, 'nonsense'), /<span/);
});

test('别名生效：javascript/py/shell/yml/tsx/c++ 等', () => {
  const js = 'const a = 1;\n';
  assert.equal(highlight(js, 'js'), highlight(js, 'javascript'));
  assert.equal(highlight(js, 'js'), highlight(js, 'JS'));

  const py = 'def f():\n    return 1\n';
  assert.equal(highlight(py, 'python'), highlight(py, 'py'));

  const sh = 'echo hi\n';
  assert.equal(highlight(sh, 'bash'), highlight(sh, 'shell'));
  assert.equal(highlight(sh, 'bash'), highlight(sh, 'sh'));

  const yaml = 'a: 1\n';
  assert.equal(highlight(yaml, 'yaml'), highlight(yaml, 'yml'));

  const cpp = 'class A {};\n';
  assert.equal(highlight(cpp, 'cpp'), highlight(cpp, 'c++'));

  const tsx = 'const a = <div />;\n';
  assert.equal(highlight(tsx, 'tsx'), highlight(tsx, 'TSX'));
});

test('python：三引号、装饰器、类型注解', () => {
  const out = highlight('@app.route("/x")\ndef f(n: int) -> int:\n    """doc"""\n    return n\n', 'python');
  assert.match(out, /<span class="tok-builtin">@app\.route<\/span>/);
  assert.match(out, /<span class="tok-fn">f<\/span>/);
  assert.match(out, /<span class="tok-typ">int<\/span>/);
  assert.match(out, /<span class="tok-str">"""doc"""<\/span>/);
});

test('未闭合字符串 / 注释 / 围栏不破坏输出文本', () => {
  const cases = [
    ['js', "const s = 'unterminated\nlet x = 1;"],
    ['js', '/* unterminated\nconst y = 2;'],
    ['js', 'const t = `open ${x'],
    ['python', 'x = """unterminated\ny = 1\n'],
    ['rust', "fn f<'a>(x: &'a str) {}"],
    ['html', '<div class="unclosed'],
    ['yaml', 'a: "unclosed\n'],
    ['md', '```\nunclosed fence\n'],
  ];
  for (const [lang, code] of cases) {
    assert.equal(textOf(highlight(code, lang)), code, `${lang} 文本被改变`);
  }
  // rust 生命周期 'a 不应被当成字符串吞掉后面的代码
  assert.match(highlight("fn f<'a>(x: &'a str) {}", 'rust'), /<span class="tok-key">fn<\/span>/);
});

test('各语言高亮后文本与源码完全一致（可逆）', () => {
  const samples = [
    ['js', 'if (a < b) return `x${y}` / 2; // c\n'],
    ['ts', 'interface U { id: number }\nconst f = <T,>(x: T): T[] => [x];\n'],
    ['json', '{"a": 1, "b": [true, null, 2.5e3]}\n'],
    ['python', 's = f"v={n}"  # c\n'],
    ['bash', 'echo "$HOME" | grep -q x && echo ok\n'],
    ['html', '<!DOCTYPE html>\n<p class="a">t &amp; u</p>\n'],
    ['css', '.a > b:hover { color: #fff; }\n'],
    ['md', '# T\n- [x] a **b** `c`\n'],
    ['rust', 'let s = r#"a"b"#;\nlet c = \'x\';\n'],
    ['go', 's := `raw\nstring`\n'],
    ['java', 'char c = \'a\'; String s = "x";\n'],
    ['sql', "SELECT * FROM t WHERE a LIKE '%x%';\n"],
    ['yaml', 'a: 1\nb: "x" # c\n'],
    ['c', '#include <stdio.h>\nint main() { return 0; }\n'],
    ['cpp', 'std::vector<int> v;\n'],
    ['diff', '--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n'],
    ['ini', '[s]\na = 1\n'],
    ['md', '```js\nconst a = 1;\n```\n'],
    ['js', ''],
  ];
  for (const [lang, code] of samples) assert.equal(textOf(highlight(code, lang)), code, lang);
});

test('json：对象键用 tok-attr，字面量用 tok-key', () => {
  const out = highlight('{"key": true, "n": null}', 'json');
  assert.match(out, /<span class="tok-attr">"key"<\/span>/);
  assert.match(out, /<span class="tok-key">true<\/span>/);
  assert.match(out, /<span class="tok-key">null<\/span>/);
});
