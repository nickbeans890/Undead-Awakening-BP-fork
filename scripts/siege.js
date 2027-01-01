import { system, world, GameMode } from "@minecraft/server";

/* ================= SIEGE (asedio) =================
 * Minero y lenador se abren paso ROMPIENDO bloques; el constructor pone
 * TIERRA bajo sus pies. Quien los mueve es entities/siege_zombies.js.
 *
 * Donde se ahorra:
 * - Cada tipo de bloque se clasifica UNA vez por perfil (hasTag y typeId son
 *   llamadas al motor); el A* trabaja con numeros en una rejilla.
 * - Una ruta calculada se sigue durante varios pasos. Solo se recalcula si el
 *   objetivo se mueve, el zombi se sale de ella o el terreno cambia.
 * - Si el objetivo queda fuera de la zona de busqueda, basta con acercarse:
 *   no se gastan todos los nodos buscando una casilla inalcanzable.
 */

/** La regla mobGriefing manda: apagada, ni rompen ni construyen. */
export const canGrief = () => world.gameRules.mobGriefing;

const SIEGE_RANGE = 30;
const PREY_REFRESH = 40;       // ticks que vale el objetivo encontrado
const PREY_RETRY = 60;         // ticks hasta volver a buscar si no habia nadie
const COOLDOWN_BUILD = 20;     // el constructor puentea agresivo (1 s)
const COOLDOWN_NO_ROUTE = 100; // sin salida posible: no insistir
const COOLDOWN_BUSY = 10;      // todos los turnos de calculo ocupados
const MAX_CONCURRENT_JOBS = 3;
const JOB_TIMEOUT = 200;       // ticks: un calculo colgado libera su turno
const PLAN_LIFETIME = 200;     // ticks que se puede seguir una ruta
const PLAN_DRIFT = 2;          // bloques que se puede mover el objetivo
const NODES_PER_SLICE = 16;
const SIEGE_DEBUG = false;     // true: escribe cada paso en el log

function slog(msg) {
    if (SIEGE_DEBUG) console.warn("[siege] " + msg);
}

/* ================= CLASES DE BLOQUE ================= */

const OPEN = 1;    // aire y plantas: se atraviesa y se puede tapar
const DECOR = 2;   // antorchas, railes, cultivos: se atraviesa, no se tapa
const WATER = 3;
const LAVA = 4;
const BREAK = 5;   // este perfil lo rompe
const SOLID = 6;

const PLANTS = new Set([
    "air", "short_grass", "tall_grass", "tallgrass", "fern", "large_fern", "double_plant",
    "deadbush", "short_dry_grass", "tall_dry_grass", "bush", "firefly_bush", "leaf_litter",
    "pink_petals", "wildflowers", "yellow_flower", "red_flower", "dandelion", "poppy",
    "blue_orchid", "allium", "azure_bluet", "red_tulip", "orange_tulip", "white_tulip",
    "pink_tulip", "oxeye_daisy", "cornflower", "lily_of_the_valley", "wither_rose",
    "torchflower", "closed_eyeblossom", "open_eyeblossom", "sunflower", "lilac", "rose_bush",
    "peony", "vine", "twisting_vines", "weeping_vines", "cave_vines",
    "cave_vines_body_with_berries", "cave_vines_head_with_berries", "glow_lichen", "kelp",
    "seagrass", "snow_layer", "nether_sprouts", "crimson_roots", "warped_roots",
    "crimson_fungus", "warped_fungus", "brown_mushroom", "red_mushroom", "hanging_roots",
    "spore_blossom", "reeds",
    ...Array.from({ length: 16 }, (_, i) => `light_block_${i}`)
].map((id) => "minecraft:" + id));

const DECORATION = new Set([
    "torch", "soul_torch", "redstone_torch", "unlit_redstone_torch", "copper_torch",
    "redstone_wire", "trip_wire", "tripwire_hook", "rail", "golden_rail", "detector_rail",
    "activator_rail", "wheat", "carrots", "potatoes", "beetroot", "nether_wart"
].map((id) => "minecraft:" + id));

// Bloques que NINGUN perfil rompe jamas (seguridad)
const NEVER_BREAK = new Set([
    "minecraft:bedrock",
    "minecraft:barrier",
    "minecraft:command_block",
    "minecraft:chain_command_block",
    "minecraft:repeating_command_block",
    "minecraft:deny",
    "minecraft:allow",
    "minecraft:border_block",
    "minecraft:structure_block",
    "minecraft:structure_void",
    "minecraft:end_portal",
    "minecraft:end_gateway",
    "minecraft:nether_portal",
    "minecraft:portal"
]);

