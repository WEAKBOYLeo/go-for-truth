import { verify as defaultVerify } from '../core/orchestrator.js';

export function createTaskManager({ taskStore, cwd, verifyRunner = defaultVerify, maxConcurrent, maxQueued } = {}) {
  const concurrentLimit = maxConcurrent ?? Number(process.env.GTA_WEB_MAX_CONCURRENT_TASKS || 1);
  const queueLimit = maxQueued ?? Number(process.env.GTA_WEB_MAX_QUEUED_TASKS || 10);
  const queue = [];
  let running = 0;

  function create(input) {
    taskStore.cleanup?.();
    if (queue.length >= queueLimit) {
      const error = new Error('Verification queue is full.'); error.code = 'queue_full'; error.statusCode = 429; throw error;
    }
    const task = taskStore.create(input);
    queue.push(task.id);
    queueMicrotask(drain);
    return task;
  }

  async function drain() {
    while (running < concurrentLimit && queue.length) {
      const taskId = queue.shift();
      running += 1;
      runTask(taskId).finally(() => { running -= 1; queueMicrotask(drain); });
    }
  }

  async function runTask(taskId) {
    const task = taskStore.get(taskId);
    if (!task) return;
    taskStore.markRunning(taskId);
    const controller = new AbortController();
    try {
      const verificationInput = task.input.inputType === 'url'
        ? { inputType: 'url', url: task.input.url }
        : { inputType: 'text', text: task.input.text };
      const result = await verifyRunner({ ...verificationInput, budgetMode: task.input.budgetMode, language: task.input.language }, {
        cwd, budgetMode: task.input.budgetMode, outputLanguage: task.input.language, taskId,
        signal: controller.signal,
        onEvent: async (event) => taskStore.appendEvent(taskId, event),
      });
      taskStore.markCompleted(taskId, result);
    } catch (error) {
      controller.abort(error);
      taskStore.markFailed(taskId, error);
    }
  }

  function stats() { return { maxConcurrentTasks: concurrentLimit, maxQueuedTasks: queueLimit, runningTasks: running, queuedTasks: queue.length }; }
  return { create, stats, drain };
}
