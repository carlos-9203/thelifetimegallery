// Descarga las publicaciones de Instagram y actualiza photos.json + la carpeta photos/.
// Necesita la variable IG_TOKEN (token de larga duración de la API de Instagram).
// Uso: IG_TOKEN=... node scripts/sync-instagram.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const TOKEN = (process.env.IG_TOKEN || '').trim();
// Dos tipos de clave:
//  - "IG..."  -> API de Instagram con inicio de sesión de Instagram (graph.instagram.com)
//  - "EAA..." -> API de Instagram con inicio de sesión de Facebook (graph.facebook.com, necesita página de Facebook)
const FB = TOKEN.startsWith('EAA');
const API = process.env.IG_API_BASE || (FB ? 'https://graph.facebook.com/v21.0' : 'https://graph.instagram.com');
const MAX = Number(process.env.MAX_POSTS || 200);
const OUT = 'photos.json';
const DIR = 'photos';
const VIDEO_MAX_MB = 50; // vídeos más grandes (ya comprimidos) se descartan

// Reglas de categorías: categorias.json (la primera que coincida gana; si ninguna, "Otras").
const normal = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let REGLAS = [];
try { REGLAS = JSON.parse(await fs.readFile('categorias.json', 'utf8')).categorias || []; } catch { console.warn('No hay categorias.json: todo irá a "Otras".'); }
export function categoriaDe(texto) {
  const t = normal(texto);
  for (const r of REGLAS) if ((r.palabras || []).some(p => p && t.includes(normal(p)))) return r.nombre;
  return 'Otras';
}

if (!TOKEN) {
  console.log('No hay IG_TOKEN: no se sincroniza nada (la web se publica con las fotos que ya hay).');
  process.exit(0);
}

