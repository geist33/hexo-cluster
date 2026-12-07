/**
 * 诊断 5：为什么 k=4 分得完美却选了 k=2？
 * 检查 chooseK 的上界公式与各 k 的簇内误差。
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
const n = posts.length;

console.log('文章数 n =', n);
console.log('当前 chooseK 的 upper = Math.min(kMax, Math.max(2, Math.floor(Math.sqrt(n))))');
console.log('  Math.sqrt(' + n + ') =', Math.sqrt(n).toFixed(3), '→ floor =', Math.floor(Math.sqrt(n)));
console.log('  → upper =', Math.min(8, Math.max(2, Math.floor(Math.sqrt(n)))));
console.log('  即最多只能测到 k=2！这就是 8 篇文章被压成 2 簇的直接原因。');
console.log();

function inertia(vectors, assignments, k) {
  const sums = new Float64Array(vectors[0].length);
  const counts = new Int32Array(k);
  const centroids = [];
  for (let c = 0; c < k; c++) centroids.push(new Float64Array(vectors[0].length));
  for (let i = 0; i < vectors.length; i++) {
    const c = assignments[i];
    counts[c]++;
    for (let j = 0; j < vectors[i].length; j++) centroids[c][j] += vectors[i][j];
  }
  for (let c = 0; c < k; c++) {
    if (counts[c] > 0) for (let j = 0; j < centroids[c].length; j++) centroids[c][j] /= counts[c];
  }
  let total = 0;
  for (let i = 0; i < vectors.length; i++) {
    const c = assignments[i];
    let d = 0;
    for (let j = 0; j < vectors[i].length; j++) {
      const diff = vectors[i][j] - centroids[c][j];
      d += diff * diff;
    }
    total += d;
  }
  return total;
}

console.log('k    轮廓系数    簇内平方和(SSE)    最大簇占比   是否可行');
console.log('-'.repeat(75));
let prevSSE = Infinity;
for (let minDf of [1]) {
  const idx = buildIndex(posts, { minDf, maxDf: 0.9, maxVocab: 8000, titleWeight: 3 });
  for (let k = 2; k <= n; k++) {
    const { assignments } = kmeans(idx.vectors, k, { seed: 42 });
    const sil = silhouetteScore(idx.vectors, assignments, k, 300, 42);
    const sse = inertia(idx.vectors, assignments, k);
    const counts = new Array(k).fill(0);
    for (let i = 0; i < assignments.length; i++) counts[assignments[i]]++;
    const maxShare = (Math.max(...counts) / n * 100).toFixed(0) + '%';
    const empty = counts.some((c) => c === 0);
    const drop = k === 2 ? '-' : ((prevSSE - sse) / prevSSE * 100).toFixed(1) + '%';
    console.log(
      String(k).padEnd(5) +
      sil.toFixed(3).padEnd(13) +
      sse.toFixed(4).padEnd(19) +
      maxShare.padEnd(13) +
      (empty ? '有空簇，不可用' : ('降幅 ' + drop))
    );
    prevSSE = sse;
  }
}
