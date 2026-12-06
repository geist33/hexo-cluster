'use strict';

/**
 * 可选的语义向量后端。
 *
 * 默认（provider: 'none'）不使用本模块——TF-IDF 已经够用，且零依赖零费用。
 * 本模块只在用户显式配置 embedding 时才会被调用。
 *
 * 为什么做成「可选」而不是默认？
 *   1. 本地模型要下 100MB+ 权重，首次构建会卡几分钟，把「npx hexo g」变慢是灾难
 *   2. API 调用要花钱，博客构建不该默认产生费用
 *   3. TF-IDF 对「同义不同词」不敏感，但对「同一批文章聚成簇」这个任务足够
 *      （聚类的目标是分组，不是语义检索）
 *
 * 三个 provider：
 *   - 'none'  不启用，走 TF-IDF（默认）
 *   - 'local' 用 transformers.js 在本地跑小型 embedding 模型（零 API 费用）
 *   - 'api'   调 OpenAI 兼容的 /v1/embeddings 接口
 *
 * 本地模型选型说明：
 *   - 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' 多语言，中文可用，约 120MB
 *   - 'Xenova/all-MiniLM-L6-v2' 英文最优，中文效果差，约 90MB
 *   - 'Xenova/bge-small-zh-v1.5' 中文专用，效果更好但社区版本偶有兼容问题
 * 默认用多语言版，因为博客通常中英混排。
 */

const DEFAULT_LOCAL_MODEL = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';

/**
 * 把一组文本转成向量。
 *
 * @param {string[]} texts 每篇文章的纯文本（建议用 extractText 处理过的）
 * @param {object} options
 * @param {'none'|'local'|'api'} [options.provider='none']
 * @param {object} [options.local]   本地配置 { model, cacheDir, batchSize }
 * @param {object} [options.api]     API 配置 { baseUrl, apiKey, model, batchSize, timeout, dimensions }
 * @param {function} [options.log]   日志函数
 * @returns {Promise<{vectors: Float64Array[]|null, provider: string, model: string, dim: number, cost: object}>}
 */
async function embed(texts, options = {}) {
  const provider = options.provider || 'none';
  const log = options.log || (() => {});

  if (provider === 'none') {
    return { vectors: null, provider: 'none', model: '', dim: 0, cost: { calls: 0 } };
  }

  if (!Array.isArray(texts) || texts.length === 0) {
    return { vectors: [], provider, model: '', dim: 0, cost: { calls: 0 } };
  }

  if (provider === 'local') {
    return embedLocal(texts, options.local || {}, log);
  }

  if (provider === 'api') {
    return embedApi(texts, options.api || {}, log);
  }

  throw new Error(`hexo-cluster: 未知的 embedding provider "${provider}"，可选 none / local / api`);
}

/* ------------------------------------------------------------------ */
/* 本地：transformers.js                                               */
/* ------------------------------------------------------------------ */

async function embedLocal(texts, config, log) {
  const model = config.model || DEFAULT_LOCAL_MODEL;
  const batchSize = config.batchSize || 8;

  // 动态导入：transformers.js 不是本包的依赖。
  // 用户想用本地 embedding 就自己装，不想用就永远不加载这行代码。
  // 这样包体积和安装时间都不受影响。
  let pipeline;
  try {
    // 优先新包名 @huggingface/transformers（2024 年后改名），
    // 回退到旧包名 @xenova/transformers
    const mod = await import('@huggingface/transformers').catch(() =>
      import('@xenova/transformers'),
    );
    pipeline = mod.pipeline;
  } catch (err) {
    throw new Error(
      'hexo-cluster: 本地 embedding 需要先安装 transformers.js\n'
      + '  npm i -D @huggingface/transformers\n'
      + `  原始错误: ${err.message}`,
    );
  }

  log(`hexo-cluster: 正在加载本地模型 ${model}（首次运行需下载权重，请耐心等待）`);

  const extractor = await pipeline('feature-extraction', model, {
    cache_dir: config.cacheDir || undefined,
    quantized: config.quantized !== false, // 默认用 int8 量化版，体积小 4 倍
  });

  const vectors = [];
  const total = texts.length;

  for (let start = 0; start < total; start += batchSize) {
    const batch = texts.slice(start, start + batchSize);
    const out = await extractor(batch, { pooling: 'mean', normalize: true });
    // out 是 Tensor，数据在 out.data 里，形状 [batch, dim]
    const dim = out.dims[out.dims.length - 1];
    for (let i = 0; i < batch.length; i += 1) {
      const vec = new Float64Array(dim);
      for (let d = 0; d < dim; d += 1) vec[d] = out.data[i * dim + d];
      vectors.push(vec);
    }
    log(`hexo-cluster: 本地 embedding ${Math.min(start + batchSize, total)}/${total}`);
  }

  const dim = vectors.length > 0 ? vectors[0].length : 0;
  return {
    vectors,
    provider: 'local',
    model,
    dim,
    cost: { calls: 0, modelLoad: 1 },
  };
}

