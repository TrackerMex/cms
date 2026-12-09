// Genera SQL con el catálogo de agencias y, con --demo, usuarios de prueba para desarrollo local.
//   node scripts/seed.mjs            → solo agencias (seguro para producción)
//   node scripts/seed.mjs --demo     → agencias + usuarios demo (contraseña: demo1234). NUNCA en producción.
import { readFileSync } from "node:fs";
import { hashPassword, q } from "./lib.mjs";

const agencies = JSON.parse(readFileSync(new URL("./agencies.json", import.meta.url), "utf8"));
const lines = agencies.map((a) =>
  `INSERT INTO agencies (commercial_name, agency_name, address, municipality, state) VALUES (${q(a.commercialName)}, ${q(a.agencyName)}, ${q(a.address)}, ${q(a.municipality)}, ${q(a.state)}) ON CONFLICT(commercial_name) DO UPDATE SET agency_name=excluded.agency_name, address=excluded.address, municipality=excluded.municipality, state=excluded.state;`);

if (process.argv.includes("--demo")) {
  const demo = [
    ["customlab", "Usuario Custom Lab", "Custom Lab", "custom_lab", 0, 0, 0],
    ["tracker", "Usuario ATC Tracker", "Tracker México GPS", "tracker", 0, 0, 0],
    ["resultados", "Usuario Resultados", "Tracker México GPS", "results", 1, 1, 1],
    ["consulta", "Usuario Consulta", "Tracker México GPS", "viewer", 0, 0, 0],
  ];
  for (const [username, name, org, role, canDelete, canReopen, canSync] of demo) {
    lines.push(`INSERT INTO users (username, display_name, organization, role, password_hash, can_delete_services, can_reopen_completed, can_sync_sheet) VALUES (${q(username)}, ${q(name)}, ${q(org)}, ${q(role)}, ${q(await hashPassword("demo1234"))}, ${canDelete}, ${canReopen}, ${canSync}) ON CONFLICT(username) DO NOTHING;`);
  }
}
console.log(lines.join("\n"));
