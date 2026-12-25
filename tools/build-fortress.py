#!/usr/bin/env python3
"""Construye la fortaleza de los saqueadores (structures/udaw/fortress_*.mcstructure).

Uso: python3 tools/build-fortress.py [celdas.json]      (desde la raiz del behavior pack)

Coordenadas: x hacia el este, z hacia el sur (la puerta), y = 0 a ras de suelo.
Se guarda en 9 piezas porque entera no cabria en una sola. Las coloca
scripts/entities/fortress.js, que antes allana el terreno: en las piezas no hay
aire, lo que no se construye se deja como este.
Escribe tambien scripts/entities/fortress_data.js: piezas, puestos y bloques que
hay que unir a sus vecinos. Los puestos se comprueban aqui (suelo y sitio libre).
"""
import importlib.util, json, math, os, random, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("manor", os.path.join(HERE, "build-manor.py"))
manor = importlib.util.module_from_spec(spec); spec.loader.exec_module(manor)
ROOT, S_, L_, C_, I_, B_ = manor.ROOT, manor.S_, manor.L_, manor.C_, manor.I_, manor.B_
rnd = random.Random(1571); r = rnd.random

W, D = 46, 54                                           # mitad de la planta (hasta la cara de fuera de los muros)
H, H2 = 10, 14                                          # adarve de la muralla y de la segunda
KX, KZ0, KZ1 = 17, -47, -15                             # castillo
FLOORS = [-1, 9, 18, 27, 37]                            # forjados del castillo; el ultimo es la azotea
VX, VZ = 0, -31                                         # vortice

f = manor.Piece((-56, -1, -61), (56, 58, 63))
AIR = "air"
SOFT = {AIR, "red_carpet", "brown_carpet", "gray_carpet", "green_carpet", "web", "torch", "wheat", "carrots", "potatoes", "frame", "wall_banner", *(f"light_block_{i}" for i in range(16))}      # se puede estar encima o atravesarlo
SOLID_AIR = set()                                       # huecos abiertos a proposito

def put(x, y, z, n, **s): f.put(x, y, z, n, **s)
def rm(x, y, z): f.cells.pop((x, y, z), None); f.tiles.pop((x, y, z), None)
def fill(x0, x1, y0, y1, z0, z1, n, **s): f.fill(x0, x1, y0, y1, z0, z1, n, **s)
def clear(x0, x1, y0, y1, z0, z1):
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            for z in range(z0, z1 + 1): rm(x, y, z)
def get(x, y, z): return f.cells.get((x, y, z), (AIR,))[0]
def log(x, y, z, axis="y"): put(x, y, z, "dark_oak_log", pillar_axis=axis)
def hay(x, y, z): put(x, y, z, "hay_block", deprecated=0, pillar_axis="y")
def barrel(x, y, z): put(x, y, z, "barrel", facing_direction=1, open_bit=False)
def lantern(x, y, z, hanging=False): put(x, y, z, "lantern", hanging=hanging)
def slab(x, y, z, n, top=False): put(x, y, z, n, **{"minecraft:vertical_half": "top" if top else "bottom"})
def stair(x, y, z, up, kind="spruce_stairs", flip=False): manor.stair(f, x, y, z, up, kind, flip)
def chest(x, y, z, facing, table): manor.box(f, x, y, z, facing, table)
def banner(x, y, z, facing=3):
    put(x, y, z, "wall_banner", facing_direction=facing)
    f.tiles[x, y, z] = {"id": (S_, "Banner"), "Base": (I_, 15), "Type": (I_, 1)}    # el estandarte de los saqueadores
def bed(x, y, z):                                       # la cabecera hacia -z
    for dz, head in ((0, True), (1, False)):
        put(x, y, z + dz, "bed", direction=2, head_piece_bit=head, occupied_bit=False)
        f.tiles[x, y, z + dz] = {"id": (S_, "Bed"), "color": (B_, 14 if x % 2 else 7)}

def cardinal(x, y, z, n, facing): put(x, y, z, n, **{"minecraft:cardinal_direction": manor.DIR[facing]}, **({"powered_bit": False} if n == "lectern" else {}))
def candles(x, y, z, n=3, kind="candle"): put(x, y, z, kind, candles=n - 1, lit=True)
def torch(x, y, z, side="top"): put(x, y, z, "torch", torch_facing_direction=side)       # side: donde se apoya
def cauldron(x, y, z, level=6): put(x, y, z, "cauldron", cauldron_liquid="water", fill_level=level)
def frame(x, y, z, facing, item):                       # facing: 2 norte, 3 sur, 4 oeste, 5 este
    put(x, y, z, "frame", facing_direction=facing, item_frame_map_bit=False, item_frame_photo_bit=False)
    f.tiles[x, y, z] = {"id": (S_, "ItemFrame"), "ItemDropChance": (manor.F_, 1.0), "ItemRotation": (manor.F_, 0.0),
                        "Item": (C_, {"Name": (S_, item), "Count": (B_, 1), "Damage": (2, 0), "WasPickedUp": (B_, 0)})}
def rug(x0, x1, y, z0, z1, *colours):                   # solo donde no hay nada
    for x in range(x0, x1 + 1):
        for z in range(z0, z1 + 1):
            edge = x in (x0, x1) or z in (z0, z1)
            if (x, y, z) not in f.cells: put(x, y, z, f"{colours[0] if edge else colours[-1]}_carpet")
def table(x0, x1, y, z0, z1):
    for x in range(x0, x1 + 1):
        for z in range(z0, z1 + 1): slab(x, y, z, "dark_oak_slab", True)
def crates(x, y, z, *heights):                          # pilas de barriles hacia +z
    for i, h in enumerate(heights):
        for k in range(h): barrel(x, y + k, z + i)
def brazier(x, y, z):
    put(x, y, z, "polished_deepslate"); put(x, y + 1, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "south"})
def chandelier(x, top, z, drop=2):
    for y in range(top - drop, top + 1): put(x, y, z, "dark_oak_fence")
    for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        put(x + a, top - drop, z + b, "dark_oak_fence"); lantern(x + a, top - drop - 1, z + b, True)
def partition(ax, at, i0, i1, y0, y1, doors=()):
    """Tabique de madera entre habitaciones. ax: el eje por el que corre; doors: donde empieza cada paso, de 2 x 3."""
    gaps = {d + k for d in doors for k in (0, 1)}
    for i in range(i0, i1 + 1):
        for y in range(y0, y1 + 1):
            if i in gaps and y < y0 + 3: continue
            c = (i, y, at) if ax == "x" else (at, y, i)
            if y == y0 + 3 or (i - i0) % 4 == 0 and i not in gaps: put(*c, "dark_oak_log", pillar_axis=ax if y == y0 + 3 else "y")
            else: put(*c, "spruce_planks")

def wall(x, y, z):
    a = r()
    if y < 2: return "cobblestone" if a < .6 else "mossy_cobblestone"
    return "cracked_stone_bricks" if a < .16 else "mossy_stone_bricks" if a < .16 + max(0, .18 - y * .02) else "cobblestone" if a < .4 else "stone_bricks"

def keep(x, y, z):                                      # cuanto mas arriba, mas lo ha cambiado la magia
    t, a = (y - 20) / 22, r()
    if a < max(0, t) * .95: return "crying_obsidian" if r() < .12 else "polished_blackstone_bricks" if r() < .55 else "chiseled_polished_blackstone"
    return "deepslate_bricks" if a > .45 else "cracked_deepslate_bricks" if a > .35 else "polished_deepslate"

# ───────── Suelo ─────────
for x in range(-W + 1, W):
    for z in range(-D + 1, D):
        a = r(); path = abs(x) <= 2 + (r() < .4) and z > -14
        put(x, -1, z, "gravel" if path and a < .75 else "coarse_dirt" if a < .42 else "gravel" if a < .5 else "grass_block")
for z in range(D, 64):
    for x in range(-3, 4):
        if r() < .8 - abs(x) * .12: put(x, -1, z, "gravel")

