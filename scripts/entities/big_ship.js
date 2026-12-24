import { world, system, Player, GameMode, MolangVariableMap } from "@minecraft/server";
import { cannonBlast, woodSplinters } from "../fx.js";
import { t, raw } from "../i18n.js";

// ───────────────────────── Configuración ─────────────────────────
const SHIP_ID = "udaw:big_ship";
const HOSTILE_SHIP_ID = "udaw:big_ship_hostile";
const SHIP_IDS = new Set([SHIP_ID, HOSTILE_SHIP_ID]);
const DECK_ID = "udaw:ship_deck";
const BULLET_ID = "udaw:cannonbullet";
const HOSTILE_BULLET_ID = "udaw:pillagercannonbullet";
const FLINT_ITEM = "minecraft:flint_and_steel";
const DIMENSIONS = ["overworld", "nether", "the_end"];
const CREW_ID = "udaw:pillager_crew";
const CREW_TAG_PREFIX = "udaw_ship_crew:";
const CREW_COUNT = 6;
const OWNER_PREFIX = "udaw_owner:";
const HOSTILE_RANGE = 160;
const HOSTILE_FIRE_RANGE = 60;
const HOSTILE_APPROACH = 64;
const HOSTILE_STANDOFF = 38;
const HOSTILE_RELOAD = 160;
const HOSTILE_CRIPPLE = 140;
const HOSTILE_TURN_SCALE = 2.6;

// Movimiento (drive corre cada 2 ticks)
const MAX_SPEED = 0.34;
const MAX_REVERSE = 0.14;
const ACCEL = 0.02;          // aumento de velocidad por paso al acelerar
const COAST_DRAG = 0.96;     // factor por paso cuando sueltas el acelerador
const LATERAL_GRIP = 0.4;    // qué tan rápido se corrige el derrape (0 = patina, 1 = sobre rieles)
const TURN_REST = 0.9;       // grados por paso con el barco casi parado
const TURN_FULL = 0.32;      // grados por paso a velocidad máxima
const TURN_SMOOTH = 0.25;    // suavizado del giro (0.1 = muy pesado, 1 = instantáneo)
const MOVE_EPS = 0.03;

// Cubierta
const PAD_SPOTS = [
    { key: "bow", y: 4.0, z: 6.5 },
    { key: "stern", y: 4.7, z: -7.0 }
];
const PAD_HALF = 2.4;

// Cañones
const CANNON_OFFSETS = [-0.06, -2.31, -4.44]; // posición de cada cañón a lo largo del barco (proa → popa), medida en el modelo
const SIDE_OFFSET = 3.8;
const DECK_Y = 1.5;
// Ticks entre cañón y cañón. Tras un golpe, una entidad ignora otro igual durante
// 10 ticks: con 11 pueden contar las tres balas del jugador.
const SALVO_GAP = 11;
const HOSTILE_SALVO_GAP = 4;
const ANIM_DELAY = 4;                // ticks entre la animación y el primer disparo
const RELOAD = 240;                  // recarga por costado, en ticks
const CREW_RELOAD = 0.15;            // cada jugador de más a bordo la acorta un 15 %...
const CREW_RELOAD_MAX = 3;           // ...hasta tres
const AIM_LIMIT = Math.cos((65 * Math.PI) / 180); // más allá no hay costado al que apuntar
const BULLET_SPEED = 2.5;
const BULLET_GRAVITY = 0.05;         // gravedad de tu bala (blocks/tick²). Pon 0 si no cae
const ARC_YAW = (40 * Math.PI) / 180;      // cuánto puede girar cada cañón hacia proa o popa
const PITCH_MIN = (-12 * Math.PI) / 180;
const PITCH_MAX = (45 * Math.PI) / 180;
const AIM_RANGE = 120;
const HUD_INTERVAL = 10;
const MESSAGE_TIME = 30;             // ticks que un aviso tapa el indicador
const SHIP_HEALTH = 400;
const REPAIR_AMOUNT = 20;            // vida por cada tablón, lingote o lana
const REPAIR_GAP = 5;
const DAMAGED = 0.5;                 // por debajo echa humo
const CRITICAL = 0.25;               // por debajo arde y navega más lento
const CRITICAL_SPEED = 0.7;
const RECOIL = 0.02;
const SIDE_ANIM = { 1: "animation.ship.shoot_lf", "-1": "animation.ship.shoot_rh" }; // +1 = costado izquierdo; cámbialos si salen invertidos
const SIDE_NAME = { 1: "udaw.ship.side.port", "-1": "udaw.ship.side.starboard" };

// ───────────────────────── Estado ─────────────────────────
// id del barco -> { ship, turn, moving, pads, last, reload, invalid }
const ships = new Map();
const orphans = new Map();

// ───────────────────────── Utilidades ─────────────────────────
function isAlive(entity) {
    try {
        return !!entity && entity.isValid;
    } catch (_) {
        return false;
    }
}

