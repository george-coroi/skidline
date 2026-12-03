# Builds Skidline's trees and grass in Blender and exports them to models/scenery.glb.
# Run in a Blender window (Scripting tab > Run) or headless:
#   blender --background --python tools/build_scenery.py
# Each object is one part the game instances many times: leaves and trunks are separate, because the game tints each
# tree's leaves its own shade. Vertex colours (grey, 0..1) carry the baked shading: dark inside and underneath, light tips.
# Game axes: x across, y up, z forward. Blender is z-up, so a game point (x, y, z) is Blender (x, -z, y).
import bpy, math, os, random

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'scenery.glb') if '__file__' in dir() else None
G = lambda x, y, z: (x, -z, y)

bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
col = bpy.data.collections.get('Skidline scenery') or bpy.data.collections.new('Skidline scenery')
if col.name not in bpy.context.scene.collection.children: bpy.context.scene.collection.children.link(col)
plain = bpy.data.materials.get('Scenery') or bpy.data.materials.new('Scenery')

def make(name, verts, faces, shade, offset=(0, 0)):
    """verts in game coordinates, shade = one grey value per vertex"""
    me = bpy.data.meshes.new(name); me.from_pydata([G(*v) for v in verts], [], faces); me.validate()
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, k in enumerate(shade): ca.data[i].color = (k, k * 1.0, k * 0.97, 1)
    me.color_attributes.active_color = ca; me.materials.append(plain)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); col.objects.link(o); o.location = G(offset[0], 0, offset[1]); return o

class Mesh:   # collects parts, then becomes one object
    def __init__(s): s.v, s.f, s.k = [], [], []
    def add(s, v, k): s.v.append(v); s.k.append(k); return len(s.v) - 1

def tier(m, r, h, base, n, rnd, droop=0.18, spin=0.0):
    """one skirt of branches: a peak, a jagged middle ring and branch tips that droop below the base, closed underneath"""
    top = m.add((0, base + h, 0), 1.0)
    mid, tips = [], []
    for i in range(2 * n):
        a = spin + i / (2 * n) * math.tau
        tip = i % 2 == 0
        rm = r * (0.52 if tip else 0.42) * (0.9 + rnd.random() * 0.2)
        mid.append(m.add((math.cos(a) * rm, base + h * (0.5 if tip else 0.56), math.sin(a) * rm), 0.92))
        rt = r * ((0.95 + rnd.random() * 0.12) if tip else 0.62)
        yt = base - h * droop * (1 if tip else -0.6) + (rnd.random() - 0.5) * 0.12
        tips.append(m.add((math.cos(a) * rt, yt, math.sin(a) * rt), 0.88 if tip else 0.6))
    under = m.add((0, base + h * 0.22, 0), 0.3)
    N = 2 * n
    for i in range(N):
        j = (i + 1) % N
        m.f += [(top, mid[j], mid[i]), (mid[i], mid[j], tips[j], tips[i]), (tips[i], tips[j], under)]
    return mid, tips, top

def conifer(name, tiers, n, seed, trunk_h, trunk_r, snow=None):
    rnd = random.Random(seed); m = Mesh(); s = Mesh()
    for idx, (r, h, base) in enumerate(tiers):
        mid, tips, top = tier(m, r, h, base, n, rnd, spin=rnd.random() * math.tau)
        if snow is not None:   # snow lying on the outer skirt of each tier (the part the tier above doesn't cover), stopping short of the tips
            a = [s.add((m.v[v][0] * 1.02, m.v[v][1] + 0.1, m.v[v][2] * 1.02), 1.0) for v in mid]
            b = [s.add((m.v[v][0] * 0.88, m.v[v][1] + 0.1 + 0.12 * (m.v[mid[i]][1] - m.v[v][1]), m.v[v][2] * 0.88), 0.85) for i, v in enumerate(tips)]
            for i in range(len(a)):
                j = (i + 1) % len(a); s.f.append((a[i], a[j], b[j], b[i]))
    # height gradient: lower tiers sit in shade
    top_y = max(v[1] for v in m.v)
    m.k = [k * (0.55 + 0.45 * min(1, max(0, v[1] / top_y))) for v, k in zip(m.v, m.k)]
    make(name + 'Leaves', m.v, m.f, m.k)
    if snow is not None: make(name + 'Snow', s.v, s.f, s.k)
    trunk(name + 'Trunk', trunk_h, trunk_r, seed)

def trunk(name, h, r, seed, branches=()):
    rnd = random.Random(seed); m = Mesh(); sides = 7
    def tube(p0, p1, r0, r1, rings=3):
        start = len(m.v)
        for j in range(rings + 1):
            t = j / rings; c = [p0[q] + (p1[q] - p0[q]) * t for q in range(3)]; rr = r0 + (r1 - r0) * t
            for i in range(sides):
                a = i / sides * math.tau; w = rr * (0.92 + rnd.random() * 0.16)
                m.add((c[0] + math.cos(a) * w, c[1], c[2] + math.sin(a) * w), 0.55 + 0.45 * t)
        for j in range(rings):
            for i in range(sides):
                a0 = start + j * sides + i; a1 = start + j * sides + (i + 1) % sides
                m.f.append((a0, a1, a1 + sides, a0 + sides))
    tube((0, -0.3, 0), (0, h, 0), r * 1.25, r * 0.35)
    for (x, y, z) in branches: tube((x * 0.15, y * 0.45, z * 0.15), (x, y, z), r * 0.55, r * 0.2, 2)
    make(name, m.v, m.f, m.k)

