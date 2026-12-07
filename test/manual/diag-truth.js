/**
 * 诊断 4：不看轮廓系数，直接看「分簇结果是否和人眼直觉一致」。
 * 轮廓系数在极小语料上意义有限，真正要验证的是这个。
 */
const fs = require('fs');
const path = require('path');
const { buildIndex } = require('../../lib/tfidf');
const { kmeans, silhouetteScore } = require('../../lib/cluster');
const { labelClusters } = require('../../lib/label');

const dir = process.argv[2] || '../site/source/_posts';

function parsePost(file) {
  const raw = fs.readFileSync(path.join(dir, file), 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  const fm = m ? m[1] : '';
  const body = m ? m[2] : raw;
  const title = (fm.match(/^title:\s*(.+)$/m) || [, ''])[1].replace(/^['"]|['"]$/g, '').trim();
  return { id: file, title, content: body, raw: body };
}

const posts = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map(parsePost);

// 期望的真实分组（人眼判断）
const EXPECT = {
  '卫星轨道怎么画': 'A-卫星',
  '用拓扑排序': 'A-卫星',
  '三层权限': 'B-后端权限',
  '404 而不是': 'B-后端权限',
  '233 个测试': 'C-工程实践',
  'Spring Boot 4': 'D-Spring/框架',
  '不引 Redis': 'E-数据/缓存',
  '并发去重': 'E-数据/缓存',
};

function truthOf(title) {
  for (const k of Object.keys(EXPECT)) if (title.includes(k)) return EXPECT[k];
  return '?';
}

for (const minDf of ['auto']) {
  for (const k of [3, 4, 5]) {
    const idx = buildIndex(posts, { minDf, maxDf: 0.9, maxVocab: 8000, titleWeight: 3 });
    const { assignments } = kmeans(idx.vectors, k, { seed: 42 });
    const sil = silhouetteScore(idx.vectors, assignments, k, 300, 42);

    const groups = {};
    for (let i = 0; i < idx.posts.length; i++) {
      const c = assignments[i];
      if (!groups[c]) groups[c] = [];
      groups[c].push(idx.posts[i].title);
    }

    console.log(`\n=== minDf=${minDf} k=${k} silhouette=${sil.toFixed(3)} ===`);
    for (const [c, titles] of Object.entries(groups)) {
      const truths = titles.map(truthOf);
      const pure = new Set(truths).size === 1;
      console.log(`  簇${c} [${pure ? '纯' : '混'}] ${titles.length} 篇: ${truths.join(', ')}`);
      for (const t of titles) console.log(`        ${t.slice(0, 30)}`);
    }
  }
}
