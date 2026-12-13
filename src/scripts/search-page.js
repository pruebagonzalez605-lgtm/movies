import { initKickAuthUI } from "./shared/kick-auth-ui.js";
import { GENRE_DEFINITIONS, GENRE_BY_ID } from "./config/genres.js";
import { createGenreFilter, genrePillHtml } from "./ui/genre-filter.js";

let catalogDataPromise = null;

function loadCatalogData() {
  if (!catalogDataPromise) {
    catalogDataPromise = import("./shared/catalog-data.js?v=20261213-1757")
      .catch((error) => {
        catalogDataPromise = null;
        throw error;
      });
  }
  return catalogDataPromise;
}

function optimizePosterUrl(url) {
  if (!url || url === "...") return null;
  return url
    .replace("image.tmdb.org/t/p/w500/", "image.tmdb.org/t/p/w342/")
    .replace(/(\._V1_FMjpg_)(?:UX|UY)\d+(_\.jpg)/i, "$1UX342$2");
}

const params = new URLSearchParams(window.location.search);
const query = (params.get("q") || "").trim();
const titleNode = document.getElementById("searchTitle");
const introNode = document.getElementById("searchIntro");
const countNode = document.getElementById("searchCount");
const resultsNode = document.getElementById("searchResults");
const genreFilterMount = document.querySelector("[data-genre-filter]");

const state = {
  results: [],
  genreById: new Map(), // result -> genreId | null
  selected: null,
};

const genreFilter = genreFilterMount
  ? createGenreFilter({
      mount: genreFilterMount,
      label: "Filtrar resultados",
      onChange: (selected) => {
        state.selected = selected;
        renderResults();
      },
    })
  : null;

if (genreFilter) genreFilter.element.hidden = true;

// Muchas entradas del catalogo no traen poster: se pide a TMDB como en el
// resto de paginas (antes los resultados salian con un fondo de color).
async function loadResultPoster(result, art) {
  if (!result.sourceItem) return;
  try {
    const data = await loadCatalogData();
    const resolver = result.kind === "movie" || result.kind === "saga"
      ? data.resolveMovieCardPoster
      : data.resolveSeriesCardPoster;
    const posterUrl = optimizePosterUrl(await resolver(result.sourceItem));
    if (!posterUrl || !art.isConnected) return;
    art.style.background = "";
    art.style.backgroundImage = `linear-gradient(180deg, rgba(8,8,12,0.08), rgba(8,8,12,0.78)), url('${posterUrl}')`;
    art.style.backgroundSize = "cover";
    art.style.backgroundPosition = "center";
  } catch { /* se queda el degradado */ }
}

function renderResultCard(result) {
  const card = document.createElement("a");
  card.className = "search-result-card";
  card.href = result.href;
  const pills = genrePillHtml(state.genreById.get(result));
  card.innerHTML = `
    <div class="search-result-art"></div>
    <div class="search-result-copy">
      <span class="catalog-card-code">${result.code}</span>
      <h3>${result.title}</h3>
      ${pills}
      <div class="search-result-subtitle">${result.subtitle}</div>
      <p>${result.description}</p>
    </div>
  `;

  const art = card.querySelector(".search-result-art");
  const posterUrl = optimizePosterUrl(result.poster);
  if (posterUrl) {
    art.style.backgroundImage = `linear-gradient(180deg, rgba(8,8,12,0.08), rgba(8,8,12,0.78)), url('${posterUrl}')`;
    art.style.backgroundSize = "cover";
    art.style.backgroundPosition = "center";
  } else {
    art.style.background = `linear-gradient(160deg, ${result.gradient[0]}, ${result.gradient[1]})`;
    loadResultPoster(result, art);
  }

  return card;
}

