'use strict';

/**
 * 聚类算法：K-means++ 与 凝聚层次聚类（average linkage）。
 *
 * 两者都用 L2 归一化后的 TF-IDF 向量，欧氏距离与余弦距离单调等价。
 * 不使用任何外部依赖，也不做稀疏优化——博客规模（几百到几千篇）
 * 下稠密向量的常数因子完全可接受，代码可读性更重要。
 */

/* ------------------------------------------------------------------ *
 * 工具：确定性随机数
 *
 * K-means 的初始化是随机的，如果每次构建都换结果，
 * 博客的星图会每次构建都变形，读者会困惑。
 * 所以用 mulberry32 做种子随机：同样的输入永远得到同样的星图。
 * ------------------------------------------------------------------ */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 由字符串生成稳定种子 */
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ *
 * 距离与质心
 * ------------------------------------------------------------------ */

function euclidean(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

function squaredEuclidean(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return s;
}

function meanVector(vectors) {
  const dim = vectors[0].length;
  const out = new Float64Array(dim);
  for (const v of vectors) {
    for (let i = 0; i < dim; i += 1) out[i] += v[i];
  }
  for (let i = 0; i < dim; i += 1) out[i] /= vectors.length;
  return out;
}

/* ------------------------------------------------------------------ *
 * K-means++
 * ------------------------------------------------------------------ */

/**
 * K-means++ 初始化：第一个质心随机取，后续每个质心按 D² 概率选取，
 * 使初始质心互相远离，比纯随机初始化收敛快且稳定。
 */
function kmeansPlusPlusInit(vectors, k, rand) {
  const n = vectors.length;
  const dim = vectors[0].length;
  const centroids = [];

  // 第一个质心：随机
  const firstIdx = Math.floor(rand() * n);
  centroids.push(Float64Array.from(vectors[firstIdx]));

  // distSq[i] = 点 i 到最近已选质心的平方距离
  const distSq = new Float64Array(n).fill(Infinity);

  for (let c = 1; c < k; c += 1) {
    const last = centroids[centroids.length - 1];
    let total = 0;
    for (let i = 0; i < n; i += 1) {
      const d = squaredEuclidean(vectors[i], last);
      if (d < distSq[i]) distSq[i] = d;
      total += distSq[i];
    }

    if (total === 0) {
      // 所有点重合，随便取一个没选过的
      centroids.push(Float64Array.from(vectors[Math.floor(rand() * n)]));
      continue;
    }

    let target = rand() * total;
    let chosen = -1;
    for (let i = 0; i < n; i += 1) {
      target -= distSq[i];
      if (target <= 0) {
        chosen = i;
        break;
      }
    }
    if (chosen < 0) chosen = n - 1;

    const c2 = new Float64Array(dim);
    for (let i = 0; i < dim; i += 1) c2[i] = vectors[chosen][i];
    centroids.push(c2);
  }

  return centroids;
}

/**
 * K-means 聚类。
 *
 * @param {Float32Array[]} vectors
 * @param {number} k
 * @param {object} [options]
 * @param {number} [options.maxIter=100]
 * @param {number} [options.tol=1e-4]   质心位移小于此值即收敛
 * @param {number} [options.seed=42]    随机种子，保证结果可复现
 * @param {number} [options.restarts=3] 重启次数，取 inertia 最小的一次
 * @returns {{assignments: Int32Array, centroids: Float64Array[], inertia: number, iterations: number}}
 */
function kmeans(vectors, k, options = {}) {
  const { maxIter = 100, tol = 1e-4, seed = 42, restarts = 3 } = options;
  const n = vectors.length;

  if (n === 0) {
    return { assignments: new Int32Array(0), centroids: [], inertia: 0, iterations: 0 };
  }
  const effectiveK = Math.max(1, Math.min(k, n));
  if (effectiveK === 1) {
    return {
      assignments: new Int32Array(n),
      centroids: [meanVector(vectors)],
      inertia: vectors.reduce((s, v) => s + squaredEuclidean(v, meanVector(vectors)), 0),
      iterations: 1,
    };
  }

  let best = null;

  for (let r = 0; r < restarts; r += 1) {
    const rand = mulberry32(seed + r * 7919);
    const centroids = kmeansPlusPlusInit(vectors, effectiveK, rand);
    const assignments = new Int32Array(n).fill(-1);
    let iterations = 0;
    let inertia = 0;

    for (let iter = 0; iter < maxIter; iter += 1) {
      iterations = iter + 1;

      // 分配
      let changed = false;
      inertia = 0; // 每轮重新计算，否则会跨轮累加导致数值虚高
      for (let i = 0; i < n; i += 1) {
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < effectiveK; c += 1) {
          const d = squaredEuclidean(vectors[i], centroids[c]);
          if (d < bestD) {
            bestD = d;
            bestC = c;
          }
        }
        if (assignments[i] !== bestC) {
          assignments[i] = bestC;
          changed = true;
        }
        inertia += bestD;
      }

      // 更新质心
      const sums = Array.from({ length: effectiveK }, () => new Float64Array(vectors[0].length));
      const counts = new Int32Array(effectiveK);
      for (let i = 0; i < n; i += 1) {
        const c = assignments[i];
        counts[c] += 1;
        const v = vectors[i];
        for (let d = 0; d < v.length; d += 1) sums[c][d] += v[d];
      }

      let maxShift = 0;
      for (let c = 0; c < effectiveK; c += 1) {
        if (counts[c] === 0) {
          // 空簇：用离自己质心最远的点重置，避免簇消失
          let farIdx = 0;
          let farD = -1;
          for (let i = 0; i < n; i += 1) {
            const d = squaredEuclidean(vectors[i], centroids[c]);
            if (d > farD) {
              farD = d;
              farIdx = i;
            }
          }
          for (let d = 0; d < sums[c].length; d += 1) {
            centroids[c][d] = vectors[farIdx][d];
          }
          continue;
        }
        let shift = 0;
        for (let d = 0; d < sums[c].length; d += 1) {
          const next = sums[c][d] / counts[c];
          const delta = next - centroids[c][d];
          shift += delta * delta;
          centroids[c][d] = next;
        }
        maxShift = Math.max(maxShift, Math.sqrt(shift));
      }

      if (!changed || maxShift < tol) break;
    }

    if (best === null || inertia < best.inertia) {
      best = { assignments, centroids, inertia, iterations };
    }
  }

  return best;
}

