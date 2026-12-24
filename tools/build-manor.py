#!/usr/bin/env python3
"""Construye la casa del noble (structures/udaw/manor.mcstructure y manor_cellar.mcstructure).

Uso: python3 tools/build-manor.py        (desde la raiz del behavior pack)

Coordenadas: x hacia el este, z hacia el sur (la fachada), y = 0 a ras de suelo.
La casa la pone la generacion del mundo; el sotano lo pone scripts/entities/manor.js
debajo, porque una pieza enterrada haria que el terreno se hundiera a su alrededor.
Si se retoca la casa en el juego hay que exportarla con el mismo tamaño, o mover
tambien las posiciones de scripts/entities/manor_data.js, que escribe este fichero.
"""
import json, math, os, random, struct, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
VERSION = 18168865
MARKER = (-2, 0, -8)
rnd = random.Random(1588)

# ───────── NBT ─────────
B_, I_, S_, L_, C_, F_, Q_ = 1, 3, 8, 9, 10, 5, 4

def nbt(root):
    out = bytearray()
    def text(s):
        b = s.encode(); out.extend(struct.pack("<H", len(b))); out.extend(b)
    def write(kind, v):
        if kind in (1, 2, 3, 4, 5): out.extend(struct.pack("<" + "_bhiqf"[kind], v))
        elif kind == 8: text(v)
        elif kind == 9:
            out.append(v[0]); out.extend(struct.pack("<i", len(v[1])))
            for item in v[1]: write(v[0], item)
        elif kind == 10:
            for k, (t, x) in v.items(): out.append(t); text(k); write(t, x)
            out.append(0)
    out.append(10); text(""); write(10, root)
    return bytes(out)

class Piece:
    def __init__(self, lo, hi):
        self.lo, self.hi = lo, hi
        self.size = [hi[i] - lo[i] + 1 for i in range(3)]
        self.cells, self.tiles, self.entities = {}, {}, []

    def put(self, x, y, z, name, **states):
        if any(not self.lo[i] <= v <= self.hi[i] for i, v in enumerate((x, y, z))): return
        self.cells[x, y, z] = (name, tuple(sorted(states.items())))
        self.tiles.pop((x, y, z), None)

    def fill(self, x0, x1, y0, y1, z0, z1, name, **states):
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                for z in range(z0, z1 + 1):
                    if callable(name): self.put(x, y, z, name(x, y, z))
                    else: self.put(x, y, z, name, **states)

    def get(self, x, y, z): return self.cells.get((x, y, z), ("void",))[0]

    def save(self, path):
        sx, sy, sz = self.size
        palette, index, order, data = [], {}, [], {}
        for x in range(self.lo[0], self.hi[0] + 1):
            for y in range(self.lo[1], self.hi[1] + 1):
                for z in range(self.lo[2], self.hi[2] + 1):
                    cell = self.cells.get((x, y, z))
                    if cell is None: order.append(-1); continue
                    if cell not in index: index[cell] = len(palette); palette.append(cell)
                    if (x, y, z) in self.tiles:
                        local = {k: (I_, v) for k, v in zip("xyz", (x - self.lo[0], y - self.lo[1], z - self.lo[2]))}
                        data[str(len(order))] = (C_, {"block_entity_data": (C_, {**self.tiles[x, y, z], "isMovable": (B_, 1), **local})})
                    order.append(index[cell])
        def state(v): return (S_, v) if isinstance(v, str) else (B_, int(v)) if isinstance(v, bool) else (I_, v)
        blocks = [{"name": (S_, "minecraft:" + n), "states": (C_, {k: state(v) for k, v in s}), "version": (I_, VERSION)} for n, s in palette]
        root = {
            "format_version": (I_, 1), "size": (L_, (I_, self.size)),
            "structure": (C_, {
                "block_indices": (L_, (L_, [(I_, order), (I_, [-1] * len(order))])),
                "entities": (L_, (C_, self.entities)),
                "palette": (C_, {"default": (C_, {"block_palette": (L_, (C_, blocks)), "block_position_data": (C_, data)})})}),
            "structure_world_origin": (L_, (I_, [0, 0, 0]))}
        with open(path, "wb") as f: f.write(nbt(root))
        return len(palette)