def blob(m, cx, cy, cz, rx, ry, rz, rnd, seg=8, rings=5):
    """a lumpy, slightly flattened ball of leaves: underneath dark, top light"""
    start = len(m.v); ph = rnd.random() * 9
    for j in range(1, rings):
        b = j / rings * math.pi
        for i in range(seg):
            a = i / seg * math.tau + (j % 2) * math.pi / seg
            n = 1 + 0.13 * math.sin(a * 3 + ph) * math.sin(b * 2 + ph) + (rnd.random() - 0.5) * 0.1
            x, y, z = math.sin(b) * math.cos(a) * rx * n, math.cos(b) * ry * n, math.sin(b) * math.sin(a) * rz * n
            m.add((cx + x, cy + y, cz + z), 0.42 + 0.58 * (0.5 + 0.5 * math.cos(b)))
    top = m.add((cx, cy + ry, cz), 1.0); bot = m.add((cx, cy - ry * 0.8, cz), 0.35)
    for j in range(rings - 2):
        for i in range(seg):
            a0 = start + j * seg + i; a1 = start + j * seg + (i + 1) % seg
            m.f.append((a0, a0 + seg, a1 + seg, a1))
    last = start + (rings - 2) * seg
    for i in range(seg):
        m.f.append((top, start + i, start + (i + 1) % seg))
        m.f.append((bot, last + (i + 1) % seg, last + i))

def broadleaf(name, clumps, seed, trunk_h, trunk_r, branches):
    rnd = random.Random(seed); m = Mesh()
    for c in clumps: blob(m, *c, rnd)
    make(name + 'Leaves', m.v, m.f, m.k)
    trunk(name + 'Trunk', trunk_h, trunk_r, seed, branches)

def grass(name, blades, seed, height, spread, lean):
    """a clump of tapered, curving blades: dark at the root, light at the tip"""
    rnd = random.Random(seed); m = Mesh(); segs = 3
    for b in range(blades):
        a = rnd.random() * math.tau; d = rnd.random() ** 0.5 * spread
        h = height * (0.55 + rnd.random() * 0.6); w = 0.05 + rnd.random() * 0.035
        bend = lean * (0.5 + rnd.random()); face = a + math.pi / 2 + (rnd.random() - 0.5) * 0.8
        bx, bz = math.cos(a) * d, math.sin(a) * d; dx, dz = math.cos(a), math.sin(a); fx, fz = math.cos(face), math.sin(face)
        ids = []
        for j in range(segs + 1):
            t = j / segs; out = bend * t * t; ww = w * (1 - t * 0.85)
            cx, cy, cz = bx + dx * out, h * t * (1 - 0.25 * t * bend / max(lean, 1e-3) * 0.4), bz + dz * out
            k = 0.6 + 0.4 * t
            ids.append((m.add((cx - fx * ww, cy, cz - fz * ww), k), m.add((cx + fx * ww, cy, cz + fz * ww), k)))
        tip = m.add((bx + dx * bend * 1.25, h * 1.05, bz + dz * bend * 1.25), 1.0)
        for j in range(segs):
            (l0, r0), (l1, r1) = ids[j], ids[j + 1]; m.f.append((l0, r0, r1, l1))
        m.f.append((ids[-1][0], ids[-1][1], tip))
    make(name, m.v, m.f, m.k)

# ---------- the models ----------
# pine: six wide, drooping skirts; about 9.8 m tall at scale 1 (the old pine was 9.2 m)
conifer('Pine', [(2.9, 2.5, 2.0), (2.45, 2.3, 3.4), (2.0, 2.1, 4.7), (1.55, 1.9, 5.9), (1.1, 1.7, 7.0), (0.6, 1.6, 8.1)], 9, 1, 8.5, 0.3, snow=True)
# spruce: slimmer, with more and tighter skirts
conifer('Spruce', [(2.0, 2.2, 1.6), (1.8, 2.0, 2.7), (1.55, 1.9, 3.8), (1.35, 1.8, 4.8), (1.15, 1.7, 5.8), (0.9, 1.6, 6.8), (0.65, 1.5, 7.8), (0.38, 1.5, 8.7)], 11, 2, 8.8, 0.22)
# broadleaf: a forked trunk under a few overlapping leaf clumps
broadleaf('Broadleaf', [(0, 4.3, 0, 2.2, 1.55, 2.1), (1.3, 4.9, 0.4, 1.5, 1.2, 1.4), (-1.2, 4.6, -0.5, 1.4, 1.15, 1.5), (0.2, 5.6, -0.3, 1.3, 1.0, 1.2), (-0.3, 3.5, 1.2, 1.2, 0.9, 1.1)],
          3, 3.6, 0.3, [(1.2, 4.0, 0.4), (-1.1, 3.9, -0.5), (0.1, 4.4, 1.0)])
# acacia: the dry-country tree for Canyon, a flat umbrella crown on a leaning, forking trunk
broadleaf('Acacia', [(0.3, 4.6, 0, 2.6, 0.55, 2.3), (1.8, 4.4, 0.6, 1.6, 0.5, 1.4), (-1.6, 4.3, -0.4, 1.7, 0.5, 1.5), (0.4, 4.9, 1.3, 1.3, 0.45, 1.2), (-0.4, 4.8, -1.4, 1.3, 0.42, 1.2)],
          4, 2.4, 0.24, [(1.7, 4.3, 0.6), (-1.5, 4.2, -0.4), (0.4, 4.5, -1.2), (0.3, 4.6, 1.2)])
grass('Grass', 13, 5, 0.9, 0.24, 0.26)

if OUT:
    bpy.ops.object.select_all(action='DESELECT')
    for o in col.objects: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', use_selection=True, export_apply=True,
                              export_materials='NONE', export_vertex_color='ACTIVE', export_normals=False, export_yup=True)
    print('EXPORTED', os.path.abspath(OUT))
