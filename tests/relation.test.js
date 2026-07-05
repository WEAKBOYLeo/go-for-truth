import test from 'node:test';
import assert from 'node:assert/strict';
import { inferEvidenceRelation, relationConfidence } from '../src/evidence/relation.js';

test('inferEvidenceRelation detects refuting evidence', () => {
  const relation = inferEvidenceRelation(
    { text: '某项目昨天被黑客攻击' },
    { title: '官方辟谣：没有发生黑客攻击', snippet: '该项目否认相关传闻。', sourceType: 'official' },
  );
  assert.equal(relation, 'refutes');
});

test('relationConfidence returns numeric confidence', () => {
  const confidence = relationConfidence(
    { text: '项目损失 5000 万美元' },
    { title: '官方公告显示项目损失 5000 万美元', snippet: '损失金额为 5000 万美元。', sourceType: 'official', score: 0.8 },
  );
  assert.equal(confidence > 0, true);
});