const wrapDegrees = (deg) => ((deg % 360) + 360) % 360;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function ownerOf(ship) {
    try {
        const tag = ship.getTags().find((t) => t.startsWith(OWNER_PREFIX));
        return tag ? tag.slice(OWNER_PREFIX.length) : undefined;
    } catch (_) {
        return undefined;
    }
}

function canPilot(ship, player) {
    const owner = ownerOf(ship);
    return !owner || owner === player.id;
}

function crewTag(ship) {
    return CREW_TAG_PREFIX + ship.id;
}

function yawOf(ship) {
    try {
        const r = ship.getRotation();
        return Number.isFinite(r.y) ? r.y : 0;
    } catch (_) {
        return 0;
    }
}

function forwardOf(ship) {
    const rad = (yawOf(ship) * Math.PI) / 180;
    return { x: -Math.sin(rad), z: Math.cos(rad) };
}

function pilotOf(ship) {
    try {
        const rideable = ship.getComponent("minecraft:rideable");
        if (!rideable) return undefined;
        const riders = rideable.getRiders();
        if (!riders) return undefined;
        const pilot = riders[rideable.controllingSeat ?? 0];
        return pilot instanceof Player ? pilot : undefined;
    } catch (_) {
        return undefined;
    }
}

function ridersOf(ship) {
    try {
        return ship.getComponent("minecraft:rideable")?.getRiders() ?? [];
    } catch (_) {
        return [];
    }
}

const playersAboard = (ship) => ridersOf(ship).filter((rider) => rider instanceof Player);

function readInput(player) {
    try {
        const move = player.inputInfo?.getMovementVector?.();
        if (!move) return { throttle: 0, steer: 0 };
        return {
            throttle: move.y > 0.15 ? 1 : move.y < -0.15 ? -1 : 0,
            steer: move.x > 0.15 ? 1 : move.x < -0.15 ? -1 : 0
        };
    } catch (_) {
        return { throttle: 0, steer: 0 };
    }
}

function register(ship) {
    let s = ships.get(ship.id);
    if (!s) {
        s = { ship, dim: ship.dimension, turn: 0, moving: undefined, pads: {}, last: {}, reload: {}, invalid: 0, target: undefined, freeCrew: [], hostileSide: 1, targetUntil: 0, quietUntil: 0, repairAt: 0, hull: 1 };
        ships.set(ship.id, s);
    } else if (!isAlive(s.ship)) {
        s.ship = ship;
        s.dim = ship.dimension;
        s.pads = {};
        s.last = {};
    }
    return s;
}

function nearestPlayer(ship) {
    let list = [];
    try {
        list = ship.dimension.getPlayers({ location: ship.location, maxDistance: HOSTILE_RANGE });
    } catch (_) {
        return undefined;
    }

    let best;
    let bestDist = Infinity;
    for (const player of list) {
        try {
            const mode = player.getGameMode();
            if (mode === GameMode.Creative || mode === GameMode.Spectator) continue;
            const dx = player.location.x - ship.location.x;
            const dz = player.location.z - ship.location.z;
            const d = Math.hypot(dx, dz);
            if (d < bestDist) {
                bestDist = d;
                best = player;
            }
        } catch (_) {}
    }
    return best;
}

function targetSide(s, dx, dz) {
    const f = forwardOf(s.ship);
    const cross = dx * f.z - dz * f.x;
    if (cross > 1) s.hostileSide = 1;
    else if (cross < -1) s.hostileSide = -1;
    return s.hostileSide ?? 1;
}

function nearestTargetShip(ship) {
    let dim = ship.dimension;
    let list = [];
    try {
        list = dim.getEntities({ type: SHIP_ID, location: ship.location, maxDistance: HOSTILE_RANGE });
    } catch (_) {}

    let best;
    let bestDist = Infinity;
    for (const otherShip of list) {
        if (otherShip.id === ship.id) continue;
        try {
            const dx = otherShip.location.x - ship.location.x;
            const dz = otherShip.location.z - ship.location.z;
            const d = Math.hypot(dx, dz);
            if (d < bestDist) {
                bestDist = d;
                best = otherShip;
            }
        } catch (_) {}
    }
    if (best) return best;
    return nearestPlayer(ship);
}

function hostileInput(s) {
    const ship = s.ship;
    // Buscar objetivo recorre las entidades cercanas: basta una vez por segundo
    if (system.currentTick >= s.targetUntil || !isAlive(s.target)) {
        s.target = nearestTargetShip(ship);
        s.targetUntil = system.currentTick + 20;
    }
    const target = s.target;
    if (!target) return { throttle: 0, steer: 0 };

    const dx = target.location.x - ship.location.x;
    const dz = target.location.z - ship.location.z;
    const dist = Math.hypot(dx, dz);
    const bearing = (Math.atan2(-dx, dz) * 180) / Math.PI;

    const side = targetSide(s, dx, dz);
    const closing = clamp((dist - HOSTILE_STANDOFF) / (HOSTILE_APPROACH - HOSTILE_STANDOFF), 0, 1);
    const desired = bearing + 90 * (1 - closing) * side;
    const diff = wrapDegrees(desired - yawOf(ship) + 180) - 180;
    const steer = diff > 4 ? -1 : diff < -4 ? 1 : 0;
    const throttle = dist > HOSTILE_STANDOFF ? 1 : 0;
    return { throttle, steer };
}

