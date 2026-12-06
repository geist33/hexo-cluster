'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { validateConfig, embed } = require('../lib/embedding');

test('validateConfig 默认 none 无问题', () => {
  assert.deepStrictEqual(validateConfig({ provider: 'none' }), []);
  assert.deepStrictEqual(validateConfig({}), []);
});

test('validateConfig 拒绝未知 provider', () => {
  const problems = validateConfig({ provider: 'openai-magic' });
  assert.strictEqual(problems.length, 1);
  assert.ok(problems[0].includes('openai-magic'));
});

test('validateConfig api 缺 key 报错', () => {
  const problems = validateConfig({
    provider: 'api',
    api: { baseUrl: 'https://api.openai.com/v1', apiKey: '' },
  });
  // 环境变量也没有时才应报错
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const p2 = validateConfig({
    provider: 'api',
    api: { baseUrl: 'https://api.openai.com/v1', apiKey: '' },
  });
  assert.ok(p2.length > 0, '缺 apiKey 应报错');
  assert.ok(p2[0].includes('apiKey'));
  if (saved != null) process.env.OPENAI_API_KEY = saved;
});

test('validateConfig baseUrl 必须有协议', () => {
  const problems = validateConfig({
    provider: 'api',
    api: { baseUrl: 'api.openai.com/v1', apiKey: 'sk-x' },
  });
  assert.ok(problems.some(p => p.includes('baseUrl')));
});

test('validateConfig local batchSize 越界报错', () => {
  const p1 = validateConfig({ provider: 'local', local: { batchSize: 0 } });
  assert.ok(p1.some(p => p.includes('batchSize')));
  const p2 = validateConfig({ provider: 'local', local: { batchSize: 999 } });
  assert.ok(p2.some(p => p.includes('batchSize')));
  const p3 = validateConfig({ provider: 'local', local: { batchSize: 8 } });
  assert.strictEqual(p3.length, 0);
});

test('embed provider=none 直接返回空向量', async () => {
  const r = await embed(['一段文本', '另一段'], { provider: 'none' });
  assert.strictEqual(r.provider, 'none');
  // 约定：none 返回 null 而不是空数组，调用方据此判断「没有外部向量，走 TF-IDF」
  assert.strictEqual(r.vectors, null);
  assert.strictEqual(r.dim, 0);
});

test('embed 未知 provider 抛错', async () => {
  await assert.rejects(
    () => embed(['x'], { provider: 'nope' }),
    /未知|unknown/i
  );
});

test('embed local 未安装依赖时给出安装提示', async () => {
  // 本机没装 @huggingface/transformers 时应抛带安装命令的错
  await assert.rejects(
    () => embed(['x'], { provider: 'local' }),
    (err) => {
      assert.ok(
        /transformers|npm i/i.test(err.message),
        '错误信息应提示安装命令，实际: ' + err.message
      );
      return true;
    }
  );
});

test('embed api 空文本数组不请求', async () => {
  const r = await embed([], { provider: 'api', api: { apiKey: 'sk-x' } });
  assert.deepStrictEqual(r.vectors, []);
});
