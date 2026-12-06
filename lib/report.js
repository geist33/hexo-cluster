'use strict';

/**
 * 把 pipeline 产出的 report 对象渲染成人类可读的 Markdown。
 *
 * 设计原则：这份文件是给「作者」看的，不是给程序读的。
 * 所以重点是让作者能快速判断：
 *   1. 机器认为我的文章分成了几个主题？分别叫什么？
 *   2. 每个主题下有哪些文章？我认同吗？
 *   3. 哪些文章归属模糊？（需要我自己再看一眼）
 *   4. 如果认同，具体该怎么改？（给出可直接复制的 front-matter）
 */

/**
 * @param {object} report pipeline 返回的 report
 * @param {object} [options]
 * @param {string} [options.siteTitle] 站点名，用于标题
 * @param {string} [options.locale='zh'] 'zh' | 'en'
 * @returns {string}
 */
function renderReport(report, options = {}) {
  const { siteTitle = '', locale = 'zh' } = options;
  const t = locale === 'en' ? EN : ZH;
  const { meta, clusters, lowConfidence } = report;

  const lines = [];

  lines.push(`# ${t.title}`);
  lines.push('');

  if (siteTitle) {
    lines.push(`> ${t.site}：${siteTitle}`);
    lines.push('');
  }

  lines.push(t.intro);
  lines.push('');

  // --- 概况 ---
  lines.push(`## ${t.overview}`);
  lines.push('');
  lines.push('| 项目 | 值 |');
  lines.push('| --- | --- |');
  lines.push(`| ${t.postCount} | ${meta.postCount} |`);
  lines.push(`| ${t.clusterCount} | ${clusters.length} |`);
  lines.push(`| ${t.method} | ${meta.method} |`);
  lines.push(`| ${t.silhouette} | ${meta.silhouette == null ? '—' : meta.silhouette} |`);
  lines.push(`| ${t.vocabSize} | ${meta.vocabSize} |`);
  lines.push(`| ${t.generatedAt} | ${meta.generatedAt} |`);
  lines.push('');

  if (meta.silhouette != null) {
    lines.push(`> ${t.silhouetteHint(meta.silhouette)}`);
    lines.push('');
  }

  // 自动选 k 的过程（如果做过）
  if (meta.kSearch && meta.kSearch.length > 0) {
    lines.push(`### ${t.kSearchTitle}`);
    lines.push('');
    lines.push(`| k | ${t.silhouette} |`);
    lines.push('| --- | --- |');
    for (const r of meta.kSearch) {
      const mark = r.k === meta.k ? ' ←' : '';
      lines.push(`| ${r.k} | ${r.silhouette}${mark} |`);
    }
    lines.push('');
    lines.push(`> ${t.kSearchHint}`);
    lines.push('');
  }

  // --- 各簇详情 ---
  lines.push(`## ${t.clusters}`);
  lines.push('');

  for (const c of clusters) {
    lines.push(`### ${t.clusterN(c.cluster + 1)}：${c.label}`);
    lines.push('');
    lines.push(`${t.memberCount}：**${c.postCount}** ${t.postsUnit}`);
    lines.push('');

    if (c.terms.length > 0) {
      lines.push(`${t.keywords}：${c.terms.map((x) => `\`${x.term}\``).join(' ')}`);
      lines.push('');
      lines.push(
        `<details><summary>${t.termDetail}</summary>`,
      );
      lines.push('');
      lines.push(`| ${t.term} | ${t.weight} | ${t.lift} |`);
      lines.push('| --- | --- | --- |');
      for (const x of c.terms) {
        lines.push(`| ${x.term} | ${x.score} | ${x.lift}× |`);
      }
      lines.push('');
      lines.push('</details>');
      lines.push('');
    }

    // 文章列表（按置信度排序）
    lines.push(`| ${t.post} | ${t.confidence} | ${t.currentCat} |`);
    lines.push('| --- | --- | --- |');
    for (const p of c.posts) {
      const cur = p.currentCategories.length > 0 ? p.currentCategories.join(' / ') : '—';
      const title = p.path ? `[${escapeMd(p.title)}](${p.path})` : escapeMd(p.title);
      lines.push(`| ${title} | ${formatConfidence(p.confidence)} | ${cur} |`);
    }
    lines.push('');

    // 可直接复制的建议
    lines.push(`<details><summary>${t.howToApply}</summary>`);
    lines.push('');
    lines.push(t.howToApplyBody(c.label));
    lines.push('');
    lines.push('```yaml');
    lines.push(`categories:`);
    lines.push(`  - ${c.label}`);
    lines.push('```');
    lines.push('');
    lines.push('</details>');
    lines.push('');
  }

  // --- 低置信度 ---
  if (lowConfidence.length > 0) {
    lines.push(`## ${t.lowConf}`);
    lines.push('');
    lines.push(t.lowConfBody);
    lines.push('');
    lines.push(`| ${t.post} | ${t.suggested} | ${t.confidence} |`);
    lines.push('| --- | --- | --- |');
    for (const p of lowConfidence) {
      const title = p.path ? `[${escapeMd(p.title)}](${p.path})` : escapeMd(p.title);
      lines.push(`| ${title} | ${p.suggestedCategory || '—'} | ${formatConfidence(p.confidence)} |`);
    }
    lines.push('');
  }

  // --- 免责 ---
  lines.push('---');
  lines.push('');
  lines.push(`> ${report.note}`);
  lines.push('');
  lines.push(t.footer);

  return lines.join('\n');
}

