# hexo-cluster

在构建阶段给全站文章做聚类，让博客自己长出一张**知识星图**。

写了几十篇文章之后，你可能已经忘了自己写过什么、哪些内容其实在反复讲同一件事。
这个插件在 `hexo generate` 时读完所有文章，算特征、分簇、起名，然后产出两样东西：

| 产出 | 给谁 | 是什么 |
| --- | --- | --- |
| **分类建议报告** | 作者 | 一份 Markdown，告诉你「这几篇其实是一个主题，建议归到 X」。**它不改你的文章**，确认后你自己动手。 |
| **知识星图** | 读者 | 一个页面：文章是星，主题是星座，拖动能看，点星能读。 |

![知识星图](https://raw.githubusercontent.com/geist33/hexo-cluster/main/docs/starmap.png)

## 它解决什么问题

静态博客的分类是手动的，而且一旦文章多了就会失控：标签越加越碎、同一主题散落在不同分类、
新读者点进归档只看到一串按时间排的标题，看不出你写过什么。

聚类能自动发现「你没意识到的主题结构」。它不会替你决定文章该怎么归类——
那需要判断力，机器没有。它只把证据摆出来，让你看到之后再决定。

## 安装

```bash
npm install hexo-cluster
```

要求 Node.js >= 18（用到内置的 `Intl.Segmenter` 做中文分词）。
零运行时依赖：不拉 nodejieba、不拉 segmentit、不拉 d3 的 npm 包。

## 快速开始

在站点根目录的 `_config.yml` 里加：

```yaml
hexo_cluster:
  enable: true
```

然后正常构建：

```bash
npx hexo clean && npx hexo generate
```

会得到：

- `public/starmap/index.html` — 知识星图页面
- `public/starmap/data.json` — 星图数据
- `.cluster/report.md` — 分类建议报告（不发布，只在本地）

如果主题支持导航菜单自动注入（Butterfly 已适配），星图会自动出现在菜单里。

## 两种产出

### 一、分类建议报告

构建后打开 `.cluster/report.md`，内容大致是这样：

```
## 概况

| 项目 | 值 |
| --- | --- |
| 文章数 | 24 |
| 主题数 | 4 |
| 方法 | kmeans |
| 轮廓系数 | 0.512 |

## 主题 1：开发 · 前端（8 篇）

特征词：前端(0.42) 组件(0.31) 渲染(0.22) 打包(0.18)

| 文章 | 置信度 | 当前分类 | 建议分类 |
| --- | --- | --- | --- |
| 前端工程化实践 | ████████░░ 82% | 技术 | 开发 · 前端 |
| 组件设计心得 | ███████░░░ 71% | 技术 | 开发 · 前端 |

可复制的分类片段：

categories:
  - 开发 · 前端
```

**这份报告只提出建议，不会修改任何文章。** 你觉得对，就自己把 `categories` 复制过去；
觉得不对，就忽略。作者主权在这件事上不可让渡——聚类算法不懂你的写作意图。

### 二、知识星图

`/starmap/` 页面是一个力导向图：

- **星** = 一篇文章，大小表示它的连接数（写得越"中心"，星越亮）
- **星座** = 一个主题，同簇的星用同一种颜色
- **连线** = 内容相近的两篇

读者可以拖动、缩放、点击星星直接读文章。它给读者的不是目录，是**形状**——
一眼看出这个博客在关心什么、哪些主题之间有关联。

交互细节：

- **悬停**：变亮，不改变命中区域（改几何会让鼠标在边缘反复进出，表现为一直闪）
- **拖动**：拖到哪里就停在哪里，不会被力导向拉回去
- **双击**：把拖走的星放回自动布局
- **点击**：进入文章（拖完松手不会误触发）

首帧会自动缩放，让所有星铺满视口 —— 否则在宽屏上它们会挤在中间一小块。

## 配置

完整配置项（全部可选，写进 `_config.yml` 的 `hexo_cluster` 下）：

```yaml
hexo_cluster:
  enable: true

  # 聚类方法：kmeans（默认）或 hierarchical（层次聚类）
  method: kmeans

  # 簇数。null = 自动选（按轮廓系数挑最优 k，再按样本量兜底）
  k: null
  kMin: 2
  kMax: 8

  # 随机种子。固定它，每次构建的星图完全一致
  seed: 42

  # 特征提取
  minDf: auto       # 词至少出现在几篇文章里才纳入词表。
                    # auto = 按文章数自适应（<=4 篇用 1，<=12 篇用 2，
                    # <=40 篇用 3，更多时按 sqrt(n)/2 缓增）。
                    # 不要随手改回 1：df=1 的词只在一篇里出现，
                    # 对「两篇像不像」毫无贡献，却会稀释余弦相似度。
                    # 实测 8 篇文章：minDf=1 时相似度中位数 0.11、轮廓系数 0.010；
                    # 改成 auto(2) 后升至 0.25 和 0.046。
  maxDf: 0.9        # 出现在超过 90% 文章里的词视为噪声丢弃
  maxVocab: 8000    # 词表上限
  titleWeight: 3    # 标题里的词算几倍权重

  # 星图连线：每篇连到最近的几篇
  knnNeighbors: 3
  linkThreshold: 0.12   # 相似度低于此值不连
  includeIsolated: true # 孤星（没连线的文章）是否也画出来

  # 星图页面
  starmap:
    enable: true
    path: starmap/
    title: 知识星图
    subtitle: 看见你思想的形状
    addToMenu: true       # 自动加到导航菜单
    menuName: 星图
    menuIcon: 'fas fa-star'
    engine: d3            # d3（CDN，效果好）或 lite（内置引擎，零请求）
    d3Url: https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js

  # 建议报告
  report:
    enable: true
    outputPath: .cluster/report.md
    publicPage: false     # 网页版报告默认关闭（会被公开）
    publicPath: cluster-report/

  # 文章少于这个数就不跑（太少聚类没意义）
  minPosts: 4

  # 排除的文章（按 source 路径子串匹配）
  exclude: []
```

### 关于 `engine`

星图前端有两个渲染引擎：

- `d3`（默认）：从 CDN 加载 d3 v7，视觉最好，支持完整交互。
- `lite`：内置约 6KB 的自研力导向引擎，零网络请求，**适合国内访问或不想引第三方 CDN 的站点**。

如果 d3 加载失败（CDN 被墙、超时），页面会**自动退回 lite 引擎**，不会白屏。

## 语义向量（可选）

默认用 TF-IDF，零依赖、零费用、零网络请求。它按「词出现了几次」判断相似度。

TF-IDF 的短板是同义词：它不知道「React」和「组件化」、「K8s」和「容器编排」是同一件事。
如果你的博客里这类同义不同词的情况很多，可以换成**语义向量**：

### 本地跑（免费，但要下模型）

```yaml
hexo_cluster:
  embedding:
    provider: local
    local:
      model: Xenova/paraphrase-multilingual-MiniLM-L12-v2
      batchSize: 8
      quantized: true   # int8 量化，体积小 4 倍
```

```bash
npm install -D @huggingface/transformers
```

首次构建会下载约 100MB 权重（缓存到本地，之后不再下）。
**零 API 费用**，全部在你自己机器上跑。

### 调 API（快，要钱）

```yaml
hexo_cluster:
  embedding:
    provider: api
    api:
      baseUrl: https://api.openai.com/v1   # 任何 OpenAI 兼容接口都行
      model: text-embedding-3-small
      batchSize: 64
```

key 建议放环境变量，不要写进配置文件：

```bash
export OPENAI_API_KEY=sk-...
```

> **为什么默认不开？** 本地模型要下 100MB+，首次构建卡几分钟对博客是灾难；
> API 要钱，博客构建不该默认产生费用。而且对「把文章分组」这个任务，
> TF-IDF 已经够用——聚类的目标是分组，不是语义检索。

## 它怎么工作

```
文章 Markdown
    ↓  extractText：剥 front-matter、代码块、HTML、链接 URL
纯文本
    ↓  tokenize：Intl.Segmenter 分词 + 停用词过滤 + 单字合并
词列表
    ↓  TF-IDF：sublinear tf + sklearn 口径 idf + L2 归一化
稀疏向量
    ↓  K-means（k-means++ 初始化）或 层次聚类（average linkage）
簇
    ↓  簇内高频词 + lift 打分
簇标签（如「开发 · 前端」）
    ↓  随机投影降维到 2D
星图坐标
```

几个实现上的取舍：

**中文分词不引第三方库。** nodejieba 是 C++ 原生模块（Windows 上编译经常失败），
segmentit 纯 JS 但 2MB+。改用 Node 18 内置的 `Intl.Segmenter`，零依赖。

但 `Intl.Segmenter` 对技术词切得不准：「构建」切成「构|建」、「聚类」切成「聚|类」。
所以加了一层「连续单字两两合并」的修补，并特意处理了末尾孤字
（否则「数据库」会被切成「数据|库」，孤字被过滤后就残成「数据」）。

**降维用随机投影而不是 t-SNE。** t-SNE 是 O(n²) 且参数敏感，几百篇要跑几秒，
构建时间翻倍不值当；随机投影 O(n·d) 一行矩阵乘法，且保距。
更重要的是线性投影不会像 t-SNE 那样把远处簇强行拉开，星图距离更有真实语义。

**K-means 的随机种子固定。** 否则每次构建星图都变形，读者会困惑「上次那个星团去哪了」。

**连线用 kNN 图而不是簇内全连。** 一个 100 篇的簇全连会产生 4950 条边，
力导向变成一团毛球。每篇只连最近的 3 篇，自然形成星团内的链状骨架。

**簇标签有覆盖度硬约束。** 只在单篇文章里高频出现的词不能当标签
（否则某篇大谈「咖啡」的文章会让整个簇叫「咖啡」）。要求词至少覆盖簇内 25% 的文章。

## 主题适配

### Butterfly

已内置适配：星图会自动加到导航菜单。如果你的 Butterfly 版本改过 `#menus` 结构，
注入会静默跳过（不会破坏页面），你可以手动加链接：

```yaml
menu:
  星图: /starmap/ || fas fa-star
```

### 其他主题

星图页是独立 HTML，不依赖主题样式，任何主题都能用。
想要菜单入口就手动加一个指向 `/starmap/` 的链接。

## 开发

```bash
git clone https://github.com/geist33/hexo-cluster.git
cd hexo-cluster
npm test
```

### 为什么插件入口不是 `module.exports = function (hexo) {}`

如果你打算改这个包，这一点必须先知道，否则改了不生效还找不到原因。

Hexo 的 `loadPlugin` 不是 `require` 插件再调用导出函数，而是把**整个文件**包成函数体执行：

```js
script = `(async function(exports, require, module, __filename, __dirname, hexo){${script}\n});`;
const fn = vm.runInThisContext(script, path);
return fn(module.exports, req, module, path, dirname(path), this);
```

`hexo` 是作为第 6 个参数注入的，`module.exports` 从来没被读出来调用。所以：

- 注册必须在**文件顶层**发生，`index.js` 末尾直接调 `init(hexo)`
- 写 `module.exports = function (hexo) {}` 会静默不生效（不报错，就是什么都没注册）

这个坑很难查：`hexo generate` 正常退出，日志里还有 `DEBUG Plugin loaded: hexo-cluster`，
但生成器和钩子一个都没注册。`test/manual/check-plugin.js` 里用 `vm.runInThisContext`
复刻了同样的加载方式，就是为了测出这类问题。

### 测试

测试用 Node 内置的 `node:test`，零测试框架依赖：

```
test/tokenize.test.js    分词与文本清洗
test/tfidf.test.js       TF-IDF 数学正确性
test/cluster.test.js     K-means / 层次聚类 / 轮廓系数
test/label.test.js       簇标签命名
test/pipeline.test.js    端到端流程
test/embedding.test.js   可选向量后端
```

`test/manual/` 下是手动验证脚本（生成预览 HTML、截图），不在 CI 里跑：

```bash
node test/manual/check-algorithms.js   # 合成数据验证聚类正确性
node test/manual/check-pipeline.js     # 32 篇假文章端到端
node test/manual/check-plugin.js       # mock Hexo 验证钩子与路由
node test/manual/make-starmap.js out.html lite   # 生成星图预览
```

## 许可

MIT。见 [LICENSE](LICENSE)。
