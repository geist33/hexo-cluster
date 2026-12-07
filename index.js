'use strict';

/**
 * hexo-cluster — Hexo 插件入口。
 *
 * 在 `hexo generate` 的 before_generate 阶段跑聚类，
 * 然后注册两个生成器产出：
 *   1. /cluster-report/  分类建议报告（HTML，仅本地可见，可选）
 *   2. /starmap/         知识星图（读者可见）
 *   3. /starmap/data.json 星图数据
 *
 * 同时把 report 写一份 Markdown 到项目根目录的 `.cluster/report.md`，
 * 方便作者在编辑器里直接看，不用启动服务器。
 */

const fs = require('fs');
const path = require('path');

const { run, runAsync } = require('./lib/pipeline');
const { renderReport } = require('./lib/report');
const { renderStarmapHTML } = require('./lib/starmap');

const DEFAULT_CONFIG = {
  enable: true,

  /** 聚类方法：'kmeans' | 'hierarchical' */
  method: 'kmeans',

  /** 簇数。null = 自动选（按轮廓系数） */
  k: null,
  kMin: 2,
  kMax: 8,

  /** 随机种子，固定它保证每次构建的星图一致 */
  seed: 42,

  /** 特征提取参数 */
  minDf: 'auto',
  maxDf: 0.9,
  maxVocab: 8000,
  titleWeight: 3,

  /** 星图连线：每篇连到最近的几篇，相似度阈值 */
  knnNeighbors: 3,
  linkThreshold: 0.12,
  includeIsolated: true,

  /** 星图页面 */
  starmap: {
    /** 是否生成星图页面 */
    enable: true,
    /** 页面路径（相对站点根） */
    path: 'starmap/',
    /** 页面标题 */
    title: '知识星图',
    /** 副标题 */
    subtitle: '看见你思想的形状',
    /** 是否在导航菜单里加链接 */
    addToMenu: true,
    /** 菜单显示名 */
    menuName: '星图',
    /** 菜单图标（Font Awesome class） */
    menuIcon: 'fas fa-star',
    /**
     * 渲染引擎：'d3' | 'lite'
     * d3 从 CDN 加载（视觉完整），lite 用内置引擎（零请求，国内友好）。
     * d3 加载失败会自动退回 lite，不会白屏。
     */
    engine: 'd3',
    /** d3 的地址。国内访问慢可以换成本地路径或国内 CDN */
    d3Url: '',
  },

  /** 建议报告 */
  report: {
    /** 是否生成 Markdown 报告到本地文件 */
    enable: true,
    /** 报告输出路径（相对项目根） */
    outputPath: '.cluster/report.md',
    /** 是否同时生成网页版（会被公开，默认关闭） */
    publicPage: false,
    /** 网页版路径 */
    publicPath: 'cluster-report/',
  },

  /** 只在文章数达到此值时运行（太少聚类没意义） */
  minPosts: 4,

  /** 排除的文章（按 source 相对路径 glob 的简化版：子串匹配） */
  exclude: [],

  /**
   * 可选的语义向量后端。
   *
   * 默认 'none'：只用 TF-IDF，零依赖、零费用、零网络请求。
   * 只有你觉得 TF-IDF 分簇不准时再开——它不知道「React」和「组件化」
   * 是同一件事，这种同义不同词的情况才需要语义向量。
   *
   * provider: 'none' | 'local' | 'api'
   *   local 用 transformers.js 在本地跑（零 API 费用，但要下载 100MB+ 权重）
   *   api   调 OpenAI 兼容接口（要 key，要钱，但快且不用装大包）
   */
  embedding: {
    provider: 'none',
    local: {
      /** 多语言模型，中英混排博客用这个 */
      model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      /** 模型缓存目录，null 用 transformers.js 默认位置 */
      cacheDir: null,
      /** 每批处理几篇 */
      batchSize: 8,
      /** 用 int8 量化版（体积小 4 倍，精度略降） */
      quantized: true,
    },
    api: {
      baseUrl: 'https://api.openai.com/v1',
      /** 建议用环境变量 OPENAI_API_KEY 而不是写在这里 */
      apiKey: '',
      model: 'text-embedding-3-small',
      batchSize: 64,
      /** 降维（仅 text-embedding-3-* 支持），能省存储 */
      dimensions: null,
      timeout: 60000,
    },
  },
};

