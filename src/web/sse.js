export function serveTaskEvents(request, response, taskStore, taskId, afterId) {
  const task = taskStore.get(taskId);
  if (!task) return false;
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  response.flushHeaders?.();

  const lastEventId = afterId || request.headers['last-event-id'];
  for (const event of taskStore.eventsAfter(taskId, lastEventId)) writeSse(response, event);

  if (['completed', 'failed', 'interrupted'].includes(task.status)) {
    response.end();
    return true;
  }

  const unsubscribe = taskStore.subscribe(taskId, (event) => {
    writeSse(response, event);
    if (['task.completed', 'task.failed'].includes(event.type)) setTimeout(() => response.end(), 50);
  });
  const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 15_000);
  const cleanup = () => { clearInterval(heartbeat); unsubscribe(); };
  request.on('close', cleanup);
  response.on('close', cleanup);
  return true;
}

export function writeSse(response, event) {
  response.write(`id: ${event.id}\n`);
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}
