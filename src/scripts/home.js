import {
  buildEpisodePlayerUrl,
  buildMoviePlayerUrl,
  findMovieBySlug,
  getSeries,
  getFeaturedMovie,
  getMoviesSorted,
  getSagas,
  getSeriesSorted,
  optimizePosterUrl,
  resolveMovieCardPoster,
  resolveSagaCardPoster,
  resolveSeriesCardPoster,
  isNewItem,
  slugify,
  resolveItemGenre,
  getItemGenreSync,
  resolveItemDetails,
} from "./shared/catalog-data.js?v=20261225-1832";
import {
  HIDDEN_KEY, PROGRESS_KEY, buildContinueList, continueLabel, hideFromContinue, pendingKinds, readStoredMap,
} from "./shared/watch-progress.js?v=20261225-1832";
import { genrePillHtml, applyGenrePillToCard } from "./ui/genre-filter.js";
import { GENRE_BY_ID } from "./config/genres.js";
import { isTvDevice } from "./shared/device.js";

const moviesGrid = document.getElementById("homeMoviesGrid");
const seriesGrid = document.getElementById("homeSeriesGrid");
const sagasGrid = document.getElementById("homeSagasGrid");
const featureSection = document.querySelector(".home-feature");
const featureKicker = document.getElementById("homeFeatureKicker");
const featureImage = document.getElementById("homeFeatureImage");
const featureTitle = document.getElementById("homeFeatureTitle");
const featureDescription = document.getElementById("homeFeatureDescription");
const featurePlay = document.getElementById("homeFeaturePlay");
const featureMore = document.querySelector(".home-feature-more");
const isTv = isTvDevice();

const posterConfigs = new WeakMap();
const posterObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        loadPosterImage(entry.target);
      });
    }, { rootMargin: "350px 200px" })
  : null;

function loadPosterImage(node) {
  const config = posterConfigs.get(node);
  if (!config) return;

  const apply = (posterUrl) => {
    if (!posterUrl || !node.isConnected) return;
    const optimizedUrl = optimizePosterUrl(posterUrl);
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      node.style.backgroundImage = `linear-gradient(180deg, rgba(8,8,12,0.08), rgba(8,8,12,0.75)), url('${optimizedUrl}')`;
      node.style.backgroundSize = "cover";
      node.style.backgroundPosition = "center";
    };
    image.src = optimizedUrl;
  };

  if (config.poster) {
    apply(config.poster);
    return;
  }
  if (config.resolvePoster && !config.resolving) {
    config.resolving = true;
    Promise.resolve(config.resolvePoster()).then(apply).catch(() => {});
  }
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
  "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "Terror · 2026 · Saga Halloween": datos reales en vez de una frase de relleno */
function featureMeta(movie) {
  const genre = GENRE_BY_ID[getItemGenreSync(movie)]?.name;
  return [genre, movie.tmdbYear, movie.saga ? `Saga ${movie.saga}` : null].filter(Boolean).join(" · ");
}

/** Recien agregada: punto dorado de marquesina y la fecha; si no, "Destacada" */
function renderFeatureKicker(movie) {
  if (!featureKicker) return;
  const [year, month, day] = String(movie.addedAt || "").split("-").map(Number);
  if (!isNewItem(movie) || !month || !day) {
    featureKicker.textContent = "Destacada";
    return;
  }
  const dot = document.createElement("span");
  dot.className = "marquee-dot";
  dot.setAttribute("aria-hidden", "true");
  featureKicker.replaceChildren(dot, `Agregada el ${day} de ${MONTHS[month - 1]}`);
}

async function renderFeature(movie) {
  if (!movie || !featureImage || !featureTitle || !featurePlay) return;
  featureTitle.textContent = movie.title;
  renderFeatureKicker(movie);
  const meta = featureMeta(movie);
  if (meta && featureDescription) featureDescription.textContent = meta;
  featurePlay.href = buildMoviePlayerUrl(movie);

  // index.html ya trae la imagen de esta pelicula (tools/sync-home-feature.mjs)
  const code = String(movie.code || "");
  if (featureImage.dataset.code === code) return;

  // HTML desfasado (el flujo aun no corre): el poster entero, sin estirarlo
  const poster = movie.poster && movie.poster !== "..."
    ? movie.poster
    : await resolveMovieCardPoster(movie);
  if (!poster) return;
  featureImage.removeAttribute("srcset");
  featureImage.removeAttribute("sizes");
  featureImage.src = poster;
  featureImage.dataset.code = code;
  featureSection?.classList.add("is-poster");
}

