'use strict';

/**
 * 主流程：文章 → TF-IDF → 聚类 → 标签 → 两种输出。
 *
 * 输出 A：分类建议报告（Markdown + JSON），只建议，不写入任何文章。
 * 输出 B：知识星图数据（JSON），给前端 d3 用。
 */

const { buildIndex, topTermsOfPost } = require('./tfidf');
const {
  kmeans,
  hierarchical,
  silhouetteScore,
  chooseK,
} = require('./cluster');
const { labelClusters } = require('./label');
const { project2D } = require('./project');
const { embed, validateConfig } = require('./embedding');

/**
 * @typedef {object} ClusterOptions
 * @property {'kmeans'|'hierarchical'} [method='kmeans']
 * @property {number} [k]             指定簇数；不给则自动选
 * @property {number} [kMin=2]
 * @property {number} [kMax=8]
 * @property {number} [seed=42]
 * @property {number|'auto'} [minDf='auto'] 词最少出现在几篇文档里；auto 按语料大小自适应
 * @property {number} [maxDf=0.9]
 * @property {number} [maxVocab=8000]
 * @property {number} [titleWeight=3]
 * @property {number} [knnNeighbors=3] 星图连线：每篇连到最近的几篇
 * @property {number} [linkThreshold=0.12] 相似度低于此值不连线
 * @property {boolean} [includeIsolated=true] 是否保留孤立文章（没有任何连线）
 * @property {object} [embedding] 可选语义向量配置 {provider, local, api}
 */

/**
 * 运行完整聚类流程。
 *
 * 同步版：只用 TF-IDF。
 * 若配置了 embedding，请用 runAsync（本函数会忽略 embedding 配置并给出提示）。
 *
 * @param {Array} posts
 * @param {ClusterOptions} [options]
 * @returns {{index: object, clusters: Array, assignments: Int32Array, report: object, graph: object, meta: object}}
 */
function run(posts, options = {}) {
  const { minDf = 'auto', maxDf = 0.9, maxVocab = 8000, titleWeight = 3 } = options;
  const index = buildIndex(posts, { minDf, maxDf, maxVocab, titleWeight });

  return runWithVectors(index, options, null);
}

/**
 * 带可选语义向量的异步版本。
 *
 * 若 options.embedding.provider 是 none，行为与 run() 完全一致；
 * 否则先调 embedding 后端把每篇文章转成语义向量，再走同一套聚类流程。
 *
 * 注意：即使启用了 embedding，TF-IDF 索引仍然会被构建——
 * 因为簇标签命名依赖词表（语义向量没有「词」这个概念）。
 * 这是本包的一个设计取舍：语义向量负责「怎么分组」，词频负责「怎么命名」。
 *
 * @param {Array} posts
 * @param {ClusterOptions} [options]
 * @param {function} [log] 日志函数
 * @returns {Promise<object>}
 */
async function runAsync(posts, options = {}, log = () => {}) {
  const {
    minDf = 'auto',
    maxDf = 0.9,
    maxVocab = 8000,
    titleWeight = 3,
    embedding = {},
  } = options;

  const problems = validateConfig(embedding);
  if (problems.length > 0) {
    throw new Error(`hexo-cluster: embedding 配置有问题\n  - ${problems.join('\n  - ')}`);
  }

  const index = buildIndex(posts, { minDf, maxDf, maxVocab, titleWeight });
  const provider = embedding.provider || 'none';

  if (provider === 'none' || index.posts.length === 0) {
    const result = runWithVectors(index, options, null);
    result.meta.embedding = { provider: 'none', model: '', dim: 0 };
    return result;
  }

  log(`hexo-cluster: 使用 ${provider} embedding 提取语义向量`);
  // 用 extractText 后的纯文本喂模型：front-matter 和代码块是噪声
  const texts = index.posts.map((p) => p.text || p.raw || p.title || '');
  const emb = await embed(texts, {
    provider,
    local: embedding.local,
    api: embedding.api,
    log,
  });

  // 向量数量对不上就是严重错误，宁可报错也不要悄悄错位
  if (emb.vectors.length !== index.posts.length) {
    throw new Error(
      `hexo-cluster: embedding 返回 ${emb.vectors.length} 个向量，`
      + `但索引里有 ${index.posts.length} 篇文章`,
    );
  }

  const result = runWithVectors(index, options, emb.vectors);
  result.meta.embedding = {
    provider: emb.provider,
    model: emb.model,
    dim: emb.dim,
    cost: emb.cost,
  };
  return result;
}

