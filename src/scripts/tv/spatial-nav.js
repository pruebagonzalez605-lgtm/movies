/**
 * Navegacion por control remoto (D-pad) para TV.
 *
 * No depende de ningun framework: mueve el foco del navegador entre los
 * elementos interactivos visibles (tarjetas, botones, enlaces, inputs)
 * usando las flechas del teclado, que es lo que Android TV / WebView
 * genera al presionar el D-pad de un control remoto.
 *
 * Se activa solo con teclado/D-pad; no interfiere con mouse ni touch.
 * No requiere cambios en el resto del proyecto: basta con incluir este
 * script (type="module") en cada pagina, despues de nav.js.
 */

import { remoteKey } from "./media-controls.js";
import { createLaunchMemory, createRowMemory } from "./focus-memory.js?v=20261216-1346";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  // Excluimos type='range': son los sliders de progreso/volumen de Plyr.
  // Navegarlos con el D-pad (moviendo el foco hasta ahi y despues usando
  // izquierda/derecha para arrastrar de a poquito) es incomodo en TV. En su
  // lugar, izquierda/derecha adelantan/retroceden directamente sin
  // necesidad de enfocar nada (ver el keydown de player-page.js).
  "input:not([disabled]):not([type='hidden']):not([type='range'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe[tabindex='0']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const ARROW_TO_DIRECTION = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

const TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA"]);

// Barra lateral de secciones de la interfaz de TV (tv-shell.js) y filas
// horizontales del inicio, que recuerdan la ultima tarjeta enfocada.
const RAIL_SELECTOR = ".tv-rail";
const ROW_SELECTOR = ".home-rail .catalog-grid";
const rowMemory = createRowMemory(ROW_SELECTOR);
let sessionStore = null;
try { sessionStore = window.sessionStorage; } catch { /* WebView sin almacenamiento */ }
const launchMemory = createLaunchMemory(
  sessionStore || { getItem: () => null, setItem() {}, removeItem() {} },
  () => window.location.pathname + window.location.search,
);
let lastContentFocus = null;

function inRail(el) {
  return Boolean(el && el.closest && el.closest(RAIL_SELECTOR));
}

function railEntry() {
  const rail = document.querySelector(RAIL_SELECTOR);
  return rail?.querySelector(".tv-rail-item[aria-current='page']") || rail?.querySelector(".tv-rail-item") || null;
}

// En TV el teclado en pantalla se abria con solo pasar por encima de un
// campo de texto, y luego las flechas movian el teclado en vez de salir del
// campo. Ahora el campo se puede recorrer como cualquier boton y el teclado
// solo se abre al pulsar OK sobre el. Mientras el teclado esta abierto, las
// flechas son del campo (cursor de texto).
function isEditing(el) {
  return Boolean(el && TEXT_ENTRY_TAGS.has(el.tagName) && el.dataset.tvEditing === "true");
}

// En algunos televisores (Kalley Google TV, dic. 2026) el WebView se traga el
// OK sobre un campo editable y no llega ningun evento: el teclado nunca se
// abria. Con el campo en solo lectura el OK si llega como Enter; se libera
// al pulsarlo. Solo en TV: en PC el campo se usa con mouse y teclado.
function isTvScreen() {
  return document.documentElement.classList.contains("tv-device");
}

function lockTextEntry(el) {
  if (!el || !TEXT_ENTRY_TAGS.has(el.tagName) || el.dataset.tvEditing === "true") return;
  if (!("tvInputMode" in el.dataset)) el.dataset.tvInputMode = el.getAttribute("inputmode") || "";
  el.setAttribute("inputmode", "none");
  if (isTvScreen() && !el.readOnly) {
    el.readOnly = true;
    el.dataset.tvReadOnlyLock = "true";
  }
}

function startEditing(el) {
  el.dataset.tvEditing = "true";
  if (el.dataset.tvReadOnlyLock === "true") {
    el.readOnly = false;
    delete el.dataset.tvReadOnlyLock;
  }
  // Cambiar inputmode de "none" a un modo de texto con el campo enfocado es
  // lo que hace que Android TV muestre el teclado (blur/focus no lo abre).
  el.setAttribute("inputmode", el.dataset.tvInputMode || (el.type === "search" ? "search" : "text"));
}

