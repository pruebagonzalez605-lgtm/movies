import { cinehaxPath, discoverCinehax } from "./cinehax.js";
import { handleCommunity } from "./community.js";
const RELEASE_PATH_MARKER = "/releases/download/";
const FORWARDED_REQUEST_HEADERS = [
  "range",
  "if-range",
  "if-none-match",
  "if-modified-since",
];

/** Dominios de embeds de los que se puede extraer un m3u8 limpio. */
const EMBED_HOSTS = new Set([
  "player.videasy.to",
  "vidsrc.to",
  "vidsrc.sh",
  "www.vidsrc.link",
  "play.cinehax.com",
  "api.moviemaster.lat",
  "unlimplay.com",
  "videoapi.la",
  "tukiplay.com",
  "facilitoplay.com",
  "vimeos.net",
  "www.vimeos.net",
  "goodstream.one",
  "www.goodstream.one",
  "hlswish.com",
  "www.hlswish.com",
  "vimeus.com",
  "www.vimeus.com",
  // Agregado: MovieDays a veces devuelve embeds servidos directo en su
  // propio dominio (moviedays.top/<codigo>) en vez de un mirror conocido
  // (vimeus/goodstream/hlswish). Sin esto, resolve-stream los rechazaba
  // con 400 "forbidden_embed_host" y el reproductor terminaba mostrando
  // el iframe crudo del proveedor (con su propio muro anti-adblock).
  // extractCleanStreamFromHtml es generico (busca m3u8 vía jwplayer /
  // Dean Edwards packer), asi que si la pagina de moviedays.top expone el
  // mismo patron, esto alcanza para extraer el stream limpio. Si no,
  // resolve-stream simplemente devuelve 404 y cae al iframe igual que
  // antes (no rompe nada, solo agrega una oportunidad de exito).
  "moviedays.top",
  "www.moviedays.top",
]);

/**
 * CDNs de video permitidos para /proxy-hls (anti open-proxy).
 * Incluye hosts vistos en embeds Vimeos / GoodStream / HLSWish.
 */
export function isAllowedHlsHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h) return false;

  // Dominios base y cualquier subdominio (s12.vimeos.net, p2.vimeos.zip, etc.)
  const baseDomains = [
    "vimeos.net",
    "vimeos.zip",
    "goodstream.one",
    "hlswish.com",
    "vimeus.com",
    "lamovie.link",
    "ggpick.com",
    // Agregado junto con moviedays.top en EMBED_HOSTS: si el HTML de
    // moviedays.top expone un m3u8 servido desde su propio dominio (no un
    // mirror vimeos/goodstream/hlswish), el CDN tambien tiene que estar
    // permitido aca o /proxy-hls lo va a rechazar con forbidden_hls_host
    // aunque resolve-stream si haya logrado extraer la URL.
    // IMPORTANTE: verificar en las DevTools (pestaña Network, filtrando
    // .m3u8) cual es el hostname real del CDN que usa moviedays.top y
    // reemplazar/ajustar esta entrada si no coincide.
    "moviedays.top",
  ];
  // Solo dominio exacto o subdominio real. No usar includes(): aceptaria
  // hosts ajenos como "vimeos.atacante.com" y el Worker quedaria como
  // proxy abierto.
  return baseDomains.some((d) => h === d || h.endsWith("." + d));
}

/**
 * CDNs que bloquean IPs de datacenter (Cloudflare Workers).
 * Evita reintentos de mirrors y cabeceras tras un 403. La renovación de una
 * firma caducada se intenta una sola vez más adelante.
 */
function isCdnIpBlockedHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h) return false;
  return (
    h.includes("vimeos") ||
    h.includes("goodstream") ||
    h.includes("hlswish")
  );
}

const STREAM_AD_HINT =
  /preroll|midroll|postroll|aviator|\bad\b|(?<![a-z])ads?[._/-]|advert|publicidad|promo|vast|ima|betwinner|anuncio/i;

/**
 * Streams "señuelo" (honeypot) que algunos proveedores gratuitos dejan
 * embebidos a proposito en el HTML para que scrapers/extractores agarren
 * ese m3u8 en vez del stream real. "test-streams.mux.dev/x36xhzz" es el
 * caso mas comun: es el video de demo publico "Big Buck Bunny" que traen
 * de fabrica casi todos los ejemplos de hls.js/video.js, asi que si
 * aparece en la pagina de un embed NO es el contenido real. Se descarta
 * por hostname (no por keyword) porque no contiene ninguna palabra
 * relacionada a publicidad que matchee STREAM_AD_HINT.
 */
const DECOY_STREAM_HOSTS = new Set([
  "test-streams.mux.dev",
]);

function isDecoyStreamUrl(url) {
  try {
    return DECOY_STREAM_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * fetch() con limite de tiempo para la fase de conexion/cabeceras.
 *
 * El limite solo cubre "hasta que llegan las cabeceras": fetch() en Workers
 * resuelve la promesa apenas el upstream responde el status/headers, antes
 * de leer el body, asi que el timer se cancela ahi y NO corta streams
 * largos (el video o el m3u8 siguen bajando despues sin limite). Antes,
 * cualquier upstream que se colgara (GitHub, un CDN de un embed muerto)
 * dejaba la request del worker esperando indefinidamente, y con eso la
 * pantalla de "Cargando..." del reproductor tambien quedaba trabada sin
 * que el cliente pudiera saber que reintentar.
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function corsHeaders(request, env) {
  const requestOrigin = request.headers.get("Origin");
  const configuredOrigins = env.ALLOWED_SITE_ORIGIN || "https://colevana.com,http://127.0.0.1:5501,http://localhost:5501,http://127.0.0.1:5500,http://localhost:5500";
  const allowedOrigins = configuredOrigins.split(",").map((value) => value.trim()).filter(Boolean);
  // No devolver el primer origen configurado si no coincide con el llamador:
  // puede ser incorrecto para CORS y abrir acceso a un sitio no autorizado.
  const headers = {
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match, If-Modified-Since",
    "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified",
    "Access-Control-Max-Age": "86400",
    "Cross-Origin-Resource-Policy": "cross-origin",
    Vary: "Origin",
  };
  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    headers["Access-Control-Allow-Origin"] = requestOrigin;
  }
  return headers;
}

function withFreshCorsHeaders(response, request, env) {
  const headers = new Headers(response.headers);
  headers.delete("Access-Control-Allow-Origin");
  for (const [name, value] of Object.entries(corsHeaders(request, env))) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(request, env, status, body) {
  const payload = typeof body === "string" ? { error: body } : body;
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders(request, env),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function validateUpstream(rawUrl, env) {
  if (!rawUrl) throw new Error("missing_url");

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("invalid_url");
  }

  if (url.protocol !== "https:"
    || url.hostname !== "github.com"
    || url.port
    || url.username
    || url.password
    || url.hash) {
    throw new Error("forbidden_url");
  }

  const segments = url.pathname.split("/").filter(Boolean);
  const owner = env.ALLOWED_GITHUB_OWNER || "pruebagonzalez605-lgtm";
  const repo = env.ALLOWED_GITHUB_REPO || "movies";
  const isReleaseAsset = segments.length >= 6
    && segments[0].toLowerCase() === owner.toLowerCase()
    && segments[1].toLowerCase() === repo.toLowerCase()
    && segments[2] === "releases"
    && segments[3] === "download"
    && url.pathname.includes(RELEASE_PATH_MARKER);

  if (!isReleaseAsset) throw new Error("forbidden_url");

  url.search = "";
  url.hash = "";
  return url;
}

export function validateEmbedUrl(rawUrl) {
  if (!rawUrl) throw new Error("missing_embed_url");
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("invalid_embed_url");
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error("forbidden_embed_url");
  }
  if (!EMBED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("forbidden_embed_host");
  }
  const publicRoutes = {
    "player.videasy.to": /^\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "vidsrc.to": /^\/embed\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "vidsrc.sh": /^\/embed\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "www.vidsrc.link": /^\/embed\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "play.cinehax.com": /^\/clean-player\/embed\/[a-zA-Z0-9_-]+\/?$/,
    "api.moviemaster.lat": /^\/e\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "unlimplay.com": /^\/f\/embed\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "videoapi.la": /^\/e\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "tukiplay.com": /^\/embed\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)\/?$/,
    "facilitoplay.com": /^\/e\/(?:movie\/[1-9]\d*|serie\/[1-9]\d*\/\d+\/\d+)\/?$/,
  };
  const route = publicRoutes[url.hostname.toLowerCase()];
  if (route && !route.test(url.pathname)) throw new Error("forbidden_embed_path");
  return url;
}