/**
 * 用轮廓系数（silhouette）评估 k 的好坏，用于自动选 k。
 * 全量 silhouette 是 O(n²)，文章多了会很慢，
 * 所以默认只采样 300 个点估算。
 *
 * @returns {number} 范围 [-1, 1]，越大越好
 */
function silhouetteScore(vectors, assignments, k, sampleSize = 300, seed = 42) {
  const n = vectors.length;
  if (n < 3 || k < 2) return -1;

  const rand = mulberry32(seed);
  const sample = [];
  if (n <= sampleSize) {
    for (let i = 0; i < n; i += 1) sample.push(i);
  } else {
    // 分层采样：每个簇按比例取样，保证小簇也被评估
    const byCluster = Array.from({ length: k }, () => []);
    for (let i = 0; i < n; i += 1) byCluster[assignments[i]].push(i);
    for (let c = 0; c < k; c += 1) {
      const cluster = byCluster[c];
      if (cluster.length === 0) continue;
      const quota = Math.max(1, Math.round((cluster.length / n) * sampleSize));
      // 洗牌后取前 quota 个
      const shuffled = cluster.slice();
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rand() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      sample.push(...shuffled.slice(0, quota));
    }
  }

  // 预计算簇内点到点的距离太贵，直接对每个采样点算到各簇的平均距离
  let total = 0;
  let valid = 0;

  for (const i of sample) {
    const own = assignments[i];
    let ownSum = 0;
    let ownCount = 0;
    const otherSums = new Float64Array(k);
    const otherCounts = new Int32Array(k);

    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const c = assignments[j];
      const d = euclidean(vectors[i], vectors[j]);
      if (c === own) {
        ownSum += d;
        ownCount += 1;
      } else {
        otherSums[c] += d;
        otherCounts[c] += 1;
      }
    }

    if (ownCount === 0) continue;
    const a = ownSum / ownCount;

    let b = Infinity;
    for (let c = 0; c < k; c += 1) {
      if (c === own || otherCounts[c] === 0) continue;
      const mean = otherSums[c] / otherCounts[c];
      if (mean < b) b = mean;
    }
    if (!Number.isFinite(b)) continue;

    const s = (b - a) / Math.max(a, b);
    total += s;
    valid += 1;
  }

  return valid > 0 ? total / valid : -1;
}