/* ================= PERFIL MINER (piedra) ================= */

const MINER_EXCLUDE_CONTAINS = [
    "_bricks",
    "_brick",
    "polished_",
    "_polished",
    "chiseled_",
    "_chiseled",
    "_block",
    "terracotta",
    "mud_brick",
    "hardened_clay"
];

const MINER_EXCLUDE_EXACT = new Set([
    "minecraft:brick_block",
    "minecraft:nether_brick",
    "minecraft:red_nether_brick",
    "minecraft:clay",
    "minecraft:packed_mud"
]);

const MINER_EXTRA = new Set([
    "minecraft:dirt",
    "minecraft:grass_block",
    "minecraft:mycelium",
    "minecraft:podzol",
    "minecraft:dirt_with_roots",
    "minecraft:farmland",
    "minecraft:gravel",
    "minecraft:sand",
    "minecraft:red_sand",
    "minecraft:soul_sand",
    "minecraft:soul_soil",
    "minecraft:deepslate",
    "minecraft:cobbled_deepslate",
    "minecraft:deepslate_coal_ore",
    "minecraft:deepslate_iron_ore",
    "minecraft:deepslate_gold_ore",
    "minecraft:deepslate_diamond_ore",
    "minecraft:deepslate_emerald_ore",
    "minecraft:deepslate_redstone_ore",
    "minecraft:deepslate_lapis_ore",
    "minecraft:deepslate_copper_ore",
    "minecraft:tuff",
    "minecraft:dripstone_block",
    "minecraft:pointed_dripstone"
]);

const MINER_TAGS = [
    "stone",
    "metal",
    "diamond_pick_diggable",
    "iron_pick_diggable",
    "stone_pick_diggable",
    "wood_pick_diggable"
];

function isBreakableMiner(block, id) {
    if (MINER_EXTRA.has(id)) return true;
    if (MINER_EXCLUDE_EXACT.has(id)) return false;
    if (MINER_EXCLUDE_CONTAINS.some((fragment) => id.includes(fragment))) return false;
    return MINER_TAGS.some((tag) => block.hasTag(tag));
}

/* ================= PERFIL WC (madera) ================= */

const WC_EXCLUDE_EXACT = new Set([
    "minecraft:bookshelf",
    "minecraft:chiseled_bookshelf",
    "minecraft:crafting_table",
    "minecraft:cartography_table",
    "minecraft:fletching_table",
    "minecraft:smithing_table",
    "minecraft:lectern",
    "minecraft:composter",
    "minecraft:loom",
    "minecraft:grindstone",
    "minecraft:jukebox",
    "minecraft:note_block",
    "minecraft:beehive",
    "minecraft:bee_nest",
    "minecraft:bamboo_mosaic",
    "minecraft:bamboo_mosaic_slab",
    "minecraft:bamboo_mosaic_stairs",
    "minecraft:chest",
    "minecraft:trapped_chest",
    "minecraft:barrel",
    "minecraft:hopper",
    "minecraft:dispenser",
    "minecraft:dropper"
]);

const WC_EXCLUDED_SUFFIXES = ["_button", "_sign"];

function isBreakableWC(block, id) {
    if (WC_EXCLUDE_EXACT.has(id)) return false;
    if (WC_EXCLUDED_SUFFIXES.some((suffix) => id.endsWith(suffix))) return false;
    if (id.endsWith("_leaves")) return true;
    try {
        if (block.getComponent("minecraft:inventory")) return false;
    } catch (_) {}
    return block.hasTag("wood") || block.hasTag("axe_item_destructible");
}

// Los troncos no DESPIERTAN al lenador (si no, se pararia en cada arbol),
// aunque puede romperlos si estan en su ruta.
const LOG = /_(log|wood|stem|hyphae)$|:(stripped_)?bamboo_block$/;

const PROFILES = {
    miner: {
        breaks: isBreakableMiner,
        anim: "animation.zombieminer.atack",
        sound: "dig.stone",
        classes: new Map()
    },
    wc: {
        breaks: isBreakableWC,
        ignores: LOG,
        anim: "animation.zombiewoodcutter.atack",
        sound: "dig.wood",
        classes: new Map()
    },
    build: { breaks: () => false, classes: new Map() }
};