export function validateHlsUpstream(rawUrl) {
  if (!rawUrl) throw new Error("missing_hls_url");
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("invalid_hls_url");
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error("forbidden_hls_url");
  }
  if (!isAllowedHlsHost(url.hostname)) {
    throw new Error("forbidden_hls_host");
  }
  return url;
}

/** Dean Edwards / JW packer */
function unpackDeanEdwards(html) {
  const re = /eval\(function\(p,a,c,k,e,d\)\{while\(c--\)if\(k\[c\]\)p=p\.replace\(new RegExp\('\\\\b'\+c\.toString\(a\)\+'\\\\b','g'\),k\[c\]\);return p\}\('((?:\\'|[^'])*)',(\d+),(\d+),'((?:\\'|[^'])*)'\.split\('\|'\)\)\)/;
  const m = html.match(re);
  if (!m) return null;

  let p = m[1].replace(/\\'/g, "'");
  const a = Number(m[2]);
  const cTotal = Number(m[3]);
  const k = m[4].split("|");

  const digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  function toBase(n, base) {
    if (n === 0) return "0";
    let out = "";
    let x = n;
    while (x > 0) {
      out = digits[x % base] + out;
      x = Math.floor(x / base);
    }
    return out;
  }

  for (let i = cTotal - 1; i >= 0; i -= 1) {
    if (k[i]) {
      const token = toBase(i, a);
      p = p.replace(new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), k[i]);
    }
  }
  return p;
}

export function extractCleanStreamsFromHtml(html, baseUrl) {
  if (!html || typeof html !== "string") return [];
  const decode = (text) => text
    .replace(/\\u([a-f0-9]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, "/").replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'").replace(/&amp;|&#38;|&#x26;/gi, "&");
  const bags = [decode(html)];
  const unpacked = unpackDeanEdwards(html);
  if (unpacked) bags.push(decode(unpacked));
  // Codificación de URLs y atob literal, sin evaluar JavaScript del proveedor.
  for (const bag of [...bags]) {
    for (const match of bag.matchAll(/https?%3a%2f%2f[^\s"'<>]+/gi)) {
      try { bags.push(decode(decodeURIComponent(match[0]))); } catch { /* URL incompleta */ }
    }
    for (const match of bag.matchAll(/\batob\(\s*["']([A-Za-z0-9+/=]{8,20000})["']\s*\)/g)) {
      try { bags.push(decode(atob(match[1]))); } catch { /* Base64 inválido */ }
    }
  }
  const unique = new Set();
  const add = (value) => {
    try {
      if (/^https?%3a/i.test(value)) value = decodeURIComponent(value);
      value = decode(value);
      if (value.includes("\\")) return;
      const url = new URL(value.replace(/[,;]+$/, ""), baseUrl);
      if (url.protocol !== "https:" || url.username || url.password) return;
      if (!/\.(?:m3u8|mp4|webm)$/i.test(url.pathname)) return;
      // "stream.m3u8?url=" + variable: plantilla de JS a medio armar, no un stream.
      if (/[?&][^=&]+=$/.test(url.href)) return;
      if (STREAM_AD_HINT.test(url.href) || isDecoyStreamUrl(url.href)) return;
      unique.add(url.href);
    } catch { /* Recurso no válido */ }
  };
  for (const bag of bags) {
    for (const match of bag.matchAll(/https:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4|webm)(?:\?[^\s"'<>\\]*)?/gi)) add(match[0]);
    // HTML5 video/source, JSON de fuentes y configuración JWPlayer/Video.js.
    for (const match of bag.matchAll(/(?:["']?(?:file|src|url|hls|playlist)["']?\s*[:=]\s*)["']([^"']+)["']/gi)) add(match[1]);
  }
  return [...unique].sort((a, b) => {
    const score = (url) => (/master\.m3u8/i.test(url) ? 4 : 0) + (/urlset/i.test(url) ? 2 : 0) + (/\.m3u8/i.test(url) ? 1 : 0);
    return score(b) - score(a);
  }).slice(0, 24);
}

export function extractCleanStreamFromHtml(html) {
  return extractCleanStreamsFromHtml(html)[0] || null;
}

/** CineLink publica la configuración MP4 en una petición JSON separada. */
async function resolveMovieDaysMp4(embedUrl, html) {
  if (!["moviedays.top", "www.moviedays.top"].includes(embedUrl.hostname)) return null;
  const configId = /\b(?:const|let|var)\s+configId\s*=\s*["']([a-f0-9]{16,64})["']/i.exec(html)?.[1];
  if (!configId) return null;

  const configUrl = new URL("/get_video_config.php", embedUrl.origin);
  configUrl.searchParams.set("id", configId);
  try {
    const response = await fetchWithTimeout(configUrl.href, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Referer: embedUrl.href,
      },
    }, 6000);
    if (!response.ok) return null;
    const config = await response.json();
    for (const source of Array.isArray(config?.sources) ? config.sources : []) {
      if (typeof source?.file !== "string") continue;
      let url;
      try { url = new URL(source.file); } catch { continue; }
      if (url.protocol !== "https:" || url.username || url.password) continue;
      if (!/\.mp4$/i.test(url.pathname)) continue;
      return url.href;
    }
  } catch {
    // El proveedor cambió su configuración o no está disponible.
  }
  return null;
}

function sanitizeFilename(value) {
  if (!value) return "";
  return String(value)
    .replace(/["\r\n]/g, "")
    .replace(/[\\/]/g, "-")
    .slice(0, 200);
}

function buildUpstreamHeaders(request) {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set(
    "User-Agent",
    request.headers.get("User-Agent")
      || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  );
  return headers;
}

function buildVideoResponseHeaders(upstreamResponse, request, env, upstreamUrl) {
  const headers = new Headers(upstreamResponse.headers);
  const requestUrl = new URL(request.url);
  const wantsDownload = requestUrl.searchParams.get("download") === "1";
  const requestedFilename = sanitizeFilename(requestUrl.searchParams.get("filename"));
  const fallbackFilename = decodeURIComponent(upstreamUrl.pathname.split("/").pop() || "video.mp4")
    .replace(/["\r\n]/g, "");
  const filename = requestedFilename || fallbackFilename;

  headers.set("Content-Type", "video/mp4");
  headers.set("Content-Disposition", `${wantsDownload ? "attachment" : "inline"}; filename="${filename}"`);
  headers.set("Accept-Ranges", upstreamResponse.headers.get("Accept-Ranges") || "bytes");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.delete("Set-Cookie");

  for (const [name, value] of Object.entries(corsHeaders(request, env))) {
    headers.set(name, value);
  }
  return headers;
}

/**
 * Quita del manifiesto HLS los tramos de publicidad insertados del lado del
 * servidor (SSAI / SCTE-35), ademas del filtro que ya existia en
 * extractCleanStreamFromHtml (que solo decidia QUE m3u8 elegir dentro del
 * HTML del embed, pero no tocaba el contenido del m3u8 ya elegido).
 *
 * Es muy comun que un manifiesto "limpio" en apariencia tenga, en medio del
 * contenido real, un bloque de 2-4 segmentos de otro CDN (el anuncio) entre
 * dos marcas de discontinuidad. Antes esos segmentos pasaban de largo hasta
 * el reproductor.
 *
 * Estrategia (conservadora: ante la duda, se deja el segmento):
 *   1. Todo lo delimitado por #EXT-X-CUE-OUT ... #EXT-X-CUE-IN, o por un
 *      #EXT-X-DATERANGE cuyo CLASS mencione publicidad, se descarta entero:
 *      es la señal explicita del proveedor de "esto es un corte".
 *   2. Cualquier segmento individual cuya URL matchee STREAM_AD_HINT se
 *      descarta igual, para los proveedores que no marcan el corte.
 */
export function stripAdSegmentsFromPlaylist(manifestText, baseUrl) {
  const AD_DATERANGE_CLASS = /CLASS="[^"]*ad[^"]*"/i;
  const lines = manifestText.split("\n");
  const out = [];
  let removedCount = 0;
  let inAdBreak = false;
  let pendingExtinf = null;

  for (const line of lines) {
    const trimmed = line.trim();

    if (/^#EXT-X-CUE-OUT/i.test(trimmed)
      || (/^#EXT-X-DATERANGE/i.test(trimmed) && AD_DATERANGE_CLASS.test(trimmed))) {
      inAdBreak = true;
      pendingExtinf = null;
      continue;
    }
    if (/^#EXT-X-CUE-IN/i.test(trimmed)) {
      inAdBreak = false;
      continue;
    }
    if (inAdBreak) {
      if (trimmed && !trimmed.startsWith("#")) removedCount += 1;
      continue;
    }

    if (/^#EXTINF/i.test(trimmed)) {
      pendingExtinf = line;
      continue;
    }

    if (trimmed && !trimmed.startsWith("#")) {
      let target = trimmed;
      try {
        target = new URL(trimmed, baseUrl).href;
      } catch {
        // URL relativa rara; se evalua tal cual vino.
      }
      if (STREAM_AD_HINT.test(target)) {
        removedCount += 1;
        pendingExtinf = null;
        continue;
      }
      if (pendingExtinf) out.push(pendingExtinf);
      pendingExtinf = null;
      out.push(line);
      continue;
    }

    out.push(line);
  }

  return { text: out.join("\n"), removedCount };
}

/** Reescribe URLs absolutas/relativas de un manifiesto HLS para pasar por /proxy-hls */
function rewriteM3u8(manifestText, manifestUrl, proxyBase) {
  const base = new URL(manifestUrl);
  return manifestText.split("\n").map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      // URI="..." en EXT-X-MEDIA / KEY / etc.
      return line.replace(/URI="([^"]+)"/gi, (_, uri) => {
        try {
          const abs = new URL(uri, base).href;
          return `URI="${proxyBase}/proxy-hls?url=${encodeURIComponent(abs)}"`;
        } catch {
          return `URI="${uri}"`;
        }
      });
    }
    try {
      const abs = new URL(trimmed, base).href;
      return `${proxyBase}/proxy-hls?url=${encodeURIComponent(abs)}`;
    } catch {
      return line;
    }
  }).join("\n");
}

async function fetchAllowedEmbed(embedUrl, headers, timeoutMs) {
  let target = embedUrl;
  for (let hop = 0; hop < 3; hop++) {
    const response = await fetchWithTimeout(target.href, { redirect: "manual", headers }, timeoutMs);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("Location");
    if (!location) throw Error("missing_embed_redirect");
    // Follow only another public player route, never an ad or arbitrary URL.
    target = validateEmbedUrl(new URL(location, target).href);
  }
  throw Error("too_many_embed_redirects");
}

async function handleResolveStream(request, env, requestUrl, ctx) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (request.method !== "GET") {
    return jsonResponse(request, env, 405, "method_not_allowed");
  }

  let embedUrl;
  try {
    embedUrl = validateEmbedUrl(requestUrl.searchParams.get("url"));
  } catch (error) {
    return jsonResponse(request, env, 400, error.message);
  }

  // Cachea el resultado (5 min) por URL de embed: resolverlo implica bajar
  // el HTML entero de la pagina del proveedor y correrle una regex encima,
  // que es la parte mas lenta de todo el arranque del reproductor. Si dos
  // personas (o la misma, al reintentar) piden el mismo embed poco despues,
  // la segunda vez responde de una y el "Cargando..." dura una fraccion.
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache ? new Request(requestUrl.toString(), { method: "GET" }) : null;
  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) return withFreshCorsHeaders(cached, request, env);
  }

  let html;
  try {
    const upstream = await fetchAllowedEmbed(embedUrl, {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        Referer: `https://${embedUrl.hostname}/`,
    }, 7000);
    if (!upstream.ok) {
      return jsonResponse(request, env, 502, `embed_fetch_failed_${upstream.status}`);
    }
    html = await upstream.text();
  } catch (error) {
    const reason = error?.name === "AbortError" ? "embed_fetch_timeout" : "embed_fetch_unavailable";
    return jsonResponse(request, env, 502, reason);
  }

  const streams = extractCleanStreamsFromHtml(html, embedUrl.href);
  if (!streams.length) {
    const mp4 = await resolveMovieDaysMp4(embedUrl, html);
    if (mp4) streams.push(mp4);
  }
  // Algunos proveedores alojan el reproductor en un iframe interno.
  // Una sola capa, hasta tres URLs y siempre la lista de dominios permitidos.
  if (!streams.length) {
    const nested = new Set();
    for (const match of html.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      try {
        const child = validateEmbedUrl(new URL(match[1].replace(/&amp;/g, "&"), embedUrl).href);
        if (child.href !== embedUrl.href) nested.add(child.href);
      } catch { /* Ignorar iframes publicitarios o hosts no autorizados */ }
    }
    const results = await Promise.allSettled([...nested].slice(0, 3).map(async (url) => {
      const response = await fetchAllowedEmbed(new URL(url), { Referer: embedUrl.href }, 5000);
      if (!response.ok) return [];
      const childHtml = await response.text();
      const found = extractCleanStreamsFromHtml(childHtml, url);
      if (!found.length) {
        const mp4 = await resolveMovieDaysMp4(new URL(url), childHtml);
        if (mp4) found.push(mp4);
      }
      return found;
    }));
    for (const result of results) if (result.status === "fulfilled") streams.push(...result.value);
  }
  const stream = streams[0];
  if (!stream) {
    return jsonResponse(request, env, 404, "stream_not_found");
  }

  // HLS usa el proxy de manifiestos; el MP4 público se sirve desde su CDN.
  const proxyBase = new URL(request.url).origin;
  const proxied = /\.m3u8(?:\?|$)/i.test(stream)
    ? `${proxyBase}/proxy-hls?url=${encodeURIComponent(stream)}&embed=${encodeURIComponent(embedUrl.href)}`
    : null;

  const response = jsonResponse(request, env, 200, {
    stream,
    streams: [...new Set(streams)],
    proxied,
    embed: embedUrl.href,
  });

  if (cache && cacheKey) {
    const toCache = response.clone();
    toCache.headers.set("Cache-Control", "public, max-age=300");
    const putPromise = cache.put(cacheKey, toCache);
    if (ctx?.waitUntil) ctx.waitUntil(putPromise);
    else await putPromise.catch(() => {});
  }

  return response;
}

/**
 * Proxea la pagina de listado de un proveedor externo (ej. vimeus.com
 * /e/movie?tmdb=...) para que el navegador del usuario pueda leerla.
 *
 * El fetch original se hacia desde player-page.js directo al dominio del
 * proveedor (fetch(url) contra https://vimeus.com/...) y era bloqueado por
 * CORS: esos proveedores no envian "Access-Control-Allow-Origin" para
 * https://colevana.com, asi que el navegador descarta la respuesta antes de
 * que el JS pueda leerla (esto no falla en Cloudflare Workers porque un
 * fetch server-to-server no aplica CORS). Esta ruta hace ese fetch del lado
 * del Worker y devuelve el HTML tal cual, con los headers CORS del sitio.
 */
// Cuanto tiempo se recuerda un fallo de listing (timeout/522/etc.) para no
// volver a intentar el fetch real contra vimeus.com en ese lapso. Corto a
// proposito: si el proveedor se recupera, no queremos seguir sirviendo el
// fallback mas tiempo del necesario.
const DOWN_CACHE_TTL_SECONDS = 90;

/**
 * Guarda la respuesta 502 en el cache negativo (por DOWN_CACHE_TTL_SECONDS)
 * y la devuelve. Si el cache no esta disponible en este entorno, simplemente
 * devuelve la respuesta sin cachear.
 */
async function cacheDownAndReturn(cache, downCacheKey, ctx, request, env, status, reason) {
  const response = jsonResponse(request, env, status, reason);
  if (cache && downCacheKey) {
    const toCache = response.clone();
    toCache.headers.set("Cache-Control", `public, max-age=${DOWN_CACHE_TTL_SECONDS}`);
    const putPromise = cache.put(downCacheKey, toCache);
    if (ctx?.waitUntil) ctx.waitUntil(putPromise);
    else await putPromise.catch(() => {});
  }
  return response;
}

async function handleListing(request, env, requestUrl, ctx) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (request.method !== "GET") {
    return jsonResponse(request, env, 405, "method_not_allowed");
  }

  let listingUrl;
  try {
    listingUrl = validateEmbedUrl(requestUrl.searchParams.get("url"));
  } catch (error) {
    return jsonResponse(request, env, 400, error.message);
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache ? new Request(requestUrl.toString(), { method: "GET" }) : null;
  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) return withFreshCorsHeaders(cached, request, env);
  }

  // Cache negativo: cuando confirmamos (con logging real, ver wrangler tail)
  // que un 522 de Cloudflare para este listingUrl puntual tarda ~20s en
  // manifestarse del lado de vimeus.com, no tiene sentido que cada usuario
  // que pida el mismo contenido en los minutos siguientes vuelva a pagar
  // ese timeout completo. Se guarda un 502 "cacheado" por poco tiempo
  // (DOWN_CACHE_TTL_SECONDS) para que, mientras el origen siga caido, el
  // fallback a MovieDays se dispare casi al instante para todos.
  const downCacheKey = cache
    ? new Request(`${requestUrl.origin}${requestUrl.pathname}?down-marker=${encodeURIComponent(listingUrl.href)}`, { method: "GET" })
    : null;
  if (cache && downCacheKey) {
    const cachedDown = await cache.match(downCacheKey);
    if (cachedDown) {
      console.log(`[listing] short-circuit: recent known failure for ${listingUrl.href}, skipping fetch`);
      return withFreshCorsHeaders(cachedDown, request, env);
    }
  }

  let html;
  try {
    // Antes se hacian 2 intentos de 4.5s asumiendo que un 522 podia ser un
    // blip corto que se recupera solo. Confirmado con logging real (ver
    // conversacion / wrangler tail) que un 522 real de vimeus.com tarda
    // ~20s en manifestarse incluso desde curl limpio fuera del Worker: un
    // segundo intento de 4.5s nunca alcanza a ver la recuperacion y solo
    // duplica la espera del usuario para el mismo resultado. Se deja un
    // solo intento con un timeout algo mas corto; el cache negativo de
    // arriba es lo que realmente evita repetir la espera en pedidos
    // posteriores mientras el origen siga caido.
    const attemptHeaders = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
      Referer: `https://${listingUrl.hostname}/`,
    };

    let upstream;
    let lastError;
    for (let attempt = 0; attempt < 1; attempt += 1) {
      const startedAt = Date.now();
      try {
        // eslint-disable-next-line no-await-in-loop
        upstream = await fetchWithTimeout(listingUrl.href, {
          method: "GET",
          redirect: "follow",
          headers: attemptHeaders,
        }, 3500);
        console.log(
          `[listing] attempt=${attempt} url=${listingUrl.href} status=${upstream.status} ` +
          `statusText=${upstream.statusText} tookMs=${Date.now() - startedAt} ` +
          `cf-ray=${upstream.headers.get("cf-ray") || "n/a"} ` +
          `server=${upstream.headers.get("server") || "n/a"}`
        );
        // Los 520-529 son errores de borde de Cloudflare (origen caido,
        // timeout de conexion, etc.). Ya no se reintenta en el momento
        // (ver comentario arriba: no ayuda contra un 522 real de ~20s),
        // pero se marcan igual como fallo para activar el cache negativo.
        if (upstream.ok || upstream.status < 520 || upstream.status > 529) {
          lastError = null;
          break;
        }
        // Antes de reintentar / dar por vencido, logueamos los primeros
        // bytes del body: en 520-529 casi siempre es la pagina de error de
        // Cloudflare, pero un 403/404 disfrazado de "not ok" en el rango
        // (no deberia pasar) o un body con texto util (ban, captcha, etc.)
        // conviene verlo antes de descartarlo.
        try {
          const bodyPreview = await upstream.clone().text();
          console.log(`[listing] attempt=${attempt} body_preview=${bodyPreview.slice(0, 300).replace(/\s+/g, " ")}`);
        } catch (previewError) {
          console.log(`[listing] attempt=${attempt} body_preview_failed=${previewError?.message || previewError}`);
        }
        lastError = new Error(`upstream_${upstream.status}`);
      } catch (error) {
        console.log(
          `[listing] attempt=${attempt} url=${listingUrl.href} threw ` +
          `name=${error?.name || "unknown"} message=${error?.message || error} tookMs=${Date.now() - startedAt}`
        );
        lastError = error;
      }
    }
    if (lastError) {
      if (upstream && !upstream.ok) {
        console.log(`[listing] giving up: final_status=${upstream.status} reason=listing_fetch_failed_${upstream.status}`);
        return await cacheDownAndReturn(cache, downCacheKey, ctx, request, env, 502, `listing_fetch_failed_${upstream.status}`);
      }
      console.log(`[listing] giving up: no_response reason=${lastError?.name || "unknown"}:${lastError?.message || lastError}`);
      throw lastError;
    }

    if (!upstream.ok) {
      try {
        const bodyPreview = await upstream.clone().text();
        console.log(`[listing] non-retry non-ok status=${upstream.status} body_preview=${bodyPreview.slice(0, 300).replace(/\s+/g, " ")}`);
      } catch (previewError) {
        console.log(`[listing] non-retry non-ok status=${upstream.status} body_preview_failed=${previewError?.message || previewError}`);
      }
      return await cacheDownAndReturn(cache, downCacheKey, ctx, request, env, 502, `listing_fetch_failed_${upstream.status}`);
    }
    html = await upstream.text();
    console.log(`[listing] success status=${upstream.status} htmlLength=${html.length}`);
  } catch (error) {
    const reason = error?.name === "AbortError" ? "listing_fetch_timeout" : "listing_fetch_unavailable";
    console.log(`[listing] outer catch name=${error?.name || "unknown"} message=${error?.message || error} reason=${reason}`);
    return await cacheDownAndReturn(cache, downCacheKey, ctx, request, env, 502, reason);
  }

  const response = new Response(html, {
    status: 200,
    headers: {
      ...corsHeaders(request, env),
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });

  if (cache && cacheKey) {
    const toCache = response.clone();
    toCache.headers.set("Cache-Control", "public, max-age=120");
    const putPromise = cache.put(cacheKey, toCache);
    if (ctx?.waitUntil) ctx.waitUntil(putPromise);
    else await putPromise.catch(() => {});
  }

  return response;
}

const MOVIEDAYS_BASE = "https://moviedays.lat";
const MOVIEDAYS_ALLOWED_TYPES = new Set(["movie", "serie", "anime"]);

/**
 * Plan B cuando vimeus.com no responde o no trae fuentes: MovieDays expone
 * el mismo tipo de embeds (Vimeus/GoodStream/etc.) detras de una API key
 * privada. La key vive solo como secret del Worker (env.MOVIEDAYS_API_KEY)
 * y nunca se expone al cliente: el sitio le pide a este endpoint por
 * tmdb/type/se/ep, el Worker arma la llamada a
 * moviedays.lat/api/share.php con la key y devuelve unicamente la lista de
 * embeds ya lista para que player-page.js la use como candidatos.
 *
 * MovieDays ya cachea 48h la misma respuesta para todos los usuarios de un
 * mismo contenido, asi que el Worker tambien cachea agresivamente (ver
 * cache.put abajo) para no gastar cuota de la API en pedidos repetidos.
 */
async function handleMovieDaysFallback(request, env, requestUrl, ctx) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (request.method !== "GET") {
    return jsonResponse(request, env, 405, "method_not_allowed");
  }

  const apiKey = env.MOVIEDAYS_API_KEY;
  if (!apiKey) {
    return jsonResponse(request, env, 500, "moviedays_not_configured");
  }

  const tmdb = requestUrl.searchParams.get("tmdb");
  const type = requestUrl.searchParams.get("type");
  const se = requestUrl.searchParams.get("se");
  const ep = requestUrl.searchParams.get("ep");

  if (!tmdb || !/^\d+$/.test(tmdb)) {
    return jsonResponse(request, env, 400, "missing_or_invalid_tmdb");
  }
  if (!MOVIEDAYS_ALLOWED_TYPES.has(type)) {
    return jsonResponse(request, env, 400, "missing_or_invalid_type");
  }
  if (type !== "movie" && (!se || !ep || !/^\d+$/.test(se) || !/^\d+$/.test(ep))) {
    return jsonResponse(request, env, 400, "missing_se_or_ep");
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache ? new Request(requestUrl.toString(), { method: "GET" }) : null;
  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) return withFreshCorsHeaders(cached, request, env);
  }

  const upstreamUrl = new URL(`${MOVIEDAYS_BASE}/api/share.php`);
  upstreamUrl.searchParams.set("key", apiKey);
  upstreamUrl.searchParams.set("tmdb", tmdb);
  upstreamUrl.searchParams.set("type", type);
  if (type !== "movie") {
    upstreamUrl.searchParams.set("se", se);
    upstreamUrl.searchParams.set("ep", ep);
  }

  let data;
  try {
    // MovieDays puede tardar bastante en la primera consulta de un titulo
    // (vimos hasta ~12.5s sin cache en su propia documentacion); las
    // siguientes, ya cacheadas de su lado, son casi instantaneas. Por eso
    // se usa un solo intento con margen generoso en vez del patron de 2
    // intentos cortos de /listing: reintentar duplicaria la espera sin
    // ganar nada ante una consulta que simplemente es lenta, no caida.
    const upstream = await fetchWithTimeout(upstreamUrl.href, { method: "GET" }, 15000);
    if (!upstream.ok) {
      return jsonResponse(request, env, 502, `moviedays_fetch_failed_${upstream.status}`);
    }
    data = await upstream.json();
  } catch (error) {
    const reason = error?.name === "AbortError" ? "moviedays_fetch_timeout" : "moviedays_fetch_unavailable";
    return jsonResponse(request, env, 502, reason);
  }

  if (!data || data.success !== true) {
    return jsonResponse(request, env, 502, "moviedays_no_result");
  }

  const embeds = Array.isArray(data.embeds)
    ? data.embeds
        .filter((item) => item && typeof item.embed_url === "string" && /^https:\/\//i.test(item.embed_url))
        .map((item) => ({
          name: typeof item.name === "string" ? item.name : null,
          lang: typeof item.lang === "string" ? item.lang : null,
          quality: typeof item.quality === "string" ? item.quality : null,
          embed_url: item.embed_url,
        }))
    : [];

  const response = jsonResponse(request, env, 200, {
    success: true,
    tmdb_id: data.tmdb_id ?? Number(tmdb),
    type,
    title: typeof data.title === "string" ? data.title : null,
    embeds,
  });

  if (cache && cacheKey && embeds.length) {
    const toCache = response.clone();
    toCache.headers.set("Cache-Control", "public, max-age=3600");
    const putPromise = cache.put(cacheKey, toCache);
    if (ctx?.waitUntil) ctx.waitUntil(putPromise);
    else await putPromise.catch(() => {});
  }

  return response;
}

/**
 * Variantes de una misma URL de m3u8 que suelen resolver al mismo contenido
 * (mismo host con "srv=" distinto, o las variantes de calidad "_h"/"_n" del
 * patron ".../CODE_,n,h,.urlset/master.m3u8"). Se prueban todas antes de
 * darse por vencido: cual anda depende del CDN especifico y cambia de un
 * link firmado a otro.
 */
function buildMirrorCandidates(url) {
  const candidates = [url.href];
  try {
    const srv = url.searchParams.get("srv");
    if (srv) {
      const a = new URL(url.href);
      a.hostname = `${srv}.vimeos.net`;
      candidates.push(a.href);
    }
    const um = url.pathname.match(
      /^(.*\/)([A-Za-z0-9]+)_,([^/]+),\.(urlset)\/master\.m3u8$/i,
    );
    if (um) {
      const [, root, code, quals] = um;
      for (const q of quals.split(",").filter(Boolean).slice(0, 2)) {
        const a = new URL(url.href);
        a.pathname = `${root}${code}_${q}/master.m3u8`;
        candidates.push(a.href);
        if (srv) {
          const b = new URL(a.href);
          b.hostname = `${srv}.vimeos.net`;
          candidates.push(b.href);
        }
      }
    }
  } catch (_) {
    // Si el patron no matchea, se prueba solo la URL tal cual vino.
  }
  return candidates;
}

/**
 * Prueba cada combinacion de headers contra cada URL candidata, en orden,
 * hasta que una responda ok. Devuelve la respuesta y la URL que funciono, o
 * null si ninguna sirvio (se queda con el ultimo intento "no 404" para
 * poder reportar el motivo real, tipico un 403 del CDN).
 *
 * Si el CDN es de la familia vimeos/goodstream/hlswish y responde 403,
 * corta de inmediato: esos hosts bloquean IPs de datacenter y más
 * intentos solo alargan el "Cargando..." del player.
 */
async function attemptPlaylistFetch(candidateUrls, headerBuilders, method, timeoutMs = 7000) {
  let best = null;
  for (const buildHeaders of headerBuilders) {
    const headers = buildHeaders();
    for (const tryUrl of candidateUrls) {
      try {
        const res = await fetchWithTimeout(tryUrl, { method, headers, redirect: "follow" }, timeoutMs);
        if (res.ok) return { response: res, usedUrl: tryUrl };

        if (!best || res.status !== 404) best = { response: res, usedUrl: tryUrl };

        // Primer 403 de CDN anti-datacenter → definitivo, no seguir
        if (res.status === 403) {
          try {
            if (isCdnIpBlockedHost(new URL(tryUrl).hostname)) {
              console.log(
                "[proxy-hls] still 403 (cdn blocks datacenter IP)",
                tryUrl,
              );
              return best;
            }
          } catch (_) {
            // URL malformada rara; seguir con el resto de candidatos
          }
        }
      } catch (_) {
        // Timeout u otro error de red: se sigue con el siguiente candidato.
      }
    }
  }
  return best;
}

async function handleProxyHls(request, env, requestUrl) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(request, env, 405, "method_not_allowed");
  }

  let upstreamUrl;
  try {
    upstreamUrl = validateHlsUpstream(requestUrl.searchParams.get("url"));
  } catch (error) {
    return jsonResponse(request, env, 400, error.message);
  }

  const UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

  let embedReferer = "https://vimeos.net/";
  let embedOrigin = "https://vimeos.net";
  let cookieHeader = "";
  const embedParam = requestUrl.searchParams.get("embed");

  if (embedParam) {
    try {
      const embedUrl = validateEmbedUrl(embedParam);
      embedReferer = embedUrl.href;
      embedOrigin = embedUrl.origin;

      // 1ª visita al embed (cookies de sesión)
      const embedRes = await fetchWithTimeout(embedUrl.href, {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          "Upgrade-Insecure-Requests": "1",
        },
      }, 6000);

      const setCookies =
        typeof embedRes.headers.getSetCookie === "function"
          ? embedRes.headers.getSetCookie()
          : [];
      if (setCookies.length) {
        cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
      } else {
        const sc = embedRes.headers.get("set-cookie");
        if (sc) {
          cookieHeader = sc
            .split(/,(?=[^;]+?=)/)
            .map((p) => p.split(";")[0].trim())
            .filter(Boolean)
            .join("; ");
        }
      }
      try {
        await embedRes.arrayBuffer();
      } catch (_) {}
    } catch (_) {
      // seguir sin cookies
    }
  } else {
    const host = upstreamUrl.hostname.toLowerCase();
    if (host.includes("goodstream")) {
      embedReferer = "https://goodstream.one/";
      embedOrigin = "https://goodstream.one";
    } else if (host.includes("hlswish")) {
      embedReferer = "https://hlswish.com/";
      embedOrigin = "https://hlswish.com";
    }
  }

  const isM3u8 = upstreamUrl.pathname.includes(".m3u8");

  // Varias combinaciones de headers (orden: más “navegador real” primero)
  const headerAttempts = [
    // A) Navegador completo con Origin + cookies
    () => {
      const h = new Headers();
      h.set("User-Agent", UA);
      h.set("Accept", isM3u8
        ? "application/vnd.apple.mpegurl,application/x-mpegURL,application/octet-stream,*/*;q=0.8"
        : "*/*");
      h.set("Accept-Language", "es-ES,es;q=0.9,en;q=0.8");
      h.set("Referer", embedReferer);
      h.set("Origin", embedOrigin);
      h.set("Sec-Fetch-Dest", isM3u8 ? "empty" : "video");
      h.set("Sec-Fetch-Mode", "cors");
      h.set("Sec-Fetch-Site", "cross-site");
      if (cookieHeader) h.set("Cookie", cookieHeader);
      return h;
    },
    // B) Sin Origin (algunos CDN 403 si viene Origin)
    () => {
      const h = new Headers();
      h.set("User-Agent", UA);
      h.set("Accept", isM3u8
        ? "application/vnd.apple.mpegurl,application/x-mpegURL,*/*;q=0.8"
        : "*/*");
      h.set("Accept-Language", "es-ES,es;q=0.9,en;q=0.8");
      h.set("Referer", embedReferer);
      if (cookieHeader) h.set("Cookie", cookieHeader);
      return h;
    },
    // C) Solo Referer del origen (sin path del embed)
    () => {
      const h = new Headers();
      h.set("User-Agent", UA);
      h.set("Accept", "*/*");
      h.set("Referer", embedOrigin + "/");
      if (cookieHeader) h.set("Cookie", cookieHeader);
      return h;
    },
    // D) Mínimo (último recurso)
    () => {
      const h = new Headers();
      h.set("User-Agent", UA);
      h.set("Accept", "*/*");
      h.set("Referer", embedReferer);
      return h;
    },
  ];

  // Mirrors de URL (host + variantes _h / _n)
  const candidateUrls = buildMirrorCandidates(upstreamUrl);

  let upstreamResponse = null;
  let usedUrl = upstreamUrl.href;

  const firstAttempt = await attemptPlaylistFetch(candidateUrls, headerAttempts, request.method);
  if (firstAttempt) {
    upstreamResponse = firstAttempt.response;
    usedUrl = firstAttempt.usedUrl;
  }

  // --- "Self-heal": la URL fallo en TODOS los mirrors ---
  // Estas URLs de m3u8 vienen firmadas (parametros tipo s=/e=/v= en la
  // query) y todo indica que la firma queda atada al momento/IP de la
  // resolucion original (la que hizo handleResolveStream). Si esa
  // resolucion y esta llamada a /proxy-hls terminan corriendo en distintos
  // nodos de Cloudflare (algo normal: cada request puede caer en un edge
  // distinto), la firma deja de ser valida y el CDN devuelve 403 SIEMPRE,
  // sin importar cuantos mirrors o combinaciones de headers se prueben.
  //
  // La solucion es volver a resolver el embed DESDE ACA (misma invocacion,
  // mismo request saliente) para conseguir una firma nueva atada a este
  // mismo contexto, y probarla antes de rendirse.
  //
  // Un 403 también puede significar firma caducada, incluso en los CDNs
  // conocidos. Se hace una sola renovación antes de darlo por bloqueado.
  const needsSelfHeal = !upstreamResponse || !upstreamResponse.ok;

  if (needsSelfHeal && embedParam && isM3u8) {
    try {
      const embedUrl = validateEmbedUrl(embedParam);
      const freshHtml = await fetchWithTimeout(embedUrl.href, {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          Referer: embedUrl.href,
        },
      }, 6000).then((res) => (res.ok ? res.text() : null));

      const freshStream = freshHtml ? extractCleanStreamFromHtml(freshHtml) : null;
      if (freshStream) {
        const freshUrl = validateHlsUpstream(freshStream);
        const freshCandidates = buildMirrorCandidates(freshUrl);
        // Solo los dos primeros juegos de headers (los mas propensos a
        // funcionar): esto ya es un segundo intento completo, no vale la
        // pena repetir los 4 x N combinaciones de nuevo.
        const healed = await attemptPlaylistFetch(freshCandidates, headerAttempts.slice(0, 2), request.method);
        if (healed?.response?.ok) {
          console.log("[proxy-hls] self-heal ok, firma renovada para", embedUrl.href);
          upstreamResponse = healed.response;
          usedUrl = healed.usedUrl;
        } else if (!upstreamResponse && healed) {
          upstreamResponse = healed.response;
          usedUrl = healed.usedUrl;
        }
      }
    } catch (err) {
      console.log("[proxy-hls] self-heal fallo:", err?.message || err);
    }
  }

  if (!upstreamResponse) {
    return jsonResponse(request, env, 502, "hls_upstream_unavailable");
  }

  upstreamUrl = new URL(usedUrl);

  // Si sigue en 403, devolver error claro para ofrecer otra fuente.
  if (upstreamResponse.status === 403) {
    const reason = isCdnIpBlockedHost(upstreamUrl.hostname)
      ? "cdn blocks datacenter IP"
      : "forbidden";
    console.log("[proxy-hls] still 403", `(${reason})`, usedUrl, "cookies=", Boolean(cookieHeader));
    return jsonResponse(request, env, 403, "hls_forbidden_by_cdn");
  }

  if (!upstreamResponse.ok) {
    return jsonResponse(
      request,
      env,
      502,
      `hls_upstream_${upstreamResponse.status}`,
    );
  }

  const proxyBase = new URL(request.url).origin;
  const contentType = (upstreamResponse.headers.get("Content-Type") || "").toLowerCase();
  const isPlaylist =
    upstreamUrl.pathname.includes(".m3u8")
    || contentType.includes("mpegurl")
    || contentType.includes("m3u8");

  if (isPlaylist && request.method === "GET") {
    const rawBody = await upstreamResponse.text();

    // Primero se sacan los tramos de publicidad del manifiesto original
    // (las URLs ahi todavia son las reales del CDN, que es lo que
    // STREAM_AD_HINT sabe reconocer); recien despues se reescriben las
    // URLs restantes para que pasen por este mismo proxy.
    const { text: textBody, removedCount } = stripAdSegmentsFromPlaylist(rawBody, upstreamUrl);
    if (removedCount > 0) {
      console.log(`[proxy-hls] ${removedCount} segmento(s) publicitario(s) removido(s) de`, usedUrl);
    }

    const embedQ = embedParam ? `&embed=${encodeURIComponent(embedParam)}` : "";
    const rewritten = textBody.split("\n").map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/gi, (_, uri) => {
          try {
            const abs = new URL(uri, upstreamUrl).href;
            return `URI="${proxyBase}/proxy-hls?url=${encodeURIComponent(abs)}${embedQ}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, upstreamUrl).href;
        return `${proxyBase}/proxy-hls?url=${encodeURIComponent(abs)}${embedQ}`;
      } catch {
        return line;
      }
    }).join("\n");

    const outHeaders = new Headers();
    for (const [name, value] of Object.entries(corsHeaders(request, env))) {
      outHeaders.set(name, value);
    }
    outHeaders.set("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
    outHeaders.set("Cache-Control", "no-store");
    outHeaders.set("X-Content-Type-Options", "nosniff");
    return new Response(rewritten, { status: 200, headers: outHeaders });
  }

  const outHeaders = new Headers(upstreamResponse.headers);
  outHeaders.delete("Set-Cookie");
  for (const [name, value] of Object.entries(corsHeaders(request, env))) {
    outHeaders.set(name, value);
  }
  if (!outHeaders.has("Content-Type")) {
    outHeaders.set("Content-Type", "application/octet-stream");
  }
  outHeaders.set("Cache-Control", "no-store");

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: outHeaders,
  });
}

async function handleVideo(request, env, requestUrl) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(request, env, 405, "method_not_allowed");
  }

  let upstreamUrl;
  try {
    upstreamUrl = validateUpstream(requestUrl.searchParams.get("url"), env);
  } catch (error) {
    return jsonResponse(request, env, 400, error.message);
  }

  let upstreamResponse;
  try {
    upstreamResponse = await fetchWithTimeout(upstreamUrl, {
      method: request.method,
      headers: buildUpstreamHeaders(request),
      redirect: "follow",
    }, 15000);
  } catch (error) {
    const reason = error?.name === "AbortError" ? "upstream_timeout" : "upstream_unavailable";
    return jsonResponse(request, env, 502, reason);
  }

  const headers = buildVideoResponseHeaders(upstreamResponse, request, env, upstreamUrl);
  return new Response(request.method === "HEAD" ? null : upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers,
  });
}

// embed69.org: agregador con audio latino que se monta como iframe (usa
// IDs de IMDb: tt1234567 o tt1234567-1x01). El sitio no manda CORS, así que
// el Worker solo responde si tiene el título y en qué idiomas; los enlaces de
// video vienen cifrados y no se tocan.
const EMBED69_ID = /^tt\d{6,10}(?:-\d{1,3}x\d{2,4})?$/;

export function parseEmbed69Languages(html) {
  if (typeof html !== "string" || /<title>\s*404\b/i.test(html)) return [];
  const found = [...html.matchAll(/"video_language"\s*:\s*"([A-Z]{2,5})"/g)].map((m) => m[1]);
  return [...new Set(found)];
}

async function handleEmbed69Check(request, env, requestUrl, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method !== "GET") return jsonResponse(request, env, 405, "method_not_allowed");
  const id = requestUrl.searchParams.get("id") || "";
  if (!EMBED69_ID.test(id)) return jsonResponse(request, env, 400, "invalid_id");

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache ? new Request(`${requestUrl.origin}/embed69-check?id=${id}`, { method: "GET" }) : null;
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return withFreshCorsHeaders(cached, request, env);
  }

  let upstream;
  let html = "";
  try {
    upstream = await fetchWithTimeout(`https://embed69.org/f/${id}`, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "es-419,es;q=0.9",
        Referer: "https://colevana.com/",
      },
    }, 6000);
    if (upstream.status === 200) html = await upstream.text();
  } catch {
    return jsonResponse(request, env, 502, "embed69_unavailable");
  }
  if (upstream.status !== 200 && upstream.status !== 404) {
    return jsonResponse(request, env, 502, "embed69_unavailable");
  }
  const languages = parseEmbed69Languages(html);
  const response = jsonResponse(request, env, 200, { available: languages.length > 0, languages });
  if (cache) {
    const toCache = response.clone();
    // Lo que existe casi no cambia; lo que falta se vuelve a consultar antes.
    toCache.headers.set("Cache-Control", `public, max-age=${languages.length ? 21600 : 3600}`);
    const put = cache.put(cacheKey, toCache);
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put.catch(() => {});
  }
  return response;
}

export async function handleRequest(request, env = {}, ctx) {
  const requestUrl = new URL(request.url);

  if (requestUrl.pathname === "/health") {
    return new Response("ok", {
      status: 200,
      headers: { ...corsHeaders(request, env), "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const community = await handleCommunity(request, env, requestUrl);
  if (community) return community;

  if (requestUrl.pathname === "/resolve-stream") {
    return handleResolveStream(request, env, requestUrl, ctx);
  }

  if (requestUrl.pathname === "/cinehax-fallback") {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    if (request.method !== "GET") return jsonResponse(request, env, 405, "method_not_allowed");
    let path;
    try { path = cinehaxPath(requestUrl.searchParams); }
    catch (error) { return jsonResponse(request, env, 400, error.message); }
    try { return jsonResponse(request, env, 200, await discoverCinehax(path)); }
    catch { return jsonResponse(request, env, 502, "cinehax_unavailable"); }
  }

  if (requestUrl.pathname === "/listing") {
    return handleListing(request, env, requestUrl, ctx);
  }

  if (requestUrl.pathname === "/embed69-check") {
    return handleEmbed69Check(request, env, requestUrl, ctx);
  }

  if (requestUrl.pathname === "/moviedays-fallback") {
    return handleMovieDaysFallback(request, env, requestUrl, ctx);
  }

  if (requestUrl.pathname === "/proxy-hls") {
    return handleProxyHls(request, env, requestUrl);
  }

  if (requestUrl.pathname === "/video") {
    return handleVideo(request, env, requestUrl);
  }

  return jsonResponse(request, env, 404, "not_found");
}

export default {
  fetch: handleRequest,
};