function hostileFire(s, target) {
    const ship = s.ship;
    if (!isAlive(target)) return;

    const dx = target.location.x - ship.location.x;
    const dz = target.location.z - ship.location.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 8 || dist > HOSTILE_FIRE_RANGE) return;

    const f = forwardOf(ship);
    const angle = Math.atan2(Math.abs(dx * f.z - dz * f.x), dx * f.x + dz * f.z);
    if (Math.abs(angle - Math.PI / 2) > (35 * Math.PI) / 180) return;

    const side = targetSide(s, dx, dz);
    const now = system.currentTick;
    if (now < (s.reload[side] ?? 0)) return;
    s.reload[side] = now + HOSTILE_RELOAD;

    const aim = { x: target.location.x, y: target.location.y + 1, z: target.location.z };
    try { ship.playAnimation(SIDE_ANIM[side]); } catch (_) {}
    CANNON_OFFSETS.forEach((_, i) => {
        system.runTimeout(() => {
            try { shoot(ship, ship, side, i, aim, HOSTILE_BULLET_ID); } catch (_) {}
        }, ANIM_DELAY + i * HOSTILE_SALVO_GAP);
    });
}

function ensureCrew(ship) {
    if (ship.typeId !== HOSTILE_SHIP_ID) return;

    const tag = crewTag(ship);
    let tagged = [];
    try {
        tagged = ship.dimension.getEntities({ type: CREW_ID, tags: [tag] });
    } catch (_) {}

    const s = register(ship);
    const free = [];
    for (const crew of tagged) {
        let riding;
        try { riding = crew.getComponent("minecraft:riding")?.entityRidingOn; } catch (_) {}
        if (riding?.id === ship.id) continue;

        let mounted = false;
        try { mounted = ship.getComponent("minecraft:rideable")?.addRider(crew) ?? false; } catch (_) {}
        if (!mounted) free.push(crew);
    }
    s.freeCrew = free;

    const missing = CREW_COUNT - tagged.length;
    for (let i = 0; i < missing; i++) {
        let crew;
        try {
            crew = ship.dimension.spawnEntity(CREW_ID, { x: ship.location.x, y: ship.location.y + 3, z: ship.location.z });
            crew.addTag(tag);
        } catch (_) {
            continue;
        }

        let mounted = false;
        try {
            mounted = ship.getComponent("minecraft:rideable")?.addRider(crew) ?? false;
        } catch (_) {}

        if (!mounted) s.freeCrew.push(crew);
    }
}

function updateFreeCrew(s) {
    if (!s.freeCrew.length) return;
    s.freeCrew = s.freeCrew.filter(isAlive);
    if (!s.freeCrew.length) return;

    let seats = [];
    try {
        seats = s.ship.getComponent("minecraft:rideable")?.getSeats?.() ?? [];
    } catch (_) {}

    const rad = (yawOf(s.ship) * Math.PI) / 180;
    s.freeCrew.forEach((crew, i) => {
        const seat = seats[i % Math.max(1, seats.length)];
        const p = seat?.position ?? { x: 0, y: 2.3, z: -3 };
        const pos = {
            x: s.ship.location.x + p.x * Math.cos(rad) - p.z * Math.sin(rad),
            y: s.ship.location.y + p.y,
            z: s.ship.location.z + p.x * Math.sin(rad) + p.z * Math.cos(rad)
        };
        try { crew.teleport(pos); } catch (_) {}
    });
}

function removeCrew(ship) {
    if (!ship) return;
    let list = [];
    try {
        list = ship.dimension.getEntities({ type: CREW_ID, tags: [crewTag(ship)] });
    } catch (_) {}
    for (const crew of list) {
        try { crew.remove(); } catch (_) {}
    }
}

function cripple(ship) {
    if (!isAlive(ship) || ship.typeId !== HOSTILE_SHIP_ID) return;
    try {
        if (ship.hasTag("udaw_crippled")) return;
        ship.addTag("udaw_crippled");
    } catch (_) {}
    removeCrew(ship);
    const s = ships.get(ship.id);
    if (s) removePads(s);
    try {
        for (const player of ship.dimension.getPlayers({ location: ship.location, maxDistance: 60 })) {
            try { player.onScreenDisplay.setActionBar(t("udaw.ship.hull_destroyed")); } catch (_) {}
        }
    } catch (_) {}
    try { ship.triggerEvent("udaw:cripple"); } catch (_) {}
}