function init(hexo) {
  // 用 require 方式直接引用本包（非 Hexo 加载）时不会传 hexo 进来，直接跳过
  if (!hexo) return;

  const log = hexo.log;

  // 合并用户配置
  const userConfig = hexo.config.hexo_cluster || {};
  const config = deepMerge(DEFAULT_CONFIG, userConfig);

  if (!config.enable) {
    log.info('hexo-cluster: 已禁用');
    return;
  }

  let clusterResult = null;
  let hasRun = false;
  let lastRunAt = 0;

  /**
   * 收集文章。用 hexo.locals 拿已渲染的 Post 对象，
   * 这样能拿到 title/tags/categories/path 等完整字段。
   */
  function collectPosts() {
    const posts = hexo.locals.get('posts');
    const list = [];

    posts.each((post) => {
      const source = post.source || '';

      // 排除规则
      if (config.exclude.some((pattern) => source.includes(pattern))) return;
      // 草稿默认不参与（Hexo 的 drafts 在 generate 时本来就不含）
      if (post.published === false) return;

      list.push({
        id: post._id || post.slug || source,
        title: post.title || '(无标题)',
        date: post.date ? post.date.toISOString() : null,
        tags: (post.tags && post.tags.toArray ? post.tags.toArray() : []).map((t) => t.name),
        categories: (post.categories && post.categories.toArray
          ? post.categories.toArray()
          : []
        ).map((c) => c.name),
        path: post.path ? `/${post.path}` : null,
        content: post.raw || post.content || '',
      });
    });

    return list;
  }

  function ensureResult() {
    // 一次 generate 里可能有多次调用（钩子 + 生成器），缓存结果。
    // 用独立的 hasRun 标记而不是判断 clusterResult 是否为 null——
    // 文章数不足时 clusterResult 本来就是 null，会导致每次都重跑并重复打日志。
    if (hasRun && Date.now() - lastRunAt < 1000) return clusterResult;

    const posts = collectPosts();

    if (posts.length < config.minPosts) {
      log.info(
        `hexo-cluster: 只有 ${posts.length} 篇文章，少于 minPosts=${config.minPosts}，跳过聚类`,
      );
      clusterResult = null;
      hasRun = true;
      lastRunAt = Date.now();
      return null;
    }

    const t0 = Date.now();
    log.info(`hexo-cluster: 正在分析 ${posts.length} 篇文章…`);

    try {
      clusterResult = run(posts, buildPipelineOptions());

      const ms = Date.now() - t0;
      log.info(
        `hexo-cluster: 完成，${clusterResult.meta.k} 个主题，` +
          `轮廓系数 ${clusterResult.meta.silhouette == null ? '—' : clusterResult.meta.silhouette.toFixed(3)}，` +
          `耗时 ${ms}ms`,
      );

      // 写 Markdown 报告
      if (config.report.enable) {
        writeReport(clusterResult);
      }

      lastRunAt = Date.now();
      hasRun = true;
      return clusterResult;
    } catch (err) {
      log.error(`hexo-cluster: 聚类失败 —— ${err.message}`);
      if (err.stack) log.debug(err.stack);
      clusterResult = null;
      lastRunAt = Date.now();
      hasRun = true;
      return null;
    }
  }

  function buildPipelineOptions() {
    return {
      method: config.method,
      k: config.k,
      kMin: config.kMin,
      kMax: config.kMax,
      seed: config.seed,
      minDf: config.minDf,
      maxDf: config.maxDf,
      maxVocab: config.maxVocab,
      titleWeight: config.titleWeight,
      knnNeighbors: config.knnNeighbors,
      linkThreshold: config.linkThreshold,
      includeIsolated: config.includeIsolated,
      embedding: config.embedding,
    };
  }

  /**
   * 异步版：配置了 embedding 时走这条路径。
   *
   * 为什么单独一个函数而不是把 ensureResult 直接改成 async？
   * 因为 embedding 默认是 none，这条路径不需要任何异步开销。
   * 保持同步路径能让未启用 embedding 的用户完全感知不到本功能的存在。
   */
  async function ensureResultAsync() {
    if (clusterResult && Date.now() - lastRunAt < 1000) return clusterResult;

    const provider = (config.embedding && config.embedding.provider) || 'none';
    if (provider === 'none') return ensureResult();

    const posts = collectPosts();
    if (posts.length < config.minPosts) {
      log.info(
        `hexo-cluster: 只有 ${posts.length} 篇文章，少于 minPosts=${config.minPosts}，跳过聚类`,
      );
      clusterResult = null;
      lastRunAt = Date.now();
      hasRun = true;
      return null;
    }

    const t0 = Date.now();
    log.info(`hexo-cluster: 正在分析 ${posts.length} 篇文章（${provider} embedding）…`);

    try {
      clusterResult = await runAsync(posts, buildPipelineOptions(), (msg) => log.info(msg));

      const ms = Date.now() - t0;
      log.info(
        `hexo-cluster: 完成，${clusterResult.meta.k} 个主题，` +
          `轮廓系数 ${clusterResult.meta.silhouette == null ? '—' : clusterResult.meta.silhouette.toFixed(3)}，` +
          `耗时 ${ms}ms`,
      );

      if (config.report.enable) {
        writeReport(clusterResult);
      }

      lastRunAt = Date.now();
      hasRun = true;
      return clusterResult;
    } catch (err) {
      log.error(`hexo-cluster: 聚类失败 —— ${err.message}`);
      if (err.stack) log.debug(err.stack);
      clusterResult = null;
      lastRunAt = Date.now();
      hasRun = true;
      return null;
    }
  }

  function writeReport(result) {
    try {
      const md = renderReport(result.report, {
        siteTitle: hexo.config.title || '',
      });
      const outPath = path.join(hexo.base_dir, config.report.outputPath);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, md, 'utf8');
      log.info(`hexo-cluster: 建议报告已写入 ${path.relative(hexo.base_dir, outPath)}`);
    } catch (err) {
      log.warn(`hexo-cluster: 写报告失败 —— ${err.message}`);
    }
  }

  /* ---------------------------------------------------------------- *
   * 钩子
   * ---------------------------------------------------------------- */

  hexo.extend.filter.register('before_generate', () => ensureResultAsync());

  /* ---------------------------------------------------------------- *
   * 生成器：星图页 + 数据 + 报告页
   * ---------------------------------------------------------------- */

  hexo.extend.generator.register('hexo-cluster', async function (locals) {
    // before_generate 已经跑过聚类，这里基本是直接命中缓存；
    // 但若钩子顺序变了或单跑 generate 命令，这里能兜底
    const result = await ensureResultAsync();

    /* 文章不够（或聚类没跑成）时仍然产出星图页面。
     * 否则导航栏那个「星图」入口点进去就是 404——链接在、页面不在，
     * 比干脆不显示更糟。给它一个空状态页，说明还差多少篇。
     */
    if (!result || result.graph.nodes.length === 0) {
      if (!config.starmap.enable) return [];
      const count = collectPosts().length;
      const siteCfg = hexo.config;
      const rootPath = (siteCfg.root || '/').replace(/\/?$/, '/');
      return [
        {
          path: `${config.starmap.path}index.html`,
          data: renderStarmapHTML({
            graph: { nodes: [], links: [], clusters: [] },
            title: config.starmap.title,
            subtitle: config.starmap.subtitle,
            siteTitle: siteCfg.title || '',
            dataUrl: `${rootPath}${config.starmap.path}data.json`,
            base: rootPath,
            darkmode: !!(hexo.theme.config && hexo.theme.config.darkmode && hexo.theme.config.darkmode.enable),
            engine: config.starmap.engine,
            d3Url: config.starmap.d3Url || undefined,
            emptyHint: `目前有 ${count} 篇文章，至少需要 ${config.minPosts} 篇才能绘出星图。`,
          }),
        },
      ];
    }

    const routes = [];
    const siteConfig = hexo.config;
    const base = (siteConfig.root || '/').replace(/\/?$/, '/');

    // --- 数据 JSON ---
    if (config.starmap.enable) {
      routes.push({
        path: `${config.starmap.path}data.json`,
        data: JSON.stringify(result.graph),
      });

      // --- 星图页面 ---
      const html = renderStarmapHTML({
        graph: result.graph,
        title: config.starmap.title,
        subtitle: config.starmap.subtitle,
        siteTitle: siteConfig.title || '',
        dataUrl: `${base}${config.starmap.path}data.json`,
        base,
        darkmode: !!(hexo.theme.config && hexo.theme.config.darkmode && hexo.theme.config.darkmode.enable),
        engine: config.starmap.engine,
        d3Url: config.starmap.d3Url || undefined,
      });

      routes.push({
        path: `${config.starmap.path}index.html`,
        data: html,
      });
    }

    // --- 报告网页版（默认关闭，因为会公开） ---
    if (config.report.publicPage) {
      const md = renderReport(result.report, { siteTitle: siteConfig.title || '' });
      routes.push({
        path: `${config.report.publicPath}index.html`,
        data: renderSimplePage({
          title: '知识聚类建议报告',
          siteTitle: siteConfig.title || '',
          markdown: md,
          base,
        }),
      });
    }

    return routes;
  });

  /* ---------------------------------------------------------------- *
   * 注入：给导航菜单加「星图」入口
   * ---------------------------------------------------------------- */

  hexo.extend.filter.register('after_render:html', (html) => {
    if (!config.starmap.enable || !config.starmap.addToMenu) return html;

    // 只在首页注入一次，避免每个页面都加
    // 用导航栏的菜单容器定位：Butterfly 的 #menus
    const root = (hexo.config.root || '/').replace(/\/?$/, '/');
    const menuLink =
      '<div class="menus_items"><div class="menus_item">' +
      `<a class="site-page" href="${root}${config.starmap.path}">` +
      `<i class="fa-fw ${config.starmap.menuIcon}"></i>` +
      `<span> ${config.starmap.menuName}</span>` +
      '</a></div></div>';

    // 已有就不重复加
    if (html.includes(`href="${root}${config.starmap.path}"`)) return html;

    /* 插到 Butterfly 的 #menus 容器末尾。
     *
     * 这里不能用 /(<div id="menus">)([\s\S]*?)(<\/div>)/ —— 非贪婪匹配会在
     * 第一个 </div> 处停下，而 #menus 内部还嵌着 #search-button 这个 div，
     * 结果链接被插进 #search-button 里面（和搜索按钮重叠）。
     *
     * 改为做一次真实的标签配平扫描，找到 #menus 自己那个闭合 </div>。
     * 找不到就原样返回，绝不猜测插入位置。
     */
    const openTag = /<div\s+id="menus"[^>]*>/i.exec(html);
    if (!openTag) return html;

    const bodyStart = openTag.index + openTag[0].length;
    const closeAt = findMatchingCloseDiv(html, bodyStart);
    if (closeAt < 0) return html;

    return html.slice(0, closeAt) + menuLink + html.slice(closeAt);
  });
}

