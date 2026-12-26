import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRuntime } from '../../server.mjs';
import { AGENT_PROFILES } from '../../src/studio/control-map.mjs';
import {
  ids,
  providers,
  ask,
  buildPrompt,
  buildConferencePrompt,
  findPhotoReferences,
  parseReply,
  sanitizeModel,
  sanitizeEffort,
  verifyModelSettings,
} from './providers.mjs';

const externalAgentIds = new Set(Object.keys(AGENT_PROFILES));

export function targets(text, selection) {
  const mentions = Array.from(text.matchAll(/(?:^|\s)@([a-z]+)\b/gi), (m) => m[1].toLowerCase());
  const chosen = mentions.length ? mentions : selection;
  if (!Array.isArray(chosen) || !chosen.length || !chosen.every((x) => x === 'all' || ids.includes(x)))
    throw Error('받을 AI를 확인하세요.');
  return chosen.includes('all') ? ids : [...new Set(chosen)];
}
function scrub(s) {
  return String(s)
    .replace(/\b(?:sk-|AIza|ghp_|github_pat_|xox[baprs]-)[\w-]{12,}/g, '[비공개]')
    .replace(/(?:bearer\s+|(?:api[_ -]?key|password|token)\s*[:=]\s*)[^\s,]+/gi, '[비공개]');
}
const quickLabels = new Map(
  Object.entries({
    setAutoTone: '자동 보정',
    setAutoWhiteBalance: '자동 화이트 밸런스',
    setWhiteBalance: '화이트 밸런스',
    toggleBlackAndWhite: '흑백 전환',
    toggleHDR: 'HDR 전환',
    setUpright: '수직·수평 보정',
    runEnhance: '화질 향상',
    resetToDefault: '기본값 복원',
    resetAllDevelopAdjustments: '보정 초기화',
    resetToOpen: '처음 상태로 복원',
    undo: '실행 취소',
    redo: '다시 실행',
    pasteEditSettings: '보정 설정 붙여넣기',
  }),
);
// Project only verified edits. Never forward raw intents, snapshot IDs or photo labels.
export function editRows(history) {
  const rows = [];
  for (const item of history) {
    const ts = Date.parse(item?.timestamp);
    if (!Number.isFinite(ts)) continue;
    if (item.action === 'edit_applied' && Array.isArray(item.results)) {
      const changes = item.results
        .filter(
          (c) =>
            c?.readbackOk && Number.isFinite(c.before) && Number.isFinite(c.actual) && c.actual !== c.before,
        )
        .map(({ parameter, before, actual }) => ({ parameter, before, after: actual }));
      if (changes.length)
        rows.push({
          ts,
          title: /^Restore snapshot /i.test(item.intent) ? '보정 복원' : '보정 적용',
          changes,
        });
    } else if (item.success === true && item.action?.startsWith('quick:')) {
      const title = quickLabels.get(item.action.slice(6));
      if (title) rows.push({ ts, title, changes: [] });
    }
  }
  return rows;
}