# ───────── Muralla ─────────
def tower(cx, cz, R, h, floors, roof=True):
    """Torre cuadrada con las esquinas cortadas, maciza hasta el primer piso."""
    low = floors[0]
    for x in range(cx - R, cx + R + 1):
        for z in range(cz - R, cz + R + 1):
            dx, dz = abs(x - cx), abs(z - cz)
            if dx == R and dz == R: continue
            edge = dx == R or dz == R or (dx == R - 1 and dz == R - 1)
            clear(x, x, 0, h + 1, z, z)
            for y in range(h):
                if edge or y < low: put(x, y, z, wall(x, y, z) if edge else "cobblestone")
            for y in [*floors, h]: put(x, y, z, wall(x, y, z) if edge else "dark_oak_planks")
    for x in range(cx - R - 1, cx + R + 2):
        for z in range(cz - R - 1, cz + R + 2):
            dx, dz = abs(x - cx), abs(z - cz)
            if max(dx, dz) == R + 1 and not (dx >= R and dz >= R):
                put(x, h, z, wall(x, h, z)); put(x, h + 1, z, wall(x, h + 1, z))
                if (x + z) % 2: put(x, h + 2, z, wall(x, h + 2, z))
    for y in range(4, h - 1, 5):
        for sx, sz in ((R, 0), (-R, 0), (0, R), (0, -R)):
            if y > low: rm(cx + sx, y + 1, cz + sz); rm(cx + sx, y + 2, cz + sz)
    if roof:
        for sx in (-1, 1):
            for sz in (-1, 1):
                for y in range(h + 1, h + 6): log(cx + sx * (R - 1), y, cz + sz * (R - 1))
        for i in range(R + 2):
            q = R + 1 - i
            for x in range(cx - q, cx + q + 1):
                for z in range(cz - q, cz + q + 1):
                    if max(abs(x - cx), abs(z - cz)) == q: put(x, h + 6 + i, z, "spruce_planks" if r() < .12 else "dark_oak_planks")
        put(cx, h + 6 + R + 1 - 0, cz, "dark_oak_planks")
        for y in range(h + 6, h + 6 + R + 1): put(cx, y, cz, "dark_oak_fence")
        lantern(cx, h + 5, cz, True)

def ladder(x, y0, y1, z, facing):
    for y in range(y0, y1 + 1): put(x, y, z, "ladder", facing_direction=facing)

def curtain(x0, x1, z0, z1, h, ax, out):
    fill(x0, x1, 0, h - 1, z0, z1, wall)
    for x in range(x0, x1 + 1):
        for z in range(z0, z1 + 1):
            if (z if ax == "x" else x) != out: continue
            i = x if ax == "x" else z
            put(x, h, z, wall(x, h, z))
            if i % 3: put(x, h + 1, z, wall(x, h + 1, z))
    for i in range(x0 if ax == "x" else z0, (x1 if ax == "x" else z1) + 1):
        if i % 8 == 4:                                  # contrafuertes
            o = out + (1 if out > 0 or h == H2 and ax == "x" else -1)
            for y in range(h - 2): put(*((i, y, o) if ax == "x" else (o, y, i)), "cobblestone")

curtain(-W, W, D - 3, D, H, "x", D); curtain(-W, W, -D, -D + 3, H, "x", -D)
curtain(W - 3, W, -D, D, H, "z", W); curtain(-W, -W + 3, -D, D, H, "z", -W)
for sx in (-1, 1):
    for z in (-D + 1, 0, D - 1):
        cx = sx * (W - 1); tower(cx, z, 5, 15, [H - 1])
        for s in (-1, 1):                               # el adarve atraviesa las torres
            if abs(z + s * 5) < D - 5: clear(min(cx, cx - sx * 2), max(cx, cx - sx * 2), H, H + 2, z + s * 5, z + s * 5)
        if z: clear(cx - sx * 5, cx - sx * 5, H, H + 2, *sorted((z, z - (2 if z > 0 else -2))))
        ladder(cx + sx * 2, H, 15, z + 4, 2); lantern(cx - sx * 3, H, z)
# Puerta: dos torres, el cuerpo del centro y el rastrillo a medio subir
for x in (-8, 8):
    tower(x, D - 1, 4, 17, [H - 1, 13]); s = 1 if x > 0 else -1
    clear(x + s * 4, x + s * 4, H, H + 2, D - 3, D - 1)
    ladder(x + s * 2, H, 17, D - 1 + 3, 2); lantern(x - s * 2, H, D - 3)
fill(-4, 4, 0, 13, D - 4, D, wall); clear(-2, 2, 0, 6, D - 4, D); clear(-3, 3, 0, 5, D - 4, D)
for x in range(-3, 4):
    for y in range(4, 6): put(x, y, D - 1, "iron_bars")
for x in range(-3, 4):
    put(x, 14, D + 1, wall(x, 14, D)); put(x, 13, D + 1, wall(x, 13, D))
    if x % 2: put(x, 15, D + 1, wall(x, 15, D))
    for z in range(D - 4, D + 1): clear(x, x, 14, 16, z, z)
for x in (-4, 4): clear(x, x, 14, 15, D - 3, D - 1)
for x in (-2, 0, 2): banner(x, 11, D + 1)
for x in (-8, 8): banner(x, 9, D + 4)
def steps(x0, z0, dx, dz, n, up, width):                # escalera pegada al muro, maciza por debajo
    for i in range(n):
        for w in range(width):
            x, z = x0 + dx * i + (0 if dx else w), z0 + dz * i + (0 if dz else w)
            clear(x, x, 0, i + 3, z, z)
            for y in range(i): put(x, y, z, "cobblestone")
            stair(x, i, z, up, "stone_brick_stairs")
for s in (-1, 1): steps(s * 16, D - 5, s, 0, H, "e" if s > 0 else "w", 2)
for i in range(-52, 53, 2):                             # estacas
    if abs(i) > 6:
        for y in range(2 + (r() < .5)): put(i, y, D + 7, "stripped_dark_oak_log", pillar_axis="y")
for z in range(-D, D + 6, 2):
    for s in (-1, 1):
        for y in range(2 + (r() < .5)): put(s * (W + 8), y, z, "stripped_dark_oak_log", pillar_axis="y")

# ───────── Campamentos ─────────
def tent(cx, cz, wool, inside):
    for i in range(4):
        for s in (-1, 1):
            for j in range(-3, 4): put(cx + j, i, cz + s * (3 - i), f"{wool}_wool" if j % 4 else "gray_wool")
    for j in (-4, 4):
        for y in range(5): put(cx + j, y, cz, "dark_oak_fence")
    for j in (-2, 0, 2): put(cx + j, 0, cz + 1, "brown_carpet")
    lantern(cx, 2, cz, True)
    if inside == "chest": chest(cx + 2, 0, cz - 1, "w", "fortress_camp")
    elif inside == "bed": bed(cx - 2, 0, cz - 1)
    else: barrel(cx + 2, 0, cz - 1); barrel(cx + 1, 0, cz - 1)
C, n = ["white", "white", "red", "gray"], 0
TAKEN = {(34, 12), (24, 12), (34, 21), (24, 21), (-34, 12), (-34, 21), (-24, 12), (-24, 21)}
for z in (12, 21, 30, 39):
    for x in (-34, -24, -14, 14, 24, 34):
        if (x, z) in TAKEN: continue
        tent(x, z, C[n % 4], ("chest", "bed", "barrel")[n % 3]); n += 1
FIRES = [(-19, 34), (19, 34), (19, 25), (-9, 25), (9, 39)]
for x, z in FIRES:
    fill(x - 1, x + 1, -1, -1, z - 1, z + 1, "gravel")
    put(x, 0, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "south"})
    for a, b in ((3, 0), (-3, 0)):
        if get(x + a, 0, z + b) == AIR: put(x + a, 0, z + b, "stripped_dark_oak_log", pillar_axis="z")
