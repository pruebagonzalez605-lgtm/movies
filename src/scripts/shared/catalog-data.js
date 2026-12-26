import { MOVIES } from "../data/movies.js?v=20261225-1832";
import {
  GENRE_DEFINITIONS,
  GENRE_BY_ID,
  mapTmdbGenreIds,
  normalizeGenre,
  resolveGenreDef,
} from "../config/genres.js";

/** Dias que un item se considera "nuevo" */
export const NEW_WINDOW_DAYS = 14;

let seriesDataPromise = null;
let tmdbServicePromise = null;

function loadTmdbService() {
  if (!tmdbServicePromise) {
    tmdbServicePromise = import("../services/tmdb.js?v=20261225-1832")
      .catch((error) => {
        tmdbServicePromise = null;
        throw error;
      });
  }
  return tmdbServicePromise;
}

function loadSeriesData() {
  if (!seriesDataPromise) {
    seriesDataPromise = import("../data/series.js?v=20261225-1832")
      .then((module) => module.SERIES)
      .catch((error) => {
        seriesDataPromise = null;
        throw error;
      });
  }
  return seriesDataPromise;
}

export function slugify(str) {
  return (str || "")
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function optimizePosterUrl(url) {
  if (!url || url === "...") return null;
  return url
    .replace("image.tmdb.org/t/p/w500/", "image.tmdb.org/t/p/w342/")
    .replace(/(\.\_V1_FMjpg_)(?:UX|UY)\d+(_\.jpg)/i, "$1UX342$2");
}

function normalizeText(str) {
  return (str || "")
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const compactText = (str) => str.replace(/[^a-z0-9]+/g, "");

// Cada palabra de la busqueda tiene que ser el inicio de una palabra del
// titulo: "avenger" encuentra "Avengers" y "infinity aveng" tambien. Antes se
// exigia la palabra completa y "avenger" no daba ningun resultado. Si no, se
// compara sin espacios ni guiones ("spiderman" -> "Spider-Man").
function queryMatches(haystack, normalizedQuery) {
  if (!normalizedQuery) return false;
  const words = normalizedQuery.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length && words.every((word) => new RegExp(`\\b${escapeRegExp(word)}`, "i").test(haystack))) {
    return true;
  }
  const compactQuery = compactText(normalizedQuery);
  if (compactQuery.length < 3) return false;
  const titleWords = haystack.split(/[^a-z0-9]+/).filter(Boolean);
  return titleWords.some((_, index) => titleWords.slice(index).join("").startsWith(compactQuery));
}

export function parseAddedAt(item) {
  if (!item?.addedAt) return 0;
  const t = Date.parse(item.addedAt);
  return Number.isFinite(t) ? t : 0;
}

export function isNewItem(item, windowDays = NEW_WINDOW_DAYS) {
  const t = parseAddedAt(item);
  if (!t) return false;
  const ageMs = Date.now() - t;
  return ageMs >= 0 && ageMs <= windowDays * 24 * 60 * 60 * 1000;
}

function compareCode(a, b) {
  const ca = String(a.code || "").padStart(4, "0");
  const cb = String(b.code || "").padStart(4, "0");
  return ca.localeCompare(cb, undefined, { numeric: true });
}

/** Nuevos primero (addedAt desc), luego por code asc */
export function sortCatalogItems(items) {
  return [...items].sort((a, b) => {
    const ta = parseAddedAt(a);
    const tb = parseAddedAt(b);
    if (ta !== tb) return tb - ta;
    return compareCode(a, b);
  });
}

export function getMovies() {
  return MOVIES;
}

export async function getSeries() {
  return loadSeriesData();
}

export function getMoviesSorted() {
  return sortCatalogItems(MOVIES);
}

/**
 * Pelicula destacada del inicio: la mas nueva de las 12 primeras que tenga
 * poster guardado. tools/sync-home-feature.mjs usa esta misma funcion para
 * dejar su poster precargado en index.html.
 */
export function getFeaturedMovie() {
  const movies = getMoviesSorted().slice(0, 12);
  return movies.find((movie) => movie.poster && movie.poster !== "...") || movies[0] || null;
}

export async function getSeriesSorted() {
  return sortCatalogItems(await loadSeriesData());
}

export function getSagas() {
  const grouped = new Map();

  MOVIES.forEach((movie) => {
    if (!movie.saga) return;
    if (!grouped.has(movie.saga)) grouped.set(movie.saga, []);
    grouped.get(movie.saga).push(movie);
  });

  return [...grouped.entries()].map(([name, movies]) => ({
    slug: slugify(name),
    name,
    movies,
    poster: movies[0]?.poster || null,
    gradient: movies[0]?.gradient || ["#1c1c22", "#141419"],
  }));
}

/* ========== Sistema de géneros (un solo género por título) ========== */

/** Cache en memoria de género ya resuelto en esta sesión */
const _genreResolveCache = new WeakMap();

/**
 * Resuelve EL género de un ítem (película o serie).
 * Prioridad: 1) campo `genre` o `genres` en los datos  2) TMDB
 * Devuelve un id canónico (ej: "terror") o null.
 */
export async function resolveItemGenre(item, kind = "movie") {
  if (!item) return null;

  if (_genreResolveCache.has(item)) {
    return _genreResolveCache.get(item);
  }

  // 1) Campo explícito en los datos (genre string o genres array legacy)
  const fromData = normalizeGenre(item.genre ?? item.genres);
  if (fromData) {
    _genreResolveCache.set(item, fromData);
    return fromData;
  }

  // 2) Consultar TMDB
  try {
    const tmdb = await loadTmdbService();
    const title = kind === "series"
      ? (item.tmdbShow || item.title)
      : (item.tmdbTitle || item.title);
    const year = item.tmdbYear || null;

    const tmdbIds = kind === "series"
      ? await tmdb.tmdbSearchTvGenres(title, year)
      : await tmdb.tmdbSearchMovieGenres(title, year);

    const id = mapTmdbGenreIds(tmdbIds);
    _genreResolveCache.set(item, id);
    return id;
  } catch {
    _genreResolveCache.set(item, null);
    return null;
  }
}

/** Versión síncrona: solo datos locales */
export function getItemGenreSync(item) {
  if (!item) return null;
  return normalizeGenre(item.genre ?? item.genres);
}

/**
 * Filtra por un único género.
 * Si selectedGenreId es null/vacío, devuelve todos.
 */
export function filterItemsByGenre(items, selectedGenreId, resolvedMap) {
  if (!selectedGenreId) return items;
  return items.filter((item) => {
    const genre = resolvedMap?.get(item) ?? getItemGenreSync(item);
    return genre === selectedGenreId;
  });
}

/**
 * Géneros presentes en el catálogo + conteo (un género por ítem).
 */
export function collectAvailableGenres(items, resolvedMap) {
  const counts = new Map();
  for (const item of items) {
    const genre = resolvedMap?.get(item) ?? getItemGenreSync(item);
    if (!genre) continue;
    counts.set(genre, (counts.get(genre) || 0) + 1);
  }
  return GENRE_DEFINITIONS
    .filter((g) => counts.has(g.id))
    .map((g) => ({
      ...g,
      count: counts.get(g.id) || 0,
    }));
}

/** Pre-resuelve el género de una lista */
export async function resolveAllGenres(items, kind = "movie") {
  const map = new Map();
  const batchSize = 8;
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map((item) => resolveItemGenre(item, kind))
    );
    batch.forEach((item, idx) => map.set(item, results[idx]));
  }
  return map;
}

