/**
 * Interfaz de TV "10-foot" (solo html.tv-device, fuera del reproductor).
 *
 * Reemplaza la cabecera y el menu ☰ por una barra lateral de secciones:
 * contraida muestra solo iconos; al entrar con izquierda se abre con los
 * nombres. El movimiento del foco lo resuelve spatial-nav.js (.tv-rail).
 */

const ICONS = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  home: '<path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10v9h11v-9"/>',
  movies: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M8 5.5v13M16 5.5v13M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5"/>',
  series: '<rect x="3.5" y="5.5" width="17" height="11" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
  sagas: '<rect x="7" y="3.5" width="12" height="15" rx="1.5"/><path d="M4.5 7v12.5a1 1 0 0 0 1 1H15"/>',
  aportes: '<path d="M12 19.5s-7.5-4.4-7.5-9.6A4 4 0 0 1 12 7.7a4 4 0 0 1 7.5 2.2c0 5.2-7.5 9.6-7.5 9.6z"/>',
};

const SECTIONS = [
  { page: "search", label: "Buscar", href: "./search.html" },
  { page: "home", label: "Inicio", href: "./index.html" },
  { page: "movies", label: "Películas", href: "./movies.html" },
  { page: "series", label: "Series", href: "./series.html" },
  { page: "sagas", label: "Sagas", href: "./sagas.html" },
  { page: "aportes", label: "Aportes", href: "./aportes.html" },
];

function icon(name) {
  return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function buildRail(currentPage) {
  const rail = document.createElement("nav");
  rail.className = "tv-rail";
  rail.setAttribute("aria-label", "Secciones");
  rail.innerHTML = `
    <div class="tv-rail-brand" aria-hidden="true">
      <img src="./assets/logo/colevana-120.png" alt="" width="48" height="48">
      <span class="tv-rail-wordmark">COLEVANA</span>
    </div>
    <div class="tv-rail-items">
      ${SECTIONS.map((section) => `
        <a class="tv-rail-item" href="${section.href}" data-tv-page="${section.page}"${section.page === currentPage ? ' aria-current="page"' : ""}>
          <span class="tv-rail-icon">${icon(section.page)}</span>
          <span class="tv-rail-label">${section.label}</span>
        </a>`).join("")}
    </div>
  `;
  return rail;
}

function initTvShell() {
  const page = document.body?.dataset.page;
  if (!page || page === "player" || document.querySelector(".tv-rail")) return;

  const rail = buildRail(page);
  document.body.prepend(rail);

  // Abierta mientras tenga el foco: el resto de la pagina se oscurece.
  rail.addEventListener("focusin", () => document.documentElement.classList.add("tv-rail-open"));
  rail.addEventListener("focusout", () => {
    window.setTimeout(() => {
      if (!rail.contains(document.activeElement)) document.documentElement.classList.remove("tv-rail-open");
    }, 0);
  });

  // La seccion actual no recarga la pagina: devuelve el foco al contenido.
  rail.addEventListener("click", (event) => {
    const item = event.target instanceof Element ? event.target.closest(".tv-rail-item") : null;
    if (!item || item.getAttribute("aria-current") !== "page") return;
    event.preventDefault();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
}

initTvShell();