# Cuadras de los devastadores, con la entrada abierta
for px in (-36, -23):
    for x in range(px - 6, px + 7):
        for z in range(8, 25):
            if r() < .3: hay(x, -1, z)
            else: put(x, -1, z, "coarse_dirt")
    for x in range(px - 6, px + 7):
        for z in (8, 24):
            for y in (0, 1):
                if z == 24 and abs(x - px) <= 2: continue
                if (x - px) % 6 == 0 or z == 24 and abs(x - px) == 3: log(x, y, z)
                else: put(x, y, z, "dark_oak_fence")
    for z in range(8, 25):
        for x in (px - 6, px + 6):
            for y in (0, 1):
                if z % 8 == 0: log(x, y, z)
                else: put(x, y, z, "dark_oak_fence")
    fill(px - 6, px + 6, 4, 4, 8, 14, "dark_oak_planks")
    for x in (px - 6, px + 6):
        for y in range(4): log(x, y, 14); log(x, y, 8)
    for x in (px - 3, px + 3): hay(x, 0, 10); hay(x, 0, 11); hay(x, 1, 10)
    lantern(px, 3, 11, True)
# Patio de armas
for x in range(17, 41):
    for z in range(8, 27): put(x, -1, z, "gravel" if r() < .7 else "coarse_dirt")
for x in range(24, 40, 5): put(x, 0, 24, "dark_oak_fence"); hay(x, 1, 24); put(x, 2, 24, "target")
for z in (11, 15, 19):
    for x in (18, 19): barrel(x, 0, z)
for x in (30, 36): chest(x, 0, 9, "s", "fortress_armory"); barrel(x + 1, 0, 9); barrel(x + 1, 1, 9)
put(33, 0, 9, "anvil", **{"minecraft:cardinal_direction": "north"}); put(34, 0, 9, "grindstone", attachment="standing", direction=0)
for x, z in ((-6, 5), (6, 5), (-6, 45), (6, 45), (-6, 18), (6, 18), (-6, 32), (6, 32), (38, 30), (-41, 30), (41, 3), (-41, 3), (41, 45), (-41, 45), (28, 3), (-28, 3), (-28, 45), (28, 45),
             (36, -14), (-36, -14), (36, -30), (-36, -30), (36, -46), (-36, -46)):
    if get(x, 0, z) != AIR: continue
    put(x, 0, z, "dark_oak_fence"); put(x, 1, z, "dark_oak_fence"); lantern(x, 2, z)

# ───────── Patios ─────────
def free(x0, x1, z0, z1, y=0): return [(x, z) for x in range(x0, x1 + 1) for z in range(z0, z1 + 1) if get(x, y, z) != AIR]
def pen(x0, x1, z0, z1, gate):
    for x in range(x0, x1 + 1):
        for z in range(z0, z1 + 1):
            if (x in (x0, x1) or z in (z0, z1)) and (x, z) not in gate and get(x, 0, z) == AIR: put(x, 0, z, "dark_oak_fence")
def cart(x, z, cargo):                                  # tres de ancho con las ruedas y cuatro de largo
    for b in range(4): slab(x, 0, z + b, "spruce_slab", True); slab(x + 1, 0, z + b, "spruce_slab", True)
    for a in (-1, 2):
        for b in (0, 3): put(x + a, 0, z + b, "grindstone", attachment="standing", direction=1)
    put(x, 0, z + 4, "dark_oak_fence"); put(x + 1, 0, z + 4, "dark_oak_fence")
    for i, h in enumerate(cargo):
        for k in range(h): (hay if (i + k) % 3 == 0 else barrel)(x + i % 2, 1 + k, z + i // 2)
# Huerto
pen(-41, -30, -46, -33, {(-34, -33), (-35, -33)})
for x in range(-40, -30):
    for z in range(-45, -33):
        if x == -36: put(x, -1, z, "water", liquid_depth=0); continue
        put(x, -1, z, "farmland", moisturized_amount=7)
        if r() < .08: continue
        row = (z + 45) // 3
        if row == 3: put(x, 0, z, "pumpkin", **{"minecraft:cardinal_direction": "south"}) if (x + z) % 3 == 0 else None
        else: put(x, 0, z, ("wheat", "carrots", "potatoes")[row], growth=7 if r() < .7 else 4)
for z in (-42, -36): slab(-36, 0, z, "spruce_slab")
put(-31, 0, -31, "composter", composter_fill_level=7); hay(-32, 0, -31); hay(-31, 0, -30)
# Pozo
fill(-37, -35, 0, 0, -26, -24, "mossy_cobblestone"); put(-36, 0, -25, "water", liquid_depth=0)
for a in (-1, 1):
    for b in (-1, 1): put(-36 + a, 1, -25 + b, "dark_oak_fence"); put(-36 + a, 2, -25 + b, "dark_oak_fence")
for a in range(-1, 2):
    for b in range(-1, 2): slab(-36 + a, 3, -25 + b, "spruce_slab")
lantern(-36, 2, -25, True); cauldron(-34, 0, -24, 5)
# Lena
for y, xs in ((0, range(-41, -37)), (1, range(-40, -38))):
    for x in xs:
        for z in range(-21, -14): log(x, y, z, "z")
fill(-33, -32, 0, 1, -21, -17, "spruce_planks"); fill(-31, -31, 0, 0, -21, -18, "spruce_planks"); put(-36, 0, -18, "stripped_dark_oak_log", pillar_axis="y"); crates(-31, 0, -14, 2, 1)
# Herreria
for x in range(31, 42):
    for z in range(-45, -35): put(x, -1, z, "cobblestone" if r() < .55 else "gravel")
for x in (31, 36, 41):
    for z in (-45, -36):
        for y in range(4): log(x, y, z)
for x in range(30, 43):
    for z in range(-46, -34):
        if (x, 4, z) not in f.cells: put(x, 4, z, "dark_oak_planks" if (x + z) % 5 else "spruce_planks")
fill(39, 41, 0, 3, -43, -39, "brick_block"); clear(39, 40, 1, 2, -42, -40)
for z in (-42, -41, -40): put(40, 1, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "west"})
fill(41, 41, 4, 8, -42, -40, "brick_block")
cardinal(39, 0, -38, "blast_furnace", "w"); cardinal(39, 0, -44, "blast_furnace", "w"); cauldron(37, 0, -44, 6); put(36, 0, -41, "anvil", **{"minecraft:cardinal_direction": "west"}); put(36, 0, -39, "smithing_table")
put(33, 0, -44, "grindstone", attachment="standing", direction=0); crates(32, 0, -44, 2, 1, 1); put(34, 0, -37, "coal_block"); put(33, 0, -37, "coal_block"); put(33, 1, -37, "coal_block"); put(32, 0, -37, "raw_iron_block"); chest(32, 0, -39, "e", "fortress_armory")
for x in (34, 38): lantern(x, 3, -40, True)
# Tumbas abiertas: los que enterraron aqui ya no estan
for x in (32, 36, 40):
    for z in (-26, -20):
        if x == 36 and z == -26: z = -25
        put(x, 0, z - 1, "mossy_cobblestone"); slab(x, 1, z - 1, "cobblestone_slab")
        for b in range(3): put(x, -1, z + b, AIR); put(x + 1, 0, z + b, "coarse_dirt") if b < 2 or r() < .5 else None
# Carros junto a la puerta y entre las murallas
cart(-13, 44, (2, 1, 2, 2, 1, 1)); cart(12, 44, (1, 2, 2, 1, 2)); cart(-18, 1, (1, 1, 2, 1)); cart(35, 1, (2, 2, 1, 1, 2)); cart(33, -11, (1, 2, 1))
for x, z, hs in ((-22, 1, (2, 1, 2)), (20, 2, (1, 2)), (21, 2, (2, 1)), (-34, 2, (2, 2, 1)), (14, 2, (1, 1)), (-40, 44, (3, 2, 1)), (40, 43, (1, 2, 2)), (-32, 46, (2, 1)), (33, 46, (1, 2)), (-19, 46, (1, 1)), (21, 46, (2,))):
    if not free(x, x, z, z + len(hs) - 1): crates(x, 0, z, *hs)
