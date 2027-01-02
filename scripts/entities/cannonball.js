/* La bala rasa del canon del jugador: al tocar tierra o un muro hiere a los que
 * estan cerca, deja el sitio abollado y, si llega rasante, rebota y sigue.
 *
 *   suelo blando   un hoyo de un bloque y la tierra de alrededor hundida
 *   suelo duro     el centro queda en media losa y lo de alrededor, agrietado
 *   muro           el primer impacto lo agrieta; el segundo en el mismo sitio lo rompe
 *   madera, cristal y hojas   los atraviesa
 *
 * Los bloques solo cambian si la regla mobGriefing lo permite. */

import { world, system, Direction, EntityComponentTypes } from "@minecraft/server";
import { impactDust, woodSplinters } from "../fx.js";
import { canGrief } from "../siege.js";

const BALL_ID = "udaw:cannonbullet";
const SLUG = "udaw:slug", SPENT = "udaw:cratered";
const SHOOTER = "udaw:shooter", HEADING = "udaw:heading", BOUNCES = "udaw:bounces";

// ───────── Ajustes ─────────
const DAMAGE = [10, 7, 5, 3];           // en area, segun los rebotes que lleve
const RADIUS = 3;
const SPEEDS = [1.5, 1.05, 0.65];       // bloques por tick al salir de cada rebote
const STEEP = 0.64;                     // mas de punta que esto (unos 40 grados) se clava
const LIFT = [0.2, 0.42];               // cuanto sube al rebotar, como minimo y como maximo
const PIERCE = 0.7;                     // tras atravesar madera o cristal sigue a esta velocidad

// ───────── Bloques ─────────
const m = (...ids) => ids.map((id) => `minecraft:${id}`);
const SOIL = new Set(m("grass_block", "dirt", "coarse_dirt", "podzol", "mycelium", "farmland", "dirt_with_roots", "grass_path"));
const LOOSE = new Set(m("sand", "red_sand", "gravel", "mud", "snow", "clay", "soul_sand", "soul_soil"));     // se traga la bala
const PLANTS = new Set(m("short_grass", "tall_grass", "fern", "large_fern", "short_dry_grass", "tall_dry_grass", "deadbush", "snow_layer", "leaf_litter",
    "poppy", "dandelion", "cornflower", "oxeye_daisy", "azure_bluet", "allium", "wheat", "carrots", "potatoes", "beetroot"));
const CRACKS = Object.fromEntries(Object.entries({
    stone: "cobblestone", smooth_stone: "cobblestone", stone_bricks: "cracked_stone_bricks", chiseled_stone_bricks: "cracked_stone_bricks",
    deepslate: "cobbled_deepslate", polished_deepslate: "cobbled_deepslate", deepslate_bricks: "cracked_deepslate_bricks", deepslate_tiles: "cracked_deepslate_tiles",
    polished_blackstone: "blackstone", polished_blackstone_bricks: "cracked_polished_blackstone_bricks", nether_brick: "cracked_nether_bricks",
    polished_andesite: "andesite", polished_diorite: "diorite", polished_granite: "granite", polished_tuff: "tuff", smooth_sandstone: "sandstone", smooth_red_sandstone: "red_sandstone"
}).map(([a, b]) => [`minecraft:${a}`, `minecraft:${b}`]));
const HALVES = Object.fromEntries(Object.entries({
    cobblestone: "cobblestone", mossy_cobblestone: "mossy_cobblestone", cracked_stone_bricks: "stone_brick", mossy_stone_bricks: "mossy_stone_brick",
    cobbled_deepslate: "cobbled_deepslate", cracked_deepslate_bricks: "deepslate_brick", cracked_deepslate_tiles: "deepslate_tile",
    blackstone: "blackstone", cracked_polished_blackstone_bricks: "polished_blackstone_brick", cracked_nether_bricks: "nether_brick",
    andesite: "andesite", diorite: "diorite", granite: "granite", tuff: "tuff", sandstone: "sandstone", red_sandstone: "red_sandstone",
    brick_block: "brick", mud_bricks: "mud_brick"
}).map(([a, b]) => [`minecraft:${a}`, `minecraft:${b}_slab`]));
const RUBBLE = new Set(Object.values(HALVES));
const WOOD = /^minecraft:(?!.*(chest|barrel|door|bed|sign|table)).*(planks|_log|_wood|fence|fence_gate|(oak|spruce|birch|jungle|acacia|mangrove|cherry|bamboo)_(slab|stairs))$/;
const BRITTLE = /^minecraft:(?!tinted).*(glass|glass_pane|leaves|leaves_flowered)$/;

