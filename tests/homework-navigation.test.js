'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ApiClient = require('../main/apiClient');

const rootDir = path.join(__dirname, '..');
const navigationSource = fs.readFileSync(path.join(rootDir, 'renderer/common/homework-navigation.js'), 'utf8');
const jumpSource = fs.readFileSync(path.join(rootDir, 'renderer/homeworkJump/homeworkJump.js'), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
const success = (data) => ({ code: 200, data: { code: '10000', ...data } });
const parseTarget = (target) => new URL(target, 'https://local.test/renderer/homeworkJump/index.html');
const inputs = { homeworkId: '12345', modifyNum: '2', homeworkType: 7, statu: 4, isShowAnswer: 0, from: 'homeworkJump' };

function navigation(overrides = {}) {
  const calls = [];
  const api = {
    getHomeworkCardInfo: async () => success({ isShowAnswer: 0, materialRelas: [], analysistList: [] }),
    hwCardPreviewUrl: async () => ({ code: 200, data: { url: 'https://www.msyk.cn/preview' } }),
    hwStatus: async () => success({ resourceList: [{ id: 'res1', resourceUrl: 'materials/a.htm' }] }),
    hwPptInfo: async () => success({ sqPptConvertList: [] }),
    debugGet: async () => false,
    ...overrides,
  };
  for (const [method, fn] of Object.entries(api)) {
    api[method] = async (...args) => { calls.push({ method, args: plain(args) }); return fn(...args); };
  }
  const locations = [];
  const window = { msykAPI: api, location: { replace: (target) => locations.push(target) } };
  vm.runInNewContext(navigationSource, { window, URLSearchParams, console: { warn() {} } });
  return { nav: window.HomeworkNavigation, window, calls, locations };
}

test('manual unsubmitted card opens answer page without inferring any parameters', async () => {
  const { nav, calls } = navigation();
  const target = parseTarget(await nav.buildTarget({ ...inputs, statu: 1 }));
  assert.equal(target.pathname, '/renderer/doHomework/index.html');
  assert.equal(target.searchParams.get('homeworkId'), '12345');
  assert.equal(target.searchParams.get('modifyNum'), '2');
  assert.equal(target.searchParams.get('entryStatu'), '1');
  assert.deepEqual(calls, []);
});

for (const [statu, model] of [[4, 1], [2, 0], [3, null]]) {
  test(`original preview mode for statu=${statu}`, async () => {
    const { nav, calls } = navigation();
    const target = parseTarget(await nav.buildTarget({ ...inputs, statu }));
    assert.equal(target.pathname, '/renderer/homeworkDetail/index.html');
    const preview = calls.find((call) => call.method === 'hwCardPreviewUrl');
    assert.deepEqual(preview.args[0], { homeworkId: '12345', modifyNum: 2, isShowAnswer: 0, endHomeworkModel: model });
    assert.equal(target.searchParams.get('previewMode'), 'state');
    assert.equal(target.searchParams.get('entryStatu'), String(statu));
  });
}

for (const model of [0, 1, null]) {
  test(`manual preview mode ${model} overrides entry-state default`, async () => {
    const { nav, calls } = navigation();
    await nav.buildTarget({ ...inputs, statu: 3, endHomeworkModel: model });
    assert.equal(calls.find((call) => call.method === 'hwCardPreviewUrl').args[0].endHomeworkModel, model);
  });
}

test('manual answer flag is not overwritten by server metadata', async () => {
  for (const answer of [0, 1]) {
    const { nav, calls } = navigation({ getHomeworkCardInfo: async () => success({
      isShowAnswer: answer ? 0 : 1, modifyNum: 99, homeworkType: 5,
      materialRelas: [{ resourceUrl: 'q.pdf' }], analysistList: [{ resourceUrl: 'a.pdf' }],
    }) });
    const target = parseTarget(await nav.buildTarget({ ...inputs, isShowAnswer: answer }));
    const preview = calls.find((call) => call.method === 'hwCardPreviewUrl').args[0];
    assert.equal(preview.isShowAnswer, answer);
    assert.equal(preview.modifyNum, 2);
    assert.equal(target.searchParams.get('homeworkType'), '7');
    assert.equal(target.searchParams.get('answerState'), answer ? 'available' : 'hidden');
    assert.equal(calls.some((call) => call.method === 'hwStatus'), false);
    assert.equal(calls.some((call) => call.method === 'debugGet'), false);
  }
});

test('manual reading states are read-only unless unsubmitted, including in debug mode', async () => {
  for (const statu of [1, 2, 3, 4]) {
    const { nav, calls } = navigation({ debugGet: async () => true });
    const target = parseTarget(await nav.buildTarget({ ...inputs, homeworkType: 5, statu }));
    assert.equal(target.searchParams.get('isRead'), '1');
    assert.equal(target.searchParams.get('readOnly'), statu === 1 ? '0' : '1');
    assert.deepEqual(JSON.parse(target.searchParams.get('resIds')), ['res1']);
    assert.equal(calls.find((call) => call.method === 'hwStatus').args[0].modifyNum, 2);
  }
});

test('PPT reading uses converted pages in display order and retains resource IDs', async () => {
  const { nav } = navigation({
    hwStatus: async () => success({ resourceList: [{ id: 'ppt1', resourceType: 5, resourceUrl: 'converted-ppt' }] }),
    hwPptInfo: async () => success({ sqPptConvertList: [{ path: '2.jpg', displayNum: 2 }, { path: '1.jpg', displayNum: 1 }] }),
  });
  const target = parseTarget(await nav.buildTarget({ ...inputs, homeworkType: 5 }));
  const urls = JSON.parse(target.searchParams.get('urls'));
  assert.match(urls[0], /\/1\.jpg\?x-oss-process=/);
  assert.deepEqual(JSON.parse(target.searchParams.get('resIds')), ['ppt1', 'ppt1']);
});

test('reading failures show business error instead of opening an invalid page', async () => {
  const { nav } = navigation({ hwStatus: async () => ({ code: 200, data: { code: '10001', message: '作业不存在或无权访问' } }) });
  await assert.rejects(nav.buildTarget({ ...inputs, homeworkType: 5 }), /作业不存在或无权访问/);
  const empty = navigation({ hwStatus: async () => success({ resourceList: [] }) });
  await assert.rejects(empty.nav.buildTarget({ ...inputs, homeworkType: 5 }), /未找到可阅读/);
});

test('unavailable card attachments still allow original preview fallback', async () => {
  const { nav } = navigation({ getHomeworkCardInfo: async () => ({ code: 500, msg: '材料获取失败' }) });
  const target = parseTarget(await nav.buildTarget(inputs));
  assert.equal(target.searchParams.get('url'), 'https://www.msyk.cn/preview');
  assert.equal(target.searchParams.has('detailModes'), false);
});

test('ordinary homework keeps current resource-viewer route', async () => {
  for (const homeworkType of [0, 1, 3, 6]) {
    const { nav } = navigation();
    const target = parseTarget(await nav.buildTarget({ ...inputs, homeworkType }));
    assert.deepEqual(JSON.parse(target.searchParams.get('urls')), ['https://msyk.wpstatic.cn/materials/a.htm']);
  }
});

test('existing homework list retains debug answer-material affordance', async () => {
  const { nav } = navigation({
    debugGet: async () => true,
    getHomeworkCardInfo: async () => success({ isShowAnswer: 0, analysistList: [{ resourceUrl: 'a.pdf' }] }),
  });
  const target = parseTarget(await nav.buildTarget({ homeworkId: '12345', homeworkType: 7, statu: 4, from: 'home' }));
  assert.equal(target.searchParams.get('debugForceAllowed'), '1');
  assert.deepEqual(JSON.parse(target.searchParams.get('debugAnswerUrls')), ['https://msyk.wpstatic.cn/a.pdf']);
});

test('invalid manual parameters are rejected before any API calls', async () => {
  const invalid = [
    { homeworkId: '' }, { homeworkId: '0' }, { homeworkId: '1e5' }, { homeworkId: '12&url=https://other.test' },
    { homeworkId: '9007199254740992' }, { modifyNum: '-1' }, { modifyNum: '0.5' },
    { statu: 0 }, { homeworkType: 'x' }, { homeworkType: 8303 }, { isShowAnswer: 2 }, { endHomeworkModel: 2 },
  ];
  for (const overrides of invalid) {
    const { nav, calls } = navigation();
    await assert.rejects(nav.buildTarget({ ...inputs, ...overrides }));
    assert.deepEqual(calls, []);
  }
});

test('explicit return restores only routing inputs, never preview tokens or external URLs', async () => {
  const { nav } = navigation();
  const target = parseTarget(await nav.buildTarget({ ...inputs, isShowAnswer: 1, endHomeworkModel: null }));
  const back = parseTarget(nav.returnUrl(target.search));
  assert.equal(back.pathname, '/renderer/homeworkJump/index.html');
  assert.equal(back.searchParams.get('modifyNum'), '2');
  assert.equal(back.searchParams.get('previewMode'), 'omit');
  assert.equal(back.searchParams.has('url'), false);
  assert.equal(back.searchParams.has('questionUrls'), false);
  assert.equal(nav.returnUrl('?from=home'), '../main/index.html?page=homework');
});

test('open uses parent-aware navigation for embedded list and direct navigation for jump', async () => {
  const { nav, window, locations } = navigation();
  const options = { ...inputs, statu: 1 };
  await nav.open(options);
  assert.equal(locations.length, 1);
  const parentCalls = [];
  window.PrimaryPageTransition = { open: (target) => parentCalls.push(target) };
  await nav.open(options);
  assert.equal(parentCalls.length, 1);
  assert.equal(locations.length, 1);
});

for (const model of [undefined, 0, 1, null]) {
  test(`desktop preview URL signs exactly the transmitted fields: ${model}`, () => {
    const client = new ApiClient({ secretKey: 'test-key' });
    client.setSession({ studentId: 'test-student', unitId: 'test-unit', sessionSign: 'test-session' });
    const url = new URL(client.getStudentHomeworkCardPreviewUrl({ homeworkId: '12345', modifyNum: 2, isShowAnswer: 0, endHomeworkModel: model }));
    assert.equal(url.searchParams.get('endHomeworkModel'), model === null ? null : String(model ?? 1));
    const fields = Object.fromEntries(url.searchParams);
    const { salt, sign, key } = fields;
    delete fields.salt; delete fields.sign; delete fields.key;
    const expected = crypto.createHash('md5').update(Object.keys(fields).sort().map((name) => fields[name]).join('') + salt + sign + 'test-key').digest('hex');
    assert.equal(key, expected);
  });
}

function jumpPage({ debug = true, session = true, open = async () => {}, search = '' } = {}) {
  const nodes = new Map();
  function node(value = '', values = []) {
    const listeners = {};
    const classes = new Set();
    return {
      value, options: values.map((value) => ({ value })), listeners,
      disabled: true, textContent: '', open: false,
      addEventListener: (name, fn) => { listeners[name] = fn; },
      classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name), contains: (name) => classes.has(name) },
      checkValidity: () => true, reportValidity() {}, closest: () => null,
    };
  }
  for (const id of ['jumpFields', 'jumpForm', 'jumpBtn', 'jumpStatus', 'advancedOptions', 'backBtn', 'stateHint', 'statePreviewOption']) nodes.set(`#${id}`, node());
  for (const [id, value, values] of [
    ['homeworkId', '', []], ['modifyNum', '0', []], ['entryStatu', '4', ['1', '4', '3', '2']],
    ['homeworkType', '7', ['0', '1', '3', '5', '6', '7']], ['showAnswer', '0', ['0', '1']], ['previewMode', 'state', ['state', '0', '1', 'omit']],
  ]) nodes.set(`#${id}`, node(value, values));
  let currentDebug = debug;
  const opened = [];
  const replaced = [];
  const window = {
    location: { search, replace: (url) => replaced.push(url) },
    HomeworkNavigation: { entryStates: navigation().nav.entryStates, open: async (options) => { opened.push(plain(options)); return open(options); } },
    msykAPI: {
      debugGet: async () => currentDebug,
      apiGetSession: async () => ({ code: 200, data: session ? { studentId: 'test', unitId: 'test' } : {} }),
    },
  };
  vm.runInNewContext(jumpSource, { window, document: { querySelector: (key) => nodes.get(key) }, URLSearchParams });
  return { nodes, opened, replaced, setDebug: (value) => { currentDebug = value; }, submit: () => nodes.get('#jumpForm').listeners.submit({ preventDefault() {} }) };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('form gates manual jump on debug mode and a valid session', async () => {
  for (const config of [{ debug: false }, { session: false }]) {
    const page = jumpPage(config);
    await flush();
    assert.equal(page.nodes.get('#jumpFields').disabled, true);
    await page.submit();
    assert.equal(page.opened.length, 0);
    assert.equal(page.nodes.get('#jumpStatus').classList.contains('error'), true);
  }
});