export function findMovieBySlug(slug) {
  return MOVIES.find((movie) => slugify(movie.title) === slug) || null;
}

export async function findSeriesBySlug(slug) {
  const series = await loadSeriesData();
  return series.find((serie) => slugify(serie.title) === slug) || null;
}

export function buildMoviePlayerUrl(movie) {
  return `./player.html?type=movie&id=${encodeURIComponent(slugify(movie.title))}`;
}

export function buildEpisodePlayerUrl(serie, seasonNumber, episodeNumber) {
  const params = new URLSearchParams({
    type: "episode",
    series: slugify(serie.title),
    season: String(seasonNumber),
    episode: String(episodeNumber),
  });
  return `./player.html?${params.toString()}`;
}

// El poster escrito en los datos manda: TMDB solo se consulta para las
// entradas que todavia no lo traen (tools/fill-posters.mjs los rellena).
const savedPoster = (item) => (item && item.poster && item.poster !== "..." ? item.poster : null);

export async function resolveMovieCardPoster(movie) {
  const saved = savedPoster(movie);
  if (saved) return saved;
  const tmdb = await loadTmdbService();
  return tmdb.resolveMoviePoster(movie);
}

/**
 * Fondo horizontal, sinopsis y año de TMDB para la interfaz de TV.
 * kind: "movie" | "series" | "saga" (una saga usa su primera pelicula).
 */
