# The Lifetime Gallery

Web de fotografía que se actualiza sola con lo que publicas en Instagram (@thelifetimegallery).

## Cómo funciona

- `index.html` es la web. Lee las fotos de `photos.json`.
- `scripts/sync-instagram.mjs` pide tus publicaciones a la API oficial de Instagram, descarga cada foto en `photos/` y actualiza `photos.json`.
- `.github/workflows/publicar.yml` ejecuta ese script **cada 6 horas** (y cada vez que cambias algo), guarda las fotos nuevas en el repositorio y publica la web en GitHub Pages.

Las fotos quedan guardadas en el repositorio: aunque borres algo en Instagram, la web no lo pierde.

## Puesta en marcha

1. **Cuenta profesional en Instagram**: Configuración → Tipo de cuenta y herramientas → Cambiar a cuenta profesional (creador o empresa). Es gratis.
2. **Repositorio en GitHub** con este código.
3. **GitHub Pages**: en el repositorio, Settings → Pages → Source: **GitHub Actions**.
4. **App de Meta y token**: en developers.facebook.com crea una app con el caso de uso de la API de Instagram, conecta tu cuenta en "Configuración de la API con inicio de sesión de Instagram" y genera un token de acceso.
5. **Guardar el token**: Settings → Secrets and variables → Actions → New repository secret, con el nombre `IG_TOKEN`. No lo pegues en ningún otro sitio.
6. **(Recomendado) Renovación automática del token**: el token caduca a los 60 días si no se renueva. Crea un token personal de GitHub (fine-grained, solo este repositorio, permiso *Secrets: Read and write*) y guárdalo como secreto `GH_PAT`. Así la web renueva el token de Instagram sola.
7. **Primera sincronización**: pestaña Actions → "Sincronizar Instagram y publicar la web" → Run workflow.

## Subir fotos a mano (carpeta "subir")

Además de Instagram, puedes añadir fotos directamente: entra en la carpeta `subir/` (o en una de sus subcarpetas, que son las categorías), pulsa **Add file → Upload files**, arrastra tus fotos y pulsa **Commit changes**. En un par de minutos estarán en la web. Más detalles en `subir/LEEME.md`.

## Personalizar

- **Categorías**: se asignan por palabras y emojis del texto de cada publicación según `categorias.json` (la primera categoría que coincida gana; si ninguna, "Otras"). Edita ese archivo para cambiarlas o añadir nuevas.
- **Título de cada foto**: es la primera línea del texto de la publicación, sin hashtags. Para fijar otro, edita la foto en `photos.json`, cambia `titulo` y añade `"tituloFijo": true` (igual con `categoria` y `"categoriaFija": true`).
- **Ocultar una foto**: añade `"oculta": true` a esa foto en `photos.json`.
- **Foto de "Sobre mí"**: sube tu retrato con el nombre `sobre-mi.jpg`.
- **Reservas y disponibilidad**: todo está en `reservas.json`.
  - `formspree`: la dirección de tu formulario de formspree.io (las solicitudes de cita te llegan al correo).
  - `dias_laborables`: 0 = domingo, 1 = lunes … 6 = sábado.
  - `franjas`: las franjas que se pueden reservar (el `id` es el que usas en `ocupado`).
  - `ocupado`: fecha `AAAA-MM-DD` y `"todo"`, `"mañana"` o `"tarde"`.
  - `vacaciones`: periodos completos sin citas.
  - `antelacion_minima_dias` y `meses_visibles`: cuánto margen pides y hasta cuándo se puede reservar.
- **Dominio propio**: añade un archivo `CNAME` con tu dominio y configúralo en Settings → Pages.

## Probar en local

```bash
IG_TOKEN=tu_token node scripts/sync-instagram.mjs
python3 -m http.server
```