/* ------------------------------------------------------------------ *
 * 工具
 * ------------------------------------------------------------------ */

function deepMerge(target, source) {
  const out = { ...target };
  for (const key of Object.keys(source)) {
    const sv = source[key];
    const tv = target[key];
    if (
      sv &&
      typeof sv === 'object' &&
      !Array.isArray(sv) &&
      tv &&
      typeof tv === 'object' &&
      !Array.isArray(tv)
    ) {
      out[key] = deepMerge(tv, sv);
    } else {
      out[key] = sv;
    }
  }
  return out;
}

/**
 * 极简 Markdown → HTML，只处理报告用到的语法：
 * 标题、表格、列表、粗体、行内代码、链接、引用、分割线、details。
 * 不引 markdown-it 是为了保持零依赖。
 */
function renderSimplePage({ title, siteTitle, markdown, base }) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}${siteTitle ? ` - ${escapeHtml(siteTitle)}` : ''}</title>
<style>
  :root { --bg:#fafafb; --fg:#2b2b33; --meta:#5c5c68; --line:#e4e2e9; --accent:#6b4f96; --card:#fff; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#1f2028; --fg:#e6e4ea; --meta:#a8a5b3; --line:#3a3b48; --accent:#a78bfa; --card:#262732; }
  }
  * { box-sizing: border-box; }
  body {
    margin:0; padding:2.5rem 1.25rem; background:var(--bg); color:var(--fg);
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
    line-height:1.85; font-size:15px;
  }
  main { max-width: 880px; margin: 0 auto; }
  h1 { font-size:1.75rem; margin:0 0 .5rem; }
  h2 { font-size:1.25rem; margin:2.5rem 0 .75rem; padding-bottom:.4rem; border-bottom:1px solid var(--line); }
  h3 { font-size:1.05rem; margin:1.75rem 0 .5rem; }
  a { color:var(--accent); }
  table { width:100%; border-collapse:collapse; margin:.75rem 0 1.25rem; font-size:14px; }
  th, td { padding:.45rem .7rem; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
  th { font-weight:600; color:var(--meta); font-size:13px; }
  code { background:rgba(107,79,150,.08); padding:.1em .35em; border-radius:4px; font-size:.9em; }
  pre { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:1rem; overflow-x:auto; }
  pre code { background:none; padding:0; }
  blockquote { margin:1rem 0; padding:.6rem 1rem; border-left:3px solid var(--accent); background:rgba(107,79,150,.04); color:var(--meta); }
  details { margin:.75rem 0; padding:.5rem .75rem; border:1px solid var(--line); border-radius:8px; }
  summary { cursor:pointer; color:var(--meta); font-size:14px; }
  hr { border:none; border-top:1px solid var(--line); margin:2rem 0; }
  .back { display:inline-block; margin-bottom:1.5rem; font-size:14px; text-decoration:none; }
</style>
</head>
<body>
<main>
<a class="back" href="${base}">← ${escapeHtml(siteTitle || '首页')}</a>
${markdownToHtml(markdown)}
</main>
</body>
</html>`;
}

function markdownToHtml(md) {
  const lines = md.split('\n');
  const out = [];
  let inTable = false;
  let inCode = false;
  let codeBuf = [];
  let inDetails = false;

  const inline = (s) =>
    escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

  for (const raw of lines) {
    const line = raw;

    if (line.trim().startsWith('```')) {
      if (inCode) {
        out.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    if (/^<details/.test(line.trim())) {
      inDetails = true;
      out.push(line);
      continue;
    }
    if (/^<\/details>/.test(line.trim())) {
      inDetails = false;
      out.push(line);
      continue;
    }
    if (inDetails && /^<\/?summary/.test(line.trim())) {
      out.push(line);
      continue;
    }

    // 表格
    if (/^\|/.test(line.trim())) {
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^-+$/.test(c) || c === '')) continue; // 分隔行
      if (!inTable) {
        inTable = true;
        out.push('<table>');
        out.push('<thead><tr>' + cells.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>');
      } else {
        out.push('<tr>' + cells.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>');
      }
      continue;
    }
    if (inTable) {
      out.push('</tbody></table>');
      inTable = false;
    }

    if (/^#{1,6}\s/.test(line)) {
      const level = line.match(/^#+/)[0].length;
      out.push(`<h${level}>${inline(line.replace(/^#+\s*/, ''))}</h${level}>`);
      continue;
    }
    if (/^---+\s*$/.test(line)) {
      out.push('<hr>');
      continue;
    }
    if (/^>\s?/.test(line)) {
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }
    if (line.trim() === '') {
      out.push('');
      continue;
    }
    if (inDetails) {
      out.push(line);
      continue;
    }
    out.push(`<p>${inline(line)}</p>`);
  }

  if (inTable) out.push('</tbody></table>');
  if (inCode) out.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);

  return out.join('\n');
}

