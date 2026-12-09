// Secretos opcionales (wrangler secret put …); no aparecen en wrangler.jsonc, por eso se declaran aquí.
interface Env {
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  CUSTOM_LAB_SHEETS_ACCOUNT?: string;
}
