import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { room, bridge, targets } from './room.mjs';
import {
  ids,
  parseReply,
  sanitizeModel,
  sanitizeEffort,
  resolveAntigravityModel,
  buildCliInvocation,
  matchAgyCatalogEntry,
  parseAgyModelsOutput,
  findPhotoReferences,
  MODEL_PRESETS,
} from './providers.mjs';

test('Explicit mentions replace selection, @all includes only active agents', () => {
  assert.deepEqual(ids, ['codex', 'claude', 'antigravity']);
  assert.deepEqual(targets('조언 @Claude @codex @claude', ['antigravity']), ['claude', 'codex']);
  assert.deepEqual(targets('@all 비교', []), ids);
  assert.throws(() => targets('@other test', ['codex']));
  assert.throws(() => targets('질문', []));
});

test('Independent responses and no implicit photo data', async () => {
  const events = [];
  const r = room(
    (x) => events.push(x),
    () => assert.fail('unexpected Lightroom access'),
    async (id, prompt) => {
      assert.ok(!prompt.includes('previous private message'));
      if (id === 'claude') throw Error('quota');
      return id;
    },
  );
  r.emit({ agentId: 'user', text: 'previous private message', shared: true });
  await r.act({ action: 'ask', text: '@all 확인', ids: [], history: true, share: false });
  assert.equal(r.messages.filter((m) => m.problem).length, 1);
  assert.equal(r.messages.filter((m) => m.text === m.agentId).length, 2);
  assert.deepEqual(events.at(-1).ids, []);
});

const values = { Exposure2012: { value: 0, min: -5, max: 5 } };
test('Only validated deltas can become proposals', () => {
  for (const bad of ['{"Exposure2012":6}', '{"Other":1}', '{"__proto__":0}', '{}', '{bad}']) {
    assert.equal(parseReply('LR_DELTA ' + bad, values).delta, undefined);
  }
  assert.equal(parseReply('LR_DELTA {"Exposure2012":1}', null).delta, undefined);
});

