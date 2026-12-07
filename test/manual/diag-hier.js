/**
 * 诊断 6：层次聚类 vs K-means，看谁更贴近人眼分组。
 * K-means 偏好等大小的球状簇；层次聚类允许 2 篇一组 + 6 篇一组这种不均衡。
 */
const fs = require('fs');
const path = require('path');
const { buildIndex } = require('../../lib/tfidf');
const { kmeans, hierarchical, silhouetteScore } = require('../../lib/cluster');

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

const EXPECT = {
  '卫星轨道怎么画': 'A-卫星',
  '用拓扑排序': 'A-卫星',
  '三层权限': 'B-权限',
  '404 而不是': 'B-权限',
  '233 个测试': 'C-工程',
  'Spring Boot 4': 'D-框架',
  '不引 Redis': 'E-数据',
  '并发去重': 'E-数据',
};
function truthOf(t) {
  for (const k of Object.keys(EXPECT)) if (t.includes(k)) return EXPECT[k];
  return '?';
}

const idx = buildIndex(posts, { minDf: 'auto', maxDf: 0.9, maxVocab: 8000, titleWeight: 3 });
const v = idx.vectors;

function purity(assignments, k) {
  const groups = {};
  for (let i = 0; i < idx.posts.length; i++) {
    const c = assignments[i];
    (groups[c] = groups[c] || []).push(truthOf(idx.posts[i].title));
  }
  let pure = 0;
  let total = 0;
  for (const g of Object.values(groups)) {
    const counts = {};
    for (const t of g) counts[t] = (counts[t] || 0) + 1;
    pure += Math.max(...Object.values(counts));
    total += g.length;
  }
  return { groups, purity: pure / total };
}

console.log('=== 层次聚类（average linkage）===');
for (let k = 2; k <= 5; k++) {
  const { assignments } = hierarchical(v, { targetClusters: k });
  const p = purity(assignments, k);
  console.log(`k=${k}: 纯度 ${(p.purity * 100).toFixed(0)}%  ` +
    Object.entries(p.groups).map(([c, g]) => `[${g.join('|')}]`).join(' '));
}

console.log();
console.log('=== K-means ===');
for (let k = 2; k <= 5; k++) {
  const { assignments } = kmeans(v, k, { seed: 42 });
  const p = purity(assignments, k);
  console.log(`k=${k}: 纯度 ${(p.purity * 100).toFixed(0)}%  ` +
    Object.entries(p.groups).map(([c, g]) => `[${g.join('|')}]`).join(' '));
}

console.log();
console.log('理想分组：A-卫星x2, B-权限x2, C-工程x1, D-框架x1, E-数据x2 → 至少要 k=5 才有 100% 纯度');
