#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { verifyModelSettings, ask } from '../studio/room/providers.mjs';

const modelsFile = path.join(homedir(), '.config', 'lightroom-controller-mcp', 'room-models.json');
let models = {};
let efforts = {};
if (existsSync(modelsFile)) {
  try {
    const parsed = JSON.parse(readFileSync(modelsFile, 'utf8'));
    models = parsed.models || parsed || {};
    efforts = parsed.efforts || {};
  } catch {}
}

console.log('=== LightLoom 저장된 모델·추론 설정 ===');
console.log('파일:', modelsFile);
console.log(JSON.stringify({ models, efforts }, null, 2));
console.log('\n=== CLI 설정 및 모델·추론 적용 검사 ===');

const report = verifyModelSettings(models, efforts, process.cwd());
for (const item of report) {
  console.log(`\n[${item.ok ? 'OK' : 'WARN'}] ${item.name} (${item.id})`);
  console.log(`  선택 설정 : model=${item.model}, effort=${item.effort}`);
  console.log(`  실행 플래그: ${item.cliFlags || '(미설치)'}`);
  console.log(`  진단 결과 : ${item.detail}`);
}

if (process.argv.includes('--live')) {
  console.log('\n=== 실제 CLI 1회 응답 검증 (--live) ===');
  for (const item of report) {
    if (!item.ok) {
      console.log(`[SKIP] ${item.name}: 사전 검사 실패`);
      continue;
    }
    const ac = new AbortController();
    const start = Date.now();
    try {
      const reply = await ask(
        item.id,
        '테스트입니다. "OK" 한 단어만 답하세요.',
        process.cwd(),
        ac.signal,
        null,
        item.model,
        item.effort,
      );
      console.log(`[PASS] ${item.name} (${Date.now() - start}ms): ${reply.slice(0, 80)}`);
    } catch (err) {
      console.log(`[FAIL] ${item.name}: ${err.message}`);
    }
  }
}