test('Separate preview and one-shot native approval path, stale photo blocked', async () => {
  let fingerprint = 'first';
  const calls = [];
  const dispatch = async (name, args) => {
    calls.push(name);
    if (name === 'lr_get_current_photo') return { photo: { stateFingerprint: fingerprint } };
    if (name === 'lr_get_adjustments')
      return { stateFingerprint: fingerprint, categories: { light: values } };
    if (name === 'lr_preview_edit_plan')
      return {
        plan: { planId: 'p', planHash: 'h', photoFingerprint: fingerprint, changes: [args.adjustments] },
      };
    if (name === 'lr_apply_edit_plan') {
      assert.deepEqual(args, { planId: 'p', planHash: 'h' });
      return { preEditSnapshotId: 's' };
    }
  };
  const r = room(
    () => {},
    dispatch,
    async () => '밝게\nLR_DELTA {"Exposure2012":0.5}',
  );
  await r.act({ action: 'ask', ids: ['codex'], text: 'test', share: true });
  const id = r.messages.at(-1).id;
  assert.ok(!calls.includes('lr_preview_edit_plan'));
  fingerprint = 'changed';
  await r.act({ action: 'preview', id });
  assert.ok(!calls.includes('lr_preview_edit_plan'));
  fingerprint = 'first';
  await r.act({ action: 'preview', id });
  const preview = r.messages.at(-1);
  assert.deepEqual(preview.changes, [{ Exposure2012: 0.5 }]);
  assert.ok(!calls.includes('lr_apply_edit_plan'));
  await r.act({ action: 'apply', id: preview.id });
  await r.act({ action: 'apply', id: preview.id });
  assert.equal(calls.filter((x) => x === 'lr_apply_edit_plan').length, 1);
});
test('MCP loopback accepts messages but cannot dispatch CLI, impersonate user or approve edits', async (t) => {
  const r = room(
    () => {},
    () => assert.fail(),
    () => assert.fail(),
  );
  const port = 35000 + Math.floor(Math.random() * 15000);
  const server = bridge(r, port).listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + port + '/api/chat';
  const post = (body, headers = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const b = { agentId: 'codex', text: 'hello' };
  assert.equal((await post(b, { origin: 'https://example.com' })).status, 403);
  assert.equal((await post({ ...b, targets: ids })).status, 400);
  assert.equal((await post({ ...b, agentId: 'user' })).status, 400);
  assert.equal((await post({ ...b, action: 'apply' })).status, 200);
  assert.equal((await post({ agentId: 'gemini', text: 'hello from gemini' })).status, 200);
  assert.equal((await post({ ...b, kind: 'edit', text: 'Exposure2012 0.25→0.4' })).status, 200);
  await post({ ...b, text: 'Restore snapshot snap_example — Exposure2012 0.75→0.25' });
  const history = await (await fetch(url)).json();
  assert.equal(history.messages.length, 2);
  assert.equal(history.messages[0].external, true);
  assert.equal(history.messages[1].agentId, 'gemini');
});

test('History is local and includes only applied changes and successful edit actions', async () => {
  const events = [];
  const base = {
    timestamp: '2026-12-26T01:00:00Z',
    intent: 'Restore snapshot snap_example',
    results: [{ parameter: 'Exposure2012', before: 0.75, actual: 0.25, readbackOk: true }],
  };
  const r = room(
    (e) => events.push(e),
    async (name) => {
      assert.equal(name, 'lr_get_edit_history');
      return {
        history: [
          { ...base, action: 'edit_applied' },
          { ...base, action: 'plan_previewed' },
          { ...base, action: 'quick:duplicatePhoto', success: true },
          { ...base, action: 'quick:undo', success: false },
          { ...base, action: 'quick:setAutoTone', success: true },
          { ...base, action: 'edit_applied', results: [{ ...base.results[0], actual: 0.75 }] },
        ],
      };
    },
    () => assert.fail(),
  );
  await r.act({ action: 'edits' });
  assert.deepEqual(
    events[0].rows.map((r) => r.title),
    ['보정 복원', '자동 보정'],
  );
  assert.equal(events[0].rows[0].changes[0].after, 0.25);
  assert.equal(JSON.stringify(events).includes('snap_example'), false);
  assert.deepEqual(r.messages, []);
});
test('A reference goes only to the selected agent, without chat history or image data in shared messages', async () => {
  const calls = [],
    events = [];
  const reference = Buffer.from([255, 216, 255, 224, 0, 0, 255, 217]).toString('base64');
  const r = room(
    (e) => events.push(e),
    () => assert.fail(),
    async (id, prompt, signal, image) => {
      calls.push([id, image]);
      assert.ok(!prompt.includes('old private chat') && !prompt.includes(reference));
      return 'ok';
    },
  );
  r.emit({ agentId: 'user', text: 'old private chat' });
  await r.act({ action: 'ask', ids: ['codex'], reference: 'not an image' });
  assert.equal(calls.length, 0);
  await r.act({ action: 'ask', ids: ['codex'], text: '@claude', history: true, reference });
  await r.act({ action: 'ask', ids: ['codex'], text: '다음 질문' });
  assert.deepEqual(calls, [
    ['claude', reference],
    ['codex', null],
  ]);
  assert.ok(!JSON.stringify([...events, ...r.messages]).includes(reference));
  assert.equal(r.messages[1].attached, true);
});

test('parseReply and room apply both LR_DELTA sliders and allowlisted LR_ACTIONS while blocking forbidden actions', async () => {
  const parsedOk = parseReply(
    '자동 톤과 밝기 보정을 제안합니다.\nLR_DELTA {"Exposure2012":0.4}\nLR_ACTIONS [{"tool":"lr_quick_action","action":"setAutoTone"},{"action":"setRating","rating":5}]',
    values,
  );
  assert.deepEqual(parsedOk.delta, { Exposure2012: 0.4 });
  assert.equal(parsedOk.actions.length, 2);

  const parsedBad = parseReply('위험\nLR_ACTIONS [{"action":"export"}]', values);
  assert.equal(parsedBad.actions, undefined);

  const appliedCalls = [];
  const dispatch = async (name, args) => {
    appliedCalls.push([name, args]);
    if (name === 'lr_get_current_photo') return { photo: { stateFingerprint: 'fp1' } };
    if (name === 'lr_get_adjustments') return { stateFingerprint: 'fp1', categories: { light: values } };
    if (name === 'lr_preview_edit_plan')
      return { plan: { planId: 'p1', planHash: 'h1', photoFingerprint: 'fp1', changes: [{ parameter: 'Exposure2012', before: 0, after: 0.4 }] } };
    return { ok: true };
  };
  const r = room(
    () => {},
    dispatch,
    async () => '제안\nLR_DELTA {"Exposure2012":0.4}\nLR_ACTIONS [{"action":"setAutoTone"},{"action":"setRating","rating":5}]',
  );
  await r.act({ action: 'ask', ids: ['codex'], text: '전체 보정해줘', share: true });
  const msgId = r.messages.at(-1).id;
  await r.act({ action: 'preview', id: msgId });
  const previewId = r.messages.at(-1).id;
  await r.act({ action: 'apply', id: previewId });
  assert.ok(appliedCalls.some(([n]) => n === 'lr_apply_edit_plan'));
  assert.ok(appliedCalls.some(([n, a]) => n === 'lr_quick_action' && a.action === 'setAutoTone'));
  assert.ok(appliedCalls.some(([n, a]) => n === 'lr_rate_and_organize' && a.action === 'setRating' && a.rating === 5));
});

test('MODEL_PRESETS restrict to requested families, sanitizeModel/sanitizeEffort reject invalid inputs, and room forwards per-AI model and effort', async () => {
  assert.deepEqual(
    MODEL_PRESETS.codex.map((p) => p.value),
    ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol'],
  );
  assert.deepEqual(
    MODEL_PRESETS.claude.map((p) => p.value),
    ['claude-opus-5-6', 'claude-sonnet-5-6'],
  );
  assert.deepEqual(
    MODEL_PRESETS.antigravity.map((p) => p.value),
    ['Gemini Helium', 'Gemini Neon', 'Gemini Carbon'],
  );

  assert.equal(sanitizeModel('codex', 'gpt-6.2-sol'), 'gpt-6.2-sol');
  assert.equal(sanitizeModel('codex', 'gpt-5.4'), 'gpt-6.3-astra');
  assert.equal(sanitizeModel('codex', '--evil-flag'), 'gpt-6.3-astra');
  assert.equal(sanitizeModel('claude', 'claude-opus-5-6'), 'claude-opus-5-6');
  assert.equal(sanitizeModel('claude', 'claude-opus-4-6'), 'claude-sonnet-5-6');
  assert.equal(sanitizeModel('claude', 'opus; rm -rf /'), 'claude-sonnet-5-6');
  assert.equal(sanitizeModel('antigravity', 'Gemini Helium'), 'Gemini Helium');
  assert.equal(sanitizeModel('antigravity', '../bad'), 'Gemini Neon');

  assert.equal(sanitizeEffort('codex', 'ultra'), 'ultra');
  assert.equal(sanitizeEffort('codex', '--inject'), 'medium');
  assert.equal(sanitizeEffort('claude', 'xhigh'), 'xhigh');
  assert.equal(sanitizeEffort('claude', 'max'), 'max');
  assert.equal(sanitizeEffort('claude', 'ultra'), 'medium');
  assert.equal(sanitizeEffort('antigravity', 'xhigh'), 'xhigh');

  assert.equal(resolveAntigravityModel('Gemini Helium', 'xhigh'), 'Gemini Helium (XHigh)');
  assert.equal(resolveAntigravityModel('Gemini Neon', 'low'), 'Gemini Neon (Low)');
  assert.equal(resolveAntigravityModel('Gemini Carbon', 'xhigh'), 'Gemini Carbon (High)');

  // Verify exact CLI invocations generated for each AI + effort setting
  const codexInv = buildCliInvocation('codex', { model: 'gpt-6.2-sol', effort: 'high' });
  assert.ok(codexInv.args.includes('--model') && codexInv.args.includes('gpt-6.2-sol'));
  assert.ok(codexInv.args.includes('-c') && codexInv.args.includes('model_reasoning_effort="high"'));

  const claudeInv = buildCliInvocation('claude', { model: 'claude-opus-5-6', effort: 'max' });
  assert.ok(claudeInv.args.includes('--model') && claudeInv.args.includes('claude-opus-5-6'));
  assert.ok(claudeInv.args.includes('--effort') && claudeInv.args.includes('max'));
  assert.equal(claudeInv.envExtra.CLAUDE_CODE_EFFORT_LEVEL, 'max');

  const parsedCatalog = parseAgyModelsOutput(
    '• gemini-4-neon-high  Gemini Neon (High)\n• gemini-4-carbon-high  Gemini Carbon (High)\n• gemini-helium-xhigh  Gemini Helium (XHigh)\n',
  );
  assert.equal(matchAgyCatalogEntry(parsedCatalog, 'Gemini Neon', 'high').modelId, 'gemini-4-neon-high');
  assert.equal(matchAgyCatalogEntry(parsedCatalog, 'Gemini Carbon', 'xhigh').modelId, 'gemini-4-carbon-high');
  const agyInv = buildCliInvocation('antigravity', {
    model: 'Gemini Helium',
    effort: 'xhigh',
    prompt: 'hi',
    agyCatalog: parsedCatalog,
  });
  assert.ok(agyInv.args.includes('--model') && agyInv.args.includes('gemini-helium-xhigh'));

  const seen = {};
  const r = room(
    () => {},
    () => assert.fail(),
    async (id, _prompt, _signal, _ref, model, effort) => {
      seen[id] = { model, effort };
      return 'ok';
    },
  );
  await r.act({
    action: 'ask',
    ids: ['codex', 'claude', 'antigravity'],
    text: '테스트',
    share: false,
    models: { codex: 'gpt-6.2-sol', claude: 'claude-opus-5-6', antigravity: 'Gemini Helium' },
    efforts: { codex: 'high', claude: 'max', antigravity: 'xhigh' },
  });
  assert.deepEqual(seen, {
    codex: { model: 'gpt-6.2-sol', effort: 'high' },
    claude: { model: 'claude-opus-5-6', effort: 'max' },
    antigravity: { model: 'Gemini Helium', effort: 'xhigh' },
  });
});

test('AI conference runs 3-round reference discovery, cross-review, consensus apply, and snapshot restore', async () => {
  const refs = await findPhotoReferences('코닥 포트라 인물 필름 감성', null, null);
  assert.ok(refs.length >= 1 && refs[0].name.includes('Portra'));

  const dispatched = [];
  const prompts = [];
  const r = room(
    () => {},
    async (name, args) => {
      dispatched.push([name, args]);
      if (name === 'lr_get_current_photo') return { photo: { stateFingerprint: 'fp-conf' } };
      if (name === 'lr_get_adjustments') return { stateFingerprint: 'fp-conf', categories: { light: values } };
      if (name === 'lr_view_and_tool') return { ok: false };
      if (name === 'lr_get_parameter_range') return { ok: true };
      if (name === 'lr_preview_edit_plan')
        return {
          plan: {
            planId: 'conf-p1',
            planHash: 'conf-h1',
            photoFingerprint: 'fp-conf',
            changes: [{ parameter: 'Exposure2012', before: 0, after: 0.35 }],
          },
        };
      if (name === 'lr_apply_edit_plan') return { ok: true, preEditSnapshotId: 'snap_conf_01' };
      if (name === 'lr_restore_snapshot') return { ok: true };
      return { ok: true };
    },
    async (id, prompt) => {
      prompts.push({ id, prompt });
      if (id === 'codex') return '빛과 하이라이트를 부드럽게 정리하는 방향이 좋습니다.';
      if (id === 'claude') return 'Kodak Portra 400 레퍼런스를 추천합니다.';
      return '확정 레퍼런스: Kodak Portra 400\nLR_DELTA {"Exposure2012":0.35}';
    },
    {
      findReferences: async () => [{ source: 'curated', name: 'Kodak Portra 400', notes: 'Warm film' }],
    },
  );

  await r.act({
    action: 'conference',
    text: '따뜻한 인물 필름 느낌으로 보정해줘',
    autoApply: true, // Legacy clients must still receive a preview.
    models: { codex: 'gpt-6.3-astra', claude: 'claude-sonnet-5-6', antigravity: 'Gemini Neon' },
    efforts: { codex: 'high', claude: 'medium', antigravity: 'high' },
  });

  // 2 in Round 1 + 2 in Round 2 + 1 in Round 3 = 5 AI turns
  assert.equal(prompts.length, 5);
  assert.ok(prompts[2].prompt.includes('Kodak Portra 400 레퍼런스'));
  assert.ok(prompts[4].prompt.includes('빛과 하이라이트를 부드럽게'));
  assert.ok(!dispatched.some(([n]) => n === 'lr_apply_edit_plan'));
  const preview = r.messages.find((m) => m.stage === '회의 합의 미리보기');
  assert.ok(preview?.changes?.length);
  await r.act({ action: 'apply', id: preview.id });
  assert.ok(dispatched.some(([n]) => n === 'lr_apply_edit_plan'));

  const appliedCard = r.messages.find((m) => m.applied);
  assert.ok(appliedCard?.restorable);
  assert.equal(JSON.stringify(appliedCard).includes('snap_conf_01'), false);

  await r.act({ action: 'restore', id: appliedCard.id });
  assert.ok(
    dispatched.some(([n, a]) => n === 'lr_restore_snapshot' && a.snapshotId === 'snap_conf_01'),
  );
});