function applyPosterImage(node, posterUrl, gradient, resolvePoster = null) {
  node.style.background = `linear-gradient(160deg, ${gradient[0]}, ${gradient[1]})`;
  posterConfigs.set(node, { poster: posterUrl || null, resolvePoster, resolving: false });
  if (posterObserver) posterObserver.observe(node);
  else loadPosterImage(node);
}

function createPosterCard({ href, title, poster, resolvePoster, gradient, isNew, item, kind }) {
  const link = document.createElement("a");
  link.className = "catalog-card catalog-card-poster-only";
  link.href = href;
  link.tvEntry = { kind, item, href, title, poster, resolvePoster };
  link.innerHTML = `
    <div class="catalog-card-art">
      ${isNew ? '<span class="catalog-new-badge">Nuevo</span>' : ""}
    </div>
    <div class="catalog-card-copy">
      <h3>${title}</h3>
      ${genrePillHtml(getItemGenreSync(item))}
    </div>
  `;
  applyPosterImage(
    link.querySelector(".catalog-card-art"),
    poster,
    gradient || ["#1c1c22", "#141419"],
    resolvePoster,
  );

  // Si el genero no estaba en los datos locales, se completa despues con TMDB
  // sin bloquear el pintado de la portada.
  if (item && !getItemGenreSync(item)) {
    Promise.resolve(resolveItemGenre(item, kind || "movie"))
      .then((genreId) => applyGenrePillToCard(link, genreId))
      .catch(() => {});
  }

  return link;
}

function renderMovies() {
  if (!moviesGrid) return;
  const movies = getMoviesSorted().slice(0, 12);
  renderFeature(getFeaturedMovie());
  moviesGrid.replaceChildren(...movies.map((movie) => createPosterCard({
    href: buildMoviePlayerUrl(movie),
    title: movie.title,
    poster: movie.poster && movie.poster !== "..." ? movie.poster : null,
    resolvePoster: () => resolveMovieCardPoster(movie),
    gradient: movie.gradient,
    isNew: isNewItem(movie),
    item: movie,
    kind: "movie",
  })));
  appendTvMoreCard(moviesGrid, "movie");
}

async function renderSeries() {
  if (!seriesGrid) return;
  const series = (await getSeriesSorted()).slice(0, 12);
  seriesGrid.replaceChildren(...series.map((serie) => createPosterCard({
    href: `./series.html?item=${encodeURIComponent(slugify(serie.title))}`,
    title: serie.title,
    poster: serie.poster || null,
    resolvePoster: () => resolveSeriesCardPoster(serie),
    gradient: serie.gradient,
    isNew: isNewItem(serie),
    item: serie,
    kind: "series",
  })));
  appendTvMoreCard(seriesGrid, "series");
  seriesGrid.classList.remove("is-pending");
}

function renderSagas() {
  if (!sagasGrid) return;
  const sagas = getSagas().slice(0, 12);
  sagasGrid.replaceChildren(...sagas.map((saga) => createPosterCard({
    href: `./sagas.html?item=${encodeURIComponent(saga.slug)}`,
    title: saga.name,
    poster: saga.poster || null,
    resolvePoster: () => resolveSagaCardPoster(saga),
    gradient: saga.gradient,
    isNew: false,
    item: saga.movies[0] || null,
    kind: "movie",
  })));
  if (isTv) {
    // En TV la tarjeta representa la saga entera (hero: "N peliculas").
    [...sagasGrid.children].forEach((card, index) => {
      if (card.tvEntry) card.tvEntry = { ...card.tvEntry, kind: "saga", item: sagas[index] };
    });
  }
  appendTvMoreCard(sagasGrid, "saga");
  sagasGrid.classList.remove("is-pending");
}

/* ===== "Seguir viendo" (celular y PC) ===== */

