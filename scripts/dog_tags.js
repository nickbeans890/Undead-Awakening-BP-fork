/* Las placas de los caidos se entregan a un aldeano, que las lleva a la familia
 * y da unas esmeraldas a cambio. Basta con usar la placa sobre el. */

import { world, system, ItemStack, GameMode } from "@minecraft/server";
import { t } from "./i18n.js";

const TAG_ITEM = "udaw:dog_tag";
const VILLAGERS = new Set(["minecraft:villager_v2", "minecraft:villager"]);
const EMERALDS = [2, 4];
const PAUSE = 10;                       // ticks: mantener pulsado no entrega varias ni abre el comercio

const lastUse = new Map();              // id del jugador -> tick
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };

function giveBack(player, villager) {
  if (!player.isValid || !villager.isValid) return;
  const slot = player.getComponent("minecraft:equippable").getEquipmentSlot("Mainhand");
  const tag = slot.getItem();
  if (tag?.typeId !== TAG_ITEM) return;
  const name = (tag.nameTag ?? "").replace(/§./g, "").trim();
  if (player.getGameMode() !== GameMode.Creative) slot.setItem(undefined);

  const { dimension } = villager, head = villager.getHeadLocation();
  const amount = EMERALDS[0] + Math.floor(Math.random() * (EMERALDS[1] - EMERALDS[0] + 1));
  dimension.spawnItem(new ItemStack("minecraft:emerald", amount), player.location);
  player.onScreenDisplay.setActionBar(name ? t("udaw.dog_tag.returned", name) : t("udaw.dog_tag.returned_unknown"));
  attempt(() => dimension.playSound("mob.villager.yes", head));
  for (let i = 0; i < 4; i++) {
    attempt(() => dimension.spawnParticle("minecraft:heart_particle", { x: head.x + Math.random() - 0.5, y: head.y + 0.3 + Math.random() * 0.4, z: head.z + Math.random() - 0.5 }));
  }
}

try {
  world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
    const { player, target } = ev;
    if (!VILLAGERS.has(target.typeId)) return;
    const now = system.currentTick, recent = now - (lastUse.get(player.id) ?? -PAUSE) < PAUSE;
    if (!recent && ev.itemStack?.typeId !== TAG_ITEM) return;
    ev.cancel = true;                   // sin esto se abriria el comercio
    if (recent) return;
    lastUse.set(player.id, now);
    system.run(() => attempt(() => giveBack(player, target)));
  });
  world.afterEvents.playerLeave.subscribe((ev) => { lastUse.delete(ev.playerId); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.playerInteractWithEntity: ${error}`);
}