for x, z in ((-30, 46), (31, 46), (10, 3), (-11, 3), (-25, 46), (-36, 46)):
    if get(x, 0, z) == AIR: hay(x, 0, z)
for x in (-5, 5): brazier(x, 0, 47); brazier(x, 0, -1)

# ───────── Segunda muralla ─────────
curtain(-28, 28, -7, -4, H2, "x", -4); curtain(-28, -25, -D + 4, -4, H2, "z", -28); curtain(25, 28, -D + 4, -4, H2, "z", 28)
for s in (-1, 1):
    tower(s * 27, -5, 5, 19, [H2 - 1]); clear(s * 22, s * 22, H2, H2 + 2, -7, -5)
    clear(min(s * 25, s * 27), max(s * 25, s * 27), H2, H2 + 2, -10, -10); ladder(s * 29, H2, 19, -1, 2); lantern(s * 24, H2, -3)
    tower(s * 7, -5, 3, 20, [H2 - 1], roof=False); clear(s * 4, s * 4, H2, H2 + 2, -7, -5); clear(s * 10, s * 10, H2, H2 + 2, -7, -5)
    ladder(s * 7, H2, 20, -3, 2); lantern(s * 8, 21, -6)
    steps(s * 24, -14, 0, -1, H2, "n", 1)               # al adarve se sube por detras
for x in range(-3, 4):
    for z in range(-7, -2): clear(x, x, 0, 6 if abs(x) < 3 else 5, z, z)
    for y in (5, 6):
        if abs(x) < 3 or y == 5: put(x, y, -5, "iron_bars")
for x in (-2, 0, 2): banner(x, 12, -3)

for s in (-1, 1):                                       # entre la segunda muralla y el castillo
    for z, hs in ((-41, (2, 1)), (-35, (1, 2, 2)), (-29, (1,))): crates(s * 20, 0, z, *hs)
    hay(s * 20, 0, -31); hay(s * 20, 1, -31); hay(s * 20, 0, -30); put(s * 20, 0, -43, "composter", composter_fill_level=0)
    brazier(s * 5, 0, -12); hay(s * 11, 0, -10); hay(s * 12, 0, -10); hay(s * 11, 1, -10); crates(s * 13, 0, -11, 1, 2)
# Los cuartos de las torres, con sus provisiones
for s in (-1, 1):
    for z in (-D + 1, 0, D - 1):
        x = s * (W + 2); barrel(x, H, z - 2); barrel(x, H, z - 1); barrel(x, H + 1, z - 1); put(x, H, z, "crafting_table"); hay(x, H, z + 1); candles(x, H + 1, z, 2)
        hay(s * (W + 2), 16, z - 2); barrel(s * (W + 2), 16, z - 1)
    barrel(s * 30, H2, -6); barrel(s * 30, H2, -5); barrel(s * 30, H2 + 1, -5); hay(s * 30, H2, -4)
    for y in (H, 14): barrel(s * 11, y, D - 3); barrel(s * 11, y, D - 2); hay(s * 11, y, D - 1); barrel(s * 11, y + 1, D - 2)
# Antorchas por dentro de las murallas y en las estacas
for i in range(-40, 41, 8):
    for x, z, side in ((i, D - 4, "south"), (i, -D + 4, "north"), (W - 4, i, "east"), (-W + 4, i, "west")):
        a, b = {"south": (0, 1), "north": (0, -1), "east": (1, 0), "west": (-1, 0)}[side]
        if get(x, 4, z) == AIR and get(x + a, 4, z + b) in ("stone_bricks", "cobblestone", "cracked_stone_bricks", "mossy_stone_bricks"): torch(x, 4, z, side)
for (x, y, z), (n, _) in [c for c in f.cells.items() if c[1][0] == "stripped_dark_oak_log" and (abs(c[0][0]) == W + 8 or c[0][2] == D + 7)]:
    if (x + z) % 8 == 0 and get(x, y + 1, z) == AIR: torch(x, y + 1, z)

# ───────── Castillo ─────────
TOP = FLOORS[-1]
for x in range(-KX, KX + 1):
    for z in range(KZ0, KZ1 + 1):
        edge = abs(x) == KX or z in (KZ0, KZ1)
        for y in range(TOP):
            if edge: put(x, y, z, keep(x, y, z))
            else: rm(x, y, z)
        for y in FLOORS[:-1]:
            if not edge: put(x, y, z, "polished_deepslate" if y < 0 and (x + z) % 2 else "deepslate_tiles" if y < 0 else "dark_oak_planks" if y < 27 else "polished_blackstone_bricks")
        put(x, TOP, z, "polished_blackstone_bricks" if x * x + (z - VZ) ** 2 <= 40 else keep(x, TOP, z))
WINDOWS = [*range(12, 16), *range(21, 25), *range(30, 34)]
for z, s in ((KZ1, 1), (KZ0, -1)):
    for x in range(-KX, KX + 1):
        for y in (9, 18, 27, TOP - 1): put(x, y, z + s, "polished_deepslate" if y < 28 else "chiseled_polished_blackstone")
        if x % 8 == 0:
            for y in range(TOP): put(x, y, z + s, keep(x, y, z))
        if x % 8 == 4:
            for y in WINDOWS: put(x, y, z, "glass_pane" if r() < .8 else "iron_bars")
for z in range(KZ0, KZ1 + 1):
    for s in (-1, 1):
        for y in (9, 18, 27, TOP - 1): put(s * (KX + 1), y, z, "polished_deepslate" if y < 28 else "chiseled_polished_blackstone")
        if (z - KZ0) % 8 == 0:
            for y in range(TOP): put(s * (KX + 1), y, z, keep(0, y, z))
        if (z - KZ0) % 8 == 4:
            for y in WINDOWS: put(s * KX, y, z, "glass_pane")
clear(-2, 2, 0, 5, KZ1, KZ1 + 1)
for x in (-4, 4):
    for y in range(7): put(x, y, KZ1 + 2, "polished_deepslate")
    lantern(x, 7, KZ1 + 2)
for x in (-6, 6):
    for y in range(12, 18): put(x, y, KZ1 + 2, "red_wool")
for x in range(-KX - 1, KX + 2):
    for z in range(KZ0 - 1, KZ1 + 2):
        if abs(x) == KX + 1 or z in (KZ0 - 1, KZ1 + 1):
            put(x, TOP, z, keep(x, 38, z)); put(x, TOP + 1, z, keep(x, 39, z))
            if (x + z) % 4 < 2 and r() < .8: put(x, TOP + 2, z, keep(x, 40, z))
# Torres del castillo, con la punta rota
def keep_tower(sx, back, h):
    cx, cz = sx * (KX + 1), KZ0 if back else KZ1
    for x in range(cx - 4, cx + 5):
        for z in range(cz - 4, cz + 5):
            dx, dz = abs(x - cx), abs(z - cz)
            if dx == dz == 4: continue
            if dx == 4 or dz == 4 or dx == dz == 3:
                top = h - int(4 * r() * (.3 + .7 * (math.sin(x * 1.3 + z * .9) > 0)))
                clear(x, x, 0, 56, z, z)
                for y in range(top): put(x, y, z, keep(x, y, z))
            else:
                clear(x, x, 0, 56, z, z); put(x, -1, z, "polished_deepslate"); put(x, h - 6, z, "polished_blackstone_bricks")
                for y in FLOORS[1:]: put(x, y, z, "polished_deepslate")
    for y in range(12, 40, 9):
        for w in (y, y + 1): put(cx + sx * 4, w, cz, "glass_pane")
    return cx, cz
TOWERS = {(sx, back): keep_tower(sx, back, (49 if back else 45) + (3 if sx > 0 else -2)) for sx in (-1, 1) for back in (False, True)}

