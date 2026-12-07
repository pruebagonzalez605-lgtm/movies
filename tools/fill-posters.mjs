#!/usr/bin/env node
/**
 * Rellena el campo `poster` de las peliculas y series que no lo tienen.
 *
 * Sin poster en los datos, cada tarjeta le pregunta a TMDB cual es su poster
 * la primera vez que un visitante la ve (una consulta por tarjeta). Con el
 * poster escrito aqui la tarjeta descarga la imagen directamente.
 *
 * Uso:
 *   node tools/fill-posters.mjs           escribe los posters que falten
 *   node tools/fill-posters.mjs --check   solo muestra lo que cambiaria
 *   node tools/fill-posters.mjs --list    ademas lista cada poster elegido
 *
 * Busca igual que la web (titulo + anio, es-419). Si la entrada trae tmdbId
 * y la busqueda devuelve otro titulo, manda el tmdbId.
 * Las entradas que ya tienen poster no se tocan.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_ONLY = process.argv.includes("--check");
const IMG_BASE = "https://image.tmdb.org/t/p/w500";
const LANG = "es-419";

const tmdbSource = fs.readFileSync(path.join(ROOT, "src/scripts/services/tmdb.js"), "utf8");
const API_KEY = (tmdbSource.match(/TMDB_API_KEY\s*=\s*"([^"]+)"/) || [])[1];
if (!API_KEY) throw new Error("No se encontro TMDB_API_KEY en src/scripts/services/tmdb.js");

const TARGETS = [
  { file: "src/scripts/data/movies.js", kind: "movie", before: ["src", "sources"] },
  { file: "src/scripts/data/series.js", kind: "tv", before: ["seasons"] },
];

const hasPoster = (item) => Boolean(item.poster) && item.poster !== "...";

async function tmdb(pathname, params = {}) {
  const url = new URL(`https://api.themoviedb.org/3${pathname}`);
  url.searchParams.set("api_key", API_KEY);
  url.searchParams.set("language", LANG);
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

async function findPoster(item, kind) {
  const isMovie = kind === "movie";
  const query = isMovie ? (item.tmdbTitle || item.title) : (item.tmdbShow || item.title);
  const yearParam = isMovie ? "year" : "first_air_date_year";
  const search = await tmdb(`/search/${kind}`, { query, [yearParam]: item.tmdbYear });
  const first = search?.results?.[0] || null;

  if (item.tmdbId && (!first || first.id !== item.tmdbId)) {
    const byId = await tmdb(`/${kind}/${item.tmdbId}`);
    if (byId?.poster_path) {
      return { path: byId.poster_path, note: `por tmdbId (la busqueda daba "${first ? (first.title || first.name) : "nada"}")` };
    }
  }
  return first?.poster_path ? { path: first.poster_path, note: "" } : null;
}

async function mapLimit(list, limit, worker) {
  const results = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      results[index] = await worker(list[index], index);
    }
  }));
  return results;
}

/**
 * Recorre el texto y devuelve cada entrada de primer nivel del array con la
 * linea donde empieza, la linea donde cierra y la linea de cada campo propio.
 * Cuenta llaves y corchetes (saltando cadenas y comentarios) porque la
 * sangria del archivo no es uniforme.
 */
function findBlocks(text) {
  const blocks = [];
  let depth = 0;
  let current = null;
  let expectKey = false;
  const arrayStart = text.indexOf("[", text.indexOf("export const"));

  for (let i = arrayStart; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i += 1; i < text.length && text[i] !== ch; i += 1) {
        if (text[i] === "\\") i += 1;
      }
      expectKey = false;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") { i = text.indexOf("\n", i) - 1; continue; }
    if (ch === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i) + 1; continue; }
    if (ch === "{" || ch === "[") {
      depth += 1;
      if (ch === "{" && depth === 2) {
        current = { start: i, end: -1, keys: new Map() };
        expectKey = true;
      } else expectKey = false;
      continue;
    }
    if (ch === "}" || ch === "]") {
      if (ch === "}" && depth === 2 && current) {
        current.end = i;
        blocks.push(current);
        current = null;
      }
      depth -= 1;
      if (depth === 0) break;
      expectKey = false;
      continue;
    }
    if (ch === "," && depth === 2) { expectKey = true; continue; }
    if (/\s/.test(ch)) continue;
    if (expectKey && depth === 2 && current) {
      const key = /^([A-Za-z_$][\w$]*)\s*:/.exec(text.slice(i, i + 60));
      if (key && !current.keys.has(key[1])) current.keys.set(key[1], i);
    }
    expectKey = false;
  }
  return blocks;
}

