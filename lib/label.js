'use strict';

/**
 * 簇标签自动命名。
 *
 * 思路：一个簇的「主题词」不应该只看词频（那样会被「博客」「文章」这类全局词占据），
 * 而要看这个词在**本簇内**的权重相对它在**全局**的权重高多少。
 * 这是 TF-IDF 思想的第二次应用：把每个簇当成一篇文档。
 *
 * 但只按权重排序会选到「只在单篇文章里高频出现」的词——
 * 比如某篇文章大谈「咖啡」，这个词权重极高、区分度也极高，
 * 但它不代表这个簇的主题。所以加一条硬约束：
 * **候选词必须在本簇至少 minCoverage 比例的文档中出现**。
 * 这样选出来的词才是「这批文章共同在讲的」。
 *
 * 具体做法：
 *   1. 簇内词权重 = 簇内各文档该词权重的和
 *   2. 全局词权重 = 所有文档该词权重的和
 *   3. 区分度 = 簇内权重占比 / 全局权重占比
 *   4. 硬约束：簇内文档覆盖率 >= minCoverage
 *   5. 按「簇内权重 × log(区分度)」排序
 *
 * 标签取前 2 个词拼接。为什么不是 1 个？
 * 单个词太泛（「前端」），两个词能表达范围（「前端 · 工程化」），
 * 三个词就啰嗦了，而且中文三词拼接读起来像病句。
 */

/**
 * @param {object} index TF-IDF 索引
 * @param {Int32Array} assignments 每篇文章的簇编号
 * @param {number} k 簇数
 * @param {object} [options]
 * @param {number} [options.topN=2]        每簇最多用几个词拼标签
 * @param {number} [options.candidateN=60] 候选词池大小
 * @param {number} [options.minCoverage=0.25] 词必须出现在簇内多少比例的文档里
 * @returns {Array<{id: number, label: string, terms: Array, postCount: number}>}
 */
function labelClusters(index, assignments, k, options = {}) {
  const { topN = 2, candidateN = 60, minCoverage = 0.25 } = options;
  const { vectors, vocabulary } = index;
  const n = vectors.length;
  const V = vocabulary.length;

  // 全局词权重（所有文档累加）
  const globalWeight = new Float64Array(V);
  for (let i = 0; i < n; i += 1) {
    const v = vectors[i];
    for (let d = 0; d < V; d += 1) {
      if (v[d] > 0) globalWeight[d] += v[d];
    }
  }
  let globalTotal = 0;
  for (let d = 0; d < V; d += 1) globalTotal += globalWeight[d];

  const clusters = [];
  // 已用过的标签词，保证各簇名字不重复（否则图例里两个「学习 · 机器」无法区分）
  const usedTerms = new Set();

  for (let c = 0; c < k; c += 1) {
    const members = [];
    for (let i = 0; i < n; i += 1) {
      if (assignments[i] === c) members.push(i);
    }

    if (members.length === 0) {
      clusters.push({
        id: c,
        label: `未命名主题 ${c + 1}`,
        terms: [],
        postCount: 0,
        isEmpty: true,
      });
      continue;
    }

    // 簇内词权重 + 簇内文档频率（有多少篇文档含这个词）
    const clusterWeight = new Float64Array(V);
    const clusterDf = new Int32Array(V);
    for (const i of members) {
      const v = vectors[i];
      for (let d = 0; d < V; d += 1) {
        if (v[d] > 0) {
          clusterWeight[d] += v[d];
          clusterDf[d] += 1;
        }
      }
    }
    let clusterTotal = 0;
    for (let d = 0; d < V; d += 1) clusterTotal += clusterWeight[d];

    const minDocs = Math.min(
      members.length,
      Math.max(2, Math.ceil(members.length * minCoverage)),
    );

    // 打分
    const scored = [];
    for (let d = 0; d < V; d += 1) {
      if (clusterWeight[d] <= 0) continue;

      const clusterShare = clusterWeight[d] / (clusterTotal || 1);
      const globalShare = globalWeight[d] / (globalTotal || 1);
      // 区分度：本簇占比比全局占比高多少倍。
      // +1e-9 防止除零；下限截到 1，避免「全局词」被 log 变成负数。
      const lift = Math.max(1, clusterShare / (globalShare + 1e-9));
      // 覆盖度也参与打分：同样权重的词，出现得越普遍越适合做主题名
      const coverage = clusterDf[d] / members.length;
      const score = clusterWeight[d] * Math.log(lift) * (0.5 + coverage);
      if (score > 0) scored.push([d, score, lift, coverage]);
    }

    scored.sort((a, b) => b[1] - a[1]);

    /* 渐进降级：
     * 先只取「在足够多文章里出现」的词。若一个都没有（小簇、或簇内文章
     * 各说各的），退一步不设覆盖率门槛——否则会得到「未命名主题」这种
     * 毫无信息量的标签，还不如用权重最高的词凑一个。
     */
    let pool = scored.filter(([, , , coverage]) => coverage * members.length >= minDocs);
    if (pool.length === 0) pool = scored;

    // 去重：如果选中的词互相包含（「前端」与「前端开发」），保留分高的。
    // 同时避免与已命名的其他簇撞词——两个簇都叫「学习 · 机器」，
    // 读者在星图图例里根本分不出是两批不同的文章。
    const picked = [];
    for (const [d, score, lift, coverage] of pool.slice(0, candidateN)) {
      const term = vocabulary[d];
      const redundant = picked.some(
        (p) => p.term.includes(term) || term.includes(p.term),
      );
      if (redundant) continue;
      if (usedTerms.has(term) && picked.length === 0) continue;
      picked.push({ term, score, lift, coverage });
      if (picked.length >= topN) break;
    }

    // 若撞词导致一个词都没选到，放宽限制重选一次，
    // 宁可两个簇共享一个词，也不要出现「未命名主题」。
    if (picked.length === 0) {
      for (const [d, score, lift, coverage] of pool.slice(0, candidateN)) {
        const term = vocabulary[d];
        if (picked.some((p) => p.term.includes(term) || term.includes(p.term))) continue;
        picked.push({ term, score, lift, coverage });
        if (picked.length >= topN) break;
      }
    }

    for (const p of picked) usedTerms.add(p.term);

    clusters.push({
      id: c,
      label: buildLabel(picked),
      terms: picked,
      postCount: members.length,
      isEmpty: false,
    });
  }

  return clusters;
}

/**
 * 把候选词拼成人类可读的标签。
 *
 * 优先用前两个词（「前端 · 组件」）；
 * 若只有一个词，就用它本身；
 * 若第一个词很长（>=5 字），只用一个词，否则拼接后太冗长。
 */
function buildLabel(picked) {
  if (picked.length === 0) return '未命名主题';
  if (picked.length === 1) return picked[0].term;
  if (picked[0].term.length >= 5) return picked[0].term;

  return `${picked[0].term} · ${picked[1].term}`;
}

module.exports = { labelClusters, buildLabel };