function createContinueCard(entry) {
  const { item, kind, season, episode, titleKey, ratio } = entry;
  const link = createPosterCard({
    href: kind === "movie" ? buildMoviePlayerUrl(item) : buildEpisodePlayerUrl(item, season, episode),
    title: item.title,
    poster: item.poster && item.poster !== "..." ? item.poster : null,
    resolvePoster: () => (kind === "movie" ? resolveMovieCardPoster(item) : resolveSeriesCardPoster(item)),
    gradient: item.gradient,
    isNew: false,
    item: null,
    kind,
  });
  const label = document.createElement("p");
  label.textContent = continueLabel(entry);
  link.querySelector("h3").after(label);
  if (ratio) {
    const bar = document.createElement("span");
    bar.className = "continue-bar";
    bar.style.setProperty("--watched", `${Math.round(ratio * 100)}%`);
    link.querySelector(".catalog-card-art").append(bar);
  }

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "continue-remove";
  remove.setAttribute("aria-label", `Quitar ${item.title} de Seguir viendo`);
  remove.title = "Quitar de la fila";
  remove.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  const card = document.createElement("div");
  card.className = "continue-card";
  card.append(link, remove);
  remove.addEventListener("click", () => {
    hideFromContinue(titleKey);
    const neighbor = card.nextElementSibling || card.previousElementSibling;
    card.remove();
    if (neighbor) neighbor.querySelector(".continue-remove").focus();
    else {
      removeContinueSection();
      document.getElementById("homeMoviesMore")?.focus({ preventScroll: true });
    }
  });
  return card;
}

function removeContinueSection() {
  document.getElementById("homeContinue")?.remove();
}

/** index.html ya la pone si hay algo a medias; aqui, al volver con "Atras". */
function ensureContinueSection() {
  if (document.getElementById("homeContinue")) return;
  const template = document.getElementById("homeContinueTemplate");
  if (template) moviesGrid.closest(".home-rail").before(template.content.cloneNode(true));
}

async function renderContinue() {
  if (!moviesGrid) return;
  if (isTv) { removeContinueSection(); return; }
  const progress = readStoredMap(PROGRESS_KEY);
  const hidden = readStoredMap(HIDDEN_KEY);
  const pending = pendingKinds(progress, hidden);
  if (!pending.any) { removeContinueSection(); return; }

  // El espacio se reserva antes de cargar las series: las filas no saltan.
  ensureContinueSection();
  const series = pending.series ? await getSeries().catch(() => []) : [];
  const list = buildContinueList({
    progress,
    hidden,
    findMovie: findMovieBySlug,
    findSerie: (slug) => series.find((serie) => slugify(serie.title) === slug),
  });
  if (!list.length) { removeContinueSection(); return; }
  const grid = document.getElementById("homeContinueGrid");
  if (!grid) return;
  grid.replaceChildren(...list.map(createContinueCard));
  grid.classList.remove("is-pending");
}

/* ===== Interfaz de TV: el hero sigue a la tarjeta enfocada ===== */

const TV_KIND = {
  movie: { label: "Película", action: "Reproducir", page: "./movies.html", more: "Todas las películas" },
  series: { label: "Serie", action: "Ver episodios", page: "./series.html", more: "Todas las series" },
  saga: { label: "Saga", action: "Ver películas", page: "./sagas.html", more: "Todas las sagas" },
};

/** Ultima tarjeta de cada fila en TV: lleva a la seccion completa. */
function appendTvMoreCard(grid, kind) {
  if (!isTv || !grid) return;
  const link = document.createElement("a");
  link.className = "catalog-card catalog-card-poster-only tv-more-card";
  link.href = TV_KIND[kind].page;
  link.innerHTML = `
    <div class="catalog-card-art"><span class="tv-more-card-arrow" aria-hidden="true">→</span></div>
    <div class="catalog-card-copy"><h3></h3></div>
  `;
  link.querySelector("h3").textContent = TV_KIND[kind].more;
  grid.appendChild(link);
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function tvHeroMeta({ kind, item }) {
  if (kind === "saga") {
    const genre = GENRE_BY_ID[getItemGenreSync(item.movies[0])]?.name;
    return [genre, plural(item.movies.length, "película", "películas")].filter(Boolean).join(" · ");
  }
  if (kind === "series") {
    const genre = GENRE_BY_ID[getItemGenreSync(item)]?.name;
    return [genre, item.tmdbYear, plural(item.seasons.length, "temporada", "temporadas")].filter(Boolean).join(" · ");
  }
  return featureMeta(item);
}

let tvOverview = null;
let tvHeroToken = 0;
let tvHeroEntry = null;

function setTvHeroImage(url, isPoster, token) {
  const art = featureImage?.parentElement;
  if (!url || !featureImage) return;
  if (featureImage.getAttribute("src") === url) {
    art?.classList.remove("is-loading");
    featureSection?.classList.toggle("is-poster", isPoster);
    return;
  }
  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    if (token !== tvHeroToken) return;
    featureImage.removeAttribute("srcset");
    featureImage.removeAttribute("sizes");
    featureImage.src = url;
    featureSection?.classList.toggle("is-poster", isPoster);
    art?.classList.remove("is-loading");
  };
  image.src = url;
}

