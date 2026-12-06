'use strict';

/**
 * 插件入口的离线验证。
 *
 * 不启动真实 Hexo——只 mock 出插件用到的那几个 API
 * （hexo.locals / hexo.extend.filter / hexo.extend.generator / hexo.config / hexo.base_dir），
 * 然后按 Hexo 的真实调用顺序触发钩子，检查产出。
 *
 * 为什么要 mock 而不是跑真站点：
 *   真实博客往往只有几篇文章，达不到 minPosts，测不出东西；
 *   在测试里造 40 篇假文章能覆盖真实场景。
 *
 * 用法：node test/manual/check-plugin.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * 模拟 Hexo 的插件加载方式。
 *
 * Hexo 的 loadPlugin 并不 require 插件再调用导出的函数，而是：
 *   const script = readFile(path);
 *   script = `(async function(exports, require, module, __filename, __dirname, hexo){${script}\n});`;
 *   const fn = vm.runInThisContext(script, path);
 *   return fn(module.exports, req, module, path, dirname(path), hexo);
 *
 * 也就是说插件文件整体就是函数体，hexo 作为第 6 个参数注入，
 * 注册必须发生在顶层。所以这里也用同样的方式加载，否则测不出真实行为。
 */
function loadPluginLikeHexo(hexoInstance) {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const Module = require('module');

  const filePath = path.resolve(__dirname, '../../index.js');
  let script = fs.readFileSync(filePath, 'utf8');
  script = `(async function(exports, require, module, __filename, __dirname, hexo){${script}\n});`;

  const fakeModule = new Module(filePath);
  fakeModule.filename = filePath;
  const req = Module.createRequire(filePath);
  const fn = vm.runInThisContext(script, filePath);
  return fn(fakeModule.exports, req, fakeModule, filePath, path.dirname(filePath), hexoInstance);
}

/* ------------------------------------------------------------------ */
/* 造数据                                                              */
/* ------------------------------------------------------------------ */

const TOPICS = [
  {
    name: '前端开发',
    tags: ['前端', 'React'],
    sentences: [
      'React 组件化开发把界面拆成可复用单元，状态管理用 hooks 完成。',
      '虚拟 DOM 的 diff 算法让更新只改动必要的节点，性能提升明显。',
      'webpack 打包时按路由做代码分割，首屏体积能降一半。',
      'CSS 变量让主题切换只需要改一处，深色模式实现成本很低。',
      '浏览器渲染流程分解析、布局、绘制三步，重排代价最高。',
      'TypeScript 的类型收窄让运行时错误在编译期就被拦下。',
      '事件冒泡与捕获决定监听器的触发顺序，stopPropagation 会截断。',
      '前端路由用 History API，刷新时要服务端配合返回入口页面。',
    ],
  },
  {
    name: '后端与数据库',
    tags: ['后端', '数据库'],
    sentences: [
      'MySQL 索引用 B+ 树组织，范围查询走叶子节点的链表。',
      '事务隔离级别从读未提交到串行化，脏读与幻读逐步被消除。',
      'Redis 缓存击穿用互斥锁兜底，雪崩靠过期时间加随机抖动。',
      '连接池大小要按并发量估，开太大反而增加上下文切换。',
      '消息队列削峰填谷，消费端要做好幂等否则会重复处理。',
      '分库分表后跨库 join 不可用，只能靠冗余字段或应用层拼装。',
      '慢查询日志是定位性能问题的第一步，先看执行计划再改 SQL。',
      '一致性哈希让节点增减时只迁移一小部分数据。',
    ],
  },
  {
    name: '机器学习',
    tags: ['机器学习', '算法'],
    sentences: [
      '卷积神经网络用局部感受野提取图像特征，池化层降采样。',
      '梯度下降的学习率过大会震荡，过小则收敛缓慢。',
      '过拟合靠正则化和 dropout 缓解，验证集是判断依据。',
      '注意力机制让模型自己决定关注输入的哪一部分。',
      '交叉熵损失适合分类任务，回归任务通常用均方误差。',
      '特征工程往往比换模型更能提升效果，标准化不能忘。',
      '批量归一化让深层网络更容易训练，收敛速度明显加快。',
      '评估指标要跟业务目标对齐，准确率在样本不平衡时会骗人。',
    ],
  },
  {
    name: '生活随笔',
    tags: ['生活'],
    sentences: [
      '今天下午在街角的咖啡馆坐了很久，手冲的酸度很明亮。',
      '散步时听到远处有人在练萨克斯，风把声音吹得断断续续。',
      '看了一部很安静的电影，散场后走回家的路上一直在想结尾。',
      '周末把阳台的植物重新换了盆，泥土的味道让人放松。',
      '深夜写代码时习惯泡一杯茶，比咖啡更不容易心慌。',
      '下雨天适合整理旧照片，翻到几年前的自己会笑出声。',
      '楼下新开了一家面包店，早上七点就能闻到黄油味。',
      '把房间的灯换成暖光之后，晚上看书的眼睛舒服多了。',
    ],
  },
];

function makePosts() {
  const posts = [];
  for (const topic of TOPICS) {
    for (let i = 0; i < 8; i += 1) {
      const s = topic.sentences[i % topic.sentences.length];
      const s2 = topic.sentences[(i + 3) % topic.sentences.length];
      posts.push({
        _id: `${topic.name}-${i}`,
        slug: `${topic.name}-${i}`,
        title: `${topic.name}笔记 ${i + 1}`,
        date: new Date(2026, 0, i + 1),
        published: true,
        source: `_posts/${topic.name}-${i}.md`,
        path: `posts/${topic.name}-${i}/`,
        tags: { toArray: () => topic.tags.map((n) => ({ name: n })) },
        categories: { toArray: () => [{ name: topic.name }] },
        raw: `# ${topic.name}笔记 ${i + 1}\n\n${s}\n\n${s2}\n`,
      });
    }
  }
  return posts;
}