def spiral(cx, cz, start, levels):
    """Escalera de dos bloques de ancho; en cada piso sale por la esquina `start`."""
    ring = [(1, -1), (1, 1), (-1, 1), (-1, -1)]         # esquinas, en el sentido de la marcha
    heading = [("s", 0, 1), ("w", -1, 0), ("n", 0, -1), ("e", 1, 0)]
    k0 = ring.index(start)
    for x in range(cx - 2, cx + 3):
        for z in range(cz - 2, cz + 3):
            pass
    for x in range(cx - 3, cx + 4):
        for z in range(cz - 3, cz + 4):
            if abs(x - cx) == 3 == abs(z - cz): continue
            clear(x, x, levels[0] + 1, levels[-1] + 3, z, z)
            if max(abs(x - cx), abs(z - cz)) <= 1:
                for y in range(levels[0] + 1, levels[-1]): put(x, y, z, "glowstone" if (x, z) != (cx, cz) and (y * 3 + x + z) % 11 == 0 else "deepslate_bricks")
    corner = lambda k: [(cx + ring[k % 4][0] * a, cz + ring[k % 4][1] * b) for a in (2, 3) for b in (2, 3) if not a == b == 3]
    for low, high in zip(levels, levels[1:]):
        rise, feet = high - low, low + 1
        per = [2 + (i < rise - 8) for i in range(4)]
        for i in range(4):
            k = k0 + i
            if i or low == levels[0]:
                for x, z in corner(k): put(x, feet - 1, z, "polished_deepslate")
            up, dx, dz = heading[k % 4]; c = ring[k % 4]
            for j in range(3):
                for a in (2, 3):
                    x = cx + (c[0] * a if dz else -dx * 1 + dx * j)
                    z = cz + (-dz * 1 + dz * j if dz else c[1] * a)
                    if j < per[i]: stair(x, feet, z, up, "polished_deepslate_stairs")
                    else: put(x, feet - 1, z, "polished_deepslate")
                if j < per[i]: feet += 1
        assert feet == high + 1, (feet, high)
        for x, z in corner(k0 + 4): put(x, feet - 1, z, "polished_deepslate")

def tower_door(cx, cz, start, level):                   # al interior del castillo
    z = cz + start[1] * 4
    for x in (cx + start[0] * 2, cx + start[0] * 3): clear(x, x, level + 1, level + 3, z, z)
A, B = TOWERS[-1, False], TOWERS[1, True]
spiral(*A, (1, -1), FLOORS[:3]); spiral(*B, (-1, 1), FLOORS[2:])
for lv in FLOORS[:3]: tower_door(*A, (1, -1), lv)
for lv in FLOORS[2:]: tower_door(*B, (-1, 1), lv)
for x in range(A[0] - 3, A[0] + 4):                     # techo de la primera escalera y suelo de la segunda
    for z in range(A[1] - 3, A[1] + 4):
        if not abs(x - A[0]) == 3 == abs(z - A[1]): put(x, 27, z, "polished_deepslate")

# Planta baja: el salon
for x in (-9, 9):
    for z in (-41, -35, -29, -23):
        for y in range(0, 9): put(x, y, z, "polished_deepslate")
        lantern(x + (1 if x < 0 else -1), 4, z); put(x + (1 if x < 0 else -1), 3, z, "dark_oak_fence")
for z in range(-41, -15): put(0, 0, z, "red_carpet"); put(-1, 0, z, "red_carpet"); put(1, 0, z, "red_carpet")
for x in range(-4, 5):
    for z in range(-45, -41): put(x, 0, z, "polished_deepslate")
stair(0, 1, -44, "n", "dark_oak_stairs"); put(-1, 1, -44, "dark_oak_fence"); put(1, 1, -44, "dark_oak_fence")
for x in (-3, 0, 3): banner(x, 6, KZ0 + 1)
for s in (-1, 1):
    for z in range(-39, -23): slab(s * 5, 0, z, "dark_oak_slab", True)
    for z in range(-38, -24, 2): stair(s * 4, 0, z, "w" if s > 0 else "e"); stair(s * 6, 0, z, "e" if s > 0 else "w")
    for z in (-36, -31, -26): lantern(s * 5, 1, z)
chest(3, 1, -44, "s", "fortress_hall"); chest(-3, 1, -44, "s", "fortress_hall")
for z in (-37, -34, -29, -24):                          # la mesa, puesta
    for s in (-1, 1): candles(s * 5, 1, z, 1 + (z % 3))
for z in (-20, -28, -36): chandelier(0, 8, z)
for s in (-1, 1):
    partition("z", s * 11, -46, -24, 0, 8, (-41, -29)); partition("x", -35, *sorted((s * 12, s * 16)), 0, 8); clear(s * 12, s * 12, 0, 2, -35, -35)
    partition("x", -24, *sorted((s * 12, s * 16)), 0, 8)
    for z in (-38, -32, -26): banner(s * 10, 6, z, 4 if s > 0 else 5)
    for z in (-43, -39, -31, -27): lantern(s * 14, 7, z, True); put(s * 14, 8, z, "dark_oak_fence")
    brazier(s * 4, 0, -46)
# Oeste: la armeria y el cuerpo de guardia
for i, item in enumerate(("udaw:iron_sable", "minecraft:crossbow", "udaw:halberd", "minecraft:iron_axe", "udaw:iron_sable")): frame(-16, 2, -45 + i * 2, 5, item)
crates(-16, 0, -46, 1, 1, 0, 1); crates(-15, 0, -46, 2)
put(-13, 0, -46, "smithing_table"); put(-12, 0, -46, "anvil", **{"minecraft:cardinal_direction": "north"}); put(-16, 0, -38, "grindstone", attachment="standing", direction=1)
crates(-16, 0, -37, 2, 1); put(-15, 0, -36, "fletching_table"); hay(-13, 0, -36); put(-13, 1, -36, "target")
table(-14, -13, 0, -32, -30); candles(-14, 1, -31, 3); barrel(-13, 1, -32)
for z in (-32, -30): stair(-15, 0, z, "w"); stair(-12, 0, z, "e")
bed(-16, 0, -27); bed(-14, 0, -26); crates(-15, 0, -27, 1); crates(-16, 0, -34, 2, 2); frame(-12, 2, -25, 2, "minecraft:shield"); rug(-15, -12, 0, -33, -28, "gray", "red")
# Este: la despensa y la cocina
crates(16, 0, -46, 3, 3, 2, 3, 3, 1, 2, 3, 2); crates(15, 0, -46, 2, 1, 0, 0, 1)
for z, n in ((-37, "melon_block"), (-36, "melon_block")): put(14, 0, z, n)
for x, z in ((12, -46), (13, -46), (15, -37)): cardinal(x, 0, z, "pumpkin", "s")
hay(13, 0, -36); hay(14, 0, -46); hay(14, 1, -46); put(12, 0, -44, "composter", composter_fill_level=5)
table(13, 13, 0, -32, -28); candles(13, 1, -30, 2); put(13, 1, -32, "cake", bite_counter=2); put(13, 1, -28, "decorated_pot", direction=0)
cardinal(16, 0, -33, "smoker", "w"); cardinal(16, 0, -34, "furnace", "w"); cauldron(15, 0, -34, 5); put(16, 0, -26, "crafting_table"); cauldron(16, 0, -25, 3); crates(15, 0, -26, 0, 2); crates(14, 0, -25, 1)
# La entrada
for z in (-17, -18): barrel(16, 0, z); barrel(15, 0, z)
barrel(16, 1, -17); put(16, 0, -20, "cartography_table"); table(16, 16, 0, -22, -21); candles(16, 1, -22, 3); stair(15, 0, -21, "w")
for x in (-13, -12): barrel(x, 0, -23)
barrel(-13, 1, -23); hay(-14, 0, -23)
for x in (-10, 10): brazier(x, 0, -17)
fill(15, 16, 0, 8, -31, -27, "deepslate_bricks"); clear(15, 15, 0, 2, -30, -28)
for z in (-30, -29, -28): put(16, 0, z, "deepslate_bricks"); put(15, 0, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "west"})
# Primera planta: los dormitorios
for x in (-13, -10, -7, 7, 10, 13):
    for z in (-46, -39, -32):
        if x > 5 and z == -46: continue                 # el cuarto del oficial
        bed(x, 10, z); barrel(x + 1, 10, z)
        if (x + z) % 3 == 0: candles(x + 1, 11, z, 1)