# ───────── Paleta ─────────
AIR, LOG, PLASTER, TILE = "air", "dark_oak_log", "calcite", "deepslate_tiles"
FACE = {"e": 0, "w": 1, "s": 2, "n": 3}                 # hacia donde sube una escalera
DIR = {"n": "north", "s": "south", "e": "east", "w": "west"}

def old_stone(x, y, z):
    r = rnd.random()
    return "mossy_stone_bricks" if r < .18 else "cracked_stone_bricks" if r < .34 else "mossy_cobblestone" if r < .38 else "stone_bricks"

house = Piece((-20, -1, -16), (20, 29, 16))
p = house

def stair(q, x, y, z, up, kind="spruce_stairs", flip=False):
    q.put(x, y, z, kind, upside_down_bit=flip, weirdo_direction=FACE[up])

def box(q, x, y, z, facing, table, kind="chest"):
    if kind == "chest": q.put(x, y, z, "chest", **{"minecraft:cardinal_direction": DIR[facing]})
    else: q.put(x, y, z, "barrel", facing_direction=1, open_bit=False)
    if table is not None:
        loot = {"LootTable": (S_, f"loot_tables/chests/{table}.json"), "LootTableSeed": (I_, 0)} if table else {"Items": (L_, (C_, []))}
        q.tiles[x, y, z] = {"id": (S_, "Chest" if kind == "chest" else "Barrel"), "Findable": (B_, 0), **loot}

def lantern(q, x, y, z, hanging=True): q.put(x, y, z, "lantern", hanging=hanging)

# ───────── Terreno y aire ─────────
p.fill(-20, 20, 0, 12, -15, 15, AIR)
for x in range(-20, 21):
    for z in range(-16, 17):
        path = abs(x + 2) <= 1 + (rnd.random() < .35) and z > -1
        p.put(x, -1, z, "gravel" if path else "coarse_dirt" if rnd.random() < .1 else "grass_block")

# ───────── Casa ─────────
H1, H2 = 5, 10                                          # forjados
def body(x0, x1, z0, z1):
    for x in range(x0, x1 + 1):
        for z in range(z0, z1 + 1):
            side = z in (z0, z1)
            edge = side or x in (x0, x1)
            corner = side and x in (x0, x1)
            if not edge:
                p.put(x, -1, z, "spruce_planks"); p.fill(x, x, 0, H1 - 1, z, z, AIR)
                p.put(x, H1, z, "dark_oak_planks"); p.fill(x, x, H1 + 1, H2 + 1, z, z, AIR)
                continue
            p.put(x, -1, z, "stone_bricks")
            for y in range(H1): p.put(x, y, z, old_stone(x, y, z))
            axis = "x" if side else "z"
            p.put(x, H1, z, LOG, pillar_axis=axis); p.put(x, H2, z, LOG, pillar_axis=axis)
            step = x - x0 if side else z - z0
            for y in range(H1 + 1, H2):
                if corner or step % 4 == 0: p.put(x, y, z, LOG, pillar_axis="y")
                else: p.put(x, y, z, PLASTER)

body(-12, 8, -14, -4)
body(-5, 1, -4, -1)
for x in range(-4, 1):                                  # el zaguan se abre a la casa
    p.fill(x, x, 0, H1 - 1, -4, -4, AIR); p.fill(x, x, H1 + 1, H2 - 1, -4, -4, AIR)
    p.put(x, -1, -4, "spruce_planks"); p.put(x, H1, -4, "dark_oak_planks")

def ridge_x(x0, x1, z0, z1, y):
    """Tejado a dos aguas con la cumbrera de este a oeste."""
    mid = (z0 + z1) // 2
    for x in range(x0 - 1, x1 + 2):
        for i in range(mid - z0 + 1):
            stair(p, x, y + i, z0 - 1 + i, "s", "deepslate_tile_stairs"); stair(p, x, y + i, z1 + 1 - i, "n", "deepslate_tile_stairs")
        p.put(x, y + mid - z0 + 1, mid, "deepslate_tile_slab", **{"minecraft:vertical_half": "bottom"})
        if x in (x0, x1):
            for i in range(mid - z0):
                for z in range(z0 + i, z1 - i + 1):
                    if p.get(x, y + 1 + i, z) != "deepslate_tile_stairs": p.put(x, y + 1 + i, z, LOG if (z - z0) % 4 == 1 or i == mid - z0 - 1 else PLASTER, **({"pillar_axis": "y"} if (z - z0) % 4 == 1 or i == mid - z0 - 1 else {}))
        else:
            for i in range(mid - z0): p.fill(x, x, y + 1 + i, y + 1 + i, z0 + 1 + i, z1 - 1 - i, AIR)