/**
 * 用给定的向量跑完整流程。
 *
 * @param {object} index buildIndex 的结果
 * @param {object} options 原始选项
 * @param {Float64Array[]|null} overrideVectors 语义向量；null 表示用 TF-IDF 向量
 */
function runWithVectors(index, options, overrideVectors) {
  const {
    method = 'kmeans',
    k: fixedK,
    kMin = 2,
    kMax = 8,
    seed = 42,
    knnNeighbors = 3,
    linkThreshold = 0.12,
    includeIsolated = true,
  } = options;

  const vectors = overrideVectors || index.vectors;
  const n = vectors.length;

  if (n === 0) {
    return emptyResult(index);
  }

  // --- 选 k ---
  let k = fixedK;
  let silhouette = null;
  let kSearch = null;

  if (k == null) {
    // 文章太少时自动选 k 不可靠（2 篇选 2 簇没意义）
    if (n < 4) {
      k = 1;
    } else {
      const chosen = chooseK(vectors, { kMin, kMax, seed });
      k = chosen.k;
      silhouette = chosen.score;
      kSearch = chosen.results;
    }
  } else {
    k = Math.max(1, Math.min(k, n));
  }

  // --- 聚类 ---
  let assignments;
  let merges = null;

  if (k === 1) {
    assignments = new Int32Array(n);
    silhouette = 0;
  } else if (method === 'hierarchical') {
    const hc = hierarchical(vectors, { targetClusters: k });
    assignments = hc.assignments;
    merges = hc.merges;
    silhouette = silhouetteScore(vectors, assignments, k, 300, seed);
  } else {
    const km = kmeans(vectors, k, { seed });
    assignments = km.assignments;
    silhouette = silhouetteScore(vectors, assignments, k, 300, seed);
  }

  // --- 命名（始终用词频：语义向量没有「词」）---
  const clusters = labelClusters(index, assignments, k, { topN: 2 });

  // 给每篇补关键词
  const postKeywords = index.posts.map((_, i) =>
    topTermsOfPost(index, i, 6).map((t) => t.term),
  );

  // --- 输出 B：星图 ---
  const coords = project2D(vectors, seed);
  const graph = buildGraph({
    index,
    assignments,
    clusters,
    coords,
    postKeywords,
    knnNeighbors,
    linkThreshold,
    includeIsolated,
    vectors,
  });

  // --- 输出 A：建议报告 ---
  const report = buildReport({
    index,
    assignments,
    clusters,
    silhouette,
    kSearch,
    method,
    k,
    vectors,
  });

  return {
    index,
    clusters,
    assignments,
    report,
    graph,
    meta: {
      method,
      k,
      silhouette,
      postCount: n,
      vocabSize: index.stats.vocabSize,
      generatedAt: new Date().toISOString(),
    },
  };
}

/**
 * 构造力导向图数据。
 *
 * 连线策略：kNN 图。每篇文章连到与它余弦相似度最高的 knnNeighbors 篇，
 * 且相似度必须超过 linkThreshold。
 * 为什么用 kNN 而不是「同簇全连」？同簇全连会让 100 篇的簇产生 4950 条边，
 * 力导向会变成一团毛球。kNN 让每个点只跟最近的邻居拉在一起，
 * 自然形成星团内部的链状结构。
 */
