'use strict';

/**
 * 分词与停用词。
 *
 * 设计取舍：零依赖。
 * 中文分词最常见的做法是引入 nodejieba（C++ 原生模块）或 segmentit（纯 JS 但 2MB+）。
 * 两者都会给一个「顺手装的插件」增加不必要的安装负担和编译风险，
 * 而 Hexo 跑在 Node 18+ 上，Intl.Segmenter 已经内置，且对中文按词切分，
 * 对「把文章粗分到几个簇」这种任务精度足够。
 *
 * 实测（Node 24）：Intl.Segmenter('zh-CN') 会把「构建」切成「构|建」，
 * 但「文章」「提取」「特征」「分析」这类常见词能正确切出。
 * 因此补一步「相邻单字合并」：连续单字合并成一个词，
 * 「构建」→「构建」、「聚类」→「聚类」，显著提升特征质量。
 */

const CJK = /^[\u4e00-\u9fa5]$/;
const CJK_WORD = /[\u4e00-\u9fa5]/;
const LATIN = /^[a-zA-Z][a-zA-Z0-9+#._-]*$/;

/** 停用词：中英文高频虚词，对聚类无区分度，反而制造噪声 */
const STOPWORDS = new Set([
  // 中文虚词
  '的', '了', '是', '在', '我', '有', '和', '就', '不', '人', '都', '一', '一个',
  '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好',
  '自己', '这', '那', '这个', '那个', '这些', '那些', '这样', '那样', '什么',
  '怎么', '为什么', '因为', '所以', '但是', '可是', '而且', '如果', '虽然',
  '然后', '接着', '于是', '因此', '以及', '或者', '还是', '就是', '只是',
  '可以', '能够', '需要', '应该', '必须', '可能', '已经', '正在', '曾经',
  '现在', '以后', '以前', '时候', '时间', '地方', '东西', '事情', '问题',
  '这样', '一样', '一些', '有点', '非常', '特别', '比较', '更加', '最',
  '我们', '你们', '他们', '她们', '它们', '大家', '别人', '自己',
  '对', '从', '把', '被', '给', '向', '往', '由', '让', '使', '对于', '关于',
  '中', '里', '内', '外', '前', '后', '左', '右', '边', '面',
  '等', '等等', '例如', '比如', '即', '则', '而', '并', '且', '或',
  // 连词：这几个是单字，不在表里就会被「末尾孤字合并」并进前一个词，
  // 造出「后端与」「前端及」这类垃圾标签（实测踩到过）
  '与', '及', '跟', '同', '兼', '亦', '乃', '系',
  '之', '其', '此', '该', '本', '各', '每', '某', '另',
  '来', '去', '做', '用', '用着', '进行', '作为', '成为', '属于',
  '没有', '不是', '不能', '不会', '不要', '不过', '不太',
  '多', '少', '大', '小', '高', '低', '长', '短', '新', '旧',
  '第一', '第二', '第三', '最后', '首先', '其次', '再次', '终于',
  '哈哈', '呵呵', '嗯', '哦', '啊', '呀', '吧', '呢', '吗', '嘛',
  // 高频但无主题区分度的指示词与连接词
  '这篇', '那篇', '本文', '文章', '这篇文档', '这篇文', '这节', '那节',
  '这篇文章', '那篇文章', '中的', '之一', '之内', '之外', '之间',
  '上述', '如下', '以下', '以上', '下面', '上面', '前面', '后面',
  '再用', '画出', '看看', '说说', '写写', '做做', '试试', '想想',
  '其实', '确实', '当然', '不过', '另外', '此外', '反之', '总之',
  '简单', '直接', '具体', '实际', '相关', '相应', '对应', '各自',
  '目前', '当前', '当时', '当时', '后来', '此前', '此时', '同时',
  '之前', '之后', '之间', '其中', '其他', '其它', '其余', '若干',
  '东西', '事情', '情况', '方面', '方式', '方法', '过程', '结果',
  '原因', '目的', '意义', '作用', '效果', '特点', '优势', '缺点',
  '一点', '一些', '一下', '一起', '一直', '一定', '一般', '一切',
  '是否', '能否', '可否', '要不要', '是不是', '有没有',
  // 英文虚词
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should',
  'can', 'could', 'may', 'might', 'must', 'shall',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
  'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that', 'these', 'those',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'into',
  'about', 'like', 'through', 'over', 'under', 'between', 'after', 'before',
  'so', 'than', 'too', 'very', 'just', 'only', 'also', 'not', 'no', 'yes',
  'there', 'here', 'where', 'what', 'which', 'who', 'whom', 'whose', 'why', 'how',
  'all', 'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such',
  'up', 'down', 'out', 'off', 'again', 'further', 'once', 'now',
  'get', 'got', 'make', 'made', 'use', 'used', 'using', 'see', 'seen',
  'one', 'two', 'three', 'first', 'last', 'next', 'new', 'old', 'good', 'bad',
  // 代码块常见噪声（出现在技术文章里但没有主题区分度）
  'var', 'let', 'const', 'function', 'return', 'true', 'false', 'null',
  'undefined', 'typeof', 'instanceof', 'this', 'new', 'delete', 'void',
  'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue',
  'try', 'catch', 'finally', 'throw', 'class', 'extends', 'super',
  'import', 'export', 'default', 'from', 'as', 'async', 'await', 'yield',
  'string', 'number', 'boolean', 'object', 'array', 'error',
  'div', 'span', 'class', 'style', 'href', 'src', 'width', 'height',
]);

/**
 * 把文章正文切成词。
 *
 * @param {string} text 已剥离代码块/HTML 的纯文本
 * @param {object} [options]
 * @param {boolean} [options.keepStopwords=false] 是否保留停用词
 * @param {number} [options.minLength=2] 词的最小长度（CJK 按字数，拉丁按字符数）
 * @returns {string[]}
 */
function tokenize(text, options = {}) {
  const { keepStopwords = false, minLength = 2 } = options;
  if (!text || typeof text !== 'string') return [];

  // 按语言分段：CJK 连续段与拉丁/数字段分别处理，
  // 避免 Segmenter 把 "K-means" 切成 "K" 和 "means" 后丢失关联
  const segments = splitByScript(text);
  const tokens = [];

  for (const seg of segments) {
    if (seg.type === 'cjk') {
      tokens.push(...tokenizeCJK(seg.text));
    } else {
      tokens.push(...tokenizeLatin(seg.text));
    }
  }

  return tokens
    .map(normalizeToken)
    .filter((t) => {
      if (!t) return false;
      if (t.length < minLength) return false;
      if (!keepStopwords && STOPWORDS.has(t)) return false;
      // 纯数字、纯标点无意义
      if (/^\d+$/.test(t)) return false;
      return true;
    });
}

/** 把文本按 CJK / 拉丁数字 切成段 */
function splitByScript(text) {
  const out = [];
  let buf = '';
  let bufType = null;

  for (const ch of text) {
    let type;
    if (CJK_WORD.test(ch)) type = 'cjk';
    else if (/[a-zA-Z0-9+#._-]/.test(ch)) type = 'latin';
    else type = 'other';

    if (type === 'other') {
      if (buf) {
        out.push({ type: bufType, text: buf });
        buf = '';
        bufType = null;
      }
      continue;
    }

    if (bufType && bufType !== type) {
      out.push({ type: bufType, text: buf });
      buf = '';
    }
    bufType = type;
    buf += ch;
  }

  if (buf) out.push({ type: bufType, text: buf });
  return out;
}

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });

/**
 * 判断一个合成词里是否混入了单字虚词。
 *
 * 用于「末尾孤字合并」之后的自检：合并出来的词不能含虚词，
 * 否则会产出「前端及」「文章的」这类垃圾标签。
 * 只看单字虚词——多字虚词（「我们」「可以」）不会作为孤字出现。
 */
function containsStopword(word) {
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i];
    if (CJK.test(ch) && STOPWORDS.has(ch)) return true;
  }
  return false;
}

