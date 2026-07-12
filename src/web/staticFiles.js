import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

export async function serveStatic(response, publicRoot, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  if (!relative || relative.includes('\0')) return false;
  const root = resolve(publicRoot);
  const filePath = resolve(root, relative);
  if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) return false;
  const extension = extname(filePath).toLowerCase();
  if (!MIME[extension]) return false;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
  } catch { return false; }
  response.writeHead(200, {
    'content-type': MIME[extension],
    'cache-control': extension === '.html' ? 'no-cache' : 'public, max-age=300',
    'x-content-type-options': 'nosniff',
  });
  createReadStream(filePath).pipe(response);
  return true;
}