function formatConfidence(c) {
  const pct = Math.round(c * 100);
  const bar = '█'.repeat(Math.round(c * 10)) + '░'.repeat(10 - Math.round(c * 10));
  return `${bar} ${pct}%`;
}

function escapeMd(s) {
  return String(s).replace(/([\[\]()*_`|])/g, '\\$1');
}

const ZH = {
  title: '知识聚类建议报告',
  site: '站点',
  intro:
    '这份报告由 `hexo-cluster` 在构建时自动生成。它读了你所有文章，' +
    '用 TF-IDF 提取特征、聚类分簇，然后**提出**一份分类建议。\n\n' +
    '**它不会修改任何文章。** 是否采纳、采纳多少，完全由你决定。',
  overview: '概况',
  postCount: '文章数',
  clusterCount: '识别出的主题数',
  method: '聚类方法',
  silhouette: '轮廓系数',
  vocabSize: '词表大小',
  generatedAt: '生成时间',
  silhouetteHint: (s) => {
    if (s >= 0.5) return '轮廓系数 ≥ 0.5，簇结构清晰，建议可信度较高。';
    if (s >= 0.25) return '轮廓系数 0.25–0.5，簇结构中等。主题有重叠是正常的，可参考但不必全信。';
    if (s >= 0.1) return '轮廓系数 0.1–0.25，簇结构偏弱。可能你的文章主题本来就分散，或文章太少。';
    return '轮廓系数 < 0.1，几乎没有可分辨的簇结构。这时自动分类意义不大，建议忽略本报告的分类建议。';
  },
  kSearchTitle: '自动选 k 的过程',
  kSearchHint:
    '轮廓系数在 k 上的峰值就是算法认为最自然的主题数量。峰值两侧下降越快，说明这个 k 越可信。',
  clusters: '主题详情',
  clusterN: (n) => `主题 ${n}`,
  memberCount: '文章数',
  postsUnit: '篇',
  keywords: '特征词',
  termDetail: '看权重明细',
  term: '词',
  weight: '权重',
  lift: '区分度',
  post: '文章',
  confidence: '归属置信度',
  currentCat: '当前分类',
  howToApply: '如果认同这个主题，这样改',
  howToApplyBody: (label) =>
    `在你认同属于「${label}」的文章 front-matter 里加上下面这段。` +
    'Hexo 会自动生成对应的分类页。',
  lowConf: '归属模糊的文章',
  lowConfBody:
    '这些文章到本簇和次近簇的距离差不多，机器拿不准。' +
    '通常意味着：①文章确实横跨两个主题 ②文章太短，特征不足 ③用词太口语化。' +
    '建议你自己看一眼再决定。',
  suggested: '建议主题',
  footer:
    '*本报告由 [hexo-cluster](https://github.com/geist/hexo-cluster) 生成。' +
    '重新构建会覆盖此文件，请勿手动编辑。*',
};

const EN = {
  title: 'Knowledge Clustering Report',
  site: 'Site',
  intro:
    'Generated by `hexo-cluster` at build time. It read all your posts, ' +
    'extracted TF-IDF features, clustered them, and is now **proposing** a categorization.\n\n' +
    '**It does not modify any post.** Whether to adopt, and how much, is entirely up to you.',
  overview: 'Overview',
  postCount: 'Posts',
  clusterCount: 'Clusters found',
  method: 'Method',
  silhouette: 'Silhouette',
  vocabSize: 'Vocabulary',
  generatedAt: 'Generated at',
  silhouetteHint: (s) => {
    if (s >= 0.5) return 'Silhouette >= 0.5 — clear cluster structure, suggestions are fairly reliable.';
    if (s >= 0.25) return 'Silhouette 0.25–0.5 — moderate structure. Overlap is normal; use as a hint, not gospel.';
    if (s >= 0.1) return 'Silhouette 0.1–0.25 — weak structure. Your topics may genuinely be scattered, or you have too few posts.';
    return 'Silhouette < 0.1 — no distinguishable structure. Auto-categorization is not meaningful here.';
  },
  kSearchTitle: 'How k was chosen',
  kSearchHint:
    'The peak of silhouette over k is the most natural number of topics. A sharp peak means the choice is trustworthy.',
  clusters: 'Clusters',
  clusterN: (n) => `Cluster ${n}`,
  memberCount: 'Posts',
  postsUnit: '',
  keywords: 'Top terms',
  termDetail: 'Show term weights',
  term: 'Term',
  weight: 'Weight',
  lift: 'Lift',
  post: 'Post',
  confidence: 'Confidence',
  currentCat: 'Current category',
  howToApply: 'If you agree, apply it like this',
  howToApplyBody: (label) =>
    `Add the following to the front-matter of posts you agree belong to "${label}". ` +
    'Hexo will generate the category page automatically.',
  lowConf: 'Ambiguous posts',
  lowConfBody:
    'These posts are roughly equidistant from their own cluster and the next nearest. ' +
    'Usually means: (1) the post genuinely spans two topics, (2) it is too short, ' +
    '(3) the wording is too colloquial. Worth a human look.',
  suggested: 'Suggested',
  footer:
    '*Generated by [hexo-cluster](https://github.com/geist/hexo-cluster). ' +
    'Rebuilding overwrites this file — do not edit by hand.*',
};

module.exports = { renderReport };