function classify(profile, block) {
    // Sin bloque (chunk sin cargar): se trata como hueco, y al ir a actuar se
    // vuelve a leer.
    if (!block) return OPEN;
    const id = block.typeId;
    const known = profile.classes.get(id);
    if (known !== undefined) return known;
    let cls = SOLID;
    if (PLANTS.has(id)) cls = OPEN;
    else if (DECORATION.has(id)) cls = DECOR;
    else if (id === "minecraft:water" || id === "minecraft:flowing_water") cls = WATER;
    else if (id === "minecraft:lava" || id === "minecraft:flowing_lava") cls = LAVA;
    else if (!NEVER_BREAK.has(id)) {
        try { if (profile.breaks(block, id)) cls = BREAK; } catch (_) { return SOLID; }
    }
    profile.classes.set(id, cls);
    return cls;
}

/** Se puede atravesar andando: aire, plantas, liquidos y decoracion. */
export const isPassable = (block) => !!block && (block.isAir || block.isLiquid || PLANTS.has(block.typeId) || DECORATION.has(block.typeId));

function readBlock(dimension, x, y, z) {
    try { return dimension.getBlock({ x, y, z }); } catch (_) { return undefined; }
}

const readClass = (profile, dimension, x, y, z) => classify(profile, readBlock(dimension, x, y, z));

/* ================= DETECTOR: que tiene delante ================= */

const LOOK_STEPS = [0.5, 0.8, 1.1];
const LOOK_OFFSETS = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]];

/** true si lo primero solido que tiene ante la cara es algo que rompe. */
export function facesBreakable(zombie, profileName) {
    const profile = PROFILES[profileName];
    const dir = zombie.getViewDirection();
    const head = zombie.getHeadLocation();
    const dimension = zombie.dimension;
    const hx = Math.floor(head.x), hy = Math.floor(head.y), hz = Math.floor(head.z);
    // Los tres pasos del rayo comparten casi todas las casillas.
    const seen = new Set();
    for (const d of LOOK_STEPS) {
        const bx = Math.floor(head.x + dir.x * d);
        const by = Math.floor(head.y + dir.y * d);
        const bz = Math.floor(head.z + dir.z * d);
        for (const [ox, oy, oz] of LOOK_OFFSETS) {
            const x = bx + ox, y = by + oy, z = bz + oz;
            const key = (x - hx + 4) * 100 + (y - hy + 4) * 10 + (z - hz + 4);
            if (seen.has(key)) continue;
            seen.add(key);
            const block = readBlock(dimension, x, y, z);
            const cls = classify(profile, block);
            if (cls < BREAK) continue;
            return cls === BREAK && !profile.ignores?.test(block.typeId);
        }
    }
    return false;
}

/* ================= OBJETIVO ================= */

const SIEGE_PREY = new Set([
    "minecraft:player",
    "minecraft:villager",
    "minecraft:villager_v2",
    "minecraft:iron_golem",
    "minecraft:wandering_trader",
    "minecraft:pillager",
    "minecraft:vindicator",
    "minecraft:evoker",
    "minecraft:evocation_illager",
    "minecraft:illusioner",
    "minecraft:ravager",
    "minecraft:witch"
]);

const preyTypes = new Map(); // typeId -> es presa (la familia se consulta una vez)

function isPrey(entity) {
    const id = entity.typeId;
    let prey = preyTypes.get(id);
    if (prey === undefined) {
        prey = SIEGE_PREY.has(id) || entity.matches({ families: ["illager"] });
        preyTypes.set(id, prey);
    }
    if (!prey) return false;
    return id !== "minecraft:player" || entity.matches({ excludeGameModes: [GameMode.Creative, GameMode.Spectator] });
}

function searchPrey(zombie) {
    const from = zombie.location;
    const candidates = zombie.dimension.getEntities({
        location: from,
        maxDistance: SIEGE_RANGE,
        excludeFamilies: ["zombie"],
        excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow"]
    });
    let best = null;
    let bestDist = Infinity;
    for (const entity of candidates) {
        try {
            if (!isPrey(entity)) continue;
            const at = entity.location;
            const dist = (at.x - from.x) ** 2 + (at.y - from.y) ** 2 + (at.z - from.z) ** 2;
            if (dist < bestDist) { bestDist = dist; best = entity; }
        } catch (_) {}
    }
    return best;
}

