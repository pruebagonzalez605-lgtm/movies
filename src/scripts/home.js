import {
  buildMoviePlayerUrl,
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
} from "./shared/catalog-data.js?v=20261212-0324";
import { genrePillHtml, applyGenrePillToCard } from "./ui/genre-filter.js";
import { GENRE_BY_ID } from "./config/genres.js";

const moviesGrid = document.getElementById("homeMoviesGrid");
const seriesGrid = document.getElementById("homeSeriesGrid");
const sagasGrid = document.getElementById("homeSagasGrid");
const featureSection = document.querySelector(".home-feature");
const featureKicker = document.getElementById("homeFeatureKicker");
const featureImage = document.getElementById("homeFeatureImage");
const featureTitle = document.getElementById("homeFeatureTitle");
const featureDescription = document.getElementById("homeFeatureDescription");
const featurePlay = document.getElementById("homeFeaturePlay");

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
  sagasGrid.classList.remove("is-pending");
}

renderMovies();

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

runWhenNearViewport(seriesGrid, renderSeries);
runWhenNearViewport(sagasGrid, renderSagas);