for s in (-1, 1):
    partition("z", s * 4, -46, -26, 10, 17, (-43, -37, -30))
    for z in (-40, -33, -26): partition("x", z, *sorted((s * 5, s * 16)), 10, 17)
    for i, z in enumerate((-41, -34, -27)):             # armario, mesa y alfombra
        if s > 0 and i == 0: continue
        for y in (10, 11):
            for x in (s * 15, s * 14): put(x, y, z, "bookshelf" if y == 11 and x == s * 14 and i == 1 else "stripped_dark_oak_log", pillar_axis="y") if not (y == 11 and x == s * 14 and i == 1) else put(x, y, z, "bookshelf")
        slab(s * 11, 10, z, "dark_oak_slab", True); candles(s * 11, 11, z, 3); stair(s * 10, 10, z, "w" if s > 0 else "e")
        crates(s * 16, 10, z - 1, 1); rug(*sorted((s * 7, s * 13)), 10, z - 3, z - 2, ("gray", "red", "brown")[i])
for x, z, d in ((-15, -39, "e"), (0, -46, "s"), (14, -25, "s")): chest(x, 10, z, d, "fortress_barracks")
rug(-1, 1, 10, -45, -27, "red")
for z in (-45, -39, -33, -27):
    for s in (-1, 1): put(s * 3, 14, z, "dark_oak_fence"); lantern(s * 3, 13, z, True)
# El cuarto del oficial
bed(14, 10, -46); bed(15, 10, -46); barrel(13, 10, -46); candles(13, 11, -46, 3); barrel(16, 10, -46)
table(8, 10, 10, -46, -46); candles(8, 11, -46, 2); put(10, 11, -46, "decorated_pot", direction=0); stair(9, 10, -45, "s")
for y in (10, 11, 12): put(6, y, -46, "bookshelf"); put(16, y, -42, "bookshelf"); put(16, y, -41, "bookshelf")
cardinal(12, 10, -41, "lectern", "s"); frame(10, 13, -41, 2, "udaw:iron_sable"); banner(12, 14, -46, 3); rug(7, 14, 10, -44, -42, "red", "gray")
# La sala comun, con su chimenea
fill(15, 16, 10, 17, -24, -20, "deepslate_bricks"); clear(15, 15, 10, 12, -23, -21)
for z in (-23, -22, -21): put(15, 10, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "west"})
for s in (-1, 1):
    table(s * 9, s * 9, 10, -23, -21); candles(s * 9, 11, -22, 3); barrel(s * 9, 11, -23)
    for z in (-23, -21): stair(s * 9 - 1, 10, z, "w"); stair(s * 9 + 1, 10, z, "e")
for x in range(7, 14): put(x, 10, -17, "barrel", facing_direction=2, open_bit=False)
for x in (7, 8, 10, 11, 13): put(x, 11, -17, "barrel", facing_direction=2, open_bit=False)
candles(9, 11, -17, 2); put(12, 11, -17, "decorated_pot", direction=0)
for x in (-9, -7, 4): crates(x, 10, -16, 1)
barrel(-8, 10, -16); barrel(-8, 11, -16); chandelier(0, 17, -22, 1)
for x in (-9, 0, 9):
    for z in (-41, -34, -27, -20): lantern(x, 17, z, True)
for x in range(-3, 4):
    for z in range(-26, -18): put(x, 10, z, "brown_carpet")
for z in range(-24, -20): slab(0, 10, z, "dark_oak_slab", True)
for z in (-24, -21): stair(-1, 10, z, "w"); stair(1, 10, z, "e")
# Segunda planta: la sala de mapas y la biblioteca
for x in (-16, -15, 15, 16):
    if x > 0: continue
    for z in range(-38, -23):
        if z % 5 == 0: continue
        for y in range(19, 23): put(x, y, z, "bookshelf")
for x in range(-4, 5):
    for z in range(-33, -28): slab(x, 19, z, "dark_oak_slab", True)
for x in range(-3, 4):
    for z in range(-32, -29): put(x, 20, z, ("green_carpet", "brown_carpet", "blue_carpet", "green_carpet")[int(abs(math.sin(x * 1.7 + z * 2.3)) * 3.99)])
lantern(-4, 20, -29); lantern(4, 20, -33)
for x in (-3, 0, 3): stair(x, 19, -34, "n"); stair(x, 19, -27, "s")
put(8, 19, -45, "anvil", **{"minecraft:cardinal_direction": "north"}); chest(6, 19, -45, "s", "fortress_armory"); chest(-12, 19, -45, "s", "fortress_armory")
# Biblioteca
for z in (-36, -33, -28, -25):
    for x in (-12, -11, -10):
        for y in (19, 20, 21): put(x, y, z, "bookshelf")
    candles(-11, 22, z, 2)
for z, d in ((-34, "s"), (-27, "n")): cardinal(-8, 19, z, "lectern", d)
stair(-14, 19, -30, "w"); table(-13, -13, 19, -31, -30); candles(-13, 20, -31, 3); rug(-13, -8, 19, -32, -29, "gray", "red")
# El cuarto del comandante
partition("x", -39, -16, -7, 19, 26); partition("z", -6, -46, -39, 19, 26, (-43,))
bed(-15, 19, -46); bed(-14, 19, -46); barrel(-13, 19, -46); candles(-13, 20, -46, 3)
table(-10, -8, 19, -46, -46); candles(-10, 20, -46, 2); cardinal(-8, 19, -44, "lectern", "e"); stair(-9, 19, -45, "s")
for y in range(19, 22):
    for x in (-16, -15, -14): put(x, y, -40, "bookshelf")
frame(-11, 21, -40, 2, "udaw:iron_sable"); frame(-9, 21, -40, 2, "udaw:halberd"); banner(-11, 23, -46, 3); rug(-15, -8, 19, -44, -42, "red", "gray"); lantern(-11, 26, -43, True)
# Taller y polvorin
for i, n in enumerate(("cartography_table", "fletching_table", "smithing_table", "crafting_table")): put(16, 19, -39 + i, n)
put(16, 19, -35, "loom", direction=1)
for i, item in enumerate(("minecraft:crossbow", "udaw:iron_sable", "minecraft:shield", "udaw:halberd", "minecraft:crossbow")): frame(16, 21, -39 + i * 2, 4, item)
crates(16, 19, -33, 3, 3, 2, 3, 3, 1, 2, 3); crates(15, 19, -33, 2, 1, 0, 0, 2, 0, 1); crates(12, 19, -29, 1, 2)
table(11, 12, 19, -37, -34); candles(12, 20, -36, 3); frame(16, 23, -30, 4, "minecraft:iron_sword"); stair(13, 19, -35, "e")
partition("z", 10, -41, -24, 19, 26, (-39, -30)); partition("x", -41, 11, 16, 19, 26); partition("x", -24, 11, 16, 19, 26)
for z in (-37, -28): lantern(13, 25, z, True); put(13, 26, z, "dark_oak_fence")
for s in (-1, 1):                                       # mesas largas, donde se reparten las ordenes
    table(*sorted((s * 5, s * 8)), 19, -21, -21); candles(s * 6, 20, -21, 3)
    for x in (5, 7, 8): stair(s * x, 19, -20, "s"); stair(s * x, 19, -22, "n")
    banner(s * 3, 23, -46, 3)
table(-3, 3, 19, -46, -46); candles(-2, 20, -46, 3); candles(2, 20, -46, 1); put(0, 20, -46, "decorated_pot", direction=0); crates(-5, 19, -46, 2, 1); crates(12, 19, -46, 1); crates(11, 19, -46, 2)
rug(-6, 6, 19, -35, -26, "gray", "green")
# Los canones que miran al patio
for x in (-12, -4, 4, 12):
    crates(x + 1, 19, -17, 1); put(x, 19, -17, "polished_blackstone_bricks"); put(x, 20, -17, "candle", candles=1, lit=True)
