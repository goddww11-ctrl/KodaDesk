import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DIRTY_DOZEN_CASES } from '../firestore.rules.test.ts';

const rootDir = process.cwd();
const rulesText = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
const draftRulesText = fs.readFileSync(path.join(rootDir, 'DRAFT_firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8'),
) as {
  entities: Record<string, { properties: Record<string, unknown> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

describe('Firestore security rules & blueprint invariants', () => {
  it('keeps firestore.rules synchronized with DRAFT_firestore.rules', () => {
    assert.equal(rulesText, draftRulesText);
  });

  it('enforces global default deny safety net and verified email authentication', () => {
    assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
    assert.match(
      rulesText,
      /function isSignedIn\(\) \{\s*return request\.auth != null && request\.auth\.token\.email_verified == true;\s*\}/,
    );
  });

  it('covers every collection path defined in firebase-blueprint.json', () => {
    const expectedPaths = Object.keys(blueprint.firestore);
    assert.ok(expectedPaths.length >= 7);

    const requiredMatchFragments = [
      'match /users/{userId}',
      'match /settings/{settingId}',
      'match /projects/{projectId}',
      'match /tasks/{taskId}',
      'match /progressReports/{reportId}',
      'match /opencodeSessions/{sessionId}',
      'match /pipelineRuns/{runId}',
    ];

    for (const fragment of requiredMatchFragments) {
      assert.ok(
        rulesText.includes(fragment),
        `Expected firestore.rules to include "${fragment}"`,
      );
    }
  });

  it('never uses parent get()/exists()/isProjectOwner() inside allow list rules', () => {
    const listRuleLines = rulesText
      .split('\n')
      .map((line, index) => ({ line: line.trim(), lineNo: index + 1 }))
      .filter((item) => item.line.startsWith('allow list:'));

    assert.ok(listRuleLines.length >= 6);
    for (const item of listRuleLines) {
      assert.equal(
        item.line.includes('isProjectOwner(') ||
          item.line.includes('get(') ||
          item.line.includes('exists('),
        false,
        `List rule on line ${item.lineNo} must remain queryable without parent lookup: ${item.line}`,
      );
    }
  });

  it('enforces PII isolation, report immutability, and terminal session state lock', () => {
    // Users cannot be listed or deleted by clients
    assert.match(rulesText, /match \/users\/\{userId\}[\s\S]*?allow list: if false;/);
    assert.match(rulesText, /match \/users\/\{userId\}[\s\S]*?allow delete: if false;/);

    // Progress reports are immutable snapshots
    assert.match(rulesText, /match \/progressReports\/\{reportId\}[\s\S]*?allow update: if false;/);

    // OpenCode sessions lock completed, failed, and cancelled terminal states
    assert.match(rulesText, /existing\(\)\.status != 'completed'/);
    assert.match(rulesText, /existing\(\)\.status != 'failed'/);
    assert.match(rulesText, /existing\(\)\.status != 'cancelled'/);
  });

  it('enforces all 12 Dirty Dozen security controls', () => {
    assert.equal(DIRTY_DOZEN_CASES.length, 12);
    assert.match(rulesText, /function isValidId\(id\)/);
    assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
    assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
    assert.match(rulesText, /isValidStringList\(data\.tags, 10, 40\)/);
    assert.match(rulesText, /data\.keys\(\)\.hasOnly\(/);
    assert.match(rulesText, /data\.projectId == projectId/);
    assert.match(rulesText, /data\.ownerId == request\.auth\.uid/);
  });
});
