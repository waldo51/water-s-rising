import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_DIR = join(process.cwd(), 'dist');
const SOFT_LIMIT_BYTES = 5 * 1024 * 1024; // 5 MB gzipped target

function walk(dir) {
  const entries = readdirSync(dir);
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      files.push(...walk(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

const files = walk(DIST_DIR);
let totalRaw = 0;
let totalGzip = 0;

for (const file of files) {
  const buf = readFileSync(file);
  totalRaw += buf.byteLength;
  totalGzip += gzipSync(buf, { level: 9 }).byteLength;
}

const rawKB = (totalRaw / 1024).toFixed(1);
const gzipKB = (totalGzip / 1024).toFixed(1);
const limitKB = (SOFT_LIMIT_BYTES / 1024).toFixed(0);

console.log(`Bundle size check: ${rawKB} KB raw / ${gzipKB} KB gzipped (budget: < ${limitKB} KB)`);

if (totalGzip >= SOFT_LIMIT_BYTES) {
  console.error(
    `Bundle budget exceeded: ${gzipKB} KB gzipped >= ${limitKB} KB limit.`,
  );
  process.exit(1);
}
