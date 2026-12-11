import { getKickSession, initKickAuthUI, COMMUNITY_API, communityAuthHeaders } from "./shared/kick-auth-ui.js";
import { loadDonors, clearDonorsCache, formatDonationAmount } from "./shared/donors-feed.js";

const suggestionForm = document.getElementById("suggestionForm");
const suggestionLoginHint = document.getElementById("suggestionLoginHint");
const suggestionInput = document.getElementById("suggestionInput");
const suggestionSubmitBtn = document.getElementById("suggestionSubmitBtn");
const suggestionList = document.getElementById("suggestionList");

const REPLY_MAX = 500;

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : str;
  return div.innerHTML;
}

// innerHTML no escapa comillas: hace falta para valores dentro de atributos
function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function todayIso() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

async function sendJson(path, method, body) {
  const res = await fetch(`${COMMUNITY_API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...communityAuthHeaders() },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

// Admins (ADMIN_USERS del Worker) ven el panel de administrador: borrar
// sugerencias y respuestas, y publicar aportes. El Worker vuelve a comprobar
// la sesión firmada en cada acción.
let isAdmin = false;

async function refreshAdmin(session = getKickSession()) {
  isAdmin = false;
  if (session) {
    try {
      const res = await fetch(`${COMMUNITY_API}/community/me`, { headers: communityAuthHeaders(session) });
      if (res.ok) isAdmin = Boolean((await res.json()).admin);
    } catch { /* sin admin */ }
  }
  adminBar.hidden = !isAdmin;
  if (isAdmin) loadAdminDonations();
}

const adminBar = document.createElement("div");
adminBar.className = "suggestion-admin-bar";
adminBar.hidden = true;
adminBar.innerHTML = `
  <div class="suggestion-admin-head">
    <span>Modo administrador</span>
    <button type="button" class="suggestion-delete-all">Borrar todas las sugerencias</button>
  </div>
  <form class="admin-donation-form" novalidate>
    <h3>Agregar un aporte</h3>
    <p>Aparece en la tabla de aportes y en el aviso de donación.</p>
    <div class="admin-donation-fields">
      <label>Nombre<input name="name" maxlength="60" autocomplete="off" required></label>
      <label>Monto<input name="amount" inputmode="decimal" autocomplete="off" placeholder="10000" required></label>
      <label>Moneda<select name="currency"><option>COP</option><option>USD</option><option>MXN</option><option>EUR</option></select></label>
      <label>Fecha<input name="date" type="date" required></label>
    </div>
    <div class="admin-donation-actions">
      <button type="submit" class="resume-btn primary">Agregar aporte</button>
      <span class="admin-donation-status" role="status" aria-live="polite"></span>
    </div>
  </form>
  <div class="admin-donation-list" aria-label="Aportes publicados"></div>
`;
suggestionList.before(adminBar);

const donationForm = adminBar.querySelector(".admin-donation-form");
const donationStatus = adminBar.querySelector(".admin-donation-status");
const donationList = adminBar.querySelector(".admin-donation-list");
donationForm.elements.date.value = todayIso();

async function loadAdminDonations() {
  donationList.innerHTML = '<p class="admin-donation-empty">Cargando aportes...</p>';
  const donors = await loadDonors({ fresh: true });
  if (!donors.length) {
    donationList.innerHTML = '<p class="admin-donation-empty">Todavía no hay aportes publicados.</p>';
    return;
  }
  donationList.innerHTML = donors.slice(0, 20).map((donor) => `
    <div class="admin-donation-row">
      <span class="admin-donation-name">${escapeHtml(donor.name)}</span>
      <span class="admin-donation-meta">${escapeHtml(formatDonationAmount(donor.amount, donor.currency))} · ${escapeHtml(donor.date)}</span>
      ${Number.isSafeInteger(donor.id) ? `<button type="button" class="suggestion-delete" data-delete-donation="${donor.id}" data-name="${escapeAttr(donor.name)}">Borrar</button>` : ""}
    </div>
  `).join("");
}

const DONATION_ERRORS = {
  invalid_name: "Escribe el nombre (máximo 60 caracteres).",
  invalid_amount: "El monto debe ser un número mayor que cero.",
  invalid_date: "Revisa la fecha: no puede ser futura.",
  invalid_currency: "Moneda no válida.",
  admin_only: "Solo el administrador puede agregar aportes.",
  login_required: "Tu sesión de Kick venció. Vuelve a iniciar sesión.",
};

donationForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = donationForm.elements;
  // "10.000" o "10,000" -> 10000 (separadores de miles de Colombia)
  const amount = Number(String(fields.amount.value).trim().replace(/[.\s]/g, "").replace(",", "."));
  const button = donationForm.querySelector("button[type=submit]");
  button.disabled = true;
  donationStatus.textContent = "Guardando...";
  try {
    const res = await sendJson("/community/donations", "POST", {
      name: fields.name.value,
      amount,
      currency: fields.currency.value,
      date: fields.date.value,
    });
    if (!res.ok) {
      const code = (await res.json().catch(() => ({}))).error;
      throw new Error(DONATION_ERRORS[code] || "No se pudo guardar el aporte.");
    }
    donationStatus.textContent = `Aporte de ${fields.name.value.trim()} publicado`;
    fields.name.value = "";
    fields.amount.value = "";
    fields.date.value = todayIso();
    clearDonorsCache();
    await loadAdminDonations();
  } catch (error) {
    donationStatus.textContent = error.message || "No se pudo guardar el aporte.";
  } finally {
    button.disabled = false;
  }
});

donationList.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete-donation]");
  if (!button || !window.confirm(`¿Borrar el aporte de ${button.dataset.name}?`)) return;
  try {
    const res = await sendJson(`/community/donations?id=${encodeURIComponent(button.dataset.deleteDonation)}`, "DELETE");
    if (!res.ok) throw new Error();
    clearDonorsCache();
  } catch {
    window.alert("No se pudo borrar. Vuelve a iniciar sesión con Kick y prueba de nuevo.");
  }
  await loadAdminDonations();
});

async function deleteFromApi(path, question) {
  if (!window.confirm(question)) return;
  try {
    const res = await sendJson(path, "DELETE");
    if (!res.ok) throw new Error();
  } catch {
    window.alert("No se pudo borrar. Vuelve a iniciar sesión con Kick y prueba de nuevo.");
  }
  await loadSuggestions();
}

adminBar.querySelector(".suggestion-delete-all").addEventListener("click", () => {
  deleteFromApi("/community/suggestions?all=1", "¿Borrar todas las sugerencias y sus respuestas? No se puede deshacer.");
});

// ---------- Respuestas ----------

function openReplyForm(item, mention = "") {
  const form = item.querySelector(".suggestion-reply-form");
  if (!form) return;
  form.hidden = false;
  const input = form.querySelector("textarea");
  if (mention && !input.value.startsWith(`@${mention}`)) input.value = `@${mention} ${input.value}`;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

async function sendReply(item) {
  const form = item.querySelector(".suggestion-reply-form");
  const input = form.querySelector("textarea");
  const button = form.querySelector("[data-send-reply]");
  const message = input.value.trim();
  if (!message) return;
  button.disabled = true;
  button.textContent = "Enviando...";
  try {
    const res = await sendJson("/community/replies", "POST", { suggestion_id: Number(item.dataset.id), message });
    if (res.status === 429) throw new Error("Espera unos segundos antes de responder otra vez (máximo 40 respuestas por día).");
    if (res.status === 401) throw new Error("Tu sesión de Kick venció. Vuelve a iniciar sesión.");
    if (res.status === 404) throw new Error("Esa sugerencia ya no existe.");
    if (!res.ok) throw new Error("No se pudo enviar la respuesta.");
    input.value = "";
    form.hidden = true;
    await loadSuggestions();
  } catch (error) {
    window.alert(error?.message || "No se pudo enviar la respuesta.");
    button.disabled = false;
    button.textContent = "Responder";
  }
}

suggestionList.addEventListener("click", (event) => {
  const item = event.target.closest(".suggestion-item");
  const deleteSuggestion = event.target.closest("[data-delete-id]");
  if (deleteSuggestion) {
    deleteFromApi(`/community/suggestions?id=${encodeURIComponent(deleteSuggestion.dataset.deleteId)}`, "¿Borrar esta sugerencia y sus respuestas?");
    return;
  }
  const deleteReply = event.target.closest("[data-delete-reply]");
  if (deleteReply) {
    deleteFromApi(`/community/replies?id=${encodeURIComponent(deleteReply.dataset.deleteReply)}`, "¿Borrar esta respuesta?");
    return;
  }
  const replyButton = event.target.closest("[data-reply-to]");
  if (replyButton && item) {
    openReplyForm(item, replyButton.dataset.replyTo);
    return;
  }
  if (event.target.closest("[data-cancel-reply]") && item) {
    const form = item.querySelector(".suggestion-reply-form");
    form.querySelector("textarea").value = "";
    form.hidden = true;
    return;
  }
  if (event.target.closest("[data-send-reply]") && item) sendReply(item);
});

suggestionList.addEventListener("keydown", (event) => {
  // Ctrl/Cmd + Enter envía la respuesta
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && event.target.matches(".suggestion-reply-form textarea")) {
    event.preventDefault();
    sendReply(event.target.closest(".suggestion-item"));
  }
});

function replyHtml(reply, canReply) {
  return `
    <div class="suggestion-reply">
      <div class="suggestion-meta">
        <span class="suggestion-user">${escapeHtml(reply.kick_username)}</span>
        <span class="suggestion-date">${formatDate(reply.created_at)}</span>
        <span class="suggestion-actions">
          ${canReply ? `<button type="button" class="suggestion-reply-btn" data-reply-to="${escapeAttr(reply.kick_username)}">Responder</button>` : ""}
          ${isAdmin && Number.isSafeInteger(reply.id) ? `<button type="button" class="suggestion-delete" data-delete-reply="${reply.id}" aria-label="Borrar respuesta">Borrar</button>` : ""}
        </span>
      </div>
      <div class="suggestion-text">${escapeHtml(reply.message)}</div>
    </div>
  `;
}

function suggestionHtml(row, canReply) {
  const replies = Array.isArray(row.replies) ? row.replies : [];
  return `
    <div class="suggestion-meta">
      <span class="suggestion-user">${escapeHtml(row.kick_username)}</span>
      <span class="suggestion-date">${formatDate(row.created_at)}</span>
      <span class="suggestion-actions">
        ${canReply ? '<button type="button" class="suggestion-reply-btn" data-reply-to="">Responder</button>' : ""}
        ${isAdmin && Number.isSafeInteger(row.id) ? `<button type="button" class="suggestion-delete" data-delete-id="${row.id}" aria-label="Borrar sugerencia">Borrar</button>` : ""}
      </span>
    </div>
    <div class="suggestion-text">${escapeHtml(row.message)}</div>
    ${replies.length ? `<div class="suggestion-replies">
      <span class="suggestion-replies-count">${replies.length === 1 ? "1 respuesta" : `${replies.length} respuestas`}</span>
      ${replies.map((reply) => replyHtml(reply, canReply)).join("")}
    </div>` : ""}
    ${canReply ? `<div class="suggestion-reply-form" hidden>
      <textarea maxlength="${REPLY_MAX}" rows="2" placeholder="Escribe tu respuesta" aria-label="Respuesta a la sugerencia de ${escapeAttr(row.kick_username)}"></textarea>
      <div class="suggestion-reply-actions">
        <button type="button" class="suggestion-reply-cancel" data-cancel-reply>Cancelar</button>
        <button type="button" class="resume-btn primary" data-send-reply>Responder</button>
      </div>
    </div>` : ""}
  `;
}

function refreshAuthDependentUI() {
  const session = getKickSession();
  suggestionForm.style.display = session ? "flex" : "none";
  suggestionLoginHint.style.display = session ? "none" : "block";
  refreshAdmin(session).then(loadSuggestions);
}

async function loadSuggestions() {
  // Conserva lo que alguien estaba escribiendo si la lista se vuelve a pintar
  const drafts = new Map();
  suggestionList.querySelectorAll(".suggestion-item").forEach((item) => {
    const form = item.querySelector(".suggestion-reply-form");
    const value = form?.querySelector("textarea").value;
    if (form && !form.hidden && value) drafts.set(item.dataset.id, value);
  });
  if (!suggestionList.children.length) suggestionList.innerHTML = '<div class="suggestion-empty">Cargando...</div>';
  try {
    const res = await fetch(`${COMMUNITY_API}/community/suggestions`);
    if (!res.ok) throw new Error("fetch_failed");
    const rows = await res.json();

    suggestionList.innerHTML = "";
    if (!rows.length) {
      suggestionList.innerHTML = '<div class="suggestion-empty">Todavía no hay sugerencias. Sé el primero.</div>';
      return;
    }

    const canReply = Boolean(getKickSession());
    rows.forEach((row) => {
      const item = document.createElement("div");
      item.className = "suggestion-item";
      item.dataset.id = String(row.id);
      item.innerHTML = suggestionHtml(row, canReply);
      const draft = drafts.get(String(row.id));
      if (draft) {
        const form = item.querySelector(".suggestion-reply-form");
        form.hidden = false;
        form.querySelector("textarea").value = draft;
      }
      suggestionList.appendChild(item);
    });
  } catch {
    suggestionList.innerHTML = '<div class="suggestion-empty">No se pudieron cargar las sugerencias.</div>';
  }
}

suggestionSubmitBtn?.addEventListener("click", async () => {
  const session = getKickSession();
  if (!session) return;
  const text = suggestionInput.value.trim();
  if (!text) return;

  suggestionSubmitBtn.disabled = true;
  suggestionSubmitBtn.textContent = "Enviando...";
  try {
    // El usuario lo pone el Worker a partir de la sesión firmada.
    const res = await fetch(`${COMMUNITY_API}/community/suggestions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...communityAuthHeaders(session) },
      body: JSON.stringify({ message: text }),
    });
    if (res.status === 429) throw new Error("Espera un minuto antes de enviar otra sugerencia (máximo 10 por día).");
    if (res.status === 401) throw new Error("Tu sesión de Kick venció. Vuelve a iniciar sesión.");
    if (!res.ok) throw new Error("No se pudo enviar la sugerencia.");
    suggestionInput.value = "";
    await loadSuggestions();
  } catch (error) {
    window.alert(error?.message || "No se pudo enviar la sugerencia.");
  } finally {
    suggestionSubmitBtn.disabled = false;
    suggestionSubmitBtn.textContent = "Enviar sugerencia";
  }
});

// initKickAuthUI avisa con onChange (con o sin sesión): eso carga la lista.
initKickAuthUI({ onChange: refreshAuthDependentUI });