/**
 * 整个词是否全由虚词单字组成。
 *
 * Segmenter 把「的是」「的了」这类双虚词当成一个 isWordLike 的「词」返回，
 * 而 containsStopword 只用于过滤两两切分出来的 pair 与孤字合并结果，
 * 挡不住 Segmenter 直接吐出来的多字 token。单独抽一个判断。
 */
function allStopwordChars(word) {
  for (let i = 0; i < word.length; i += 1) {
    if (!CJK.test(word[i]) || !STOPWORDS.has(word[i])) return false;
  }
  return true;
}

/**
 * 中文分词：Intl.Segmenter + 相邻单字两两合并。
 *
 * 为什么是「两两」而不是「全合并」：
 * Segmenter 对中文技术词汇的切分很不稳定，实测结果——
 *   「构建」→ 构|建、「聚类」→ 聚|类、「星图」→ 星|图     （该合，两字）
 *   「知识星图」→ 知识|星|图、「博客系统」→ 博|客|系统    （该合，两字）
 *   「力导向图」→ 力|导|向|图、「可视化」→ 可|视|化      （真词是 3-4 字）
 * 而「构建博客」这种跨词边界也是四个连续单字（构|建|博|客）。
 * 全合并会把「构建博客」并成一个词，噪声极大。
 *
 * 按 2 个一组切分能同时满足两类：
 *   构|建|博|客 → 构建 | 博客          （边界正确）
 *   知|识|星|图 → 知识 | 星图          （边界正确）
 *   可|视|化     → 可视 | 化           （「化」单字被 minLength 过滤）
 * 代价是「力导向图」这类 3-4 字词会被切成「力导|向图」，
 * 但这类词在技术博客里频率低，对簇结构影响可忽略。
 */
