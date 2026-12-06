'use strict';

/**
 * 降维：把高维 TF-IDF 向量投影到 2D，作为力导向图的初始坐标。
 *
 * 为什么需要它：d3 力导向图的初始布局是随机的，几百个点要迭代很久才稳定，
 * 而且容易形成「毛球」。给一组好的初始坐标，力导向只需要微调，
 * 星图就会呈现有意义的形状（相似的文章一开始就在附近）。
 *
 * 实现：随机投影（Johnson-Lindenstrauss）。
 * 为什么不用 t-SNE / UMAP？
 *   - t-SNE 是 O(n²) 且参数敏感（perplexity、学习率），几百篇要跑几秒，
 *     构建时间直接翻倍，不值得。
 *   - 随机投影是 O(n·d)，一行矩阵乘法，且能保距（JL 引理保证）。
 *     对「给力导向一个好起点」这个需求完全够用。
 *   - 而且随机投影是线性的，不会像 t-SNE 那样把远处的簇强行拉开，
 *     星图上的距离更有真实语义。
 */

const { mulberry32 } = require('./cluster');

/**
 * @param {Float32Array[]} vectors 已 L2 归一化的向量
 * @param {number} [seed=42]
 * @param {number} [outDim=2]
 * @returns {Array<[number, number]>} 坐标，范围大致在 [-1, 1]
 */
function project2D(vectors, seed = 42, outDim = 2) {
  const n = vectors.length;
  if (n === 0) return [];

  const dim = vectors[0].length;
  if (dim === 0) return vectors.map(() => [0, 0]);

  const rand = mulberry32(seed ^ 0x9e3779b9);

  // 生成随机投影矩阵 R: dim × outDim，元素取 ±1/√outDim（稀疏随机投影）
  // 用 ±1 而非高斯：Achlioptas 证明这种稀疏投影同样满足 JL 引理，
  // 且乘法变成加减法，更快。
  const scale = 1 / Math.sqrt(outDim);
  const R = [];
  for (let d = 0; d < dim; d += 1) {
    const row = new Float64Array(outDim);
    for (let o = 0; o < outDim; o += 1) {
      row[o] = (rand() < 0.5 ? -1 : 1) * scale;
    }
    R.push(row);
  }

  // 投影
  const coords = [];
  for (let i = 0; i < n; i += 1) {
    const v = vectors[i];
    const out = new Float64Array(outDim);
    for (let d = 0; d < dim; d += 1) {
      const val = v[d];
      if (val === 0) continue;
      const row = R[d];
      for (let o = 0; o < outDim; o += 1) out[o] += val * row[o];
    }
    coords.push(out);
  }

  // 归一化到 [-1, 1]：按每个维度的最大绝对值缩放
  for (let o = 0; o < outDim; o += 1) {
    let maxAbs = 0;
    for (const c of coords) maxAbs = Math.max(maxAbs, Math.abs(c[o]));
    if (maxAbs > 0) {
      for (const c of coords) c[o] /= maxAbs;
    }
  }

  return coords.map((c) => [Number(c[0].toFixed(4)), Number(c[1].toFixed(4))]);
}

module.exports = { project2D };