ridge_x(-12, 8, -14, -4, H2)
for i in range(5):                                      # frontón de la entrada
    for z in range(-3 - i, 1):
        for x, up in ((-6 + i, "e"), (2 - i, "w")):
            if x == -2: p.put(x, H2 + i, z, "deepslate_tile_slab", **{"minecraft:vertical_half": "bottom"})
            else: stair(p, x, H2 + i, z, up, "deepslate_tile_stairs")
    for x in range(-5 + i, 2 - i):
        if i < 4 and -6 + i + 1 <= x <= 2 - i - 1:
            if i: p.put(x, H2 + i, -1, LOG if x == -2 else PLASTER, **({"pillar_axis": "y"} if x == -2 else {}))
            for z in range(-2 - i, -1): p.put(x, H2 + i, z, AIR)

# ───────── Torre ─────────
TOP = 17
for x in range(8, 15):
    for z in range(-10, -3):
        edge = x in (8, 14) or z in (-10, -4)
        for y in range(-1, TOP + 1):
            if not edge: p.put(x, y, z, AIR); continue
            corner = x in (8, 14) and z in (-10, -4)
            p.put(x, y, z, "polished_deepslate" if corner or y in (6, 12, TOP) else old_stone(x, y, z))
for i in range(5):                                      # chapitel
    r = 4 - i
    for y, solid in ((TOP + 1 + 2 * i, True), (TOP + 2 + 2 * i, False)):
        for a in range(-r, r + 1):
            for b in range(-r, r + 1):
                if max(abs(a), abs(b)) != r: p.put(11 + a, y, -7 + b, AIR); continue
                if solid or abs(a) == abs(b): p.put(11 + a, y, -7 + b, TILE)
                else: stair(p, 11 + a, y, -7 + b, "w" if a == r else "e" if a == -r else "n" if b == r else "s", "deepslate_tile_stairs")
p.put(11, TOP + 11, -7, "dark_oak_fence")

# Escalera de caracol: en las esquinas se anda en llano y en el resto se sube un bloque
RING = [(9, -8), (9, -9), (10, -9), (11, -9), (12, -9), (13, -9), (13, -8), (13, -7), (13, -6), (13, -5), (12, -5), (11, -5), (10, -5), (9, -5), (9, -6), (9, -7)]
CORNERS = {(9, -9), (13, -9), (13, -5), (9, -5)}
def toward(a, b): return {(1, 0): "e", (-1, 0): "w", (0, 1): "s", (0, -1): "n"}[b[0] - a[0], b[1] - a[1]]

p.fill(10, 12, -1, 11, -8, -6, old_stone)               # el machon del centro
p.put(9, -1, -7, "spruce_planks")                       # rellano de la puerta
walk, k, steps = 0, 0, {}
while walk < 13:
    cell = RING[k % 16]
    prev = RING[(k - 1) % 16]
    if cell in CORNERS: p.put(cell[0], walk - 1, cell[1], "spruce_planks")
    else:
        stair(p, cell[0], walk, cell[1], toward(prev, cell)); steps[cell] = walk; walk += 1
    k += 1
for x in range(9, 14):                                  # suelo de la sala alta, con el hueco de la escalera
    for z in range(-9, -4):
        if (x, z) in steps and 9 <= steps[x, z] <= 12 or (x, z) in ((9, -5),): continue
        p.put(x, 12, z, "dark_oak_planks")
for x, y, z in ((10, 3, -7), (12, 6, -7), (11, 9, -8), (11, 4, -6), (11, 1, -8)): p.put(x, y, z, "glowstone")
box(p, 13, 13, -9, "w", "manor_tower"); lantern(p, 12, 13, -9, False)
for y in (13,): p.put(13, y, -5, "barrel", facing_direction=1, open_bit=False)

# ───────── Interior ─────────
# Tabiques de la planta baja: comedor | vestibulo | armeria
for x in (-6, 1):
    for z in range(-13, -4):
        for y in range(H1):
            if z in (-8, -7) and y < 3: continue
            if x == 1 and z in (-12, -13): p.put(x, y, z, "stone_bricks"); continue
            p.put(x, y, z, "stripped_dark_oak_log" if z in (-9, -6) else "spruce_planks", **({"pillar_axis": "y"} if z in (-9, -6) else {}))
