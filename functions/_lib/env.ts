// Cloudflare Worker bindings — pouze pro Pages Functions, ne pro frontend.
// Frontend tenhle soubor nikdy neimportuje, takže nepotřebuje
// @cloudflare/workers-types ve svém tsconfigu.
export interface Env {
  DB: D1Database;
  // SHA-256 (hex) tokenu, se kterým HA posílá fázi světla na
  // POST /api/geckos/light/report. Bez něj endpoint všechno odmítne.
  GECKOS_LIGHT_TOKEN_SHA256?: string;
}
