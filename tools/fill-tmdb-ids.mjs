#!/usr/bin/env node
/**
 * Escribe `tmdbId` en las peliculas y series que no lo tienen.
 *
 * Sin tmdbId el reproductor busca el titulo en TMDB cada vez que alguien da
 * play (sin el anio), y con ese id pide las fuentes externas en español: si
 * la busqueda se equivoca de pelicula, sale otra pelicula o nada.
 *
 * Solo se escribe un id cuando su poster en TMDB es el mismo que ya guarda la
 * entrada (los posters se eligieron con la misma busqueda y algunos se
 * corrigieron a mano). Lo que no coincide se lista para revisarlo a mano.
 *
 * Uso:
 *   node tools/fill-tmdb-ids.mjs           escribe los ids confirmados
 *   node tools/fill-tmdb-ids.mjs --check   solo muestra lo que haria
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_ONLY = process.argv.includes("--check");

const tmdbSource = fs.readFileSync(path.join(ROOT, "src/scripts/services/tmdb.js"), "utf8");
const API_KEY = (tmdbSource.match(/TMDB_API_KEY\s*=\s*"([^"]+)"/) || [])[1];
if (!API_KEY) throw new Error("No se encontro TMDB_API_KEY en src/scripts/services/tmdb.js");

const TARGETS = [
  { file: "src/scripts/data/movies.js", exportName: "MOVIES", kind: "movie" },
  { file: "src/scripts/data/series.js", exportName: "SERIES", kind: "tv" },
];

async function tmdb(pathname, params = {}) {
  const url = new URL(`https://api.themoviedb.org/3${pathname}`);
  url.searchParams.set("api_key", API_KEY);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`TMDB HTTP ${res.status} en ${pathname}`);
    return res.json();
  }
  throw new Error(`TMDB sigue limitando ${pathname}`);
}

const posterFile = (url) => (String(url || "").match(/\/([A-Za-z0-9]+\.(?:jpg|png|webp))$/) || [])[1] || null;

/** Id de TMDB cuyo poster (en cualquier idioma) es el que ya tiene la entrada. */
async function findConfirmedId(item, kind) {
  const wanted = posterFile(item.poster);
  if (!wanted) return { reason: "sin poster de TMDB para comparar" };
  const isMovie = kind === "movie";
  const query = isMovie ? (item.tmdbTitle || item.title) : (item.tmdbShow || item.title);
  const search = await tmdb(`/search/${kind}`, {
    query,
    language: "es-419",
    [isMovie ? "year" : "first_air_date_year"]: item.tmdbYear,
  });
  const results = (search?.results || []).slice(0, 5);
  // 1) El poster principal de algun resultado
  const direct = results.find((result) => posterFile(result.poster_path) === wanted);
  if (direct) return { id: direct.id };
  // 2) Entre todos los posters de esos resultados (es, en o sin idioma)
  for (const result of results) {
    const images = await tmdb(`/${kind}/${result.id}/images`);
    if ((images?.posters || []).some((poster) => posterFile(poster.file_path) === wanted)) return { id: result.id };
  }
  const first = results[0];
  return { reason: first ? `la busqueda da "${first.title || first.name}" (${first.id}) con otro poster` : "sin resultados" };
}

async function mapLimit(list, limit, worker) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const index = next++;
      out[index] = await worker(list[index]);
    }
  }));
  return out;
}

async function processTarget({ file, exportName, kind }) {
  const absolute = path.join(ROOT, file);
  const items = (await import(`${pathToFileURL(absolute).href}?t=${Date.now()}`))[exportName];
  const missing = items.filter((item) => !item.tmdbId && !item.tmdb_id);
  const results = await mapLimit(missing, 6, async (item) => ({ item, ...(await findConfirmedId(item, kind)) }));

  const raw = fs.readFileSync(absolute, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  let text = raw;
  let written = 0;
  const review = [];
  for (const { item, id, reason } of results) {
    if (!id) {
      review.push(`${item.code || ""} ${item.title}: ${reason}`);
      continue;
    }
    // El poster es unico por entrada: el id va justo antes de esa linea
    const line = new RegExp(`^([ \\t]*)poster:\\s*"${item.poster.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "m");
    const match = text.match(line);
    if (!match || text.split(match[0]).length !== 2) {
      review.push(`${item.code || ""} ${item.title}: no se encontro una unica linea de poster`);
      continue;
    }
    text = text.replace(line, `${match[1]}tmdbId: ${id},${eol}${match[0]}`);
    written += 1;
  }
  if (!CHECK_ONLY && text !== raw) fs.writeFileSync(absolute, text);
  console.log(`[tmdb-ids] ${file}: ${missing.length} sin id, ${written} ${CHECK_ONLY ? "se escribirian" : "escritos"}, ${review.length} para revisar`);
  review.forEach((note) => console.log(`  revisar: ${note}`));
}

for (const target of TARGETS) await processTarget(target);
