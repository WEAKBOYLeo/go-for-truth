import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskManager } from '../src/web/taskManager.js';
import { createTaskStore } from '../src/web/taskStore.js';

test('task manager aborts the task signal when verification fails', async () => {
  const taskStore = createTaskStore();
  let taskSignal;
  const taskManager = createTaskManager({
    taskStore,
    cwd: process.cwd(),
    verifyRunner: async (_input, options) => {
      taskSignal = options.signal;
      throw Object.assign(new Error('stage timeout'), { code: 'stage_timeout', stageName: 'v3_challenge_jury' });
    },
  });

  const task = taskManager.create({ inputType: 'text', text: '一个长度足够的事实核验声明。', language: 'zh', budgetMode: 'medium' });
  for (let attempt = 0; attempt < 20 && taskStore.get(task.id).status !== 'failed'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  assert.ok(taskSignal instanceof AbortSignal);
  assert.equal(taskSignal.aborted, true);
  assert.equal(taskStore.get(task.id).status, 'failed');
  assert.equal(taskStore.get(task.id).error.stage, 'v3_challenge_jury');
});
