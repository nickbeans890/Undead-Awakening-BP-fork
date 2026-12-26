#!/usr/bin/env node
/**
 * Validador de traducciones de Undead Awakening.
 *
 * Comprueba:
 *  1. Que toda clave `translate:` usada en los scripts existe en en_US.lang.
 *  2. Que todos los ficheros .lang tienen el mismo conjunto de claves (paridad).
 *  3. Que languages.json lista exactamente los .lang presentes.
 *  4. Que no hay claves duplicadas ni lineas mal formadas.
 *
 * Uso: node tools/validate-translations.mjs
 */

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BP_ROOT = resolve(__dirname, "..");

// El Resource Pack vive en .../development_resource_packs/Undead-Awakening-RP,
// que es hermano de .../development_behavior_packs/. Se busca hacia arriba
// para no depender de la posicion exacta de la carpeta de desarrollo.
function findRP() {
    if (process.env.UDAW_RP_ROOT) return resolve(process.env.UDAW_RP_ROOT);
    let dir = BP_ROOT;
    for (let i = 0; i < 6; i++) {
        const candidate = join(dir, "development_resource_packs", "Undead-Awakening-RP");
        if (existsSync(join(candidate, "texts"))) return candidate;
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return resolve(BP_ROOT, "..", "..", "development_resource_packs", "Undead-Awakening-RP");
}

const RP_ROOT = findRP();
const TEXTS_DIR = join(RP_ROOT, "texts");
const SCRIPTS_DIR = join(BP_ROOT, "scripts");

const problems = [];
const warnings = [];

/* ───────────────────────── utilidades ───────────────────────── */

function walk(dir, out = []) {
    let entries;
    try {
        entries = readdirSync(dir);
    } catch {
        return out;
    }
    for (const entry of entries) {
        const full = join(dir, entry);
        try {
            if (statSync(full).isDirectory()) walk(full, out);
            else out.push(full);
        } catch {}
    }
    return out;
}

function parseLang(path) {
    const text = readFileSync(path, "utf8");
    const lines = text.split(/\r?\n/);
    const map = new Map();
    const duplicates = [];
    const malformed = [];

    lines.forEach((line, index) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("##")) return;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) {
            malformed.push(`${index + 1}: ${trimmed}`);
            return;
        }
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1);
        if (!/^[A-Za-z0-9_.\-:]+$/.test(key)) {
            malformed.push(`${index + 1}: ${key}`);
            return;
        }
        if (map.has(key)) duplicates.push(key);
        map.set(key, value);
    });

    return { map, duplicates, malformed };
}

/* ───────────────────────── 1. claves usadas en scripts ───────────────────────── */

const scriptFiles = walk(SCRIPTS_DIR).filter((f) => f.endsWith(".js"));
const usedKeys = new Map(); // clave -> [ficheros]
const dynamicPrefixes = new Set();

/**
 * Solo se consideran claves de traduccion las que viven en estos espacios
 * de nombres. Todo lo demas (ids de entidades, items, dimensiones, nombres
 * de bloques...) se usa como argumento normal y no debe validarse.
 */
const TRANSLATION_NS = [
    /^udaw\.[A-Za-z0-9_.\-]+$/, // udaw.raid.*, udaw.cannon.*, udaw.snail.*...
    /^item\.[A-Za-z0-9_.\-:]+$/, // item.udaw.*, item.spawn_egg.*
    /^entity\.[A-Za-z0-9_.\-:]+$/, // entity.udaw.*
    /^tile\.[A-Za-z0-9_.\-:]+$/, // tile.*
    /^action\.[A-Za-z0-9_.\-:]+$/, // action.*
    /^commands\.[A-Za-z0-9_.\-:]+$/, // commands.<ns>.<cmd>.description
];

/**
 * Identificadores de sonido/evento de Bedrock. Se declaran como constantes
 * pero NO son claves de traduccion (van como argumento a playSound).
 */
const SOUND_IDS = new Set([
    "udaw.ghosts_n_heroes",
    "udaw.white_limestone",
]);

function isTranslationKey(key) {
    if (SOUND_IDS.has(key)) return false;
    return TRANSLATION_NS.some((re) => re.test(key));
}