const lineStart = (text, offset) => text.lastIndexOf("\n", offset - 1) + 1;
const indentAt = (text, offset) => /^[ \t]*/.exec(text.slice(lineStart(text, offset)))[0];
const startsItsLine = (text, offset) => /^[ \t]*$/.test(text.slice(lineStart(text, offset), offset));

/** Devuelve el texto con el poster puesto en la entrada, o null si no se puede sin riesgo */
function writePoster(text, block, url, beforeKeys) {
  const posterAt = block.keys.get("poster");
  if (posterAt !== undefined) {
    const value = /^poster\s*:\s*"[^"]*"/.exec(text.slice(posterAt, posterAt + 400));
    if (!value) return null;
    return text.slice(0, posterAt) + `poster: "${url}"` + text.slice(posterAt + value[0].length);
  }
  for (const name of beforeKeys) {
    const at = block.keys.get(name);
    if (at === undefined || !startsItsLine(text, at)) continue;
    const from = lineStart(text, at);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    return text.slice(0, from) + `${indentAt(text, at)}poster: "${url}",${eol}` + text.slice(from);
  }
  // Entrada sin src (sale por proveedores externos): el poster va al final,
  // siempre que la llave de cierre este sola en su linea y el campo anterior
  // ya termine en coma.
  const titleAt = block.keys.get("title");
  const endsWithComma = /,\s*$/.test(text.slice(block.start, block.end));
  if (titleAt !== undefined && startsItsLine(text, titleAt) && startsItsLine(text, block.end) && endsWithComma) {
    const from = lineStart(text, block.end);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    return text.slice(0, from) + `${indentAt(text, titleAt)}poster: "${url}",${eol}` + text.slice(from);
  }
  return null;
}

async function processTarget(target) {
  const filePath = path.join(ROOT, target.file);
  let text = fs.readFileSync(filePath, "utf8");

  const module = await import(`${pathToFileURL(filePath).href}?t=${Date.now()}`);
  const items = Object.values(module).find(Array.isArray);
  const blocks = findBlocks(text);
  if (blocks.length !== items.length) {
    throw new Error(`${target.file}: ${blocks.length} bloques en el texto pero ${items.length} entradas`);
  }
  items.forEach((item, index) => {
    const at = blocks[index].keys.get("title");
    const literal = at === undefined ? null : /^title\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text.slice(at, at + 400));
    if (!literal || JSON.parse(literal[1]) !== item.title) {
      throw new Error(`${target.file}: el bloque ${index} no coincide con "${item.title}"`);
    }
  });

  const pending = items.map((item, index) => ({ item, index })).filter(({ item }) => !hasPoster(item));
  const found = await mapLimit(pending, 6, ({ item }) => findPoster(item, target.kind));

  const edits = [];
  const missing = [];
  const skipped = [];
  pending.forEach(({ item, index }, i) => {
    if (!found[i]) { missing.push(item.title); return; }
    edits.push({ item, block: blocks[index], url: IMG_BASE + found[i].path, note: found[i].note });
  });

  // De abajo hacia arriba: asi insertar texto no mueve las entradas pendientes.
  const written = [];
  [...edits].sort((a, b) => b.block.start - a.block.start).forEach((edit) => {
    const next = writePoster(text, edit.block, edit.url, target.before);
    if (next === null) { skipped.push(edit.item.title); return; }
    text = next;
    written.push(edit);
  });

  console.log(`\n${target.file}: ${items.length} entradas, ${items.length - pending.length} ya tenian poster, ${written.length} ${CHECK_ONLY ? "por rellenar" : "rellenadas"}, ${missing.length} sin poster en TMDB`);
  written.filter((edit) => edit.note).reverse().forEach((edit) => console.log(`  ! ${edit.item.title}: ${edit.note}`));
  missing.forEach((title) => console.log(`  ? sin resultado: ${title}`));
  skipped.forEach((title) => console.log(`  x formato no reconocido, sin tocar: ${title}`));

  if (!CHECK_ONLY && written.length) fs.writeFileSync(filePath, text);
  return written.map((edit) => ({ title: edit.item.title, url: edit.url }));
}

const all = [];
for (const target of TARGETS) all.push(...await processTarget(target));
if (process.argv.includes("--list")) all.forEach(({ title, url }) => console.log(`${url}	${title}`));
