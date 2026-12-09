// Crea (o actualiza) un usuario con una contraseña aleatoria.
//   pnpm user:create --username carlos --name "Carlos CL" --org "Custom Lab" --role custom_lab [--can-delete] [--can-reopen] [--can-sync-sheet] [--remote]
import { execFileSync } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { hashPassword, q, randomPassword } from "./lib.mjs";

const { values } = parseArgs({
  options: {
    username: { type: "string" }, name: { type: "string" }, org: { type: "string" }, role: { type: "string" },
    "can-delete": { type: "boolean", default: false }, "can-reopen": { type: "boolean", default: false },
    "can-sync-sheet": { type: "boolean", default: false },
    remote: { type: "boolean", default: false }, password: { type: "string" },
  },
});
const roles = ["custom_lab", "tracker", "results", "viewer"];
if (!values.username || !values.name || !values.org || !roles.includes(values.role)) {
  console.error(`Uso: --username <u> --name <nombre> --org <empresa> --role <${roles.join("|")}> [--can-delete] [--can-reopen] [--can-sync-sheet] [--remote]`);
  process.exit(1);
}
const password = values.password ?? randomPassword();
const username = values.username.trim().toLowerCase();
const sql = `INSERT INTO users (username, display_name, organization, role, password_hash, can_delete_services, can_reopen_completed, can_sync_sheet) VALUES (${q(username)}, ${q(values.name)}, ${q(values.org)}, ${q(values.role)}, ${q(await hashPassword(password))}, ${q(values["can-delete"])}, ${q(values["can-reopen"])}, ${q(values["can-sync-sheet"])}) ON CONFLICT(username) DO UPDATE SET display_name=excluded.display_name, organization=excluded.organization, role=excluded.role, password_hash=excluded.password_hash, can_delete_services=excluded.can_delete_services, can_reopen_completed=excluded.can_reopen_completed, can_sync_sheet=excluded.can_sync_sheet, active=1;`;
const file = ".user.sql";
writeFileSync(file, sql);
try {
  execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", values.remote ? "--remote" : "--local", `--file=${file}`], { stdio: "inherit" });
} finally {
  unlinkSync(file);
}
console.log(`\nUsuario: ${username}\nContraseña: ${password}\n(Guárdala ahora; no se vuelve a mostrar.)`);