# Comedor
p.fill(-11, -11, 0, H2 + 8, -10, -8, "brick_block")
p.put(-11, 0, -9, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "east"}); p.put(-11, 1, -9, AIR)
for z in range(-11, -6): p.put(-8, 0, z, "dark_oak_slab", **{"minecraft:vertical_half": "top"})
for z in (-11, -9, -7): stair(p, -9, 0, z, "w"); stair(p, -7, 0, z, "e")
box(p, -11, 0, -13, "e", "manor_kitchen"); box(p, -11, 0, -12, "e", None, "barrel"); box(p, -11, 1, -12, "e", None, "barrel"); p.put(-7, 3, -13, "web")
lantern(p, -8, 4, -9)
# Vestibulo: la escalera sube hacia el este pegada al fondo
for i in range(6):
    for z in (-13, -12):
        x = -5 + i
        for y in range(i): p.put(x, y, z, "spruce_planks")
        for y in range(i + 1, H1 + 1): p.put(x, y, z, AIR)
        stair(p, x, i, z, "e")
for z in range(-10, -1): p.put(-2, 0, z, "red_carpet")
for z in range(-10, -4):
    for x in (-3, -1): p.put(x, 0, z, "red_carpet")
lantern(p, -2, 4, -5); lantern(p, -4, 4, -10)
# Armeria
box(p, 7, 0, -13, "s", "manor_armory"); p.put(6, 0, -13, "barrel", facing_direction=1, open_bit=False); p.put(6, 1, -13, "barrel", facing_direction=1, open_bit=False)
p.put(3, 0, -13, "anvil", **{"minecraft:cardinal_direction": "north"}); p.put(2, 0, -5, "hay_block", deprecated=0, pillar_axis="y"); p.put(2, 1, -5, "target"); p.put(4, 0, -13, "grindstone", attachment="standing", direction=0)
for z in (-5,):
    for x in (5, 6): p.put(x, 0, z, "spruce_slab", **{"minecraft:vertical_half": "top"})
lantern(p, 4, 4, -9)
# Planta alta: dormitorio | estudio
for z in range(-13, -4):
    for y in range(H1 + 1, H2):
        if z in (-8, -7) and y < H1 + 4: continue
        p.put(-6, y, z, LOG if z in (-9, -6) else PLASTER, **({"pillar_axis": "y"} if z in (-9, -6) else {}))
for x in range(-5, 1): p.put(x, H1 + 1, -11, "dark_oak_fence")
F = H1 + 1
p.put(-10, F, -13, "bed", direction=2, head_piece_bit=True, occupied_bit=False); p.put(-10, F, -12, "bed", direction=2, head_piece_bit=False, occupied_bit=False)
for z, head in ((-13, 1), (-12, 0)): p.tiles[-10, F, z] = {"id": (S_, "Bed"), "color": (B_, 14)}
p.put(-9, F, -13, "bookshelf"); lantern(p, -9, F + 1, -13, False)
box(p, -7, F, -13, "s", "manor_bedroom")
for x in (-10, -9, -8):
    for z in (-10, -9, -8, -7): p.put(x, F, z, "red_carpet")
p.put(-7, F, -5, "barrel", facing_direction=1, open_bit=False); p.put(-7, F + 1, -5, "web")
for x in range(3, 8):
    for y in range(F, F + 3): p.put(x, y, -13, "bookshelf")
for z in (-12, -11):
    for y in range(F, F + 3): p.put(7, y, z, "bookshelf")
for x in (3, 4, 5): p.put(x, F, -8, "dark_oak_slab", **{"minecraft:vertical_half": "top"})
stair(p, 4, F, -9, "n"); lantern(p, 3, F + 1, -8, False)
box(p, 5, F + 1, -8, "n", ""); STUDY = (5, F + 1, -8)   # la carta la mete el script
box(p, 7, F, -5, "n", "manor_study")
for x in range(2, 7):
    for z in (-10, -9, -7, -6):
        if p.get(x, F, z) == AIR: p.put(x, F, z, "brown_carpet")
for x in (-8, -4, 0, 4):                                # tirantes del tejado
    for z in range(-13, -4): p.put(x, H2, z, LOG, pillar_axis="z")
for x, z in ((-8, -9), (0, -9), (4, -9)): lantern(p, x, H2 - 1, z)

