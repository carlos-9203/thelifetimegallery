// Añade a la galería las fotos subidas a la carpeta "subir/".
// - El nombre del archivo es el título:  "atardecer-en-el-puerto.jpg" -> "Atardecer en el puerto"
// - La subcarpeta es la categoría:       "subir/Paisaje/foto.jpg"      -> categoría "Paisaje"
// Cada foto se reduce a 2048 px como máximo (si sharp está instalado), se mueve a photos/
// y se apunta en photos.json. La carpeta subir/ queda vacía para la siguiente vez.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const IN = 'subir';
const OUT = 'photos.json';
const DIR = 'photos';
const MAX = 2048;
const OK = new Set(['.jpg', '.jpeg', '.png', '.webp']);

let sharp = null;
try { sharp = (await import('sharp')).default; } catch { console.log('sharp no está instalado: las fotos se copian tal cual.'); }

async function* walk(dir) {
  let entries = [];
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

function imageSize(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const f = b.toString('ascii', 12, 16);
    if (f === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (f === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (f === 'VP8L') { const n = b.readUInt32LE(21); return { w: 1 + (n & 0x3fff), h: 1 + ((n >> 14) & 0x3fff) }; }
  }
  return {};
}

const titulo = f => {
  const t = path.basename(f, path.extname(f)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Nombres automáticos de cámara o móvil (IMG_1234, DSC0001, 20260312_101500…) no son buenos títulos.
  if (/^(img|dsc|dscn|pxl|photo|foto|image|imagen|whatsapp image)?\s?[\d\s.]*$/i.test(t) || /^(img|dsc|pxl)\s?\d/i.test(t)) return '';
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const categoria = f => {
  const parts = path.relative(IN, path.dirname(f)).split(path.sep).filter(Boolean);
  if (!parts.length) return 'Otras';
  const c = parts[0].replace(/[-_]+/g, ' ').trim();
  return c.charAt(0).toUpperCase() + c.slice(1);
};

let lista = [];
try { lista = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}
await fs.mkdir(DIR, { recursive: true });

let n = 0;
for await (const f of walk(IN)) {
  const ext = path.extname(f).toLowerCase();
  if (path.basename(f).startsWith('.') || /^leeme/i.test(path.basename(f))) continue;
  if (!OK.has(ext)) {
    console.warn(`Ignorada (formato no válido para la web, usa JPG o PNG): ${f}`);
    continue;
  }
  const original = await fs.readFile(f);
  const hash = crypto.createHash('sha1').update(original).digest('hex').slice(0, 10);
  const id = `subida-${hash}`;
  if (lista.some(p => p.id === id)) { await fs.unlink(f); console.log(`Ya estaba en la galería: ${f}`); continue; }

  let buf = original, outExt = ext === '.jpeg' ? '.jpg' : ext;
  if (sharp) {
    buf = await sharp(original).rotate().resize({ width: MAX, height: MAX, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    outExt = '.jpg';
  }
  const file = path.posix.join(DIR, id + outExt);
  await fs.writeFile(file, buf);
  const { w, h } = imageSize(buf);
  const st = await fs.stat(f);
  lista.push({ id, src: file, w, h, titulo: titulo(f), categoria: categoria(f), fecha: new Date().toISOString(), fuente: 'subida', tituloFijo: true, categoriaFija: true, archivo: path.basename(f), bytesOriginal: st.size });
  await fs.unlink(f);
  n++;
  console.log(`Añadida: ${f} -> ${file}`);
}

lista.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
await fs.writeFile(OUT, JSON.stringify(lista, null, 1) + '\n');
console.log(`Fotos subidas añadidas: ${n}. Total en la web: ${lista.length}.`);