/** Presa mas cercana. La busqueda se reutiliza unos segundos. */
export function getPrey(zombie, state) {
    const tick = system.currentTick;
    if (tick >= state.preyUntil || (state.prey && !state.prey.isValid)) {
        state.prey = searchPrey(zombie);
        state.preyUntil = tick + (state.prey ? PREY_REFRESH : PREY_RETRY);
    }
    return state.prey;
}

/* ================= ESTADO POR ZOMBI ================= */

export function createState() {
    return {
        next: 0,          // tick de la proxima revision
        lookSince: 0,     // desde cuando mira un bloque rompible
        ready: 0,         // tick en el que puede volver a actuar
        prey: null,
        preyUntil: 0,
        plan: null,       // { path, goal, until }
        left: Infinity,   // lo que faltaba al final de la ultima ruta parcial
        history: [],      // ultimas 3 posiciones, cada 40 ticks o mas
        historyTick: -40,
        stuck: false,
        rescue: false     // atascado: el proximo paso puede ser un teleport
    };
}

const activeJobs = new Map(); // entityId -> { job, tick }

export function forgetZombie(id) {
    const active = activeJobs.get(id);
    if (!active) return;
    try { system.clearJob(active.job); } catch (_) {}
    activeJobs.delete(id);
}

/** Hay turno para calcular una ruta de este zombi. */
function canSearch(id) {
    const tick = system.currentTick;
    for (const [other, active] of activeJobs) {
        if (tick - active.tick > JOB_TIMEOUT) forgetZombie(other);
    }
    return activeJobs.size < MAX_CONCURRENT_JOBS && !activeJobs.has(id);
}

const floorOf = (at) => ({ x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) });
const samePlace = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;
const gap = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z));

function updateStuck(state, here) {
    const tick = system.currentTick;
    if (tick - state.historyTick < 40) return;
    state.historyTick = tick;
    state.history = [...state.history, here].slice(-3);
    state.stuck = state.history.length === 3 && state.history.every((p) => samePlace(p, here));
}

/* ================= A* ================= */

// dx, dy, dz y coste base
const MOVES = [
    [1, 0, 0, 1], [-1, 0, 0, 1], [0, 0, 1, 1], [0, 0, -1, 1],
    [0, 1, 0, 1.5],
    [1, 1, 0, 1.3], [-1, 1, 0, 1.3], [0, 1, 1, 1.3], [0, 1, -1, 1.3],
    [1, -1, 0, 1.3], [-1, -1, 0, 1.3], [0, -1, 1, 1.3], [0, -1, -1, 1.3]
];
const BREAK_COST = 4;
const UP = 8;
const DOWN = 6;

/** Cola de prioridad: monticulo binario de [f, casilla]. */
function createHeap() {
    const cost = [];
    const cell = [];
    return {
        get size() { return cell.length; },
        push(f, value) {
            let i = cell.length;
            cost.push(f);
            cell.push(value);
            while (i > 0) {
                const up = (i - 1) >> 1;
                if (cost[up] <= f) break;
                cost[i] = cost[up];
                cell[i] = cell[up];
                i = up;
            }
            cost[i] = f;
            cell[i] = value;
        },
        pop() {
            const top = cell[0];
            const f = cost.pop();
            const value = cell.pop();
            const n = cell.length;
            if (n > 0) {
                let i = 0;
                for (;;) {
                    let child = 2 * i + 1;
                    if (child >= n) break;
                    if (child + 1 < n && cost[child + 1] < cost[child]) child++;
                    if (cost[child] >= f) break;
                    cost[i] = cost[child];
                    cell[i] = cell[child];
                    i = child;
                }
                cost[i] = f;
                cell[i] = value;
            }
            return top;
        }
    };
}

/**
 * Busca una ruta en una zona alrededor de `start` y la entrega a `done`
 * (casillas desde `start`, o null) con lo que faltaria al final de ella (0 si
 * llega). options:
 *   profile, radius, maxNodes
 *   needsFloor: solo pisa sobre bloques (minero y lenador). El constructor no
 *   lo necesita, porque pone el suelo.
 */
