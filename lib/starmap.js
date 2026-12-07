'use strict';

/**
 * 知识星图的 HTML 生成。
 *
 * 设计取舍（重要）：
 *
 * 1. **d3 还是自研引擎？**
 *    用户要的是「d3 力导向图」。d3 的 UMD bundle 约 280KB（gzip 后 ~90KB），
 *    而力导向的核心算法（斥力、弹簧、向心、碰撞）其实只有几百行。
 *    所以这里做两档：
 *      - engine: 'd3'   默认。从 CDN 加载 d3 v7，功能完整（缩放、拖拽、平滑动画）
 *      - engine: 'lite' 零请求。内置引擎，约 6KB，无缩放但有拖拽与悬停
 *    用户博客在国内，jsDelivr 不稳定，所以 d3Url 可配置成本地文件。
 *
 * 2. **数据内联还是 fetch？**
 *    内联。理由：省一次 HTTP 请求、避免 file:// 打开的 CORS 问题、
 *    星图本来就是独立页面不需要缓存数据。
 *
 * 3. **视觉**：深空背景 + 星点发光 + 簇色相区分。
 *    簇色用 HSL 均匀分布但压低饱和度，避免像彩虹糖；
 *    节点用径向渐变做发光，模拟星星。
 */

const path = require('path');

const DEFAULT_D3_URL = 'https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js';

/**
 * @param {object} options
 * @param {object} options.graph       pipeline 产出的 graph
 * @param {string} [options.title]
 * @param {string} [options.subtitle]
 * @param {string} [options.siteTitle]
 * @param {string} [options.base]      站点根路径，如 '/'
 * @param {boolean} [options.darkmode] 站点是否启用深色模式
 * @param {'d3'|'lite'} [options.engine='d3']
 * @param {string} [options.d3Url]
 * @param {string} [options.locale='zh']
 * @returns {string}
 */
function renderStarmapHTML(options) {
  const {
    graph,
    title = '知识星图',
    subtitle = '',
    siteTitle = '',
    base = '/',
    darkmode = false,
    engine = 'd3',
    d3Url = DEFAULT_D3_URL,
    locale = 'zh',
    emptyHint = '',
  } = options;

  const t = locale === 'en' ? EN : ZH;

  // 数据内联。JSON.stringify 后需要转义 </script> 防止提前闭合
  const dataJson = JSON.stringify(graph).replace(/</g, '\\u003c');

  const scriptSrc =
    engine === 'd3'
      ? `<script src="${escapeAttr(d3Url)}"></script>`
      : '';

  return `<!DOCTYPE html>
<html lang="${locale === 'en' ? 'en' : 'zh-CN'}" data-starmap-engine="${engine}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}${siteTitle ? ` - ${escapeHtml(siteTitle)}` : ''}</title>
<meta name="description" content="${escapeAttr(t.desc)}">
<style>
${STYLE}
</style>
</head>
<body>
<canvas id="sky"></canvas>

<header class="hud hud-top">
  <a class="back" href="${escapeAttr(base)}" title="${escapeAttr(t.back)}">
    <span class="back-arrow">←</span><span class="back-text">${escapeHtml(siteTitle || t.back)}</span>
  </a>
  <div class="titles">
    <h1>${escapeHtml(title)}</h1>
    ${subtitle ? `<p class="sub">${escapeHtml(subtitle)}</p>` : ''}
  </div>
</header>

<div class="hud hud-stats">
  <span class="stat"><b id="stat-nodes">0</b> ${t.statNodes}</span>
  <span class="stat"><b id="stat-clusters">0</b> ${t.statClusters}</span>
  <span class="stat"><b id="stat-links">0</b> ${t.statLinks}</span>
</div>

<aside class="legend" id="legend" aria-label="${escapeAttr(t.legend)}">
  <div class="legend-head">${t.legend}</div>
  <div class="legend-list" id="legend-list"></div>
</aside>

<div class="tooltip" id="tooltip" role="tooltip"></div>

<div class="hud hud-hint" id="hint">${t.hint}</div>

<div class="empty" id="empty" hidden>${t.empty}${emptyHint ? `<span class="empty-hint">${escapeHtml(emptyHint)}</span>` : ''}</div>

<script id="starmap-data" type="application/json">${dataJson}</script>
${scriptSrc}
<script>
${SCRIPT}
</script>
</body>
</html>`;
}

/* ================================================================== *
 * CSS
 * ================================================================== */