export async function resolveItemDetails(item, kind = "movie") {
  if (!item) return null;
  const tmdb = await loadTmdbService();
  if (kind === "saga") return resolveItemDetails(item.movies && item.movies[0], "movie");
  if (kind === "series") {
    return tmdb.tmdbGetDetails("tv", { title: item.tmdbShow || item.title, year: item.tmdbYear, tmdbId: item.tmdbId });
  }
  return tmdb.tmdbGetDetails("movie", { title: item.tmdbTitle || item.title, year: item.tmdbYear, tmdbId: item.tmdbId });
}

export async function resolveSagaCardPoster(saga) {
  const firstMovie = saga.movies && saga.movies[0];
  if (!firstMovie) return saga.poster || null;
  const resolved = await resolveMovieCardPoster(firstMovie);
  return resolved || saga.poster || null;
}

export async function resolveSeriesCardPoster(serie) {
  const saved = savedPoster(serie);
  if (saved) return saved;
  const tmdb = await loadTmdbService();
  const poster = await tmdb.tmdbSearchTvPoster(serie.tmdbShow || serie.title, serie.tmdbYear);
  return poster || serie.poster || null;
}

async function probeUrlExists(url) {
  try {
    const response = await fetch(url, { method: "HEAD" });
    return response.ok;
  } catch {
    return false;
  }
}

// Detecta automaticamente que episodios de una temporada ya fueron subidos
// al release, sin necesidad de listar cada URL a mano. Prueba secuencialmente
// prefix+1, prefix+2, ... y se detiene en el primer archivo que no exista
// (asume que los episodios se suben en orden, igual que las peliculas).
async function autoDetectSeasonSrcs({ releaseTag, prefix, maxEpisodes = 20 }) {
  const base = `https://github.com/pruebagonzalez605-lgtm/movies/releases/download/${releaseTag}/`;
  const srcs = [];
  for (let episodeNumber = 1; episodeNumber <= maxEpisodes; episodeNumber += 1) {
    const url = `${base}${prefix}${episodeNumber}.mp4`;
    // eslint-disable-next-line no-await-in-loop
    const exists = await probeUrlExists(url);
    if (!exists) break;
    srcs.push(url);
  }
  return srcs;
}

// Algunas fuentes en español parten un capítulo largo en dos (Dr. House
// 6x01, «Quebrado», 88 min, llega como 6x01 y 6x02). La temporada lista las
// partes por separado y `splitEpisodes` dice, con la numeración de TMDB,
// cuántas partes trae cada capítulo partido: { 1: 2 }. Así el número del
// catálogo coincide con MovieDays y embed69, y TMDB sigue dando el título.
export function mapCatalogEpisodeToTmdb(season, catalogEpisode) {
  const episode = Number(catalogEpisode);
  const splits = season?.splitEpisodes;
  if (!splits || !Number.isSafeInteger(episode) || episode <= 0) return { number: episode, part: 1, parts: 1 };
  let listed = 0;
  for (let number = 1; ; number += 1) {
    const parts = Math.max(1, Math.floor(Number(splits[number])) || 1);
    if (episode <= listed + parts) return { number, part: episode - listed, parts };
    listed += parts;
  }
}