# ───────── Huecos ─────────
def window(x, y, z, axis, w, h, state="glass"):
    for a in range(w):
        for b in range(h):
            X, Z = (x + a, z) if axis == "x" else (x, z + a)
            broken = state == "boards"
            if broken and b == h - 1: p.put(X, y + b, Z, AIR)
            elif broken: p.put(X, y + b, Z, "dark_oak_fence")
            else: p.put(X, y + b, Z, "glass_pane")
for x, s in ((-11, "glass"), (-8, "boards"), (3, "glass")): window(x, 1, -4, "x", 2, 2, s)
window(6, 1, -4, "x", 1, 2)
for x in (-11, -7, 5): window(x, F + 1, -4, "x", 2, 2)
window(-3, F + 1, -1, "x", 3, 2)
window(-12, F + 1, -12, "z", 2, 2); window(-12, F + 1, -7, "z", 1, 2)
window(-12, 1, -7, "z", 2, 2)
for x in (-10, -3): window(x, F + 1, -14, "x", 2, 2, "boards" if x == -3 else "glass")
window(3, 1, -14, "x", 2, 2)
for y, h in ((3, 2), (8, 3), (14, 2)):
    window(11, y, -4, "x", 1, h); window(14, y, -7, "z", 1, h); window(11, y, -10, "x", 1, h)
for y in range(4): p.fill(-3, -1, y, y, -1, -1, AIR)    # la puerta reventada
p.fill(-3, -1, -1, -1, -1, -1, "polished_deepslate"); p.fill(-4, 0, -1, -1, 0, 0, "polished_deepslate")
p.put(-1, 0, 1, "spruce_slab", **{"minecraft:vertical_half": "bottom"}); p.put(0, 0, 2, "spruce_slab", **{"minecraft:vertical_half": "bottom"}); p.put(-3, 0, -2, "web")
for x in (-5, 1):
    p.put(x, 4, 0, "dark_oak_fence"); lantern(p, x, 3, 0)
    p.put(x, F + 3, 0, "wall_banner", facing_direction=3)
    p.tiles[x, F + 3, 0] = {"id": (S_, "Banner"), "Base": (I_, 1), "Type": (I_, 0), "Patterns": (L_, (C_, [{"Color": (I_, 11), "Pattern": (S_, "cr")}, {"Color": (I_, 11), "Pattern": (S_, "cbo")}]))}
p.fill(8, 8, 0, 2, -8, -6, "polished_deepslate"); p.fill(8, 8, 0, 1, -7, -7, AIR); p.put(8, -1, -7, "polished_deepslate")

# Bajada al sotano: el primer tramo esta en el suelo de la torre
def down(q):
    walk = 0
    path = [(9, -7), (9, -6), (9, -5), (10, -5), (11, -5), (12, -5), (13, -5), (13, -6), (13, -7), (13, -8), (13, -9), (12, -9), (11, -9), (10, -9), (9, -9), (9, -8)]
    for a, c in zip(path, path[1:]):
        if walk == -7: q.put(c[0], -8, c[1], "polished_deepslate"); q.fill(c[0], c[0], -7, -2, c[1], c[1], AIR); continue
        if c in CORNERS: q.fill(c[0], c[0], walk, -2, c[1], c[1], AIR); q.put(c[0], walk - 1, c[1], "stone_bricks")
        else:
            walk -= 1
            q.fill(c[0], c[0], walk + 1, -2, c[1], c[1], AIR); stair(q, c[0], walk, c[1], toward(c, a), "stone_brick_stairs")
for x, z in ((9, -5), (10, -5), (11, -5), (12, -5), (13, -5), (13, -6)): p.put(x, -1, z, AIR)
for x, z in ((13, -7), (13, -8), (10, -9), (11, -9), (12, -9)): p.put(x, -1, z, "spruce_planks")
stair(p, 9, -1, -6, "n", "stone_brick_stairs")

# ───────── Patio ─────────
for x in range(-20, 21):
    if -5 <= x <= 1: continue
    high = rnd.randint(0, 1) if -16 < x < -11 else 3
    for y in range(high): p.put(x, y, 15, old_stone(x, y, 15))
    if high == 3 and x % 2: p.put(x, 3, 15, "stone_bricks")
for x in (-20, 20):
    for z in range(-15, 16):
        for y in range(3): p.put(x, y, z, old_stone(x, y, z))
        if z % 2: p.put(x, 3, z, "stone_bricks")
