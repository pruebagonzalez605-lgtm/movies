/**
 * Memoria de foco del mando (solo TV).
 *
 * - Por fila: al volver a una fila con arriba/abajo, el foco cae en la tarjeta
 *   donde se quedo y no en la que geometricamente queda debajo.
 * - Por pagina: al abrir un enlace (pelicula, episodio...) se guarda cual era;
 *   al volver con Atras, el foco arranca ahi en vez de en el principio.
 *
 * Sin dependencias del DOM real para poder probarlo con objetos simples.
 */

export function createRowMemory(rowSelector) {
  const memory = new WeakMap();
  const rowOf = (el) => (el && typeof el.closest === "function" ? el.closest(rowSelector) : null);
  return {
    remember(el) {
      const row = rowOf(el);
      if (row) memory.set(row, el);
    },
    /** Si `next` entra a otra fila, devuelve la tarjeta recordada de esa fila. */
    resolve(current, next, isUsable = () => true) {
      const row = rowOf(next);
      if (!row || row === rowOf(current)) return next;
      const saved = memory.get(row);
      return saved && saved !== next && row.contains(saved) && isUsable(saved) ? saved : next;
    },
  };
}

const STORAGE_PREFIX = "colevana-tv-focus:";

function describe(el) {
  const href = el && typeof el.getAttribute === "function" ? el.getAttribute("href") : null;
  if (!href) return null;
  // El mismo enlace puede estar en el hero y en una fila: se distingue cual era.
  const inCard = Boolean(el.closest && el.closest(".catalog-card, .catalog-inline-card"));
  return { href, inCard };
}

/** pageKey: texto o funcion (la ficha de una serie cambia ?item= sin recargar). */
export function createLaunchMemory(storage, pageKey) {
  const keyOf = () => STORAGE_PREFIX + (typeof pageKey === "function" ? pageKey() : pageKey);
  const read = () => {
    try {
      const value = JSON.parse(storage.getItem(keyOf()) || "null");
      return value && typeof value.href === "string" ? value : null;
    } catch {
      return null;
    }
  };
  return {
    save(el) {
      const entry = describe(el);
      if (!entry) return;
      try { storage.setItem(keyOf(), JSON.stringify(entry)); } catch { /* sin almacenamiento */ }
    },
    has() {
      return read() !== null;
    },
    /** Busca entre los candidatos el enlace abierto la ultima vez. */
    find(candidates) {
      const saved = read();
      if (!saved) return null;
      const matches = candidates.filter((el) => {
        const entry = describe(el);
        return entry && entry.href === saved.href;
      });
      return matches.find((el) => describe(el).inCard === saved.inCard) || matches[0] || null;
    },
    clear() {
      try { storage.removeItem(keyOf()); } catch { /* sin almacenamiento */ }
    },
  };
}
