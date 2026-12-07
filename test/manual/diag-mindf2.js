/**
 * 诊断 3：minDf 继续加大到多少就过头了？
 * 上限是每一对文章至少共享一个词，否则任意两篇相似度都是 0，聚类无从进行。
 */
const fs = require('fs');
const path = require('path');
const { buildIndex } = require('../../lib/tfidf');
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

console.log('minDf  词表   零相似度对数  平均非零   avgSim   silhouette(k2/k3/k4)  top 词示例');
console.log('-'.repeat(112));

for (const minDf of [1, 2, 3, 4, 5, 6]) {
  const idx = buildIndex(posts, { minDf, maxDf: 0.9, maxVocab: 8000, titleWeight: 3 });
  const v = idx.vectors;
  if (!v.length || !v[0]) continue;

  let nz = 0;
  for (let i = 0; i < v.length; i++) {
    let c = 0;
    for (let j = 0; j < v[i].length; j++) if (v[i][j] > 0) c++;
    nz += c;
  }

  let zeroPairs = 0;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < v.length; i++) {
    for (let j = i + 1; j < v.length; j++) {
      const s = cos(v[i], v[j]);
      sum += s; cnt++;
      if (s < 0.001) zeroPairs++;
    }
  }

  let sil = '';
  for (let k = 2; k <= 4; k++) {
    if (k > v.length) { sil += '   -   '; continue; }
    const { assignments } = kmeans(v, k, { seed: 42 });
    sil += silhouetteScore(v, assignments, k, 300, 42).toFixed(3) + ' ';
  }

  const sample = idx.vocabulary.slice(0, 6).join(' ');

  console.log(
    String(minDf).padEnd(7) +
    String(idx.vocabulary.length).padEnd(7) +
    String(zeroPairs).padEnd(14) +
    (nz / v.length).toFixed(0).padEnd(10) +
    (sum / cnt).toFixed(3).padEnd(9) +
    sil.padEnd(22) +
    sample
  );
}