for x in range(-19, 20):
    for y in range(3): p.put(x, y, -15, old_stone(x, y, -15))
    if x % 2: p.put(x, 3, -15, "stone_bricks")
for x in (-5, 1):
    p.fill(x, x, 0, 5, 15, 15, "polished_deepslate"); p.put(x, 6, 15, "glowstone")
for y in range(4): p.fill(-4, -3, y, y, 15, 15, "iron_bars")
for x, z in ((-1, 13), (-1, 12), (0, 13), (0, 12)): p.put(x, 0, z, "dark_oak_trapdoor", direction=0, open_bit=False, upside_down_bit=False)
for x, y, z in ((-9, 0, 9), (-8, 0, 9), (-7, 0, 9), (4, 0, 9), (5, 0, 9), (6, 0, 8)): p.put(x, y, z, "hay_block", deprecated=0, pillar_axis="x")
for x, y, z in ((-8, 1, 9), (5, 1, 9)): p.put(x, y, z, "barrel", facing_direction=1, open_bit=False)
for x, z in ((-10, 9), (-6, 10), (3, 10), (7, 8)): p.put(x, 0, z, "dark_oak_fence"); p.put(x, 1, z, "dark_oak_fence")
box(p, 6, 0, 7, "n", "manor_yard")
for a in range(-3, 4):                                  # la fuente seca
    for b in range(-3, 4):
        q, r = abs(a) + abs(b), max(abs(a), abs(b))
        if q <= 5 and (r == 3 or q == 5): p.put(-12 + a, 0, 3 + b, "polished_deepslate_slab", **{"minecraft:vertical_half": "bottom"})
        elif q < 5: p.put(-12 + a, -1, 3 + b, "stone_bricks")
p.fill(-12, -12, 0, 1, 3, 3, "stone_bricks"); p.put(-12, 2, 3, "polished_deepslate_slab", **{"minecraft:vertical_half": "bottom"})
def dead_tree(x, z, h):
    p.fill(x, x, 0, h - 1, z, z, LOG, pillar_axis="y")
    for a, b, y, n in ((1, 0, h - 3, 2), (-1, 0, h - 2, 2), (0, 1, h - 2, 1), (0, -1, h - 4, 2)):
        for i in range(1, n + 1): p.put(x + a * i, y + (i > 1), z + b * i, LOG, pillar_axis="x" if a else "z")
        p.put(x + a * n, y + (n > 1) + 1, z + b * n, "dark_oak_fence")
dead_tree(-16, 11, 7); dead_tree(15, 4, 8); dead_tree(17, -12, 7)
for x in (12, 14, 16):                                  # las tumbas de los que cayeron primero
    for z in (10, 13):
        if (x, z) == (16, 13): continue
        p.put(x, 0, z, "mossy_cobblestone"); p.put(x, -1, z + 1, "coarse_dirt"); p.put(x, 0, z + 1, "short_grass" if z == 10 else AIR)
for x in list(range(-19, -5)) + list(range(2, 8)):
    if rnd.random() < .8: p.put(x, 0, -2, "spruce_leaves", persistent_bit=True, update_bit=False)
for _ in range(70):
    x, z = rnd.randint(-19, 19), rnd.randint(1, 14)
    if p.get(x, 0, z) == AIR and p.get(x, -1, z) == "grass_block": p.put(x, 0, z, "short_grass")

# Guia para el script: bajo la alfombra, el centro y hacia donde mira la fachada
mx, _, mz = MARKER
p.put(mx, -1, mz, "crying_obsidian"); p.put(mx, -1, mz + 1, "chiseled_polished_blackstone")

def read_entity(path, kind):
    """Copia los datos completos de una entidad ya guardada por el juego en otra estructura."""
    raw, at = open(path, "rb").read(), [0]
    def num(f):
        v = struct.unpack_from("<" + f, raw, at[0])[0]; at[0] += struct.calcsize("<" + f); return v
    def text():
        n = num("H"); at[0] += n; return raw[at[0] - n:at[0]].decode()
    def value(t):
        if t < 7: return num("_bhiqfd"[t])
        if t == 7: return [num("b") for _ in range(num("i"))]
        if t == 8: return text()
        if t == 9:
            k = num("b"); return (k, [value(k) for _ in range(num("i"))])
        if t == 10:
            d = {}
            while (k := num("b")):
                name = text(); d[name] = (k, value(k))
            return d
        return [num("i") for _ in range(num("i"))]
    num("b"); text()
    return next(e for e in value(10)["structure"][1]["entities"][1][1] if e["identifier"][1] == kind)