for (const file of scriptFiles) {
    const source = readFileSync(file, "utf8");
    const rel = file.slice(BP_ROOT.length + 1);

    // translate: "clave"  |  t("clave")  |  tr("clave")  |  T("clave")
    // (T se usa en archivos donde "t" ya es un parametro local)
    const patterns = [
        /translate\s*:\s*["'`]([A-Za-z0-9_.\-:]+)["'`]/g,
        /\bt\(\s*["'`]([A-Za-z0-9_.\-:]+)["'`]/g,
        /\btr\(\s*["'`]([A-Za-z0-9_.\-:]+)["'`]/g,
        /\bT\(\s*["'`]([A-Za-z0-9_.\-:]+)["'`]/g,
    ];
    for (const re of patterns) {
        let match;
        while ((match = re.exec(source)) !== null) {
            const key = match[1];
            if (!isTranslationKey(key)) continue;
            if (!usedKeys.has(key)) usedKeys.set(key, []);
            usedKeys.get(key).push(rel);
        }
    }

    // claves dinamicas: template literals con interpolacion
    const dyn = /["'`]([A-Za-z0-9_.\-:]*\$\{[^}]+\}[A-Za-z0-9_.\-:]*)["'`]/g;
    let dmatch;
    while ((dmatch = dyn.exec(source)) !== null) {
        dynamicPrefixes.add(dmatch[1]);
    }

    // claves construidas por concatenacion de arrays de cadenas:
    // const KEYS = ["a.b", "a.c"]  -> se usan como translate
    const arrayRe = /(?:const|let|var)\s+([A-Z_][A-Z0-9_]*)\s*=\s*\[([\s\S]*?)\];/g;
    let amatch;
    const arrayKeys = new Map();
    while ((amatch = arrayRe.exec(source)) !== null) {
        const name = amatch[1];
        const entries = [];
        const strRe = /["'`]([A-Za-z0-9_.\-:]+)["'`]/g;
        let ematch;
        while ((ematch = strRe.exec(amatch[2])) !== null) entries.push(ematch[1]);
        if (entries.length) arrayKeys.set(name, entries);
    }
    for (const entries of arrayKeys.values()) {
        for (const key of entries) {
            if (!isTranslationKey(key)) continue;
            if (!usedKeys.has(key)) usedKeys.set(key, []);
            usedKeys.get(key).push(rel);
        }
    }

    // tablas de tradccion: { key: "udaw.x.y", ... }
    const mapRe = /\{\s*(?:[A-Za-z0-9_]+\s*:\s*)?["'`](udaw\.[A-Za-z0-9_.\-]+)["'`]\s*[,}]/g;
    let mmatch;
    while ((mmatch = mapRe.exec(source)) !== null) {
        const key = mmatch[1];
        if (!isTranslationKey(key)) continue;
        if (!usedKeys.has(key)) usedKeys.set(key, []);
        usedKeys.get(key).push(rel);
    }

    // valores de clave guardados en constantes:
    // const MUSIC_NOTICE_KEY = "udaw.rider.music";
    const constRe = /(?:const|let|var)\s+[A-Za-z0-9_]+\s*=\s*["'`](udaw\.[A-Za-z0-9_.\-]+)["'`]/g;
    let cmatch;
    while ((cmatch = constRe.exec(source)) !== null) {
        const key = cmatch[1];
        if (!isTranslationKey(key)) continue;
        if (!usedKeys.has(key)) usedKeys.set(key, []);
        usedKeys.get(key).push(rel);
    }

    // propiedades dentro de objetos literales:
    // { load: "solid", cost: 2, label: "udaw.cannon.load.solid" }
    // { 1: "udaw.ship.side.port", "-1": "udaw.ship.side.starboard" }
    const propRe = /(?:\b[a-zA-Z_][A-Za-z0-9_]*|["']-?\d+["'])\s*:\s*["'`](udaw\.[A-Za-z0-9_.\-]+)["'`]/g;
    let pmatch;
    while ((pmatch = propRe.exec(source)) !== null) {
        const key = pmatch[1];
        if (!isTranslationKey(key)) continue;
        if (!usedKeys.has(key)) usedKeys.set(key, []);
        usedKeys.get(key).push(rel);
    }
}

/* ───────────────────────── 2. ficheros .lang ───────────────────────── */

let langFiles = [];
try {
    langFiles = readdirSync(TEXTS_DIR)
        .filter((f) => f.endsWith(".lang"))
        .sort();
} catch {
    problems.push(`No se encuentra el directorio de textos: ${TEXTS_DIR}`);
}

const langs = new Map();
for (const file of langFiles) {
    const name = file.replace(/\.lang$/, "");
    langs.set(name, parseLang(join(TEXTS_DIR, file)));
}

if (!langs.has("en_US")) {
    problems.push("Falta en_US.lang (referencia obligatoria)");
}

const enKeys = langs.get("en_US")?.map ?? new Map();

for (const [name, data] of langs) {
    for (const dup of data.duplicates) {
        problems.push(`[${name}] clave duplicada: ${dup}`);
    }
    for (const bad of data.malformed) {
        problems.push(`[${name}] linea mal formada -> ${bad}`);
    }
}

/* ───────────────────────── 3. claves usadas sin traducir ───────────────────────── */

for (const [key, files] of usedKeys) {
    if (!enKeys.has(key)) {
        problems.push(
            `Clave usada en script pero ausente en en_US.lang: ${key}  (${files.join(", ")})`,
        );
    }
}

/* ───────────────────────── 4. paridad entre idiomas ───────────────────────── */

const refKeys = new Set(enKeys.keys());
for (const [name, data] of langs) {
    if (name === "en_US") continue;
    for (const key of data.map.keys()) {
        if (!refKeys.has(key)) {
            warnings.push(`[${name}] clave extra que no existe en en_US.lang: ${key}`);
        }
    }
    for (const key of refKeys) {
        if (!data.map.has(key)) {
            problems.push(`[${name}] falta la clave: ${key}`);
        }
    }
}

/* ───────────────────────── 4b. paridad de placeholders ───────────────────────── */

/**
 * Bedrock sustituye %1$s, %2$s... en el valor de la clave. Si una traduccion
 * usa un numero distinto de placeholders que la de referencia, el texto sale
 * roto (o muestra "%2$s" en crudo). Todas las variantes deben coincidir.
 */
function placeholderSignature(value) {
    const found = String(value).match(/%\d+\$s/g) || [];
    return found.map((p) => p.replace("%", "").replace("$s", "")).sort().join(",");
}

for (const [name, data] of langs) {
    if (name === "en_US") continue;
    for (const [key, value] of data.map) {
        const ref = enKeys.get(key);
        if (ref === undefined) continue;
        const refSig = placeholderSignature(ref);
        const sig = placeholderSignature(value);
        if (refSig !== sig) {
            problems.push(
                `[${name}] placeholders distintos en "${key}": en_US=[${refSig}] ${name}=[${sig}]`,
            );
        }
    }
}

/* ───────────────────────── 5. languages.json ───────────────────────── */

const langJsonPath = join(TEXTS_DIR, "languages.json");
let declared = [];
try {
    declared = JSON.parse(readFileSync(langJsonPath, "utf8"));
    for (const name of declared) {
        if (!langs.has(name)) {
            problems.push(`languages.json declara "${name}" pero no existe ${name}.lang`);
        }
    }
    for (const name of langs.keys()) {
        if (!declared.includes(name)) {
            problems.push(`languages.json no declara "${name}" (existe el fichero)`);
        }
    }
} catch (e) {
    problems.push(`No se pudo leer languages.json: ${e.message}`);
}

/* ───────────────────────── 6. claves huerfanas ───────────────────────── */

/**
 * Claves que usa el motor de Bedrock (no los scripts) y por eso no aparecen
 * en el codigo. Se listan aqui para que el informe no las marque como
 * huerfanas por error.
 */
const ENGINE_KEYS = new Set([
    "action.interact.repair", // etiqueta de interaccion de la entidad
    "commands.udaw.cavalry.description", // descripcion del comando /udaw:cavalry
]);

const unused = [];
for (const key of refKeys) {
    if (usedKeys.has(key)) continue;
    // Las claves de item/entity/tile se usan por el juego, no por los scripts.
    if (/^(item|entity|tile)\./.test(key)) continue;
    if (/^udaw:/.test(key)) continue;
    if (ENGINE_KEYS.has(key)) continue;
    unused.push(key);
}

/* ───────────────────────── resultado ───────────────────────── */

console.log("");
console.log("  Validacion de traducciones - Undead Awakening");
console.log("  ---------------------------------------------");
console.log(`  Resource Pack : ${RP_ROOT}`);
console.log(`  Ficheros .lang: ${langFiles.length} (${langFiles.join(", ") || "ninguno"})`);
console.log(`  Scripts leidos: ${scriptFiles.length}`);
console.log(`  Claves usadas en scripts: ${usedKeys.size}`);
console.log(`  Claves en en_US.lang: ${enKeys.size}`);
console.log("");

if (unused.length) {
    console.log(`  Claves huerfanas (${unused.length}) - podrian estar obsoletas:`);
    for (const key of unused.slice(0, 40)) console.log(`    - ${key}`);
    if (unused.length > 40) console.log(`    ... y ${unused.length - 40} mas`);
    console.log("");
}

if (warnings.length) {
    console.log(`  Avisos (${warnings.length}):`);
    for (const w of warnings) console.log(`    ! ${w}`);
    console.log("");
}

if (problems.length) {
    console.log(`  ERRORES (${problems.length}):`);
    for (const p of problems) console.log(`    x ${p}`);
    console.log("");
    console.log("  RESULTADO: FALLIDO");
    console.log("");
    process.exit(1);
}

console.log("  RESULTADO: OK - todas las claves estan traducidas y en paridad");
console.log("");

export { usedKeys, enKeys, unused };