document.addEventListener("focusin", (event) => lockTextEntry(event.target));
document.addEventListener("focusout", (event) => {
  const el = event.target;
  if (el?.dataset?.tvEditing === "true" && document.visibilityState === "visible") {
    window.setTimeout(() => {
      if (document.activeElement !== el) { delete el.dataset.tvEditing; lockTextEntry(el); }
    }, 0);
  }
});

// "Buscar" con el campo vacío recargaba la página sin hacer nada: en TV se
// enfoca el campo y se abre el teclado, que es lo que el usuario esperaba.
document.addEventListener("submit", (event) => {
  if (!isTvScreen() || !(event.target instanceof HTMLFormElement)) return;
  const input = event.target.querySelector("input[type='search'], input[name='q']");
  if (!input || input.value.trim()) return;
  event.preventDefault();
  input.focus({ preventScroll: true });
  startEditing(input);
}, true);

function isVisible(el) {
  if (!el || el.closest("[hidden], [inert], [aria-hidden='true']") || el.disabled) return false;
  if (el.closest(".plyr--hide-controls") && el.closest(".plyr__controls")) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getOpenModalDialog() {
  const openModal = document.querySelector(".catalog-modal.is-open");
  if (!openModal) return null;
  return openModal.querySelector(".catalog-modal-dialog") || openModal;
}

// El menu hamburguesa (.site-nav) no usa las clases .catalog-modal, pero
// necesita el mismo comportamiento: mientras esta abierto, el D-pad debe
// quedar encerrado adentro (si no, el foco "se escapa" hacia el contenido
// de la pagina de abajo y hay que recorrer todo el catalogo para volver).
function getOpenSiteNav() {
  return document.querySelector(".site-nav.is-open");
}

function getOpenPlayerPanel() {
  return document.querySelector(".plyr__menu__container:not([hidden])")
    || document.querySelector(".season-dropdown-panel.open")
    || document.querySelector(".episode-grid-container.open");
}

function getOpenOverlay() {
  return getOpenModalDialog() || getOpenSiteNav() || getOpenPlayerPanel();
}

function getScopeRoot() {
  const overlay = getOpenOverlay();
  if (overlay) return overlay;
  if (document.documentElement.classList.contains("tv-locked-fullscreen")) {
    return document.getElementById("mediaSlot") || document;
  }
  // En la barra lateral arriba/abajo solo recorren sus secciones.
  if (inRail(document.activeElement)) return document.querySelector(RAIL_SELECTOR);
  return document;
}

function getFocusables(root = getScopeRoot()) {
  return Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) =>
    isVisible(el) && !el.matches("input[type='range']"));
}