test('form passes manual selections unchanged and preserves them on errors', async () => {
  const page = jumpPage({ open: async () => { throw new Error('测试错误'); } });
  await flush();
  for (const [id, value] of [['homeworkId', '456'], ['modifyNum', '5'], ['entryStatu', '2'], ['homeworkType', '7'], ['showAnswer', '1'], ['previewMode', 'omit']]) {
    page.nodes.get(`#${id}`).value = value;
  }
  await page.submit();
  assert.deepEqual(page.opened[0], { homeworkId: '456', modifyNum: '5', statu: 2, homeworkType: 7, isShowAnswer: 1, from: 'homeworkJump', endHomeworkModel: null });
  assert.equal(page.nodes.get('#jumpFields').disabled, false);
  assert.equal(page.nodes.get('#modifyNum').value, '5');
  assert.equal(page.nodes.get('#jumpStatus').textContent, '测试错误');
});

test('form rechecks debug permission on click', async () => {
  const page = jumpPage();
  await flush();
  page.setDebug(false);
  await page.submit();
  assert.equal(page.opened.length, 0);
  assert.equal(page.nodes.get('#jumpFields').disabled, true);
});

test('form ignores duplicate clicks while a jump is pending', async () => {
  let finish;
  const page = jumpPage({ open: () => new Promise((resolve) => { finish = resolve; }) });
  await flush();
  const first = page.submit();
  await flush();
  await page.submit();
  assert.equal(page.opened.length, 1);
  finish();
  await first;
});

test('form restores manual return parameters and returns to Me explicitly', async () => {
  const page = jumpPage({ search: '?homeworkId=123&modifyNum=2&entryStatu=3&homeworkType=5&showAnswer=1&previewMode=omit&url=https://other.test' });
  await flush();
  assert.equal(page.nodes.get('#homeworkType').value, '5');
  assert.equal(page.nodes.get('#entryStatu').value, '3');
  assert.equal(page.nodes.get('#advancedOptions').open, true);
  page.nodes.get('#backBtn').listeners.click();
  assert.deepEqual(page.replaced, ['../main/index.html?page=me']);
});