/* ------------------------------------------------------------------ */
/* API：OpenAI 兼容 /v1/embeddings                                     */
/* ------------------------------------------------------------------ */

async function embedApi(texts, config, log) {
  const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = config.apiKey || process.env.OPENAI_API_KEY || '';
  const model = config.model || 'text-embedding-3-small';
  const batchSize = config.batchSize || 64;
  const timeout = config.timeout || 60000;

  if (!apiKey) {
    throw new Error(
      'hexo-cluster: API embedding 需要 apiKey\n'
      + '  在 _config.yml 里配置 hexo_cluster.embedding.api.apiKey，\n'
      + '  或设置环境变量 OPENAI_API_KEY',
    );
  }

  const vectors = [];
  const total = texts.length;
  let calls = 0;

  for (let start = 0; start < total; start += batchSize) {
    const batch = texts.slice(start, start + batchSize);
    const body = { model, input: batch };
    // text-embedding-3-* 支持降维，能省存储与计算
    if (config.dimensions) body.dimensions = config.dimensions;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    let res;
    try {
      res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        throw new Error(`hexo-cluster: embedding API 请求超时（${timeout}ms）`);
      }
      throw new Error(`hexo-cluster: embedding API 请求失败: ${err.message}`);
    }
    clearTimeout(timer);
    calls += 1;

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `hexo-cluster: embedding API 返回 ${res.status}\n  ${detail.slice(0, 500)}`,
      );
    }

    const json = await res.json();
    if (!json.data || !Array.isArray(json.data)) {
      throw new Error('hexo-cluster: embedding API 返回格式不正确，缺少 data 数组');
    }

    // 按 index 排序，防止服务端乱序返回导致向量与文章错位
    const sorted = json.data.slice().sort((a, b) => a.index - b.index);
    for (const item of sorted) {
      vectors.push(Float64Array.from(item.embedding));
    }

    log(`hexo-cluster: API embedding ${Math.min(start + batchSize, total)}/${total}`);
  }

  // L2 归一化：后面所有相似度计算都假定向量已归一化
  for (const vec of vectors) {
    let sum = 0;
    for (let i = 0; i < vec.length; i += 1) sum += vec[i] * vec[i];
    const norm = Math.sqrt(sum) || 1;
    for (let i = 0; i < vec.length; i += 1) vec[i] /= norm;
  }

  return {
    vectors,
    provider: 'api',
    model,
    dim: vectors.length > 0 ? vectors[0].length : 0,
    cost: { calls, texts: total },
  };
}

/**
 * 校验 embedding 配置，返回可读的问题列表（不抛异常）。
 * 用于在构建早期给出友好提示，而不是等到调用时炸掉。
 */
function validateConfig(config = {}) {
  const problems = [];
  const provider = config.provider || 'none';

  if (!['none', 'local', 'api'].includes(provider)) {
    problems.push(`embedding.provider 必须是 none / local / api，当前是 "${provider}"`);
    return problems;
  }

  if (provider === 'api') {
    const api = config.api || {};
    if (!api.apiKey && !process.env.OPENAI_API_KEY) {
      problems.push('embedding.provider 是 api，但没有配置 apiKey（也没有 OPENAI_API_KEY 环境变量）');
    }
    if (api.baseUrl && !/^https?:\/\//.test(api.baseUrl)) {
      problems.push(`embedding.api.baseUrl 必须以 http:// 或 https:// 开头，当前是 "${api.baseUrl}"`);
    }
  }

  if (provider === 'local') {
    const local = config.local || {};
    // 注意不能写成 `if (local.batchSize && ...)`：batchSize 为 0 时
    // 左侧就是 falsy，越界值反而被放过。必须显式判断是否为数字。
    if (local.batchSize != null
      && (typeof local.batchSize !== 'number' || local.batchSize < 1 || local.batchSize > 64)) {
      problems.push('embedding.local.batchSize 必须是 1~64 的数字，当前是 ' + local.batchSize);
    }
  }

  return problems;
}

module.exports = {
  embed,
  validateConfig,
  DEFAULT_LOCAL_MODEL,
  _internal: { embedLocal, embedApi },
};