function buildGraph({
  index,
  assignments,
  clusters,
  coords,
  postKeywords,
  knnNeighbors,
  linkThreshold,
  includeIsolated,
  vectors,
}) {
  const { posts } = index;
  const n = posts.length;
  // 连线相似度用「实际参与聚类的向量」：
  // 启用 embedding 后应该按语义相似度连线，而不是 TF-IDF 词重叠
  const usedVectors = vectors || index.vectors;

  // 节点
  const nodes = posts.map((p, i) => ({
    id: p.id,
    title: p.title,
    path: p.path || null,
    date: p.date,
    cluster: assignments[i],
    tags: p.tags,
    categories: p.categories,
    keywords: postKeywords[i],
    // 度数（被连了几次）在后面算，用来定节点大小
    degree: 0,
    x: coords[i][0],
    y: coords[i][1],
  }));

  // 连线：每篇取 top-k 最近邻
  const edgeSet = new Set();
  const links = [];

  for (let i = 0; i < n; i += 1) {
    const sims = [];
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const sim = cosineSimilarity(usedVectors[i], usedVectors[j]);
      if (sim >= linkThreshold) sims.push([j, sim]);
    }
    sims.sort((a, b) => b[1] - a[1]);

    for (const [j, sim] of sims.slice(0, knnNeighbors)) {
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      links.push({
        source: nodes[i].id,
        target: nodes[j].id,
        weight: Number(sim.toFixed(4)),
      });
      nodes[i].degree += 1;
      nodes[j].degree += 1;
    }
  }

  // 节点大小：度数映射到 1.5–7
  const maxDeg = Math.max(1, ...nodes.map((nd) => nd.degree));
  for (const nd of nodes) {
    nd.size = Number((1.5 + (nd.degree / maxDeg) * 5.5).toFixed(2));
  }

  // 孤立点处理
  const finalNodes = includeIsolated ? nodes : nodes.filter((nd) => nd.degree > 0);
  const keptIds = new Set(finalNodes.map((nd) => nd.id));
  const finalLinks = links.filter(
    (l) => keptIds.has(l.source) && keptIds.has(l.target),
  );

  // 簇信息：只保留仍有成员的簇
  const usedClusters = new Set(finalNodes.map((nd) => nd.cluster));
  const finalClusters = clusters
    .filter((c) => usedClusters.has(c.id))
    .map((c) => {
      const members = finalNodes.filter((nd) => nd.cluster === c.id);
      // 簇心：成员坐标的平均
      const cx = members.reduce((s, m) => s + m.x, 0) / (members.length || 1);
      const cy = members.reduce((s, m) => s + m.y, 0) / (members.length || 1);
      return {
        id: c.id,
        label: c.label,
        terms: c.terms.map((t) => t.term),
        postCount: members.length,
        x: Number(cx.toFixed(4)),
        y: Number(cy.toFixed(4)),
        // 半径按成员数开方，避免大簇半径爆炸
        radius: Number(Math.sqrt(members.length).toFixed(2)),
      };
    });

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      postCount: finalNodes.length,
      linkCount: finalLinks.length,
      clusterCount: finalClusters.length,
    },
    nodes: finalNodes,
    links: finalLinks,
    clusters: finalClusters,
  };
}

