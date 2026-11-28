// Renders public/og.png (1200x630) in the Quire identity.
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const fs = join(import.meta.dirname, '..', 'node_modules', '@fontsource');
const font = (pkg: string, re: RegExp, alias: string) => {
  const dir = join(fs, pkg, 'files');
  const f = readdirSync(dir).find((x) => re.test(x));
  if (f) GlobalFonts.registerFromPath(join(dir, f), alias);
};
font('libre-caslon-display', /latin-400-normal\.woff2$/, 'Caslon');
font('schibsted-grotesk', /latin-500-normal\.woff2$/, 'Grotesk');
font('ibm-plex-mono', /latin-400-normal\.woff2$/, 'Plex');
const c = createCanvas(1200, 630);
const x = c.getContext('2d');
x.fillStyle = '#f3eee3'; x.fillRect(0, 0, 1200, 630);
x.strokeStyle = 'rgba(185,171,143,.45)'; x.lineWidth = 1;
for (let y = 56; y < 630; y += 28) { x.beginPath(); x.moveTo(0, y); x.lineTo(1200, y); x.stroke(); }
// mark
x.save(); x.translate(80, 70); x.scale(2.2, 2.2);
const ring = (cx: number, a: number, w: number) => { x.beginPath(); x.arc(cx, 29, 19, 0, Math.PI * 2); x.strokeStyle = `rgba(28,26,22,${a})`; x.lineWidth = w; x.stroke(); };
ring(25, .22, 2.2); ring(28, .45, 2.2); ring(31, 1, 4.2);
x.beginPath(); x.moveTo(38, 40); x.lineTo(56, 58); x.lineTo(44, 58); x.closePath(); x.fillStyle = '#1f4d3a'; x.fill();
x.restore();
x.fillStyle = '#1c1a16'; x.font = '64px Caslon'; x.fillText('Quire', 240, 160);
x.font = '58px Caslon';
x.fillText('The AP desk that can’t be talked', 80, 300);
x.fillText('into paying the wrong person.', 80, 372);
x.fillStyle = '#4a463d'; x.font = '26px Grotesk';
x.fillText('ERC-8004 payees · scoped AI agent · post-quantum co-signing · QDay Aevum', 80, 450);
x.save(); x.translate(860, 545); x.rotate(-0.07);
x.strokeStyle = '#7d2620'; x.lineWidth = 5; x.strokeRect(0, -46, 270, 64);
x.fillStyle = '#7d2620'; x.font = '40px Grotesk'; x.fillText('F L A G G E D', 20, 2); x.restore();
x.fillStyle = '#6f695c'; x.font = '20px Plex'; x.fillText('The model proposes. The registry disposes.', 80, 560);
writeFileSync(join(import.meta.dirname, '..', 'public', 'og.png'), c.toBuffer('image/png'));
console.log('og.png written');