function rectCenter(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function scoreCandidate(currentRect, currentCenter, candidateRect, direction, strict) {
  const center = rectCenter(candidateRect);
  let primary;
  let perpendicular;
  let inCone;

  switch (direction) {
    case "left":
      primary = currentRect.left - candidateRect.right;
      perpendicular = Math.abs(center.y - currentCenter.y);
      inCone = strict ? candidateRect.right <= currentRect.left + 1 : center.x < currentCenter.x;
      break;
    case "right":
      primary = candidateRect.left - currentRect.right;
      perpendicular = Math.abs(center.y - currentCenter.y);
      inCone = strict ? candidateRect.left >= currentRect.right - 1 : center.x > currentCenter.x;
      break;
    case "up":
      primary = currentRect.top - candidateRect.bottom;
      perpendicular = Math.abs(center.x - currentCenter.x);
      inCone = strict ? candidateRect.bottom <= currentRect.top + 1 : center.y < currentCenter.y;
      break;
    case "down":
    default:
      primary = candidateRect.top - currentRect.bottom;
      perpendicular = Math.abs(center.x - currentCenter.x);
      inCone = strict ? candidateRect.top >= currentRect.bottom - 1 : center.y > currentCenter.y;
      break;
  }

  if (!inCone) return null;
  // En la pasada flexible el candidato debe estar de verdad hacia ese lado:
  // la tarjeta enfocada se agranda y su centro se corre unos píxeles, y en la
  // última fila "abajo" saltaba a la tarjeta vecina (Dragon Ball ↔ Cars).
  if (!strict) {
    const shift = direction === "left" || direction === "right"
      ? Math.abs(center.x - currentCenter.x) : Math.abs(center.y - currentCenter.y);
    if (shift < 8 || perpendicular > shift * 2) return null;
  }
  // Si se solapan en el eje perpendicular (p. ej. el buscador del menu, mas
  // ancho que los enlaces de arriba), no se penaliza el desplazamiento: si
  // no, ganaba un boton mas lejano pero mejor centrado y el buscador quedaba
  // inalcanzable con el mando.
  const vertical = direction === "up" || direction === "down";
  const overlap = vertical
    ? Math.min(currentRect.right, candidateRect.right) - Math.max(currentRect.left, candidateRect.left)
    : Math.min(currentRect.bottom, candidateRect.bottom) - Math.max(currentRect.top, candidateRect.top);
  if (overlap > 0) perpendicular = 0;
  return Math.max(primary, 0) + perpendicular * 1.5;
}

function findNextFocus(current, direction) {
  const candidates = getFocusables().filter((el) => el !== current);
  if (!candidates.length) return null;

  const currentRect = current.getBoundingClientRect();
  const currentCenter = rectCenter(currentRect);

  // Se prefiere lo que comparte fila (izquierda/derecha) o columna
  // (arriba/abajo) si está a una distancia parecida: desde el logo, "derecha"
  // iba a un chip de género de más abajo en vez del botón del menú de la
  // misma barra. Al subir o bajar no se salta una fila: si lo alineado queda
  // mucho más lejos, gana lo más cercano.
  const vertical = direction === "up" || direction === "down";
  const sharesLine = (rect) => (vertical
    ? Math.min(currentRect.right, rect.right) - Math.max(currentRect.left, rect.left)
    : Math.min(currentRect.bottom, rect.bottom) - Math.max(currentRect.top, rect.top)) > 0;
  const gap = (rect) => Math.max(0, {
    left: currentRect.left - rect.right, right: rect.left - currentRect.right,
    up: currentRect.top - rect.bottom, down: rect.top - currentRect.bottom,
  }[direction]);
  for (const strict of [true, false]) {
    let best = null;
    let bestScore = Infinity;
    let aligned = null;
    let alignedScore = Infinity;
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      const score = scoreCandidate(currentRect, currentCenter, rect, direction, strict);
      if (score === null) continue;
      if (score < bestScore) { bestScore = score; best = el; }
      if (sharesLine(rect) && score < alignedScore) { alignedScore = score; aligned = el; }
    }
    if (aligned && aligned !== best && (!vertical
      || gap(aligned.getBoundingClientRect()) <= gap(best.getBoundingClientRect()) + 48)) return aligned;
    if (best) return best;
  }
  return null;
}

// Inicio de TV: el hero queda fijo arriba y las filas se desplazan debajo,
// de a una fila entera (la enfocada siempre arriba). Dentro de la fila la
// tarjeta se mueve lo justo y deja asomar la siguiente.
function scrollTvBrowse(el, scroller) {
  const section = el.closest(".home-rail");
  const top = section ? section.offsetTop : 0;
  if (Math.abs(scroller.scrollTop - top) > 1) scroller.scrollTo({ top, behavior: "smooth" });
  const row = el.closest(ROW_SELECTOR);
  const card = row && el.closest(".catalog-card");
  if (!card) return;
  const padStart = 16;
  const padEnd = 120;
  const left = card.offsetLeft;
  const right = left + card.offsetWidth;
  let target = null;
  if (left - padStart < row.scrollLeft) target = left - padStart;
  else if (right + padEnd > row.scrollLeft + row.clientWidth) target = right + padEnd - row.clientWidth;
  if (target !== null) row.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
}

