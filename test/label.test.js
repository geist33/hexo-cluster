'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { buildIndex } = require('../lib/tfidf');
const { labelClusters } = require('../lib/label');

function post(title, text) {
  return { id: title, title, text, date: '2026-01-01', tags: [], categories: [], path: '/' + title };
}

test('labelClusters 给每个簇都命名', () => {
  const posts = [
    post('前端开发', '组件 渲染 浏览器 CSS 布局 响应式'),
    post('前端工程', '组件 渲染 打包 构建 模块 依赖'),
    post('数据库', '索引 事务 查询 优化 缓存 存储'),
    post('数据库设计', '索引 事务 查询 优化 存储 表结构'),
  ];
  const idx = buildIndex(posts);
  const assignments = [0, 0, 1, 1];
  const labels = labelClusters(idx, assignments, 2);
  assert.strictEqual(labels.length, 2);
  for (const l of labels) {
    assert.ok(l.label && l.label.length > 0);
    assert.ok(Array.isArray(l.terms));
    assert.ok(l.terms.length > 0);
  }
});

test('labelClusters 标签来自簇内高频词', () => {
  const posts = [
    post('前端开发', '组件 渲染 浏览器 CSS 布局 响应式'),
    post('前端工程', '组件 渲染 打包 构建 模块 依赖'),
    post('数据库', '索引 事务 查询 优化 缓存 存储'),
    post('数据库设计', '索引 事务 查询 优化 存储 表结构'),
  ];
  const idx = buildIndex(posts);
  const labels = labelClusters(idx, [0, 0, 1, 1], 2);
  const all = labels.map(l => l.label).join(' ');
  assert.ok(/组件|渲染|前端|打包/.test(all), '前端簇应含前端相关词，实际: ' + all);
  assert.ok(/索引|事务|查询|数据库/.test(all), '数据库簇应含数据库相关词，实际: ' + all);
});

test('labelClusters 不选中只在单篇出现的词', () => {
  // 「咖啡」只在一篇里出现，不应成为簇标签
  const posts = [
    post('前端一', '组件 渲染 浏览器 咖啡'),
    post('前端二', '组件 渲染 打包 构建'),
    post('前端三', '组件 渲染 模块 依赖'),
    post('前端四', '组件 渲染 状态 管理'),
  ];
  const idx = buildIndex(posts);
  const labels = labelClusters(idx, [0, 0, 0, 0], 1);
  assert.ok(!labels[0].label.includes('咖啡'), '单篇词不应成为标签: ' + labels[0].label);
});

test('labelClusters 去重互相包含的词', () => {
  const posts = [
    post('前端开发一', '前端开发 组件 渲染'),
    post('前端开发二', '前端开发 组件 打包'),
  ];
  const idx = buildIndex(posts);
  const labels = labelClusters(idx, [0, 0], 1);
  const label = labels[0].label;
  // 「前端」与「前端开发」不应同时出现
  if (label.includes('前端') && label.includes('前端开发')) {
    assert.fail('不应同时包含互相包含的词: ' + label);
  }
});

test('labelClusters 空簇不崩', () => {
  const posts = [post('前端', '组件 渲染 浏览器'), post('后端', '索引 事务 查询')];
  const idx = buildIndex(posts);
  const labels = labelClusters(idx, [0, 1], 3);
  assert.strictEqual(labels.length, 3);
  assert.ok(labels[2].label, '空簇也要有标签');
});

test('labelClusters 单篇文章簇有标签', () => {
  const posts = [post('前端', '组件 渲染 浏览器'), post('后端', '索引 事务 查询')];
  const idx = buildIndex(posts);
  const labels = labelClusters(idx, [0, 1], 2);
  for (const l of labels) {
    assert.ok(l.label && l.label !== '未命名主题');
  }
});

test('labelClusters 返回 lift 与 score', () => {
  const posts = [
    post('前端一', '组件 渲染 浏览器 CSS'),
    post('前端二', '组件 渲染 打包 构建'),
  ];
  const idx = buildIndex(posts);
  const labels = labelClusters(idx, [0, 0], 1);
  for (const t of labels[0].terms) {
    assert.ok(typeof t.term === 'string');
    assert.ok(typeof t.score === 'number');
    assert.ok(typeof t.lift === 'number');
    assert.ok(t.lift >= 1, 'lift 应 >= 1');
  }
});
