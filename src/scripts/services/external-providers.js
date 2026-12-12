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

// uqload (src "uqload:<código>"): con sandbox muestra un muro y no reproduce.
// Decisión del dueño del sitio (dic. 2026): sin sandbox, como Vimeos, solo
// en la ruta del reproductor; trae la publicidad de uqload.
const UQLOAD_PLAYER = /^\/embed-[a-z0-9]{8,16}\.html$/;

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
    if (url.origin === "https://uqload.vc" && !url.username && !url.password && !url.search
      && UQLOAD_PLAYER.test(url.pathname)) return null;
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

export function buildProviderCandidates(info) {
  if (!info || !["movie", "episode"].includes(info.kind)) return [];
  const id = Number(info.tmdbId);
  if (!Number.isSafeInteger(id) || id <= 0) return [];
  const season = Number(info.season);
  const episode = Number(info.episode);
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
