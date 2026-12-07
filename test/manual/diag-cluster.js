/**
 * 诊断聚类质量：检查代码块有没有污染特征、各文章之间的相似度分布。
 * 用法：node test/manual/diag-cluster.js ../site/source/_posts
 */
const fs = require('fs');
const path = require('path');
const { buildIndex, topTermsOfPost } = require('../../lib/tfidf');
const { kmeans, silhouetteScore } = require('../../lib/cluster');
const { extractText } = require('../../lib/tokenize');

const dir = process.argv[2] || '../site/source/_posts';

function parsePost(file) {
  const raw = fs.readFileSync(path.join(dir, file), 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  const fm = m ? m[1] : '';
  const body = m ? m[2] : raw;
  const title = (fm.match(/^title:\s*(.+)$/m) || [, ''])[1].replace(/^['"]|['"]$/g, '').trim();
  const tags = [];
  const tagBlock = fm.match(/^tags:\s*\n((?:\s+-\s+.+\n?)+)/m);
  if (tagBlock) {
    for (const line of tagBlock[1].split('\n')) {
      const t = line.replace(/^\s+-\s+/, '').trim();
      if (t) tags.push(t);
    }
  }
  const catBlock = fm.match(/^categories:\s*\n((?:\s+-\s+.+\n?)+)/m);
  const categories = [];
  if (catBlock) {
    for (const line of catBlock[1].split('\n')) {
      const t = line.replace(/^\s+-\s+/, '').trim();
      if (t) categories.push(t);
    }
  }
  return { id: file, title, content: body, raw: body, tags, categories };
}

const posts = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map(parsePost);

function stripCode(s) {
  // 围栏代码块
  s = s.replace(/```[\s\S]*?```/g, ' ');
  // 行内代码
  s = s.replace(/`[^`\n]*`/g, ' ');
  return s;
}

function cos(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function stats(label, ps) {
  const idx = buildIndex(ps, { minDf: 1, maxDf: 0.9, maxVocab: 8000, titleWeight: 3 });
  const v = idx.vectors;
  let nz = 0;
  for (let i = 0; i < v.length; i++) {
    let c = 0;
    for (let j = 0; j < v[i].length; j++) if (v[i][j] > 0) c++;
    nz += c;
  }
  let summ = '';
  for (let k = 2; k <= 4; k++) {
    const { assignments } = kmeans(v, k, { seed: 42 });
    summ += 'k' + k + '=' + silhouetteScore(v, assignments, k, 300, 42).toFixed(3) + ' ';
  }
  console.log(`[${label}] 词表 ${idx.vocabulary.length}，平均非零维度 ${(nz / v.length).toFixed(0)}，${summ}`);
  return { idx, v, summ };
}

console.log('=== 文章数:', posts.length, '===');
for (const p of posts) {
  console.log('  ', p.title.slice(0, 26).padEnd(28), 'tags:', p.tags.join('/') || '(无)');
}
console.log();

// 1) extractText 到底做了什么？看代码块有没有被剥掉
const sample = posts.find((p) => /卫星轨道/.test(p.title)) || posts[0];
const before = sample.raw.length;
const after = extractText(sample.raw).length;
const hasBacktick = /```/.test(extractText(sample.raw));
console.log('extractText 检查（' + sample.title.slice(0, 16) + '）：');
console.log('  原文长度', before, '→ 提取后', after);
console.log('  提取结果里还有 ``` 吗：', hasBacktick);
const sampleTokens = extractText(sample.raw).slice(0, 200);
console.log('  提取结果前 200 字：', JSON.stringify(sampleTokens));
console.log();

const base = stats('原始', posts);
const noCode = stats('去代码块', posts.map((p) => ({ ...p, content: stripCode(p.raw), raw: stripCode(p.raw) })));

console.log();
console.log('=== 各文章 top8 特征词（原始）===');
for (let i = 0; i < base.idx.posts.length; i++) {
  const terms = topTermsOfPost(base.idx, i, 8);
  console.log('•', base.idx.posts[i].title.slice(0, 18));
  console.log('   ', terms.map((t) => t.term + '(' + t.weight.toFixed(2) + ')').join(' '));
}

console.log();
console.log('=== 余弦相似度矩阵（原始）===');
const names = base.idx.posts.map((p, i) => i);
process.stdout.write('      ');
for (const i of names) process.stdout.write(String(i).padStart(6));
process.stdout.write('\n');
for (let i = 0; i < base.v.length; i++) {
  process.stdout.write(String(i).padEnd(5) + ' ');
  for (let j = 0; j < base.v.length; j++) {
    process.stdout.write(cos(base.v[i], base.v[j]).toFixed(2).padStart(6));
  }
  process.stdout.write('  ' + base.idx.posts[i].title.slice(0, 14) + '\n');
}

console.log();
console.log('=== 同名主题对（应该相似度最高）===');
const pairsToCheck = [
  ['卫星轨道怎么画', '用拓扑排序'],
  ['三层权限', '404 而不是'],
  ['不引 Redis', '并发去重'],
  ['233 个测试', 'Spring Boot 4'],
];
for (const [a, b] of pairsToCheck) {
  const ia = base.idx.posts.findIndex((p) => p.title.includes(a));
  const ib = base.idx.posts.findIndex((p) => p.title.includes(b));
  if (ia >= 0 && ib >= 0) {
    console.log(`  ${a} ↔ ${b} = ${cos(base.v[ia], base.v[ib]).toFixed(3)}`);
  }
}