function scrollIntoViewIfNeeded(el) {
  if (inRail(el)) return;
  const scroller = el.closest("[data-tv-scroller]");
  if (scroller) { scrollTvBrowse(el, scroller); return; }
  // Ficha de TV a pantalla completa: solo se desplaza si el episodio no se
  // ve entero (centrarlo escondia el titulo de la serie al abrir).
  if (isTvScreen() && el.closest(".catalog-modal-dialog")) {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    return;
  }
  // Centrado vertical: con "nearest" las tarjetas altas quedaban cortadas
  // por abajo o tapadas por la cabecera fija.
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
}

// Al abrir una pagina no hay nada enfocado y la primera flecha iba al logo.
// Se prefiere la accion principal de cada pagina.
const PREFERRED_FIRST_FOCUS = [
  ".home-feature-play",
  "#mediaSlot .plyr__control--overlaid",
  ".catalog-main .catalog-card",
  ".search-result-card",
  ".search-page-input",
  ".catalog-main a, .catalog-main button",
];

function focusFirstAvailable() {
  const all = getFocusables();
  const content = all.filter((el) => !inRail(el));
  const candidates = content.length ? content : all;
  if (!candidates.length) return;
  // Volviendo con Atras: el enlace que se abrio desde aqui (pelicula, serie).
  const remembered = launchMemory.find(candidates);
  if (remembered) {
    remembered.focus({ preventScroll: true });
    scrollIntoViewIfNeeded(remembered);
    return;
  }
  const preferred = PREFERRED_FIRST_FOCUS
    .map((selector) => candidates.find((el) => el.matches(selector)))
    .find(Boolean);
  const target = preferred || candidates[0];
  target.focus({ preventScroll: true });
  scrollIntoViewIfNeeded(target);
}

// Inicio de TV: arriba/abajo van de fila en fila por orden (y del hero a la
// primera fila). Con el hero fijo, la geometria sola podia saltar desde una
// fila al boton "Reproducir", que queda encima de las filas ya recorridas.
// Devuelve undefined si no aplica, null si no hay destino.
function findTvBrowseTarget(active, direction) {
  if (direction !== "up" && direction !== "down") return undefined;
  const scroller = document.querySelector("[data-tv-scroller]");
  const hero = document.querySelector(".home-feature");
  if (!scroller || getOpenOverlay()) return undefined;
  const inHero = Boolean(hero && hero.contains(active));
  const section = active.closest(".home-rail");
  if (!inHero && !(section && scroller.contains(section))) return undefined;
  const sections = [...scroller.querySelectorAll(".home-rail")]
    .filter((el) => getFocusables(el).some((item) => item.closest(ROW_SELECTOR)));
  let target;
  if (inHero) {
    if (direction === "up") return null;
    target = sections[0];
  } else {
    target = sections[sections.indexOf(section) + (direction === "down" ? 1 : -1)];
    if (!target) {
      if (direction === "down" || !hero) return null;
      return getFocusables(hero).find((el) => el.matches(".home-feature-play")) || getFocusables(hero)[0] || null;
    }
  }
  if (!target) return null;
  const first = getFocusables(target).find((el) => el.closest(ROW_SELECTOR));
  return first ? rowMemory.resolve(active, first, isVisible) : null;
}

// Salir de la barra lateral hacia donde se estaba en el contenido.
function leaveRail() {
  const target = lastContentFocus;
  if (target && document.contains(target) && isVisible(target) && !inRail(target)) {
    target.focus({ preventScroll: true });
    scrollIntoViewIfNeeded(target);
    return;
  }
  document.activeElement?.blur?.();
  focusFirstAvailable();
}