const STYLE = String.raw`
* { box-sizing: border-box; margin: 0; padding: 0; }

:root {
  --bg-0: #08070d;
  --bg-1: #12101c;
  --bg-2: #1c1830;
  --fg: #e8e5f0;
  --fg-dim: #9a94ad;
  --fg-faint: #5f5a70;
  --accent: #a78bfa;
  --line: rgba(167, 139, 250, .16);
  --card: rgba(20, 17, 32, .72);
}

html, body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--bg-0);
  color: var(--fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}

/* 深空背景：径向渐变叠加，模拟星云 */
body::before {
  content: "";
  position: fixed;
  inset: 0;
  background:
    radial-gradient(ellipse 70% 50% at 22% 18%, rgba(107, 79, 150, .28), transparent 60%),
    radial-gradient(ellipse 60% 45% at 78% 72%, rgba(63, 110, 153, .22), transparent 60%),
    radial-gradient(ellipse 90% 70% at 50% 50%, var(--bg-2), var(--bg-1) 55%, var(--bg-0) 100%);
  z-index: 0;
  pointer-events: none;
}

/* 星空画布：静态星点，只画一次 */
#sky {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
  pointer-events: none;
}

/* 主画布（d3 或 lite 都挂在这里） */
#stage {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 2;
  cursor: grab;
  touch-action: none;
}
#stage.dragging { cursor: grabbing; }

.hud {
  position: fixed;
  z-index: 10;
  pointer-events: none;
}
.hud a, .hud button { pointer-events: auto; }

.hud-top {
  top: 0; left: 0; right: 0;
  display: flex;
  align-items: flex-start;
  gap: 1.25rem;
  padding: 1.5rem 1.75rem;
  background: linear-gradient(to bottom, rgba(8,7,13,.85), transparent);
}
.back {
  display: inline-flex;
  align-items: center;
  gap: .4rem;
  padding: .4rem .75rem;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--card);
  backdrop-filter: blur(10px);
  color: var(--fg-dim);
  font-size: 13px;
  text-decoration: none;
  transition: color .18s, border-color .18s;
  flex-shrink: 0;
}
.back:hover { color: var(--accent); border-color: rgba(167,139,250,.4); }

.titles h1 {
  font-size: 1.35rem;
  font-weight: 600;
  letter-spacing: .04em;
}
.titles .sub {
  margin-top: .25rem;
  font-size: 13px;
  color: var(--fg-dim);
  letter-spacing: .02em;
}

.hud-stats {
  top: 1.6rem;
  right: 1.75rem;
  display: flex;
  gap: 1.1rem;
  font-size: 12px;
  color: var(--fg-faint);
  font-variant-numeric: tabular-nums;
}
.hud-stats b {
  color: var(--fg-dim);
  font-weight: 600;
}

.legend {
  position: fixed;
  z-index: 10;
  left: 1.75rem;
  bottom: 1.75rem;
  max-width: 220px;
  padding: .85rem 1rem;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--card);
  backdrop-filter: blur(14px) saturate(1.2);
  font-size: 12px;
}
.legend-head {
  color: var(--fg-faint);
  font-size: 11px;
  letter-spacing: .1em;
  text-transform: uppercase;
  margin-bottom: .55rem;
}
.legend-list { display: flex; flex-direction: column; gap: .3rem; }
.legend-item {
  display: flex;
  align-items: center;
  gap: .5rem;
  cursor: pointer;
  padding: .18rem .3rem;
  margin: -.18rem -.3rem;
  border-radius: 5px;
  color: var(--fg-dim);
  transition: background .15s, color .15s;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.legend-item:hover, .legend-item.active { background: rgba(167,139,250,.1); color: var(--fg); }
.legend-dot {
  width: 8px; height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  box-shadow: 0 0 8px currentColor;
}
.legend-count {
  margin-left: auto;
  color: var(--fg-faint);
  font-size: 11px;
  padding-left: .5rem;
}

.tooltip {
  position: fixed;
  z-index: 20;
  max-width: 300px;
  padding: .55rem .75rem;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: rgba(14, 12, 22, .95);
  backdrop-filter: blur(14px);
  box-shadow: 0 8px 32px rgba(0,0,0,.5);
  font-size: 13px;
  line-height: 1.5;
  color: var(--fg);
  pointer-events: none;
  opacity: 0;
  transform: translateY(4px);
  transition: opacity .14s, transform .14s;
}
.tooltip.show { opacity: 1; transform: translateY(0); }
.tooltip .tt-title { font-weight: 600; margin-bottom: .2rem; }
.tooltip .tt-meta { color: var(--fg-faint); font-size: 11.5px; }
.tooltip .tt-tags { margin-top: .35rem; display: flex; flex-wrap: wrap; gap: .25rem; }
.tooltip .tt-tag {
  padding: .05rem .4rem;
  border-radius: 999px;
  background: rgba(167,139,250,.14);
  color: var(--accent);
  font-size: 11px;
}

.hud-hint {
  bottom: 1.75rem;
  right: 1.75rem;
  font-size: 11.5px;
  color: var(--fg-faint);
  text-align: right;
  line-height: 1.7;
  transition: opacity .6s;
}

.empty {
  position: fixed;
  inset: 0;
  /* 用 flex 而不是 grid：grid 会把两行文字当成两个 item 分到不同格子里，
   * 结果一行在画面中间、一行在底部。flex column 才能让它们挨着居中。
   */
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  z-index: 30;
  color: var(--fg-dim);
  font-size: 14px;
  text-align: center;
  padding: 0 24px;
}
.empty-hint {
  display: block;
  margin-top: 10px;
  font-size: 12px;
  opacity: 0.6;
}
/* 必须显式覆盖：display: grid 会盖掉 hidden 属性默认的 display: none */
.empty[hidden] { display: none; }

/* 小屏适配：图例折叠成横排、隐藏统计 */
@media (max-width: 720px) {
  .hud-top { padding: 1rem; gap: .75rem; }
  .titles h1 { font-size: 1.05rem; }
  .titles .sub { display: none; }
  .hud-stats { display: none; }
  .legend {
    left: .75rem; right: .75rem; bottom: .75rem;
    max-width: none;
    padding: .6rem .7rem;
  }
  .legend-list {
    flex-direction: row;
    overflow-x: auto;
    gap: .5rem;
    scrollbar-width: none;
  }
  .legend-list::-webkit-scrollbar { display: none; }
  .legend-count { display: none; }
  .hud-hint { display: none; }
}

@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
}
`;

/* ================================================================== *
 * JS
 * ================================================================== */