// ───────────────────────── Conducción ─────────────────────────
// La velocidad hacia adelante se acerca a la deseada y la lateral se corrige con "agarre",
// así el barco gira de verdad en vez de patinar.
function drive(s) {
    const ship = s.ship;
    let moving = false;

    try {
        let input = { throttle: 0, steer: 0 };
        if (ship.typeId === HOSTILE_SHIP_ID) {
            input = hostileInput(s);
        } else {
            const pilot = pilotOf(ship);
            if (pilot) {
                if (canPilot(ship, pilot)) {
                    input = readInput(pilot);
                } else {
                    try { ship.getComponent("minecraft:rideable")?.ejectRider(pilot); } catch (_) {}
                    try { pilot.onScreenDisplay.setActionBar(t("udaw.ship.not_owner")); } catch (_) {}
                }
            }
        }

        const vel = ship.getVelocity();
        const speed = Math.hypot(vel.x, vel.z);

        const maxSpeed = MAX_SPEED * (ship.typeId === SHIP_ID && s.hull <= CRITICAL ? CRITICAL_SPEED : 1);
        const ratio = Math.min(1, speed / MAX_SPEED);
        const turnScale = ship.typeId === HOSTILE_SHIP_ID ? HOSTILE_TURN_SCALE : 1;
        const targetTurn = input.steer * (TURN_REST + (TURN_FULL - TURN_REST) * ratio) * turnScale;
        s.turn += (targetTurn - s.turn) * TURN_SMOOTH;
        if (Math.abs(s.turn) > 0.01) {
            ship.setRotation({ x: 0, y: wrapDegrees(yawOf(ship) - s.turn) });
        } else {
            s.turn = 0;
        }

        const f = forwardOf(ship);
        const fwd = vel.x * f.x + vel.z * f.z;
        const latX = vel.x - fwd * f.x;
        const latZ = vel.z - fwd * f.z;

        let targetFwd;
        if (input.throttle > 0) targetFwd = Math.min(maxSpeed, fwd + ACCEL);
        else if (input.throttle < 0) targetFwd = Math.max(-MAX_REVERSE, fwd - ACCEL);
        else targetFwd = fwd * COAST_DRAG;

        const dv = targetFwd - fwd;
        ship.applyImpulse({
            x: dv * f.x - latX * LATERAL_GRIP,
            y: 0,
            z: dv * f.z - latZ * LATERAL_GRIP
        });

        moving = speed > MOVE_EPS;
    } catch (_) {
        moving = false;
    }

    if (s.moving !== moving) {
        s.moving = moving;
        try { ship.setProperty("udaw:moving", moving); } catch (_) {}
    }

    if (ship.typeId === HOSTILE_SHIP_ID) hostileFire(s, s.target);
}

// ───────────────────────── Cubierta ─────────────────────────
function padLocation(ship, spot) {
    const rad = (yawOf(ship) * Math.PI) / 180;
    const l = ship.location;
    return {
        x: l.x - spot.z * Math.sin(rad),
        y: l.y + spot.y,
        z: l.z + spot.z * Math.cos(rad)
    };
}

// Cada plataforma lleva una etiqueta con el id del barco: tras recargar el mundo se reutiliza
// la que ya existe en vez de crear otra.
function getPad(s, spot, position) {
    let pad = s.pads[spot.key];
    if (isAlive(pad)) return pad;
    pad = undefined;
    const tag = `pad:${s.ship.id}:${spot.key}`;

    try {
        const found = s.ship.dimension.getEntities({ type: DECK_ID, tags: [tag], location: s.ship.location, maxDistance: 24 });
        for (const e of found) {
            if (!pad) pad = e;
            else { try { e.remove(); } catch (_) {} }
        }
    } catch (_) {}

    if (!pad) {
        try {
            pad = s.ship.dimension.spawnEntity(DECK_ID, position);
            pad.addTag(tag);
        } catch (_) {
            pad = undefined;
        }
    }

    s.pads[spot.key] = pad;
    s.last[spot.key] = undefined;
    return pad;
}

function carryPlayers(ship, pad, dx, dz) {
    let list;
    try {
        list = ship.dimension.getPlayers({ location: pad, maxDistance: 6 });
    } catch (_) {
        return;
    }

    for (const player of list) {
        try {
            if (player.getComponent("minecraft:riding")?.entityRidingOn) continue;
            const p = player.location;
            if (
                Math.abs(p.x - pad.x) > PAD_HALF - 0.2 ||
                Math.abs(p.z - pad.z) > PAD_HALF - 0.2 ||
                p.y < pad.y - 1.0 ||
                p.y > pad.y + 1.1
            ) continue;
            player.teleport({ x: p.x + dx, y: Math.max(p.y, pad.y), z: p.z + dz }, { keepVelocity: true });
        } catch (_) {}
    }
}

// Solo trabaja cuando la plataforma realmente cambió de sitio
function updatePads(s) {
    for (const spot of PAD_SPOTS) {
        let position;
        try {
            position = padLocation(s.ship, spot);
        } catch (_) {
            continue;
        }

        const pad = getPad(s, spot, position);
        if (!isAlive(pad)) continue;

        const last = s.last[spot.key];
        const dx = last ? position.x - last.x : 0;
        const dy = last ? position.y - last.y : 0;
        const dz = last ? position.z - last.z : 0;
        if (last && Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3 && Math.abs(dz) < 1e-3) continue;

        s.last[spot.key] = { x: position.x, y: position.y, z: position.z };
        try { pad.teleport(position); } catch (_) {}
        if (dx !== 0 || dz !== 0) carryPlayers(s.ship, position, dx, dz);
    }
}