function* searchPath(dimension, start, goal, options, alive, done) {
    const { profile, radius, maxNodes, needsFloor } = options;
    const side = 2 * radius + 1;
    const layer = side * side;
    const minX = start.x - radius, minZ = start.z - radius;
    const minY = Math.max(-64, start.y - DOWN), maxY = Math.min(320, start.y + UP);
    // Una capa mas por debajo (suelo) y tres por encima (cabeza).
    const baseY = minY - 1;
    const cells = layer * (maxY - minY + 5);

    const classes = new Uint8Array(cells);   // 0 = sin leer
    const reached = new Float32Array(cells); // coste + 1; 0 = sin visitar
    const parent = new Int32Array(cells);    // casilla anterior + 1
    const closed = new Uint8Array(cells);

    const indexOf = (x, y, z) => (y - baseY) * layer + (z - minZ) * side + (x - minX);
    const classAt = (x, y, z) => {
        const i = indexOf(x, y, z);
        return classes[i] || (classes[i] = readClass(profile, dimension, x, y, z));
    };
    /** Bloques que hay que romper para caber, o -1 si no se puede. */
    const clearance = (x, y, z, height) => {
        let broken = 0;
        for (let i = 0; i < height; i++) {
            const cls = classAt(x, y + i, z);
            if (cls === SOLID || cls === LAVA) return -1;
            if (cls === BREAK) broken++;
        }
        return broken;
    };
    // Lo cerca que queda del objetivo; decide la mejor ruta parcial.
    const remaining = (x, y, z) => Math.hypot(x - goal.x, z - goal.z) + Math.abs(y - goal.y) * 1.2;
    // Estimacion para el A*: se anda en cruz, y una escalera cuesta 1.3.
    const estimate = (x, y, z) => Math.abs(x - goal.x) + Math.abs(z - goal.z) + Math.abs(y - goal.y) * 0.3;

    const startIndex = indexOf(start.x, start.y, start.z);
    const startRemaining = remaining(start.x, start.y, start.z);
    const inside = Math.abs(goal.x - start.x) <= radius && Math.abs(goal.z - start.z) <= radius && goal.y >= minY && goal.y <= maxY;
    const goalIndex = inside ? indexOf(goal.x, goal.y, goal.z) : -1;
    // Objetivo fuera de la zona: vale con haberse acercado hasta el borde.
    const closeEnough = inside ? -1 : startRemaining - (radius - 1);

    const open = createHeap();
    open.push(0, startIndex);
    reached[startIndex] = 1;
    let bestIndex = startIndex;
    let bestRemaining = startRemaining;
    let expanded = 0;
    let arrived = false;

    while (open.size > 0 && expanded < maxNodes) {
        const current = open.pop();
        if (closed[current]) continue;
        closed[current] = 1;
        if (++expanded % NODES_PER_SLICE === 0) {
            yield;
            if (!alive()) return;
        }
        const x = minX + (current % side);
        const z = minZ + (Math.floor(current / side) % side);
        const y = baseY + Math.floor(current / layer);

        if (current === goalIndex || (!inside && remaining(x, y, z) <= closeEnough)) {
            bestIndex = current;
            arrived = true;
            break;
        }
        const cost = reached[current];
        for (const [dx, dy, dz, base] of MOVES) {
            const nx = x + dx, ny = y + dy, nz = z + dz;
            if (Math.abs(nx - start.x) > radius || Math.abs(nz - start.z) > radius || ny < minY || ny > maxY) continue;
            const index = indexOf(nx, ny, nz);
            if (closed[index]) continue;
            if (needsFloor && classAt(nx, ny - 1, nz) < BREAK) continue;
            if (dy === 1 && base === 1.3 && clearance(x, y, z, 3) < 0) continue;
            const broken = clearance(nx, ny, nz, dy === -1 ? 3 : 2);
            if (broken < 0) continue;

            const total = cost + base + broken * BREAK_COST;
            if (reached[index] !== 0 && total >= reached[index]) continue;
            reached[index] = total;
            parent[index] = current + 1;
            const left = remaining(nx, ny, nz);
            if (left < bestRemaining) { bestRemaining = left; bestIndex = index; }
            // El 1 % de la distancia real deshace empates a favor de ir recto.
            open.push(total + estimate(nx, ny, nz) + left * 0.01, index);
        }
    }
    if (bestIndex === startIndex) { done(null); return; }

    const path = [];
    for (let i = bestIndex; ; i = parent[i] - 1) {
        path.push({
            x: minX + (i % side),
            y: baseY + Math.floor(i / layer),
            z: minZ + (Math.floor(i / side) % side)
        });
        if (i === startIndex) break;
    }
    done(path.reverse(), arrived ? 0 : bestRemaining);
}