const SCRIPT = String.raw`
(function () {
  'use strict';

  /* 空状态：显示说明，同时把没意义的 HUD 收起来。
   * 「0 篇文章 · 0 个主题 · 0 条关联」和空图例、拖动提示在空页面上只会
   * 让读者以为页面坏了，不如只留一句解释。
   */
  function showEmpty() {
    var el = document.getElementById('empty');
    if (el) el.hidden = false;
    // hud-stats 是 class（没有 id），legend 与 hint 才有 id
    var stats = document.querySelector('.hud-stats');
    if (stats) stats.style.display = 'none';
    ['legend', 'hint'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n) n.style.display = 'none';
    });
  }

  var raw = document.getElementById('starmap-data');
  if (!raw) return;

  var data;
  try {
    data = JSON.parse(raw.textContent);
  } catch (e) {
    showEmpty();
    return;
  }

  var nodes = (data.nodes || []).slice();
  var links = (data.links || []).slice();
  var clusters = (data.clusters || []).slice();

  if (nodes.length === 0) {
    showEmpty();
    return;
  }

  /* ================================================================ *
   * 星座布局（两个引擎共用）
   *
   * 关键设计：先给每个簇分配一个「星座中心」，再把节点放到中心附近。
   *
   * 为什么不用随机投影坐标直接当初始位置？
   * 随机投影只保证「相似的点投影后也相近」，不保证「不同的簇互相远离」，
   * 实测会看到两三个簇挤在画面中间重叠。而且投影坐标是 [-1,1] 的
   * 归一化值，直接当像素用会全挤在原点。
   *
   * 所以：簇心按黄金角撒在椭圆上，节点绕自己的簇心做向日葵螺旋散布。
   * 一开始就是 N 个清晰的星团，力导向只负责把每个星团内部揉松。
   * ================================================================ */
  function layoutByCluster(nodeList, w, h) {
    var clusterIds = clusters.map(function (c) { return c.id; });
    var byCluster = {};
    nodeList.forEach(function (n) {
      (byCluster[n.cluster] = byCluster[n.cluster] || []).push(n);
    });

    var nClusters = Math.max(1, clusterIds.length);
    var cx0 = w / 2;
    var cy0 = h / 2;
    var spreadR = Math.min(w, h) * 0.34;

    var anchor = {};
    clusterIds.forEach(function (cid, i) {
      if (nClusters === 1) {
        anchor[cid] = { x: cx0, y: cy0 };
        return;
      }
      // 黄金角排布 + 椭圆拉伸，比等分圆更自然
      var ang = (i * GOLDEN) * Math.PI / 180 - Math.PI / 2;
      var rr = spreadR * (0.72 + 0.28 * ((i % 3) / 2));
      anchor[cid] = {
        x: cx0 + Math.cos(ang) * rr * 1.25,
        y: cy0 + Math.sin(ang) * rr * 0.95
      };
    });

    /* 锚点松弛：黄金角排布偶尔会把两个簇放到很近的位置，导致星团重叠。
     * 跑几轮「锚点间斥力」把靠太近的推开，最小间距按簇大小算。
     * 确定性迭代（固定轮数），保证每次构建布局一致。
     */
    if (nClusters >= 2) {
      var minGap = {};
      clusterIds.forEach(function (cid) {
        var cnt = (byCluster[cid] || []).length;
        minGap[cid] = 46 + Math.sqrt(Math.max(1, cnt)) * 30;
      });

      for (var pass = 0; pass < 60; pass += 1) {
        var moved = false;
        for (var a = 0; a < clusterIds.length; a += 1) {
          for (var b = a + 1; b < clusterIds.length; b += 1) {
            var ca = clusterIds[a];
            var cb = clusterIds[b];
            var ddx = anchor[cb].x - anchor[ca].x;
            var ddy = anchor[cb].y - anchor[ca].y;
            var dist = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
            var need = minGap[ca] + minGap[cb];
            if (dist >= need) continue;
            var push = (need - dist) / 2;
            ddx /= dist; ddy /= dist;
            anchor[ca].x -= ddx * push;
            anchor[ca].y -= ddy * push;
            anchor[cb].x += ddx * push;
            anchor[cb].y += ddy * push;
            moved = true;
          }
        }
        if (!moved) break;
      }

      // 松弛后整体缩放回画面内，避免被推到视口外
      var pad = 90;
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      clusterIds.forEach(function (cid) {
        var g = minGap[cid];
        minX = Math.min(minX, anchor[cid].x - g);
        maxX = Math.max(maxX, anchor[cid].x + g);
        minY = Math.min(minY, anchor[cid].y - g);
        maxY = Math.max(maxY, anchor[cid].y + g);
      });
      var boxW = Math.max(1, maxX - minX);
      var boxH = Math.max(1, maxY - minY);
      var fit = Math.min((w - pad * 2) / boxW, (h - pad * 2) / boxH, 1);
      var midX = (minX + maxX) / 2;
      var midY = (minY + maxY) / 2;
      clusterIds.forEach(function (cid) {
        anchor[cid].x = cx0 + (anchor[cid].x - midX) * fit;
        anchor[cid].y = cy0 + (anchor[cid].y - midY) * fit;
      });
    }

    /* 簇内向日葵螺旋：第 j 个点方位角 = j * 黄金角，
     * 半径 = R * sqrt(j/cnt)。均匀填满圆盘的经典做法，
     * 点会铺开成星云状而不是挤在一圈。
     */
    var GA = GOLDEN * Math.PI / 180;

    nodeList.forEach(function (n) {
      var a = anchor[n.cluster] || { x: cx0, y: cy0 };
      var list = byCluster[n.cluster] || [n];
      var k = list.indexOf(n);
      var cnt = Math.max(1, list.length);
      var R = 22 + Math.sqrt(cnt) * 15;

      var ang = k * GA;
      // 半径抖动 0.72~1.12，让点填满盘面而不是落在同一圈上
      var jitter = 0.72 + (((Math.sin(k * 12.9898 + (n.cluster + 1) * 78.233) * 43758.5453) % 1) + 1) % 1 * 0.4;
      var rad = Math.sqrt((k + 0.5) / cnt) * R * jitter;
      n.x = a.x + Math.cos(ang) * rad;
      n.y = a.y + Math.sin(ang) * rad;
      // 记住簇锚点：物理阶段靠它把节点约束在自己的星座里。
      // 若所有节点都拉向屏幕中心，各簇会互相挤压并缩成空心环（实测过）。
      n.ax = a.x;
      n.ay = a.y;
      n.vx = 0;
      n.vy = 0;
    });
  }

  /* ---------------- 簇配色 ---------------- */

  // 用黄金角分配色相，让相邻簇的颜色尽量远。
  // 饱和度压低到 55-70%，亮度 62-72%，在深色背景上足够亮但不刺眼。
  var GOLDEN = 137.508;
  var clusterColor = {};
  clusters.forEach(function (c, i) {
    var hue = (i * GOLDEN + 268) % 360; // 268 起点落在紫色，与站点主题呼应
    var sat = 58 + (i % 3) * 6;
    var light = 64 + (i % 2) * 6;
    clusterColor[c.id] = 'hsl(' + hue.toFixed(1) + ', ' + sat + '%, ' + light + '%)';
  });

  function colorOf(node) {
    return clusterColor[node.cluster] || 'hsl(268, 60%, 66%)';
  }

  /* ---------------- 静态星空 ---------------- */

  (function drawSky() {
    var cv = document.getElementById('sky');
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = window.innerWidth;
    var h = window.innerHeight;
    cv.width = w * dpr;
    cv.height = h * dpr;
    var ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);

    // 固定种子的伪随机，保证每次刷新星点位置一致
    var seed = 20261206;
    function rnd() {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    }

    var count = Math.round((w * h) / 9000);
    for (var i = 0; i < count; i++) {
      var x = rnd() * w;
      var y = rnd() * h;
      var r = rnd() * 0.9 + 0.15;
      var a = rnd() * 0.5 + 0.08;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(226, 222, 245, ' + a.toFixed(3) + ')';
      ctx.fill();
    }
  })();

  /* ---------------- 图例 ---------------- */

  (function buildLegend() {
    var list = document.getElementById('legend-list');
    var frag = document.createDocumentFragment();
    clusters.forEach(function (c) {
      var el = document.createElement('div');
      el.className = 'legend-item';
      el.dataset.cluster = c.id;
      el.title = c.label;
      el.innerHTML =
        '<span class="legend-dot" style="background:' + clusterColor[c.id] +
        ';color:' + clusterColor[c.id] + '"></span>' +
        '<span class="legend-label"></span>' +
        '<span class="legend-count">' + c.postCount + '</span>';
      el.querySelector('.legend-label').textContent = c.label;
      frag.appendChild(el);
    });
    list.appendChild(frag);

    list.addEventListener('click', function (ev) {
      var item = ev.target.closest('.legend-item');
      if (!item) return;
      var cid = Number(item.dataset.cluster);
      var wasActive = item.classList.contains('active');
      Array.prototype.forEach.call(list.children, function (x) {
        x.classList.remove('active');
      });
      if (window.__starmapFocus) window.__starmapFocus(wasActive ? null : cid);
      if (!wasActive) item.classList.add('active');
    });
  })();

  /* ---------------- 统计 ---------------- */

  document.getElementById('stat-nodes').textContent = nodes.length;
  document.getElementById('stat-clusters').textContent = clusters.length;
  document.getElementById('stat-links').textContent = links.length;

  /* ---------------- Tooltip ---------------- */

  var tooltip = document.getElementById('tooltip');
  var ttTimer = null;

  function showTooltip(node, clientX, clientY) {
    clearTimeout(ttTimer);
    tooltip.innerHTML = '';
    var titleEl = document.createElement('div');
    titleEl.className = 'tt-title';
    titleEl.textContent = node.title;
    tooltip.appendChild(titleEl);

    var meta = [];
    if (node.date) meta.push(String(node.date).slice(0, 10));
    var c = clusters.find(function (x) { return x.id === node.cluster; });
    if (c) meta.push(c.label);
    if (meta.length) {
      var metaEl = document.createElement('div');
      metaEl.className = 'tt-meta';
      metaEl.textContent = meta.join(' · ');
      tooltip.appendChild(metaEl);
    }

    var tags = (node.tags || []).slice(0, 4);
    if (tags.length) {
      var tagWrap = document.createElement('div');
      tagWrap.className = 'tt-tags';
      tags.forEach(function (tg) {
        var s = document.createElement('span');
        s.className = 'tt-tag';
        s.textContent = tg;
        tagWrap.appendChild(s);
      });
      tooltip.appendChild(tagWrap);
    }

    tooltip.classList.add('show');
    positionTooltip(clientX, clientY);
  }

  function positionTooltip(x, y) {
    var pad = 14;
    var rect = tooltip.getBoundingClientRect();
    var left = x + pad;
    var top = y + pad;
    if (left + rect.width > window.innerWidth - 8) left = x - rect.width - pad;
    if (top + rect.height > window.innerHeight - 8) top = y - rect.height - pad;
    tooltip.style.left = Math.max(8, left) + 'px';
    tooltip.style.top = Math.max(8, top) + 'px';
  }

  function hideTooltip() {
    ttTimer = setTimeout(function () {
      tooltip.classList.remove('show');
    }, 80);
  }

  /* ---------------- 渲染引擎 ---------------- */

  var engine = document.documentElement.dataset.starmapEngine;

  if (engine === 'd3' && typeof window.d3 !== 'undefined') {
    renderD3();
  } else {
    // d3 没加载成功（CDN 挂了）时自动退回内置引擎，而不是白屏
    renderLite();
  }

  /* ================================================================ *
   * 引擎 A：d3 力导向
   * ================================================================ */

  function renderD3() {
    var d3 = window.d3;
    var w = window.innerWidth;
    var h = window.innerHeight;

    /* 初始位置：与 lite 引擎用同一套星座锚点布局。
     *
     * 为什么不能直接用数据里的 x/y？
     * 数据里的 x/y 是 project2D 输出的归一化坐标（范围 [-1,1]），
     * 只表示相对方位。直接当像素用，60 个点会全挤在原点附近、
     * 或者被 d3 的斥力推到屏幕外（实测坐标跑到 3700+）。
     * 必须映射到屏幕坐标系，并且按簇分锚点。
     */
    layoutByCluster(nodes, w, h);

    var svg = d3.select('body')
      .append('svg')
      .attr('id', 'stage')
      .attr('width', w)
      .attr('height', h);

    var root = svg.append('g');

    // 缩放
    var zoom = d3.zoom()
      .scaleExtent([0.25, 4])
      .on('zoom', function (ev) {
        root.attr('transform', ev.transform);
      });
    svg.call(zoom);

    // 力：斥力 + 连线弹簧 + 簇向心 + 轻微碰撞
    var sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links)
        .id(function (d) { return d.id; })
        .distance(function (l) { return 30 + (1 - l.weight) * 90; })
        .strength(function (l) { return 0.15 + l.weight * 0.5; }))
      .force('charge', d3.forceManyBody()
        .strength(function (d) { return -60 - d.size * 12; })
        .distanceMax(600))
      .force('center', d3.forceCenter(w / 2, h / 2).strength(0.03))
      .force('collide', d3.forceCollide()
        .radius(function (d) { return d.size + 3; })
        .strength(0.7))
      /* 簇锚点引力：每个节点被拉向自己星座的中心，而不是屏幕中心。
       * 如果两个轴都用 forceX(w/2)/forceY(h/2)，所有簇会被拉向同一点、
       * 互相挤压成一个空心环（lite 引擎踩过这个坑）。
       */
      .force('clusterX', d3.forceX(function (d) { return d.ax; }).strength(0.16))
      .force('clusterY', d3.forceY(function (d) { return d.ay; }).strength(0.16))
      .alphaDecay(0.022)
      .velocityDecay(0.32);

    // 连线
    var linkSel = root.append('g')
      .attr('class', 'links')
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', function (l) {
        var a = typeof l.source === 'object' ? l.source : null;
        return a ? colorOf(a) : 'rgba(167,139,250,.3)';
      })
      .attr('stroke-opacity', 0.14)
      .attr('stroke-width', function (l) { return 0.5 + l.weight * 1.2; });

    // 节点：外发光 + 实心圆
    var nodeSel = root.append('g')
      .attr('class', 'nodes')
      .selectAll('g')
      .data(nodes)
      .join('g')
      .attr('class', 'node')
      .style('cursor', 'pointer');

    /* 每个节点由三个圆组成，职责严格分开：
     *
     *   halo —— 光晕，半径 2.6 倍，pointer-events: none
     *   core —— 星点本体，半径 1 倍，pointer-events: none
     *   hit  —— 命中盒，半径 1 倍 + 4px，透明，pointer-events: all
     *
     * 为什么要分成三个而不是两个：
     * 旧代码直接在光晕圆和本体圆上挂事件，悬停时改它们的 r。
     * 半径一变大，命中区域跟着变大，鼠标停在边缘处就会反复进出，
     * hover/leave 交替触发 —— 看起来就是「一直闪」。
     * 更糟的是旧代码用 attr('r', ...) 读一个从没赋过值的 data-base 属性，
     * d3 中 attr('r', null) 的语义是「删除该属性」，
     * SVG 圆没有 r 就是半径 0，命中区域直接消失，闪烁立刻加剧。
     *
     * 现在命中判定只由 hit 圆负责，它的半径**永不改变**；
     * 视觉变化全部落在 halo（改透明度）和 core（改描边）上，
     * 两者都不接收鼠标事件，所以命中区域永远稳定。
     */
    var halo = nodeSel.append('circle')
      .attr('class', 'halo')
      .attr('r', function (d) { return d.size * 2.6; })
      .attr('fill', function (d) { return colorOf(d); })
      .attr('opacity', 0.1)
      .style('pointer-events', 'none');

    var core = nodeSel.append('circle')
      .attr('class', 'core')
      .attr('r', function (d) { return d.size; })
      .attr('fill', function (d) { return colorOf(d); })
      .attr('stroke', 'rgba(255,255,255,.55)')
      .attr('stroke-width', 0.6)
      .style('pointer-events', 'none');

    /* 命中盒：一个透明圆，半径固定为节点半径 + 4px。
     * 它不参与任何视觉变化，所以命中区域永远稳定 —— 这是不闪的关键。
     * 半径比可视圆略大，鼠标不用精确对准。
     */
    nodeSel.append('circle')
      .attr('class', 'hit')
      .attr('r', function (d) { return d.size + 4; })
      .attr('fill', 'transparent')
      .style('pointer-events', 'all');

    // 拖动状态：用来区分「点一下」和「拖一下」
    var dragMoved = false;

    nodeSel
      .on('mouseenter', function (ev, d) {
        halo.transition().duration(140).attr('opacity', 0.22);
        core.transition().duration(140)
          .attr('stroke', 'rgba(255,255,255,.95)')
          .attr('stroke-width', 1.4);
        showTooltip(d, ev.clientX, ev.clientY);
      })
      .on('mousemove', function (ev) {
        positionTooltip(ev.clientX, ev.clientY);
      })
      .on('mouseleave', function () {
        if (dragMoved) return;
        halo.transition().duration(180).attr('opacity', 0.1);
        core.transition().duration(180)
          .attr('stroke', 'rgba(255,255,255,.55)')
          .attr('stroke-width', 0.6);
        hideTooltip();
      })
      .on('click', function (ev, d) {
        /* 两个坑叠在一起，任何一个都足以让「点星星没反应」：
         *
         * 1) d3.drag 在 mousedown 里会调 event.preventDefault()，
         *    所以紧随其后的 click 事件带着 defaultPrevented = true。
         *    旧代码开头写着 if (ev.defaultPrevented) return;，
         *    等于把所有点击都挡掉了 —— 这是点击不跳转的主因。
         *
         * 2) 拖动松手时浏览器仍会补发一次 click，
         *    不拦住就会「拖完星星顺手把文章打开了」。
         *
         * 所以这里只看 dragMoved：没拖过才跳转。
         * dragMoved 由 drag 处理器按 4px 阈值设置，见下面 d3.drag()。
         */
        if (dragMoved) {
          dragMoved = false;
          ev.stopPropagation();
          return;
        }
        if (d.path) window.location.href = d.path;
      })
      .call(d3.drag()
        /* clickDistance(4)：位移在 4px 以内时，d3 不阻止 click 事件，
         * 等于把「点一下」和「拖一下」的判定交给 d3 自己。
         * 不设这个值（默认 0）时任何微小抖动都会算作拖动。
         */
        .clickDistance(4)
        .on('start', function (ev, d) {
          dragMoved = false;
          if (!ev.active) sim.alphaTarget(0.25).restart();
          d.fx = d.x; d.fy = d.y;
          svg.classed('dragging', true);
          hideTooltip();
        })
        .on('drag', function (ev, d) {
          // d3.drag 的 dx/dy 是累计位移；只要超过阈值就算拖动，
          // 而不是点击。阈值用 4px，避免手抖被误判成拖动。
          if (Math.abs(ev.dx) + Math.abs(ev.dy) > 4) dragMoved = true;
          d.fx = ev.x; d.fy = ev.y;
        })
        .on('end', function (ev, d) {
          if (!ev.active) sim.alphaTarget(0);
          /* 松手后保留 d.fx / d.fy，节点就停在拖到的位置。
           * 旧代码在这里把 fx/fy 清成 null，节点立刻被力导向拉回原位 ——
           * 拖了一大圈，松手发现星星又飞回去了，等于没拖。
           * 用户要的是「能拖动节点」，即拖到哪里就留在哪里。
           * 想恢复自适应布局，双击节点即可（下面是 dblclick 处理）。
           */
          svg.classed('dragging', false);
          // 松手后鼠标可能已经不在节点上，恢复视觉状态
          halo.transition().duration(180).attr('opacity', 0.1);
          core.transition().duration(180)
            .attr('stroke', 'rgba(255,255,255,.55)')
            .attr('stroke-width', 0.6);
        }));

    /* 双击节点 = 放回力导向布局里。
     * 拖动的节点会一直钉在原位（fx/fy 不为 null），
     * 积累多了整个图会变成手工摆的样子。
     * 留一个恢复单个节点的出口，比藏一个「重置全部」按钮更轻。
     */
    nodeSel.on('dblclick', function (ev, d) {
      ev.stopPropagation();
      d.fx = null;
      d.fy = null;
      sim.alpha(0.3).restart();
    });

    /* 首帧自动适配：把整张图缩放到铺满视口。
     *
     * 力导向稳定后节点的实际散布比布局锚点小得多（斥力不够大时尤其明显），
     * 结果 1440×900 的窗口里 8 颗星挤在中间 300px 的圆形区域里，
     * 周围全是空的星空背景 —— 看着像没加载完。
     *
     * 做法：等仿真冷却（alpha < 0.05）后算一次节点包围盒，
     * 换算成「铺满视口 82%」所需的缩放与平移，用 600ms 过渡做一次。
     * 只在首帧做，而且只做一次：用户之后的缩放/拖动不该被覆盖。
     */
    var fitted = false;
    function fitToView() {
      if (fitted || !nodes.length) return;
      fitted = true;

      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      // 内容太小（都在一点上）就别缩放了，免得放大成一坨
      var cw = maxX - minX;
      var ch = maxY - minY;
      if (cw < 40 && ch < 40) return;

      var pad = 0.82;                       // 内容最多占视口的 82%
      var k = Math.min(
        (w * pad) / Math.max(cw, 1),
        (h * pad) / Math.max(ch, 1)
      );
      // 簇很少时 k 可能很大，钳一下，别让单颗星占满屏幕
      k = Math.max(0.7, Math.min(k, 2.2));

      var midX = (minX + maxX) / 2;
      var midY = (minY + maxY) / 2;
      // 目标：内容中心对齐视口中心
      var tx = w / 2 - midX * k;
      var ty = h / 2 - midY * k;

      svg.transition().duration(600)
        .call(
          zoom.transform,
          d3.zoomIdentity.translate(tx, ty).scale(k)
        );
    }

    sim.on('tick', function () {
      linkSel
        .attr('x1', function (l) { return l.source.x; })
        .attr('y1', function (l) { return l.source.y; })
        .attr('x2', function (l) { return l.target.x; })
        .attr('y2', function (l) { return l.target.y; });

      nodeSel.attr('transform', function (d) {
        return 'translate(' + d.x + ',' + d.y + ')';
      });

      // 仿真冷却到一定程度就适配一次，别等完全停（alpha 归零后不再触发 tick）
      if (!fitted && sim.alpha() < 0.05) fitToView();
    });

    // 聚焦某簇：其余变暗
    window.__starmapFocus = function (cid) {
      if (cid == null) {
        nodeSel.transition().duration(300).style('opacity', 1);
        linkSel.transition().duration(300).attr('stroke-opacity', 0.14);
        return;
      }
      nodeSel.transition().duration(300)
        .style('opacity', function (d) { return d.cluster === cid ? 1 : 0.12; });
      linkSel.transition().duration(300)
        .attr('stroke-opacity', function (l) {
          var a = typeof l.source === 'object' ? l.source.cluster : null;
          return a === cid ? 0.4 : 0.03;
        });
    };

    // 窗口尺寸变化
    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        w = window.innerWidth;
        h = window.innerHeight;
        svg.attr('width', w).attr('height', h);
        sim.force('center', d3.forceCenter(w / 2, h / 2).strength(0.03));
        // 锚点位置依赖视口尺寸，必须重算，否则窗口变宽后星团仍挤在旧的窄区域
        layoutByCluster(nodes, w, h);
        sim.alpha(0.3).restart();
      }, 180);
    });

    // 10 秒后隐藏提示
    setTimeout(function () {
      var hint = document.getElementById('hint');
      if (hint) hint.style.opacity = '0.35';
    }, 10000);
  }

  /* ================================================================ *
   * 引擎 B：内置轻量力导向（零请求）
   *
   * 用 Canvas 2D 画。核心循环与 d3 同构：
   *   每帧 1) 算斥力（O(n²)，几百点没问题）
   *        2) 算弹簧
   *        3) 算向心
   *        4) 积分位置 + 阻尼
   * 退化策略：alpha 指数衰减，衰减到阈值以下就停帧，省电。
   * ================================================================ */

  function renderLite() {
    var cv = document.createElement('canvas');
    cv.id = 'stage';
    document.body.appendChild(cv);
    var ctx = cv.getContext('2d');

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = window.innerWidth;
    var h = window.innerHeight;
    var scale = 1;
    var offsetX = 0;
    var offsetY = 0;

    function resize() {
      w = window.innerWidth;
      h = window.innerHeight;
      cv.width = w * dpr;
      cv.height = h * dpr;
      cv.style.width = w + 'px';
      cv.style.height = h + 'px';
    }
    resize();

    /* ---- 星座布局 ---- */
    layoutByCluster(nodes, w, h);

    var idIndex = {};
    nodes.forEach(function (n, i) {
      idIndex[n.id] = i;
      n.vx = 0;
      n.vy = 0;
    });

    var edgeList = links.map(function (l) {
      return {
        a: idIndex[typeof l.source === 'object' ? l.source.id : l.source],
        b: idIndex[typeof l.target === 'object' ? l.target.id : l.target],
        weight: l.weight
      };
    }).filter(function (e) { return e.a != null && e.b != null; });

    var alpha = 1;
    var ALPHA_MIN = 0.008;
    var ALPHA_DECAY = 0.018;
    var hovered = null;
    var focusedCluster = null;
    var dragging = null;
    var pointer = { x: 0, y: 0 };

    function toWorld(cx, cy) {
      return { x: (cx - offsetX) / scale, y: (cy - offsetY) / scale };
    }

    function step() {
      var i, j, n, m, dx, dy, d2, d, f;

      // 斥力：O(n²)。500 点 = 125k 次，一帧内可接受。
      // 系数不能太大：斥力过强时节点会被均匀推到同一个半径上，
      // 每个簇看起来像空心环而不是星云（实测过 900 的效果）。
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        for (j = i + 1; j < nodes.length; j++) {
          m = nodes[j];
          dx = m.x - n.x;
          dy = m.y - n.y;
          d2 = dx * dx + dy * dy;
          if (d2 < 1) d2 = 1;
          if (d2 > 360000) continue; // 600px 外忽略
          d = Math.sqrt(d2);
          f = (240 + n.size * 40) / d2;
          dx /= d; dy /= d;
          n.vx -= dx * f;
          n.vy -= dy * f;
          m.vx += dx * f;
          m.vy += dy * f;
        }
      }

      // 弹簧：kNN 图本身容易成环，弹簧只做轻微收紧，不能主导形状
      for (i = 0; i < edgeList.length; i++) {
        var e = edgeList[i];
        n = nodes[e.a];
        m = nodes[e.b];
        if (!n || !m) continue;
        dx = m.x - n.x;
        dy = m.y - n.y;
        d = Math.sqrt(dx * dx + dy * dy) || 1;
        var target = 26 + (1 - e.weight) * 46;
        f = (d - target) * 0.006 * (0.3 + e.weight);
        dx /= d; dy /= d;
        n.vx += dx * f;
        n.vy += dy * f;
        m.vx -= dx * f;
        m.vy -= dy * f;
      }

      // 向心（拉向自己的簇锚点）+ 阻尼 + 积分
      var cx = w / 2;
      var cy = h / 2;
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        if (n === dragging) continue;
        var gx = n.ax != null ? n.ax : cx;
        var gy = n.ay != null ? n.ay : cy;
        // 簇锚点引力：比全局向心强得多，否则簇会被斥力吹散、
        // 再被全局向心挤成一圈空壳（实测过）。
        // 也不能太强：太强会把节点压回初始螺旋，失去力导向的「自然感」。
        n.vx += (gx - n.x) * 0.020 * alpha;
        n.vy += (gy - n.y) * 0.020 * alpha;
        n.vx *= 0.86;
        n.vy *= 0.86;
        n.x += n.vx * alpha * 1.4;
        n.y += n.vy * alpha * 1.4;
      }

      alpha *= 1 - ALPHA_DECAY;
      if (alpha < ALPHA_MIN) alpha = 0;
    }

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      var i, n, m, e;

      // 连线
      for (i = 0; i < edgeList.length; i++) {
        e = edgeList[i];
        n = nodes[e.a];
        m = nodes[e.b];
        if (!n || !m) continue;
        var dimmed =
          focusedCluster != null &&
          (n.cluster !== focusedCluster && m.cluster !== focusedCluster);
        ctx.beginPath();
        ctx.moveTo(n.x, n.y);
        ctx.lineTo(m.x, m.y);
        ctx.strokeStyle = colorOf(n);
        ctx.globalAlpha = dimmed ? 0.02 : 0.1 + e.weight * 0.16;
        ctx.lineWidth = 0.5 + e.weight * 1.1;
        ctx.stroke();
      }

      // 节点
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        var dim = focusedCluster != null && n.cluster !== focusedCluster;
        var isHover = n === hovered;
        /* 悬停时不能改半径。
         * 命中判定用的是 hitTest() 里固定的 n.size * 1.8，
         * 如果这里把可视半径放大到 1.6 倍，鼠标停在
         * 「看得见但判定不到」的边缘时就会 hover/leave 反复交替 ——
         * 表现和 d3 引擎那个闪烁一模一样。
         * 所以悬停只改亮度与光晕，几何尺寸恒定。
         */
        var r = n.size;

        // 光晕
        var glow = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, r * 3.2);
        glow.addColorStop(0, colorOf(n));
        glow.addColorStop(1, 'transparent');
        ctx.globalAlpha = dim ? 0.02 : (isHover ? 0.3 : 0.14);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 3.2, 0, Math.PI * 2);
        ctx.fill();

        // 悬停描边：加一圈同色描边，视觉上「亮起来」但不改变占位
        if (isHover && !dim) {
          ctx.globalAlpha = 0.9;
          ctx.strokeStyle = colorOf(n);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 1.6, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 星点本体
        ctx.globalAlpha = dim ? 0.1 : 1;
        ctx.fillStyle = colorOf(n);
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fill();

        // 高光
        ctx.globalAlpha = dim ? 0.05 : 0.5;
        ctx.fillStyle = 'rgba(255,255,255,.8)';
        ctx.beginPath();
        ctx.arc(n.x - r * 0.28, n.y - r * 0.28, r * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      ctx.restore();
    }

    function hitTest(cx, cy) {
      var p = toWorld(cx, cy);
      var best = null;
      var bestD = Infinity;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var dx = n.x - p.x;
        var dy = n.y - p.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        var r = Math.max(n.size * 1.8, 8 / scale);
        if (d < r && d < bestD) {
          bestD = d;
          best = n;
        }
      }
      return best;
    }

    function loop() {
      if (alpha > 0) {
        step();
        draw();
        requestAnimationFrame(loop);
      } else {
        // 静止后仍然每帧绘制（拖拽时要重绘），但不再计算物理
        draw();
        if (needsRedraw) {
          needsRedraw = false;
          requestAnimationFrame(loop);
        }
      }
    }
    var needsRedraw = true;

    function wake() {
      alpha = Math.max(alpha, 0.28);
      needsRedraw = true;
      requestAnimationFrame(loop);
    }

    /* ---- 交互 ---- */

    cv.addEventListener('mousemove', function (ev) {
      pointer.x = ev.clientX;
      pointer.y = ev.clientY;

      if (dragging) {
        var p = toWorld(ev.clientX, ev.clientY);
        dragging.x = p.x;
        dragging.y = p.y;
        dragging.vx = 0;
        dragging.vy = 0;
        needsRedraw = true;
        requestAnimationFrame(loop);
        return;
      }

      var hit = hitTest(ev.clientX, ev.clientY);
      if (hit !== hovered) {
        hovered = hit;
        cv.style.cursor = hit ? 'pointer' : 'grab';
        if (hit) showTooltip(hit, ev.clientX, ev.clientY);
        else hideTooltip();
        needsRedraw = true;
        requestAnimationFrame(loop);
      } else if (hit) {
        positionTooltip(ev.clientX, ev.clientY);
      }
    });

    cv.addEventListener('mouseleave', function () {
      hovered = null;
      hideTooltip();
      needsRedraw = true;
      requestAnimationFrame(loop);
    });

    /* 区分「点一下」和「拖一下」。
     * 浏览器在鼠标按下再松开时总会派发 click，即使中间移动了很远。
     * 不记录移动距离的话，拖动节点松手就会顺手打开那篇文章。
     * 用累计位移超过 4px 作为拖动判定，和 d3 引擎保持一致。
     */
    var pressStart = null;
    var pointerMoved = false;

    cv.addEventListener('mousedown', function (ev) {
      var hit = hitTest(ev.clientX, ev.clientY);
      if (hit) {
        dragging = hit;
        pressStart = { x: ev.clientX, y: ev.clientY };
        pointerMoved = false;
        cv.classList.add('dragging');
        ev.preventDefault();
      }
    });

    window.addEventListener('mousemove', function (ev) {
      if (!pressStart) return;
      if (Math.abs(ev.clientX - pressStart.x) + Math.abs(ev.clientY - pressStart.y) > 4) {
        pointerMoved = true;
      }
    });

    window.addEventListener('mouseup', function () {
      if (dragging) {
        dragging = null;
        cv.classList.remove('dragging');
        wake();
      }
    });

    cv.addEventListener('click', function (ev) {
      // 拖过就不要跳转，否则「拖完松手 → 打开文章」会互相打断
      if (pointerMoved) {
        pointerMoved = false;
        pressStart = null;
        ev.stopPropagation();
        return;
      }
      pressStart = null;
      var hit = hitTest(ev.clientX, ev.clientY);
      if (hit && hit.path) window.location.href = hit.path;
    });

    // 滚轮缩放
    cv.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var before = toWorld(ev.clientX, ev.clientY);
      scale *= ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      scale = Math.max(0.3, Math.min(4, scale));
      var after = toWorld(ev.clientX, ev.clientY);
      offsetX += (after.x - before.x) * scale;
      offsetY += (after.y - before.y) * scale;
      needsRedraw = true;
      requestAnimationFrame(loop);
    }, { passive: false });

    // 触摸：单指拖动，双指缩放
    var touchStart = null;
    cv.addEventListener('touchstart', function (ev) {
      if (ev.touches.length === 1) {
        var t = ev.touches[0];
        touchStart = { x: t.clientX, y: t.clientY };
        var hit = hitTest(t.clientX, t.clientY);
        if (hit) { dragging = hit; ev.preventDefault(); }
      }
    }, { passive: false });

    cv.addEventListener('touchmove', function (ev) {
      if (ev.touches.length === 1 && dragging) {
        var t = ev.touches[0];
        var p = toWorld(t.clientX, t.clientY);
        dragging.x = p.x;
        dragging.y = p.y;
        // 手指移动距离同样要记：移动超过 4px 就是拖动，不是点击
        if (touchStart &&
            Math.abs(t.clientX - touchStart.x) + Math.abs(t.clientY - touchStart.y) > 4) {
          pointerMoved = true;
        }
        needsRedraw = true;
        requestAnimationFrame(loop);
        ev.preventDefault();
      }
    }, { passive: false });

    cv.addEventListener('touchend', function () {
      dragging = null;
      touchStart = null;
    });

    window.__starmapFocus = function (cid) {
      focusedCluster = cid;
      needsRedraw = true;
      requestAnimationFrame(loop);
    };

    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        resize();
        wake();
      }, 180);
    });

    // 启动
    requestAnimationFrame(loop);

    setTimeout(function () {
      var hint = document.getElementById('hint');
      if (hint) hint.style.opacity = '0.35';
    }, 10000);
  }
})();
`;

/* ================================================================== *
 * 文案
 * ================================================================== */

const ZH = {
  desc: '把博客文章按主题聚类后画成星图，文章是星，主题是星座。',
  back: '返回博客',
  statNodes: '篇文章',
  statClusters: '个主题',
  statLinks: '条关联',
  legend: '主题',
  hint: '拖动节点 · 滚轮缩放 · 点击星星阅读',
  empty: '还没有足够的文章来绘制星图。',
};

const EN = {
  desc: 'Your posts, clustered by topic and drawn as a star map. Posts are stars, topics are constellations.',
  back: 'Back to blog',
  statNodes: 'posts',
  statClusters: 'topics',
  statLinks: 'links',
  legend: 'Topics',
  hint: 'Drag nodes · Scroll to zoom · Click a star to read',
  empty: 'Not enough posts to draw a star map yet.',
};

/* ================================================================== *
 * 工具
 * ================================================================== */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(s) {
  return escapeHtml(s);
}

module.exports = { renderStarmapHTML };
