#!/usr/bin/env node
/**
 * Deja en index.html la portada de la pelicula destacada del inicio.
 *
 * index.html trae la imagen de la portada, su precarga con prioridad alta y
 * el titulo ya escritos, para que el inicio pinte rapido y sin saltos. La
 * destacada cambia cada vez que se agrega una pelicula; si el HTML se queda
 * viejo, el navegador descarga una imagen que no se usa.
 *
 * La imagen es un fondo horizontal de TMDB sin texto (backdrop). Si TMDB no
 * tiene uno o no responde, se usa el poster entero a la derecha (is-poster).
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
const IMG = "https://image.tmdb.org/t/p";
const SIZES = "(max-width: 760px) 100vw, 70vw";

const catalog = await import(pathToFileURL(path.join(ROOT, "src/scripts/shared/catalog-data.js")).href);
const movie = catalog.getFeaturedMovie();
if (!movie) {
  console.log("[home-feature] No hay peliculas; index.html queda igual.");
  process.exit(0);
}
const code = String(movie.code || "");
const poster = movie.poster && movie.poster !== "..." ? movie.poster : null;

const escapeHtml = (text) => String(text)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

let html = fs.readFileSync(INDEX, "utf8");
const original = html;
const currentCode = (html.match(/<img id="homeFeatureImage" data-code="([^"]*)"/) || [])[1];

async function findBackdropPath() {
  const source = fs.readFileSync(path.join(ROOT, "src/scripts/services/tmdb.js"), "utf8");
  const key = (source.match(/TMDB_API_KEY\s*=\s*"([^"]+)"/) || [])[1];
  if (!key) throw new Error("No se encontro TMDB_API_KEY");
  const get = async (pathname, params = {}) => {
    const url = new URL(`https://api.themoviedb.org/3${pathname}`);
    url.searchParams.set("api_key", key);
    Object.entries(params).forEach(([name, value]) => {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, value);
    });
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`TMDB HTTP ${res.status} en ${pathname}`);
    return res.json();
  };

  let id = movie.tmdbId;
  if (!id) {
    const search = await get("/search/movie", {
      language: "es-419",
      query: movie.tmdbTitle || movie.title,
      year: movie.tmdbYear,
    });
    id = search.results?.[0]?.id;
  }
  if (!id) return null;
  // Primero un fondo sin texto; si no hay, el de la ficha.
  const images = await get(`/movie/${id}/images`, { include_image_language: "null" });
  const clean = images.backdrops?.[0]?.file_path;
  if (clean) return clean;
  const details = await get(`/movie/${id}`, { language: "es-419" });
  return details.backdrop_path || null;
}

let backdrop = null;
let tmdbFailed = false;
try {
  backdrop = await findBackdropPath();
} catch (error) {
  tmdbFailed = true;
  console.log(`[home-feature] TMDB no respondio: ${error.message}`);
}

if (tmdbFailed && currentCode === code) {
  console.log(`[home-feature] Sin TMDB, se deja la portada actual: ${movie.title}`);
  process.exit(0);
}
if (!backdrop && !poster) {
  console.log("[home-feature] La destacada no tiene imagen; index.html queda igual.");
  process.exit(0);
}

let preloadTag;
let imageTag;
if (backdrop) {
  const large = `${IMG}/w1280${backdrop}`;
  const set = `${IMG}/w780${backdrop} 780w, ${large} 1280w`;
  preloadTag = `<link rel="preload" as="image" href="${large}" imagesrcset="${set}" imagesizes="${SIZES}" fetchpriority="high">`;
  imageTag = `<img id="homeFeatureImage" data-code="${escapeHtml(code)}" src="${large}" srcset="${set}" sizes="${SIZES}" alt="" width="1280" height="720" loading="eager" fetchpriority="high" decoding="async">`;
} else {
  preloadTag = `<link rel="preload" as="image" href="${escapeHtml(poster)}" fetchpriority="high">`;
  imageTag = `<img id="homeFeatureImage" data-code="${escapeHtml(code)}" src="${escapeHtml(poster)}" alt="" width="500" height="750" loading="eager" fetchpriority="high" decoding="async">`;
}
const sectionTag = `<section class="home-feature${backdrop ? "" : " is-poster"}" aria-labelledby="homeFeatureTitle">`;

// Cada pieza que index.html tiene que traer al dia, con su reemplazo.
const SPOTS = [
  { name: "precarga", pattern: /<link rel="preload" as="image"[^>]*>/g, value: preloadTag },
  { name: "seccion", pattern: /<section class="home-feature[^"]*" aria-labelledby="homeFeatureTitle">/g, value: sectionTag },
  { name: "imagen", pattern: /<img id="homeFeatureImage"[^>]*>/g, value: imageTag },
  { name: "titulo", pattern: /<h1 id="homeFeatureTitle">[^<]*<\/h1>/g, value: `<h1 id="homeFeatureTitle">${escapeHtml(movie.title)}</h1>` },
  {
    name: "boton",
    pattern: /<a class="home-feature-play" id="homeFeaturePlay" href="[^"]*">/g,
    value: `<a class="home-feature-play" id="homeFeaturePlay" href="${escapeHtml(catalog.buildMoviePlayerUrl(movie))}">`,
  },
];

for (const spot of SPOTS) {
  const found = html.match(spot.pattern) || [];
  if (found.length !== 1) {
    throw new Error(`[home-feature] Se esperaba 1 "${spot.name}" en index.html y hay ${found.length}`);
  }
  html = html.replace(spot.pattern, () => spot.value);
}

const kind = backdrop ? "fondo horizontal" : "poster";
if (html === original) {
  console.log(`[home-feature] Al dia: ${movie.title} (${kind})`);
} else if (CHECK_ONLY) {
  console.log(`[home-feature] Desfasado: la destacada es ${movie.title} (${kind})`);
  process.exitCode = 1;
} else {
  fs.writeFileSync(INDEX, html);
  console.log(`[home-feature] index.html actualizado: ${movie.title} (${kind})`);
}