async function getJSON(url) {
  const r = await fetch(url);
  // Nunca mostramos la URL: lleva el token.
  if (!r.ok) throw new Error(`La API de Instagram respondió ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

// Tamaño de un JPEG o PNG leyendo su cabecera (sin dependencias).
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
  return {};
}

function datosDelTexto(caption = '') {
  const categoria = categoriaDe(caption);
  const primera = caption.split('\n').map(l => l.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/@[\w.]+/g, '').trim()).find(Boolean) || '';
  const titulo = primera.length > 80 ? primera.slice(0, 77).replace(/\s+\S*$/, '') + '…' : primera;
  return { titulo, categoria };
}

// Todos los elementos de una publicación (un carrusel puede tener hasta 20).
// Cada uno: { img: url de la imagen (o miniatura del vídeo), video: url del mp4 si es vídeo }.
function mediosDe(post) {
  const uno = m => m.media_type === 'VIDEO' ? { img: m.thumbnail_url, video: m.media_url || null, esVideo: true } : { img: m.media_url };
  if (post.media_type === 'CAROUSEL_ALBUM' && post.children?.data?.length) return post.children.data.map(uno);
  return [uno(post)];
}

async function descargar(url, file) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  await fs.writeFile(file, buf);
  return buf;
}

let ffmpeg = null;
async function hayFfmpeg() {
  if (ffmpeg === null) { try { await run('ffmpeg', ['-version']); ffmpeg = true; } catch { ffmpeg = false; console.log('ffmpeg no está instalado: los vídeos se guardan sin comprimir.'); } }
  return ffmpeg;
}

// Descarga un vídeo, lo comprime (máx. 1280 px, buena calidad para web) y devuelve true si queda guardado.
async function guardarVideo(url, file) {
  const tmp = file + '.orig';
  try {
    await descargar(url, tmp);
    if (await hayFfmpeg()) {
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp,
        '-vf', "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', file], { maxBuffer: 1 << 24 });
      await fs.unlink(tmp);
    } else {
      await fs.rename(tmp, file);
    }
    const mb = (await fs.stat(file)).size / 1048576;
    if (mb > VIDEO_MAX_MB) { await fs.unlink(file); console.warn(`Vídeo descartado por tamaño (${mb.toFixed(0)} MB): ${file}`); return false; }
    return true;
  } catch (e) {
    await fs.rm(tmp, { force: true }); await fs.rm(file, { force: true });
    console.warn(`Vídeo descartado (${e.message.split('\n')[0]}): ${file}`);
    return false;
  }
}

const campos = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}';
// Con clave de Facebook hay que averiguar el id de la cuenta de Instagram conectada a la página.
let cuenta = 'me';
if (FB) {
  cuenta = process.env.IG_USER_ID || '';
  if (!cuenta) {
    const tk = `access_token=${encodeURIComponent(TOKEN)}`;
    const yo = await getJSON(`${API}/me?fields=instagram_business_account&${tk}`).catch(() => ({}));
    cuenta = yo.instagram_business_account?.id || '';
    if (!cuenta) {
      const paginas = await getJSON(`${API}/me/accounts?fields=name,instagram_business_account&${tk}`);
      cuenta = (paginas.data || []).map(p => p.instagram_business_account?.id).find(Boolean) || '';
    }
  }
  if (!cuenta) throw new Error('La clave es de Facebook, pero no encuentro ninguna cuenta de Instagram conectada a tu página.');
  console.log('Usando la API de Instagram con inicio de sesión de Facebook.');
}
let url = `${API}/${cuenta}/media?fields=${encodeURIComponent(campos)}&limit=50&access_token=${encodeURIComponent(TOKEN)}`;
const posts = [];
while (url && posts.length < MAX) {
  const page = await getJSON(url);
  posts.push(...(page.data || []));
  url = page.paging?.next;
}
console.log(`Instagram devolvió ${posts.length} publicaciones.`);

// ---- Colaboraciones: publicaciones de otras cuentas en las que apareces como colaborador.
// Se listan en colaboraciones.json y se buscan en la cuenta del autor con "business discovery"
// (solo funciona con la clave de Facebook y si la otra cuenta es profesional: creador o empresa).
let colabs = [];
try { colabs = JSON.parse(await fs.readFile('colaboraciones.json', 'utf8')).colaboraciones || []; } catch {}
const codigo = u => (String(u).match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/) || [])[1];
if (colabs.length && !FB) console.warn('Las colaboraciones necesitan la clave de Facebook (EAA…): se omiten.');
if (colabs.length && FB) {
  const porCuenta = {};
  for (const c of colabs) {
    const cod = codigo(c.enlace), user = String(c.cuenta || '').replace(/^@/, '').trim();
    if (!cod) { console.warn(`Colaboración con enlace no válido: ${JSON.stringify(c)}`); continue; }
    if (!user) continue; // sin cuenta: se muestra incrustada en la web, no se descarga
    (porCuenta[user] ||= new Set()).add(cod);
  }
  for (const [user, cods] of Object.entries(porCuenta)) {
    let after = '', paginas = 0, conHijos = true;
    while (cods.size && paginas < 20) {
      const sub = (conHijos ? campos : campos.replace(/,children\{[^}]*\}/, ''));
      const f = `business_discovery.username(${user}){media${after ? `.after(${after})` : ''}.limit(50){${sub}}}`;
      let d;
      try { d = await getJSON(`${API}/${cuenta}?fields=${encodeURIComponent(f)}&access_token=${encodeURIComponent(TOKEN)}`); }
      catch (e) {
        if (conHijos) { conHijos = false; continue; } // algunas versiones no dejan pedir el carrusel: solo la portada
        console.warn(`No se puede leer @${user} (¿es una cuenta profesional?): ${e.message.slice(0, 160)}`); break;
      }
      const m = d.business_discovery?.media;
      for (const post of m?.data || []) {
        const cod = codigo(post.permalink);
        if (cods.has(cod)) { cods.delete(cod); posts.push({ ...post, _colab: user }); console.log(`Colaboración añadida: @${user} ${cod}`); }
      }
      after = m?.paging?.cursors?.after; paginas++;
      if (!after || !m?.paging?.next) break;
    }
    for (const cod of cods) console.warn(`No encuentro la colaboración ${cod} en @${user}.`);
  }
}

let actuales = [];
try { actuales = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}
const porId = new Map(actuales.map(p => [p.id, p]));
await fs.mkdir(DIR, { recursive: true });

let nuevas = 0;
for (const post of posts) {
  const medios = mediosDe(post);
  const previa = porId.get(post.id);
  const fotos = [];
  for (let i = 0; i < medios.length; i++) {
    const m = medios[i];
    // La primera conserva el nombre de siempre (id.jpg); las demás, id-2.jpg, id-3.jpg…
    const base = path.posix.join(DIR, i ? `${post.id}-${i + 1}` : post.id);
    const file = base + '.jpg';
    let video = null;
    if (m.esVideo) {
      // Si no se puede conseguir el vídeo, se descarta este elemento entero.
      if (!m.video) { console.warn(`Instagram no da el vídeo ${i + 1} de ${post.id}: se descarta.`); continue; }
      video = base + '.mp4';
      let tiene = true;
      try { await fs.access(video); } catch { tiene = await guardarVideo(m.video, video); if (tiene) nuevas++; }
      if (!tiene) continue;
    }
    if (!m.img) { if (video) await fs.rm(video, { force: true }); continue; }
    const ya = previa?.fotos?.find(f => f.src === file) || (i === 0 && previa?.w ? { w: previa.w, h: previa.h } : null);
    let size = ya?.w ? { w: ya.w, h: ya.h } : null;
    try { await fs.access(file); } catch {
      try { size = imageSize(await descargar(m.img, file)); if (!video) nuevas++; }
      catch (e) { console.warn(`No se pudo descargar la imagen ${i + 1} de ${post.id} (${e.message}).`); if (video) await fs.rm(video, { force: true }); continue; }
    }
    if (!size) size = imageSize(await fs.readFile(file));
    fotos.push(video ? { src: file, w: size.w, h: size.h, video } : { src: file, w: size.w, h: size.h });
  }
  if (!fotos.length) continue;
  const { titulo, categoria } = datosDelTexto(post.caption);
  porId.set(post.id, {
    ...previa,
    id: post.id,
    src: fotos[0].src,
    w: fotos[0].w, h: fotos[0].h,
    fotos,
    titulo: previa?.tituloFijo ? previa.titulo : titulo,
    categoria: previa?.categoriaFija ? previa.categoria : categoria,
    texto: post.caption || '',
    fecha: post.timestamp,
    enlace: post.permalink,
    tipo: post.media_type,
    ...(post._colab ? { colaboracion: post._colab } : {})
  });
}

// PRUEBA TEMPORAL: ¿da la API la ubicación de las publicaciones? (resultado en prueba-ubicacion.json)
{
  const res = {};
  for (const id of ['18024431423157330', '18048476120074507', '17850709335543572', '17984713955832239']) {
    for (const f of ['location', 'location{id,name,latitude,longitude}']) {
      try { res[`${id} ${f}`] = await getJSON(`${API}/${id}?fields=${encodeURIComponent('id,' + f)}&access_token=${encodeURIComponent(TOKEN)}`); }
      catch (e) { res[`${id} ${f}`] = String(e.message).slice(0, 300); }
    }
  }
  await fs.writeFile('prueba-ubicacion.json', JSON.stringify(res, null, 1) + '\n');
}

// Foto de perfil → icono de la pestaña (favicon.png redondo) y de la pantalla de inicio (apple-touch-icon.png).
try {
  const yo = await getJSON(`${API}/${cuenta}?fields=profile_picture_url&access_token=${encodeURIComponent(TOKEN)}`);
  if (yo.profile_picture_url && await hayFfmpeg()) {
    const r = await fetch(yo.profile_picture_url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const nueva = Buffer.from(await r.arrayBuffer());
    const vieja = await fs.readFile('perfil.jpg').catch(() => null);
    if (!vieja || !vieja.equals(nueva)) {
      await fs.writeFile('perfil.jpg', nueva);
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', 'perfil.jpg', '-vf',
        "crop='min(iw,ih)':'min(iw,ih)',scale=128:128,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip(64.5-hypot(X-63.5,Y-63.5),0,1)'",
        '-frames:v', '1', 'favicon.png']);
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', 'perfil.jpg', '-vf',
        "crop='min(iw,ih)':'min(iw,ih)',scale=180:180", '-frames:v', '1', 'apple-touch-icon.png']);
      console.log('Icono actualizado con la foto de perfil.');
    }
  }
} catch (e) { console.log('No pude actualizar el icono con la foto de perfil:', e.message); }

const lista = [...porId.values()].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
await fs.writeFile(OUT, JSON.stringify(lista, null, 1) + '\n');
console.log(`Fotos nuevas: ${nuevas}. Total en la web: ${lista.length}.`);

// Renovar el token (dura 60 días; renovarlo a menudo lo mantiene vivo).
if (process.env.NEW_TOKEN_FILE && !FB) {
  try {
    const r = await getJSON(`${API}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(TOKEN)}`);
    if (r.access_token) {
      await fs.writeFile(process.env.NEW_TOKEN_FILE, r.access_token, { mode: 0o600 });
      console.log(`Token renovado; caduca en ${Math.round((r.expires_in || 0) / 86400)} días.`);
    }
  } catch (e) {
    console.warn('No se pudo renovar el token (no es grave si es reciente):', e.message);
  }
}