export function room(
  send,
  dispatch,
  invoke,
  {
    savedModels = {},
    savedEfforts = {},
    saveModels = null,
    findReferences = findPhotoReferences,
    verifyModels = verifyModelSettings,
  } = {},
) {
  const messages = [],
    busy = new Map(),
    offers = new Map(),
    plans = new Map(),
    restores = new Map();
  let modelPrefs = Object.fromEntries(ids.map((id) => [id, sanitizeModel(id, savedModels[id])]));
  let effortPrefs = Object.fromEntries(ids.map((id) => [id, sanitizeEffort(id, savedEfforts[id])]));
  let making = false;
  let conferenceCancelled = false;
  function emit(data) {
    const msg = { id: randomUUID(), ts: Date.now(), ...data, text: scrub(data.text) };
    messages.push(msg);
    if (messages.length > 100) {
      const old = messages.shift();
      offers.delete(old.id);
      plans.delete(old.id);
      restores.delete(old.id);
    }
    send({ type: 'message', msg });
    return msg;
  }
  const update = () => send({ type: 'busy', ids: [...busy.keys()], making });
  const notify = (text) => send({ type: 'notice', text });
  async function readValues() {
    const { photo } = await dispatch('lr_get_current_photo');
    const state = await dispatch('lr_get_adjustments', { includeAll: true });
    const values = {};
    for (const group of Object.values(state.categories || {})) {
      Object.assign(values, group);
    }
    if (!Object.keys(values).length || photo.stateFingerprint !== state.stateFingerprint)
      throw Error('사진을 한 장 열고 다시 시도하세요.');
    return { values, photo, fingerprint: state.stateFingerprint };
  }
  async function readLivePreviewBase64() {
    try {
      const res = await dispatch('lr_view_and_tool', { action: 'renderPreview' });
      const previewPath = res?.previewPath;
      if (typeof previewPath === 'string' && existsSync(previewPath)) {
        const buf = readFileSync(previewPath);
        if (buf.length > 4 && buf.length <= 5_000_000 && buf[0] === 0xff && buf[1] === 0xd8) {
          return buf.toString('base64');
        }
      }
    } catch {}
    return null;
  }
  function resolveActionTool(item) {
    const a = item.action;
    if (['setRating', 'setFlag', 'setColorLabel'].includes(a)) return 'lr_rate_and_organize';
    if (['rotateLeft', 'rotateRight', 'flipHorizontal', 'flipVertical', 'setCropAspectRatio', 'resetCrop'].includes(a))
      return 'lr_crop_and_geometry';
    if (['createMaskGroup', 'selectMaskGroup', 'invertMaskGroup'].includes(a)) return 'lr_masking';
    if (['applyPreset', 'applyProfile'].includes(a)) return 'lr_presets_and_profiles';
    return 'lr_quick_action';
  }
  async function reply(id, text, reference, context, modelOverride = '', effortOverride = '') {
    const controller = new AbortController();
    busy.set(id, controller);
    update();
    const chosenModel = sanitizeModel(id, modelOverride);
    const chosenEffort = sanitizeEffort(id, effortOverride);
    try {
      const response = await invoke(
        id,
        buildPrompt(id, text, !!reference, context?.values, context?.photo),
        controller.signal,
        reference,
        chosenModel,
        chosenEffort,
      );
      const { text: answer, delta, actions } = parseReply(response, context?.values);
      const hasProposal = Boolean(delta || (actions && actions.length));
      const m = emit({
        agentId: id,
        text: answer,
        proposal: hasProposal,
        shared: !!context,
        model: chosenModel,
        effort: chosenEffort,
      });
      if (hasProposal) offers.set(m.id, { delta, actions, fingerprint: context.fingerprint, agentId: id });
    } catch (e) {
      emit({ agentId: id, problem: true, text: e.message, model: chosenModel, effort: chosenEffort });
    } finally {
      busy.delete(id);
      update();
    }
  }
  async function conferenceTurn(id, round, stageLabel, goal, reference, context, references, transcript, modelMap, effortMap) {
    const controller = new AbortController();
    busy.set(id, controller);
    update();
    const chosenModel = sanitizeModel(id, modelMap[id]);
    const chosenEffort = sanitizeEffort(id, effortMap[id]);
    try {
      const prompt = buildConferencePrompt(id, {
        round,
        goal,
        attached: !!reference,
        values: context?.values,
        photoState: context?.photo,
        references,
        transcript,
      });
      const response = await invoke(id, prompt, controller.signal, reference, chosenModel, chosenEffort);
      const parsed = parseReply(response, context?.values);
      const m = emit({
        agentId: id,
        text: parsed.text,
        stage: stageLabel,
        shared: !!context,
        model: chosenModel,
        effort: chosenEffort,
      });
      return { id, msgId: m.id, ...parsed };
    } catch (e) {
      emit({
        agentId: id,
        problem: true,
        text: e.message,
        stage: stageLabel,
        model: chosenModel,
        effort: chosenEffort,
      });
      return null;
    } finally {
      busy.delete(id);
      update();
    }
  }
  async function runConference(body) {
    const reference = body.reference ?? null;
    if (
      reference !== null &&
      (typeof reference !== 'string' ||
        reference.length > 7000000 ||
        reference.length % 4 ||
        !reference.startsWith('/9j/') ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(reference) ||
        Buffer.from(reference, 'base64').readUInt16BE(Buffer.byteLength(reference, 'base64') - 2) !== 0xffd9)
    )
      throw Error('첨부 이미지를 확인하세요.');

    const goal =
      scrub(body.text || '').trim() ||
      '현재 사진을 분석하고 어울리는 보정 레퍼런스를 찾아 합의된 보정 방향과 수치를 정해 적용해 주세요.';
    if (goal.length > 3000) throw Error('질문은 3,000자 이내로 입력하세요.');

    const modelMap = body.models && typeof body.models === 'object' ? { ...modelPrefs, ...body.models } : modelPrefs;
    const effortMap = body.efforts && typeof body.efforts === 'object' ? { ...effortPrefs, ...body.efforts } : effortPrefs;
    if ((body.models || body.efforts) && saveModels) {
      for (const id of ids) {
        if (typeof body.models?.[id] === 'string') modelPrefs[id] = sanitizeModel(id, body.models[id]);
        if (typeof body.efforts?.[id] === 'string') effortPrefs[id] = sanitizeEffort(id, body.efforts[id]);
      }
      saveModels({ models: modelPrefs, efforts: effortPrefs });
    }

    conferenceCancelled = false;
    const context = await readValues();
    const effectiveReference = reference ?? (await readLivePreviewBase64());
    const references = await findReferences(goal, context.photo);
    if (conferenceCancelled) return;

    emit({
      agentId: 'user',
      text: goal,
      targets: ids,
      shared: true,
      attached: !!effectiveReference,
      conference: true,
    });
    send({ type: 'sent' });

    const refSummary = references.map((r) => `• ${r.name}`).join('\n');
    emit({
      agentId: 'studio',
      system: true,
      stage: 'AI 회의 시작',
      text:
        'Codex(빛·디테일), Claude Code(레퍼런스·색감), Antigravity(합의·보정 의장)가 현재 사진으로 회의를 시작합니다.\n탐색된 레퍼런스 후보:\n' +
        refSummary,
    });

    const transcript = [];
    // Round 1: Parallel photo diagnosis & reference discovery
    const r1 = await Promise.all([
      conferenceTurn('codex', 1, '회의 1/3 · 빛·디테일 진단', goal, effectiveReference, context, references, transcript, modelMap, effortMap),
      conferenceTurn('claude', 1, '회의 1/3 · 레퍼런스·색감 제안', goal, effectiveReference, context, references, transcript, modelMap, effortMap),
    ]);
    if (conferenceCancelled) return;
    for (const turn of r1) {
      if (turn?.text) transcript.push({ round: 1, agent: turn.id, text: turn.text.slice(0, 1400) });
    }

    // Round 2: Cross-review & alignment between Codex and Claude Code
    const r2 = await Promise.all([
      conferenceTurn('codex', 2, '회의 2/3 · 빛·명암 조율', goal, effectiveReference, context, references, transcript, modelMap, effortMap),
      conferenceTurn('claude', 2, '회의 2/3 · 레퍼런스·색감 확정', goal, effectiveReference, context, references, transcript, modelMap, effortMap),
    ]);
    if (conferenceCancelled) return;
    for (const turn of r2) {
      if (turn?.text) transcript.push({ round: 2, agent: turn.id, text: turn.text.slice(0, 1400) });
    }

    // Round 3: Antigravity synthesizes consensus & outputs executable LR_DELTA / LR_ACTIONS
    const finalTurn = await conferenceTurn(
      'antigravity',
      3,
      '회의 3/3 · 최종 합의 및 보정안',
      goal,
      effectiveReference,
      context,
      references,
      transcript,
      modelMap,
      effortMap,
    );
    if (conferenceCancelled) return;

    const winner =
      (finalTurn && (finalTurn.delta || finalTurn.actions?.length) && finalTurn) ||
      r2.find((t) => t && (t.delta || t.actions?.length)) ||
      r1.find((t) => t && (t.delta || t.actions?.length)) ||
      null;

    if (!winner) {
      notify('회의는 완료되었지만 적용 가능한 보정 수치가 생성되지 않았습니다.');
      return;
    }

    if ((await readValues()).fingerprint !== context.fingerprint) {
      notify('회의 중 사진이나 보정값이 변경되었습니다. 회의를 다시 시작하세요.');
      return;
    }

    let plan = null;
    const changes = [];
    if (winner.delta && Object.keys(winner.delta).length > 0) {
      const parameters = Object.keys(winner.delta);
      await dispatch('lr_get_parameter_range', { parameters });
      const res = await dispatch('lr_preview_edit_plan', {
        expectedPhotoLabel: 'Lightroom selected photo',
        mode: 'delta',
        adjustments: winner.delta,
        intent: `AI 회의 합의 보정: ${goal.slice(0, 120)}`,
      });
      plan = res.plan;
      if (plan.photoFingerprint !== context.fingerprint) throw Error('보정값 변경이 감지되었습니다.');
      changes.push(...(plan.changes || []));
    }
    if (Array.isArray(winner.actions)) {
      for (const actItem of winner.actions) {
        changes.push({
          parameter: `액션: ${actItem.action}`,
          before: '-',
          after: actItem.argument ?? actItem.rating ?? actItem.flag ?? actItem.colorLabel ?? actItem.maskType ?? actItem.id ?? '실행',
        });
      }
    }

    const card = emit({
      agentId: 'studio',
      system: true,
      stage: '회의 합의 미리보기',
      text: '현재 선택 사진 · 회의 합의 변경 미리보기',
      changes,
    });
    plans.set(card.id, { plan, actions: winner.actions || null, fingerprint: context.fingerprint, conference: true });
  }
  async function act(body) {
    if (body.action === 'init') {
      send({ type: 'init', agents: providers(), messages, models: modelPrefs, efforts: effortPrefs });
      update();
      return;
    }
    if (body.action === 'setModels') {
      let changed = false;
      if (body.models && typeof body.models === 'object') {
        for (const id of ids) {
          if (typeof body.models[id] === 'string') {
            modelPrefs[id] = sanitizeModel(id, body.models[id]);
            changed = true;
          }
        }
      }
      if (body.efforts && typeof body.efforts === 'object') {
        for (const id of ids) {
          if (typeof body.efforts[id] === 'string') {
            effortPrefs[id] = sanitizeEffort(id, body.efforts[id]);
            changed = true;
          }
        }
      }
      if (changed && saveModels) saveModels({ models: modelPrefs, efforts: effortPrefs });
      return;
    }
    if (body.action === 'verifyModels') {
      const m = body.models && typeof body.models === 'object' ? { ...modelPrefs, ...body.models } : modelPrefs;
      const e = body.efforts && typeof body.efforts === 'object' ? { ...effortPrefs, ...body.efforts } : effortPrefs;
      const report = await verifyModels(m, e);
      send({ type: 'modelCheck', report });
      return;
    }
    if (body.action === 'cancel') {
      conferenceCancelled = true;
      for (const c of busy.values()) c.abort();
      return;
    }
    if (body.action === 'edits') {
      try {
        const { history } = await dispatch('lr_get_edit_history', { limit: 100 });
        send({ type: 'edits', rows: editRows(history) });
      } catch {
        send({ type: 'edits', error: true });
      }
      return;
    }
    if (body.action === 'status') {
      if (making || busy.size) return;
      const r = await dispatch('lr_connect');
      send({ type: 'status', version: r.lightroomVersion });
      return;
    }
    if (making || busy.size) throw Error('현재 요청이 끝나면 다시 시도하세요.');
    making = true;
    update();
    try {
      if (body.action === 'ask') {
        const reference = body.reference ?? null;
        if (
          reference !== null &&
          (typeof reference !== 'string' ||
            reference.length > 7000000 ||
            reference.length % 4 ||
            !reference.startsWith('/9j/') ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(reference) ||
            Buffer.from(reference, 'base64').readUInt16BE(Buffer.byteLength(reference, 'base64') - 2) !==
              0xffd9)
        )
          throw Error('첨부 이미지를 확인하세요.');
        const text =
          scrub(body.text || '').trim() || (reference ? '이 레퍼런스의 색감과 보정 방법을 알려주세요.' : '');
        if (!text || text.length > 3000) throw Error('질문은 1~3,000자로 입력하세요.');
        const chosen = targets(text, body.ids);
        const modelMap = body.models && typeof body.models === 'object' ? { ...modelPrefs, ...body.models } : modelPrefs;
        const effortMap = body.efforts && typeof body.efforts === 'object' ? { ...effortPrefs, ...body.efforts } : effortPrefs;
        if ((body.models || body.efforts) && saveModels) {
          for (const id of ids) {
            if (typeof body.models?.[id] === 'string') modelPrefs[id] = sanitizeModel(id, body.models[id]);
            if (typeof body.efforts?.[id] === 'string') effortPrefs[id] = sanitizeEffort(id, body.efforts[id]);
          }
          saveModels({ models: modelPrefs, efforts: effortPrefs });
        }
        const context = body.share ? await readValues() : null;
        const effectiveReference = reference ?? (context ? await readLivePreviewBase64() : null);
        emit({ agentId: 'user', text, targets: chosen, shared: !!context, attached: !!effectiveReference });
        send({ type: 'sent' });
        await Promise.all(
          chosen.map((id) => reply(id, text, effectiveReference, context, modelMap[id] ?? '', effortMap[id] ?? '')),
        );
      } else if (body.action === 'conference') {
        await runConference(body);
      } else if (body.action === 'restore') {
        const stored = restores.get(body.id);
        if (!stored) throw Error('복원할 스냅샷이 만료되었습니다.');
        if ((await readValues()).fingerprint !== stored.fingerprint)
          throw Error('사진이나 보정값이 달라져 복원할 수 없습니다.');
        await dispatch('lr_restore_snapshot', {
          snapshotId: stored.snapshotId,
          expectedPhotoLabel: 'Lightroom selected photo',
        });
        restores.delete(body.id);
        notify('회의 적용 전 상태로 사진을 복원했습니다.');
      } else if (body.action === 'preview') {
        const offer = offers.get(body.id);
        if (!offer) throw Error('제안이 만료되었습니다.');
        if ((await readValues()).fingerprint !== offer.fingerprint)
          throw Error('사진이나 보정값이 달라졌습니다. 다시 질문하세요.');
        let plan = null;
        const changes = [];
        if (offer.delta && Object.keys(offer.delta).length > 0) {
          const parameters = Object.keys(offer.delta);
          await dispatch('lr_get_parameter_range', { parameters });
          const res = await dispatch('lr_preview_edit_plan', {
            expectedPhotoLabel: 'Lightroom selected photo',
            mode: 'delta',
            adjustments: offer.delta,
          });
          plan = res.plan;
          if (plan.photoFingerprint !== offer.fingerprint) throw Error('보정값 변경이 감지되었습니다.');
          changes.push(...plan.changes);
        }
        if (Array.isArray(offer.actions)) {
          for (const actItem of offer.actions) {
            changes.push({
              parameter: `액션: ${actItem.action}`,
              before: '-',
              after: actItem.argument ?? actItem.rating ?? actItem.flag ?? actItem.colorLabel ?? actItem.maskType ?? actItem.id ?? '실행',
            });
          }
        }
        const m = emit({
          agentId: 'studio',
          system: true,
          text: '현재 선택 사진 · 변경 미리보기',
          changes,
        });
        plans.set(m.id, { plan, actions: offer.actions || null, fingerprint: offer.fingerprint });
      } else if (body.action === 'apply') {
        const stored = plans.get(body.id);
        if (!stored) throw Error('미리보기를 다시 만드세요.');
        plans.delete(body.id);
        if ((await readValues()).fingerprint !== stored.fingerprint)
          throw Error('사진이나 보정값이 달라졌습니다. 다시 질문하세요.');
        let snapshotId;
        if (stored.plan) {
          const applied = await dispatch('lr_apply_edit_plan', {
            planId: stored.plan.planId,
            planHash: stored.plan.planHash,
          });
          snapshotId = applied?.preEditSnapshotId;
        }
        if (Array.isArray(stored.actions)) {
          for (const actItem of stored.actions) {
            const toolName = resolveActionTool(actItem);
            const { tool: _ignored, ...toolArgs } = actItem;
            await dispatch(toolName, toolArgs);
          }
        }
        notify('보정을 적용했습니다.');
        if (stored.conference && snapshotId) {
          const { fingerprint } = await readValues();
          const card = emit({
            agentId: 'studio',
            system: true,
            stage: '회의 합의 보정 적용 완료',
            text: '슬라이더 보정의 적용 전 상태를 복원할 수 있습니다.',
            applied: true,
            restorable: true,
          });
          restores.set(card.id, { snapshotId, fingerprint });
        }
      } else throw Error('지원하지 않는 요청입니다.');
    } finally {
      making = false;
      update();
    }
  }
  return {
    messages,
    emit,
    act: async (b) => {
      try {
        await act(b);
      } catch (e) {
        if (b.action === 'status') send({ type: 'status', version: null });
        else notify(e.code ? 'Lightroom에서 요청을 처리하지 못했습니다. ' + String(e.code) : e.message);
      }
    },
  };
}

