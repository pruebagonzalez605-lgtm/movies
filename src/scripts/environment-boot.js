import { isNativeAppShell, isTvDevice } from "./shared/device.js";

function whenIdle(callback) {
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(callback, { timeout: 1500 });
  } else {
    window.setTimeout(callback, 400);
  }
}

if (isTvDevice()) {
  whenIdle(() => import("./services/tv-app-prompt.js").catch(() => {}));
  import("./tv/spatial-nav.js?v=20261218-0354").catch(() => {});
  // Interfaz 10-foot: barra lateral de secciones (no en el reproductor).
  import("./tv/tv-shell.js?v=20261218-0354").catch(() => {});
}

if (isNativeAppShell()) {
  whenIdle(() => import("./services/update-checker.js").catch(() => {}));
}
