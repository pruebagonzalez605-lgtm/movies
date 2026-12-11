import { MEDIA_CONFIG } from "../config/media.js";
import { DONORS } from "../data/donors.js";

// Los aportes los publica el admin desde sugerencias.html y viven en el
// Worker (media-proxy/src/community.js, tabla donations). Si el Worker no
// responde, se usa la lista fija de data/donors.js para no dejar la tabla vacía.
const API = `${(MEDIA_CONFIG.proxyBaseUrl || "").replace(/\/+$/, "")}/community/donations`;
const CACHE_KEY = "colevana:donors-cache";
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 6000;

function isValidDonor(donor) {
  return donor && typeof donor.name === "string" && donor.name.trim()
    && Number.isFinite(Number(donor.amount)) && Number(donor.amount) >= 0;
}

function normalize(list) {
  return list.filter(isValidDonor).map((donor) => ({
    id: donor.id ?? null,
    name: donor.name.trim(),
    date: donor.date,
    amount: Number(donor.amount),
    currency: donor.currency || "COP",
  }));
}

function readCache() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "null");
    if (cached && Date.now() - cached.at < CACHE_MS && Array.isArray(cached.donors)) return cached.donors;
  } catch { /* sin caché */ }
  return null;
}

export function clearDonorsCache() {
  try { sessionStorage.removeItem(CACHE_KEY); } catch { /* nada que limpiar */ }
}

/** Aportes publicados, del más reciente al más viejo. */
export async function loadDonors({ fresh = false } = {}) {
  if (!fresh) {
    const cached = readCache();
    if (cached) return cached;
  }
  try {
    const res = await fetch(API, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error("respuesta inválida");
    const donors = normalize(rows);
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), donors })); } catch { /* sin caché */ }
    return donors;
  } catch {
    return normalize(DONORS)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }
}

export function formatDonationAmount(amount, currency = "COP") {
  try {
    return new Intl.NumberFormat("es-CO", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${Number(amount).toLocaleString("es-CO")}`;
  }
}