function renderResults() {
  const visible = state.selected
    ? state.results.filter((result) => state.genreById.get(result) === state.selected)
    : state.results;

  resultsNode.innerHTML = "";
  if (!visible.length) {
    resultsNode.innerHTML = `<div class="catalog-empty genre-empty">Ningún resultado de este género.</div>`;
  } else {
    visible.forEach((result) => resultsNode.appendChild(renderResultCard(result)));
  }

  if (genreFilter) {
    const name = state.selected ? GENRE_BY_ID[state.selected]?.name : null;
    genreFilter.setStatus(
      name ? `${visible.length} en ${name}` : `${state.results.length} resultado${state.results.length === 1 ? "" : "s"}`
    );
  }

  countNode.textContent = state.selected
    ? `${visible.length} de ${state.results.length} resultado${state.results.length === 1 ? "" : "s"}`
    : state.results.length === 1 ? "1 resultado encontrado" : `${state.results.length} resultados encontrados`;
}

/** Resuelve los generos de los resultados y muestra el filtro si vale la pena */
async function setupGenres() {
  if (!genreFilter) return;
  const { resolveItemGenre, getItemGenreSync } = await loadCatalogData();

  const resolved = await Promise.all(
    state.results.map((result) =>
      result.sourceItem
        ? Promise.resolve(resolveItemGenre(result.sourceItem, result.sourceKind || "movie")).catch(
            () => getItemGenreSync(result.sourceItem)
          )
        : Promise.resolve(null)
    )
  );
  state.results.forEach((result, index) => state.genreById.set(result, resolved[index]));

  const counts = new Map();
  resolved.forEach((genre) => {
    if (!genre) return;
    counts.set(genre, (counts.get(genre) || 0) + 1);
  });

  const available = GENRE_DEFINITIONS.filter((g) => counts.has(g.id)).map((g) => ({
    ...g,
    count: counts.get(g.id),
  }));

  genreFilter.setGenres(available, { total: state.results.length });
  // Con un solo genero el filtro no aporta nada (setGenres puede volver a
  // mostrarlo, por eso se oculta despues).
  genreFilter.element.hidden = available.length < 2;
  renderResults();
}

async function init() {
  initKickAuthUI();

  document.querySelectorAll(".site-search-input, .search-page-input").forEach((input) => {
    input.value = query;
  });

  if (!query) {
    titleNode.textContent = "Busca en tu cartelera";
    introNode.textContent = "Encuentra peliculas, series, sagas o capitulos desde un solo lugar.";
    countNode.textContent = "Escribe arriba qué quieres ver.";
    resultsNode.innerHTML = "";
    if (genreFilter) genreFilter.element.hidden = true;
    return;
  }

  titleNode.textContent = `Resultados para "${query}"`;
  introNode.textContent = "Tu buscador revisa peliculas, series, sagas y episodios disponibles dentro del sitio.";
  countNode.textContent = "Buscando...";

  const { searchSite, searchEpisodes } = await loadCatalogData();
  // Primero peliculas, series y sagas (al instante); los capitulos llegan
  // despues, sin dejar la pagina en "Buscando...".
  state.results = await searchSite(query, { episodes: false });
  state.selected = null;
  if (state.results.length) renderResults();
  else countNode.textContent = "Buscando también en capítulos...";

  const episodes = await searchEpisodes(query).catch(() => []);
  state.results = [...state.results, ...episodes];

  if (!state.results.length) {
    countNode.textContent = "No se encontraron coincidencias.";
    resultsNode.innerHTML = "";
    if (genreFilter) genreFilter.element.hidden = true;
    return;
  }

  renderResults();
  setupGenres();
  focusFirstResultOnTv();
}

// Con el mando, tras buscar lo natural es caer en el primer resultado, no
// otra vez en el buscador (salvo que el usuario esté escribiendo).
function focusFirstResultOnTv() {
  if (!document.documentElement.classList.contains("tv-device")) return;
  const active = document.activeElement;
  const idle = !active || active === document.body
    || (active.classList.contains("search-page-input") && active.dataset.tvEditing !== "true");
  if (!idle) return;
  const first = resultsNode.querySelector(".search-result-card");
  if (!first) return;
  first.focus({ preventScroll: true });
  first.scrollIntoView({ block: "center", behavior: "smooth" });
}

init();