function tmdbMetadataFor(season, tmdbEpisodes, catalogEpisode) {
  const mapped = mapCatalogEpisodeToTmdb(season, catalogEpisode);
  const metadata = tmdbEpisodes.find(item => item.episodeNumber === mapped.number);
  if (!metadata || mapped.parts === 1) return metadata;
  return {
    ...metadata,
    title: metadata.title ? `${metadata.title} (parte ${mapped.part})` : metadata.title,
    runtime: metadata.runtime ? Math.round(metadata.runtime / mapped.parts) : metadata.runtime,
  };
}

export async function ensureSeasonEpisodes(serie, season) {
  const tmdb = await loadTmdbService();
  if (season.episodes) {
    const missingPoster = season.episodes.some((episode) => !episode.poster);
    if (missingPoster && !season._posterFetchAttempted) {
      season._posterFetchAttempted = true;
      const tvId = await tmdb.tmdbFindTvId(serie.tmdbShow || serie.title, serie.tmdbYear);
      if (tvId) {
        const tmdbEpisodes = await tmdb.tmdbGetSeasonEpisodes(tvId, season.season);
        season.episodes.forEach((episode, index) => {
          const metadata = tmdbMetadataFor(season, tmdbEpisodes, index + 1);
          if (!episode.poster && metadata?.poster) {
            episode.poster = metadata.poster;
          }
          if (!episode.title && metadata?.title) episode.title = metadata.title;
          if (!episode.description && metadata?.description) episode.description = metadata.description;
          episode.runtime ??= metadata?.runtime || null;
          episode.airDate ??= metadata?.airDate || null;
        });
      }
    }
    return season.episodes;
  }

  if (!season.srcs && season.autoDetect && !season._autoDetectAttempted) {
    season._autoDetectAttempted = true;
    season.srcs = await autoDetectSeasonSrcs(season.autoDetect);
  }

  if (!season.srcs || !season.srcs.length) {
    season.episodes = [];
    return season.episodes;
  }

  const tvId = await tmdb.tmdbFindTvId(serie.tmdbShow || serie.title, serie.tmdbYear);
  const tmdbEpisodes = tvId ? await tmdb.tmdbGetSeasonEpisodes(tvId, season.season) : [];

  season.episodes = season.srcs.map((src, index) => {
    const tmdbEpisode = tmdbMetadataFor(season, tmdbEpisodes, index + 1) || {};
    return {
      title: tmdbEpisode.title || `Episodio ${index + 1}`,
      description: tmdbEpisode.description || "",
      poster: tmdbEpisode.poster || null,
      runtime: tmdbEpisode.runtime || null,
      airDate: tmdbEpisode.airDate || null,
      src,
    };
  });

  return season.episodes;
}

