#!/usr/bin/env node
import readline from 'node:readline/promises';
import { resolveConfig } from '../src/config/defaults.mjs';
import { buildApprovalSummaryText, writeSignedApprovalReceipt } from '../src/permissions/approval-gate.mjs';
import { SnapshotStore } from '../src/transactions/snapshot-store.mjs';

async function main() {
  const args = process.argv.slice(2);
  const planId = args.find((a) => !a.startsWith('-'));
  const nonInteractive = args.includes('--yes');

  if (!planId || args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node scripts/approve-plan.mjs <planId>');
    console.log('Inspects a pending Lightroom edit plan and issues a single-use HMAC-signed local user approval receipt.');
    process.exit(planId ? 0 : 1);
  }

  const config = resolveConfig();
  const store = new SnapshotStore(config);
  const plan = store.loadPlan(planId);

  if (plan.status !== 'pending_approval') {
    console.error(`Plan '${planId}' is in state '${plan.status}' and cannot be approved.`);
    process.exit(1);
  }

  if (Date.now() > Date.parse(plan.expiresAt)) {
    console.error(`Plan '${planId}' expired at ${plan.expiresAt}. Create a new plan via lr_preview_edit_plan.`);
    process.exit(1);
  }

  console.log('\n========================================');
  console.log(buildApprovalSummaryText(plan));
  console.log('========================================\n');

  if (!nonInteractive) {
    if (!process.stdin.isTTY) {
      console.error('Interactive TTY confirmation is required to issue a human approval receipt.');
      process.exit(1);
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question('Type "APPROVE" to authorize this exact edit plan: ')).trim();
      if (answer !== 'APPROVE') {
        console.log('Approval cancelled. No receipt was written.');
        process.exit(2);
      }
    } finally {
      rl.close();
    }
  }

  const { receiptPath } = writeSignedApprovalReceipt(config, plan, {
    approvedBy: `local-user-cli:${process.env.USER || 'unknown'}`,
  });
  console.log(`Approved. Signed single-use receipt written to: ${receiptPath}`);
  console.log(`Now call lr_apply_edit_plan with planId="${plan.planId}" and planHash="${plan.planHash}".`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