function showTvHero(entry, { keepImage = false } = {}) {
  if (!entry?.item || !featureTitle) return;
  tvHeroEntry = entry;
  const token = ++tvHeroToken;
  const kind = TV_KIND[entry.kind] ? entry.kind : "movie";
  featureTitle.textContent = entry.title;
  if (entry.featured) {
    renderFeatureKicker(entry.item);
  } else if (featureKicker) {
    const parts = [];
    if (kind !== "saga" && isNewItem(entry.item)) {
      const dot = document.createElement("span");
      dot.className = "marquee-dot";
      dot.setAttribute("aria-hidden", "true");
      parts.push(dot, `Nuevo · ${TV_KIND[kind].label}`);
    } else {
      parts.push(TV_KIND[kind].label);
    }
    featureKicker.replaceChildren(...parts);
  }
  if (featureDescription) featureDescription.textContent = tvHeroMeta({ kind, item: entry.item });
  if (tvOverview) { tvOverview.textContent = ""; tvOverview.hidden = true; }
  if (featurePlay) {
    featurePlay.href = entry.href;
    featurePlay.innerHTML = `<span aria-hidden="true">▶</span> ${TV_KIND[kind].action}`;
  }
  if (featureMore) {
    featureMore.href = TV_KIND[kind].page;
    featureMore.textContent = TV_KIND[kind].more;
  }
  if (!keepImage) featureImage?.parentElement?.classList.add("is-loading");

  Promise.resolve(resolveItemDetails(entry.item, kind)).catch(() => null).then(async (details) => {
    if (token !== tvHeroToken) return;
    if (details?.overview && tvOverview && kind !== "saga") {
      tvOverview.textContent = details.overview;
      tvOverview.hidden = false;
    }
    if (keepImage) return;
    if (details?.backdrop) { setTvHeroImage(details.backdrop, false, token); return; }
    // Sin fondo horizontal: el poster entero a la derecha.
    const poster = entry.poster || (entry.resolvePoster ? await Promise.resolve(entry.resolvePoster()).catch(() => null) : null);
    if (token !== tvHeroToken) return;
    if (poster) setTvHeroImage(optimizePosterUrl(poster), true, token);
    else featureImage?.parentElement?.classList.remove("is-loading");
  });
}

function initTvHero() {
  if (!featureSection) return;
  // El hero queda fijo detras y las filas se desplazan en su propio panel.
  const main = featureSection.closest(".home-catalog-main");
  if (main) main.before(featureSection);
  tvOverview = document.createElement("p");
  tvOverview.className = "home-feature-overview";
  tvOverview.hidden = true;
  featureDescription?.after(tvOverview);

  const featured = getFeaturedMovie();
  if (featured) {
    showTvHero({
      kind: "movie",
      item: featured,
      href: buildMoviePlayerUrl(featured),
      title: featured.title,
      poster: featured.poster && featured.poster !== "..." ? featured.poster : null,
      featured: true,
    }, { keepImage: true });
  }

  // Se espera a que el foco se quede quieto: al recorrer una fila rapido no
  // se piden fondos de cada tarjeta por la que se pasa.
  let timer = null;
  document.addEventListener("focusin", (event) => {
    const card = event.target instanceof Element ? event.target.closest(".home-rail .catalog-card") : null;
    if (!card?.tvEntry || card.tvEntry === tvHeroEntry) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => showTvHero(card.tvEntry), 180);
  });
}

renderMovies();
renderContinue();
// Al volver con "Atras" el navegador puede mostrar la pagina guardada.
window.addEventListener("pageshow", (event) => { if (event.persisted) renderContinue(); });

function runWhenNearViewport(node, callback) {
  if (!node) return;
  if (!("IntersectionObserver" in window)) {
    callback();
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    callback();
  }, { rootMargin: "100px 0px" });
  observer.observe(node);
}

if (isTv) {
  // En TV las filas van en un panel con su propio scroll y se pintan todas
  // de entrada: el mando baja de fila en fila sin esperar a que carguen.
  document.querySelector(".home-catalog-main")?.setAttribute("data-tv-scroller", "");
  renderSeries();
  renderSagas();
  initTvHero();
} else {
  runWhenNearViewport(seriesGrid, renderSeries);
  runWhenNearViewport(sagasGrid, renderSagas);
}
