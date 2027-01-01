import { world, system } from "@minecraft/server";
import { canGrief, createState, facesBreakable, forgetZombie, getPrey, siegeBuildStep, siegeMineStep } from "../siege.js";
import { isDigging } from "./digger.js";

/* ================= MINERO, LENADOR Y CONSTRUCTOR =================
 * Un solo bucle para los tres. Cada zombi lleva su propio reloj, asi que el
 * trabajo se reparte entre ticks y revisar a uno que no le toca no cuesta
 * ninguna llamada al motor. El estado vive en memoria: nada se guarda en el
 * mundo.
 */

const LOOK_INTERVAL = 10; // ticks entre miradas del minero y el lenador
const BREAK_TIME = 40;    // ticks mirando el bloque antes de romper
const SCAN_INTERVAL = 200;
const RULE_INTERVAL = 40; // ticks hasta volver a mirar la regla mobGriefing
const DIMENSIONS = ["overworld", "nether", "the_end"];

/** Mira un bloque de los suyos durante BREAK_TIME y se abre paso. */
const miner = (profile) => (zombie, state, tick) => {
    state.next = tick + LOOK_INTERVAL;
    // Sin nadie a quien alcanzar no hay nada que romper.
    if (!getPrey(zombie, state) || !facesBreakable(zombie, profile)) {
        state.lookSince = 0;
        return;
    }
    if (!state.lookSince) { state.lookSince = tick; return; }
    if (tick - state.lookSince < BREAK_TIME || tick < state.ready) return;
    if (!siegeMineStep(zombie, state, profile)) return;
    state.lookSince = 0;
    // Respiro con algo de azar, para que no piquen todos a la vez.
    state.ready = Math.max(state.ready, tick + 30 + Math.floor(Math.random() * 40));
};

const builder = (zombie, state, tick) => {
    // Una ruta calculada mientras tanto puede haber pedido esperar mas.
    if (tick < state.ready) { state.next = state.ready; return; }
    state.next = tick + 2;
    if (isDigging(zombie.id)) return;
    siegeBuildStep(zombie, state, "animation.zombieshovel.construct");
    if (state.ready > tick) state.next = state.ready;
};

const BEHAVIORS = {
    "udaw:zombieminer": miner("miner"),
    "udaw:zombiewc": miner("wc"),
    "udaw:zombie_shovel": builder
};

/* ================= REGISTRO ================= */

const tracked = new Map(); // entityId -> { zombie, state, behave }

function track(zombie) {
    const behave = BEHAVIORS[zombie.typeId];
    if (!behave) return;
    const known = tracked.get(zombie.id);
    if (known) { known.zombie = zombie; return; }
    const state = createState();
    state.next = system.currentTick + 1 + Math.floor(Math.random() * LOOK_INTERVAL);
    tracked.set(zombie.id, { zombie, state, behave });
}

function untrack(id) {
    if (tracked.delete(id)) forgetZombie(id);
}

world.afterEvents.entitySpawn.subscribe(({ entity }) => { try { track(entity); } catch (_) {} });
world.afterEvents.entityLoad.subscribe(({ entity }) => { try { track(entity); } catch (_) {} });
world.afterEvents.entityRemove.subscribe(({ removedEntityId }) => untrack(removedEntityId));

// Red de seguridad: los que ya estaban al arrancar los scripts.
function scan() {
    for (const id of DIMENSIONS) {
        for (const type in BEHAVIORS) {
            try { world.getDimension(id).getEntities({ type }).forEach(track); } catch (_) {}
        }
    }
}
system.run(scan);
system.runInterval(scan, SCAN_INTERVAL);

/* ================= BUCLE ================= */

system.runInterval(() => {
    const tick = system.currentTick;
    for (const [id, { zombie, state, behave }] of tracked) {
        if (tick < state.next) continue;
        if (!zombie.isValid) { untrack(id); continue; }
        try {
            // Sin mobGriefing pelean como un zombi normal, con la IA del motor
            if (!canGrief()) {
                state.next = tick + RULE_INTERVAL;
                state.lookSince = 0;
                state.plan = null;
                continue;
            }
            behave(zombie, state, tick);
        } catch (_) {
            state.next = tick + LOOK_INTERVAL;
        }
    }
}, 2);
