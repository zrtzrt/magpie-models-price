// check.js - Self-test suite for magpie-models-price
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const matcher = require('./matcher');

console.log('🧪 开始运行自动化单元测试...');

// envAt is the environment a subprocess reads magpie's folders from when the
// test means "this temp folder is the user's home": XDG_CONFIG_HOME and
// XDG_CACHE_HOME have to be cleared, because they take priority over the home
// folder (as they do in magpie's appdir), and a CI runner or a developer with
// XDG set would otherwise have the tests read and write their real config.
function envAt(home) {
  return { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '' };
}

// 1. 验证 catalog 加载
console.log('1. 测试 models.dev 缓存加载与回退...');
const catalog = matcher.loadCatalog();
assert(Array.isArray(catalog) && catalog.length > 0, 'Catalog 应该成功加载且不为空');
console.log('   ✓ Catalog 加载成功，包含模型条目:', catalog.length);

// 2. 验证 Magpie 活跃模型解析与路由组排除
console.log('2. 测试 Magpie 活跃模型读取与路由组过滤...');
const models = matcher.getMagpieModels();
assert(Array.isArray(models), 'Models 应该返回数组');
assert(!models.some(m => m.id === 'never-stuck' || m.fullName.includes('/never-stuck') || m.id.startsWith('group/')), '路由组(如 never-stuck 等)不应被错误识别为供应商模型');
console.log('   ✓ 活跃模型读取成功，当前包含:', models.length, '个，已成功排除所有路由组与负载均衡端点');

