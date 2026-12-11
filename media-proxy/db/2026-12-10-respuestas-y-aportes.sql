-- 10 de diciembre de 2026: respuestas en sugerencias y aportes desde el admin.
-- npx wrangler d1 execute colevana-db --remote --file db/2026-12-10-respuestas-y-aportes.sql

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

-- Aportes que ya estaban en src/scripts/data/donors.js. Solo se cargan si la
-- tabla esta vacia, asi que correr este archivo dos veces no los duplica.
INSERT INTO donations (name, amount, currency, donated_on, added_by)
SELECT name, amount, currency, donated_on, 'donors.js' FROM (
  SELECT 'KINGTAPIAS' AS name, 60000 AS amount, 'COP' AS currency, '2026-11-17' AS donated_on
  UNION ALL SELECT 'XDREAM', 12928, 'COP', '2026-11-07'
  UNION ALL SELECT 'Mondonguitou', 10000, 'COP', '2026-12-10'
) WHERE NOT EXISTS (SELECT 1 FROM donations);