for x in (-9, 9): crates(x, 19, -16, 2); crates(x + 1, 19, -16, 1)
hay(-14, 19, -23); hay(14, 19, -22); hay(14, 20, -22)
for x in (-8, 0, 8):
    for z in (-41, -36, -26, -20): lantern(x, 26, z, True)
chandelier(0, 26, -31, 2)
for x in (-7, 7): banner(x, 23, KZ1 - 1, 2)
# Tercera planta: donde se les fue de las manos
for a in range(240):
    t = a / 240 * math.tau
    for R, m in ((7, "crying_obsidian"), (4, "gold_block")): put(round(VX + math.cos(t) * R), 27, round(VZ + math.sin(t) * R), m)
for i in range(5):
    t = i / 5 * math.tau - math.pi / 2; put(round(VX + math.cos(t) * 7), 28, round(VZ + math.sin(t) * 7), "chiseled_polished_blackstone"); lantern(round(VX + math.cos(t) * 7), 29, round(VZ + math.sin(t) * 7))
for z0 in (-41, -35, -29, -23):                         # celdas vacias, con los barrotes abiertos
    for z in range(z0, z0 + 6):
        for y in range(28, 32): put(-12, y, z, "iron_bars")
    for x in range(-16, -11):
        for y in range(28, 32): put(x, y, z0, "deepslate_bricks")
    clear(-12, -12, 28, 30, z0 + 2, z0 + 3); put(-15, 28, z0 + 3, "web"); hay(-16, 28, z0 + 1)
fill(-16, -12, 32, 32, -41, -18, "deepslate_bricks")
for x in range(8, 14): put(x, 28, -17, "bookshelf"); put(x, 29, -17, "bookshelf")
chest(12, 28, -31, "w", "fortress_treasure"); lantern(12, 28, -30); lantern(12, 28, -32)
for x, z in ((-8, -20), (8, -20), (8, -41), (-8, -43), (13, -25)): lantern(x, 36, z, True)
# El laboratorio, frente a las celdas
for z in range(-29, -19): slab(16, 28, z, "dark_oak_slab", True)
for z, n in ((-29, 3), (-25, 2), (-21, 3)): candles(16, 29, z, n)
for z in (-28, -23): put(16, 29, z, "brewing_stand", brewing_stand_slot_a_bit=True, brewing_stand_slot_b_bit=z == -28, brewing_stand_slot_c_bit=True)
for z in (-26, -22): put(16, 29, z, "decorated_pot", direction=1)
cauldron(16, 28, -19, 4); cauldron(16, 28, -31, 6)
for z in range(-41, -33):
    if z % 4: [put(16, y, z, "bookshelf") for y in range(28, 31 + (z % 3 == 0))]
put(12, 28, -36, "enchanting_table")
for a, b in ((-2, -1), (-2, 1), (2, -1), (2, 1), (-1, -2), (1, -2)): put(12 + a, 28, -36 + b, "bookshelf")
for x, z, d in ((9, -24, "w"), (9, -40, "w"), (-9, -40, "e")): cardinal(x, 28, z, "lectern", d)
for i in range(10):                                     # velas en el circulo del ritual
    t = (i + .5) / 10 * math.tau; candles(round(VX + math.cos(t) * 5), 28, round(VZ + math.sin(t) * 5), 1 + i % 3)
for x, z, h in ((-7, -45, 3), (-6, -46, 2), (-14, -45, 2), (6, -46, 3), (7, -45, 1), (-6, -17, 2), (-7, -17, 3), (-5, -16, 1)):      # la magia, que sale por el suelo
    for y in range(28, 28 + h): put(x, y, z, "crying_obsidian" if (x + y) % 2 else "polished_blackstone_bricks")
crates(-10, 28, -46, 1, 1); crates(-12, 28, -46, 2, 1); crates(10, 28, -46, 2, 1); hay(12, 28, -46)
for x, z in ((-16, -44), (3, -46), (-9, -17), (15, -17)): put(x, 28, z, "web")
for z0, n in ((-41, "cauldron"), (-35, "barrel"), (-29, "cauldron"), (-23, "barrel")):
    if n == "barrel": barrel(-13, 28, z0 + 5)
    else: cauldron(-13, 28, z0 + 5, 1)
    put(-16, 31, z0 + 5, "web")
# Azotea
for a in range(6):                                      # seis pilares doblados hacia el vortice
    t = a * math.pi / 3 + .5
    for y in range(9):
        rr = 11 - y * y * .055; x, z = round(VX + math.cos(t) * rr), round(VZ + math.sin(t) * rr)
        for dx in (0, 1):
            for dz in (0, 1):
                if y < 8 or dx == dz == 0: put(x + dx, TOP + 1 + y, z + dz, "crying_obsidian" if r() < .3 else "polished_blackstone_bricks")
for a in range(240):
    t = a / 240 * math.tau; put(round(VX + math.cos(t) * 7), TOP, round(VZ + math.sin(t) * 7), "crying_obsidian")

for x, z in ((0, -31), (-9, -24), (9, -24), (-9, -38), (9, -38)): put(x, TOP + 4, z, "light_block_12")   # la luz del vortice

# ───────── Luz ─────────
# Los zombis aparecen con luz de 8 o menos. Donde no llegan las lamparas se ponen bloques de luz, que no se ven.
ENOUGH, FILLER = 9, 13
GLOW = {"lantern": 15, "glowstone": 15, "campfire": 15, "torch": 14, "crying_obsidian": 10}
SEE_THROUGH = {"iron_bars", "glass_pane", "dark_oak_fence", "ladder", "chest", "bed", "campfire", "lantern", "anvil", "grindstone", "lectern", "brewing_stand", "enchanting_table",
               "candle", "decorated_pot", "cauldron", "cake", "web", "torch", "wheat", "carrots", "potatoes", "frame", "wall_banner", "water", "composter", "light_block_12", "light_block_13", AIR}
AREA = (-56, 56, -61, 63, 60)
def opaque(c):
    if c[1] < 0 and c not in f.cells: return True
    n = get(*c); return n not in SEE_THROUGH and not n.endswith("_carpet")
def shine(light, sources):
    """Reparte la luz desde `sources` [(casilla, nivel)] sobre lo que ya hay en `light`."""
    levels = [[] for _ in range(16)]
    for c, v in sources: levels[v].append(c)
    for v in range(15, 0, -1):
        for c in levels[v]:
            if light.get(c, 0) >= v: continue
            light[c] = v
            if v == 1: continue
            x, y, z = c
            for d in ((x + 1, y, z), (x - 1, y, z), (x, y + 1, z), (x, y - 1, z), (x, y, z + 1), (x, y, z - 1)):
                if light.get(d, 0) < v - 1 and AREA[0] <= d[0] <= AREA[1] and AREA[2] <= d[2] <= AREA[3] and -2 <= d[1] <= AREA[4] and not opaque(d): levels[v - 1].append(d)
def glow(c, n, s): return 3 * (s["candles"] + 1) if n == "candle" else int(n[12:]) if n.startswith("light_block_") else GLOW.get(n, 0)
def grounds():
    """Donde cabe un zombi de pie."""
    spots = {(x, 0, z) for x in range(AREA[0], AREA[1] + 1) for z in range(AREA[2], AREA[3] + 1)} | {(x, y + 1, z) for x, y, z in f.cells}
    bare = lambda c: not opaque(c) and get(*c) in SOFT
    return {(x, y, z) for x, y, z in spots if opaque((x, y - 1, z)) and get(x, y - 1, z) != "farmland" and bare((x, y, z)) and bare((x, y + 1, z))}