guide = read_entity(os.path.join(ROOT, "structures", "udaw", "farm.mcstructure"), "udaw:spawner2")
guide.update(identifier=(S_, "udaw:manor"), definitions=(L_, (S_, ["+udaw:manor"])), UniqueID=(Q_, -4234837750001),
             Pos=(L_, (F_, [mx - p.lo[0] + .5, float(-p.lo[1]), mz - p.lo[2] + .5])))
house.entities.append(guide)

# ───────── Sotano ─────────
cellar = Piece((-12, -8, -14), (14, -2, -4))
q = cellar
for x in range(-12, 9):
    for z in range(-14, -3):
        edge = x in (-12, 8) or z in (-14, -4)
        for y in range(-8, -1):
            if y == -8: q.put(x, y, z, "polished_deepslate")
            elif y == -2 or edge: q.put(x, y, z, old_stone(x, y, z))
            else: q.put(x, y, z, AIR)
for x in range(8, 15):
    for z in range(-10, -3):
        for y in range(-8, -1): q.put(x, y, z, old_stone(x, y, z))
down(q)
q.fill(8, 8, -7, -5, -9, -8, AIR); q.fill(8, 8, -8, -8, -9, -8, "polished_deepslate")
for y in (-6,): q.put(11, y, -8, "glowstone")
for x in (-3, 3):
    for z in (-11, -7): q.fill(x, x, -7, -3, z, z, "polished_deepslate")
BARS = [(-7, y, z) for y in range(-7, -2) for z in range(-13, -4)]
for c in BARS: q.put(*c, "iron_bars")
q.fill(-10, -10, -7, -7, -10, -8, "polished_deepslate"); q.fill(-10, -10, -8, -8, -10, -8, "gold_block")
VAULT = (-10, -6, -9); box(q, *VAULT, "e", "manor_vault"); lantern(q, -10, -6, -10, False); lantern(q, -10, -6, -8, False)
for c in ((7, -7, -13), (6, -7, -13), (7, -6, -13), (7, -7, -5), (-6, -7, -13), (-5, -7, -13)): q.put(*c, "barrel", facing_direction=1, open_bit=False)
box(q, 0, -7, -13, "s", "manor_cellar"); box(q, 5, -7, -5, "n", "manor_cellar")
for c in ((1, -7, -13), (-1, -7, -13), (-6, -3, -5), (7, -3, -13)): q.put(*c, "hay_block" if c[1] == -7 else "web", **({"deprecated": 0, "pillar_axis": "y"} if c[1] == -7 else {}))
for x, z in ((0, -9), (6, -9), (-5, -9)): lantern(q, x, -3, z)

# ───────── Salida ─────────
CONNECTED = {"glass_pane", "iron_bars", "dark_oak_fence"}
rel = lambda c: [c[i] - MARKER[i] for i in range(3)]
if __name__ == "__main__":
    here = os.path.join(ROOT, "structures", "udaw")
    a, b = house.save(os.path.join(here, "manor.mcstructure")), cellar.save(os.path.join(here, "manor_cellar.mcstructure"))
    data = {
        "houseMin": rel(house.lo), "houseSize": house.size, "cellarMin": rel(cellar.lo), "cellarSize": cellar.size,
        "vault": rel(VAULT), "pedestal": rel((-10, -8, -10)), "study": rel(STUDY), "bars": [rel(c) for c in BARS],
        "connected": [rel(c) for c, v in house.cells.items() if v[0] in CONNECTED],
    }
    with open(os.path.join(ROOT, "scripts", "entities", "manor_data.js"), "w") as f:
        f.write("// Lo escribe tools/build-manor.py. Posiciones respecto a la marca (udaw:manor), con la fachada hacia +z.\nexport const MANOR = ")
        f.write(json.dumps(data, separators=(",", ":")) + ";\n")
    print("casa", house.size, a, "bloques distintos; sotano", cellar.size, b)
    if len(sys.argv) > 1:
        json.dump([[*c, v[0], dict(v[1])] for P in (house, cellar) for c, v in P.cells.items() if v[0] != AIR], open(sys.argv[1], "w"))