function handleBack(event) {
  const active = document.activeElement;
  if (isEditing(active)) return; // dejar borrar texto
  if (inRail(active) && !getOpenOverlay()) {
    event.preventDefault();
    leaveRail();
    return true;
  }

  const openModal = document.querySelector(".catalog-modal.is-open");
  const openSearchDropdown = document.querySelector(".site-search-dropdown.is-open");
  const openSiteNav = getOpenSiteNav();
  const openSeasonDropdown = document.querySelector(".season-dropdown-panel.open");
  const openEpisodeGrid = document.querySelector(".episode-grid-container.open");
  const playerMenu = document.querySelector(".plyr__menu__container:not([hidden])");
  // Aviso de donacion: con el mando cuesta llegar a la X, asi que Atras lo cierra.
  const donationClose = document.querySelector(".donation-prompt .donation-prompt-close");
  if (!openModal && !openSearchDropdown && !openSiteNav && !openSeasonDropdown && !openEpisodeGrid && !playerMenu) {
    if (!donationClose) return false;
    event.preventDefault();
    donationClose.click();
    return true;
  }

  event.preventDefault();
  if (playerMenu) {
    document.querySelector(".plyr [data-plyr='settings']")?.click();
    document.querySelector(".plyr [data-plyr='settings']")?.focus();
    return true;
  }
  if (openSeasonDropdown) {
    document.getElementById("seasonSelectTrigger")?.click();
    document.getElementById("seasonSelectTrigger")?.focus();
    return true;
  }
  if (openEpisodeGrid) {
    document.getElementById("closeGridBtn")?.click();
    document.getElementById("toggleEpisodeBtn")?.focus();
    return true;
  }
  // Reutiliza los botones de cierre y sus manejadores de cada página.
  if (openModal) openModal.querySelector(".catalog-modal-close, .resume-dismiss, [data-modal-close]")?.click();
  else if (openSiteNav) document.querySelector("[data-nav-toggle]")?.click();
  else if (openSearchDropdown) openSearchDropdown.classList.remove("is-open");
  return true;
}

function handleDirectional(event) {
  const direction = ARROW_TO_DIRECTION[remoteKey(event)];
  if (!direction) return;

  const active = document.activeElement;

  // Dejar que los inputs de texto manejen sus propias flechas (cursor de texto).
  if (isEditing(active)) return;
  if (active && active.tagName === "SELECT") return;

  if (!active || active === document.body || !isVisible(active) || !getScopeRoot().contains(active)) {
    event.preventDefault();
    focusFirstAvailable();
    return;
  }

  if (inRail(active)) {
    event.preventDefault();
    if (direction === "right") { leaveRail(); return; }
    const inside = direction === "left" ? null : findNextFocus(active, direction);
    if (inside) inside.focus();
    return;
  }

  const browseTarget = findTvBrowseTarget(active, direction);
  if (browseTarget !== undefined) {
    event.preventDefault();
    if (browseTarget) {
      browseTarget.focus({ preventScroll: true });
      scrollIntoViewIfNeeded(browseTarget);
    }
    return;
  }

  let next = findNextFocus(active, direction);
  // A la barra lateral solo se entra con izquierda, y siempre por la seccion
  // actual (desde arriba del hero el foco saltaba a "Buscar").
  if (next && inRail(next)) next = direction === "left" ? railEntry() : null;
  if (next && (direction === "up" || direction === "down")) next = rowMemory.resolve(active, next, isVisible);
  if (next) {
    event.preventDefault();
    next.focus({ preventScroll: true });
    scrollIntoViewIfNeeded(next);
  } else if (!getOpenOverlay() && !document.documentElement.classList.contains("tv-locked-fullscreen")
    && (direction === "down" || direction === "up")) {
    // Páginas de lectura (Aportes, Sugerencias): sin botones más abajo el
    // mando no podía bajar a leer el resto. Se desplaza la página.
    event.preventDefault();
    window.scrollBy({ top: (direction === "down" ? 1 : -1) * window.innerHeight * 0.6, behavior: "smooth" });
  } else if (getOpenOverlay() || document.documentElement.classList.contains("tv-locked-fullscreen")) {
    // Sin destino dentro del menu/panel o del reproductor a pantalla
    // completa: el WebView movia el foco por su cuenta hacia la pagina de
    // abajo (p. ej. al logo, escondido detras del video) y no habia vuelta.
    event.preventDefault();
    // Recien mostrados los controles del reproductor, botones como
    // "Episodios" siguen un instante con la animacion de entrada y aun no
    // cuentan como visibles: se reintenta una vez.
    window.setTimeout(() => {
      if (document.activeElement !== active) return;
      const retry = findNextFocus(active, direction);
      if (retry) { retry.focus(); scrollIntoViewIfNeeded(retry); }
    }, 260);
  }
}