def light_up():
    light = {}
    shine(light, [(c, g) for c, (n, s) in f.cells.items() if (g := glow(c, n, dict(s)))])
    spots = grounds(); dark = {c for c in spots if light.get(c, 0) < ENOUGH}
    before, added = len(dark), 0
    while dark:
        x, y, z = min(dark)
        best = None
        for a in range(0, 5):                           # el sitio que mas rincones oscuros alcanza
            for b in range(-4, 5):
                for h in (2, 1, 0):
                    c = (x + a, y + h, z + b)
                    if a + abs(b) + h > FILLER - ENOUGH or get(*c) != AIR or opaque(c): continue
                    if not -61 <= c[2] <= 63 or not -56 <= c[0] <= 56: continue
                    score = sum(1 for i in range(-4, 5) for j in range(-4, 5) for k in range(-4, 2)
                                if abs(i) + abs(j) + abs(k) <= FILLER - ENOUGH and (c[0] + i, c[1] + k, c[2] + j) in dark)
                    if best is None or score > best[0]: best = (score, c)
        if best is None: dark.discard((x, y, z)); print("sin sitio para la luz", (x, y, z)); continue
        c = best[1]; put(*c, f"light_block_{FILLER}"); shine(light, [(c, FILLER)]); added += 1
        if light.get((x, y, z), 0) < ENOUGH:            # habia una pared en medio
            for h in (1, 0):
                if get(x, y + h, z) == AIR: put(x, y + h, z, f"light_block_{FILLER}"); shine(light, [((x, y + h, z), FILLER)]); added += 1; break
            else: dark.discard((x, y, z))
        dark = {d for d in dark if light.get(d, 0) < ENOUGH}
    print(len(spots), "sitios donde cabe un zombi:", before, "a oscuras; ahora", sum(light.get(c, 0) < ENOUGH for c in spots), "con", added, "bloques de luz")
light_up()

# ───────── Guarnicion ─────────
# [tipo, x, y, z]. El orden no se puede cambiar: el numero de cada uno se guarda en el mundo.
SENTRY, SOLDIER, OFFICER, PILLAGER, VINDICATOR, CANNON, RAVAGER, EVOKER = range(8)
WALLS = [*[(SENTRY, x, H, D - 1) for x in (-33, -24, -15, 15, 24, 33)], (SENTRY, -2, 14, D), (OFFICER, 0, 14, D - 2), (SENTRY, 2, 14, D),
         *[(SENTRY, s * (W - 1), H, z) for s in (-1, 1) for z in (33, 18, -18, -33)], *[(SENTRY, x, H, -D + 1) for x in (-24, 0, 24)],
         *[(SENTRY, s * (W - 1), 16, s2 * (D - 1)) for s in (-1, 1) for s2 in (1,)], *[(SENTRY, x, H2, -5) for x in (-18, -12, 12, 18)]]
YARD = [(SOLDIER, -15, 0, 16), (PILLAGER, -12, 0, 16), (PILLAGER, -18, 0, 36), (VINDICATOR, -20, 0, 32), (SOLDIER, 18, 0, 36), (VINDICATOR, 20, 0, 36),
        (SOLDIER, 18, 0, 27), (PILLAGER, 15, 0, 26), (OFFICER, -9, 0, 28), (PILLAGER, 9, 0, 36), (PILLAGER, -8, 0, 23), (CANNON, 28, 0, 16), (SOLDIER, 32, 0, 18),
        (RAVAGER, -36, 0, 18), (RAVAGER, -23, 0, 18), (VINDICATOR, -2, 0, 2), (VINDICATOR, 2, 0, 2), (PILLAGER, 34, 0, -41), (PILLAGER, -36, 0, -31), (VINDICATOR, -35, 0, -16), (PILLAGER, 33, 0, -31)]
KEEP = [(VINDICATOR, -5, 0, -18), (VINDICATOR, 5, 0, -18), (SOLDIER, -7, 0, -40), (SOLDIER, 7, 0, -40), (OFFICER, 0, 1, -42),
        (VINDICATOR, -5, 10, -30), (PILLAGER, 5, 10, -36), (SOLDIER, 5, 10, -28), (VINDICATOR, 11, 10, -20),
        (OFFICER, 0, 19, -36), (CANNON, 0, 19, -24), (SOLDIER, -8, 19, -31), (VINDICATOR, 9, 19, -40),
        (EVOKER, 0, 28, -31), (VINDICATOR, 4, 28, -24), (VINDICATOR, 4, 28, -38),
        (PILLAGER, 13, 0, -27), (VINDICATOR, -13, 0, -28), (PILLAGER, -8, 10, -43), (SOLDIER, 9, 10, -35), (PILLAGER, -11, 10, -28),
        (PILLAGER, 9, 19, -32), (VINDICATOR, -9, 19, -42), (EVOKER, 13, 28, -27)]
def check():
    bad = []
    for kind, x, y, z in WALLS + YARD + KEEP:
        wide = [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1)] if kind == RAVAGER else [(0, 0)]
        for a, b in wide:
            if get(x + a, y - 1, z + b) in SOFT or any(get(x + a, y + h, z + b) not in SOFT for h in (0, 1)): bad.append((kind, x, y, z, get(x + a, y - 1, z + b), get(x + a, y, z + b), get(x + a, y + 1, z + b)))
    return bad

def walkable():
    """Desde fuera de la puerta se llega andando a todos los puestos y a la azotea."""
    passable = SOFT | {"ladder"}
    ok = lambda x, y, z: get(x, y, z) in passable and get(x, y + 1, z) in passable
    low = {"stairs", "slab"}
    seen, todo = {(0, 0, 62)}, [(0, 0, 62)]
    while todo:
        x, y, z = todo.pop()
        near = [(x + a, y + h, z + b) for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)) for h in (0, 1, -1, -2, -3)]
        if get(x, y, z) == "ladder" or get(x, y - 1, z) == "ladder": near += [(x, y + 1, z), (x, y - 1, z)]
        for c in near:
            if c in seen or abs(c[0]) > 60 or not -62 < c[2] < 64 or c[1] < 0: continue
            a, b, d = c
            under = get(a, b - 1, d) if b else "dirt"
            stand = under not in SOFT or get(a, b, d) == "ladder"
            if not stand or "fence" in under: continue
            if b > y and get(x, y + 2, z) not in passable: continue
            if not ok(a, b, d): continue
            seen.add(c); todo.append(c)
    return seen

if __name__ == "__main__":
    bad = check(); assert not bad, bad
    seen = walkable()
    lost = [p for p in [q[1:] for q in WALLS + YARD + KEEP] + [(VX, TOP + 1, VZ)] if p not in seen]
    print("puestos a los que no se llega andando:", lost)
    here = os.path.join(ROOT, "structures", "udaw")
    CUT_X, CUT_Z = [-56, -18, 19, 57], [-61, -19, 23, 64]
    pieces, total = [], 0
    for i in range(3):
        for k in range(3):
            x0, x1, z0, z1 = CUT_X[i], CUT_X[i + 1] - 1, CUT_Z[k], CUT_Z[k + 1] - 1
            cells = {c: v for c, v in f.cells.items() if x0 <= c[0] <= x1 and z0 <= c[2] <= z1}
            lo = [min(c[a] for c in cells) for a in range(3)]; hi = [max(c[a] for c in cells) for a in range(3)]
            q = manor.Piece(lo, hi); q.cells = cells; q.tiles = {c: t for c, t in f.tiles.items() if c in cells}
            name = f"fortress_{i}{k}"; q.save(os.path.join(here, name + ".mcstructure")); total += os.path.getsize(os.path.join(here, name + ".mcstructure"))
            pieces.append([f"udaw:{name}", *lo])
    joined = sorted(c for c, v in f.cells.items() if v[0] in manor.CONNECTED)
    data = {"pieces": pieces, "top": TOP + 1, "vortex": [VX, TOP + 7, VZ], "walls": WALLS, "yard": YARD, "keep": KEEP, "connected": [v for c in joined for v in c]}
    with open(os.path.join(ROOT, "scripts", "entities", "fortress_data.js"), "w") as out:
        out.write("// Lo escribe tools/build-fortress.py. Posiciones respecto al centro, con la puerta hacia +z.\nexport const FORTRESS = " + json.dumps(data, separators=(",", ":")) + ";\n")
    print(len(f.cells), "bloques,", total // 1024, "KB,", len(joined), "para unir,", len(WALLS), len(YARD), len(KEEP), "guardias")
    if len(sys.argv) > 1: json.dump([[*c, v[0], dict(v[1])] for c, v in f.cells.items()], open(sys.argv[1], "w"))