export async function searchSite(query, options = {}) {
  const normalizedQuery = normalizeText(query).trim();
  if (!normalizedQuery) return [];

  const results = [];
  const sagas = getSagas();
  const limit = Number.isFinite(options.limit) ? options.limit : Infinity;

  function pushResult(result) {
    if (results.length >= limit) return false;
    results.push(result);
    return results.length < limit;
  }

  for (const movie of MOVIES) {
    if (results.length >= limit) break;
    const haystack = normalizeText(`${movie.title} ${movie.saga || ""}`);
    if (!queryMatches(haystack, normalizedQuery)) continue;
    pushResult({
      kind: "movie",
      title: movie.title,
      subtitle: movie.saga ? `Saga ${movie.saga}` : "Película",
      description: "Abrir esta película en el reproductor.",
      href: buildMoviePlayerUrl(movie),
      poster: movie.poster && movie.poster !== "..." ? movie.poster : null,
      gradient: movie.gradient || ["#1c1c22", "#141419"],
      code: movie.code || "Movie",
      // Referencia al item original: permite resolver el genero (y filtrar
      // por genero) tambien en la pagina de busqueda.
      sourceItem: movie,
      sourceKind: "movie",
    });
  }

  // El autocompletado suele encontrar primero películas. Evitamos descargar
  // el catálogo completo de series cuando ya hay resultados suficientes.
  if (results.length >= limit) return results;
  const seriesCatalog = await loadSeriesData();

  for (const serie of seriesCatalog) {
    if (results.length >= limit) break;
    const haystack = normalizeText(`${serie.title} ${serie.tmdbShow || ""}`);
    if (!queryMatches(haystack, normalizedQuery)) continue;
    pushResult({
      kind: "series",
      title: serie.title,
      subtitle: `${serie.seasons.length} temporada${serie.seasons.length === 1 ? "" : "s"}`,
      description: "Abrir esta serie y explorar sus capítulos.",
      href: `./series.html?item=${encodeURIComponent(slugify(serie.title))}`,
      poster: serie.poster || null,
      gradient: serie.gradient || ["#1c1c22", "#141419"],
      code: "Serie",
      sourceItem: serie,
      sourceKind: "series",
    });
  }

  for (const saga of sagas) {
    if (results.length >= limit) break;
    const haystack = normalizeText(`${saga.name} ${saga.movies.map((movie) => movie.title).join(" ")}`);
    if (!queryMatches(haystack, normalizedQuery)) continue;
    pushResult({
      kind: "saga",
      title: saga.name,
      subtitle: `${saga.movies.length} ${saga.movies.length === 1 ? "película" : "películas"}`,
      description: "Abrir esta saga y elegir una película.",
      href: `./sagas.html?item=${encodeURIComponent(saga.slug)}`,
      poster: saga.poster && saga.poster !== "..." ? saga.poster : null,
      gradient: saga.gradient || ["#1c1c22", "#141419"],
      code: "Saga",
      sourceItem: saga.movies[0] || null,
      sourceKind: "movie",
    });
  }

  if (results.length >= limit) return results;
  if (Number.isFinite(options.limit) && results.length) return results;
  if (options.episodes === false) return results;
  const episodes = await searchEpisodes(query, { limit: limit - results.length });
  episodes.forEach(pushResult);
  return results;
}

/**
 * Busca en los titulos de los capitulos. Antes se recorria temporada por
 * temporada con un await cada vez (cientos de consultas a TMDB en serie): en
 * la TV la pagina de resultados se quedaba minutos en "Buscando...". Ahora va
 * en paralelo, de a varias temporadas a la vez.
 */
export async function searchEpisodes(query, { limit = 40, concurrency = 8 } = {}) {
  const normalizedQuery = normalizeText(query).trim();
  if (!normalizedQuery || limit <= 0) return [];
  const seriesCatalog = await loadSeriesData();
  const jobs = seriesCatalog.flatMap((serie) => serie.seasons.map((season) => ({ serie, season })));
  const found = [];
  let next = 0;

  async function worker() {
    while (next < jobs.length && found.length < limit) {
      const { serie, season } = jobs[next++];
      let episodes = [];
      try { episodes = await ensureSeasonEpisodes(serie, season); } catch { continue; }
      episodes.forEach((episode, index) => {
        if (found.length >= limit) return;
        if (!queryMatches(normalizeText(episode.title || ""), normalizedQuery)) return;
        found.push({
          kind: "episode",
          title: `${serie.title} - ${episode.title || `Episodio ${index + 1}`}`,
          subtitle: `Temporada ${season.season} - Episodio ${index + 1}`,
          description: episode.description || "Abrir este episodio en el reproductor.",
          href: buildEpisodePlayerUrl(serie, season.season, index + 1),
          poster: episode.poster || serie.poster || null,
          gradient: serie.gradient || ["#1c1c22", "#141419"],
          code: `E${index + 1}`,
          sourceItem: serie,
          sourceKind: "series",
        });
      });
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  return found;
}