/* ------------------------------------------------------------------ */
/* mock hexo                                                           */
/* ------------------------------------------------------------------ */

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'hexo-cluster-test-'));
const posts = makePosts();

const filters = [];
const generators = [];

const fakeHexo = {
  base_dir: tmpBase,
  config: {
    title: '测试站点',
    root: '/',
  },
  theme: { config: { darkmode: { enable: true } } },
  log: {
    info: (m) => console.log(`  [info] ${m}`),
    warn: (m) => console.log(`  [warn] ${m}`),
    error: (m) => console.log(`  [error] ${m}`),
    debug: () => {},
  },
  locals: {
    get: (name) => {
      if (name !== 'posts') return null;
      return {
        each: (fn) => {
          for (const p of posts) fn(p);
        },
        length: posts.length,
      };
    },
  },
  extend: {
    filter: {
      register: (name, fn) => filters.push({ name, fn }),
    },
    generator: {
      register: (name, fn) => generators.push({ name, fn }),
    },
  },
};

/* ------------------------------------------------------------------ */
/* 跑                                                                  */
/* ------------------------------------------------------------------ */

(async () => {
  console.log(`临时目录: ${tmpBase}`);
  console.log(`假文章: ${posts.length} 篇，4 个主题\n`);

  await loadPluginLikeHexo(fakeHexo);

  console.log(`注册的钩子: ${filters.map((f) => f.name).join(', ')}`);
  console.log(`注册的生成器: ${generators.map((g) => g.name).join(', ')}\n`);

  // 1) before_generate
  console.log('=== 1) before_generate ===');
  for (const f of filters) {
    if (f.name === 'before_generate') {
      await f.fn();
    }
  }

  // 2) generator
  console.log('\n=== 2) generator ===');
  const routes = [];
  for (const g of generators) {
    const out = await g.fn({});
    routes.push(...out);
  }
  console.log(`产出路由 ${routes.length} 个:`);
  for (const r of routes) {
    const size = typeof r.data === 'string' ? r.data.length : 0;
    console.log(`  ${r.path}  (${size} 字符)`);
  }

  // 3) 检查产物内容
  console.log('\n=== 3) 产物检查 ===');
  const dataRoute = routes.find((r) => r.path.endsWith('data.json'));
  const htmlRoute = routes.find((r) => r.path.endsWith('index.html'));

  if (dataRoute) {
    const g = JSON.parse(dataRoute.data);
    console.log(`  星图数据: ${g.nodes.length} 节点, ${g.links.length} 连线, ${g.clusters.length} 簇`);
    console.log(`  簇标签: ${g.clusters.map((c) => c.label).join(' | ')}`);
    // 检查数据完整性
    const badNode = g.nodes.find((n) => !n.id || !n.title || n.cluster == null);
    console.log(`  节点字段完整: ${badNode ? '❌ ' + JSON.stringify(badNode).slice(0, 80) : '✅'}`);
    const badLink = g.links.find((l) => l.source == null || l.target == null);
    console.log(`  连线字段完整: ${badLink ? '❌' : '✅'}`);
  }

  if (htmlRoute) {
    const html = htmlRoute.data;
    console.log(`  星图 HTML: ${(html.length / 1024).toFixed(1)} KB`);
    const checks = [
      ['内联数据', html.includes('starmap-data')],
      ['深空背景', html.includes('#08070d')],
      // 只查真正的模板占位残留：{{ xxx }} 或 <%= xxx %> 这类
      // 注意 typeof x !== 'undefined' 是正常 JS，不能当成占位
      ['无模板占位残留', !/\{\{[^}]*\}\}|<%[^%]*%>/.test(html)],
      ['无 [object Object]', !html.includes('[object Object]')],
    ];
    for (const [name, ok] of checks) {
      console.log(`  ${name}: ${ok ? '✅' : '❌'}`);
    }
  }

  // 4) Markdown 报告
  console.log('\n=== 4) Markdown 报告 ===');
  const reportPath = path.join(tmpBase, '.cluster', 'report.md');
  if (fs.existsSync(reportPath)) {
    const md = fs.readFileSync(reportPath, 'utf8');
    console.log(`  已写入 ${reportPath} (${md.length} 字符, ${md.split('\n').length} 行)`);
    const hasDisclaimer = md.includes('不会修改任何文章');
    console.log(`  含作者主权声明: ${hasDisclaimer ? '✅' : '❌'}`);
    console.log(`  前 6 行:`);
    md.split('\n').slice(0, 6).forEach((l) => console.log(`    ${l}`));
  } else {
    console.log('  ❌ 报告未生成');
  }

  // 5) 菜单注入
  console.log('\n=== 5) 菜单注入 ===');
  const navHtml = '<div id="menus"><a class="nav-link" href="/">首页</a></div>';
  let injected = navHtml;
  for (const f of filters) {
    if (f.name === 'after_render:html') injected = await f.fn(injected);
  }
  console.log(`  注入成功: ${injected.includes('starmap') ? '✅' : '❌'}`);
  // 二次注入不应重复
  let twice = injected;
  for (const f of filters) {
    if (f.name === 'after_render:html') twice = await f.fn(twice);
  }
  const count = (twice.match(/starmap\//g) || []).length;
  console.log(`  幂等（重复注入不叠加）: ${count === 1 ? '✅' : '❌ 出现 ' + count + ' 次'}`);

  console.log('\n=== 完成 ===');
  fs.rmSync(tmpBase, { recursive: true, force: true });
})().catch((err) => {
  console.error('失败:', err);
  process.exit(1);
});