function removePads(s) {
    for (const pad of Object.values(s.pads)) {
        if (!isAlive(pad)) continue;
        try { pad.remove(); } catch (_) { try { pad.kill(); } catch (_) {} }
    }
    s.pads = {};
    s.last = {};
}

function scan() {
    for (const name of DIMENSIONS) {
        let dim;
        try { dim = world.getDimension(name); } catch (_) { continue; }

        try {
            for (const type of SHIP_IDS) {
                for (const ship of dim.getEntities({ type })) {
                    const s = register(ship);
                    updatePads(s);
                    if (type === HOSTILE_SHIP_ID) ensureCrew(ship);
                }
            }
        } catch (_) {}

        // Plataformas huérfanas (su barco ya no existe): se borran tras dos revisiones seguidas
        try {
            const present = new Set();
            for (const deck of dim.getEntities({ type: DECK_ID })) {
                const tag = deck.getTags().find((t) => t.startsWith("pad:"));
                if (!tag) continue;
                const s = ships.get(tag.split(":")[1]);
                present.add(deck.id);
                if (s && isAlive(s.ship)) { orphans.delete(deck.id); continue; }
                const n = (orphans.get(deck.id) ?? 0) + 1;
                if (n >= 2) { deck.remove(); orphans.delete(deck.id); } else orphans.set(deck.id, n);
            }
            for (const id of orphans.keys()) if (!present.has(id)) orphans.delete(id);
        } catch (_) {}
    }
}

// ───────────────────────── Cañones ─────────────────────────
// Devuelve el punto al que mira y, si hay una entidad, esa entidad.
function aimPoint(player, ship) {
    const dim = player.dimension;
    const aboard = new Set(ridersOf(ship).map((r) => r.id));
    let entity;
    const eye = player.getHeadLocation();
    const view = player.getViewDirection();
    let dist = AIM_RANGE;

    try {
        const hit = dim.getBlockFromRay(eye, view, { maxDistance: AIM_RANGE, includeLiquidBlocks: true });
        if (hit?.block) {
            const b = hit.block.location;
            dist = Math.min(dist, Math.hypot(b.x + 0.5 - eye.x, b.y + 0.5 - eye.y, b.z + 0.5 - eye.z));
        }
    } catch (_) {}

    try {
        for (const h of dim.getEntitiesFromRay(eye, view, { maxDistance: dist })) {
            const e = h.entity;
            if (e.id === player.id || e.id === ship.id || aboard.has(e.id)) continue;
            if (e.typeId === DECK_ID || e.typeId === BULLET_ID) continue;
            dist = Math.min(dist, h.distance);
            entity = e;
            break;
        }
    } catch (_) {}

    const point = { x: eye.x + view.x * dist, y: eye.y + view.y * dist, z: eye.z + view.z * dist };
    if (!entity) return { point };
    const at = entity.location;
    return { point, entity, offset: { x: point.x - at.x, y: point.y - at.y, z: point.z - at.z } };
}

// La andanada dura un segundo: si se apuntó a algo, los cañones lo siguen.
function currentAim(aim) {
    if (!aim.entity || !isAlive(aim.entity)) return aim.point;
    const at = aim.entity.location;
    return { x: at.x + aim.offset.x, y: at.y + aim.offset.y, z: at.z + aim.offset.z };
}

// Dirección del disparo: limitada al arco del costado y con la elevación necesaria
// para que la bala llegue al punto apuntado aunque caiga por gravedad.
function shotVelocity(pos, aim, sv) {
    const dx = aim.x - pos.x, dy = aim.y - pos.y, dz = aim.z - pos.z;
    const hd = Math.hypot(dx, dz);
    let hx = sv.x, hz = sv.z;

    if (hd > 1) {
        const ux = dx / hd, uz = dz / hd;
        const ang = clamp(Math.atan2(sv.x * uz - sv.z * ux, sv.x * ux + sv.z * uz), -ARC_YAW, ARC_YAW);
        const c = Math.cos(ang), n = Math.sin(ang);
        hx = sv.x * c - sv.z * n;
        hz = sv.x * n + sv.z * c;
    }

    const v = BULLET_SPEED, g = BULLET_GRAVITY;
    let pitch;
    if (g > 0 && hd > 1) {
        const disc = v ** 4 - g * (g * hd * hd + 2 * dy * v * v);
        pitch = disc >= 0 ? Math.atan2(v * v - Math.sqrt(disc), g * hd) : Math.PI / 4;
    } else {
        pitch = Math.atan2(dy, Math.max(hd, 1));
    }
    pitch = clamp(pitch, PITCH_MIN, PITCH_MAX);

    const cp = Math.cos(pitch);
    return { x: hx * cp * v, y: Math.sin(pitch) * v, z: hz * cp * v };
}

