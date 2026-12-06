'use strict';

/**
 * 用合成数据快速验证算法。
 * 生成 3 个明显分离的高斯簇，看 K-means 能不能分对。
 * 运行：node test/manual/check-algorithms.js
 */

const { kmeans, hierarchical, silhouetteScore, chooseK, mulberry32 } = require('../../lib/cluster');

function makeCluster(center, count, spread, rand, dim) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const v = new Float32Array(dim);
    for (let d = 0; d < dim; d += 1) {
      // Box-Muller 正态
      const u1 = Math.max(rand(), 1e-9);
      const u2 = rand();
      const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v[d] = center[d] + g * spread;
    }
    // L2 归一化，与真实 TF-IDF 向量口径一致
    let norm = 0;
    for (let d = 0; d < dim; d += 1) norm += v[d] * v[d];
    norm = Math.sqrt(norm) || 1;
    for (let d = 0; d < dim; d += 1) v[d] /= norm;
    out.push(v);
  }
  return out;
}

const DIM = 20;
const rand = mulberry32(12345);

const centers = [
  Array.from({ length: DIM }, (_, d) => (d < 5 ? 1 : 0)),
  Array.from({ length: DIM }, (_, d) => (d >= 5 && d < 10 ? 1 : 0)),
  Array.from({ length: DIM }, (_, d) => (d >= 10 && d < 15 ? 1 : 0)),
];

const truth = [];
const vectors = [];
centers.forEach((c, ci) => {
  const pts = makeCluster(c, 30, 0.08, rand, DIM);
  for (const p of pts) {
    vectors.push(p);
    truth.push(ci);
  }
});

console.log(`样本: ${vectors.length} 个点，${DIM} 维，真实 ${centers.length} 簇\n`);

// --- K-means with k=3 ---
const km = kmeans(vectors, 3, { seed: 42 });
let correct = 0;
// 簇编号不保证与 truth 一致，用混淆矩阵对齐
const confusion = Array.from({ length: 3 }, () => new Array(3).fill(0));
for (let i = 0; i < vectors.length; i += 1) {
  confusion[truth[i]][km.assignments[i]] += 1;
}
for (let t = 0; t < 3; t += 1) {
  correct += Math.max(...confusion[t]);
}
console.log('=== K-means k=3 ===');
console.log('混淆矩阵 (行=真实, 列=预测):');
confusion.forEach((row, i) => console.log(`  簇${i}: [${row.join(', ')}]`));
console.log(`准确率: ${((correct / vectors.length) * 100).toFixed(1)}%`);
console.log(`inertia: ${km.inertia.toFixed(4)}, 迭代: ${km.iterations}`);
console.log(`silhouette: ${silhouetteScore(vectors, km.assignments, 3).toFixed(4)}\n`);

// --- 确定性检查：同种子两次结果必须一致 ---
const km2 = kmeans(vectors, 3, { seed: 42 });
let identical = true;
for (let i = 0; i < vectors.length; i += 1) {
  if (km.assignments[i] !== km2.assignments[i]) {
    identical = false;
    break;
  }
}
console.log(`确定性（同种子两次一致）: ${identical ? '✅' : '❌'}\n`);

// --- 自动选 k ---
const auto = chooseK(vectors, { kMin: 2, kMax: 6, seed: 42 });
console.log('=== 自动选 k ===');
auto.results.forEach((r) => console.log(`  k=${r.k}  silhouette=${r.score.toFixed(4)}`));
console.log(`选中 k=${auto.k} (score=${auto.score.toFixed(4)}) ${auto.k === 3 ? '✅' : '⚠️ 期望 3'}\n`);

// --- 层次聚类 ---
const hc = hierarchical(vectors, { targetClusters: 3 });
let hcCorrect = 0;
const hcConfusion = Array.from({ length: 3 }, () => new Array(3).fill(0));
for (let i = 0; i < vectors.length; i += 1) {
  hcConfusion[truth[i]][hc.assignments[i]] += 1;
}
for (let t = 0; t < 3; t += 1) hcCorrect += Math.max(...hcConfusion[t]);
console.log('=== 层次聚类 targetClusters=3 ===');
console.log('混淆矩阵:');
hcConfusion.forEach((row, i) => console.log(`  簇${i}: [${row.join(', ')}]`));
console.log(`准确率: ${((hcCorrect / vectors.length) * 100).toFixed(1)}%`);
console.log(`合并次数: ${hc.merges.length}, 最终簇数: ${hc.clusterCount}`);
console.log(`silhouette: ${silhouetteScore(vectors, hc.assignments, 3).toFixed(4)}`);

// --- 边界情况 ---
console.log('\n=== 边界情况 ===');
console.log('空输入:', JSON.stringify(kmeans([], 3)));
console.log('单点:', JSON.stringify(kmeans([Float32Array.from([1, 0, 0])], 3)));
const same = Array.from({ length: 5 }, () => Float32Array.from([1, 0, 0]));
const sameResult = kmeans(same, 2, { seed: 1 });
console.log('全相同点 k=2:', `簇数=${new Set(sameResult.assignments).size}, inertia=${sameResult.inertia}`);