// Only the embedded WKWebView can start CLI jobs or request edits via the private pipe.
// The existing MCP uses loopback solely for chat messages and pointer telemetry.
export function bridge(r, port = 7690) {
  return createServer(async (req, res) => {
    const reply = (code, obj = {}) => {
      res.writeHead(code, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify(obj));
    };
    if (req.headers.host !== '127.0.0.1:' + port || req.headers.origin || req.headers['sec-fetch-site'])
      return reply(403);
    if (!req.url?.startsWith('/')) return reply(400);
    const u = new URL('http://127.0.0.1' + req.url);
    if (req.method === 'GET' && u.pathname === '/api/health') return reply(200, { ok: true, room: true });
    if (req.method === 'GET' && u.pathname === '/api/chat') {
      const limit = Math.min(100, Math.max(1, Number(u.searchParams.get('limit')) || 25));
      return reply(200, { ok: true, messages: r.messages.slice(-limit) });
    }
    if (req.method !== 'POST') return reply(404);
    if (u.pathname === '/api/cursor') {
      req.resume();
      return reply(200, { ok: true });
    }
    if (u.pathname !== '/api/chat' || !req.headers['content-type']?.startsWith('application/json'))
      return reply(400);
    try {
      let buf = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        buf += chunk;
        if (buf.length > 16384) return reply(413);
      }
      const b = JSON.parse(buf);
      if (!externalAgentIds.has(b.agentId) || typeof b.text !== 'string' || !b.text.trim() || b.targets)
        return reply(400);
      if (
        b.kind === 'edit' ||
        (!b.kind &&
          (b.metadata?.results ||
            /^(?:Restore snapshot snap_|.*\b[A-Za-z]+\d{4} -?[\d.]+\s*→)/i.test(b.text)))
      )
        return reply(200, { ok: true });
      const message = r.emit({ agentId: b.agentId, text: b.text.slice(0, 4000), external: true });
      reply(200, { ok: true, message });
    } catch {
      reply(400);
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runtime = createRuntime(['--allow-writes', '--no-dialog', '--agent', 'antigravity'], {
    HOME: process.env.HOME,
    LIGHTROOM_MCP_APPROVAL_MODE: process.env.LIGHTROOM_MCP_APPROVAL_MODE || 'trusted-session',
  });
  const cwd = runtime.config.stateDir + '/room-workspace';
  const modelsFile = runtime.config.stateDir + '/room-models.json';
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  let savedModels = {};
  let savedEfforts = {};
  try {
    if (existsSync(modelsFile)) {
      const parsed = JSON.parse(readFileSync(modelsFile, 'utf8')) || {};
      if (parsed && typeof parsed === 'object' && ('models' in parsed || 'efforts' in parsed)) {
        savedModels = parsed.models && typeof parsed.models === 'object' ? parsed.models : {};
        savedEfforts = parsed.efforts && typeof parsed.efforts === 'object' ? parsed.efforts : {};
      } else if (parsed && typeof parsed === 'object') {
        savedModels = parsed;
      }
    }
  } catch {}
  const saveModels = (next) => {
    try {
      writeFileSync(modelsFile, JSON.stringify(next, null, 2), { mode: 0o600 });
    } catch {}
  };
  const send = (event) => process.stdout.write(JSON.stringify(event) + '\n');
  const r = room(
    send,
    (tool, args) => runtime.handlers.dispatch(tool, args),
    (id, prompt, signal, reference, modelOverride, effortOverride) =>
      ask(id, prompt, cwd, signal, reference, modelOverride, effortOverride),
    {
      savedModels,
      savedEfforts,
      saveModels,
      verifyModels: (m, e) => verifyModelSettings(m, e, cwd),
    },
  );
  const server = bridge(r);
  server.on('error', () =>
    send({ type: 'notice', text: '7690 포트가 사용 중입니다. 외부 MCP 채팅 공유를 시작하지 못했습니다.' }),
  );
  server.listen(7690, '127.0.0.1');
  const input = createInterface({ input: process.stdin });
  input.on('line', (line) => {
    try {
      void r.act(JSON.parse(line));
    } catch {}
  });
  function shutdown() {
    void r.act({ action: 'cancel' });
    server.close();
    setTimeout(() => process.exit(0), 2800).unref();
  }
  input.on('close', shutdown);
  process.on('SIGTERM', shutdown);
}
