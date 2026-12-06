'use strict';

/**
 * 用合成文章跑通完整 pipeline，验证：
 *   1. TF-IDF 索引能建起来
 *   2. 聚类能把主题相同的文章分到一组
 *   3. 标签命名能反映主题
 *   4. 报告与星图数据格式正确
 *
 * 运行：node test/manual/check-pipeline.js
 */

const { run } = require('../../lib/pipeline');
const { renderReport } = require('../../lib/report');

// 造 4 组主题明确的假文章，每篇用该主题的词汇写一段话
const topics = [
  {
    name: '前端开发',
    words: [
      'React', 'Vue', '组件', '状态管理', 'CSS', '样式', '布局', '响应式', '浏览器',
      'DOM', '事件', '渲染', '虚拟DOM', 'JSX', '钩子', '生命周期', 'props', 'state',
    ],
  },
  {
    name: '后端与数据库',
    words: [
      '数据库', '索引', '查询', '事务', '并发', '锁', '缓存', 'Redis', 'MySQL',
      'PostgreSQL', '表结构', '迁移', '连接池', '主从', '分库分表', 'SQL', '优化',
    ],
  },
  {
    name: '机器学习',
    words: [
      '模型', '训练', '特征', '梯度', '损失函数', '过拟合', '正则化', '神经网络',
      '卷积', '注意力', '向量', '嵌入', '聚类', '分类', '回归', '准确率', '评估',
    ],
  },
  {
    name: '生活随笔',
    words: [
      '今天', '天气', '散步', '咖啡', '书', '电影', '音乐', '朋友', '旅行', '城市',
      '心情', '早晨', '夜晚', '街道', '窗', '雨', '阳光', '安静',
    ],
  },
];

function makePost(topic, idx) {
  // 每篇文章随机抽 12-16 个该主题的词，重复几次模拟正文
  const picked = [];
  for (let i = 0; i < 14; i += 1) {
    picked.push(topic.words[(idx * 7 + i * 3) % topic.words.length]);
  }
  // 加一点通用词作为噪声
  const noise = ['然后', '所以', '这个', '其实', '感觉', '时候', '东西'];
  const body = [];
  for (let r = 0; r < 6; r += 1) {
    body.push(picked.join('，'));
    body.push(noise[r % noise.length]);
  }

  return {
    id: `post-${topic.name}-${idx}`,
    title: `${topic.name}笔记 ${idx + 1}`,
    date: `2026-0${(idx % 9) + 1}-01`,
    tags: [topic.name],
    categories: [],
    path: `/posts/post-${idx}`,
    content: `---\ntitle: test\n---\n\n${body.join('。')}`,
  };
}

const posts = [];
topics.forEach((t) => {
  for (let i = 0; i < 8; i += 1) posts.push(makePost(t, i));
});

console.log(`构造 ${posts.length} 篇假文章，4 个真实主题\n`);

const t0 = Date.now();
const result = run(posts, { method: 'kmeans', kMin: 2, kMax: 8, seed: 42 });
const elapsed = Date.now() - t0;

console.log(`=== 运行结果（${elapsed}ms）===`);
console.log(`方法: ${result.meta.method}, k=${result.meta.k}, silhouette=${result.meta.silhouette}`);
console.log(`词表: ${result.meta.vocabSize}, 文章: ${result.meta.postCount}\n`);

console.log('=== 簇标签 ===');
for (const c of result.clusters) {
  console.log(`  簇${c.id}: "${c.label}" (${c.postCount} 篇)  词: ${c.terms.map((t) => t.term).join(', ')}`);
}

// 验证：同主题的文章是否被分到同一簇
console.log('\n=== 聚类准确性验证 ===');
const truthOf = (id) => {
  for (const t of topics) if (id.includes(t.name)) return t.name;
  return 'unknown';
};

const clusterToTopics = new Map();
for (let i = 0; i < result.index.posts.length; i += 1) {
  const p = result.index.posts[i];
  const c = result.assignments[i];
  const topic = truthOf(p.id);
  if (!clusterToTopics.has(c)) clusterToTopics.set(c, new Map());
  const m = clusterToTopics.get(c);
  m.set(topic, (m.get(topic) || 0) + 1);
}

let totalCorrect = 0;
let totalPosts = 0;
for (const [c, topicMap] of [...clusterToTopics].sort((a, b) => a[0] - b[0])) {
  const entries = [...topicMap].sort((a, b) => b[1] - a[1]);
  const dominant = entries[0];
  const sum = entries.reduce((s, [, n]) => s + n, 0);
  totalCorrect += dominant[1];
  totalPosts += sum;
  const purity = ((dominant[1] / sum) * 100).toFixed(0);
  console.log(
    `  簇${c}: 主主题="${dominant[0]}" ${dominant[1]}/${sum} (${purity}%)  分布: ${entries
      .map(([t, n]) => `${t}:${n}`)
      .join(' ')}`,
  );
}
console.log(`\n总体纯度: ${((totalCorrect / totalPosts) * 100).toFixed(1)}%`);

// 验证星图数据
console.log('\n=== 星图数据 ===');
const g = result.graph;
console.log(`节点: ${g.nodes.length}, 连线: ${g.links.length}, 簇: ${g.clusters.length}`);
console.log(`节点示例:`, JSON.stringify(g.nodes[0], null, 2).slice(0, 400));
console.log(`连线示例:`, JSON.stringify(g.links[0]));
console.log(`簇示例:`, JSON.stringify(g.clusters[0]));

// 验证坐标范围
const xs = g.nodes.map((n) => n.x);
const ys = g.nodes.map((n) => n.y);
console.log(
  `坐标范围: x [${Math.min(...xs).toFixed(2)}, ${Math.max(...xs).toFixed(2)}] y [${Math.min(...ys).toFixed(2)}, ${Math.max(...ys).toFixed(2)}]`,
);

// 验证报告渲染
console.log('\n=== 报告渲染 ===');
const md = renderReport(result.report, { siteTitle: 'geist' });
console.log(`报告长度: ${md.length} 字符, ${md.split('\n').length} 行`);
console.log('\n--- 报告前 40 行 ---');
console.log(md.split('\n').slice(0, 40).join('\n'));