// La bala hereda la velocidad del barco. Se apunta a donde estaría el blanco
// visto desde cubierta, para que esa deriva la lleve al sitio.
function compensatedShot(pos, aim, sv, drift) {
    let vel = shotVelocity(pos, aim, sv);
    for (let i = 0; i < 2; i++) {
        const t = Math.min(100, Math.hypot(aim.x - pos.x, aim.z - pos.z) / Math.max(0.1, Math.hypot(vel.x + drift.x, vel.z + drift.z)));
        vel = shotVelocity(pos, { x: aim.x - drift.x * t, y: aim.y, z: aim.z - drift.z * t }, sv);
    }
    return { x: vel.x + drift.x, y: vel.y, z: vel.z + drift.z };
}

function cannonAt(ship, side, index) {
    const f = forwardOf(ship);
    const sv = { x: f.z * side, z: -f.x * side };
    const base = ship.location;
    const offset = CANNON_OFFSETS[index];
    const pos = {
        x: base.x + f.x * offset + sv.x * SIDE_OFFSET,
        y: base.y + DECK_Y,
        z: base.z + f.z * offset + sv.z * SIDE_OFFSET
    };
    return { pos, sv };
}

function shoot(ship, shooter, side, index, aim, bulletId = BULLET_ID) {
    if (!isAlive(ship)) return;

    const dim = ship.dimension;
    const { pos, sv } = cannonAt(ship, side, index);
    const vel = compensatedShot(pos, aim, sv, ship.getVelocity());

    try {
        const bullet = dim.spawnEntity(bulletId, pos);
        bullet.applyImpulse(vel);
        try { bullet.getComponent("minecraft:projectile").owner = shooter; } catch (_) {}
    } catch (_) {}

    try { dim.playSound("cannonshoot", pos, { volume: 2.5, pitch: 0.6 + Math.random() * 0.2 }); } catch (_) {}
    const muzzle = { x: pos.x + sv.x * 1.2, y: pos.y + 0.2, z: pos.z + sv.z * 1.2 };
    cannonBlast(dim, muzzle, { x: vel.x / BULLET_SPEED, y: vel.y / BULLET_SPEED, z: vel.z / BULLET_SPEED });
    const cannon = `cannon_${side > 0 ? "l" : "r"}${index + 1}`;
    // Controlador propio: el retroceso no corta el balanceo del casco
    try { ship.playAnimation(`animation.ship.${cannon}`, { controller: `udaw.${cannon}` }); } catch (_) {}
    try { ship.applyImpulse({ x: -sv.x * RECOIL, y: 0, z: -sv.z * RECOIL }); } catch (_) {}
}


// El costado hacia el que mira el jugador, o 0 si mira a proa o a popa.
function sideOf(ship, player) {
    const view = player.getViewDirection();
    const f = forwardOf(ship);
    const flat = Math.hypot(view.x, view.z);
    if (flat < 0.05) return 0;
    const across = (view.x * f.z - view.z * f.x) / flat;
    if (Math.abs(across) < AIM_LIMIT) return 0;
    return across > 0 ? 1 : -1;
}

function notify(s, players, text) {
    s.quietUntil = system.currentTick + MESSAGE_TIME;
    for (const player of players) {
        try { player.onScreenDisplay.setActionBar(text); } catch (_) {}
    }
}

/** Aviso en rojo a quien vaya a bordo o al lado del barco. */
export function warnCrew(ship, key) {
    const s = register(ship);
    notify(s, ship.dimension.getPlayers({ location: ship.location, maxDistance: 14 }), raw({ text: "§c" }, { translate: key }));
}

/** Dispara el piloto o cualquier jugador sentado a bordo. */
function fire(s, player) {
    const ship = s.ship;
    if (pilotOf(ship)?.id === player.id && !canPilot(ship, player)) {
        notify(s, [player], t("udaw.ship.not_owner"));
        return;
    }

    const now = system.currentTick;
    const side = sideOf(ship, player);
    if (side === 0) {
        notify(s, [player], t("udaw.ship.aim_side"));
        return;
    }

    const readyAt = s.reload[side] ?? 0;
    if (now < readyAt) {
        notify(s, [player], raw(
            { text: "§7" },
            { translate: "udaw.ship.reloading" },
            { text: " " },
            { translate: SIDE_NAME[side] },
            { text: ": " },
            { text: `${((readyAt - now) / 20).toFixed(1)} s` },
        ));
        return;
    }
    const crew = playersAboard(ship);
    const helpers = clamp(crew.length - 1, 0, CREW_RELOAD_MAX);
    s.reload[side] = now + Math.round(RELOAD * (1 - CREW_RELOAD * helpers));

    const aim = aimPoint(player, ship);
    notify(s, crew, raw(
        { text: "§6" },
        { translate: "udaw.ship.fire" },
        { text: " " },
        { translate: SIDE_NAME[side] },
        { text: "!" },
    ));
    try { ship.playAnimation(SIDE_ANIM[side]); } catch (_) {}

    CANNON_OFFSETS.forEach((_, i) => {
        system.runTimeout(() => {
            try { shoot(ship, player, side, i, currentAim(aim), BULLET_ID); } catch (_) {}
            for (const p of crew) {
                try { p.runCommand("camerashake add @s 0.5 0.25 rotational"); } catch (_) {}
            }
        }, ANIM_DELAY + i * SALVO_GAP);
    });
}

