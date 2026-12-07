#!/usr/bin/env node
/**
 * Deja en index.html el poster de la pelicula destacada del inicio.
 *
 * index.html precarga ese poster con prioridad alta para que la portada
 * pinte rapido. La destacada cambia cada vez que se agrega una pelicula; si
 * el HTML se queda con el poster viejo, el navegador descarga una imagen que
 * no se usa y despues la cambia por la buena.
 *
 * Uso:
 *   node tools/sync-home-feature.mjs           actualiza index.html
 *   node tools/sync-home-feature.mjs --check   solo avisa si esta desfasado
 *
 * El flujo "Stamp new catalog items" lo ejecuta en cada push que toque
 * movies.js, despues de sellar las fechas.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_ONLY = process.argv.includes("--check");
const INDEX = path.join(ROOT, "index.html");

const { getFeaturedMovie } = await import(pathToFileURL(path.join(ROOT, "src/scripts/shared/catalog-data.js")).href);
const movie = getFeaturedMovie();
const poster = movie && movie.poster && movie.poster !== "..." ? movie.poster : null;
if (!poster) {
  console.log("[home-feature] La destacada no tiene poster guardado; index.html queda igual.");
  process.exit(0);
}
if (/["<>\s]/.test(poster)) throw new Error(`[home-feature] URL de poster no valida: ${poster}`);

// Los dos sitios donde index.html nombra el poster de la portada.
const SPOTS = [
  { name: "precarga", pattern: /(<link rel="preload" as="image" href=")[^"]*(")/g },
  { name: "imagen", pattern: /(<img id="homeFeatureImage" src=")[^"]*(")/g },
];

let html = fs.readFileSync(INDEX, "utf8");
const original = html;
for (const spot of SPOTS) {
  const found = html.match(spot.pattern) || [];
  if (found.length !== 1) {
    throw new Error(`[home-feature] Se esperaba 1 "${spot.name}" en index.html y hay ${found.length}`);
  }
  html = html.replace(spot.pattern, (_, before, after) => before + poster + after);
}

if (html === original) {
  console.log(`[home-feature] Al dia: ${movie.title}`);
} else if (CHECK_ONLY) {
  console.log(`[home-feature] Desfasado: la destacada es ${movie.title}`);
  process.exitCode = 1;
} else {
  fs.writeFileSync(INDEX, html);
  console.log(`[home-feature] index.html actualizado: ${movie.title}`);
}