const MINE_SEARCH = { radius: 8, maxNodes: 250, needsFloor: true };
const BUILD_SEARCH = { radius: 16, maxNodes: 400, needsFloor: false, profile: PROFILES.build };

/** Calcula una ruta en segundo plano y la deja en state.plan. */
function startSearch(zombie, state, here, target, options, onReady) {
    const goal = floorOf(target.location);
    const id = zombie.id;
    const generator = searchPath(zombie.dimension, here, goal, options, () => zombie.isValid, (path, left) => {
        activeJobs.delete(id);
        if (!zombie.isValid) return;
        state.plan = path && { path, goal, until: system.currentTick + PLAN_LIFETIME };
        onReady();
        // Dos busquedas seguidas que no acercan mas: esta encerrado, que espere.
        if (!path || (left > 0 && left > state.left - 0.5)) {
            state.ready = system.currentTick + COOLDOWN_NO_ROUTE;
            slog(zombie.typeId + " sin ruta");
        }
        state.left = path && left > 0 ? left : Infinity;
    });
    const active = { job: undefined, tick: system.currentTick };
    activeJobs.set(id, active);
    active.job = system.runJob((function* () {
        // Pase lo que pase, el turno se libera.
        try { yield* generator; } finally { if (activeJobs.get(id) === active) activeJobs.delete(id); }
    })());
}

/** Siguiente casilla de la ruta guardada, o null si ya no sirve. */
function nextStep(state, here, target) {
    const plan = state.plan;
    if (!plan) return null;
    if (system.currentTick >= plan.until || gap(plan.goal, floorOf(target.location)) > PLAN_DRIFT) return null;
    const at = plan.path.findIndex((p) => samePlace(p, here));
    return at < 0 ? null : plan.path[at + 1] ?? null;
}

/* ================= HELPERS DE ACCION ================= */

function lookAtPrey(zombie, target) {
    try { zombie.lookAt(target.getHeadLocation()); } catch (_) {}
}

function advanceTo(zombie, step, lift, target) {
    try {
        zombie.teleport({ x: step.x + 0.5, y: step.y + lift, z: step.z + 0.5 }, { facingLocation: target.location });
        zombie.addEffect("slowness", 19, { amplifier: 255, showParticles: false });
    } catch (_) {}
}

/* ================= MINAR (miner + wc) ================= */

/**
 * Un paso de asedio: romper lo que estorba en la siguiente casilla y avanzar.
 * Devuelve true si ha actuado o ha empezado a calcular.
 */
export function siegeMineStep(zombie, state, profileName) {
    if (!zombie.isOnGround) return false;
    const target = getPrey(zombie, state);
    if (!target) return false;
    const profile = PROFILES[profileName];
    const here = floorOf(zombie.location);
    updateStuck(state, here);

    const step = nextStep(state, here, target);
    if (step && mineInto(zombie, state, profile, here, step, target)) return true;
    state.plan = null;

    if (!canSearch(zombie.id)) {
        state.ready = system.currentTick + COOLDOWN_BUSY;
        return false;
    }
    startSearch(zombie, state, here, target, { ...MINE_SEARCH, profile }, () => {
        if (!target.isValid) return;
        // El calculo puede tardar: el zombi quiza ya se ha movido.
        const now = floorOf(zombie.location);
        const first = nextStep(state, now, target);
        if (!first || !mineInto(zombie, state, profile, now, first, target)) lookAtPrey(zombie, target);
    });
    return true;
}