function tokenizeCJK(text) {
  const parts = [];
  for (const s of segmenter.segment(text)) {
    if (s.isWordLike) parts.push(s.segment);
  }

  const out = [];
  let run = '';

  const flushRun = () => {
    if (!run) return;

    // 先剥掉开头和结尾的单字虚词，剩下的部分才两两切分。
    //
    // 「及组件」被 Segmenter 切成 及|组|件 三个单字，run = 「及组件」。
    // 若不剥掉「及」，两两切分得到「及组」——虚词跑到词首，成了垃圾词。
    // 剥掉后剩「组件」，正确。
    // （「对|全|站」同理：剥掉「对」得「全站」，比「对全」合理。）
    while (run.length > 1 && CJK.test(run[0]) && STOPWORDS.has(run[0])) {
      run = run.slice(1);
    }

    // 先把末尾孤字摘出来，再对剩下的部分两两切分。
    // （如果先切分再合并，孤字已经在 out 里，会被并成「库库」这种双写——踩过。）
    let body = run;
    let orphan = '';
    if (body.length % 2 === 1) {
      orphan = body.slice(-1);
      body = body.slice(0, -1);
    }

    for (let i = 0; i < body.length; i += 2) {
      const pair = body.slice(i, i + 2);
      // 切出来的词里若还混着虚词，直接丢掉（宁可少一个词，不要垃圾词）
      if (!containsStopword(pair)) out.push(pair);
    }

    // 末尾孤字：若前面紧挨着一个 CJK 词，就并进去。
    //
    // 为什么需要这条：Segmenter 会把「数据库」切成「数据|库」、
    // 「相似度」切成「相似|度」，单字落在 run 末尾，随后被 minLength
    // 当成单字过滤掉，词就残了（「数据库」→「数据」）。
    // 并回去能还原「数据库」「相似度」「置信度」「浏览器」。
    //
    // 但孤字若是虚词（的/了/是/在/与/及）绝不能并——否则会造出
    // 「文章的」「用户的」「后端与」「前端及」这类垃圾词。
    if (orphan) {
      const last = out[out.length - 1];
      if (last && CJK_WORD.test(last) && !STOPWORDS.has(orphan)) {
        const merged = last + orphan;
        // 再查一次：合并结果本身不能含虚词。
        // 「前端」+「及」这种虽然孤字不在停用词表（其实在），
        // 但「及组件」这种把虚词放在词首的情况也要挡住。
        if (!containsStopword(merged)) out[out.length - 1] = merged;
      } else if (!STOPWORDS.has(orphan)) {
        out.push(orphan); // 无前驱可并，交给 minLength 过滤
      }
    }

    run = '';
  };

  for (const p of parts) {
    if (CJK.test(p)) {
      // 单字：进入合并缓冲
      run += p;
    } else {
      // 多字词或非 CJK：先冲掉缓冲
      flushRun();
      /* Segmenter 偶尔会把两个虚词粘成一个「词」返回，
       * 实测「的是」的 isWordLike 是 true —— 绕过了 flushRun 里的
       * 虚词剥离，于是「的是」直接进了词表，还在 8 篇里有 7 篇出现，
       * 成了权重最高却毫无意义的特征。
       * 这里补一道检查：整个 token 全是虚词单字就丢掉。
       */
      if (/^[\u4e00-\u9fff]+$/.test(p) && allStopwordChars(p)) {
        continue;
      }
      out.push(p);
    }
  }
  flushRun();

  return out;
}

