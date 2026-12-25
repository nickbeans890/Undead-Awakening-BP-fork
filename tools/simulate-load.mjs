// Simula la carga del bundle de scripts del BP en Node con un stub de
// @minecraft/server 2.4.0. Si el bundle no se puede importar, Bedrock tampoco
// lo carga y NINGUN script del addon funciona (y todos los componentes custom
// salen como "not registered in script but used on ...").
//
// Uso: node tools/simulate-load.mjs
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BP_ROOT = resolve(__dirname, "..");
const SCRIPTS_DIR = join(BP_ROOT, "scripts");
// La version de la API se lee del manifest (igual que Bedrock).
function readApiVersion() {
    const manifest = JSON.parse(readFileSync(join(BP_ROOT, "manifest.json"), "utf8"));
    for (const dep of manifest.dependencies ?? []) {
        if (dep.module_name === "@minecraft/server") return dep.version;
    }
    return "2.4.0";
}
const API_VERSION = readApiVersion();
const SIM_ROOT = join(process.env.LOCALAPPDATA || process.env.TEMP || ".", "Temp", "opencode", "udaw-sim");

/* ── stub universal de la API ── */

function makeStub(name) {
    const target = function () { return makeStub(`${name}()`); };
    return new Proxy(target, {
        get(_t, prop) {
            if (prop === Symbol.iterator) return function* () {};
            if (prop === "then") return undefined;
            if (prop === Symbol.toPrimitive) return () => name;
            return makeStub(`${name}.${String(prop)}`);
        },
        apply() { return makeStub(`${name}()`); },
        construct() { return makeStub(`new ${name}`); },
    });
}

const response = await fetch(`https://unpkg.com/@minecraft/server@${API_VERSION}/index.d.ts`);
if (!response.ok) {
    console.error(`No se pudo descargar la API ${API_VERSION}: ${response.status}`);
    process.exit(1);
}
const dts = await response.text();
const exports = new Set();
for (const m of dts.matchAll(
    /export\s+(?:declare\s+)?(?:abstract\s+)?(?:class|interface|enum|function|const|type|namespace)\s+([A-Za-z0-9_]+)/g,
)) exports.add(m[1]);

const stubLines = ["// Stub generado: simula @minecraft/server " + API_VERSION];
for (const name of exports) {
    stubLines.push(`export const ${name} = globalThis.__udawStub("${name}");`);
}
const stub = `
globalThis.__udawStub = function (name) {
    const target = function () { return globalThis.__udawStub(name + "()"); };
    return new Proxy(target, {
        get(_t, prop) {
            if (prop === Symbol.iterator) return function* () {};
            if (prop === "then") return undefined;
            if (prop === Symbol.toPrimitive) return () => name;
            return globalThis.__udawStub(name + "." + String(prop));
        },
        apply() { return globalThis.__udawStub(name + "()"); },
        construct() { return globalThis.__udawStub("new " + name); },
    });
};
${stubLines.join("\n")}
`;

/* ── preparacion del sandbox ── */

rmSync(SIM_ROOT, { recursive: true, force: true });
mkdirSync(join(SIM_ROOT, "node_modules", "@minecraft", "server"), { recursive: true });
writeFileSync(join(SIM_ROOT, "package.json"), JSON.stringify({ type: "module" }, null, 2));
writeFileSync(
    join(SIM_ROOT, "node_modules", "@minecraft", "server", "package.json"),
    JSON.stringify({ name: "@minecraft/server", version: API_VERSION, type: "module", main: "index.js" }, null, 2),
);
writeFileSync(join(SIM_ROOT, "node_modules", "@minecraft", "server", "index.js"), stub);
const uiDir = join(SIM_ROOT, "node_modules", "@minecraft", "server-ui");
mkdirSync(uiDir, { recursive: true });
writeFileSync(join(uiDir, "package.json"), JSON.stringify({ name: "@minecraft/server-ui", type: "module", main: "index.js" }));
writeFileSync(join(uiDir, "index.js"), ["ActionFormData", "ModalFormData", "MessageFormData", "FormCancelationReason", "FormRejectReason", "uiManager"]
    .map((name) => `export const ${name} = globalThis.__udawStub("${name}");`).join("\n").replace(/^/, 'import "@minecraft/server";\n'));
cpSync(SCRIPTS_DIR, join(SIM_ROOT, "scripts"), { recursive: true });

/* ── carga del bundle ── */

console.log("");
console.log("  Simulacion de carga del bundle de scripts");
console.log("  -----------------------------------------");
console.log(`  API simulada  : @minecraft/server ${API_VERSION} (${exports.size} exports)`);
console.log(`  Entrada       : scripts/main.js`);
console.log("");

let failed = false;
try {
    await import(pathToFileURL(join(SIM_ROOT, "scripts", "main.js")).href);
    console.log("  RESULTADO: OK - el bundle se carga entero");

    // "with" solo puede ser string[] o un RawMessage: con otra cosa Bedrock lanza un
    // error y el mensaje (o la pagina del diario) no sale.
    const { t } = await import(pathToFileURL(join(SIM_ROOT, "scripts", "i18n.js")).href);
    const validWith = (w) => (Array.isArray(w) ? w.every((v) => typeof v === "string") : Array.isArray(w?.rawtext));
    for (const args of [[3], ["a", 3], [t("x")], [{ translate: "x" }, 3]]) {
        const { with: args_ } = t("clave", ...args).rawtext[0];
        if (!validWith(args_)) throw new Error(`t() genera un "with" que Bedrock rechaza: ${JSON.stringify(args_)}`);
    }
    console.log("  RESULTADO: OK - los textos con valores tienen un formato valido");
} catch (error) {
    failed = true;
    console.log(`  RESULTADO: FALLIDO - ${error && error.message ? error.message : error}`);
    if (error && error.stack) console.log(error.stack.split("\n").slice(0, 12).join("\n"));
}
console.log("");

process.exit(failed ? 1 : 0);
