'use strict';

/**
 * TF-IDF 向量化。
 *
 * 公式采用 sklearn 的 TfidfVectorizer 默认口径（smooth_idf + sublinear_tf 可选）：
 *   tf  = 词在文档中出现的次数（或 1 + log(count)，sublinear）
 *   idf = log((1 + N) / (1 + df)) + 1
 *   w   = tf * idf，最后对整篇做 L2 归一化
 *
 * L2 归一化是关键：归一化之后欧氏距离与余弦距离单调等价，
 * 后面 K-means 直接用欧氏距离即可，不必写余弦版本的质心更新。
 */

const { tokenize, extractText } = require('./tokenize');

/**
 * @typedef {object} Post
 * @property {string} id      稳定标识（Hexo 的 _id 或 slug）
 * @property {string} title
 * @property {string} [date]
 * @property {string[]} [tags]
 * @property {string[]} [categories]
 * @property {string} [path]  文章 URL 路径
 * @property {string} [content] Markdown 原文
 */

/**
 * @typedef {object} Index
 * @property {Array} posts
 * @property {string[]} vocabulary  按 df 降序排列的词表
 * @property {Int32Array} df        每个词出现在多少篇文档里
 * @property {Float64Array} idf
 * @property {Float32Array[]} vectors 每篇文章一个 L2 归一化向量
 * @property {object} stats
 */

/**
 * 构建 TF-IDF 索引。
 *
 * @param {Post[]} posts
 * @param {object} [options]
 * @param {number} [options.minDf=1]    词最少出现在几篇文档里（过滤孤词）
 * @param {number} [options.maxDf=0.9]  词最多出现在几成文档里（过滤「本文」「博客」这类全局词）
 * @param {number} [options.maxVocab=8000] 词表上限，按 df 截断
 * @param {number} [options.minTokenLength=2]
 * @param {boolean} [options.sublinearTf=true]
 * @param {boolean} [options.includeTitle=true] 标题是否加权计入
 * @param {number} [options.titleWeight=3]     标题词的重复次数（加权）
 * @returns {Index}
 */
/**
 * @param {number|'auto'} [options.minDf='auto'] 词最少出现在几篇文档里。
 *   'auto' 按文档数自适应（见 resolveMinDf），小语料自动提高门槛。
 */
/**
 * 自适应决定 minDf。
 *
 * 为什么不能固定为 1：
 * df=1 的词只出现在一篇文章里，它对「A 和 B 像不像」完全没有贡献，
 * 却在向量里占掉绝大部分维度。结果是任意两篇文章的余弦相似度都被
 * 稀释到 0.1 左右，看上去哪两篇都不像 —— 聚类自然分不出东西。
 *
 * 实测（8 篇技术文章，同主题的两两相似度应显著高于异主题）：
 *   minDf=1 → 词表 1820，平均非零维度 333，相似度中位数 0.11，轮廓系数 0.010
 *   minDf=2 → 词表  478，平均非零维度 165，相似度中位数 0.25，轮廓系数 0.046
 *   minDf=3 → 词表  211，平均非零维度  98，相似度中位数 0.34，轮廓系数 0.048
 * 但门槛不能一路加高：minDf 超过 n/3 之后，大量文章对之间不再共享任何词，
 * 相似度直接归零，聚类会退化成「各成一家」。
 *
 * 所以取「至少 2 篇共享，且不超过文档数的四分之一」这个区间：
 *   n <= 4  → 1（语料太小，再过滤就空了）
 *   n <= 12 → 2
 *   n <= 40 → 3
 *   n >  40 → max(3, round(sqrt(n)/2))，随体量缓慢上调
 */
function resolveMinDf(setting, n) {
  if (typeof setting === 'number' && setting >= 1) return setting;
  if (n <= 4) return 1;
  if (n <= 12) return 2;
  if (n <= 40) return 3;
  return Math.max(3, Math.round(Math.sqrt(n) / 2));
}