// ───────────────────────── Indicador y mira ─────────────────────────
function holdsFlint(player) {
    try {
        return player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId === FLINT_ITEM;
    } catch (_) {
        return false;
    }
}

function sideStatus(s, side, now) {
    const left = (s.reload[side] ?? 0) - now;
    return left > 0
        ? [{ text: "§c" }, { translate: SIDE_NAME[side] }, { text: ` ${(left / 20).toFixed(1)} s` }]
        : [{ text: "§a" }, { translate: SIDE_NAME[side] }, { text: " " }, { translate: "udaw.ship.ready" }];
}

// Trayectoria del cañón central; solo la ve quien apunta.
function previewShot(ship, player, side) {
    const { pos, sv } = cannonAt(ship, side, 1);
    const aim = aimPoint(player, ship).point;
    const vel = compensatedShot(pos, aim, sv, ship.getVelocity());
    const flight = clamp(Math.hypot(aim.x - pos.x, aim.z - pos.z) / Math.max(0.1, Math.hypot(vel.x, vel.z)), 1, 60);
    const dots = 10;
    for (let i = 1; i <= dots; i++) {
        const n = (flight * i) / dots;
        const vars = new MolangVariableMap();
        vars.setFloat("variable.size", i === dots ? 0.6 : 0.12 + 0.02 * i);
        player.spawnParticle("udaw:aim_arc", {
            x: pos.x + vel.x * n,
            y: pos.y + vel.y * n - (BULLET_GRAVITY * n * n) / 2,
            z: pos.z + vel.z * n
        }, vars);
    }
}

function updateHud(s) {
    const ship = s.ship;
    const crew = playersAboard(ship);
    if (!crew.length) return;
    const now = system.currentTick;
    const pilot = pilotOf(ship);
    const text = now < s.quietUntil ? undefined : raw(
        ...sideStatus(s, 1, now),
        { text: " §7| §f" },
        { translate: "udaw.ship.hull" },
        { text: ` ${s.hull <= CRITICAL ? "§c" : s.hull <= DAMAGED ? "§e" : "§a"}${Math.ceil(s.hull * 100)}% §7| ` },
        ...sideStatus(s, -1, now),
    );
    for (const player of crew) {
        const aiming = holdsFlint(player);
        if (text && (aiming || player.id === pilot?.id)) {
            try { player.onScreenDisplay.setActionBar(text); } catch (_) {}
        }
        if (!aiming) continue;
        try {
            const side = sideOf(ship, player);
            if (side !== 0 && now >= (s.reload[side] ?? 0)) previewShot(ship, player, side);
        } catch (_) {}
    }
}

// ───────────────────────── Casco ─────────────────────────
// Vida útil de 0 a 1. El barco saqueador se rinde al llegar a HOSTILE_CRIPPLE.
function hullOf(ship) {
    try {
        const health = ship.getComponent("minecraft:health")?.currentValue;
        if (typeof health !== "number") return 1;
        const floor = ship.typeId === HOSTILE_SHIP_ID ? HOSTILE_CRIPPLE : 0;
        return clamp((health - floor) / (SHIP_HEALTH - floor), 0, 1);
    } catch (_) {
        return 1;
    }
}

function updateHull(s) {
    s.hull = hullOf(s.ship);
    if (s.hull > DAMAGED) return;
    const f = forwardOf(s.ship);
    const at = s.ship.location;
    const along = Math.random() * 8 - 4;
    const smoke = { x: at.x + f.x * along, y: at.y + 2.6, z: at.z + f.z * along };
    try { s.ship.dimension.spawnParticle("udaw:damage_smoke", smoke); } catch (_) {}
    if (s.hull <= CRITICAL) { try { s.ship.dimension.spawnParticle("udaw:fire", smoke); } catch (_) {} }
}

const isRepairMaterial = (id) => id === "minecraft:iron_ingot" || id.endsWith("_planks") || id.endsWith("_wool");

