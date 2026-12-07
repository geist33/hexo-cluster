/**
 * 诊断 2：验证 minDf 对聚类质量的影响。
 * df=1 的词只出现在一篇文章里，对「两篇像不像」毫无贡献，
 * 却占据向量绝大部分维度、稀释余弦相似度。
 */
const fs = require('fs');
const path = require('path');
const { buildIndex, topTermsOfPost } = require('../../lib/tfidf');
const { kmeans, silhouetteScore } = require('../../lib/cluster');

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

function cos(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

const PAIRS = [
  ['卫星轨道怎么画', '用拓扑排序'],
  ['不引 Redis', '并发去重'],
  ['233 个测试', 'Spring Boot 4'],
  ['三层权限', '404 而不是'],
];

console.log('minDf  maxDf  词表  平均非零   相似度分布(最小/中位/最大)   同名对平均值   silhouette(k2/k3/k4)');
console.log('-'.repeat(110));

for (const minDf of [1, 2, 3]) {
  for (const maxDf of [0.9, 0.6]) {
    const idx = buildIndex(posts, { minDf, maxDf, maxVocab: 8000, titleWeight: 3 });
    const v = idx.vectors;
    if (!v.length || !v[0]) continue;

    let nz = 0;
    for (let i = 0; i < v.length; i++) {
      let c = 0;
      for (let j = 0; j < v[i].length; j++) if (v[i][j] > 0) c++;
      nz += c;
    }

    const sims = [];
    for (let i = 0; i < v.length; i++) {
      for (let j = i + 1; j < v.length; j++) sims.push(cos(v[i], v[j]));
    }
    sims.sort((a, b) => a - b);
    const min = sims[0];
    const med = sims[Math.floor(sims.length / 2)];
    const max = sims[sims.length - 1];

    let pairAvg = 0;
    let pairN = 0;
    for (const [a, b] of PAIRS) {
      const ia = idx.posts.findIndex((p) => p.title.includes(a));
      const ib = idx.posts.findIndex((p) => p.title.includes(b));
      if (ia >= 0 && ib >= 0) { pairAvg += cos(v[ia], v[ib]); pairN++; }
    }
    pairAvg = pairN ? pairAvg / pairN : 0;

    let sil = '';
    for (let k = 2; k <= 4; k++) {
      const { assignments } = kmeans(v, k, { seed: 42 });
      sil += silhouetteScore(v, assignments, k, 300, 42).toFixed(3) + ' ';
    }

    console.log(
      String(minDf).padEnd(7) +
      String(maxDf).padEnd(7) +
      String(idx.vocabulary.length).padEnd(6) +
      (nz / v.length).toFixed(0).padEnd(11) +
      (`${min.toFixed(2)} / ${med.toFixed(2)} / ${max.toFixed(2)}`).padEnd(29) +
      pairAvg.toFixed(3).padEnd(14) +
      sil
    );
  }
}
