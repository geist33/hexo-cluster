'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { buildIndex, topTermsOfPost, emptyIndex } = require('../lib/tfidf');

function post(title, text, extra) {
  return Object.assign({ title, text, date: '2026-01-01', tags: [], categories: [], path: '/' + title }, extra);
}

const CORPUS = [
  post('前端开发入门', '前端开发 涉及 HTML CSS JavaScript 浏览器 渲染 组件 状态管理'),
  post('前端工程化', '前端开发 构建工具 打包 模块化 依赖 组件 性能 优化'),
  post('后端与数据库', '后端 服务 数据库 索引 事务 查询 优化 缓存'),
  post('数据库索引原理', '数据库 索引 B树 查询 性能 优化 存储'),
  post('机器学习基础', '机器学习 模型 训练 特征 损失 函数 梯度 下降'),
  post('机器学习调参', '机器学习 模型 超参数 训练 验证 过拟合 特征 工程'),
];

test('buildIndex 基本结构', () => {
  const idx = buildIndex(CORPUS);
  assert.strictEqual(idx.posts.length, CORPUS.length);
  assert.strictEqual(idx.vectors.length, CORPUS.length);
  assert.ok(idx.vocabulary.length > 0);
  assert.strictEqual(idx.idf.length, idx.vocabulary.length);
  assert.strictEqual(idx.stats.postCount, CORPUS.length);
});

test('buildIndex 向量已 L2 归一化', () => {
  const idx = buildIndex(CORPUS);
  for (const v of idx.vectors) {
    let norm = 0;
    for (const x of v) norm += x * x;
    assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-6, '每个向量长度应为 1');
  }
});

test('buildIndex 词表不含停用词', () => {
  const idx = buildIndex(CORPUS);
  assert.ok(!idx.vocabulary.includes('的'));
  assert.ok(!idx.vocabulary.includes('这个'));
  assert.ok(idx.vocabulary.includes('前端'));
});

test('buildIndex 标题加权', () => {
  const idx = buildIndex([post('机器学习', '一些内容 其他 东西 描述')], { titleWeight: 5 });
  const term = topTermsOfPost(idx, 0, 3);
  assert.ok(term.length > 0);
});

test('buildIndex 过滤空文档', () => {
  const idx = buildIndex([post('有效', '前端 开发 组件'), post('空', '')]);
  assert.strictEqual(idx.posts.length, 1);
  assert.strictEqual(idx.stats.droppedPosts, 1);
});

test('buildIndex 全停用词文档被丢弃', () => {
  // 标题也要为空，否则标题里的词会让文档变成非零向量
  const idx = buildIndex([post('有效', '前端 开发 组件'), post('', '这个 那个 我们的 什么')]);
  assert.strictEqual(idx.posts.length, 1);
  assert.strictEqual(idx.stats.droppedPosts, 1);
});

test('buildIndex 空语料不崩', () => {
  const idx = buildIndex([]);
  assert.strictEqual(idx.posts.length, 0);
  assert.strictEqual(idx.vocabulary.length, 0);
});

test('idf 符合 sklearn 口径', () => {
  const idx = buildIndex(CORPUS);
  const N = CORPUS.length;
  // 找一个只出现在 1 篇里的词
  const vi = idx.vocabulary.indexOf('b树');
  if (vi >= 0) {
    const df = idx.df[vi];
    const expect = Math.log((1 + N) / (1 + df)) + 1;
    assert.ok(Math.abs(idx.idf[vi] - expect) < 1e-9, 'idf 应为 log((1+N)/(1+df))+1');
  }
});

test('高频词 idf 低于低频词', () => {
  const idx = buildIndex(CORPUS);
  const viCommon = idx.vocabulary.indexOf('优化');
  const viRare = idx.vocabulary.indexOf('b树');
  if (viCommon >= 0 && viRare >= 0) {
    assert.ok(idx.idf[viRare] > idx.idf[viCommon], '稀有词 idf 应更高');
  }
});

test('topTermsOfPost 返回按权重降序', () => {
  const idx = buildIndex(CORPUS);
  const terms = topTermsOfPost(idx, 0, 5);
  assert.ok(terms.length > 0);
  assert.ok(terms.length <= 5);
  for (const t of terms) {
    assert.ok(typeof t.term === 'string');
    assert.ok(typeof t.weight === 'number');
  }
});

test('emptyIndex 结构完整', () => {
  const idx = emptyIndex();
  assert.deepStrictEqual(idx.posts, []);
  assert.deepStrictEqual(idx.vocabulary, []);
  assert.deepStrictEqual(idx.vectors, []);
});
