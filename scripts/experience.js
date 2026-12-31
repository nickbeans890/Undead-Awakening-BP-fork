// ══════════════════════════════════════════════════════════════════════
//  EXPERIENCIA POR MATAR ZOMBIS (ORBES DE VERDAD)
//
//  Por que hace falta esto: los 15 zombis del pack se transforman en
//  cadaver al morir (minecraft:on_death -> udaw:become_corpse ->
//  minecraft:transformation). Con la transformacion, el motor reparte el
//  loot pero NO la experiencia: la XP se pierde. Y con
//  Player.addExperience la XP entra como numero plano, no como orbe, asi
//  que los encantamientos que consumen orbes (Reparacion / Mending, y el
//  resto de los que se alimentan de XP) NO funcionan.
//
//  La solucion: en el punto de la muerte se crea una entidad donante
//  invisible (udaw:xp_donor) y se mata al instante. Al morir "normalmente"
//  (sin transformacion) el motor le suelta SUS ORBES de experiencia, que el
//  jugador recoge igual que los de cualquier mob. Mending vuelve a
//  funcionar porque son orbes de verdad, no un numero metido a mano.
//
//  Solo se paga si lo mato un jugador (golpe directo o proyectil). Si el
//  zombi muere por el mundo (lava, caida, fuego) no hay XP para nadie.
//
//  Cantidades: 3-5 XP al azar (igual que antes) y 5 fijos para el
//  coracero, el zombi mas peligroso del pack.
//
//  OJO: las entidades donantes NO tienen client entity en el Resource Pack,
//  asi que no se ven nunca. Viven un solo tick.
// ══════════════════════════════════════════════════════════════════════

import { world, system } from "@minecraft/server";
import { resolveAttacker } from "./globalVar/zombies.js";

// Los 15 zombis del pack (los unicos con transformacion a cadaver).
const XP_TYPES = new Set([
    "udaw:zombiecomun",
    "udaw:zombie_cuirassier",
    "udaw:zombie_golem",
    "udaw:zombie_ravager",
    "udaw:zombie_soldier",
    "udaw:zombie_viral",
    "udaw:zombierange",
    "udaw:zombieminer",
    "udaw:zombie_lance",
    "udaw:zombie_igniter",
    "udaw:zombie_shovel",
    "udaw:zombiewc",
    "udaw:zombie_fisher",
    "udaw:zombie_boarder",
    "udaw:zombie_ballast",
    "udaw:zombie_caulker",
    "udaw:zombie_mine",
    "udaw:plzombie",
    "udaw:pillagerzombie",
    "udaw:vindicatorzombie",
    "udaw:evocatorzombie",
    "udaw:zombietnt",
]);

// La entidad donante que suelta los orbes.
const DONOR = "udaw:xp_donor";
// La variante que suelta 5 XP fijos (coracero).
const DONOR_BOSS = "udaw:xp_donor_big";
// Tipos con cantidad fija.
const XP_FIXED_TYPES = new Set(["udaw:zombie_cuirassier", "udaw:zombie_golem", "udaw:zombie_ravager", "udaw:zombie_viral"]);

try {
    world.afterEvents.entityDie.subscribe((event) => {
        try {
            const dead = event.deadEntity;
            if (!dead) return;
            const typeId = dead.typeId;
            if (!XP_TYPES.has(typeId)) return;

            // Solo cuenta el jugador que mato al zombi (directo o con
            // proyectil). Si muere por el mundo, no hay XP para nadie.
            const killer = resolveAttacker(event.damageSource);
            if (!killer || killer.typeId !== "minecraft:player") return;
            if (!killer.isValid) return;

            let location;
            try {
                location = dead.location;
            } catch (_) {
                return;
            }

            const donorId = XP_FIXED_TYPES.has(typeId) ? DONOR_BOSS : DONOR;
            let donor;
            try {
                donor = dead.dimension.spawnEntity(donorId, location);
            } catch (error) {
                console.warn("[experience] no se pudo crear el donante:", error);
                return;
            }
            if (!donor) return;

            // Se mata en el tick siguiente: asi el motor ya ha registrado la
            // entidad y la muerte se procesa como una muerte normal.
            system.run(() => {
                try {
                    if (donor.isValid) donor.applyDamage(1);
                } catch (_) {
                    // si el donante ya no existe, no hay nada que hacer
                }
            });

            console.warn(`[experience] ${typeId} -> orbes de XP para ${killer.name}`);
        } catch (error) {
            console.warn("[experience] error al dar la XP:", error);
        }
    });
    console.warn("[experience] listo: 3-5 XP por zombi en orbes (coracero 5)");
} catch (error) {
    console.warn("[experience] no se pudo suscribir a entityDie:", error);
}
