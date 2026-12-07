'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  kmeans, hierarchical, silhouetteScore, chooseK,
  mulberry32, hashSeed, euclidean, meanVector,
} = require('../lib/cluster');

/* 造合成数据：k 个高斯簇，每簇 n 个 d 维点 */
function makeBlobs(k, n, d, spread, seed) {
  const rand = mulberry32(seed || 1);
  // 用互相正交的方向做簇心，避免簇心太近
  const centers = [];
  for (let c = 0; c < k; c++) {
    const v = new Array(d).fill(0);
    v[c % d] = 1;
    v[(c + 1) % d] = 0.5;
    centers.push(v);
  }
  const points = [];
  const truth = [];
  for (let c = 0; c < k; c++) {
    for (let i = 0; i < n; i++) {
      const p = centers[c].map(x => x + (rand() - 0.5) * spread * 2);
      points.push(p);
      truth.push(c);
    }
  }
  return { points, truth };
}

test('euclidean 基本正确', () => {
  assert.strictEqual(euclidean([0, 0], [3, 4]), 5);
  assert.strictEqual(euclidean([1, 1], [1, 1]), 0);
});

test('meanVector 基本正确', () => {
  assert.deepStrictEqual(Array.from(meanVector([[0, 0], [2, 2]])), [1, 1]);
});

test('mulberry32 同种子结果一致', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 10; i++) assert.strictEqual(a(), b());
});

test('hashSeed 稳定', () => {
  assert.strictEqual(hashSeed('abc'), hashSeed('abc'));
  assert.notStrictEqual(hashSeed('abc'), hashSeed('abd'));
});

test('kmeans 能分开 3 个明显簇', () => {
  const { points, truth } = makeBlobs(3, 30, 20, 0.08, 7);
  const r = kmeans(points, 3, { seed: 42 });
  assert.strictEqual(r.assignments.length, points.length);
  assert.strictEqual(r.centroids.length, 3);

  // 用多数投票把簇编号对齐到真实标签
  const map = {};
  for (let i = 0; i < points.length; i++) {
    const key = truth[i] + ':' + r.assignments[i];
    map[key] = (map[key] || 0) + 1;
  }
  let correct = 0;
  for (let t = 0; t < 3; t++) {
    let best = 0;
    for (let c = 0; c < 3; c++) best = Math.max(best, map[t + ':' + c] || 0);
    correct += best;
  }
  assert.strictEqual(correct, points.length, '应 100% 正确分组');
});

test('kmeans 同种子完全确定', () => {
  const { points } = makeBlobs(3, 20, 10, 0.1, 3);
  const a = kmeans(points, 3, { seed: 123 });
  const b = kmeans(points, 3, { seed: 123 });
  assert.deepStrictEqual(a.assignments, b.assignments);
  assert.strictEqual(a.inertia, b.inertia);
});

test('kmeans 单点不崩', () => {
  const r = kmeans([[1, 2, 3]], 1, { seed: 1 });
  assert.deepStrictEqual(Array.from(r.assignments), [0]);
});

test('kmeans 空输入不崩', () => {
  const r = kmeans([], 3, { seed: 1 });
  assert.strictEqual(r.assignments.length, 0);
});

test('silhouetteScore 对完美分组接近 1', () => {
  const { points } = makeBlobs(3, 20, 15, 0.05, 9);
  const r = kmeans(points, 3, { seed: 42 });
  const s = silhouetteScore(points, r.assignments, 3);
  assert.ok(s > 0.7, '完美分组轮廓系数应 > 0.7，实际 ' + s);
});

test('silhouetteScore 单簇返回 -1（无法计算）', () => {
  const pts = [[1], [2], [3]];
  // k < 2 时轮廓系数没有定义，返回 -1 与「0 = 无区分度」区分开
  assert.strictEqual(silhouetteScore(pts, [0, 0, 0], 1), -1);
});

test('chooseK 在明显 3 簇时选中 3', () => {
  const { points } = makeBlobs(3, 25, 12, 0.06, 11);
  const r = chooseK(points, { kMin: 2, kMax: 6, seed: 42 });
  assert.strictEqual(r.k, 3, '应选中 3，实际 ' + r.k);
  assert.ok(r.score > 0.5);
});

test('hierarchical 指定簇数能正确分组', () => {
  const { points, truth } = makeBlobs(3, 20, 15, 0.06, 5);
  const r = hierarchical(points, { targetClusters: 3 });
  assert.strictEqual(r.assignments.length, points.length);
  const uniq = new Set(r.assignments);
  assert.strictEqual(uniq.size, 3, '应恰好 3 个簇');

  const map = {};
  for (let i = 0; i < points.length; i++) {
    const key = truth[i] + ':' + r.assignments[i];
    map[key] = (map[key] || 0) + 1;
  }
  let correct = 0;
  for (let t = 0; t < 3; t++) {
    let best = 0;
    for (let c = 0; c < 3; c++) best = Math.max(best, map[t + ':' + c] || 0);
    correct += best;
  }
  assert.strictEqual(correct, points.length);
});

test('hierarchical 全相同点不崩', () => {
  const pts = [[1, 1], [1, 1], [1, 1]];
  const r = hierarchical(pts, { targetClusters: 2 });
  assert.strictEqual(r.assignments.length, 3);
});

test('hierarchical 单点不崩', () => {
  const r = hierarchical([[1, 2]], { targetClusters: 1 });
  assert.deepStrictEqual(Array.from(r.assignments), [0]);
});

test('chooseK 小语料（n=8）不再被卡在 k=2', () => {
  /* 回归测试：旧实现用 Math.max(2, Math.floor(Math.sqrt(n))) 算上界，
   * n=8 时得出 2，于是 8 篇文章最多只能测两个簇。
   * 现在应该能测到至少 4 个。
   */
  const { points } = makeBlobs(4, 2, 12, 0.02, 7);
  // makeBlobs(4 簇, 每簇 2 点) → n=8
  assert.strictEqual(points.length, 8);
  const r = chooseK(points, { kMin: 2, kMax: 8, seed: 42 });
  const tried = r.results.filter((x) => !x.skipped).map((x) => x.k);
  assert.ok(
    Math.max(...tried) >= 4,
    'n=8 时应该能试到 k>=4，实际最大只试到 k=' + Math.max(...tried)
  );
});

test('chooseK 跳过有空簇的 k', () => {
  /* 同一位置放 3 个点，k=3 时 kmeans 可能产出空簇。
   * 空簇的轮廓系数没有意义，应被标记 skipped 而不是参与比较。 */
  const pts = [[0, 0], [0, 0], [0, 0]];
  const r = chooseK(pts, { kMin: 2, kMax: 3, seed: 42 });
  const sk = r.results.filter((x) => x.skipped);
  assert.ok(sk.length > 0, '完全重合的点在 k=3 时应有空簇被跳过');
});

test('chooseK 分数过低时按每簇 2 篇兜底', () => {
  /* 构造「没有明显结构」的向量：所有点两两等距，
   * 轮廓系数会很低，此时应该放弃轮廓系数的最优值，
   * 改按 n/2 来定 k。 */
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const v = new Float32Array(4);
    v[i % 4] = 1;
    pts.push(v);
  }
  const r = chooseK(pts, { kMin: 2, kMax: 8, seed: 42 });
  assert.ok(r.k >= 3, '分数很低时不应停在 k=2，实际 k=' + r.k);
});