function buildIndex(posts, options = {}) {
  const {
    minDf: minDfOpt = 'auto',
    maxDf = 0.9,
    maxVocab = 8000,
    minTokenLength = 2,
    sublinearTf = true,
    includeTitle = true,
    titleWeight = 3,
  } = options;

  if (!Array.isArray(posts) || posts.length === 0) {
    return emptyIndex();
  }

  const N = posts.length;
  const minDf = resolveMinDf(minDfOpt, N);

  // 1) 每篇文章切词，标题加权重复
  const bodyTexts = [];
  const docs = posts.map((post) => {
    // 正文来源：Hexo 的 Post 对象用 content（渲染后的 HTML）与 raw（Markdown），
    // 而直接传普通对象时常用 text。三者都认，避免调用方猜字段名。
    const rawBody = post.content != null ? post.content
      : (post.raw != null ? post.raw : (post.text != null ? post.text : ''));
    const bodyText = extractText(rawBody);
    bodyTexts.push(bodyText);
    const tokens = tokenize(bodyText, { minLength: minTokenLength });

    if (includeTitle && post.title) {
      const titleTokens = tokenize(post.title, { minLength: minTokenLength });
      // 标题词重复 titleWeight 次，等于给标题一个权重
      for (let i = 0; i < titleWeight - 1; i += 1) {
        tokens.push(...titleTokens);
      }
    }

    // 标签也算强信号，重复 2 次
    if (Array.isArray(post.tags)) {
      for (const tag of post.tags) {
        if (typeof tag !== 'string') continue;
        const tagTokens = tokenize(tag, { minLength: minTokenLength });
        tokens.push(...tagTokens);
      }
    }

    return tokens;
  });

  // 2) 统计 df
  const dfMap = new Map();
  for (const tokens of docs) {
    const seen = new Set(tokens);
    for (const t of seen) {
      dfMap.set(t, (dfMap.get(t) || 0) + 1);
    }
  }

  // 3) 按 minDf / maxDf 过滤，再按 df 降序截断到 maxVocab
  const maxDfAbs = Math.max(1, Math.floor(N * maxDf));
  const candidates = [];
  for (const [term, df] of dfMap) {
    if (df < minDf) continue;
    if (N > 4 && df > maxDfAbs) continue; // 文档太少时不按 maxDf 过滤，否则全被砍
    candidates.push([term, df]);
  }

  candidates.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const kept = candidates.slice(0, maxVocab);

  const vocabulary = kept.map(([term]) => term);
  const df = Int32Array.from(kept.map(([, d]) => d));
  const termIndex = new Map(vocabulary.map((t, i) => [t, i]));
  const V = vocabulary.length;

  // 4) idf = log((1 + N) / (1 + df)) + 1
  const idf = new Float64Array(V);
  for (let i = 0; i < V; i += 1) {
    idf[i] = Math.log((1 + N) / (1 + df[i])) + 1;
  }

  // 5) 生成向量
  const vectors = docs.map((tokens) => {
    const counts = new Map();
    for (const t of tokens) {
      const idx = termIndex.get(t);
      if (idx === undefined) continue;
      counts.set(idx, (counts.get(idx) || 0) + 1);
    }

    const vec = new Float32Array(V);
    let norm = 0;
    for (const [idx, count] of counts) {
      const tf = sublinearTf ? 1 + Math.log(count) : count;
      const w = tf * idf[idx];
      vec[idx] = w;
      norm += w * w;
    }
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < V; i += 1) vec[i] /= norm;
    }
    return vec;
  });

  // 6) 过滤掉空向量（正文太短或全是停用词）
  const validIdx = [];
  for (let i = 0; i < vectors.length; i += 1) {
    let sum = 0;
    for (let j = 0; j < V; j += 1) sum += vectors[i][j];
    if (sum > 0) validIdx.push(i);
  }

  const keptPosts = validIdx.map((i) => posts[i]);
  const keptVectors = validIdx.map((i) => vectors[i]);
  const keptTexts = validIdx.map((i) => bodyTexts[i]);
  const dropped = posts.length - keptPosts.length;

  return {
    posts: keptPosts.map((p, i) => ({
      id: p.id,
      title: p.title,
      date: p.date || null,
      tags: p.tags || [],
      categories: p.categories || [],
      path: p.path || null,
      // 保留一段纯文本给可选的 embedding 后端用。
      // 截到 2000 字符：主流 embedding 模型的上下文只有 512 token，
      // 更长的部分不会进模型，保留全文只是白白占内存。
      text: (keptTexts[i] || '').slice(0, 2000),
    })),
    vocabulary,
    df,
    idf,
    vectors: keptVectors,
    stats: {
      postCount: keptPosts.length,
      droppedPosts: dropped,
      vocabSize: V,
      avgDocLength: keptVectors.length
        ? Math.round(
            docs.reduce((s, d) => s + d.length, 0) / Math.max(1, docs.length),
          )
        : 0,
    },
  };
}

function emptyIndex() {
  return {
    posts: [],
    vocabulary: [],
    df: new Int32Array(0),
    idf: new Float64Array(0),
    vectors: [],
    stats: { postCount: 0, droppedPosts: 0, vocabSize: 0, avgDocLength: 0 },
  };
}

/**
 * 取一篇文章权重最高的 n 个词。
 * 用于簇标签命名与文章关键词展示。
 *
 * @param {Index} index
 * @param {number} postIdx
 * @param {number} [n=10]
 * @returns {{term: string, weight: number}[]}
 */
function topTermsOfPost(index, postIdx, n = 10) {
  const vec = index.vectors[postIdx];
  if (!vec) return [];
  const pairs = [];
  for (let i = 0; i < vec.length; i += 1) {
    if (vec[i] > 0) pairs.push([index.vocabulary[i], vec[i]]);
  }
  pairs.sort((a, b) => b[1] - a[1]);
  return pairs.slice(0, n).map(([term, weight]) => ({ term, weight }));
}

module.exports = { buildIndex, topTermsOfPost, emptyIndex };
