// Run with Node after replacing a supplied PNG. These full-resolution WebP
// copies ship with the site, so production builds do not need FFmpeg.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const assets = [
  'images/film-desktop',
  'film-frames/35mm-controls',
  'film-frames/135-landscape',
  'film-frames/135-portrait',
  'film-frames/fuji-c200',
  'film-frames/kodak-gold-200',
  'film-frames/fuji-simple-ace',
  'film-frames/fomapan-400',
  'film-frames/kodak-ultramax-400',
];

for (const name of assets) {
  const base = fileURLToPath(new URL('../public/' + name, import.meta.url));
  const source = base + '.png';
  const output = base + '.webp';
  execFileSync('ffmpeg', [
    '-nostdin', '-v', 'error', '-i', source, '-frames:v', '1',
    '-c:v', 'libwebp', '-pix_fmt', 'bgra', '-compression_level', '6', '-quality', '92',
    '-y', output,
  ], { stdio: 'inherit' });
  console.log(name, statSync(source).size, '→', statSync(output).size, 'bytes');
}