/* 从 bodyStart 开始扫，返回与「刚打开的那个 div」配对的 </div> 的起始下标。
 * 只数 div 标签（其他标签的 div 不算数），注释里的内容跳过。
 * 找不到返回 -1。
 */
function findMatchingCloseDiv(html, bodyStart) {
  const TAG_RE = /<!--[\s\S]*?-->|<(\/?)(div)\b[^>]*>/gi;
  TAG_RE.lastIndex = bodyStart;
  let depth = 1; // #menus 自己那层
  let m;
  while ((m = TAG_RE.exec(html)) !== null) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1] === '/') {
      depth -= 1;
      if (depth === 0) return m.index;
    } else {
      depth += 1;
    }
  }
  return -1;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ------------------------------------------------------------------ *
 * 入口
 *
 * Hexo 的 loadPlugin 会用 vm.runInThisContext 把本文件整体包成
 *   (async function(exports, require, module, __filename, __dirname, hexo){ ... })
 * 然后直接调用，不会去读 module.exports。
 * 所以插件必须在**文件顶层**就完成注册，不能写成 module.exports = fn 的形态。
 * 这也解释了为什么之前生成器一直没注册上。
 * ------------------------------------------------------------------ */

init(typeof hexo !== 'undefined' ? hexo : undefined);