/**
 * 拉丁词处理：
 * - 保留 kebab-case / snake_case / dotted 复合词（node.js、k-means）
 * - 不做 camelCase 拆分：实测「GitHub」拆成 git|hub 会让它丢失专有名词身份，
 *   而「getElementById」这类长标识符在技术文章里本来就是低频噪声，
 *   整体保留反而更好（频率低自然权重低）
 * - 全大写缩写统一转小写（API → api），由 normalizeToken 处理
 */
function tokenizeLatin(text) {
  return text
    .split(/[\s_]+/)
    .map((w) => w.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9+#.-]+$/g, ''))
    .filter((w) => w && LATIN.test(w));
}

function normalizeToken(t) {
  return t.toLowerCase().replace(/^[-._]+|[-._]+$/g, '');
}

/** 从 Markdown 源文本里剥出可分析的正文 */
function extractText(markdown) {
  if (!markdown || typeof markdown !== 'string') return '';

  let text = markdown;

  // 去掉 front-matter
  text = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');

  // 去掉围栏代码块（含 ``` 与 ~~~），代码是语法不是主题
  text = text.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, ' ');
  // 去掉缩进代码块
  text = text.replace(/^(?: {4}|\t)[^\n]*$/gm, ' ');

  // 去掉 HTML 标签但保留内部文本
  text = text.replace(/<[^>]+>/g, ' ');
  // 去掉 HTML 注释
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');

  // 去掉图片与链接的 URL，保留链接文字
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  // 裸 URL
  text = text.replace(/https?:\/\/\S+/g, ' ');

  // 去掉行内代码
  text = text.replace(/`[^`]*`/g, ' ');

  // 去掉 Hexo 标签插件 {% ... %}
  text = text.replace(/\{%[\s\S]*?%\}/g, ' ');

  // 去掉 Markdown 语法符号
  text = text.replace(/^[ \t]*>[ \t]?/gm, ' ');   // 引用
  text = text.replace(/^[ \t]*[-*+][ \t]+/gm, ' '); // 无序列表
  text = text.replace(/^[ \t]*\d+\.[ \t]+/gm, ' '); // 有序列表
  text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, ' '); // 标题
  text = text.replace(/[*_~]{1,3}/g, ' ');        // 强调
  text = text.replace(/^[ \t]*[-*_]{3,}[ \t]*$/gm, ' '); // 分隔线
  text = text.replace(/\|[^\n]*\|/g, ' ');        // 表格

  // 压缩空白
  return text.replace(/\s+/g, ' ').trim();
}

module.exports = {
  tokenize,
  extractText,
  STOPWORDS,
  // 导出内部函数便于测试
  _internal: { splitByScript, tokenizeCJK, tokenizeLatin, normalizeToken },
};
