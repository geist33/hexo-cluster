'use strict';

/**
 * 生成一个独立的星图 HTML 文件，用于本地预览与截图验证。
 * 运行：node test/manual/make-starmap.js [outfile] [engine]
 */

const fs = require('fs');
const path = require('path');

const { run } = require('../../lib/pipeline');
const { renderStarmapHTML } = require('../../lib/starmap');

const outFile = process.argv[2] || path.join(__dirname, 'starmap-preview.html');
const engine = process.argv[3] || 'lite';

// ---- 造数据：5 个主题，共 60 篇 ----
const topics = [
  {
    name: '前端开发',
    color: 'front',
    words: ['React', 'Vue', '组件', '状态管理', 'CSS', '样式', '布局', '响应式', '浏览器', 'DOM', '事件', '渲染', '虚拟DOM', 'JSX', '钩子', '生命周期', 'props', 'state', '打包', '构建'],
    titles: ['React 状态管理方案对比', 'CSS Grid 实战笔记', '虚拟 DOM 到底快在哪', '响应式布局的三种思路', '组件设计的分层原则'],
  },
  {
    name: '后端架构',
    color: 'backend',
    words: ['数据库', '索引', '查询', '事务', '并发', '锁', '缓存', 'Redis', 'MySQL', '表结构', '迁移', '连接池', '主从', '分库分表', 'SQL', '优化', '接口', '服务', '网关', '限流'],
    titles: ['MySQL 索引失效的七种情况', 'Redis 缓存穿透与雪崩', '分库分表后的查询问题', '接口限流的几种算法', '连接池到底该配多大'],
  },
  {
    name: '机器学习',
    color: 'ml',
    words: ['模型', '训练', '特征', '梯度', '损失函数', '过拟合', '正则化', '神经网络', '卷积', '注意力', '向量', '嵌入', '聚类', '分类', '回归', '准确率', '评估', '样本', '标签', '调参'],
    titles: ['过拟合的六种应对方法', '注意力机制直观理解', '聚类算法选型指南', '特征工程的常见套路', '小样本下的评估陷阱'],
  },
  {
    name: '生活随笔',
    color: 'life',
    words: ['今天', '天气', '散步', '咖啡', '书', '电影', '音乐', '朋友', '旅行', '城市', '心情', '早晨', '夜晚', '街道', '窗', '雨', '阳光', '安静', '咖啡店', '书店'],
    titles: ['雨天适合读书', '搬家之后的第一周', '关于早起的碎念', '城市里的安静角落', '一杯咖啡的时间'],
  },
  {
    name: '工具与效率',
    color: 'tools',
    words: ['终端', '命令行', '脚本', '快捷键', '编辑器', '自动化', '配置', '插件', '效率', '工作流', '笔记', '待办', '同步', '备份', '版本', 'Git', '提交', '分支', '合并', '冲突'],
    titles: ['我的终端配置清单', 'Git 分支策略的选择', '自动化脚本的几个场景', '笔记系统的搭建思路', '快捷键的肌肉记忆'],
  },
];

const posts = [];
topics.forEach((topic, ti) => {
  for (let i = 0; i < 12; i += 1) {
    const picked = [];
    for (let k = 0; k < 16; k += 1) {
      picked.push(topic.words[(i * 5 + k * 3 + ti) % topic.words.length]);
    }
    const body = [];
    for (let r = 0; r < 8; r += 1) {
      body.push(picked.slice(r % 3, (r % 3) + 10).join('，'));
    }
    posts.push({
      id: `p${ti}-${i}`,
      title: topic.titles[i % topic.titles.length] + (i >= 5 ? ` (${Math.floor(i / 5) + 1})` : ''),
      date: `2026-${String((i % 11) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
      tags: [topic.name],
      categories: [],
      path: `/posts/p${ti}-${i}/`,
      content: `---\ntitle: t\n---\n\n${body.join('。')}`,
    });
  }
});

console.log(`生成 ${posts.length} 篇假文章`);

const result = run(posts, { method: 'kmeans', kMin: 3, kMax: 8, seed: 42 });
console.log(`k=${result.meta.k}, silhouette=${result.meta.silhouette?.toFixed(3)}`);
console.log(`簇标签: ${result.clusters.map((c) => `${c.id}:${c.label}(${c.postCount})`).join(', ')}`);
console.log(`星图: ${result.graph.nodes.length} 节点, ${result.graph.links.length} 连线`);

const html = renderStarmapHTML({
  graph: result.graph,
  title: '知识星图',
  subtitle: '看见你思想的形状',
  siteTitle: 'geist',
  base: '/',
  engine,
});

fs.writeFileSync(outFile, html, 'utf8');
console.log(`\n已写入 ${outFile} (${(html.length / 1024).toFixed(1)} KB)`);
