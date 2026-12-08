// Marca o libera una franja en reservas.json a partir de una orden de texto:
//   "Ocupar 2026-12-12 mañana"   "Ocupar 2026-12-12 todo"   "Liberar 2026-12-12 tarde"   "Liberar 2026-12-12"
// La orden llega en la variable ORDEN (el título del issue). El resultado se escribe en RESULTADO_FILE.
import fs from 'node:fs/promises';

const FILE = 'reservas.json';
const orden = (process.env.ORDEN || '').trim();
const out = process.env.RESULTADO_FILE;
const decir = async (t, ok = true) => { console.log(t); if (out) await fs.writeFile(out, t); process.exitCode = ok ? 0 : 1; };
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const m = orden.match(/^(ocupar|liberar)\s+(\d{4}-\d{2}-\d{2})\s*(.*)$/i);
if (!m) {
  await decir('No he entendido la orden. Escribe, por ejemplo: "Ocupar 2026-12-12 mañana" o "Liberar 2026-12-12 tarde".', false);
} else {
  const [, acc, fecha, resto] = m;
  const R = JSON.parse(await fs.readFile(FILE, 'utf8'));
  const ids = R.franjas.map(f => f.id);
  const quien = norm(resto || 'todo');
  let franjas;
  if (quien === 'todo' || quien === 'todo el dia' || quien === 'dia completo') franjas = ids;
  else franjas = ids.filter(id => norm(id) === quien || norm(R.franjas.find(f => f.id === id).nombre) === quien);

  if (isNaN(new Date(fecha + 'T12:00:00'))) await decir(`La fecha ${fecha} no es válida.`, false);
  else if (!franjas.length) await decir(`No conozco la franja "${resto}". Las franjas son: ${ids.join(', ')} o "todo".`, false);
  else {
    R.ocupado ||= {};
    const actual = R.ocupado[fecha] === 'todo' ? ids : [].concat(R.ocupado[fecha] || []).map(x => ids.find(id => norm(id) === norm(x)) || x);
    let nuevo = norm(acc) === 'ocupar' ? [...new Set([...actual, ...franjas])] : actual.filter(x => !franjas.includes(x));
    nuevo = ids.filter(id => nuevo.includes(id));
    if (!nuevo.length) delete R.ocupado[fecha];
    else R.ocupado[fecha] = nuevo.length === ids.length ? 'todo' : nuevo.length === 1 ? nuevo[0] : nuevo;

    // Limpieza: quitar días ya pasados.
    const hoy = new Date().toISOString().slice(0, 10);
    for (const k of Object.keys(R.ocupado)) if (k < hoy) delete R.ocupado[k];
    R.ocupado = Object.fromEntries(Object.entries(R.ocupado).sort(([a], [b]) => a.localeCompare(b)));

    await fs.writeFile(FILE, JSON.stringify(R, null, 1) + '\n');
    const d = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(fecha + 'T12:00:00Z'));
    const estado = R.ocupado[fecha] ? (R.ocupado[fecha] === 'todo' ? 'completo' : `ocupado: ${[].concat(R.ocupado[fecha]).join(', ')}`) : 'libre';
    await decir(`Hecho. El ${d} queda ${estado}. La web se actualizará en 2–3 minutos.`);
  }
}