/** Repara a flote, un material cada vez. */
function repairAfloat(player, ship) {
    if (!isAlive(player) || !isAlive(ship)) return;
    const s = register(ship);
    const now = system.currentTick;
    if (now < s.repairAt) return;
    const health = ship.getComponent("minecraft:health");
    const container = player.getComponent("minecraft:inventory")?.container;
    const item = container?.getItem(player.selectedSlotIndex);
    if (!health || !item || !isRepairMaterial(item.typeId) || health.currentValue >= health.effectiveMax) return;
    s.repairAt = now + REPAIR_GAP;

    if (player.getGameMode() !== GameMode.Creative) {
        if (item.amount > 1) {
            item.amount -= 1;
            container.setItem(player.selectedSlotIndex, item);
        } else {
            container.setItem(player.selectedSlotIndex, undefined);
        }
    }
    health.setCurrentValue(Math.min(health.effectiveMax, health.currentValue + REPAIR_AMOUNT));
    s.hull = hullOf(ship);
    try { ship.dimension.playSound("dig.wood", player.location, { pitch: 0.8 }); } catch (_) {}
    notify(s, [player], raw({ translate: "udaw.ship.repaired" }, { text: ` ${Math.ceil(s.hull * 100)}%` }));
}

// ───────────────────────── Bucles y eventos ─────────────────────────
system.run(scan);
system.runInterval(scan, 40);

system.runInterval(() => {
    for (const [id, s] of ships) {
        if (!isAlive(s.ship)) {
            // Margen para chunks que se recargan: si no vuelve, se limpia
            if (++s.invalid > 50) {
                removePads(s);
                ships.delete(id);
            }
            continue;
        }
        s.invalid = 0;
        if (s.ship.typeId === HOSTILE_SHIP_ID) updateFreeCrew(s);
        drive(s);
    }
}, 2);

system.runInterval(() => {
    for (const s of ships.values()) {
        if (!isAlive(s.ship)) continue;
        try { updatePads(s); } catch (_) {}
    }
}, 1);

system.runInterval(() => {
    for (const s of ships.values()) {
        if (!isAlive(s.ship) || s.ship.typeId !== SHIP_ID) continue;
        try { updateHud(s); } catch (_) {}
    }
}, HUD_INTERVAL);

system.runInterval(() => {
    for (const s of ships.values()) {
        if (isAlive(s.ship)) updateHull(s);
    }
}, 20);

try {
    world.afterEvents.projectileHitEntity.subscribe((event) => {
        const ship = event.getEntityHit()?.entity;
        if (!ship || !SHIP_IDS.has(ship.typeId)) return;
        const v = event.hitVector;
        const length = Math.hypot(v.x, v.y, v.z) || 1;
        // Las astillas saltan hacia donde vino la bala
        woodSplinters(event.dimension, event.location, { x: -v.x / length, y: 0.4, z: -v.z / length });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.projectileHitEntity: ${error}`);
}

try {
    world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
        const { player, target, itemStack } = event;
        if (target?.typeId !== SHIP_ID || !itemStack || !isRepairMaterial(itemStack.typeId)) return;
        // Con el casco entero, el material no impide subir a bordo
        if (hullOf(target) >= 1) return;
        event.cancel = true;
        system.run(() => {
            try { repairAfloat(player, target); } catch (_) {}
        });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerInteractWithEntity: ${error}`);
}

try {
    world.afterEvents.entitySpawn.subscribe((event) => {
        const e = event.entity;
        if (!e || !SHIP_IDS.has(e.typeId)) return;
        updatePads(register(e));
        if (e.typeId === HOSTILE_SHIP_ID) ensureCrew(e);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entitySpawn: ${error}`);
}

try {
    world.afterEvents.entityRemove.subscribe((event) => {
        if (!SHIP_IDS.has(event.typeId)) return;
        const s = ships.get(event.removedEntityId);
        if (!s) return;
        removePads(s);
        try {
            const tag = CREW_TAG_PREFIX + event.removedEntityId;
            const crew = s.dim.getEntities({ type: CREW_ID, tags: [tag] });
            for (const c of crew) {
                try { c.remove(); } catch (_) {}
            }
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityRemove: ${error}`);
}

try {
    world.afterEvents.entityHurt.subscribe((event) => {
        const ship = event.hurtEntity;
        if (!ship || ship.typeId !== HOSTILE_SHIP_ID) return;

        let health;
        try { health = ship.getComponent("minecraft:health")?.currentValue; } catch (_) {}
        if (typeof health === "number" && health > 0 && health <= HOSTILE_CRIPPLE) {
            cripple(ship);
            return;
        }

        const attacker = event.damageSource?.damagingEntity;
        if (attacker instanceof Player && typeof health === "number") {
            try {
                attacker.onScreenDisplay.setActionBar(raw(
                    { text: "§c" },
                    { translate: "udaw.ship.hostile_hp" },
                    { text: " " },
                    { text: `${Math.ceil(hullOf(ship) * 100)}%` },
                ));
            } catch (_) {}
        }
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

try {
    world.afterEvents.itemUse.subscribe((event) => {
        const player = event.source;
        const item = event.itemStack;
        if (!(player instanceof Player)) return;
        if (!item || item.typeId !== FLINT_ITEM) return;

        let ship;
        try {
            ship = player.getComponent("minecraft:riding")?.entityRidingOn;
        } catch (_) {
            return;
        }

        if (!ship || ship.typeId !== SHIP_ID) return;

        fire(register(ship), player);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemUse: ${error}`);
}