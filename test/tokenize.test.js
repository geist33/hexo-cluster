'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { tokenize, extractText, STOPWORDS } = require('../lib/tokenize');

test('extractText 剥离 front-matter', () => {
  const md = '---\ntitle: 测试\ntags: [a, b]\n---\n正文内容在这里。';
  const out = extractText(md);
  assert.ok(!out.includes('title:'), 'front-matter 应被剥离');
  assert.ok(out.includes('正文内容'));
});

test('extractText 剥离代码块', () => {
  const md = '正文\n\n```js\nconst secret = 1;\n```\n\n后续正文';
  const out = extractText(md);
  assert.ok(!out.includes('secret'), '围栏代码块应被剥离');
  assert.ok(!out.includes('const'), '代码内容不应进入文本');
  assert.ok(out.includes('正文'));
  assert.ok(out.includes('后续正文'));
});

test('extractText 保留链接文字但去掉 URL', () => {
  const md = '参见 [这篇文档](https://example.com/a/b) 和 ![图](https://x.com/y.png)';
  const out = extractText(md);
  assert.ok(out.includes('这篇文档'), '链接文字应保留');
  assert.ok(!out.includes('example.com'), '链接 URL 应去掉');
  assert.ok(!out.includes('x.com'), '图片 URL 应去掉');
});

test('extractText 剥离 Hexo 标签插件', () => {
  const md = '前文 {% asset_img a.png 图 %} 后文';
  const out = extractText(md);
  assert.ok(!out.includes('asset_img'), 'Hexo 标签应被剥离');
  assert.ok(out.includes('前文'));
  assert.ok(out.includes('后文'));
});

test('tokenize 中文双字词正确合并', () => {
  const tokens = tokenize('构建博客，部署到静态网站');
  assert.ok(tokens.includes('构建'), '「构|建」应合并为「构建」');
  assert.ok(tokens.includes('博客'), '「博|客」应合并为「博客」');
  assert.ok(tokens.includes('部署'));
  assert.ok(tokens.includes('静态'));
});

test('tokenize 不会跨词过度合并', () => {
  const tokens = tokenize('构建博客');
  assert.ok(!tokens.includes('构建博客'), '不应把「构建博客」并成一个词');
});

test('tokenize 拉丁词整体保留（不拆 camelCase）', () => {
  const tokens = tokenize('用 GitHub 和 JavaScript 写代码');
  assert.ok(tokens.includes('github'), 'GitHub 不应被拆成 git|hub');
  assert.ok(tokens.includes('javascript'));
  assert.ok(!tokens.includes('git'));
  assert.ok(!tokens.includes('hub'));
});

test('tokenize 过滤停用词', () => {
  const tokens = tokenize('这篇文章是关于我们的一个测试');
  assert.ok(!tokens.includes('这个'));
  assert.ok(!tokens.includes('文章'));
  assert.ok(!tokens.includes('我们'));
  assert.ok(tokens.includes('测试'));
});

test('tokenize 保留停用词选项', () => {
  const tokens = tokenize('这个测试', { keepStopwords: true });
  assert.ok(tokens.includes('这个'), 'keepStopwords 时应保留');
});

test('tokenize 过滤单字', () => {
  const tokens = tokenize('一 二 三 测试', { minLength: 2 });
  assert.ok(!tokens.includes('一'));
  assert.ok(!tokens.includes('二'));
  assert.ok(tokens.includes('测试'));
});

test('tokenize 空输入返回空数组', () => {
  assert.deepStrictEqual(tokenize(''), []);
  assert.deepStrictEqual(tokenize('   \n\n  '), []);
  assert.deepStrictEqual(tokenize(null), []);
  assert.deepStrictEqual(tokenize(undefined), []);
});

test('tokenize 标点不进入结果', () => {
  const tokens = tokenize('测试，。！？；：（）【】「」');
  assert.deepStrictEqual(tokens, ['测试']);
});

test('STOPWORDS 是 Set 且非空', () => {
  assert.ok(STOPWORDS instanceof Set);
  assert.ok(STOPWORDS.size > 100, '停用词应足够多');
  assert.ok(STOPWORDS.has('这个'));
  assert.ok(STOPWORDS.has('the'));
});

test('tokenize 中英混排', () => {
  const tokens = tokenize('用 Node.js 做静态网站生成');
  assert.ok(tokens.includes('node.js'));
  assert.ok(tokens.includes('静态'));
  assert.ok(tokens.includes('网站'));
});