function observeOverlay(overlayEl, dialogSelector) {
  let returnFocus = null;
  const onChange = () => {
    if (overlayEl.classList.contains("is-open")) {
      if (!overlayEl.contains(document.activeElement)) returnFocus = document.activeElement;
      const dialog = (dialogSelector && overlayEl.querySelector(dialogSelector)) || overlayEl;
      // Empezar por el contenido (primer capitulo/pelicula), no por "Cerrar":
      // para cerrar ya esta el boton Atras del mando.
      const focusables = getFocusables(dialog);
      const isContent = (el) => !el.matches(".catalog-modal-close") && !el.closest("[data-skip-initial-focus]");
      // Volviendo del reproductor: el episodio que se estaba viendo. Puede
      // estar en una temporada que aun carga, asi que se espera un poco.
      const remembered = launchMemory.find(focusables.filter(isContent));
      const awaitRemembered = !remembered && launchMemory.has();
      const firstFocusable = remembered || focusables.find(isContent) || focusables[0];
      // Los capitulos llegan de TMDB un momento despues de abrir: si solo
      // estaba "Cerrar", pasar al primer contenido en cuanto aparezca (y
      // mientras el usuario no se haya movido).
      if (firstFocusable && (!isContent(firstFocusable) || awaitRemembered)) {
        // Puede que ya esten pero aun con la animacion de entrada (no
        // cuentan como visibles), o que lleguen despues: se reintenta un rato.
        // Mientras tanto el foco queda en la ficha misma y no en "Cerrar":
        // un OK apurado del usuario cerraba la ficha que acababa de abrir.
        if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
        const waiting = dialog;
        let tries = 0;
        const moveToContent = () => {
          if (!overlayEl.classList.contains("is-open")) return;
          const active = document.activeElement;
          if (active !== waiting && active !== firstFocusable) return;
          const items = getFocusables(dialog).filter(isContent);
          const content = launchMemory.find(items) || ((!awaitRemembered || tries >= 12) && items[0]);
          if (content) { content.focus(); scrollIntoViewIfNeeded(content); return; }
          if (++tries < 30) { window.setTimeout(moveToContent, 250); return; }
          if (document.activeElement === waiting) firstFocusable.focus();
        };
        waiting.focus({ preventScroll: true });
        window.setTimeout(moveToContent, 150);
      } else if (firstFocusable) {
        firstFocusable.focus();
        scrollIntoViewIfNeeded(firstFocusable);
      }
    } else {
      const lost = overlayEl.contains(document.activeElement) || document.activeElement === document.body;
      if (lost && returnFocus && document.contains(returnFocus) && isVisible(returnFocus)) {
        returnFocus.focus();
      } else if (lost) {
        // La ficha abierta desde otra página (series.html?serie=...) no tiene
        // a dónde volver: sin esto el foco quedaba perdido y sin anillo.
        window.setTimeout(() => {
          if (document.activeElement === document.body || overlayEl.contains(document.activeElement)) focusFirstAvailable();
        }, 0);
      }
      returnFocus = null;
    }
  };
  new MutationObserver(onChange).observe(overlayEl, { attributes: true, attributeFilter: ["class"] });
  // La ficha del catalogo se crea y se abre en el mismo instante la primera
  // vez: cuando se empieza a vigilar ya esta abierta y no habra cambio de clase.
  if (overlayEl.classList.contains("is-open")) onChange();
}

function watchForModals() {
  document.querySelectorAll(".catalog-modal").forEach((el) => observeOverlay(el, ".catalog-modal-dialog"));
  // El menu hamburguesa (.site-nav) tambien necesita que el foco entre al
  // primer link apenas se abre, igual que un modal.
  document.querySelectorAll(".site-nav").forEach((el) => observeOverlay(el));

  // El modal del catalogo se crea de forma perezosa (al abrirlo la primera
  // vez), asi que tambien observamos si aparece mas adelante.
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1 && node.classList && node.classList.contains("catalog-modal")) {
          observeOverlay(node, ".catalog-modal-dialog");
        }
      });
    }
  }).observe(document.body, { childList: true });
}