const attempt = (fn) => { try { return fn(); } catch (_) { return undefined; } };
const length = (v) => Math.hypot(v.x, v.y, v.z);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const NORMALS = {
    [Direction.Up]: { x: 0, y: 1, z: 0 }, [Direction.Down]: { x: 0, y: -1, z: 0 },
    [Direction.North]: { x: 0, y: 0, z: -1 }, [Direction.South]: { x: 0, y: 0, z: 1 },
    [Direction.West]: { x: -1, y: 0, z: 0 }, [Direction.East]: { x: 1, y: 0, z: 0 }
};

const blockAt = (dimension, c) => attempt(() => dimension.getBlock(c));
const smash = (dimension, { x, y, z }) => attempt(() => dimension.runCommand(`setblock ${x} ${y} ${z} air destroy`));
const isPlant = (block) => PLANTS.has(block?.typeId);

// ───────── Destrozos ─────────
/** Un bloque de los de alrededor. */
function dent(dimension, c) {
    const block = blockAt(dimension, c), id = block?.typeId;
    if (!id) return;
    if (CRACKS[id]) attempt(() => block.setType(CRACKS[id]));
    else if (BRITTLE.test(id)) smash(dimension, c);
    else if (SOIL.has(id)) {
        const up = { x: c.x, y: c.y + 1, z: c.z }, above = blockAt(dimension, up);
        if (isPlant(above)) smash(dimension, up);
        else if (!above?.isAir) return;
        // El camino de tierra es un poco mas bajo que un bloque: el suelo queda hundido
        attempt(() => block.setType(Math.random() < 0.55 ? "minecraft:grass_path" : "minecraft:coarse_dirt"));
    }
}

/** Abolla donde ha dado. Devuelve true si la bala lo ha atravesado. */
function wreck(dimension, c, normal) {
    const block = blockAt(dimension, c), id = block?.typeId;
    if (!id) return false;
    const floor = normal.y > 0;
    const around = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        if (!a && !b) continue;
        if (a && b && Math.random() < 0.5) continue;         // las esquinas, a veces: que no salga un cuadrado
        around.push(normal.y ? { x: c.x + a, y: c.y, z: c.z + b } : normal.x ? { x: c.x, y: c.y + a, z: c.z + b } : { x: c.x + a, y: c.y + b, z: c.z });
    }

    if (WOOD.test(id) || BRITTLE.test(id)) {
        if (WOOD.test(id)) woodSplinters(dimension, { x: c.x + 0.5, y: c.y + 0.5, z: c.z + 0.5 }, normal);
        smash(dimension, c);
        for (const n of around) if (BRITTLE.test(blockAt(dimension, n)?.typeId ?? "")) smash(dimension, n);
        return true;
    }
    if (SOIL.has(id) || LOOSE.has(id)) {
        smash(dimension, c);
        if (floor) {
            const below = blockAt(dimension, { x: c.x, y: c.y - 1, z: c.z });
            if (SOIL.has(below?.typeId)) attempt(() => below.setType("minecraft:coarse_dirt"));
        }
    } else if (RUBBLE.has(id)) smash(dimension, c);
    else if (floor) {
        const half = HALVES[CRACKS[id] ?? id];
        if (half) attempt(() => block.setType(half));
    } else if (CRACKS[id]) attempt(() => block.setType(CRACKS[id]));
    else if (HALVES[id]) smash(dimension, c);
    for (const n of around) dent(dimension, n);
    return false;
}

function hurtAround(ball, shooter, at, damage) {
    for (const e of ball.dimension.getEntities({ location: at, maxDistance: RADIUS, excludeTypes: ["minecraft:item", "minecraft:xp_orb", "udaw:cannon", BALL_ID] })) {
        if (e.id === shooter?.id) continue;
        attempt(() => e.applyDamage(damage, { damagingProjectile: ball, damagingEntity: shooter }));
    }
}

