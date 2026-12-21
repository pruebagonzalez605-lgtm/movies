// Endpoints públicos documentados por los proveedores. La disponibilidad
// del documento del reproductor no garantiza que tengan cada título.
// Videasy se quitó en nov. 2026: player.videasy.to dejó de resolver en DNS.
export const TMDB_EMBED_PROVIDERS = [
  { name: "VidSrc", origin: "https://vidsrc.to", movie: "/embed/movie", tv: "/embed/tv" },
  { name: "VidSrc SH", origin: "https://vidsrc.sh", movie: "/embed/movie", tv: "/embed/tv" },
  { name: "VidSrc Link", origin: "https://www.vidsrc.link", movie: "/embed/movie", tv: "/embed/tv" },
];

// Reproductor oficial de Dailymotion (src "dailymotion:<id>" en series.js).
// Es un reproductor de plataforma, sin redirecciones: va sin sandbox para
// que pueda usar pantalla completa y su propio control de reproduccion.
const DAILYMOTION_PLAYER = /^\/player\/[a-z0-9]{3,12}\.html$/i;

// Reproductor oficial de ok.ru (src "okru:<id>" en series.js), mismo trato.
const OKRU_PLAYER = /^\/videoembed\/[1-9]\d{5,20}$/;

// Reproductor oficial de YouTube sin cookies (src "youtube:<id>"), mismo trato.
const YOUTUBE_PLAYER = /^\/embed\/[A-Za-z0-9_-]{11}$/;

// uqload (src "uqload:<código>") va con el sandbox normal: sin ventanas
// emergentes, así su publicidad no abre pestañas al dar play (prueba del
// dueño del sitio, dic. 2026). Si uqload responde con su muro antibloqueador,
// se acepta: no se intenta esquivarlo.

// Vimeos (fuente en español latino que entrega MovieDays) muestra "Desactiva
// el sandbox" y no reproduce dentro de un iframe aislado. Decisión del dueño
// del sitio (dic. 2026): tratarlo como VidSrc, sin sandbox, pero solo en sus
// rutas de reproductor; cualquier otra ruta de ese dominio sigue aislada.
const VIMEOS_HOSTS = ["vimeos.net", "www.vimeos.net"];
const VIMEOS_PLAYER = /^\/(?:embed-[a-z0-9]{6,40}\.html|e\/[a-z0-9]{6,40})\/?$/i;

export function getProviderSandbox(value) {
  // Videasy y los reproductores internos de VidSrc rechazan sandbox incluso
  // con scripts y formularios permitidos. Validar origen y ruta, nunca el nombre.
  try {
    const url = new URL(value);
    if (url.origin === "https://geo.dailymotion.com" && !url.username && !url.password
      && DAILYMOTION_PLAYER.test(url.pathname) && /^[a-z0-9]{5,12}$/i.test(url.searchParams.get("video") || "")) return null;
    if (url.origin === "https://ok.ru" && !url.username && !url.password && !url.search
      && OKRU_PLAYER.test(url.pathname)) return null;
    if (url.origin === "https://www.youtube-nocookie.com" && !url.username && !url.password && !url.search
      && YOUTUBE_PLAYER.test(url.pathname)) return null;
    if (url.protocol === "https:" && VIMEOS_HOSTS.includes(url.hostname) && !url.port && !url.username && !url.password
      && VIMEOS_PLAYER.test(url.pathname)) return null;
    const provider = TMDB_EMBED_PROVIDERS.find(item => item.origin === url.origin);
    const isMovie = provider && url.pathname.startsWith(`${provider.movie}/`)
      && /^[1-9]\d*\/?$/.test(url.pathname.slice(provider.movie.length + 1));
    const isEpisode = provider && url.pathname.startsWith(`${provider.tv}/`)
      && /^[1-9]\d*\/\d+\/[1-9]\d*\/?$/.test(url.pathname.slice(provider.tv.length + 1));
    if (provider && !url.username && !url.password && (isMovie || isEpisode)) {
      return null;
    }
  } catch (_) {}
  return "allow-scripts allow-same-origin allow-presentation allow-forms";
}