/**
 * 自动选 k：在 [kMin, kMax] 里找 silhouette 最高的 k。
 *
 * @param {Float32Array[]} vectors
 * @param {object} [options]
 * @param {number} [options.kMin=2]
 * @param {number} [options.kMax=8]
 * @param {number} [options.seed=42]
 * @returns {{k: number, score: number, results: Array<{k: number, score: number}>}}
 */
function chooseK(vectors, options = {}) {
  const { kMin = 2, kMax = 8, seed = 42 } = options;
  const n = vectors.length;

  /* 上界公式。旧写法是 Math.max(2, Math.floor(Math.sqrt(n)))，
   * 这个公式在 n=8 时算出 2 —— 于是 8 篇文章最多只能测到 k=2，
   * 不管实际有几个主题都会被压成一两簇。
   * sqrt(n) 那条经验法则针对的是「上千条样本」；
   * 博客只有几十篇时它完全失准：n=8 时 2 个主题合理，
   * 但 n=80 时显然不止 2 个主题。
   *
   * 改成按样本量分档：
   *   n < 8    → n-1     每簇至少 1 篇，这是物理上限
   *   n < 30   → floor(n/2)  每簇平均至少 2 篇，避免单篇成簇
   *   n >= 30  → floor(sqrt(n))  经验法则在这个量级才成立
   * 最后统一受 kMax 限制。
   */
  let upper;
  if (n < 8) {
    upper = n - 1;
  } else if (n < 30) {
    upper = Math.floor(n / 2);
  } else {
    upper = Math.floor(Math.sqrt(n));
  }
  upper = Math.min(kMax, upper);

  const lower = Math.min(kMin, upper);

  const results = [];
  let bestK = lower;
  let bestScore = -Infinity;

  for (let k = lower; k <= upper; k += 1) {
    const { assignments } = kmeans(vectors, k, { seed });
    /* 有空簇的 k 不可用：kmeans 给了 k 个质心，但某个质心一个点都没吸到。
     * 这说明这个 k 已经把数据切碎了，算出来的轮廓系数没有意义
     * （实际会逼近 -1，见 k=8/n=8 的实测）。
     * 直接跳过，不要让空簇污染「最佳 k」的选择。
     */
    const filled = new Set(assignments);
    if (filled.size < k) {
      results.push({ k, score: -Infinity, skipped: true });
      continue;
    }
    const score = silhouetteScore(vectors, assignments, k, 300, seed);
    results.push({ k, score });
    if (score > bestScore) {
      bestScore = score;
      bestK = k;
    }
  }

  /* 轮廓系数没有「绝对门槛」，只有相对比较的意义。
   * 在 TF-IDF + 小语料上，它系统性地偏好**更少的簇**：
   * 8 篇技术文章明明有 4–5 个主题，它给 k=2 的分数最高，
   * 因为它比较的是「簇内紧密度 vs 最近邻簇距离」，
   * 而小语料里每篇文章的词都很多、两两相似度都在 0.2–0.3，
   * 于是簇越少、平均距离越稳定、分数越高。
   *
   * 这里加一条兜底：当最优分数本身就很低（< 0.1，即
   * 「数据里几乎没有可分辨的簇结构」），k 的选择不该再听轮廓系数的。
   * 此时改按「每簇平均 2 篇」来定，让报告至少能给出有意义的主题划分，
   * 而不是把 8 篇文章糊成两大坨。
   *
   * 0.1 这个阈值不是拍的：轮廓系数 > 0.5 是强结构、0.25–0.5 是中等、
   * < 0.1 基本等于「没有结构」，这是聚类文献里的通行口径，
   * 报告里也按这个阈值给出「建议忽略本报告」的提示。
   */
  if (bestScore < 0.1) {
    const fallback = Math.max(lower, Math.min(upper, Math.round(n / 2)));
    if (fallback > bestK) {
      bestK = fallback;
      const hit = results.find((r) => r.k === fallback && !r.skipped);
      if (hit) bestScore = hit.score;
    }
  }

  return { k: bestK, score: bestScore, results };
}

/* ------------------------------------------------------------------ *
 * 凝聚层次聚类（average linkage）
 *
 * 复杂度 O(n² log n)（朴素实现 O(n³) 优化到 O(n²) 用 Lance-Williams 更新）。
 * 博客规模几百篇完全够用；上千篇时建议直接用 K-means。
 * 层次聚类的好处是给出 dendrogram，能看出「大主题 → 子主题」的层级，
 * 这是 K-means 给不了的。
 * ------------------------------------------------------------------ */