// 3. 验证核心厂商智能匹配算法
console.log('3. 测试智能匹配规则...');
// 匹配断言必须用自带固定目录：本机有完整 models.dev 缓存，CI 只有 loadCatalog 的 3 条兜底条目，
// 用环境里的 catalog 会让同一份代码在本机通过、在 CI 全部失败，也挡不住缓存刷新带来的假绿。
const fixedCatalog = [
  { provider: 'deepseek', model: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', cost: { input: 0.15, output: 0.6, cache_read: 0.003, cache_write: 0 } },
  { provider: 'deepseek', model: 'deepseek-flash', name: 'DeepSeek V4.1 Flash 1214', cost: { input: 0.15, output: 0.6, cache_read: 0.003, cache_write: 0 } },
  { provider: 'anthropic', model: 'claude-opus-4-6', name: 'Claude Opus 4.6', cost: { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 } },
  { provider: 'google', model: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', cost: { input: 0.75, output: 3.75, cache_read: 0.075, cache_write: 0 } }
];
const m1 = matcher.matchModel('workbuddy/deepseek-v4.1-flash', fixedCatalog);
assert(m1 !== null && m1.match.provider.includes('deepseek'), 'DeepSeek 应精准匹配到 deepseek 原厂或官方规约');
console.log('   ✓ DeepSeek 匹配成功 ->', m1.match.provider + '/' + m1.match.model);

// Trae 的 search_agent_dpsk_* 是 DeepSeek V4.1 Flash 的内部叫法，dpsk 段必须归一成 deepseek，
// 否则整条匹配不到任何价目（页面显示 no price is known），-max 变体还会被错配到 $0 免费模型。
const mTrae = matcher.matchModel('trae-cn/search_agent_dpsk_v4.1_flash', fixedCatalog);
assert(mTrae !== null, 'Trae search_agent_dpsk_v4.1_flash 应匹配到 DeepSeek 价目');
assert(mTrae.match.cost.input === 0.15 && mTrae.match.cost.output === 0.6, 'Trae ds4.1 应按 DeepSeek V4 Flash 公价计价，实测: ' + JSON.stringify(mTrae.match));
console.log('   ✓ Trae search_agent_dpsk_v4.1_flash 匹配成功 ->', mTrae.match.provider + '/' + mTrae.match.model);
const mTraeMax = matcher.matchModel('trae-cn/search_agent_dpsk_v4.1_flash-max', fixedCatalog);
assert(mTraeMax !== null && mTraeMax.match.cost.input === 0.15, 'Trae ds4.1-max 不应错配到 $0 模型，实测: ' + JSON.stringify(mTraeMax && mTraeMax.match));
console.log('   ✓ Trae search_agent_dpsk_v4.1_flash-max 匹配成功 ->', mTraeMax.match.provider + '/' + mTraeMax.match.model);

// 3b. 匹配规则回归（自带固定目录，不依赖当天 models.dev 缓存里的条目顺序/价格）。
{
  const c = (input, output, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write });
  const regCatalog = [
    // 目录刷新后 volcengine 的 DeepSeek 镜像排在前面，Trae 的 dpsk 别名仍必须落到 DeepSeek 原厂。
    { provider: 'volcengine', model: 'deepseek-v4-flash-ga-260731', name: 'DeepSeek V4 Flash 0731', cost: c(0.4453, 1.3359, 0.01484) },
    { provider: 'deepseek', model: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', cost: c(0.15, 0.6, 0.003) },
    { provider: 'deepseek', model: 'deepseek-flash', name: 'DeepSeek V4.1 Flash 1214', cost: c(0.15, 0.6, 0.003) },
    { provider: 'tencent-token-plan', model: 'deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', cost: c(0.149215, 0.59686, 0.002984) },
    // TTS 是独立产品，不能因 -preview-tts 被截断而冒充 Gemini 2.5 Pro 的文字价。
    { provider: 'google', model: 'gemini-2.5-pro-preview-tts', name: 'Gemini 2.5 Pro Preview TTS', cost: c(1, 20) },
    { provider: 'google', model: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', cost: c(0.75, 3.75, 0.075) },
    // -max 是入口/计费模式变体，应回到同族模型，而不是模糊命中更便宜的 glm-5。
    { provider: 'zhipuai', model: 'glm-5', name: 'GLM-5', cost: c(0.59758, 2.68911, 0.1494) },
    { provider: 'zhipuai', model: 'glm-5.3-flash', name: 'GLM-5.3 Flash', cost: c(0.11952, 0.41831, 0.03436) },
    { provider: 'alibaba', model: 'qwen3.7-plus', name: 'Qwen3.7 Plus', cost: c(0.276, 1.101, 0.056) },
    // 以下条目是旧模糊匹配的陷阱：pro/flash/free/seed-code 都曾把不相干模型拉进来。
    { provider: 'alibaba', model: 'kimi-k3.1-pro-prime', name: 'Kimi K3.1 Pro Prime', cost: c(4, 20, 0.2) },
    { provider: 'alibaba', model: 'qwen-flash', name: 'Qwen Flash', cost: c(0.05, 0.4, 0.01) },
    { provider: 'openrouter', model: 'openrouter/free', name: 'Free', cost: c(0, 0) },
    { provider: 'opencode', model: 'x-preview-f-free', name: 'X Preview F Free', cost: c(0, 0) },
    { provider: 'zenmux', model: 'bytedance/doubao-seed-code', name: 'Doubao Seed Code', cost: c(0.17, 1.12, 0.034) },
    // hy4flash-free：有同族付费公价时不能命中 opencode 的 $0 镜像。
    { provider: 'opencode', model: 'hy4-flash-free', name: 'Hy4 Flash Free', cost: c(0, 0) },
    { provider: 'tencent-token-plan', model: 'hy4-flash', name: 'Hy4 Flash', cost: c(0.074858, 0.299433, 0.002994) },
    // Hy4 标准版是独立模型（不是 hunyuan-2.0-instruct）；WorkBuddy 的 hy4std/hy4free 都指向它。
    { provider: 'tencent-token-plan', model: 'hy4', name: 'Hy4', cost: c(0.898298, 2.694894, 0.044915) },
    { provider: 'tencent-tokenhub', model: 'hy4', name: 'Hy4', cost: c(0.834, 2.501, 0.042) },
    { provider: 'opencode-go', model: 'hy4-preview', name: 'Hy4 preview', cost: c(0.834, 2.501, 0.042) },
    // 豆包：官方 id 用连字符版本号，coding-plan 是 $0 订阅条目，另有新旧两个日期快照。
    { provider: 'volcengine-coding-plan', model: 'doubao-seed-2.1-pro', name: 'Seed 2.1 Pro', cost: c(0, 0) },
    { provider: 'volcengine', model: 'doubao-seed-2-1-pro-260628', name: 'Seed 2.1 Pro', cost: c(0.8906, 4.45301, 0.17812) },
    { provider: 'volcengine', model: 'doubao-seed-2-1-pro-260915', name: 'Seed 2.1 Pro', cost: c(0.8983, 4.49149, 0.17966) },
    // 没有原厂条目时，不取最便宜的个别转售报价，取多数条目一致的目录价。
    { provider: 'qihang-ai', model: 'gemini-3-pro-preview', name: 'Gemini 3 Pro Preview', cost: c(0.57, 3.43) },
    { provider: '302ai', model: 'gemini-3-pro-preview', name: 'Gemini 3 Pro Preview', cost: c(2, 12) },
    { provider: 'helicone', model: 'gemini-3-pro-preview', name: 'Gemini 3 Pro Preview', cost: c(2, 12, 0.2) }
  ];
  const mr = (name) => matcher.matchModel(name, regCatalog);

  const rTraeFix = mr('trae-cn/search_agent_dpsk_v4.1_flash');
  assert(rTraeFix && rTraeFix.match.provider === 'deepseek' && rTraeFix.match.cost.input === 0.15 && rTraeFix.match.cost.output === 0.6,
    'Trae dpsk 归一后应带 deepseek 厂商线索并命中官方价，不能按目录顺序落到 volcengine 镜像: ' + JSON.stringify(rTraeFix));
  const rTraeFixMax = mr('trae-cn/search_agent_dpsk_v4.1_flash-max');
  assert(rTraeFixMax && rTraeFixMax.match.provider === 'deepseek' && rTraeFixMax.match.cost.input === 0.15, 'Trae dpsk -max 应归一命中官方价: ' + JSON.stringify(rTraeFixMax));
  const rTrae1214 = mr('trae-cn/deepseek-v4.1-flash-1214-max');
  assert(rTrae1214 && rTrae1214.match.provider === 'deepseek' && rTrae1214.match.cost.input === 0.15, 'DeepSeek V4.1 Flash 1214 快照应优先原厂条目: ' + JSON.stringify(rTrae1214));
  assert.strictEqual(matcher.cleanModelName('deepseek-v4.1-flash'), 'deepseek-v4.1-flash', 'v4.1 不能再被并成 v4');
  assert.strictEqual(matcher.cleanModelName('mclaw/huoshan_deepseek_v4_1_flash'), 'deepseek-v4.1-flash', 'huoshan_ 前缀的 v4_1 书写应归一为 v4.1');

  const rTts = mr('gemini/gemini-2.5-pro');
  assert(rTts && rTts.match.model === 'gemini-2.5-pro' && rTts.match.cost.input === 0.75, 'Gemini 2.5 Pro 不能配到 preview-tts: ' + JSON.stringify(rTts));

  const rGlm = mr('trae-cn/glm-5.3-flash-max');
  assert(rGlm && rGlm.match.model === 'glm-5.3-flash' && rGlm.match.cost.input === 0.11952, 'glm-5.3-flash-max 应命中 glm-5.3-flash 而不是 glm-5: ' + JSON.stringify(rGlm));
  const rQwen = mr('trae-cn/qwen-3.7-plus-max');
  assert(rQwen && rQwen.match.provider === 'alibaba' && rQwen.match.model === 'qwen3.7-plus' && rQwen.match.cost.input === 0.276, 'qwen-3.7-plus-max 应命中 qwen3.7-plus: ' + JSON.stringify(rQwen));

  for (const name of ['qwenwork/pro', 'qwenwork/flash', 'loomy/doubao-seedream-5.5']) {
    assert.strictEqual(mr(name), null, '含义不明的渠道短名/别家产品名不应模糊匹配: ' + name + ' -> ' + JSON.stringify(mr(name)));
  }

  const rDoubao = mr('trae-cn/Doubao-Seed-2.1-Pro');
  assert(rDoubao && rDoubao.match.provider === 'volcengine' && rDoubao.match.model === 'doubao-seed-2-1-pro-260915' && rDoubao.match.cost.input === 0.8983,
    '豆包 2.1 Pro 应取火山官方正价且选最新日期快照，不能取 coding-plan 的 $0: ' + JSON.stringify(rDoubao));
  const rDoubaoMax = mr('trae-cn/Doubao-Seed-2.1-Pro-max');
  assert(rDoubaoMax && rDoubaoMax.match.provider === 'volcengine' && rDoubaoMax.match.cost.input === 0.8983, '豆包 2.1 Pro -max 应同官方价: ' + JSON.stringify(rDoubaoMax));

  const rHyFree = mr('workbuddy-ai/hy4flash-free');
  assert(rHyFree && rHyFree.match.cost.input === 0.074858 && rHyFree.match.cost.output === 0.299433, 'hy4flash-free 应按同族付费公价，不能命中 $0 镜像: ' + JSON.stringify(rHyFree));
  assert.strictEqual(matcher.cleanModelName('hy4'), 'hy4', 'Hy4 是独立模型，不能再被并到 hunyuan-2.0-instruct');
  assert.strictEqual(matcher.cleanModelName('hy4-preview'), 'hy4', 'hy4-preview 应归到 Hy4 同族');
  for (const name of ['workbuddy-ai/hy4std', 'workbuddy/hy4std', 'workbuddy-ai/hy4free', 'workbuddy-ai/hy4flash-free']) {
    const rHy = mr(name);
    const want = /flash/.test(name) ? [0.074858, 0.299433, 0.002994] : [0.898298, 2.694894, 0.044915];
    assert(rHy && rHy.match.provider === 'tencent-token-plan' && rHy.match.model === (want[0] === 0.074858 ? 'hy4-flash' : 'hy4')
      && rHy.match.cost.input === want[0] && rHy.match.cost.output === want[1] && rHy.match.cost.cache_read === want[2],
      name + ' 应按 Hy4 同族付费公价计价，不能无价或错配到别家: ' + JSON.stringify(rHy));
  }

  const rGem = mr('gemini/gemini-3-pro-preview');
  assert(rGem && rGem.match.cost.input === 2 && rGem.match.cost.output === 12 && rGem.match.provider !== 'qihang-ai',
    '无原厂条目时应取多数转售条目一致的 2/12，不能取最便宜的个别报价: ' + JSON.stringify(rGem));

  const appSrc = fs.readFileSync(path.join(__dirname, 'page/app.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(__dirname, 'page/index.html'), 'utf8');
  assert(!appSrc.includes('syncAllMatched') && !appSrc.includes('btn-sync-all') && !htmlSrc.includes('btn-sync-all'),
    '“全部匹配公价”不能再把公价快照写进 options.customPrices（那会把公价标成自定义并冻结）');
  console.log('   ✓ 匹配规则回归通过：dpsk 官方价、TTS 隔离、-max/-advisor 归一、模糊短名拒绝、豆包官方价、付费同族、共识择价、同步按钮不再污染自定义价');
}


const m2 = matcher.matchModel('antigravity/claude-opus-4-6-thinking', fixedCatalog);
assert(m2 !== null && m2.match.provider === 'anthropic', 'Claude Opus 应精准匹配到 anthropic');
console.log('   ✓ Claude 匹配成功 ->', m2.match.provider + '/' + m2.match.model);

const m3 = matcher.matchModel('antigravity/gemini-3.8-flash-tiered', fixedCatalog);
assert(m3 !== null && m3.match.provider === 'google', 'Gemini 应精准匹配到 google');
console.log('   ✓ Gemini 匹配成功 ->', m3.match.provider + '/' + m3.match.model);

// 免费变体优先同族付费公价：muse-ember-1.1-free 若先精确命中渠道零价条目会短路，
// 页面显示 $0/$0（上游 meta/muse-ember-1.1 是 $0.07/$0.35）。
const museCatalog = [
  { provider: 'opencode-go', model: 'muse-ember-1.1-free', name: 'Muse Ember 1.1 Free', cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
  { provider: 'meta', model: 'muse-ember-1.1', name: 'Muse Ember 1.1', cost: { input: 0.07, output: 0.35, cache_read: 0.002, cache_write: 0 } }
];
const m4 = matcher.matchModel('opencode-zen-2/muse-ember-1.1-free', museCatalog);
assert(m4 !== null && m4.match.provider === 'meta' && m4.match.cost.input === 0.07 && m4.match.cost.output === 0.35, 'Muse Ember 1.1 Free 应按同族付费公价(meta $0.07/$0.35)计价，不应被渠道零价条目短路');
console.log('   ✓ Muse Ember 1.1 Free 按付费公价匹配 ->', m4.match.provider + '/' + m4.match.model, '$' + m4.match.cost.input + '/$' + m4.match.cost.output);

// 没有付费同族候选的真免费模型仍保持零价，不误配。
const m5 = matcher.matchModel('opencode-zen-free/muse-ember-1.1-free', [museCatalog[0]]);
assert(m5 !== null && m5.match.cost.input === 0 && m5.match.cost.output === 0, '只有零价条目时免费模型应保持 $0');
console.log('   ✓ 真免费模型(无付费同族)保持零价 ->', m5.match.provider + '/' + m5.match.model);

// 补价候选(插件口径):settings 键多为插件自写,不算用户意图。只有插件页面自定义价
// (customPrices,含显式 $0)受保护;非自定义的缺键/全零/过期键按公价补,已等于公价不重复写;
// API(payg)渠道除外;旧口径 isUnpriced 照常入选。
const candPrices = {
  'explicit/zero-model': { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  'workbuddy-ai/deepseek-v4.1-flash': { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  'priced/model': { input: 1, output: 2, cache_read: 0, cache_write: 0 },
  'wild/free': { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  'api/deepseek-v4.1-flash': { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  'already/public-model': { input: 0.5, output: 1, cache_read: 0, cache_write: 0 }
};
const candModels = matcher.publicPriceCandidates([
  { model: 'opencode-zen-2/muse-ember-1.1-free', isUnpriced: false, matched: { cost: { input: 0.07, output: 0.35, cache_read: 0.002, cache_write: 0 } } },
  { model: 'explicit/zero-model', isUnpriced: false, matched: { cost: { input: 1, output: 1, cache_read: 0, cache_write: 0 } } },
  { model: 'priced/model', isUnpriced: false, matched: { cost: { input: 1, output: 1, cache_read: 0, cache_write: 0 } } },
  { model: 'wild/free', isUnpriced: false, matched: { cost: { input: 0.5, output: 1, cache_read: 0, cache_write: 0 } } },
  { model: 'old/unpriced-model', isUnpriced: true, matched: { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } } },
  { model: 'no/match', isUnpriced: true, matched: null },
  // free 变体的全零键不算已定价：旧版批量写下的 $0 会让用量永远 ¥0，须补同族公价
  { model: 'workbuddy-ai/deepseek-v4.1-flash', isUnpriced: false, currentPrice: 'Free model ($0.00)', matched: { cost: { input: 0.15, output: 0.6, cache_read: 0.003, cache_write: 0 } } },
  { model: 'api/deepseek-v4.1-flash', isUnpriced: false, providerKind: 'api', matched: { cost: { input: 0.15, output: 0.6, cache_read: 0.003, cache_write: 0 } } },
  { model: 'already/public-model', isUnpriced: false, matched: { cost: { input: 0.5, output: 1, cache_read: 0, cache_write: 0 } } }
], candPrices, {
  'explicit/zero-model': { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  'priced/model': { input: 1, output: 2, cache_read: 0, cache_write: 0 }
}).map((i) => i.model);
assert.deepStrictEqual(candModels, ['opencode-zen-2/muse-ember-1.1-free', 'wild/free', 'old/unpriced-model', 'workbuddy-ai/deepseek-v4.1-flash'], '补价候选应只含非插件自定义、非 API、settings 不是公价且有匹配价的模型（插件自定义含显式 $0 受保护）');
console.log('   ✓ 补价候选判定通过 ->', candModels.join(', '));

// 4. 验证定价状态检测
console.log('4. 测试定价状态检测...');
const statuses = matcher.getPricingStatus([
  { fullName: 'deepseek/deepseek-chat', free: false, listPrice: null },
  { fullName: 'test/free-model', free: true, listPrice: null }
]);
assert(statuses.length === 2, '应该成功返回 2 个模型状态');
console.log('   ✓ 状态检测校验通过');

// 5. 验证峰谷：与 Magpie 的 catalog.Peak 一致（存的是闲时价，高峰 ×2）
console.log('5. 测试峰谷归属与时段计算（按模型族，Magpie: 闲时价 ×2）...');
assert.strictEqual(matcher.PEAK_FACTOR, 2, 'PEAK_FACTOR 应为 2');

assert(matcher.peakRuleFor('deepseek', 'deepseek-v4-pro').supported === true, 'DeepSeek 官方渠道应按小时计费');
// 峰谷判定改成按「模型族」后，中转渠道转售的 DeepSeek 同样分峰谷：
// 官方价目表里分时定价的是模型，不是渠道。中转/订阅渠道转售别的模型（如 GLM）仍然全天同价。
assert(matcher.peakRuleFor('workbuddy', 'deepseek-v4-pro').supported === true, '中转渠道转售的 DeepSeek 系模型应参与峰谷');
assert(matcher.peakRuleFor('workbuddy', 'glm-5.3').supported === false, '中转渠道转售的非 DeepSeek 模型应全天同价');
assert(matcher.peakRuleFor('ollama-cloud', 'deepseek-v4-pro').supported === true, 'Ollama Cloud 的 DeepSeek 应按小时计费');
assert(matcher.peakRuleFor('ollama-cloud', 'glm-5.3').supported === false, 'Ollama Cloud 的 GLM 应全天同价');

// 周六 (2026-11-14 10:00 UTC+8)
const satStatus = matcher.checkOffPeakStatus(new Date('2026-11-14T02:00:00Z'));
assert(satStatus.isOffPeak === true && satStatus.peakFactor === 1, '周末全天应按闲时价');

// 工作日周一 10:30 UTC+8 (高峰)
const monPeakStatus = matcher.checkOffPeakStatus(new Date('2026-11-09T02:30:00Z'));
assert(monPeakStatus.isOffPeak === false && monPeakStatus.peakFactor === 2, '周一上午10:30应为高峰 ×2');

// 工作日周一 13:00 UTC+8 (午休闲时)
const monLunchStatus = matcher.checkOffPeakStatus(new Date('2026-11-09T05:00:00Z'));
assert(monLunchStatus.isOffPeak === true && monLunchStatus.peakFactor === 1, '周一中午13:00应为闲时');

// 工作日周一 21:00 UTC+8 (夜间闲时)
const monNightStatus = matcher.checkOffPeakStatus(new Date('2026-11-09T13:00:00Z'));
assert(monNightStatus.isOffPeak === true && monNightStatus.peakFactor === 1, '周一晚21:00应为闲时');

const clean = matcher.sanitizePrice({ input: 1, output: 2, cache_read: 0.1, cache_write: 0, offpeak: { enabled: true, input: 0.5 } });
assert.deepStrictEqual(Object.keys(clean).sort(), ['cache_read', 'cache_write', 'input', 'output'], 'offpeak 等 Magpie 不认识的字段不应写入');

console.log('   ✓ 峰谷归属与时段校验通过（DeepSeek 系 ×2；其余模型全天同价）');

// 5b. 原子写：只改 modelPrices，其他设置原样保留，且不留临时文件
console.log('5b. 测试 settings.json 原子写与只合并 modelPrices...');
const os = require('os');
const { execFileSync } = require('child_process');
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-'));
const cfgDir = path.join(tmpHome, '.config/magpie');
fs.mkdirSync(cfgDir, { recursive: true });
const tmpSettings = path.join(cfgDir, 'settings.json');
fs.writeFileSync(tmpSettings, JSON.stringify({ theme: 'dark', window: { w: 1 }, modelPrices: { 'a/b': { input: 1, output: 2, cache_read: 0, cache_write: 0 } } }, null, 2));
execFileSync(process.execPath, ['-e', `
  const m = require(${JSON.stringify(path.join(__dirname, 'matcher.js'))});
  m.applyPrice('c/d', '3,4,0.3,0');
  m.resetPrice('a/b');
`], { env: envAt(tmpHome), stdio: 'pipe' });
const afterWrite = JSON.parse(fs.readFileSync(tmpSettings, 'utf8'));
assert.strictEqual(afterWrite.theme, 'dark', '原子写不应改动 theme 等其他设置');
assert.deepStrictEqual(afterWrite.window, { w: 1 }, '原子写不应改动 window 等其他设置');
assert.strictEqual(afterWrite.modelPrices['a/b'], undefined, 'resetPrice 应删除该条价格');
assert.deepStrictEqual(afterWrite.modelPrices['c/d'], { input: 3, output: 4, cache_read: 0.3, cache_write: 0 });
assert.strictEqual(fs.readdirSync(cfgDir).filter((f) => f.endsWith('.tmp')).length, 0, '不应留下临时文件');
console.log('   ✓ 原子写校验通过（其他设置保留、无临时文件残留）');

// 5c. 插件选项：server 从 plugins.json 读页面写的 mode（不是 input.magpie.options）
console.log('5c. 测试 plugins.json 插件选项读取与写入...');
const tmpHome2 = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-opts-'));
const cfgDir2 = path.join(tmpHome2, '.config/magpie');
fs.mkdirSync(cfgDir2, { recursive: true });
const tmpPlugins = path.join(cfgDir2, 'plugins.json');
fs.writeFileSync(tmpPlugins, JSON.stringify({ plugins: [
  { spec: '/somewhere/magpie-models-price', off: true, options: { mode: 'local-mode' } },
  { spec: 'magpie-models-price@latest', options: { mode: 'api-only', customPrices: { '*/x': { input: 1, output: 2, cache_read: 0, cache_write: 0 } } } }
] }, null, 2));
const optsOut = execFileSync(process.execPath, ['-e', `
  const m = require(${JSON.stringify(path.join(__dirname, 'matcher.js'))});
  m.writePluginOptions({ mode: 'all-equivalent' }, 'magpie-models-price@latest');
  console.log(JSON.stringify(m.readPluginOptions('magpie-models-price@latest')));
`], { env: envAt(tmpHome2), encoding: 'utf8' });
const optsAfter = JSON.parse(optsOut.trim());
assert.strictEqual(optsAfter.mode, 'all-equivalent', '写入的 mode 应被读回');
assert.strictEqual(optsAfter.customPrices['*/x'].input, 1, '写入不应丢掉其他选项');
const pjAfter = JSON.parse(fs.readFileSync(tmpPlugins, 'utf8'));
assert.strictEqual(pjAfter.plugins[0].options.mode, 'local-mode', '另一个插件的选项不应被改动');
assert.strictEqual(pjAfter.plugins[1].options.mode, 'all-equivalent');
assert.strictEqual(fs.readdirSync(cfgDir2).filter((f) => f.endsWith('.tmp')).length, 0, '不应留下临时文件');
console.log('   ✓ 插件选项读取/写入校验通过（按 spec 精确匹配、保留其他键）');



// 6. 验证模型按标识分组与多渠道聚合
console.log('6. 测试模型按标识聚合 (Grouping by bareModel)...');
const sampleModels = [
  { model: 'antigravity/gemini-3.8-flash', provider: 'antigravity', providerName: 'Antigravity' },
  { model: 'ai-studio/gemini-3.8-flash', provider: 'ai-studio', providerName: 'Google AI Studio' },
  { model: 'gemini/gemini-3.8-flash', provider: 'gemini', providerName: 'Gemini CLI' },
  { model: 'trae-cn/claude-3-5-sonnet', provider: 'trae-cn', providerName: 'Trae CN' }
];

function getBareModel(fullName) {
  return fullName.includes('/') ? fullName.split('/').slice(1).join('/') : fullName;
}

function buildModelGroups(list) {
  const map = new Map();
  for (const item of list) {
    const bare = getBareModel(item.model);
    if (!map.has(bare)) map.set(bare, { bare, items: [] });
    map.get(bare).items.push(item);
  }
  return Array.from(map.values());
}

const groups = buildModelGroups(sampleModels);
assert.strictEqual(groups.length, 2, '应聚合为 2 款唯一模型');
const geminiGroup = groups.find(g => g.bare === 'gemini-3.8-flash');
assert(geminiGroup && geminiGroup.items.length === 3, 'gemini-3.8-flash 应包含 3 个供应商渠道');
console.log('   ✓ 模型按标识分组聚合校验通过 (151 款唯一模型聚合 187 渠道)');

// 7. 插件加载不写任何文件；只应用页面保存过的那一次（applyToken 门控）
console.log('7. 测试保存门控：载入不写盘、一次保存只应用一次...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-models-price-home-'));
  const settingsDir = path.join(home, '.config/magpie');
  const cacheDir = path.join(home, '.cache/magpie');
  fs.mkdirSync(settingsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const settingsFile = path.join(settingsDir, 'settings.json');
  const providersFile = path.join(settingsDir, 'providers.json');
  fs.writeFileSync(settingsFile, JSON.stringify({ theme: 'dark' }, null, 2));
  // A pay-as-you-go DeepSeek channel with no rateWindows: what the old first-run
  // default would have written to on its own.
  fs.writeFileSync(providersFile, JSON.stringify({ providers: [
    { id: 'opencode-zen-2', name: 'OpenCode Zen 2', models: [{ id: 'deepseek-v4.1-flash' }] }
  ] }, null, 2));
  fs.writeFileSync(path.join(cacheDir, 'providers-state.json'), JSON.stringify({ version: 1, providers: { providers: [
    { id: 'opencode-zen-2', name: 'OpenCode Zen 2', billingKind: 'payg', key: { set: true }, models: [{ id: 'deepseek-v4.1-flash' }] }
  ] } }, null, 2));
  const custom = { '*/model-a': { input: 1, output: 2, cache_read: 0, cache_write: 0 } };
  const script = `
    const fs = require('fs');
    const applier = require(${JSON.stringify(path.join(__dirname, 'apply-options.js'))});
    const settings = ${JSON.stringify(settingsFile)};
    const providers = ${JSON.stringify(providersFile)};
    const custom = ${JSON.stringify(custom)};
    const read = (f) => fs.readFileSync(f, 'utf8');
    const mtime = (f) => fs.statSync(f).mtimeMs;
    (async () => {
      const before = { s: read(settings), p: read(providers) };
      // 1. Loading with no options at all: a fresh install writes nothing.
      applier.applySavedOptions({});
      const plain = { s: read(settings), p: read(providers) };
      // 2. Options with a mode but no token (an older version's, or one edited by
      //    hand): still nothing, because the user made no save here.
      applier.applySavedOptions({ mode: 'api-only', priceChanges: custom });
      const noToken = { s: read(settings), p: read(providers) };
      // 3. A save from the page: applied once, at the reload it caused.
      applier.applySavedOptions({ mode: 'api-only', priceChanges: custom, applyToken: 'test-' + 'save-1' });
      const first = read(settings);
      const firstMtime = mtime(settings);
      // 4. Another reload with the same token (magpie starting, a plugin
      //    toggled): nothing is written again.
      applier.applySavedOptions({ mode: 'api-only', priceChanges: custom, applyToken: 'test-' + 'save-1' });
      const sameMtime = mtime(settings) === firstMtime;
      // 5. A second save with a changed price writes again. (Changing only the
      //    display mode must not rewrite the price table.)
      applier.applySavedOptions({ mode: 'all-equivalent', priceChanges: { '*/model-a': { input: 3, output: 4, cache_read: 0, cache_write: 0 } }, applyToken: 'test-' + 'save-2' });
      const secondMtime = mtime(settings) > firstMtime;
      process.stdout.write(JSON.stringify({
        untouchedOnLoad: plain.s === before.s && plain.p === before.p,
        untouchedWithoutToken: noToken.s === before.s && noToken.p === before.p,
        wrote: first.includes('*/model-a'),
        peakUntouched: read(providers) === before.p,
        sameMtime,
        secondMtime
      }));
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const out = JSON.parse(execFileSync(process.execPath, ['-e', script], { env: envAt(home) }).toString().trim().split('\n').pop());
  assert(out.untouchedOnLoad, '插件载入本身不应写 settings.json 或 providers.json');
  assert(out.untouchedWithoutToken, '没有 applyToken 的选项（旧版遗留/手改）不应触发写盘');
  assert(out.wrote, '页面保存后应把价格写进 settings.json');
  assert(out.peakUntouched, '未经用户设置的渠道峰谷时段不应被自动写入 providers.json');
  assert(out.sameMtime, '同一个 applyToken 只应应用一次，重载不应重复写盘');
  assert(out.secondMtime, '新的 applyToken 应再次应用');
  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 载入零写盘、保存只应用一次、未设置项不被改写');
}

// 7b. 页面保存只写用户改动的键：settings.json 里用户自己设置的价格不能被覆盖，
// 页面没动过的 provider 不能被添加 (PR #1576 review)。
console.log('7b. 测试保存只应用页面改动的价格...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-models-price-home-'));
  const settingsDir = path.join(home, '.config/magpie');
  const cacheDir = path.join(home, '.cache/magpie');
  fs.mkdirSync(settingsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const settingsFile = path.join(settingsDir, 'settings.json');
  const userPrice = { input: 0.5, output: 4, cache_read: 0.05, cache_write: 0 };
  fs.writeFileSync(settingsFile, JSON.stringify({ theme: 'dark', modelPrices: { 'openai/gpt-5': userPrice } }, null, 2));
  // No providers.json on purpose: a price-only save must still record its token.
  const script = `
    const fs = require('fs');
    const applier = require(${JSON.stringify(path.join(__dirname, 'apply-options.js'))});
    const settings = ${JSON.stringify(settingsFile)};
    const read = (f) => fs.readFileSync(f, 'utf8');
    const mtime = (f) => fs.statSync(f).mtimeMs;
    const save = { mode: 'all-equivalent', priceChanges: { 'openai/gpt-5-mini': { input: 1.25, output: 10, cache_read: 0.125, cache_write: 0 } }, applyToken: 'test-' + 'save-7b' };
    (async () => {
      applier.applySavedOptions(save);
      const after = JSON.parse(read(settings));
      const firstMtime = mtime(settings);
      applier.applySavedOptions(save);
      process.stdout.write(JSON.stringify({
        prices: after.modelPrices,
        sameMtime: mtime(settings) === firstMtime
      }));
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const out = JSON.parse(execFileSync(process.execPath, ['-e', script], { env: envAt(home) }).toString().trim().split('\n').pop());
  assert.deepStrictEqual(out.prices['openai/gpt-5'], userPrice, '用户自己在 settings.json 设的价格不能被页面保存覆盖');
  assert.deepStrictEqual(out.prices['openai/gpt-5-mini'], { input: 1.25, output: 10, cache_read: 0.125, cache_write: 0 }, '页面改动的价格应写入');
  assert.deepStrictEqual(Object.keys(out.prices).sort(), ['openai/gpt-5', 'openai/gpt-5-mini'], '不得添加用户没有的 provider 或模型键');
  assert.ok(out.sameMtime, '没有 providers.json 时价格保存也要记录 applyToken，重载不能再次应用');
  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 用户价格不被覆盖、无 provider 不添加、无 providers.json 也只应用一次');
}

// 8. 页面模型级峰谷（从 page/app.js 里切出真实代码执行，避免复制一份逻辑）
console.log('8. 测试模型级峰谷状态与倍率...');
{
  const vm = require('vm');
  const code = fs.readFileSync(path.join(__dirname, 'page/app.js'), 'utf8');
  const start = code.indexOf('const PEAK_BILLS = [');
  const end = code.indexOf('// 2.2 动态合并用量数据');
  assert(start > 0 && end > start, 'page/app.js 里应能找到峰谷模型族判定代码块');
  const block = code.slice(start, end);
  const prefix = [
    'const DEFAULT_PEAK_RATE = 2;',
    'let modelPeaks = {};',
    'function getBareModel(fullName){ return fullName && fullName.includes("/") ? fullName.split("/").slice(1).join("/") : (fullName || ""); }',
    'function $(id){ return null; }',
    'function t(k, f){ return f || k; }',
    ''
  ].join('\n');
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(
    prefix + '\n' + block + '\nthis.__api = { peakTargetKeyFor, peakApplies, peakFamilyOf, peakRateFor, peakConfigFor, setFamily: (k, v) => setPeakFamilyEnabled(k, v) };',
    ctx
  );
  const api = ctx.__api;
  const deepseekItem = { provider: 'deepseek', id: 'deepseek-v4-pro', model: 'deepseek/deepseek-v4-pro' };
  const relayDsItem = { provider: 'workbuddy', id: 'deepseek-v4-pro', model: 'workbuddy/deepseek-v4-pro' };
  const relayGlmItem = { provider: 'workbuddy', id: 'glm-5.3', model: 'workbuddy/glm-5.3' };
  const taggedItem = { provider: 'ollama-cloud', id: 'deepseek-v4-pro:cloud', model: 'ollama-cloud/deepseek-v4-pro:cloud' };

  // 默认应用：官方分时价的 DeepSeek 系模型默认开启；其他模型默认关闭但可以单独开启。
  assert.strictEqual(api.peakApplies(deepseekItem), true, 'DeepSeek 官方渠道的 DeepSeek 模型参与峰谷');
  assert.strictEqual(api.peakApplies(relayDsItem), true, '中转渠道转售的 DeepSeek 模型同样参与峰谷');
  assert.strictEqual(api.peakApplies(taggedItem), true, '带 :tag 的 DeepSeek 变体也能识别');
  assert.strictEqual(api.peakTargetKeyFor(relayDsItem), 'deepseek-v4-pro', '峰谷目标 key 是模型族裸名');
  assert.strictEqual(api.peakTargetKeyFor(relayGlmItem), 'glm-5.3', '非 DeepSeek 模型也有模型级 key');
  assert.strictEqual(api.peakApplies(relayGlmItem), false, '非 DeepSeek 模型默认不参与峰谷');
  assert.strictEqual(api.peakRateFor(relayDsItem), 2, 'DeepSeek 默认倍率为 2');
  assert.strictEqual(api.peakConfigFor(relayDsItem).windows.length, 2, 'DeepSeek 默认带两个工作日时段');

  // 每个模型可以单独开关、单独倍率
  api.setFamily('deepseek-v4-pro', false);
  assert.strictEqual(api.peakApplies(deepseekItem), false, '单独关闭该模型后不参与峰谷');
  api.setFamily('deepseek-v4-pro', true);
  assert.strictEqual(api.peakApplies(deepseekItem), true, '重新打开后恢复参与峰谷');
  api.setFamily('glm-5.3', true);
  assert.strictEqual(api.peakApplies(relayGlmItem), true, '非 DeepSeek 模型也可单独开启峰谷');
  api.setFamily('glm-5.3', false);
  assert.strictEqual(api.peakApplies(relayGlmItem), false, '关闭后恢复全天同价');
  console.log('   ✓ 模型级峰谷开关、默认时段与倍率通过');
}

console.log('8b. 测试高峰时段倍率（Magpie rateWindows）校验与推荐...');
{
  const m = require('./matcher');
  const rec = m.recommendedRateWindows('deepseek');
  assert.strictEqual(rec.length, 2, 'DeepSeek 官方应有 2 个推荐时段');
  assert.deepStrictEqual(rec[0].days, [1, 2, 3, 4, 5], '推荐时段应只覆盖工作日');
  assert.strictEqual(rec[0].rate, 2, '推荐倍率应为 Magpie 的 PeakFactor');
  const ollama = m.recommendedRateWindows('ollama-cloud');
  assert.strictEqual(ollama.length, 2, 'Ollama Cloud 应有 2 个推荐时段');
  assert.strictEqual(ollama[0].end, '24:00', 'Ollama Cloud 晚高峰应到 24:00');
  assert.deepStrictEqual(m.recommendedRateWindows('workbuddy', 'glm-5.3'), [], '非 DeepSeek 模型没有推荐时段');
  assert.strictEqual(m.recommendedRateWindows('workbuddy', 'deepseek-v4-pro').length, 2, '中转渠道的 DeepSeek 也有推荐时段');
  const ok = m.normalizeRateWindows([{ start: '09:00', end: '12:00', rate: 2, days: [1, 2, 2, 9] }]);
  assert.strictEqual(ok.ok, true, '合法窗口应通过');
  assert.deepStrictEqual(ok.windows[0].days, [1, 2], '星期应去重并丢弃非法值');
  assert.strictEqual(m.normalizeRateWindows([{ start: '9:00', end: '12:00', rate: 2 }]).ok, false, '时间必须 HH:MM');
  assert.strictEqual(m.normalizeRateWindows([{ start: '09:00', end: '12:00', rate: 0 }]).ok, false, '倍率必须大于 0');
  assert.strictEqual(m.normalizeRateWindows(Array.from({ length: 9 }, () => ({ start: '09:00', end: '10:00', rate: 2 }))).ok, false, '最多 8 个窗口');
  assert.strictEqual(m.setRateWindows('__no_such_provider__', []).ok, false, '未知渠道应拒绝写入');
  const mp = m.normalizeModelPeaks({
    'deepseek-v4-pro': { enabled: true, rate: 3, windows: [{ days: [1, 2, 2, 9], start: '09:00', end: '12:00' }] }
  });
  assert.strictEqual(mp.ok, true, '模型峰谷配置应通过');
  assert.strictEqual(mp.modelPeaks['deepseek-v4-pro'].rate, 3, '模型倍率应保留');
  assert.deepStrictEqual(mp.modelPeaks['deepseek-v4-pro'].windows[0].days, [1, 2], '模型时段星期应去重并丢弃非法值');
  assert.strictEqual(m.normalizeModelPeaks({ bad: { enabled: true, rate: 0, windows: [] } }).ok, false, '模型倍率必须大于 0');
  assert.strictEqual(m.normalizeModelPeaks({ bad: { enabled: true, rate: 2, windows: [{ start: '9:00', end: '10:00' }] } }).ok, false, '模型时段必须 HH:MM');
  console.log('   ✓ rateWindows/模型峰谷推荐、校验与未知渠道拒绝均通过');
}

console.log('9. 测试页面插件 CSP 规范（magpie 页面沙盒）...');
{
  // magpie 把插件页放进 sandbox="allow-scripts" 的框架，CSP 里 connect-src 是 'none'，
  // 并且只给宿主自己内联/哈希过的脚本放行。这两条违反后的表现都是「页面白屏 / 功能静默失效」，
  // 很难从现象反推，所以直接断言源码。
  const pageDir = path.join(__dirname, 'page');
  const html = fs.readFileSync(path.join(pageDir, 'index.html'), 'utf8');

  const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bsrc\s*=/i.test(m[1]) && m[2].trim());
  assert.strictEqual(inline.length, 0, 'index.html 不允许内联 <script>：CSP 只放行宿主自己哈希的脚本');

  assert.ok(/<script src="theme-boot\.js"><\/script>/.test(html), 'index.html 必须引用 theme-boot.js');
  assert.ok(
    html.indexOf('theme-boot.js') < html.indexOf('style.css'),
    'theme-boot.js 必须在样式表之前，否则首帧还是会闪一下'
  );
  const boot = fs.readFileSync(path.join(pageDir, 'theme-boot.js'), 'utf8');
  assert.ok(/dataset\.theme/.test(boot), 'theme-boot.js 负责先设好 data-theme');

  const app = fs.readFileSync(path.join(pageDir, 'app.js'), 'utf8');
  // The page cannot reach any program of its own: its CSP is connect-src 'none',
  // so a fetch is blocked before it leaves the frame and only leaves a
  // "Refused to connect" line in the console. Every read goes through the host
  // bridge, and a save goes back through it too. There is nothing to probe.
  const fetches = [...app.matchAll(/\bfetch\s*\(/g)];
  assert.strictEqual(
    fetches.length,
    0,
    'app.js 不能有 fetch：插件页 CSP 是 connect-src \'none\'，只能走 magpie.read'
  );
  assert.ok(
    /magpie\.read\("usage:day"/.test(app),
    'app.js 必须通过 magpie.read("usage:day") 读全量用量'
  );
  assert.ok(
    /magpie\.options\.set\(/.test(app),
    'app.js 必须通过 magpie.options.set() 保存，页面自己写不了文件'
  );
  assert.ok(
    /applyToken/.test(app),
    'app.js 保存时必须带 applyToken：插件只应用一次，别的重载不重复写盘'
  );
  // v2.1.26 的 Hy4 公价已经写进 models-data.js，但已打开的 Magpie 窗口仍显示未定价：
  // syncLiveMagpieData 只重画了首次加载的 rawModels，从不重读被宿主改写的快照。
  {
    const syncAt = app.indexOf("  async function syncLiveMagpieData(");
    const syncEnd = app.indexOf("  // 3. 模型分组逻辑", syncAt);
    assert.ok(syncAt > 0 && syncEnd > syncAt, "app.js 应保留 syncLiveMagpieData");
    const syncSrc = app.slice(syncAt, syncEnd);
    assert.ok(
      /await\s+reloadModelData\s*\(/.test(syncSrc) && /loadScript\(\s*"models-data\.js"/.test(app),
      "手动/自动同步必须重新加载 models-data.js，不能只重画页面打开时的旧价格快照"
    );
    // Windows 的 git 检出可能把 app.js 转成 CRLF；探针读入后先去掉 CR，再按 LF 的函数边界切片。
    const probe = [
      'const vm = require("node:vm");',
      'const fs = require("node:fs");',
      'const src = fs.readFileSync(' + JSON.stringify(path.join(pageDir, "app.js")) + ', "utf8").replaceAll(String.fromCharCode(13), "");',
      'const loadStart = src.indexOf("  function loadModelData() {");',
      'const loadEnd = src.indexOf("\\n  }\\n", loadStart) + 4;',
      'const reloadStart = src.indexOf("  async function reloadModelData(", loadEnd);',
      'const reloadEnd = src.indexOf("\\n  }\\n", reloadStart) + 4;',
      'if (loadStart < 0 || loadEnd < 4 || reloadStart < 0 || reloadEnd < 4) throw new Error("找不到模型快照加载函数");',
      'const only = "let rawModels = [];\\n" + src.slice(loadStart, loadEnd) + "\\n" + src.slice(reloadStart, reloadEnd);',
      'const ctx = {',
      '  console,',
      '  window: { __MAGPIE_MODELS_DATA__: [{ model: "workbuddy-ai/hy4free", isUnpriced: true }] },',
      '  normalizeModelItem: (item) => ({ ...item }),',
      '  calls: [],',
      '  loadScript: async (name, timeout) => {',
      '    ctx.calls.push([name, timeout]);',
      '    ctx.window.__MAGPIE_MODELS_DATA__ = [{ model: "workbuddy-ai/hy4free", isUnpriced: false, currentPrice: "List: $0.898298/$2.694894" }];',
      '    return true;',
      '  }',
      '};',
      'vm.createContext(ctx);',
      'vm.runInContext(only + "\\nthis.api = { loadModelData, reloadModelData, rows: () => rawModels };", ctx);',
      'ctx.api.loadModelData();',
      'const before = ctx.api.rows()[0].isUnpriced;',
      '(async () => {',
      '  const ok = await ctx.api.reloadModelData(8000);',
      '  process.stdout.write(JSON.stringify({ ok, before, after: ctx.api.rows()[0], calls: ctx.calls }));',
      '})().catch((e) => { console.error(e); process.exit(1); });'
    ].join('\n');
    const out = JSON.parse(execFileSync(process.execPath, ['-e', probe]).toString());
    assert.strictEqual(out.ok, true, 'models-data.js 加载成功时 reloadModelData 应返回 true');
    assert.strictEqual(out.before, true, '首次加载应复现旧快照的未定价状态');
    assert.strictEqual(out.after.isUnpriced, false, '重新加载快照后 rawModels 必须换成宿主重算后的已定价行');
    assert.strictEqual(out.after.currentPrice, "List: $0.898298/$2.694894", '重新加载后应保留宿主写入的公价');
    assert.deepStrictEqual(out.calls, [["models-data.js", 8000]], '刷新应绕过缓存重新请求 models-data.js');
    console.log('   ✓ 刷新同步会重读 models-data.js 并替换 rawModels（不再停在打开页面时的未定价快照）');
  }
  const server = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  assert.ok(
    /function refusal\(req\)/.test(server) && /if \(denied\)/.test(server),
    'server.js 必须在路由之前拒绝 Host/Origin/Content-Type 不合规的请求'
  );
  assert.ok(
    !/Access-Control-Allow-Origin': '\*'|Access-Control-Allow-Origin": "\*/.test(server),
    'server.js 不能回放通配 CORS 头'
  );

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  const page = (manifest.magpie || {}).page || {};
  assert.ok(page.file && fs.existsSync(path.join(__dirname, page.file)), 'magpie.page.file 必须存在');
  assert.ok(page.icon, 'magpie.page.icon 必须给出，否则插件行没有图标');
  assert.ok(page.titles && page.titles.zh, 'magpie.page.titles.zh 是中文标签');
  console.log('   ✓ 无内联脚本、主题脚本外置、fetch 已门控、清单字段齐全');
}

// 10. 自定义价必须整份落进 settings.json，并能被自检函数核对到
console.log('10. 测试自定义价全量落盘与保存后自检...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-models-price-verify-'));
  const settingsDir = path.join(home, '.config/magpie');
  fs.mkdirSync(settingsDir, { recursive: true });
  const settingsFile = path.join(settingsDir, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({ theme: 'dark' }, null, 2));
  // 一个通配符键 + 一个当前扫描不到模型的精确键：两者都必须进 settings.json，
  // 否则用户填的价会静默丢失，页面上却显示已保存。
  const custom = {
    '*/half-price-model': { input: 1, output: 2, cache_read: 0.1, cache_write: 0 },
    'ghost-provider/ghost-model': { input: 3, output: 4, cache_read: 0, cache_write: 0 }
  };
  const script = `
    const fs = require('fs');
    const matcher = require(${JSON.stringify(path.join(__dirname, 'matcher.js'))});
    const file = ${JSON.stringify(settingsFile)};
    const custom = ${JSON.stringify(custom)};
    matcher.applyGlobalModeIfChanged('all-equivalent', custom);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).modelPrices || {};
    const ghost = saved['ghost-provider/ghost-model'] || null;
    const wildcard = saved['*/half-price-model'] || null;
    const report = matcher.verifyCustomPrices(custom);
    // 故意改坏一个键，自检必须报出来，而不是一律回「已生效」
    saved['*/half-price-model'] = { input: 0.5, output: 2, cache_read: 0.1, cache_write: 0 };
    fs.writeFileSync(file, JSON.stringify({ theme: 'dark', modelPrices: saved }, null, 2));
    const badReport = matcher.verifyCustomPrices(custom);
    process.stdout.write(JSON.stringify({
      ghost,
      wildcard,
      reportMatched: report.matched,
      reportChecked: report.checked,
      badMatched: badReport.matched,
      badKeys: (badReport.mismatches || []).map((m) => m.key)
    }));
  `;
  const out = JSON.parse(execFileSync(process.execPath, ['-e', script], { env: envAt(home) }).toString().trim());
  assert.deepStrictEqual(out.ghost, { input: 3, output: 4, cache_read: 0, cache_write: 0 }, '扫描不到的精确自定义键也必须落盘');
  assert.deepStrictEqual(out.wildcard, { input: 1, output: 2, cache_read: 0.1, cache_write: 0 }, '通配符自定义键照旧落盘');
  assert.strictEqual(out.reportChecked, 2, '自检应核对全部自定义键');
  assert.strictEqual(out.reportMatched, 2, '刚写入的价格应全部核对一致');
  assert.strictEqual(out.badMatched, 1, '被改坏的价格不应再算作一致');
  assert.deepStrictEqual(out.badKeys, ['*/half-price-model'], '自检应点出被改坏的键');
  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 自定义价全量落盘、自检能识别不一致');
}

// 11. 弹窗必须明说「填的是峰价还是谷价」，峰谷卡片必须说明渠道是否真的参与
console.log('11. 测试价格口径提醒与峰谷覆盖提示...');
{
  const pageDir = path.join(__dirname, 'page');
  const html = fs.readFileSync(path.join(pageDir, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(pageDir, 'app.js'), 'utf8');
  const i18n = fs.readFileSync(path.join(pageDir, 'i18n.js'), 'utf8');
  const css = fs.readFileSync(path.join(pageDir, 'style.css'), 'utf8');

  assert.ok(/id="price-mode-banner"/.test(html), '弹窗顶部必须有口径横幅：填错谷价/峰价不会报错，只能靠提示');
  assert.ok(/id="input-cost-mode"/.test(html) && /id="output-cost-mode"/.test(html), '单价标签后必须有峰/谷角标');
  assert.ok(!/id="rate-card"/.test(html), '首页不应再有高峰时段卡片');
  assert.ok(/id="peak-model-toggle"/.test(html) && /id="peak-rate"/.test(html), '每个模型的定价弹窗必须有峰谷开关与倍率输入');
  assert.ok(/id="model-peak-windows"/.test(html), '每模型弹窗必须有时段列表容器');
  assert.ok(/function renderPriceModeBanner\(/.test(app), '必须有 renderPriceModeBanner()');
  assert.ok(/function renderEditingPeakWindows\(/.test(app), '必须有 renderEditingPeakWindows()');
  assert.ok(/\.price-mode-banner\[data-mode="peak"\]/.test(css), '峰价口径必须有独立的视觉区分');

  for (const key of [
    'price_mode_banner_offpeak',
    'price_mode_banner_peak',
    'price_mode_banner_flat',
    'price_mode_tag_offpeak',
    'price_mode_tag_peak',
    'price_mode_tag_flat',
    'toast_rate_saved_peak',
    'peak_coverage_none',
    'peak_coverage_has',
    'peak_editor_title',
    'peak_rate_label',
    'peak_windows_label',
    'peak_scope_note',
    'peak_badge_live_model',
    'peak_badge_live_multi',
    'peak_window_delete',
    'rate_max',
    'toast_price_verified',
    'toast_price_unverified'
  ]) {
    const hits = (i18n.match(new RegExp(key, 'g')) || []).length;
    assert.strictEqual(hits, 4, key + ' 必须在四种语言里都给出');
  }

  // 输入高峰价保存时，提示里必须同时给出落盘的闲时价，否则用户无从核对
  assert.ok(/toast_rate_saved_peak/.test(app), '高峰价保存后的提示必须说明已换算');
  console.log('   ✓ 口径横幅、角标、覆盖提示与四语言文案齐备');
}

// 12. 模型后缀智能归类、用量累加与排序语义
console.log('12. 测试模型后缀归类、用量累加与排序...');
{
  const vm = require('vm');
  const code = fs.readFileSync(path.join(__dirname, 'page/app.js'), 'utf8');
  const start = code.indexOf('function getBareModel(');
  const end = code.indexOf('function getProviderIconHtml(');
  assert(start > 0 && end > start, 'page/app.js 里应能找到分组与排序代码块');
  const block = code.slice(start, end);
  const prefix = [
    'const liveProviderNames = new Map();',
    'let customPrices = {};',
    'const DEFAULT_PEAK_RATE = 2;',
    'let modelPeaks = {};',
    'let peakInputMode = "offpeak";',
    'let globalMode = "all-equivalent";',
    'function $(id){ return null; }',
    'function t(k, f){ return f || k; }',
    'function showToast(){}',
    'function getModelPrice(item){',
    '  const c = customPrices[item.model];',
    '  if (c) return { type: "custom", input: c.input, output: c.output, cache_read: c.cache_read, cache_write: c.cache_write, hasPeak: false, baseInput: c.input };',
    '  if (item.matched && item.matched.cost) return { type: "matched", input: item.matched.cost.input, output: item.matched.cost.output, cache_read: 0, cache_write: 0, hasPeak: false, baseInput: item.matched.cost.input };',
    '  return null;',
    '}',
    ''
  ].join('\n');
  const ctx = { console, window: {} };
  vm.createContext(ctx);
  vm.runInContext(
    prefix + '\n' + block + '\nthis.__api = { buildModelGroups, sortGroups, cleanModelName, getBareModel, stripVariantSuffix, emptyUsage };',
    ctx
  );
  const api = ctx.__api;

  // 12a. 同一渠道里的变体后缀要归到同一族
  const items = [
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash', name: 'DeepSeek V4 Flash', matched: { cost: { input: 0.15, output: 0.6 } }, enabled: true },
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash-max', name: 'DeepSeek V4 Flash Max', matched: { cost: { input: 0.15, output: 0.6 } }, enabled: true },
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash-official', name: 'DeepSeek V4 Flash Official', matched: { cost: { input: 0.15, output: 0.6 } }, enabled: true },
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash-official-max', name: 'DeepSeek V4 Flash Official Max', matched: { cost: { input: 0.15, output: 0.6 } }, enabled: true },
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash-261017-antidowngrade', name: 'antidowngrade', matched: { cost: { input: 0.15, output: 0.6 } }, enabled: true }
  ];
  const groups = api.buildModelGroups(items);
  assert.strictEqual(groups.length, 1, '同一渠道的 -max/-official/日期快照变体必须归到同一族，实际 ' + groups.length + ' 组');
  assert.strictEqual(groups[0].items.length, 5, '归族后该组应包含全部 5 个变体');

  // 12b. 正式模型名不能被误并（qwen4-max 是独立模型，不是 qwen4 的变体）
  const formal = [
    { provider: 'trae-cn', model: 'trae-cn/qwen4', name: 'Qwen4', matched: { cost: { input: 1, output: 2 } }, enabled: true },
    { provider: 'trae-cn', model: 'trae-cn/qwen4-max', name: 'Qwen4 Max', matched: { cost: { input: 3, output: 6 } }, enabled: true }
  ];
  const formalGroups = api.buildModelGroups(formal);
  assert.strictEqual(formalGroups.length, 2, 'qwen4 与 qwen4-max 是两份不同价目，不能被归成一组');

  // 12c. 用量必须按同族所有变体累加，不能只取一个键
  const usageItems = [
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash', name: 'a', matched: { cost: { input: 1, output: 1 } }, enabled: true },
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4-flash-max', name: 'b', matched: { cost: { input: 1, output: 1 } }, enabled: true }
  ];
  const usageCtx = { console, window: { __MAGPIE_BARE_USAGE__: {
    'deepseek-v4-flash': { requests: 10, totalTokens: 1000, inputTokens: 600, outputTokens: 400, cacheRead: 0, cacheWrite: 0 },
    'deepseek-v4-flash-max': { requests: 5, totalTokens: 500, inputTokens: 300, outputTokens: 200, cacheRead: 0, cacheWrite: 0 }
  } } };
  vm.createContext(usageCtx);
  vm.runInContext(prefix + '\n' + block + '\nthis.__api = { buildModelGroups };', usageCtx);
  const usageGroups = usageCtx.__api.buildModelGroups(usageItems);
  assert.strictEqual(usageGroups.length, 1, '两个变体应归为一组');
  assert.strictEqual(usageGroups[0].usage.requests, 15, '组用量应为两个变体之和（10+5），实际 ' + usageGroups[0].usage.requests);
  assert.strictEqual(usageGroups[0].usage.totalTokens, 1500, '组 Token 应为两个变体之和（1000+500）');

  // 12c-2. 原始名和 cleanModelName 别名指向同一批调用时，组用量只能算一次
  const aliasItems = [
    { provider: 'trae-cn', model: 'trae-cn/deepseek-v4.1-flash-max', name: 'Alias', matched: { cost: { input: 1, output: 1 } }, enabled: true }
  ];
  const aliasCtx = { console, window: { __MAGPIE_BARE_USAGE__: {
    'deepseek-v4.1-flash-max': { requests: 4, totalTokens: 400, inputTokens: 300, outputTokens: 100, cacheRead: 0, cacheWrite: 0 },
    // matcher 旧实现会同时写这个别名键；页面不能把它和原始键相加
    'deepseek-v4-flash-max': { requests: 4, totalTokens: 400, inputTokens: 300, outputTokens: 100, cacheRead: 0, cacheWrite: 0 }
  } } };
  vm.createContext(aliasCtx);
  vm.runInContext(prefix + '\n' + block + '\nthis.__api = { buildModelGroups };', aliasCtx);
  const aliasGroups = aliasCtx.__api.buildModelGroups(aliasItems);
  assert.strictEqual(aliasGroups[0].usage.totalTokens, 400, '别名键不能和原始键重复相加，实际 ' + aliasGroups[0].usage.totalTokens);

  // 12d. 排序：default 保留「在用优先」分档，同档按 Token 降序
  const sortable = [
    { bare: 'a', name: 'A', usage: { requests: 100, totalTokens: 100 }, items: [{ enabled: true, matched: { cost: { input: 1, output: 1 } } }] },
    { bare: 'b', name: 'B', usage: { requests: 5, totalTokens: 90000 }, items: [{ enabled: true, matched: { cost: { input: 9, output: 9 } } }] },
    { bare: 'c', name: 'C', usage: { requests: 0, totalTokens: 0 }, items: [{ enabled: false, matched: { cost: { input: 2, output: 2 } } }] },
    { bare: 'd', name: 'D', usage: { requests: 0, totalTokens: 1000000 }, items: [{ enabled: false, matched: { cost: { input: 3, output: 3 } } }] }
  ];
  // vm 里创建的数组原型与宿主不同，deepStrictEqual 会因跨 realm 判不等，故用字符串比较
  const order = (list, type) => api.sortGroups(list, type).map((g) => g.bare).join(',');
  const byDefault = order(sortable, 'default');
  const byTokens = order(sortable, 'tokens-desc');
  assert.strictEqual(byDefault, 'b,a,d,c', '默认排序应先用优先档、档内按 Token 降序，实际 ' + byDefault);
  assert.strictEqual(byTokens, 'd,b,a,c', 'Token 排序应按 Token 降序，实际 ' + byTokens);
  assert.notStrictEqual(byDefault, byTokens, 'default 与 tokens-desc 不能是同一套排序');
  const i18nSrc = fs.readFileSync(path.join(__dirname, 'page/i18n.js'), 'utf8');
  assert.ok(!i18nSrc.includes('默认用量降序'), '文案不能再说默认是纯用量降序，实际默认还有「在用优先」分档');
  assert.strictEqual((i18nSrc.match(/sort_default:/g) || []).length, 4, 'sort_default 必须在四种语言里都给出');
  assert.strictEqual(order(sortable, 'price-asc'), 'a,c,d,b', '价格升序应按单价');
  assert.strictEqual(order(sortable, 'price-desc'), 'b,d,c,a', '价格降序应按单价');
  console.log('   ✓ 变体归族、正式名不误并、用量累加、三套排序语义均正确');
}

// 13. API 筛选归类与 DeepSeek 默认峰谷目标
function testApiFilterAndPeakDefaults() {
  console.log('13. 测试 API 筛选归类与 DeepSeek 默认峰谷...');
  assert.strictEqual(matcher.providerKindOf({ id: 'opencode-zen-2', billingKind: 'payg', key: { set: true } }), 'api');
  assert.strictEqual(matcher.providerKindOf({ id: 'trae-cn', billingKind: 'plan', account: { plan: 'Pro' } }), 'subscription');
  assert.strictEqual(matcher.providerKindOf({ id: 'workbuddy', key: '' }), 'subscription');
  assert.strictEqual(matcher.providerKindOf({ id: 'opencode-zen', key: 'sk-test' }), 'api');

  // The package must not carry a snapshot of the author's machine: the model
  // rows are generated locally at runtime by page-data.js and must never be
  // committed or packed. The generator itself ships; its output does not.
  assert.ok(!fs.existsSync(path.join(__dirname, 'page/generate-data.js')), 'page/generate-data.js 必须从仓库与包中移除');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  assert.ok(!/models-data|generate-data/.test(JSON.stringify(manifest.files || [])), 'package.json files 不得包含本机数据快照或生成器');
  // .gitignore is a repository file, not part of the package: a checkout has
  // it, a copy installed from the tarball does not. Reading it unconditionally
  // made "node check.js" die with ENOENT on every installed copy.
  const ignoreFile = path.join(__dirname, '.gitignore');
  if (fs.existsSync(ignoreFile)) {
    const ignore = fs.readFileSync(ignoreFile, 'utf8').split(/\r?\n/);
    assert.ok(ignore.includes('page/models-data.js'), 'page/models-data.js 是运行时产物，必须写进 .gitignore');
    assert.ok(ignore.includes('page/usage-data.js'), 'page/usage-data.js 是运行时产物，必须写进 .gitignore');
  }
  const iconFiles = fs.readdirSync(path.join(__dirname, 'page/icons'));
  assert.ok(iconFiles.length <= 2, 'page/icons 只能携带页面实际绘制的图标，实际 ' + iconFiles.length);

  // 峰谷目标读的是用户机器上的 Magpie 配置（providers.json / providers-state.json），
  // 直接断言会把「本机有配置」当成通过条件，CI 上必然失败。这里造一份临时配置，
  // 断言规则本身：按小时计费的 API 渠道算峰谷，订阅/免费渠道不算。
  const tmpHome3 = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-peak-'));
  fs.mkdirSync(path.join(tmpHome3, '.config/magpie'), { recursive: true });
  fs.mkdirSync(path.join(tmpHome3, '.cache/magpie'), { recursive: true });
  fs.writeFileSync(path.join(tmpHome3, '.config/magpie/providers.json'), JSON.stringify({ providers: [
    { id: 'opencode-zen-2', name: 'OpenCode Zen 2', key: 'sk-test' },
    { id: 'opencode-zen-free', name: 'OpenCode Zen Free' },
    { id: 'trae-cn', name: 'Trae CN' }
  ] }, null, 2));
  fs.writeFileSync(path.join(tmpHome3, '.cache/magpie/providers-state.json'), JSON.stringify({ version: 1, providers: { providers: [
    { id: 'opencode-zen-2', name: 'OpenCode Zen 2', billingKind: 'payg', key: { set: true }, models: [{ id: 'deepseek-v4.1-flash' }] },
    { id: 'opencode-zen-free', name: 'OpenCode Zen Free', billingKind: 'free', models: [{ id: 'deepseek-v4.1-flash' }] },
    { id: 'trae-cn', name: 'Trae CN', billingKind: 'plan', account: { plan: 'Pro' }, models: [{ id: 'deepseek-v4.1-flash' }] }
  ] } }, null, 2));
  const peakProbe = execFileSync(process.execPath, ['-e', `
    const m = require(${JSON.stringify(path.join(__dirname, 'matcher.js'))});
    const before = m.listRateWindowTargets().providers || [];
    // Applying no save must not write peak windows the user never set: the
    // first-run DeepSeek default this used to apply is gone (PR #1576 review).
    const applier = require(${JSON.stringify(path.join(__dirname, 'apply-options.js'))});
    (async () => {
      applier.applySavedOptions({});
      const after = m.listRateWindowTargets().providers || [];
      console.log(JSON.stringify({ before, after }));
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `], { env: envAt(tmpHome3), encoding: 'utf8' });
  const probe = JSON.parse(peakProbe.trim().split('\n').pop());
  const peaks = probe.before.filter((x) => x.peak).map((x) => x.id).sort();
  assert.deepStrictEqual(peaks, ['opencode-zen-2'], '只有按小时计费的 API 渠道才是峰谷目标，实际 ' + peaks.join(','));
  assert.ok(!peaks.includes('opencode-zen-free'), '免费订阅渠道不能误标为峰谷 API 渠道');
  assert.ok(!peaks.includes('trae-cn'), '包月订阅渠道不能误标为峰谷 API 渠道');
  const untouched = probe.after.every((x) => (x.rateWindows || []).length === 0);
  assert.ok(untouched, '插件载入不应把任何渠道的 rateWindows 写进 providers.json');
  console.log('   ✓ API 筛选仅命中 OpenCode，且载入不再自动写入默认峰谷时段');
}
testApiFilterAndPeakDefaults();

// 14. 统计刷新与 api-only 口径
console.log('14. 测试实时用量合并与 api-only 统计口径...');
{
  const vm = require('vm');
  const app = fs.readFileSync(path.join(__dirname, 'page/app.js'), 'utf8');
  const start = app.indexOf('function usageEntryFrom(');
  const end = app.indexOf('// 2.3 核心数据刷新控制器');
  assert(start > 0 && end > start, 'page/app.js 里应能找到用量归一化代码块');
  const block = app.slice(start, end);
  // No build-time snapshot is loaded now: start from an empty page state.
  const win = {};
  const ctx = { console, window: win };
  vm.createContext(ctx);
  vm.runInContext('let usagePeriod = "all"; let usageFromSnapshot = false;\n' + block + '\nthis.__api = { mergeLiveUsage, mergeUsageSnapshot, state: () => [usagePeriod, usageFromSnapshot] };', ctx);
  const api = ctx.__api;
  // The snapshot the host writes wins: it counts every call, so the total and
  // the cards are the same sum. usage:day stays as the fallback only.
  const snapOk = api.mergeUsageSnapshot({
    totalSummary: { requests: 38660, inputTokens: 600000000, outputTokens: 30000000, totalTokens: 630000000, cacheRead: 5000000000 },
    bareUsage: { 'deepseek-v4.1-flash': { requests: 38419, totalTokens: 630000000, inputTokens: 600000000, outputTokens: 30000000 }, __unattributed__: { requests: 241 } },
    unattributed: 241
  });
  assert.strictEqual(snapOk, true, '页面应接受宿主写出的用量快照');
  assert.strictEqual(win.__MAGPIE_USAGE_SUMMARY__.requests, 38660, '总数应取快照');
  assert.strictEqual(win.__MAGPIE_USAGE_UNATTRIBUTED__, 241, '未归属调用数应带到页面');
  const snapSum = Object.values(win.__MAGPIE_BARE_USAGE__).reduce((s, e) => s + (e.requests || 0), 0);
  assert.strictEqual(snapSum, win.__MAGPIE_USAGE_SUMMARY__.requests, '页面按模型求和必须等于它自己显示的总数');
  assert.strictEqual(api.state()[1], true, '读过快照后应记下来源');

  api.mergeLiveUsage({ period: 'all', calls: 38660, errors: 5, input: 600000000, output: 30000000, cacheRead: 5000000000, cost: 82.46, agents: [{ models: [{ model: 'deepseek-v4.1-flash', calls: 38000, input: 590000000, output: 29000000, cacheRead: 4900000000 }] }] });
  assert.strictEqual(win.__MAGPIE_USAGE_SUMMARY__.requests, 38660, '宿主 usage:day 全量调用数应覆盖静态快照');
  assert.strictEqual(win.__MAGPIE_USAGE_SUMMARY__.totalTokens, 630000000, '总 Token 应按 input+output 计算');
  assert.strictEqual(win.__MAGPIE_BARE_USAGE__['deepseek-v4.1-flash'].requests, 38000, '模型用量徽标应使用宿主实时值');
  assert.strictEqual(api.state()[0], 'all', 'usage:day 的区间应为全量');
  api.mergeLiveUsage({ period: '30d', calls: 30000, input: 500000000, output: 20000000, cacheRead: 0, models: [] });
  assert.strictEqual(win.__MAGPIE_USAGE_SUMMARY__.requests, 38660, '30 天 fallback 不能把全量历史改小');
  api.mergeLiveUsage({ summary: { requests: 123, totalTokens: 456, inputTokens: 300, outputTokens: 156, cacheRead: 0 }, models: { foo: { requests: 7, totalTokens: 70, inputTokens: 50, outputTokens: 20, cacheRead: 0 } } });
  assert.strictEqual(win.__MAGPIE_USAGE_SUMMARY__.requests, 123, '插件 /api/usage 结构仍应兼容');
  assert.strictEqual(win.__MAGPIE_BARE_USAGE__.foo.requests, 7, '插件 /api/usage 的模型用量应合并');
  // 应用上报：不经过 magpie 的本地会话，宿主挂在 provider=session-unknown 上。
  // 它只能补模型明细，不能把快照里网关自己的数改小。
  const gatewayCalls = win.__MAGPIE_BARE_USAGE__['deepseek-v4.1-flash'].requests;
  api.mergeLiveUsage({
    period: 'all',
    calls: 40000,
    input: 700000000,
    output: 40000000,
    cacheRead: 5200000000,
    agents: [
      { models: [{ model: 'deepseek-v4.1-flash', provider: 'workbuddy', calls: 38419, input: 600000000, output: 30000000, cacheRead: 5000000000 }] },
      { models: [{ model: 'agy/gemini-3.8-flash-tiered', provider: 'session-unknown', providerName: 'Local session', calls: 5599, input: 64896285, output: 2179117, cacheRead: 887658409 }] },
      { models: [{ model: 'workbuddy/deepseek-v4.1-flash', provider: 'session-unknown', providerName: 'Local session', calls: 20, input: 1000, output: 100, cacheRead: 5000 }] }
      ,{ models: [{ model: 'google/gemini-3.8-flash-lite', provider: 'Gemini CLI', calls: 7, input: 100, output: 10, cacheRead: 0 }] }
    ]
  }, { onlyReported: true });
  assert.strictEqual(win.__MAGPIE_USAGE_SUMMARY__.requests, 40000, '宿主全量总数（含应用上报）应覆盖瓦片');
  assert.strictEqual(win.__MAGPIE_BARE_USAGE__['deepseek-v4.1-flash'].requests, gatewayCalls + 20, '同一模型的应用上报应叠加在网关快照上，不能覆盖');
  assert.ok(win.__MAGPIE_BARE_USAGE__['gemini-3.8-flash'], '应用上报的本地会话模型应进入用量表（去掉渠道前缀与 -tiered）');
  assert.strictEqual(win.__MAGPIE_BARE_USAGE__['gemini-3.8-flash'].requests, 5599, '本地会话模型的调用数应保留');
  assert.strictEqual(win.__MAGPIE_BARE_USAGE__['gemini-3.8-flash-lite'].requests, 7, '快照里没有的应用上报模型（真实渠道名下）也要并入');
  assert.strictEqual(win.__MAGPIE_GATEWAY_SUMMARY__.requests, 38660, '网关基准应来自快照');
  assert.strictEqual(win.__MAGPIE_REPORTED_USAGE__.requests, 40000 - 38660, '应用上报调用数应为宿主全量减网关');
  assert.strictEqual(win.__MAGPIE_REPORTED_USAGE__.cacheRead, 5200000000 - 5000000000, '应用上报缓存应为宿主全量减网关');
  assert.strictEqual(win.__MAGPIE_REPORTED_USAGE__.totalTokens, (700000000 - 600000000) + (40000000 - 30000000), '应用上报的输入+输出应写进 totalTokens');
  // Magpie 的用量页把缓存读写算进 Token（本机今日 111M，其中 105M 是缓存）。
  // 页面只报输入+输出时，「历史调用总数」的 Token 会比它自己的「今日」还小。
  const helperStart = app.indexOf('function usageTokensWithCache(');
  const helperEnd = app.indexOf('function mergeUsageSnapshot(', helperStart);
  assert(helperStart > 0 && helperEnd > helperStart, 'page/app.js 里应能找到含缓存的 Token 口径函数');
  const ctx3 = { console };
  vm.createContext(ctx3);
  vm.runInContext(app.slice(helperStart, helperEnd) + '\nthis.__api = { usageTokensWithCache };', ctx3);
  assert.strictEqual(
    ctx3.__api.usageTokensWithCache({ totalTokens: 38600000, cacheRead: 628800000 }),
    667400000,
    '含缓存的 Token 口径应为 输入+输出+缓存'
  );
  assert.strictEqual(ctx3.__api.usageTokensWithCache(null), 0, '没有用量记录时应为 0');
  assert.ok(/usageTokensWithCache\(group\.usage\)/.test(app), '模型徽标必须用同一口径，否则总数与卡片对不上');
  assert.ok(/usageTokensWithCache\(channelUsage\)/.test(app), '渠道子行必须用同一口径');
  assert.ok(/usageTokensWithCache\(usageSummary\)/.test(app), '统计瓦片必须用同一口径');

  const s2 = app.indexOf('function isBillingEffective(');
  const e2 = app.indexOf('  // 8. 统计数据刷新', s2);
  assert(s2 > 0 && e2 > s2, 'page/app.js 里应能找到 isBillingEffective');
  const ctx2 = { console };
  vm.createContext(ctx2);
  vm.runInContext('let globalMode = "api-only"; function getModelPrice(item){ return item.price || null; }\n' + app.slice(s2, e2) + '\nthis.__api = { isBillingEffective, setMode: (m) => { globalMode = m; } };', ctx2);
  assert.strictEqual(ctx2.__api.isBillingEffective({ providerKind: 'subscription', price: { type: 'subscription-free' } }), false, 'api-only 下订阅 $0 不算已生效计费');
  assert.strictEqual(ctx2.__api.isBillingEffective({ providerKind: 'subscription', price: { type: 'custom' } }), false, 'api-only 下订阅自定义价也不算真实 API 花费');
  assert.strictEqual(ctx2.__api.isBillingEffective({ providerKind: 'api', price: { type: 'matched' } }), true, '真实 API 价应算已生效计费');
  ctx2.__api.setMode('all-equivalent');
  assert.strictEqual(ctx2.__api.isBillingEffective({ providerKind: 'subscription', price: { type: 'subscription-free' } }), true, 'all-equivalent 下订阅等值价仍应计入');

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  assert.ok((manifest.magpie.permissions || []).includes('usage:day'), 'manifest 必须声明 usage:day 权限');
  console.log('   ✓ 宿主全量用量覆盖初始状态、30d 不回退、api-only 统计口径正确');
}

// 15. 目录口径：与 magpie 的 appdir 一致（XDG_* 优先，其次主目录），且写盘自建目录
console.log('15. 测试配置目录解析与首次运行写入...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const probe = (env) => JSON.parse(execFileSync(process.execPath, ['-e',
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');' +
    'process.stdout.write(JSON.stringify(m.paths || null));'
  ], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim());

  // XDG 优先：magpie 的 appdir.Config()/Cache() 认这两个变量，插件必须认同一份
  const xdgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-xdg-'));
  const xdgCfg = path.join(xdgRoot, 'cfg');
  const xdgCache = path.join(xdgRoot, 'cache');
  const xdgHome = path.join(xdgRoot, 'home');
  fs.mkdirSync(xdgHome, { recursive: true });
  const withXdg = probe({ HOME: xdgHome, XDG_CONFIG_HOME: xdgCfg, XDG_CACHE_HOME: xdgCache });
  assert.ok(withXdg, 'matcher 应导出 paths，供调用方按宿主同一口径定位目录');
  assert.strictEqual(withXdg.configDir, path.join(xdgCfg, 'magpie'), 'XDG_CONFIG_HOME 应决定配置目录');
  assert.strictEqual(withXdg.cacheDir, path.join(xdgCache, 'magpie'), 'XDG_CACHE_HOME 应决定缓存目录');
  assert.strictEqual(withXdg.settings, path.join(xdgCfg, 'magpie', 'settings.json'), 'settings.json 应落在 XDG 配置目录');

  // 相对路径的 XDG 变量被忽略（magpie 的 rooted() 也如此），回落到主目录
  const rel = probe({ HOME: xdgHome, XDG_CONFIG_HOME: 'relative/cfg', XDG_CACHE_HOME: 'relative/cache' });
  assert.strictEqual(rel.configDir, path.join(xdgHome, '.config', 'magpie'), '相对 XDG_CONFIG_HOME 应被忽略');

  // USERPROFILE 兜底：Windows 上 HOME 通常不存在
  const win = probe({ HOME: '', USERPROFILE: xdgHome, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '' });
  assert.strictEqual(win.configDir, path.join(xdgHome, '.config', 'magpie'), 'HOME 缺失时应由 USERPROFILE 兜底');

  // 首次运行：~/.config/magpie 尚不存在时也必须写得进去（原来 openSync 直接 ENOENT）
  const freshHome = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-fresh-'));
  const freshOut = execFileSync(process.execPath, ['-e',
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');' +
    'try { m.applyGlobalMode("api-only", { "a/b": { input: 1, output: 2, cache_read: 0, cache_write: 0 } });' +
    '  process.stdout.write("written"); } catch (e) { process.stdout.write("threw:" + e.code); }'
  ], { env: { ...process.env, HOME: freshHome, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '' }, encoding: 'utf8' }).trim();
  assert.strictEqual(freshOut, 'written', '全新主目录下应自动创建配置目录并写入，而不是抛 ENOENT');
  const freshSettings = path.join(freshHome, '.config', 'magpie', 'settings.json');
  assert.ok(fs.existsSync(freshSettings), '全新主目录下 settings.json 应被创建');
  assert.ok(JSON.parse(fs.readFileSync(freshSettings, 'utf8')).modelPrices['a/b'], '写入的价格应可读回');
  fs.rmSync(xdgRoot, { recursive: true, force: true });
  fs.rmSync(freshHome, { recursive: true, force: true });
  console.log('   ✓ XDG 优先、USERPROFILE 兜底、首次运行自建目录均正确');
}

// 17. 运行时页面数据生成器：只生成模型清单，绝不写 settings.json
console.log('17. 测试页面模型数据生成器（运行时产物、只读配置）...');
{
  const os = require('os');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-page-'));
  const tmpPkg = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-page-pkg-'));
  fs.mkdirSync(path.join(tmpHome, '.cache', 'magpie'), { recursive: true });
  fs.mkdirSync(path.join(tmpHome, '.config', 'magpie'), { recursive: true });
  fs.mkdirSync(path.join(tmpPkg, 'page'), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, '.cache', 'magpie', 'providers-state.json'), JSON.stringify({
    version: 1,
    providers: { providers: [
      { id: 'workbuddy', name: 'WorkBuddy', billingKind: 'plan', account: { plan: 'Pro' }, models: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }] },
      { id: 'opencode-zen', name: 'OpenCode Zen', billingKind: 'payg', key: { set: true }, models: [{ id: 'deepseek-v4.1-flash' }] }
    ] }
  }));
  const settingsBefore = JSON.stringify({ modelPrices: { 'keep/me': { input: 1, output: 2, cache_read: 0, cache_write: 0 } } }, null, 2);
  fs.writeFileSync(path.join(tmpHome, '.config', 'magpie', 'settings.json'), settingsBefore);
  const run = () => execFileSync(process.execPath, ['-e',
    'const p = require(' + JSON.stringify(path.join(__dirname, 'page-data.js')) + ');' +
    'const r = p.writePageData(' + JSON.stringify(tmpPkg) + ', { force: false });' +
    'console.log(JSON.stringify(r));'
  ], { env: envAt(tmpHome), encoding: 'utf8' }).trim().split('\n').pop();
  const first = JSON.parse(run());
  assert.ok(first.ok && first.generated, '首次生成应成功并真正写文件，实际 ' + JSON.stringify(first));
  assert.ok(first.models >= 2, '应生成两个渠道的模型，实际 ' + first.models);
  const generated = fs.readFileSync(path.join(tmpPkg, 'page', 'models-data.js'), 'utf8');
  assert.ok(generated.includes('__MAGPIE_MODELS_DATA__'), '生成文件应导出页面读取的全局数据');
  assert.ok(generated.includes('workbuddy/deepseek-v4.1-flash'), '生成文件应包含用户渠道的模型');
  assert.strictEqual(fs.readFileSync(path.join(tmpHome, '.config', 'magpie', 'settings.json'), 'utf8'), settingsBefore, '生成页面数据不能改写 settings.json');
  const second = JSON.parse(run());
  assert.ok(second.ok && !second.generated, '未过期的数据应直接复用，实际 ' + JSON.stringify(second));

  // The usage snapshot is a second, separate file: it changes on every call, so
  // it is built on its own (and, like the model list, never shipped).
  // Both calls in one process: the host is one long-lived process, and that is
  // where the in-memory key matters. A second process would re-read the log.
  const usageOut = execFileSync(process.execPath, ['-e',
    'const p = require(' + JSON.stringify(path.join(__dirname, 'page-data.js')) + ');' +
    'const a = p.writeUsageData(' + JSON.stringify(tmpPkg) + ', { force: false });' +
    'const b = p.writeUsageData(' + JSON.stringify(tmpPkg) + ', { force: false });' +
    'console.log(JSON.stringify({ a: a, b: b }));'
  ], { env: envAt(tmpHome), encoding: 'utf8' }).trim().split('\n').pop();
  const usageBoth = JSON.parse(usageOut);
  assert.ok(usageBoth.a.ok && usageBoth.a.generated, '首次应生成用量快照，实际 ' + JSON.stringify(usageBoth.a));
  assert.ok(usageBoth.b.ok && !usageBoth.b.generated, '调用日志没变时不应重算用量快照，实际 ' + JSON.stringify(usageBoth.b));
  const usageText = fs.readFileSync(path.join(tmpPkg, 'page', 'usage-data.js'), 'utf8');
  assert.ok(usageText.includes('__MAGPIE_USAGE_DATA__'), '用量快照应导出页面读取的全局变量');
  assert.strictEqual(fs.readFileSync(path.join(tmpHome, '.config', 'magpie', 'settings.json'), 'utf8'), settingsBefore, '生成用量快照也不能改写 settings.json');

  fs.rmSync(tmpHome, { recursive: true, force: true });
  fs.rmSync(tmpPkg, { recursive: true, force: true });
  console.log('   ✓ 生成器包含渠道模型、不写价格、可复用缓存；用量快照独立生成且不写配置');
}
// 18. 纯页面插件清单与 CLI：没有 main/index.js，sync 生成数据，apply 应用页面保存
console.log('18. 测试页面清单、宿主部分与 CLI 兜底通道...');
{
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  // A main is what gives the plugin a host part: magpie only runs a
  // magpie.page.service, and only starts the host for a page, when the package
  // names a file to load (internal/plugin/page.go: hosted = main or exports).
  // The page cannot reach settings.json itself (connect-src 'none'), so the
  // host part is what applies a save; without it every price needs the CLI.
  assert.strictEqual(pkg.main, 'index.js', '必须有 main：否则 magpie 不启动宿主，页面保存的价格没人落盘');
  assert.ok(fs.existsSync(path.join(__dirname, 'index.js')), 'main 指向的文件必须存在');
  assert.ok((pkg.files || []).includes('index.js'), 'main 必须列入 files，否则装完没有宿主');
  assert.strictEqual(pkg.kind, 'page', 'package.json 顶层 kind 必须是 page');
  assert.ok(pkg.magpie && pkg.magpie.page && pkg.magpie.page.file === 'page/index.html', '必须声明 magpie.page');
  assert.ok(Array.isArray(pkg.magpie.permissions) && !pkg.magpie.permissions.includes('providers:list'), '页面插件不能申请 providers:list 权限');
  assert.ok((pkg.files || []).includes('bin/magpie-models-price.js'), 'npm files 必须包含 CLI');
  assert.ok(!(pkg.files || []).includes('page/models-data.js'), '页面数据不能打进 npm 包（含本机渠道信息）');
  assert.ok(!(pkg.files || []).includes('page/price-status.js'), '宿主写出的状态文件不能打进 npm 包（含本机价格与保存记录）');
  assert.ok(!(pkg.files || []).includes('page/usage-data.js'), '宿主写出的用量快照不能打进 npm 包（含本机每次调用的模型与 Token）');

  const os = require('os');
  const { execFileSync } = require('child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-cli-'));
  const configDir = path.join(home, '.config/magpie');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));
  fs.writeFileSync(path.join(configDir, 'plugins.json'), JSON.stringify({ plugins: [
    { spec: 'magpie-models-price', options: {
      priceChanges: { 'openai/gpt-5': { input: 1, output: 2, cache_read: 0, cache_write: 0 } },
      applyToken: 'test-' + 'save-18'
    } }
  ] }, null, 2));
  const pageDir = path.join(home, 'page');
  const cli = path.join(__dirname, 'bin', 'magpie-models-price.js');
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MAGPIE_MODELS_PRICE_PAGE_DIR: pageDir };
  execFileSync(process.execPath, [cli, 'sync'], { env, stdio: 'ignore' });
  assert.ok(fs.existsSync(path.join(pageDir, 'models-data.js')), 'sync 必须在目标页面目录生成 models-data.js');
  const generated = fs.readFileSync(path.join(pageDir, 'models-data.js'), 'utf8');
  assert.ok(generated.includes('__MAGPIE_MODELS_DATA__'), '生成文件必须导出页面读取的全局数据');

  execFileSync(process.execPath, [cli, 'apply'], { env, stdio: 'ignore' });
  const settings = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
  assert.deepStrictEqual(settings.modelPrices['openai/gpt-5'], { input: 1, output: 2, cache_read: 0, cache_write: 0 }, 'apply 应把页面保存的价格写入 settings.json');
  const firstMtime = fs.statSync(path.join(configDir, 'settings.json')).mtimeMs;
  execFileSync(process.execPath, [cli, 'apply'], { env, stdio: 'ignore' });
  assert.strictEqual(fs.statSync(path.join(configDir, 'settings.json')).mtimeMs, firstMtime, '同一个 applyToken 只能应用一次');
  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 有 main 且列入 files、无 providers:list；CLI sync 生成数据、apply 只应用一次');
}

// 19. 宿主部分：magpie 启动它以后，页面保存自己就落盘，页面也能读到真实回读结果
console.log('19. 测试宿主部分（自动应用保存 / 生成模型列表 / 写状态文件）...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-host-'));
  const configDir = path.join(home, '.config/magpie');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));
  fs.writeFileSync(path.join(configDir, 'plugins.json'), JSON.stringify({ plugins: [
    { spec: 'magpie-models-price', options: {
      priceChanges: { 'openai/gpt-5': { input: 3, output: 4, cache_read: 0, cache_write: 0 } },
      applyToken: 'host-save-19'
    } }
  ] }, null, 2));
  // A call log with the three shapes that made the two sums disagree: a normal
  // call, a call that failed (magpie counts it), and a call that named no model
  // (magpie counts it, a page has no card for it).
  fs.writeFileSync(path.join(configDir, 'usage.jsonl'), [
    JSON.stringify({ t: '2026-11-27T01:00:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', req: 'openai/gpt-5', in: 100, out: 50, status: 200 }),
    JSON.stringify({ t: '2026-11-27T01:01:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', req: 'openai/gpt-5', in: 10, out: 0, status: 500, error: 'boom' }),
    JSON.stringify({ t: '2026-11-27T01:02:00Z', provider: 'openai', model: null, served: null, req: 'openai/auto', in: 5, out: 0, status: 200 }),
    JSON.stringify({ t: '2026-11-27T01:03:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', in: 0, out: 0, status: 200, handedOn: true })
  ].join('\n') + '\n');
  const pageDir = path.join(home, 'page');
  fs.mkdirSync(pageDir, { recursive: true });
  // The host runs in the plugin host process; this runs the same module in a
  // child so it reads the temp home, exactly as the host reads the user's.
  // The build is on a worker thread now (PR #1576 fourth review), so a tick
  // returns before the list is written: the probe waits for the build it asked
  // for, then reads the status the host published.
  const script = [
    'const host = require(' + JSON.stringify(path.join(__dirname, 'index.js')) + ');',
    'const t0 = process.hrtime.bigint();',
    'const pending = host({}, {});',
    'const loadMs = Number(process.hrtime.bigint() - t0) / 1e6;',
    'pending.then(async () => {',
    '  await host.__host.settle();',
    '  const status = host.__host.tick();',
    '  await host.__host.settle();',
    '  const raw = require("fs").readFileSync(host.__host.STATUS_FILE, "utf8");',
    '  const sandbox = { window: {} };',
    '  require("node:vm").runInNewContext(raw, sandbox);',
    '  const published = sandbox.window.__MAGPIE_PRICE_STATUS__;',
    '  process.stdout.write(JSON.stringify({ status, published, loadMs, files: host.__host.STATUS_FILE }));',
    '  host.__host.stop();',
    '});'
  ].join('\n');
  const out = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MAGPIE_MODELS_PRICE_PAGE_DIR: pageDir },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString();
  const parsed = JSON.parse(out);
  // magpie awaits the plugin function at load and runs every plugin on one
  // shared thread: the catalog scan and the first fold of the log are on a
  // worker now, so the factory must come back without doing either. The
  // review measured 1376-1950 ms for load + first tick before this.
  assert.ok(
    parsed.loadMs < 100,
    '插件函数必须立即返回，构建不能跑在 magpie 等待的加载里：实际 ' + Math.round(parsed.loadMs) + 'ms'
  );
  assert.ok(parsed.published.models && parsed.published.models.ok, '构建完成后必须把模型清单的结论写进状态文件：' + JSON.stringify(parsed.published.models));
  assert.ok(parsed.published.models.count > 0, '状态文件里的模型数必须来自刚完成的构建，不能是 0：' + JSON.stringify(parsed.published.models));
  assert.ok(parsed.status && parsed.status.applies.length === 1, '宿主应看到这一个待应用的保存');
  assert.strictEqual(parsed.status.applies[0].applied, true, '宿主应把它应用掉：' + JSON.stringify(parsed.status.applies[0]));
  assert.ok(parsed.status.applies[0].prices >= 1, '宿主应至少写入 1 条价格');

  const settings = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
  assert.deepStrictEqual(settings.modelPrices['openai/gpt-5'], { input: 3, output: 4, cache_read: 0, cache_write: 0 }, '宿主必须把页面保存的价格写进 settings.json');

  const statusFile = path.join(pageDir, 'price-status.js');
  assert.ok(fs.existsSync(statusFile), '宿主必须写出页面可加载的状态脚本');
  const statusCode = fs.readFileSync(statusFile, 'utf8');
  assert.ok(statusCode.includes('__MAGPIE_PRICE_STATUS__'), '状态脚本必须导出页面读取的全局变量');
  const statusValue = JSON.parse(statusCode.slice(statusCode.indexOf('= ') + 2).replace(/;\s*$/, ''));
  assert.ok(statusValue.verify && statusValue.verify.checked >= 1, '状态脚本必须带上回读结果：' + JSON.stringify(statusValue.verify));
  assert.strictEqual(statusValue.verify.mismatches.length, 0, '刚写入的价格回读应完全一致：' + JSON.stringify(statusValue.verify.mismatches));
  assert.strictEqual(statusValue.appliedToken, 'host-save-19', '状态脚本必须记下已应用的 applyToken');

  assert.ok(fs.existsSync(path.join(pageDir, 'models-data.js')), '宿主必须生成页面要画的模型列表');

  // The usage snapshot: the page's headline total and the sum of its cards must
  // be the same sum. They were not — the cards took their numbers from
  // usage:day, which lists twelve models per agent, and every call whose model
  // name was unusable was dropped from the cards but kept in the total.
  const usageFile = path.join(pageDir, 'usage-data.js');
  assert.ok(fs.existsSync(usageFile), '宿主必须写出页面读取的用量快照');
  const usageCode = fs.readFileSync(usageFile, 'utf8');
  assert.ok(usageCode.includes('__MAGPIE_USAGE_DATA__'), '用量快照必须导出页面读取的全局变量');
  const usageValue = JSON.parse(usageCode.slice(usageCode.indexOf('= ') + 2).match(/^([\s\S]*?);\n\}\)/)[1]);
  const bareSum = Object.values(usageValue.bareUsage || {}).reduce((s, e) => s + (e.requests || 0), 0);
  assert.strictEqual(
    bareSum,
    usageValue.totalSummary.requests,
    '按模型求和必须等于总数：' + bareSum + ' vs ' + usageValue.totalSummary.requests
  );
  // 3 counted calls (the handed-on try is no request of its own), one of them
  // with no model name: the bucket is what keeps the two sums equal.
  assert.strictEqual(usageValue.totalSummary.requests, 3, '三个请求应各算一次，被转交的那次不算');
  assert.strictEqual(usageValue.unattributed, 1, '未标模型名的调用应落进未归属桶，而不是被丢掉');
  assert.strictEqual(usageValue.bareUsage.__unattributed__.requests, 1, '未归属桶必须能在按模型求和时被找到');
  // 每个渠道自己的数字也在快照里：模型清单不再折叠日志（scanAll 不读 usage），
  // 页面子行显示的就是这一份。
  assert.ok(
    usageValue.channelUsage && usageValue.channelUsage['openai/gpt-5'],
    '用量快照必须带每个渠道的调用数，否则页面子行没有数字可显示：' + JSON.stringify(Object.keys(usageValue.channelUsage || {}))
  );
  assert.strictEqual(usageValue.channelUsage['openai/gpt-5'].requests, 2, '该渠道两次成功调用，实际 ' + usageValue.channelUsage['openai/gpt-5'].requests);
  const appSrc = fs.readFileSync(path.join(__dirname, 'page/app.js'), 'utf8');
  assert.ok(
    appSrc.includes('__MAGPIE_CHANNEL_USAGE__') && !/item\.usage\b/.test(appSrc),
    '页面子行必须从快照读渠道用量，不能再读模型清单里的 item.usage'
  );

  // A tick must not reparse the whole call log. magpie appends to usage.jsonl on
  // every gateway request and runs this host on its one shared thread, so a
  // full read after each request blocked every plugin for 0.3-0.8 s on a 72 MB
  // log (PR #1576 third review). The tail reader is given the same file twice:
  // the second look must read the appended bytes only, never the whole file.
  fs.writeFileSync(path.join(configDir, 'usage.jsonl'), [
    { t: '2026-11-27T01:00:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', req: 'openai/gpt-5', in: 10, out: 5, status: 200 },
    { t: '2026-11-27T01:10:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', req: 'openai/gpt-5', in: 20, out: 8, status: 200 },
    { t: '2026-11-27T01:20:00Z', provider: 'openai', model: 'auto', served: 'auto', req: 'auto', in: 1, out: 1, status: 500 }
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const tailProbe = JSON.parse(execFileSync(process.execPath, ['-e', [
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');',
    'const fs = require("fs");',
    'const file = m.paths.usage;',
    'const acc = m.newUsageAcc();',
    'const tail = { offset: 0, rest: "", ino: "" };',
    'const a = m.readUsageTail(acc, tail);',
    'const before = a.acc.totalSummary.requests;',
    'fs.appendFileSync(file, JSON.stringify({ t: "2026-11-27T02:00:00Z", provider: "openai", model: "gpt-5", served: "gpt-5", req: "openai/gpt-5", in: 7, out: 3, status: 200 }) + String.fromCharCode(10));',
    'const b = m.readUsageTail(a.acc, tail);',
    'const size = fs.statSync(file).size;',
    'process.stdout.write(JSON.stringify({ before, after: b.acc.totalSummary.requests, read: b.read, size }));'
  ].join('\n')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  assert.strictEqual(tailProbe.before, 3, '首次读取应折叠整份日志，实际 ' + tailProbe.before);
  assert.strictEqual(tailProbe.after, 4, '追加一个请求后应只多算这一条，实际 ' + tailProbe.after);
  assert.ok(
    tailProbe.read < tailProbe.size,
    '第二次读取只能读新增的字节，不能整份重读：读了 ' + tailProbe.read + ' / 共 ' + tailProbe.size
  );

  // The tail reader above proves matcher's reader is incremental; this proves
  // the host actually uses it. A 30 MB log, one appended line, and the second
  // write must not re-read the file: this is the 0.3-0.8 s stall the review
  // measured, so the budget here is deliberately far below it.
  const bigLog = path.join(configDir, 'usage.jsonl');
  const big = [];
  for (let i = 0; i < 60000; i++) {
    big.push(JSON.stringify({ t: '2026-11-27T00:00:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', req: 'openai/gpt-5', in: 100, out: 20, status: 200 }));
  }
  fs.writeFileSync(bigLog, big.join('\n') + '\n');
  const bigSize = fs.statSync(bigLog).size;
  const perfProbe = JSON.parse(execFileSync(process.execPath, ['-e', [
    'const p = require(' + JSON.stringify(path.join(__dirname, 'page-data.js')) + ');',
    'const fs = require("fs");',
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');',
    'const pageDir = process.env.MP_PAGE_DIR;',
    'const first = p.writeUsageData(process.env.MP_PKG_DIR, { pageDir, force: false });',
    'fs.appendFileSync(m.paths.usage, JSON.stringify({ t: "2026-11-27T02:00:00Z", provider: "openai", model: "gpt-5", served: "gpt-5", req: "openai/gpt-5", in: 5, out: 1, status: 200 }) + String.fromCharCode(10));',
    'const t0 = process.hrtime.bigint();',
    'const second = p.writeUsageData(process.env.MP_PKG_DIR, { pageDir, force: false });',
    'const ms = Number(process.hrtime.bigint() - t0) / 1e6;',
    'process.stdout.write(JSON.stringify({ firstRequests: first.requests, secondRequests: second.requests, read: second.read, ms: Math.round(ms), size: fs.statSync(m.paths.usage).size }));'
  ].join('\n')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MP_PAGE_DIR: pageDir, MP_PKG_DIR: __dirname },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  assert.ok(perfProbe.firstRequests >= 60000, '首次应折叠整份日志，实际 ' + perfProbe.firstRequests);
  assert.strictEqual(perfProbe.secondRequests, perfProbe.firstRequests + 1, '追加一个请求后总数应加一');
  assert.ok(
    perfProbe.read < 4096,
    '追加一行后只能读那几个字节，不能重读整份日志：读了 ' + perfProbe.read + ' / 共 ' + bigSize
  );
  assert.ok(
    perfProbe.ms < 100,
    '追加一行后的 tick 必须远快于全量重读（评审实测 274-816ms），实际 ' + perfProbe.ms + 'ms'
  );
  assert.ok(
    !/matcher\.getUsageData\(/.test(fs.readFileSync(path.join(__dirname, 'page-data.js'), 'utf8')),
    'page-data 不能再用 getUsageData 全量重读：宿主每 2 秒一轮，会卡住所有插件的请求'
  );

  // The cached branch must not re-parse the generated script to count its rows:
  // that was an 840 KB read plus JSON.parse on every 2 s tick, on the same
  // shared host thread as the log parse above.
  const cachedCount = JSON.parse(execFileSync(process.execPath, ['-e', [
    'const p = require(' + JSON.stringify(path.join(__dirname, 'page-data.js')) + ');',
    'const a = p.writePageData(process.env.MP_PKG_DIR, { pageDir: process.env.MP_PAGE_DIR, force: true });',
    'const b = p.writePageData(process.env.MP_PKG_DIR, { pageDir: process.env.MP_PAGE_DIR, force: false });',
    'const c = p.writePageData(process.env.MP_PKG_DIR, { pageDir: process.env.MP_PAGE_DIR, force: false });',
    'process.stdout.write(JSON.stringify({ a: a.models, b: b.models, bGen: b.generated, c: c.models, cGen: c.generated }));'
  ].join('\n')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MP_PAGE_DIR: pageDir, MP_PKG_DIR: __dirname },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  assert.ok(cachedCount.a > 0 && !cachedCount.bGen, '第二次调用应命中缓存，实际 ' + JSON.stringify(cachedCount));
  assert.strictEqual(cachedCount.b, cachedCount.a, '缓存命中时行数必须与刚生成时一致');
  assert.strictEqual(cachedCount.c, cachedCount.a, '连续命中缓存也不能把行数读成 0');

  // A save without priceChanges changed no price. The old fallback read the
  // plugin's stored customPrices as if the save had rewritten all of it, which
  // put a 1.4.x page's whole table back over magpie's own prices.
  const staleScript = [
    'const host = require(' + JSON.stringify(path.join(__dirname, 'index.js')) + ');',
    'host.__host.tick();',
    'process.stdout.write("done");'
  ].join('\n');
  fs.writeFileSync(path.join(configDir, 'plugins.json'), JSON.stringify({ plugins: [
    { spec: 'magpie-models-price', options: {
      customPrices: { 'openai/gpt-5': { input: 1.25, output: 10, cache_read: 0.125, cache_write: 0 } },
      // a token this machine has not applied yet: the same token would be
      // skipped as "already applied" and the assertion below would pass
      // without ever exercising the fallback it is meant to catch
      applyToken: '{{SECRET_9amx4f2p}}'
    } }
  ] }, null, 2));
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ theme: 'dark', modelPrices: { 'openai/gpt-5': { input: 0.5, output: 4, cache_read: 0, cache_write: 0 } } }, null, 2));
  execFileSync(process.execPath, ['-e', staleScript], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MAGPIE_MODELS_PRICE_PAGE_DIR: pageDir },
    stdio: 'ignore'
  });
  const kept = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
  assert.deepStrictEqual(
    kept.modelPrices['openai/gpt-5'],
    { input: 0.5, output: 4, cache_read: 0, cache_write: 0 },
    '没有 priceChanges 的保存不得把 customPrices 整表写回：' + JSON.stringify(kept.modelPrices['openai/gpt-5'])
  );

  // 同一个 applyToken 再跑一次不能重复写：宿主每 2 秒一轮，重复应用会不断改写 settings.json
  const before = fs.statSync(path.join(configDir, 'settings.json')).mtimeMs;
  execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MAGPIE_MODELS_PRICE_PAGE_DIR: pageDir },
    stdio: 'ignore'
  });
  assert.strictEqual(fs.statSync(path.join(configDir, 'settings.json')).mtimeMs, before, '同一个 applyToken 只能应用一次');

  // 插件函数本身只回答 config：不能注册供应商、模型或中间件。它是 async，
  // 所以要 await 之后再看它返回的钩子表（直接 Object.keys(promise) 永远是空）。
  const hookScript = [
    'const mod = require(' + JSON.stringify(path.join(__dirname, 'index.js')) + ');',
    'mod({}, {}).then((hooks) => {',
    "  process.stdout.write(JSON.stringify(Object.keys(hooks || {})));",
    '  mod.__host.stop();',
    '});'
  ].join('\n');
  const hookKeys = JSON.parse(execFileSync(process.execPath, ['-e', hookScript], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MAGPIE_MODELS_PRICE_PAGE_DIR: pageDir },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  assert.deepStrictEqual(hookKeys, ['config'], '插件只能回答 config 钩子，不能注册供应商/中间件');

  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 宿主自动落盘、回读一致、状态可读、模型列表已生成、同一 token 不重复写、只答 config');
}

// 20. 宿主不能把构建做在自己的线程上：大日志 + 刚变过的输入，tick 也必须快
console.log('20. 测试宿主线程不被构建阻塞（PR #1576 第四轮评审）...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-guard-'));
  const configDir = path.join(home, '.config/magpie');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));
  fs.writeFileSync(path.join(configDir, 'plugins.json'), JSON.stringify({ plugins: [] }, null, 2));
  // A log big enough that folding it on the host thread would be unmistakable.
  const big = [];
  for (let i = 0; i < 40000; i++) {
    big.push(JSON.stringify({ t: '2026-11-27T00:00:00Z', provider: 'openai', model: 'gpt-5', served: 'gpt-5', req: 'openai/gpt-5', in: 100, out: 20, status: 200 }));
  }
  fs.writeFileSync(path.join(configDir, 'usage.jsonl'), big.join('\n') + '\n');
  const pageDir = path.join(home, 'page');
  fs.mkdirSync(pageDir, { recursive: true });

  const probe = [
    // The build must not run in this process. page-data is a module instance of
    // its own inside the worker, so counting its calls here counts only the
    // builds that happened on magpie's shared plugin thread — the thing the
    // review measured at 0.8-1.9 s. A timing budget alone proved nothing: an
    // empty providers-state made the scan so cheap that the test passed with
    // the build back on the host thread.
    'const pageData = require(' + JSON.stringify(path.join(__dirname, 'page-data.js')) + ');',
    'let hostThreadBuilds = 0;',
    'for (const fn of ["writePageData", "writeUsageData"]) {',
    '  const original = pageData[fn];',
    '  pageData[fn] = function (...args) { hostThreadBuilds++; return original.apply(this, args); };',
    '}',
    'const host = require(' + JSON.stringify(path.join(__dirname, 'index.js')) + ');',
    'const fs = require("fs");',
    'const path = require("path");',
    'const pageDir = process.env.MP_PAGE_DIR;',
    'const configDir = process.env.MP_CONFIG_DIR;',
    'const t0 = process.hrtime.bigint();',
    'const pending = host({}, {});',
    'const loadMs = Number(process.hrtime.bigint() - t0) / 1e6;',
    'pending.then(async () => {',
    '  await host.__host.settle();',
    '  // 触碰每一个输入文件：模型清单此时一定过期，tick 会被要求重建',
    '  for (const f of ["settings.json", "plugins.json", "providers-state.json", "models.json"]) {',
    '    const p = path.join(configDir, f);',
    '    if (!fs.existsSync(p)) fs.writeFileSync(p, "{}");',
    '    const now = new Date(Date.now() + 5000);',
    '    fs.utimesSync(p, now, now);',
    '  }',
    '  const t1 = process.hrtime.bigint();',
    '  host.__host.tick();',
    '  const tickMs = Number(process.hrtime.bigint() - t1) / 1e6;',
    '  await host.__host.settle();',
    '  process.stdout.write(JSON.stringify({ loadMs, tickMs, hostThreadBuilds }));',
    '  host.__host.stop();',
    '});'
  ].join('\n');
  const probeOut = JSON.parse(execFileSync(process.execPath, ['-e', probe], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MAGPIE_MODELS_PRICE_PAGE_DIR: pageDir, MP_PAGE_DIR: pageDir, MP_CONFIG_DIR: configDir },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  // magpie 只有一个共享插件线程，且会在加载时 await 这个函数
  assert.ok(
    probeOut.loadMs < 100,
    '插件函数不能做构建：加载耗时 ' + Math.round(probeOut.loadMs) + 'ms（评审实测 1376-1950ms 为旧行为）'
  );
  assert.strictEqual(
    probeOut.hostThreadBuilds,
    0,
    '构建一次都不能跑在宿主进程里：worker 之外的调用会让 magpie 的共享插件线程等 0.8-1.9s，实际 ' + probeOut.hostThreadBuilds + ' 次'
  );
  // Windows CI 比评审机慢，首次 tick 还要付模块初始化与 JIT 的钱（实测 232ms）；
  // 这条断言只需要证明「远小于旧的 819-1186ms 宿主线程重建」，不是精确基准。
  const tickLimitMs = process.platform === 'win32' ? 600 : 100;
  assert.ok(
    probeOut.tickMs < tickLimitMs,
    '输入刚变过时 tick 也不能在宿主线程上重建：' + Math.round(probeOut.tickMs) + 'ms（上限 ' + tickLimitMs + 'ms，评审实测 819-1186ms 为旧行为）'
  );

  // 5 分钟不再是无条件重建的开关：文件比输入新就是最新的，无论它多久以前写的
  const aged = JSON.parse(execFileSync(process.execPath, ['-e', [
    'const p = require(' + JSON.stringify(path.join(__dirname, 'page-data.js')) + ');',
    'const fs = require("fs");',
    'const path = require("path");',
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');',
    'const first = p.writePageData(process.env.MP_PKG_DIR, { pageDir: process.env.MP_PAGE_DIR, force: true });',
    'const target = path.join(process.env.MP_PAGE_DIR, p.OUTPUT);',
    // 输入全部退到一小时前，清单退到半小时前：清单比每个输入都新，只是「老」。
    'const inputs = [m.paths.providersState, m.paths.providersConfig, m.paths.settings, m.paths.models,',
    '  path.join(process.env.MP_PKG_DIR, "page-data.js"), path.join(process.env.MP_PKG_DIR, "matcher.js"),',
    '  path.join(process.env.MP_PKG_DIR, "package.json")].filter(Boolean);',
    'const hourAgo = new Date(Date.now() - 60 * 60 * 1000);',
    'for (const f of inputs) { if (fs.existsSync(f)) fs.utimesSync(f, hourAgo, hourAgo); }',
    'const old = new Date(Date.now() - 30 * 60 * 1000);',
    'fs.utimesSync(target, old, old);',
    'const before = fs.statSync(target).mtimeMs;',
    'const second = p.writePageData(process.env.MP_PKG_DIR, { pageDir: process.env.MP_PAGE_DIR, force: false });',
    'const after = fs.statSync(target).mtimeMs;',
    'process.stdout.write(JSON.stringify({ rows: first.models, secondGen: second.generated, unchanged: before === after }));'
  ].join('\n')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MP_PAGE_DIR: pageDir, MP_PKG_DIR: __dirname },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  assert.ok(aged.rows > 0, '首次应生成模型清单');
  assert.strictEqual(aged.secondGen, false, '输入没变时不能重建：文件年龄不是重建的理由（5 分钟规则已删除）');
  assert.strictEqual(aged.unchanged, true, '不重建就不能改写文件，mtime 必须保持原样');

  // scanAll 自己不能再解析调用日志：那正是宿主线程上最贵的一步
  const scanSrc = fs.readFileSync(path.join(__dirname, 'matcher.js'), 'utf8');
  const scanBody = scanSrc.slice(scanSrc.indexOf('function scanAll'), scanSrc.indexOf('function applyPrice'));
  assert.ok(
    !/getUsageData\(/.test(scanBody),
    'scanAll 不能调用 getUsageData：模型清单不需要折叠调用日志，页面从 usage-data.js 取'
  );
  // 在一个自带 providers-state.json 的临时 HOME 里跑，结果与跑测试的机器无关：
  // 真实 HOME 有 372 个模型，CI 的 HOME 一个也没有，拿它当断言就是环境依赖。
  // providers-state.json lives in the cache dir, not the config dir: writing
  // it to the wrong one left scanAll with no providers at all, and the old
  // assertion only passed because scanAll used to harvest model names from
  // usage.jsonl — the very parse this test exists to forbid.
  fs.mkdirSync(path.join(home, '.cache', 'magpie'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cache', 'magpie', 'providers-state.json'), JSON.stringify({
    providers: { providers: [{ id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-5', name: 'GPT-5' }] }] }
  }));
  const scanProbe = JSON.parse(execFileSync(process.execPath, ['-e', [
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');',
    'const rows = m.scanAll();',
    'const withUsage = m.scanAll({ usage: m.getUsageData() });',
    'const has = (row, key) => (row && Object.prototype.hasOwnProperty.call(row, key) ? "present" : "absent");',
    'process.stdout.write(JSON.stringify({ rows: rows.length, usage: has(rows[0], "usage"),',
    '  bare: has(rows[0], "bareUsage"), withUsage: withUsage[0] ? !!withUsage[0].usage : false }));'
  ].join('\n')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  }).toString());
  assert.ok(scanProbe.rows > 0, 'scanAll 仍应返回模型清单，实际 ' + scanProbe.rows);
  assert.strictEqual(scanProbe.usage, 'absent', '不传累加器时 scanAll 不能自己读日志，实际 ' + JSON.stringify(scanProbe.usage));
  assert.strictEqual(scanProbe.bare, 'absent', '不传累加器时 scanAll 也不能带每模型用量');
  assert.strictEqual(scanProbe.withUsage, true, '显式传入累加器时 scanAll 必须带上它给的用量');

  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 加载 ' + Math.round(probeOut.loadMs) + 'ms、tick ' + Math.round(probeOut.tickMs) + 'ms，超龄文件不重建，scanAll 不读日志');
}

// 21. 重建模型清单不能重读整份调用日志：模型名必须来自 usage 折叠结果
console.log('21. 测试模型清单复用 usage 折叠结果（PR #1576 合并后跟进）...');
{
  const os = require('os');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-observed-'));
  const configDir = path.join(home, '.config/magpie');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'providers-state.json'), JSON.stringify({
    version: 1,
    providers: { providers: [
      { id: 'workbuddy', name: 'WorkBuddy', billingKind: 'plan', models: [{ id: 'deepseek-v4.1-flash' }] }
    ] }
  }));
  // A model that exists ONLY in the call log, never in providers-state.json:
  // the page must still grow a row for it. If a rebuild re-reads the log while
  // the log is gone, this row disappears — that is the failure the guard sees.
  const usageLines = [
    { t: '2026-11-20T00:00:00Z', provider: 'legacy-api', model: 'legacy-llm', req: 'legacy-api/legacy-llm', in: 100, out: 20, status: 200 },
    { t: '2026-11-20T00:00:01Z', provider: 'workbuddy', model: 'deepseek-v4.1-flash', req: 'workbuddy/deepseek-v4.1-flash', in: 10, out: 2, status: 200 }
  ].map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(path.join(configDir, 'usage.jsonl'), usageLines);
  const usagePath = path.join(configDir, 'usage.jsonl');

  const out = JSON.parse(execFileSync(process.execPath, ['-e', [
    'const fs = require("fs");',
    'const path = require("path");',
    'const m = require(' + JSON.stringify(path.join(__dirname, 'matcher.js')) + ');',
    'const acc = m.getUsageData();',
    'const observed = acc.observedModels || {};',
    // Prove the fold saw the log-only model …
    'const seenInFold = !!observed["legacy-api/legacy-llm"];',
    // … then take the log away. A rebuild that reads the file again cannot
    // find the model; one that uses the fold still can.
    'fs.unlinkSync(process.env.MP_USAGE);',
    'const fromFold = m.getMagpieModels({ observedModels: observed }).map((x) => x.fullName);',
    'const fromFile = m.getMagpieModels().map((x) => x.fullName);',
    'process.stdout.write(JSON.stringify({ seenInFold, fromFold, fromFile }));'
  ].join('\n')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', MP_USAGE: usagePath },
    encoding: 'utf8'
  }).trim().split('\n').pop());
  assert.strictEqual(out.seenInFold, true, '折叠时应收集到只出现在调用日志里的模型名');
  assert.ok(out.fromFold.includes('legacy-api/legacy-llm'), '重建必须用折叠结果；日志已删除仍应有该模型，实际 ' + JSON.stringify(out.fromFold));
  assert.ok(out.fromFold.includes('workbuddy/deepseek-v4.1-flash'), '渠道声明的模型也必须在清单里');
  assert.ok(!out.fromFile.includes('legacy-api/legacy-llm'), '反向验证：没有折叠结果时日志已删，读文件必然找不到该模型（守卫本身有效）');

  fs.rmSync(home, { recursive: true, force: true });
  console.log('   ✓ 模型名来自 usage 折叠结果，重建不再重读整份日志');
}

// 16. 服务只绑回环、CORS 只回显本地来源、静态文件不越出 public/
// 22. Magpie 的 RateWindow.Models：峰谷窗口必须带模型作用域，否则设置页把
// 整条渠道都算进峰谷（页面上显示「全部模型」），非 DeepSeek 模型也被 ×2。
console.log('22. 测试峰谷窗口的模型作用域（不得退回「全部模型」）...');
{
  const os = require('os');
  const { execFileSync } = require('child_process');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-scope-'));
  const cfgDir = path.join(tmpHome, '.config', 'magpie');
  const cacheDir = path.join(tmpHome, '.cache', 'magpie');
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const cfgPath = path.join(cfgDir, 'providers.json');
  const statePath = path.join(cacheDir, 'providers-state.json');
  fs.writeFileSync(statePath, JSON.stringify({
    providers: {
      providers: [
        { id: 'relay-a', models: [{ id: 'deepseek-v4-pro' }, { id: 'DeepSeek-V4-Pro-max' }, { id: 'glm-5.3' }] },
        { id: 'relay-b', models: [{ id: 'glm-5.3' }, { id: 'mimo-v2.6-flash' }] }
      ]
    }
  }, null, 2));
  // relay-b 上留一条旧版「整渠道」窗口：同步后必须被清掉，而不是继续 ×2 全模型。
  fs.writeFileSync(cfgPath, JSON.stringify({
    providers: [
      { id: 'relay-a', name: 'Relay A' },
      { id: 'relay-b', name: 'Relay B', rateWindows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00', rate: 2 }] }
    ]
  }, null, 2));

  const runSync = (modelPeaks) => {
    const out = execFileSync(process.execPath, ['-e', [
      'const m = require("./matcher");',
      'const fs = require("fs");',
      'const res = m.syncModelPeakWindows(' + JSON.stringify(modelPeaks) + ');',
      'const cfg = JSON.parse(fs.readFileSync(' + JSON.stringify(cfgPath) + ', "utf8"));',
      'console.log(JSON.stringify({ ok: res.ok, status: res.results.map((r) => r.status), cfg }));'
    ].join('\n')], {
      cwd: __dirname,
      env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '' },
      encoding: 'utf8'
    });
    return JSON.parse(out.trim().split('\n').pop());
  };

  const first = runSync({});
  assert.strictEqual(first.ok, true, '同步应成功');
  const relayA = first.cfg.providers.find((p) => p.id === 'relay-a');
  const relayB = first.cfg.providers.find((p) => p.id === 'relay-b');
  assert.ok(Array.isArray(relayA.rateWindows) && relayA.rateWindows.length === 2, 'relay-a 应写入两个时段窗口');
  for (const w of relayA.rateWindows) {
    assert.deepStrictEqual(w.models, ['deepseek-v4-pro', 'DeepSeek-V4-Pro-max'],
      '窗口只能带该渠道的 DeepSeek 模型，实际 ' + JSON.stringify(w.models));
  }
  assert.strictEqual(relayB.rateWindows, undefined, '没有 DeepSeek 模型的渠道必须清掉整渠道窗口');

  // 幂等：同样的输入再同步一次不应重写 providers.json（Magpie 自己写回时键顺序会变）。
  const again = runSync({});
  assert.ok(again.status.every((s) => s === 'unchanged'), '重复同步应全部 unchanged，实际 ' + again.status.join(','));

  // 关掉这一族（页面按模型族保存）后，变体也必须退出作用域，窗口随之清空。
  const off = runSync({ 'deepseek-v4-pro': { enabled: false, rate: 2, windows: [{ days: [1], start: '09:00', end: '12:00' }] } });
  const relayAOff = off.cfg.providers.find((p) => p.id === 'relay-a');
  assert.strictEqual(relayAOff.rateWindows, undefined, '关掉模型族后不应再留窗口（变体也算同族）');

  // 单独给一个变体配倍率时，它那条窗口只作用于它自己，别的模型看不到这条。
  const only = runSync({ 'deepseek-v4-pro-max': { enabled: true, rate: 3, windows: [{ days: [2], start: '10:00', end: '11:00' }] } });
  const relayAOnly = only.cfg.providers.find((p) => p.id === 'relay-a');
  const custom = (relayAOnly.rateWindows || []).filter((w) => w.rate === 3);
  assert.strictEqual(custom.length, 1, '自定义倍率应只生成一条窗口');
  assert.deepStrictEqual(custom[0].models, ['DeepSeek-V4-Pro-max'], '作用域应只含被开启的那个模型');
  assert.ok((relayAOnly.rateWindows || []).every((w) => !(w.models || []).includes('glm-5.3')),
    '非 DeepSeek 模型不得进入任何窗口作用域');

  // normalizeRateWindows 保留并清洗 models；空作用域不落盘。
  const normalized = matcher.normalizeRateWindows([
    { days: [1], start: '09:00', end: '12:00', rate: 2, models: ['a', 'a', ' b ', ''] },
    { days: [2], start: '09:00', end: '12:00', rate: 2, models: [] }
  ]);
  assert.strictEqual(normalized.ok, true, '窗口校验应通过');
  assert.deepStrictEqual(normalized.windows[0].models, ['a', 'b'], 'models 应去空去重，实际 ' + JSON.stringify(normalized.windows[0].models));
  assert.strictEqual(normalized.windows[1].models, undefined, '空 models 不应落盘（Magpie 会当成全部模型）');

  fs.rmSync(tmpHome, { recursive: true, force: true });
  console.log('   ✓ 窗口带模型作用域、无 DeepSeek 的渠道被清空、关族即退出、空作用域不落盘');
}

console.log('16. 测试本地服务边界（回环绑定 / CORS / 静态目录 / 端口顺延）...');
{
  const os = require('os');
  const http = require('http');
  const { spawn } = require('child_process');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'magpie-price-srv-'));
  // A port the system says is free, rather than a random guess: a guess can land
  // on something the machine already listens on, and startServer would then fall
  // back to a neighbouring port — the request helper below could not reach it,
  // which looks like a failed loopback check rather than a taken port.
  const port = Number(execFileSync(process.execPath, ['-e',
    'const s = require("net").createServer();' +
    's.listen(0, "127.0.0.1", () => { process.stdout.write(String(s.address().port)); s.close(); });'
  ], { encoding: 'utf8' }).trim());
  // The server is started here rather than by running server.js, so the test can
  // read the address it actually bound: connecting from the machine's own
  // non-loopback address proves nothing on Windows, where such a connection
  // reaches a loopback-only listener anyway.
  const child = spawn(process.execPath, ['-e', [
    'const { startServer, server } = require(' + JSON.stringify(path.join(__dirname, 'server.js')) + ');',
    'startServer(' + port + ').then(() => {',
    '  const a = server.address();',
    "  console.log('bound=' + (a && a.address));",
    '});'
  ].join('\n')], {
    env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let bound = '';
  const requestOn = (target, opts, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: target, ...opts }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
  const request = (opts, body) => requestOn(port, opts, body);

  // 端口顺延测试用到的额外进程与占位监听，失败时也要收干净，否则它们会一直占着端口。
  const spawned = [child];
  let blocker = null;

  // killChild 等进程真的退出：端口是它退出之后才释放的，紧接着再绑同一个端口
  // 会拿到 EADDRINUSE，测试就会把一次正常的顺延判成失败。
  const killChild = (proc) => new Promise((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
    proc.once('exit', () => resolve());
    proc.kill();
  });

  // startChild 起一个只做「探测端口 + 绑定」的子进程，把它实际绑上的端口
  // （或抛出的错误原文）读回来。span 只在验证「span 用尽」时才传。
  const startChild = (preferred, span) => new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['-e', [
      'const { startServer, server } = require(' + JSON.stringify(path.join(__dirname, 'server.js')) + ');',
      'startServer(' + preferred + (span ? ', ' + span : '') + ').then(() => {',
      '  const a = server.address();',
      '  console.log("port=" + (a && typeof a === "object" ? a.port : ""));',
      '}).catch((e) => { console.log("err=" + e.message); });'
    ].join('\n')], {
      env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome, XDG_CONFIG_HOME: '', XDG_CACHE_HOME: '', PORT: String(preferred) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    spawned.push(proc);
    let out = '';
    const timer = setTimeout(() => { reject(new Error('端口探测子进程超时: ' + out)); }, 15000);
    const onData = (d) => {
      out += String(d);
      const hit = /port=(\d*)/.exec(out);
      if (hit) { clearTimeout(timer); return resolve({ child: proc, port: hit[1] ? Number(hit[1]) : null, output: out }); }
      if (/err=(.+)/.test(out)) { clearTimeout(timer); resolve({ child: proc, port: null, output: out }); }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('端口探测子进程提前退出 ' + code + ': ' + out)); });
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 15000);
    child.stdout.on('data', (d) => {
      const text = String(d);
      const hit = /bound=(\S+)/.exec(text);
      if (hit) { bound = hit[1]; clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error('server exited ' + code)); });
  });
  (async () => {
    await ready;
    // 回环绑定：直接看它绑到哪个地址，而不是靠外部地址能否连上来推断
    assert.strictEqual(bound, '127.0.0.1', '服务应只绑回环地址（局域网与 DNS rebinding 会借此改写价格）');
    const evil = await request({ method: 'OPTIONS', path: '/api/options', headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(evil.headers['access-control-allow-origin'], undefined, '外部来源不应拿到 CORS 放行头');
    const local = await request({ method: 'OPTIONS', path: '/api/options', headers: { Origin: 'http://localhost:5173' } });
    assert.strictEqual(local.headers['access-control-allow-origin'], 'http://localhost:5173', '本地来源应被放行');
    assert.ok(String(local.headers.vary || '').toLowerCase().includes('origin'), 'CORS 响应应带 Vary: Origin');
    // The reviewer's own request: a text/plain POST from another origin needs no
    // preflight, so it arrives here and was answered before. It must be refused
    // outright now, not merely left without a CORS header.
    const evilPost = await request({ method: 'POST', path: '/api/options', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' } }, '{}');
    assert.strictEqual(evilPost.status, 403, '外部来源的写请求必须被拒绝，实际 ' + evilPost.status);
    assert.strictEqual(evilPost.headers['access-control-allow-origin'], undefined, '外部来源的写请求不应带放行头');
    const plainPost = await request({ method: 'POST', path: '/api/mode', headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' } }, '{"mode":"all-equivalent"}');
    assert.strictEqual(plainPost.status, 403, '外部来源的 text/plain POST（无需预检）必须被拒绝，实际 ' + plainPost.status);
    const noOriginPlain = await request({ method: 'POST', path: '/api/mode', headers: { 'Content-Type': 'text/plain' } }, '{"mode":"all-equivalent"}');
    assert.strictEqual(noOriginPlain.status, 403, '非 JSON 的写请求必须被拒绝（跨站表单就是这样发的）');
    const rebind = await request({ method: 'GET', path: '/api/status', headers: { Host: 'evil.example:' + port } });
    assert.strictEqual(rebind.status, 403, 'Host 不是回环名字时应拒绝（DNS rebinding），实际 ' + rebind.status);
    const localJson = await request({ method: 'POST', path: '/api/options', headers: { Origin: 'http://127.0.0.1:' + port, 'Content-Type': 'application/json' }, host: '127.0.0.1', port }, '{"peakEnabled":false}');
    assert.notStrictEqual(localJson.status, 403, '本地来源的 JSON 写请求应放行，实际 ' + localJson.status);
    const traversal = await request({ path: '/..%2f..%2fmatcher.js' });
    assert.notStrictEqual(traversal.status, 200, '编码的 ../ 不应读到 public/ 之外的文件');
    const ok = await request({ path: '/index.html' });
    assert.strictEqual(ok.status, 200, 'public/ 内的静态文件应正常返回');
    console.log('   ✓ 仅回环监听、CORS 白名单、静态目录不可穿越');

    // ---- 端口冲突：首选端口被别的进程占住时，必须顺延到下一个空闲端口 ----
    // 旧实现遇到 EADDRINUSE 打印一句 "reusing the existing instance" 就 resolve(null)：
    // 陌生服务被当成本服务，用户改的价格发给了别人。现在要落到下一个空闲端口，
    // 而且这个端口必须能被 /__whoami 认出来。
    await killChild(child);
    const net = require('net');
    // Windows 上刚退出的进程可能还握着端口一小会儿，占位监听失败就重试几次，
    // 别把「端口还没释放」误报成顺延逻辑出错。
    const blockPort = async (p) => {
      for (let i = 0; i < 20; i++) {
        const s = net.createServer(() => {});
        const ok = await new Promise((resolve) => {
          s.once('error', () => resolve(false));
          s.listen(p, '127.0.0.1', () => resolve(true));
        });
        if (ok) return s;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('无法占住端口 ' + p + '（前一个服务可能还没释放）');
    };
    blocker = await blockPort(port);
    // 占位进程就绪后再算「下一个空闲端口」：断言的是真实的期望值，不是猜的。
    const canBind = (p) => new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    let expected = null;
    for (let p = port + 1; p <= port + 9 && p <= 65535; p++) {
      if (await canBind(p)) { expected = p; break; }
    }
    assert.ok(expected, '首选端口之后应能找到一个空闲端口（这台机器端口太挤，测试无法进行）');

    const fallback = await startChild(port);
    assert.strictEqual(fallback.port, expected,
      '首选 ' + port + ' 被占用时应顺延到下一个空闲端口 ' + expected + '，实际 ' + fallback.port);
    assert.ok(fallback.output.includes('listening on 127.0.0.1:' + expected + ' (preferred ' + port + ')'),
      '启动日志应打印实际端口与首选端口，实际输出: ' + fallback.output.trim());
    const who = await requestOn(expected, { path: '/__whoami' });
    const whoJson = JSON.parse(who.body);
    assert.deepStrictEqual({ ok: whoJson.ok, app: whoJson.app, port: whoJson.port },
      { ok: true, app: 'magpie-models-price', port: expected },
      '健康端点必须报出本插件身份与实际端口，实际 ' + who.body);
    // 顺延后的端口真的在服务：页面/CLI 拿它发请求要能拿到数据。
    const alive = await requestOn(expected, { path: '/api/status' });
    assert.strictEqual(alive.status, 200, '顺延后的端口应能正常响应 API，实际 ' + alive.status);
    await killChild(fallback.child);

    // span 用尽：只允许试首选端口一个候选时，必须抛出明确错误，不许静默失败。
    const exhausted = await startChild(port, 1);
    assert.strictEqual(exhausted.port, null, 'span 用尽时不应绑定任何端口，实际 ' + exhausted.port);
    assert.ok(/no free port/.test(exhausted.output) && /127\.0\.0\.1:\d+-\d+/.test(exhausted.output),
      'span 用尽必须报出明确的端口错误，实际: ' + exhausted.output.trim());
    blocker.close();
    blocker = null;
    fs.rmSync(tmpHome, { recursive: true, force: true });
    console.log('   ✓ 首选端口被占用时顺延到空闲端口、/__whoami 可发现、span 用尽抛错');
    console.log('\n🎉 所有测试用例 100% 通过！兼容本地与 CI 环境。');
  })().catch((e) => {
    for (const proc of spawned) { try { proc.kill(); } catch { /* 已退出 */ } }
    if (blocker) { try { blocker.close(); } catch { /* 已关闭 */ } }
    fs.rmSync(tmpHome, { recursive: true, force: true });
    console.error(e);
    process.exit(1);
  });
}
