// Descarga las publicaciones de Instagram y actualiza photos.json + la carpeta photos/.
// Necesita la variable IG_TOKEN (token de larga duración de la API de Instagram).
// Uso: IG_TOKEN=... node scripts/sync-instagram.mjs
import fs from 'node:fs/promises';
import path from 'node:path';

const TOKEN = (process.env.IG_TOKEN || '').trim();
// Dos tipos de clave:
//  - "IG..."  -> API de Instagram con inicio de sesión de Instagram (graph.instagram.com)
//  - "EAA..." -> API de Instagram con inicio de sesión de Facebook (graph.facebook.com, necesita página de Facebook)
const FB = TOKEN.startsWith('EAA');
const API = process.env.IG_API_BASE || (FB ? 'https://graph.facebook.com/v21.0' : 'https://graph.instagram.com');
const MAX = Number(process.env.MAX_POSTS || 200);
const OUT = 'photos.json';
const DIR = 'photos';

// Hashtag (sin #, en minúsculas) -> categoría de la galería. Edítalo a tu gusto.
const CATEGORIAS = {
  paisaje: 'Paisaje', landscape: 'Paisaje', landscapephotography: 'Paisaje', mar: 'Paisaje', montaña: 'Paisaje', atardecer: 'Paisaje', sunset: 'Paisaje',
  ciudad: 'Ciudad', city: 'Ciudad', street: 'Ciudad', streetphotography: 'Ciudad', urbano: 'Ciudad', arquitectura: 'Ciudad', architecture: 'Ciudad',
  retrato: 'Retrato', portrait: 'Retrato', portraitphotography: 'Retrato', retratos: 'Retrato',
  naturaleza: 'Naturaleza', nature: 'Naturaleza', wildlife: 'Naturaleza', flores: 'Naturaleza', animales: 'Naturaleza', macro: 'Naturaleza'
};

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
  const tags = [...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map(m => m[1].toLowerCase());
  const categoria = tags.map(t => CATEGORIAS[t]).find(Boolean) || 'Otras';
  const primera = caption.split('\n').map(l => l.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/@[\w.]+/g, '').trim()).find(Boolean) || '';
  const titulo = primera.length > 80 ? primera.slice(0, 77).replace(/\s+\S*$/, '') + '…' : primera;
  return { titulo, categoria };
}

function imagenDe(post) {
  if (post.media_type === 'IMAGE') return post.media_url;
  if (post.media_type === 'VIDEO') return post.thumbnail_url;
  const c = post.children?.data?.[0];
  return c ? (c.media_type === 'VIDEO' ? c.thumbnail_url : c.media_url) : post.media_url;
}

const campos = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}';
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

let actuales = [];
try { actuales = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}
const porId = new Map(actuales.map(p => [p.id, p]));
await fs.mkdir(DIR, { recursive: true });

let nuevas = 0;
for (const post of posts) {
  const src = imagenDe(post);
  if (!src) continue;
  const file = path.posix.join(DIR, `${post.id}.jpg`);
  const previa = porId.get(post.id);
  let size = previa?.w ? { w: previa.w, h: previa.h } : null;
  try { await fs.access(file); } catch {
    const r = await fetch(src);
    if (!r.ok) { console.warn(`No se pudo descargar la foto ${post.id} (${r.status}).`); continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    await fs.writeFile(file, buf);
    size = imageSize(buf);
    nuevas++;
  }
  if (!size) size = imageSize(await fs.readFile(file));
  const { titulo, categoria } = datosDelTexto(post.caption);
  porId.set(post.id, {
    ...previa,
    id: post.id,
    src: file,
    w: size.w, h: size.h,
    titulo: previa?.tituloFijo ? previa.titulo : titulo,
    categoria: previa?.categoriaFija ? previa.categoria : categoria,
    fecha: post.timestamp,
    enlace: post.permalink,
    tipo: post.media_type
  });
}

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