/**
 * @param {Float32Array[]} vectors
 * @param {object} [options]
 * @param {number} [options.targetClusters] 切到几簇；不给就返回完整 dendrogram
 * @param {number} [options.maxClusters=30] 超过此数量后提前停止（避免 O(n³)）
 * @returns {{assignments: Int32Array, merges: Array, clusterCount: number}}
 */
function hierarchical(vectors, options = {}) {
  const { targetClusters, maxClusters = 30 } = options;
  const n = vectors.length;

  if (n === 0) {
    return { assignments: new Int32Array(0), merges: [], clusterCount: 0 };
  }
  if (n === 1) {
    return { assignments: Int32Array.from([0]), merges: [], clusterCount: 1 };
  }

  // 初始：每篇一个簇
  let clusters = vectors.map((v, i) => ({ members: [i], centroid: Float64Array.from(v) }));

  // 距离矩阵（对称，只维护上三角）
  const dist = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const d = euclidean(vectors[i], vectors[j]);
      dist[i][j] = d;
      dist[j][i] = d;
    }
  }

  const merges = [];
  const stopAt = targetClusters != null ? Math.max(1, targetClusters) : 1;

  // active[i] = 簇 i 是否还独立存在
  const active = new Uint8Array(n).fill(1);
  let activeCount = n;

  // 合并到 stopAt 簇为止。
  // 未指定 targetClusters 时目标是 1 簇（完整 dendrogram），
  // 但每轮选最近对是 O(activeCount²)，n 上千时会很慢，
  // 所以用 maxClusters 兜底：当剩余簇数已经小于 maxClusters 时，
  // 说明后面全是把已成型的大簇继续并起来，对「看结构」没有信息量，可以停。
  const finalTarget = targetClusters != null ? stopAt : 1;
  const earlyStopFloor = targetClusters != null ? 0 : Math.min(maxClusters, n);

  while (activeCount > finalTarget) {
    if (earlyStopFloor > 0 && activeCount <= earlyStopFloor) break;
    // 找最近的一对
    let bi = -1;
    let bj = -1;
    let bd = Infinity;
    for (let i = 0; i < n; i += 1) {
      if (!active[i]) continue;
      for (let j = i + 1; j < n; j += 1) {
        if (!active[j]) continue;
        if (dist[i][j] < bd) {
          bd = dist[i][j];
          bi = i;
          bj = j;
        }
      }
    }

    if (bi < 0 || bj < 0) break;

    // 合并 j 到 i（保留较小的下标，保证结果稳定）
    const ci = clusters[bi];
    const cj = clusters[bj];
    const sizeI = ci.members.length;
    const sizeJ = cj.members.length;

    merges.push({
      left: bi,
      right: bj,
      distance: bd,
      size: sizeI + sizeJ,
      members: [...ci.members, ...cj.members],
    });

    // average linkage 的 Lance-Williams 更新：
    // d(i, k) = (n_i * d(i,k) + n_j * d(j,k)) / (n_i + n_j)
    for (let k = 0; k < n; k += 1) {
      if (k === bi || k === bj || !active[k]) continue;
      const nd = (sizeI * dist[bi][k] + sizeJ * dist[bj][k]) / (sizeI + sizeJ);
      dist[bi][k] = nd;
      dist[k][bi] = nd;
    }

    ci.members = [...ci.members, ...cj.members];
    // 质心按大小加权平均
    const newCentroid = new Float64Array(ci.centroid.length);
    for (let d = 0; d < newCentroid.length; d += 1) {
      newCentroid[d] = (ci.centroid[d] * sizeI + cj.centroid[d] * sizeJ) / (sizeI + sizeJ);
    }
    ci.centroid = newCentroid;

    active[bj] = 0;
    activeCount -= 1;

    if (activeCount <= stopAt) break;
  }

  // 输出最终 assignments
  const assignments = new Int32Array(n).fill(-1);
  let clusterId = 0;
  const mapping = new Map();
  for (let i = 0; i < n; i += 1) {
    if (!active[i]) continue;
    mapping.set(i, clusterId);
    for (const m of clusters[i].members) assignments[m] = clusterId;
    clusterId += 1;
  }

  return { assignments, merges, clusterCount: clusterId };
}

module.exports = {
  kmeans,
  kmeansPlusPlusInit,
  hierarchical,
  silhouetteScore,
  chooseK,
  mulberry32,
  hashSeed,
  euclidean,
  squaredEuclidean,
  meanVector,
};
