import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeJsonReport(report, reportsDir) {
  await mkdir(reportsDir, { recursive: true });
  const path = join(reportsDir, `${report.id}.json`);
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return path;
}
