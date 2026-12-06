'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { run } = require('../lib/pipeline');
const { renderReport } = require('../lib/report');

const TOPICS = {
  frontend: ['前端开发', '组件 渲染 浏览器 CSS 布局 响应式 交互 状态 管理 路由', '打包 构建 模块 依赖 体积 优化 缓存 首屏'],
  backend: ['后端服务', '数据库 索引 事务 查询 优化 缓存 连接池 并发', '接口 设计 REST 鉴权 限流 幂等 分布式'],
  ml: ['机器学习', '模型 训练 特征 损失 函数 梯度 下降 过拟合 正则化', '超参数 调优 验证 集 评估 指标 混淆 矩阵'],
  life: ['生活随笔', '周末 散步 街道 咖啡 书店 安静 心情 记录 照片', '旅行 城市 夜晚 灯光 朋友 聊天 回忆 感受'],
};

function makePosts(n) {
  const out = [];
  const keys = Object.keys(TOPICS);
  for (let i = 0; i < n; i++) {
    const key = keys[i % keys.length];
    const t = TOPICS[key];
    out.push({
      id: 'p' + i,
      title: t[0],
      text: t[1] + ' ' + t[2],
      date: '2026-01-0' + ((i % 9) + 1),
      tags: [t[0]],
      categories: [],
      path: '/posts/p' + i + '/',
    });
  }
  return out;
}

test('run 基本输出结构', () => {
  const r = run(makePosts(16));
  assert.ok(r.index);
  // assignments 是 Int32Array（省内存），不是普通数组
  assert.strictEqual(r.assignments.length, r.index.posts.length);
  assert.strictEqual(r.assignments.length, r.index.posts.length);
  assert.ok(Array.isArray(r.clusters));
  assert.ok(r.clusters.length >= 1);
  assert.ok(r.graph);
  assert.ok(Array.isArray(r.graph.nodes));
  assert.ok(Array.isArray(r.graph.links));
  assert.ok(r.report);
  assert.ok(r.meta);
});

test('run 文章数少于 4 时直接 1 簇', () => {
  const r = run(makePosts(3));
  assert.strictEqual(r.meta.k, 1);
  assert.strictEqual(r.clusters.length, 1);
});

test('run 同种子结果完全一致', () => {
  const posts = makePosts(20);
  const a = run(posts, { seed: 42 });
  const b = run(posts, { seed: 42 });
  assert.deepStrictEqual(a.assignments, b.assignments);
  assert.deepStrictEqual(a.clusters.map(c => c.label), b.clusters.map(c => c.label));
});

test('run 能分开 4 个主题', () => {
  const r = run(makePosts(24), { k: 4 });
  assert.strictEqual(r.clusters.length, 4);
  // 每簇的成员应主要来自同一主题
  let pure = 0;
  for (const c of r.report.clusters) {
    const titles = c.posts.map(m => m.title);
    const counts = {};
    for (const t of titles) counts[t] = (counts[t] || 0) + 1;
    const max = Math.max(...Object.values(counts));
    if (max === titles.length) pure++;
  }
  assert.strictEqual(pure, 4, '4 个簇应都是纯的，实际 ' + pure);
});

test('run 图节点包含必要字段', () => {
  const r = run(makePosts(12));
  const n = r.graph.nodes[0];
  assert.ok(typeof n.id === 'string');
  assert.ok(typeof n.title === 'string');
  assert.ok(typeof n.x === 'number');
  assert.ok(typeof n.y === 'number');
  assert.ok(typeof n.cluster === 'number');
  assert.ok(typeof n.size === 'number');
  assert.ok(typeof n.path === 'string');
});

test('run 图坐标归一化在 [-1,1]', () => {
  const r = run(makePosts(12));
  for (const n of r.graph.nodes) {
    assert.ok(n.x >= -1.001 && n.x <= 1.001, 'x 越界: ' + n.x);
    assert.ok(n.y >= -1.001 && n.y <= 1.001, 'y 越界: ' + n.y);
  }
});

test('run 簇标签非空且不是「未命名」', () => {
  const r = run(makePosts(24), { k: 4 });
  for (const c of r.clusters) {
    assert.ok(c.label && c.label.length > 0, '簇标签不能为空');
    assert.ok(!c.label.includes('未命名'), '不应出现未命名主题: ' + c.label);
  }
});

test('run 报告含作者主权声明', () => {
  const r = run(makePosts(16));
  const md = renderReport(r.report, { siteTitle: '测试博客' });
  assert.ok(md.includes('不会修改任何文章'), '报告必须声明不修改文章');
  assert.ok(md.includes('测试博客'));
  assert.ok(md.includes('轮廓系数'));
});

test('run 报告每簇都有分类建议', () => {
  const r = run(makePosts(24), { k: 4 });
  const md = renderReport(r.report);
  assert.ok(md.includes('categories:'), '应提供可复制的 YAML 片段');
  assert.strictEqual((md.match(/categories:/g) || []).length, 4);
});

test('run 报告置信度在 0..1', () => {
  const r = run(makePosts(24), { k: 4 });
  for (const c of r.report.clusters) {
    for (const m of c.posts) {
      assert.ok(m.confidence >= 0 && m.confidence <= 1, '置信度越界: ' + m.confidence);
    }
  }
});

test('run 空输入不崩', () => {
  const r = run([]);
  assert.strictEqual(r.meta.postCount, 0);
  assert.strictEqual(r.graph.nodes.length, 0);
});

test('run hierarchical 方法可用', () => {
  const r = run(makePosts(16), { method: 'hierarchical', k: 4 });
  assert.strictEqual(r.meta.method, 'hierarchical');
  assert.strictEqual(r.clusters.length, 4);
});

test('run 连线不重复', () => {
  const r = run(makePosts(24), { k: 4 });
  const seen = new Set();
  for (const l of r.graph.links) {
    const key = [l.source, l.target].sort().join('|');
    assert.ok(!seen.has(key), '重复连线: ' + key);
    seen.add(key);
  }
});

test('run 连线权重在 0..1', () => {
  const r = run(makePosts(24), { k: 4 });
  for (const l of r.graph.links) {
    assert.ok(l.weight > 0 && l.weight <= 1, '权重越界: ' + l.weight);
  }
});
