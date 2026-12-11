-- Calificaciones y sugerencias de Colevana. Solo el Worker escribe aqui, y
-- siempre con el usuario sacado de una sesion de Kick firmada por el Worker.
CREATE TABLE IF NOT EXISTS ratings (
  content_key   TEXT NOT NULL,
  kick_username TEXT NOT NULL,
  content_title TEXT NOT NULL DEFAULT '',
  rating        REAL NOT NULL CHECK (rating BETWEEN 0.5 AND 5 AND rating * 2 = CAST(rating * 2 AS INTEGER)),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (content_key, kick_username)
);

CREATE TABLE IF NOT EXISTS suggestions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kick_username TEXT NOT NULL,
  message       TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS suggestions_by_user ON suggestions (kick_username, created_at);

-- Respuestas a las sugerencias (un nivel). Al borrar una sugerencia se borran
-- sus respuestas (D1 aplica las claves foraneas).
CREATE TABLE IF NOT EXISTS suggestion_replies (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  suggestion_id INTEGER NOT NULL REFERENCES suggestions (id) ON DELETE CASCADE,
  kick_username TEXT NOT NULL,
  message       TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS suggestion_replies_by_suggestion ON suggestion_replies (suggestion_id, created_at);
CREATE INDEX IF NOT EXISTS suggestion_replies_by_user ON suggestion_replies (kick_username, created_at);

-- Aportes que publica el admin desde sugerencias.html (tabla de aportes.html
-- y aviso de donacion).
CREATE TABLE IF NOT EXISTS donations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  amount     REAL NOT NULL CHECK (amount > 0),
  currency   TEXT NOT NULL DEFAULT 'COP',
  donated_on TEXT NOT NULL,
  added_by   TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS donations_by_date ON donations (donated_on);