/** false si el terreno ha cambiado y la ruta ya no vale. */
function mineInto(zombie, state, profile, here, step, target) {
    const { dimension } = zombie;
    const height = step.y < here.y ? 3 : 2;
    const cells = [];
    for (let i = 0; i < height; i++) cells.push([step.x, step.y + i, step.z]);
    const climbs = step.y > here.y && (step.x !== here.x || step.z !== here.z);
    if (climbs) cells.unshift([here.x, here.y + 2, here.z]);

    if (readClass(profile, dimension, step.x, step.y - 1, step.z) < BREAK) return false;
    const toBreak = [];
    for (const [x, y, z] of cells) {
        const cls = readClass(profile, dimension, x, y, z);
        if (cls === SOLID || cls === LAVA) return false;
        if (cls === BREAK) toBreak.push([x, y, z]);
    }

    const rescue = state.rescue || state.stuck;
    if (toBreak.length > 0) {
        // La ruta se calcula en varios ticks: la regla pudo cambiar mientras
        if (!canGrief()) return false;
        for (const [x, y, z] of toBreak) {
            try { dimension.runCommand(`setblock ${x} ${y} ${z} air destroy`); } catch (_) {}
        }
        state.rescue = false;
        state.stuck = false;
        state.history = [];
        try { zombie.playAnimation(profile.anim); } catch (_) {}
        try { dimension.playSound(profile.sound, step); } catch (_) {}
        slog(zombie.typeId + " rompe y avanza");
        // TP tras romper: es lo que los hace ver decididos (avanza al hueco)
        system.runTimeout(() => {
            if (zombie.isValid && target.isValid) advanceTo(zombie, step, 0, target);
        }, 2);
        return true;
    }
    if (rescue) {
        // Nada que romper y no se mueve: empujon a la siguiente casilla.
        state.rescue = false;
        state.stuck = false;
        state.history = [];
        slog(zombie.typeId + " atascado, teleport");
        advanceTo(zombie, step, 0, target);
        return true;
    }
    lookAtPrey(zombie, target);
    return true;
}

/* ================= CONSTRUIR (shovel) ================= */

export function siegeBuildStep(zombie, state, buildAnim) {
    if (!zombie.isOnGround) return;
    const target = getPrey(zombie, state);
    if (!target) { state.ready = state.preyUntil; return; }
    state.ready = system.currentTick + COOLDOWN_BUILD;

    const here = floorOf(zombie.location);
    // Cuerpo a cuerpo: ya no hay nada que puentear.
    if (gap(here, floorOf(target.location)) <= 1) return;

    const step = nextStep(state, here, target);
    if (step && buildInto(zombie, step, target, buildAnim)) return;
    if (!step && walksAlongPlan(zombie, state, here, target)) return;
    state.plan = null;

    if (!canSearch(zombie.id)) {
        state.ready = system.currentTick + COOLDOWN_BUSY;
        return;
    }
    startSearch(zombie, state, here, target, BUILD_SEARCH, () => {
        if (!target.isValid) return;
        const first = nextStep(state, floorOf(zombie.location), target);
        if (!first || !buildInto(zombie, first, target, buildAnim)) lookAtPrey(zombie, target);
    });
}

/** El zombi camina junto a su ruta por suelo firme: no hace falta recalcular. */
function walksAlongPlan(zombie, state, here, target) {
    const plan = state.plan;
    if (!plan || system.currentTick >= plan.until || gap(plan.goal, floorOf(target.location)) > PLAN_DRIFT) return false;
    let near = -1;
    plan.path.forEach((p, i) => { if (gap(p, here) <= 1) near = i; });
    const step = plan.path[near + 1];
    if (near < 0 || !step) return false;
    return readClass(PROFILES.build, zombie.dimension, step.x, step.y - 1, step.z) === SOLID;
}

/** Pone suelo bajo la siguiente casilla si falta. false: la ruta ya no vale. */
function buildInto(zombie, step, target, buildAnim) {
    const { dimension } = zombie;
    const height = step.y < Math.floor(zombie.location.y) ? 3 : 2;
    for (let i = 0; i < height; i++) {
        const cls = readClass(PROFILES.build, dimension, step.x, step.y + i, step.z);
        if (cls === SOLID || cls === LAVA) return false;
    }
    const at = { x: step.x, y: step.y - 1, z: step.z };
    const support = readBlock(dimension, at.x, at.y, at.z);
    if (!support) return false;
    const cls = classify(PROFILES.build, support);
    if (cls === SOLID || cls === DECOR) {
        // Hay suelo (o algo decorativo que no se tapa): camina la IA normal.
        lookAtPrey(zombie, target);
        return true;
    }
    if (!canGrief()) return false;
    try {
        if (dimension.getEntitiesAtBlockLocation(at).some((e) => e.id !== zombie.id)) return true;
        support.setType("minecraft:dirt");
    } catch (_) { return false; }
    try { dimension.playSound("use.gravel", at); } catch (_) {}
    try { zombie.playAnimation(buildAnim); } catch (_) {}
    slog(zombie.typeId + " pone y avanza");
    advanceTo(zombie, step, 0.05, target);
    return true;
}
