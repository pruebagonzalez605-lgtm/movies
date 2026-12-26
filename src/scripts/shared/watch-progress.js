// Fila "Seguir viendo": que mostrar a partir del avance que guarda el
// reproductor en este dispositivo (localStorage). No usa la red ni la cuenta.

export const PROGRESS_KEY = "playback_progress";
export const HIDDEN_KEY = "continue_hidden";

/** Menos de un minuto cuenta como abierto por error. */
const MIN_WATCHED_SECONDS = 60;
/** Desde aqui son los creditos: el titulo se da por terminado. */
const FINISHED_RATIO = 0.92;
/** Limite cuando no se conoce la duracion (fuentes externas sin ficha). */
const UNKNOWN_LIMIT_SECONDS = { movie: 3 * 3600, series: 1.5 * 3600 };

export function parseContentKey(key) {
  const movie = /^movie:(.+)$/.exec(key);
  if (movie) return { kind: "movie", slug: movie[1], titleKey: key };
  const episode = /^series:(.+):s(\d+):e(\d+)$/.exec(key);
  if (!episode) return null;
  return {
    kind: "series",
    slug: episode[1],
    season: Number(episode[2]),
    episode: Number(episode[3]),
    titleKey: `series:${episode[1]}`,
  };
}

export const episodeKey = (slug, season, episode) => `series:${slug}:s${season}:e${episode}`;

const listedEpisodes = (season) => (season.episodes || season.srcs || []).length;

/** Siguiente episodio publicado, o null si era el ultimo. */
export function nextListedEpisode(serie, seasonNumber, episodeNumber) {
  const seasons = [...serie.seasons].sort((a, b) => a.season - b.season);
  const index = seasons.findIndex((item) => item.season === seasonNumber);
  if (index === -1) return null;
  if (episodeNumber < listedEpisodes(seasons[index])) return { season: seasonNumber, episode: episodeNumber + 1 };
  const next = seasons.slice(index + 1).find((item) => listedEpisodes(item) > 0);
  return next ? { season: next.season, episode: 1 } : null;
}

const watchedSeconds = (entry) => Math.max(0, Number(entry?.time) || 0);
// `duration` es la del video; `runtime`, la de la ficha de TMDB.
const totalSeconds = (entry) => Number(entry?.duration) || Number(entry?.runtime) || 0;

function isFinished(entry, kind) {
  const total = totalSeconds(entry);
  return watchedSeconds(entry) >= (total ? total * FINISHED_RATIO : UNKNOWN_LIMIT_SECONDS[kind]);
}

/** Avance por mostrar, del mas reciente al mas viejo y uno por titulo. */
function recentEntries(progress, hidden) {
  const seen = new Set();
  return Object.entries(progress || {})
    .map(([key, entry]) => ({ ...parseContentKey(key), entry, updatedAt: Number(entry?.updatedAt) || 0 }))
    .filter(({ titleKey, entry, updatedAt }) => titleKey
      && (watchedSeconds(entry) >= MIN_WATCHED_SECONDS || entry.next)
      && updatedAt > (Number(hidden?.[titleKey]) || 0))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter(({ titleKey }) => !seen.has(titleKey) && seen.add(titleKey));
}

/** Que hay por mostrar, sin cargar el catalogo de series si no hace falta. */
export function pendingKinds(progress, hidden) {
  const entries = recentEntries(progress, hidden);
  return { any: entries.length > 0, series: entries.some((item) => item.kind === "series") };
}

export function buildContinueList({ progress, hidden, findMovie, findSerie, limit = 12 }) {
  const list = [];
  for (const found of recentEntries(progress, hidden)) {
    if (list.length >= limit) break;
    const { kind, slug, titleKey } = found;
    const item = kind === "movie" ? findMovie(slug) : findSerie(slug);
    if (!item) continue;
    let { season, episode, entry } = found;
    if (isFinished(entry, kind)) {
      const next = kind === "series" ? nextListedEpisode(item, season, episode) : null;
      if (!next) continue;
      ({ season, episode } = next);
      entry = progress[episodeKey(slug, season, episode)] || {};
      if (isFinished(entry, kind)) entry = {};
    } else if (kind === "series") {
      const current = item.seasons.find((value) => value.season === season);
      if (!current || episode > listedEpisodes(current)) continue;
    }
    const time = watchedSeconds(entry);
    const total = totalSeconds(entry);
    const started = time >= MIN_WATCHED_SECONDS;
    list.push({
      kind,
      item,
      titleKey,
      season,
      episode,
      started,
      ratio: started && total ? Math.min(1, time / total) : null,
      minutesLeft: started && total ? Math.max(1, Math.round((total - time) / 60)) : null,
      approx: Boolean(entry.approx),
    });
  }
  return list;
}

/** "T6 E4 · quedan 12 min", "T6 E5 · siguiente episodio", "Quedan 43 min" */
export function continueLabel({ kind, season, episode, started, minutesLeft, approx }) {
  let rest = "";
  if (!started) rest = "siguiente episodio";
  else if (minutesLeft) {
    rest = minutesLeft === 1 ? "queda 1 min" : `quedan ${approx ? "unos " : ""}${minutesLeft} min`;
  }
  if (kind === "series") return [`T${season} E${episode}`, rest].filter(Boolean).join(" · ");
  return rest ? rest[0].toUpperCase() + rest.slice(1) : "Empezada";
}

/* ===== Lectura y escritura en el dispositivo ===== */

export function readStoredMap(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writeStoredMap(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin espacio o bloqueado */ }
}

/** Quita el titulo de la fila sin borrar el minuto; vuelve si se ve otra vez. */
export function hideFromContinue(titleKey, now = Date.now()) {
  writeStoredMap(HIDDEN_KEY, { ...readStoredMap(HIDDEN_KEY), [titleKey]: now });
}

/** Al terminar: el titulo sale de la fila o queda en su siguiente episodio. */
export function markFinished(contentKey, next = null, now = Date.now()) {
  const content = parseContentKey(contentKey || "");
  if (!content) return;
  hideFromContinue(content.titleKey, now);
  if (content.kind !== "series" || !next) return;
  const progress = readStoredMap(PROGRESS_KEY);
  const key = episodeKey(content.slug, next.seasonNumber, next.episodeNumber);
  progress[key] = { time: 0, duration: 0, ...progress[key], next: true, updatedAt: now + 1 };
  writeStoredMap(PROGRESS_KEY, progress);
}