// ───────── Impacto y rebote ─────────
/** `way`: hacia donde iba. `block`, `normal`: el bloque tocado y su cara. */
function impact(ball, at, way, block, normal) {
    if (ball.hasTag(SPENT)) return;
    ball.addTag(SPENT);
    const { dimension } = ball, bounces = ball.getDynamicProperty(BOUNCES) ?? 0;
    const shooter = attempt(() => world.getEntity(ball.getDynamicProperty(SHOOTER)));
    const size = length(way), d = size > 0.01 ? { x: way.x / size, y: way.y / size, z: way.z / size } : { x: 0, y: -1, z: 0 };
    const id = attempt(() => block.typeId), into = -dot(d, normal);

    hurtAround(ball, shooter, at, DAMAGE[bounces] ?? 3);
    impactDust(dimension, at);
    attempt(() => dimension.playSound("random.explode", at, { volume: 0.5, pitch: 1.5 }));
    const through = canGrief() && wreck(dimension, block.location, normal);

    const speed = SPEEDS[bounces];
    let next;
    if (speed && through) next = { x: d.x * PIERCE, y: d.y * PIERCE, z: d.z * PIERCE };
    else if (speed && normal.y > 0 && into < STEEP && !LOOSE.has(id)) {
        const flat = Math.hypot(d.x, d.z), lift = Math.min(LIFT[1], Math.max(LIFT[0], into * 0.7));
        next = { x: d.x / flat * speed, y: lift, z: d.z / flat * speed };
    }
    if (next) {
        const from = through ? at : { x: at.x, y: at.y + 0.3, z: at.z };
        attempt(() => launch(dimension, from, next, shooter, bounces + 1));
    }
    attempt(() => ball.remove());
}

function launch(dimension, at, velocity, shooter, bounces) {
    const ball = dimension.spawnEntity(BALL_ID, at);
    prepareSlug(ball, shooter, velocity, bounces);
    const projectile = ball.getComponent(EntityComponentTypes.Projectile);
    if (shooter) attempt(() => { projectile.owner = shooter; });
    projectile.airInertia = 0.99;
    projectile.gravity = 0.05;
    projectile.shoot(velocity);
}

/** Marca una bala recien salida como rasa. `way`: hacia donde va. */
export function prepareSlug(ball, shooter, way, bounces = 0) {
    ball.addTag(SLUG);
    if (shooter) ball.setDynamicProperty(SHOOTER, shooter.id);
    ball.setDynamicProperty(HEADING, way);
    ball.setDynamicProperty(BOUNCES, bounces);
}

/** Por si el juego no avisa del choque: bullet_trail.js llama aqui al verla parada. */
export function slugStopped(ball) {
    if (ball.typeId !== BALL_ID || !ball.hasTag(SLUG) || ball.hasTag(SPENT)) return;
    const way = ball.getDynamicProperty(HEADING), at = ball.location, size = length(way) || 1;
    const look = { x: way.x / size, y: way.y / size, z: way.z / size };
    for (const [from, to] of [[at, look], [{ x: at.x, y: at.y + 0.3, z: at.z }, { x: 0, y: -1, z: 0 }]]) {
        const hit = ball.dimension.getBlockFromRay(from, to, { maxDistance: 1.5, includePassableBlocks: false });
        if (hit) { impact(ball, at, way, hit.block, NORMALS[hit.face]); return; }
    }
}

try {
    world.afterEvents.projectileHitBlock.subscribe((ev) => {
        const ball = ev.projectile;
        if (!ball?.isValid || ball.typeId !== BALL_ID || !ball.hasTag(SLUG)) return;
        const { block, face } = ev.getBlockHit(), normal = NORMALS[face];
        // Si la direccion que da el juego no cuadra con la cara tocada, vale la del disparo
        const way = length(ev.hitVector) > 0.01 && dot(ev.hitVector, normal) < 0 ? ev.hitVector : ball.getDynamicProperty(HEADING);
        const { location } = ev;
        system.run(() => { try { if (ball.isValid) impact(ball, location, way, block, normal); } catch (error) { console.warn(`[Cannon] ${error}`); } });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.projectileHitBlock: ${error}`);
}