// En TV no hay forma de pulsar el ▶ que está dentro de un iframe ajeno: el
// mando solo llega a los botones de Colevana. YouTube y ok.ru aceptan
// autoplay por la URL (probado en un Kalley Google TV, dic. 2026) y la APK
// permite reproducir sin toque. Dailymotion ya arranca solo; uqload y Vimeos
// ignoran el parámetro. Solo se añade sobre la ruta exacta del reproductor.
export function withProviderAutoplay(value) {
  try {
    const url = new URL(value);
    if (url.search || url.hash || url.username || url.password) return value;
    const isYoutube = url.origin === "https://www.youtube-nocookie.com" && YOUTUBE_PLAYER.test(url.pathname);
    const isOkru = url.origin === "https://ok.ru" && OKRU_PLAYER.test(url.pathname);
    if (!isYoutube && !isOkru) return value;
    url.search = "?autoplay=1";
    return url.href;
  } catch (_) {
    return value;
  }
}

// YouTube mostraba subtítulos automáticos encima del video (según el ajuste
// del dispositivo). cc_load_policy=0 no basta: con enablejsapi=1 el
// reproductor acepta la orden de descargar el módulo de subtítulos (ver
// silenceYoutubeCaptions en player-page.js). Solo la ruta exacta del embed,
// sin más parámetros que el autoplay de TV.
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
export function withYoutubeCaptionsOff(value, origin) {
  try {
    const url = new URL(value);
    if (url.origin !== YOUTUBE_EMBED_ORIGIN || !YOUTUBE_PLAYER.test(url.pathname)
      || url.username || url.password || url.hash) return value;
    if ([...url.searchParams.keys()].some((key) => key !== "autoplay")) return value;
    url.searchParams.set("cc_load_policy", "0");
    url.searchParams.set("enablejsapi", "1");
    if (/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin || "")) url.searchParams.set("origin", origin);
    return url.href;
  } catch (_) {
    return value;
  }
}

export function buildProviderCandidates(info) {
  if (!info || !["movie", "episode"].includes(info.kind)) return [];
  const id = Number(info.tmdbId);
  if (!Number.isSafeInteger(id) || id <= 0) return [];
  const season = Number(info.season);
  // VidSrc numera como TMDB; el catálogo puede partir un capítulo en dos.
  const episode = Number(info.tmdbEpisode ?? info.episode);
  if (info.kind === "episode" && (!Number.isSafeInteger(season) || season < 0
    || !Number.isSafeInteger(episode) || episode <= 0)) return [];
  return TMDB_EMBED_PROVIDERS.map(provider => ({
    provider: { name: provider.name, label: "Reproductor externo" },
    url: info.kind === "movie" ? `${provider.origin}${provider.movie}/${id}`
      : `${provider.origin}${provider.tv}/${id}/${season}/${episode}`,
    iframeEligible: true,
    // Resolver el stream del proveedor y montarlo en el reproductor propio.
    resolveClean: true,
  }));
}

// embed69 (audio latino, castellano o subtitulado) se busca por IMDb:
// /f/tt1234567 para películas y /f/tt1234567-1x01 para episodios. Va con el
// sandbox normal (sin ventanas emergentes); su página trae publicidad propia.
export function buildEmbed69Url(info, imdbId) {
  if (typeof imdbId !== "string" || !/^tt\d{6,10}$/.test(imdbId)) return null;
  if (info?.kind === "movie") return `https://embed69.org/f/${imdbId}`;
  const season = Number(info?.season);
  const episode = Number(info?.episode);
  if (info?.kind !== "episode" || !Number.isSafeInteger(season) || season < 0
    || !Number.isSafeInteger(episode) || episode <= 0) return null;
  return `https://embed69.org/f/${imdbId}-${season}x${String(episode).padStart(2, "0")}`;
}

export function mergeProviderCandidates(...groups) {
  const seen = new Set();
  return groups.flat().filter(candidate => {
    if (!candidate?.url || seen.has(candidate.url)) return false;
    seen.add(candidate.url);
    return true;
  });
}