function markFocusForFallback() {
  // Ademas de :focus-visible (que ya cubren los navegadores basados en
  // Chromium usados por Android TV), dejamos una clase explicita por si el
  // WebView del dispositivo no la soporta bien.
  //
  // Solo queremos que el borde grueso (.tv-focus) aparezca cuando el foco
  // llega por teclado/D-pad, no por click de mouse/touch. Para eso
  // llevamos la cuenta de cual fue el ultimo tipo de input usado.
  let lastInputWasPointer = false;

  document.addEventListener("pointerdown", () => { lastInputWasPointer = true; }, true);
  document.addEventListener("mousedown", () => { lastInputWasPointer = true; }, true);
  document.addEventListener("touchstart", () => { lastInputWasPointer = true; }, true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (Object.prototype.hasOwnProperty.call(ARROW_TO_DIRECTION, event.key) || event.key === "Tab") {
        lastInputWasPointer = false;
      }
    },
    true,
  );

  document.addEventListener(
    "focusin",
    (event) => {
      document.querySelectorAll(".tv-focus").forEach((el) => el.classList.remove("tv-focus"));
      const isPlaybackSurface = event.target instanceof Element
        && event.target.matches("#mediaSlot, #mediaSlot video, #mediaSlot iframe, #mediaSlot .plyr, #mediaSlot .plyr__video-wrapper, .catalog-modal-dialog");
      if (event.target instanceof Element && event.target !== document.body && !isPlaybackSurface && !lastInputWasPointer) {
        event.target.classList.add("tv-focus");
      }
    },
    true,
  );
  document.addEventListener(
    "focusout",
    (event) => {
      if (event.target instanceof Element) {
        event.target.classList.remove("tv-focus");
      }
    },
    true,
  );
}

function init() {
  // Atras lineal: cierra lo que este abierto y si no, vuelve a la pagina
  // anterior; en la primera, la app se cierra sin pedir confirmacion.
  window.ColevanaHandleBack = () => handleBack({ preventDefault() {} }) === true
    || window.ColevanaRemote?.hideControls?.() === true;
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    const key = remoteKey(event);
    if (key === "Backspace" || key === "Escape" || key === "BrowserBack" || key === "GoBack") {
      handleBack(event);
      return;
    }
    if (["Enter", "Select", "Accept"].includes(key)) {
      const active = document.activeElement;
      if (active && TEXT_ENTRY_TAGS.has(active.tagName) && !isEditing(active)) {
        event.preventDefault();
        startEditing(active);
        return;
      }
      // Escribiendo en un buscador: Enter/OK lanza la busqueda (el WebView de
      // TV no siempre hace el envio implicito del formulario).
      if (isEditing(active) && active.tagName === "INPUT" && active.form) {
        event.preventDefault();
        if (active.value.trim()) active.form.requestSubmit();
        return;
      }
      if (active?.matches("button, a, [role='button'], [role='menuitemradio']") && isVisible(active)) {
        event.preventDefault();
        if (!event.repeat) active.click();
      } else if (active === document.body) {
        event.preventDefault();
        focusFirstAvailable();
      }
      return;
    }
    handleDirectional(event);
  });

  markFocusForFallback();
  watchForModals();

  document.addEventListener("focusin", (event) => {
    const el = event.target;
    if (!(el instanceof Element) || el === document.body || inRail(el)) return;
    if (!getOpenOverlay()) lastContentFocus = el;
    rowMemory.remember(el);
  });
  // Al abrir un enlace (con OK o con un toque) se recuerda para volver a el.
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (link && !inRail(link)) launchMemory.save(link);
  }, true);

  // Con el mando hay que ver desde el principio que esta seleccionado. En el
  // reproductor no: alli el foco lo maneja player-page.js.
  if (document.body?.dataset.page !== "player") {
    // Si se vuelve de otra pagina, se espera un poco a que aparezca la
    // tarjeta que se habia abierto (las series del inicio llegan despues).
    let tries = 0;
    const focusInitial = () => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const ready = !launchMemory.has() || launchMemory.find(getFocusables()) || tries >= 10;
      if (ready) { focusFirstAvailable(); return; }
      tries += 1;
      window.setTimeout(focusInitial, 250);
    };
    window.setTimeout(focusInitial, 900);
  }
}

init();