function cosineSimilarity(a, b) {
  // 向量已 L2 归一化，点积即余弦
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

/**
 * 生成分类建议报告。
 *
 * 关键设计：这份报告只**建议**，绝不修改文章。
 * 作者看完后自己决定把哪个簇写成 category、把哪些词加成 tag。
 */
function buildReport({ index, assignments, clusters, silhouette, kSearch, method, k, vectors }) {
  const { posts } = index;
  // 置信度必须用「实际参与聚类的向量」算，否则启用 embedding 后
  // 质心是语义向量的、距离却按 TF-IDF 算，置信度全错
  const usedVectors = vectors || index.vectors;

  // 每篇文章当前归属 vs 建议归属
  const suggestions = posts.map((p, i) => {
    const cluster = clusters[assignments[i]];
    return {
      id: p.id,
      title: p.title,
      path: p.path,
      currentTags: p.tags,
      currentCategories: p.categories,
      suggestedCluster: assignments[i],
      suggestedCategory: cluster ? cluster.label : null,
      confidence: null, // 下面算
    };
  });

  // 置信度：该文章到本簇质心的距离 vs 到次近簇质心的距离
  const centroids = computeCentroids(usedVectors, assignments, k);
  for (let i = 0; i < suggestions.length; i += 1) {
    const v = usedVectors[i];
    const own = assignments[i];
    const dOwn = distance(v, centroids[own]);
    let dNext = Infinity;
    for (let c = 0; c < k; c += 1) {
      if (c === own) continue;
      const d = distance(v, centroids[c]);
      if (d < dNext) dNext = d;
    }
    // 用相对间隔做置信度：离本簇越近、离次近越远，越可信
    const conf =
      Number.isFinite(dNext) && dNext > 0
        ? Math.max(0, Math.min(1, (dNext - dOwn) / dNext))
        : 1;
    suggestions[i].confidence = Number(conf.toFixed(3));
  }

  // 按簇分组，便于阅读
  const grouped = clusters
    .filter((c) => c.postCount > 0)
    .map((c) => ({
      cluster: c.id,
      label: c.label,
      terms: c.terms.map((t) => ({ term: t.term, score: Number(t.score.toFixed(3)), lift: Number(t.lift.toFixed(2)) })),
      postCount: c.postCount,
      posts: suggestions
        .filter((s) => s.suggestedCluster === c.id)
        .sort((a, b) => b.confidence - a.confidence),
    }));

  // 低置信度文章：可能是「跨主题」的，或分词没抓住要点
  const lowConfidence = suggestions
    .filter((s) => s.confidence < 0.15)
    .sort((a, b) => a.confidence - b.confidence);

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      method,
      k,
      silhouette: silhouette != null ? Number(silhouette.toFixed(4)) : null,
      postCount: index.stats.postCount,
      vocabSize: index.stats.vocabSize,
      kSearch: kSearch
        ? kSearch.map((r) => ({ k: r.k, silhouette: Number(r.score.toFixed(4)) }))
        : null,
    },
    clusters: grouped,
    lowConfidence,
    note:
      '本报告只提出建议，不会修改任何文章。' +
      '确认后请手动把 suggestedCategory 写进文章的 categories 字段。',
  };
}

function computeCentroids(vectors, assignments, k) {
  const dim = vectors[0] ? vectors[0].length : 0;
  const sums = Array.from({ length: k }, () => new Float64Array(dim));
  const counts = new Int32Array(k);
  for (let i = 0; i < vectors.length; i += 1) {
    const c = assignments[i];
    counts[c] += 1;
    for (let d = 0; d < dim; d += 1) sums[c][d] += vectors[i][d];
  }
  return sums.map((s, c) => {
    if (counts[c] === 0) return s;
    const out = new Float64Array(dim);
    for (let d = 0; d < dim; d += 1) out[d] = s[d] / counts[c];
    return out;
  });
}

function distance(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

function emptyResult(index) {
  return {
    index,
    clusters: [],
    assignments: new Int32Array(0),
    report: {
      meta: {
        generatedAt: new Date().toISOString(),
        method: 'none',
        k: 0,
        silhouette: null,
        postCount: 0,
        vocabSize: 0,
        kSearch: null,
      },
      clusters: [],
      lowConfidence: [],
      note: '没有可分析的文章（可能都被过滤为空向量）。',
    },
    graph: {
      meta: {
        generatedAt: new Date().toISOString(),
        postCount: 0,
        linkCount: 0,
        clusterCount: 0,
      },
      nodes: [],
      links: [],
      clusters: [],
    },
    meta: { method: 'none', k: 0, silhouette: null, postCount: 0, vocabSize: 0 },
  };
}

module.exports = { run, runAsync, runWithVectors };
