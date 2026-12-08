# Builds the Skidline rally car in Blender and exports it to models/car.glb.
# A short, square three-door rally hatch with early-80s box flares (no badges or branding).
# Run in a Blender window (Scripting tab > Run) or headless:
#   blender --background --python tools/build_car.py
# Game axes: x across (+x = car's left), y up, z forward. Blender is z-up, so a game point (x, y, z) is Blender (x, -z, y);
# the glTF exporter turns it back. Wheels, door numbers and the roof number stay in the game code (they spin, steer or get printed).
import bpy, bmesh, math, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'car.glb') if '__file__' in dir() else None

def G(x, y, z):            # game coordinates to Blender
    return (x, -z, y)

# ---------- scene and materials ----------
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
for m in list(bpy.data.materials):
    if m.users == 0: bpy.data.materials.remove(m)
col = bpy.data.collections.get('Skidline car') or bpy.data.collections.new('Skidline car')
if col.name not in bpy.context.scene.collection.children: bpy.context.scene.collection.children.link(col)

def mat(name, rgb, rough=0.5, metal=0.0, emit=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True; m.diffuse_color = (*rgb, 1)   # viewport colour too, so the car looks right in Blender's solid view
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1); p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal
    if emit: p.inputs['Emission Color'].default_value = (*emit, 1); p.inputs['Emission Strength'].default_value = 1.0
    return m
# names matter: the game swaps each one for its own material (paint takes the chosen car colour, Brake lights up)
M = {'Paint': mat('Paint', (0.9, 0.3, 0.05), 0.3), 'Glass': mat('Glass', (0.01, 0.015, 0.02), 0.05, 0.2), 'Black': mat('Black', (0.01, 0.01, 0.012), 0.6),
     'White': mat('White', (0.88, 0.85, 0.79), 0.3), 'Chrome': mat('Chrome', (0.6, 0.62, 0.64), 0.2, 1.0), 'Lamp': mat('Lamp', (1, 0.95, 0.8), 0.2, 0, (1, 0.95, 0.8)),
     'Indicator': mat('Indicator', (1, 0.6, 0.2), 0.3, 0, (1, 0.5, 0.1)), 'Brake': mat('Brake', (0.2, 0.01, 0.01), 0.4, 0, (1, 0.1, 0.05)), 'Red': mat('Red', (0.7, 0.04, 0.03), 0.6)}

def new_obj(name, bm, mats):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(M[m])
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o

def bevel(o, width=0.015, segs=3, angle=35):
    b = o.modifiers.new('Bevel', 'BEVEL'); b.width = width; b.segments = segs; b.limit_method = 'ANGLE'
    b.angle_limit = math.radians(angle); b.harden_normals = True; b.profile = 0.6
    return b

# ---------- body: one shell lofted from cross-sections along the car, then subdivided ----------
# Every cross-section has the same points: underside, sill, a gently bulging side, the shoulder, then five points that lie on the
# bonnet or boot (u = 0) or rise to form the window line, roof rail and roof (u = 1). Between the two the windscreen and the
# hatch form by themselves. Subdivision rounds it like a pressed steel body; creases keep the shoulder, sills and glass edges crisp.
from mathutils import Vector, Matrix
def lerp(a, b, t): return a + (b - a) * t
def smooth(t): t = max(0.0, min(1.0, t)); return t * t * (3 - 2 * t)
def pl(pts, z):   # piecewise linear through (z, value), listed front to back
    if z >= pts[0][0]: return pts[0][1]
    for (za, va), (zb, vb) in zip(pts, pts[1:]):
        if zb <= z <= za: return lerp(va, vb, (za - z) / (za - zb))
    return pts[-1][1]

ZF, ZR = 2.02, -1.92                     # front and rear faces (the caps sit 0.03 beyond)
def hw(z):                               # half width at the shoulder: slim doors, squared box flares over both axles
    f = smooth((z - 0.70) / 0.13) if z > 0 else smooth((-0.70 - z) / 0.15)
    w = 0.862 + 0.088 * f
    if z > ZF - 0.14: w -= 0.045 * smooth((z - ZF + 0.14) / 0.14)
    if z < ZR + 0.14: w -= 0.045 * smooth((ZR + 0.14 - z) / 0.14)
    return w
yb = lambda z: pl([(2.05, 0.80), (1.9, 0.835), (1.33, 0.86), (0.80, 0.885), (0.0, 0.905), (-1.33, 0.935), (-1.95, 0.945)], z)   # shoulder / belt: a slight wedge
ybot = lambda z: pl([(2.05, 0.37), (1.86, 0.29), (-1.78, 0.29), (-1.95, 0.37)], z)
roof = lambda z: pl([(0.02, 1.345), (-0.6, 1.36), (-1.30, 1.35)], z)
S0, S1, H0, H1 = 0.80, 0.02, -1.30, -1.80   # windscreen base and top, hatch top and bottom
def u_of(z):
    if z >= S0: return 0.0
    if z > S1: return (S0 - z) / (S0 - S1)
    if z >= H0: return 1.0
    return max(0.0, (z - H1) / (H0 - H1))

def half(z):
    w, b, t, u, R = hw(z), ybot(z), yb(z), u_of(z), roof(z)
    deck = [(w - 0.075, t + 0.004), (w - 0.11, t + 0.008), (w - 0.16, t + 0.012), (0.42, t + 0.022), (0.0, t + 0.026)]
    cab = [(0.80, t + 0.012), (0.70, R - 0.03), (0.655, R), (0.34, R + 0.012), (0.0, R + 0.015)]
    up = [(lerp(d[0], c[0], u), lerp(d[1], c[1], u)) for d, c in zip(deck, cab)]
    return [(0.0, b), (w - 0.07, b), (w - 0.005, b + 0.07), (w + 0.012, (b + t) / 2), (w, t - 0.05), (w - 0.045, t)] + up

COLS = list(range(11)) + list(range(9, 0, -1))           # ring order: centre bottom, right side up to the roof centre, left side back down
stations = [2.02, 1.98, 1.9, 1.78, 1.62, 1.45, 1.2, 1.0, 0.86, 0.80, 0.62, 0.42, 0.22, 0.02, -0.15, -0.30, -0.42, -0.60, -0.76, -0.90,
            -1.05, -1.30, -1.55, -1.72, -1.80, -1.86, -1.92]
def region(z):
    if S1 < z < S0: return 'screen'
    if H1 < z < H0: return 'hatch'
    if S1 >= z >= H0: return 'cabin'
    return 'deck'
P, B, GL, W = 0, 1, 2, 3                                 # material slots: paint, black, glass, white
def material(band, z):
    r = region(z)
    if band <= 1: return B                               # underside and black sills
    if band <= 4: return P
    if band == 5: return B if r in ('cabin', 'screen') else P   # rubber seal along the window line
    if band == 6:
        if r == 'screen': return GL                      # small front quarter-light
        if r == 'cabin': return B if -0.42 < z < -0.30 else (P if z < -1.05 else GL)   # black B pillar, broad painted rear pillar
        return P
    if band == 7: return P                               # A pillars and roof rails
    return {'screen': GL, 'hatch': GL, 'cabin': W}.get(r, P)   # windscreen, hatch glass, white roof; bonnet and tail panel

bm = bmesh.new(); crease = bm.edges.layers.float.get('crease_edge') or bm.edges.layers.float.new('crease_edge')
rings = []
for z in stations:
    h = half(z); pts = [h[c] if i <= 10 else (-h[c][0], h[c][1]) for i, c in enumerate(COLS)]
    rings.append([bm.verts.new(G(x, y, z)) for x, y in pts])
def cap(z, k, cy):   # a slightly smaller ring beyond each end, so the nose and tail roll over rather than end in a hard edge
    h = half(z); pts = [h[c] if i <= 10 else (-h[c][0], h[c][1]) for i, c in enumerate(COLS)]
    return [bm.verts.new(G(x * 0.93, cy + (y - cy) * 0.92, k)) for x, y in pts]
rings = [cap(stations[0], ZF + 0.03, 0.58)] + rings + [cap(stations[-1], ZR - 0.03, 0.62)]
zs = [ZF + 0.03] + stations + [ZR - 0.03]
n = len(COLS)
for a in range(len(rings) - 1):
    zm = (zs[a] + zs[a + 1]) / 2
    for i in range(n):
        j = (i + 1) % n; band = min(COLS[i], COLS[j])
        f = bm.faces.new((rings[a][i], rings[a][j], rings[a + 1][j], rings[a + 1][i]))
        f.material_index = material(band, zm) if 0 < a < len(rings) - 2 else (B if band <= 1 else P)
for r in (rings[0], rings[-1]): bm.faces.new(r).material_index = P
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
for e in bm.edges:
    fs = e.link_faces
    if len(fs) == 2 and fs[0].material_index != fs[1].material_index: e[crease] = 1.0
for a in range(len(rings) - 1):   # crisp shoulder and flare tops, firm sills
    for i in range(n):
        e = bm.edges.get((rings[a][i], rings[a + 1][i]))
        if e and COLS[i] in (4, 5): e[crease] = max(e[crease], 0.75)
        if e and COLS[i] == 2: e[crease] = max(e[crease], 0.5)
for r in (rings[1], rings[-2]):
    for i in range(n): e = bm.edges.get((r[i], r[(i + 1) % n])); e[crease] = max(e[crease], 0.55)

# the inner skin: the cabin walls and headlining, dark, facing inward, so you see a cabin through the glass and not the far side's paint
ib = bm.copy(); ig = [f for f in ib.faces if f.material_index == GL or not (0.78 > -(sum(v.co.y for v in f.verts) / len(f.verts)) > -1.82)
                       or min(v.co.z for v in f.verts) < 0.84]
bmesh.ops.delete(ib, geom=ig, context='FACES')
for f in ib.faces: f.material_index = 0; f.normal_flip()
for v in ib.verts: v.co.x *= 0.975; v.co.z = 0.84 + (v.co.z - 0.84) * 0.975
inner = new_obj('Headlining', ib, ['Black']); inner.modifiers.new('Sub', 'SUBSURF').levels = 2

body = new_obj('Body', bm, ['Paint', 'Black', 'Glass', 'White'])
sub = body.modifiers.new('Sub', 'SUBSURF'); sub.levels = sub.render_levels = 2; sub.boundary_smooth = 'ALL'
for zc in (1.33, -1.33):   # wheel openings: the cylinders' faces become the black arch liners
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.41, depth=2.4, location=G(0, 0.37, zc), rotation=(0, math.pi / 2, 0))
    cut = bpy.context.active_object; cut.name = 'ArchCut'
    for k in ('Paint', 'Black'): cut.data.materials.append(M[k])
    for p in cut.data.polygons: p.material_index = 1   # the liners come out black however the boolean maps materials
    m = body.modifiers.new('Arch', 'BOOLEAN'); m.object = cut; m.operation = 'DIFFERENCE'; m.solver = 'MANIFOLD'
    if hasattr(m, 'material_mode'): m.material_mode = 'TRANSFER'
    cut.hide_set(True); cut.hide_render = True

def slab(name, w, length, thick, at, pitch=0.0, m='Black', yaw=0.0):
    """a box w across, length along the car, thick up; pitch tilts its front end down (radians), yaw turns it"""
    bpy.ops.mesh.primitive_cube_add(size=1, location=G(*at), rotation=(pitch, 0, yaw))
    o = bpy.context.active_object; o.name = name; o.scale = (w, length, thick); bpy.ops.object.transform_apply(scale=True, rotation=True)
    o.data.materials.append(M[m])
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); return o
side_x = lambda z, y: hw(z) + 0.012 * max(0.0, 1 - abs(y - (ybot(z) + yb(z)) / 2) / 0.3) - 0.003   # the body side at height y
cuts = []
for s in (1, -1):   # door shut lines: a long three-door door, its rear edge at the B pillar
    for z in (0.66, -0.46): cuts.append(slab('Gap', 0.06, 0.008, 0.6, (s * 0.88, 0.6, z)))
    cuts.append(slab('Gap', 0.06, 0.6, 0.008, (s * 0.88, 0.315, 0.10)))          # door bottom edge above the sill
cuts.append(slab('Gap', 1.5, 0.008, 0.03, (0, yb(1.97) + 0.02, 1.97)))            # bonnet front edge
for s in (1, -1): cuts.append(slab('Gap', 0.008, 1.12, 0.04, (s * 0.69, yb(1.40) + 0.018, 1.40), math.atan2(yb(0.84) - yb(1.96), 1.12)))   # bonnet sides
cuts.append(slab('Gap', 1.5, 0.008, 0.05, (0, 0.555, ZR - 0.03)))                 # hatch bottom edge on the tail
bpy.ops.object.select_all(action='DESELECT')
for c in cuts: c.select_set(True)
bpy.context.view_layer.objects.active = cuts[0]; bpy.ops.object.join(); gaps = cuts[0]; gaps.name = 'GapCut'
m = body.modifiers.new('Gaps', 'BOOLEAN'); m.object = gaps; m.operation = 'DIFFERENCE'; m.solver = 'MANIFOLD'; m.use_self = True
if hasattr(m, 'material_mode'): m.material_mode = 'TRANSFER'
for k in ('Paint', 'Black'): gaps.data.materials.clear() if k == 'Paint' else None; gaps.data.materials.append(M[k])
for p in gaps.data.polygons: p.material_index = 1
gaps.hide_set(True); gaps.hide_render = True

# ---------- trim and details ----------
def box(name, w, h, d, at, m, r=0.02, segs=2):
    bpy.ops.mesh.primitive_cube_add(size=1, location=G(*at)); o = bpy.context.active_object; o.name = name
    o.scale = (w, d, h); bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(M[m]); bpy.ops.object.shade_smooth()
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o)
    if r > 0: bevel(o, r, segs, 60)
    return o
def cyl(name, r, depth, at, m, axis='z', verts=24):
    rot = {'z': (math.pi / 2, 0, 0), 'x': (0, math.pi / 2, 0), 'y': (0, 0, 0)}[axis]   # game z is Blender -y
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=G(*at), rotation=rot)
    o = bpy.context.active_object; o.name = name; o.data.materials.append(M[m]); bpy.ops.object.shade_smooth()
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); bevel(o, 0.006, 2, 50); return o
FZ = ZF + 0.03   # the nose face
# nose: a full-width black panel carrying quad square headlamps, a slatted grille and amber corners; a deep black bumper below
box('NosePanel', 1.62, 0.2, 0.03, (0, 0.655, FZ), 'Black', 0.01)
for y in (0.615, 0.655, 0.695): box('Slat', 0.42, 0.014, 0.02, (0, y, FZ + 0.016), 'Chrome', 0.004)
for s in (1, -1):
    for x in (0.34, 0.56):
        box('Bezel', 0.2, 0.15, 0.02, (s * x, 0.655, FZ + 0.012), 'Chrome', 0.008)
        box('Headlamp', 0.176, 0.126, 0.02, (s * x, 0.655, FZ + 0.02), 'Lamp', 0.014)
    box('Indicator', 0.085, 0.15, 0.03, (s * 0.725, 0.655, FZ + 0.006), 'Indicator', 0.01)
box('Bumper', 1.86, 0.23, 0.2, (0, 0.425, FZ - 0.04), 'Black', 0.07, 4)
box('BumperLip', 1.7, 0.03, 0.2, (0, 0.30, FZ - 0.02), 'Black', 0.008)
box('Plate', 0.5, 0.11, 0.012, (0, 0.43, FZ + 0.062), 'White', 0.006)
box('TowStrap', 0.05, 0.15, 0.012, (-0.48, 0.42, FZ + 0.062), 'Red', 0.004)
for s in (1, -1):
    cyl('FogRing', 0.068, 0.02, (s * 0.64, 0.43, FZ + 0.058), 'Chrome', 'z'); cyl('FogLamp', 0.056, 0.02, (s * 0.64, 0.43, FZ + 0.064), 'Lamp', 'z')
# rally lamp pod across the bonnet nose
py = yb(1.84) + 0.026 + 0.09
box('LampPod', 1.24, 0.18, 0.14, (0, py, 1.84), 'Black', 0.05)
for x in (-0.45, -0.15, 0.15, 0.45):
    cyl('PodLamp', 0.078, 0.04, (x, py, 1.915), 'Lamp', 'z'); cyl('PodRing', 0.09, 0.03, (x, py, 1.91), 'Chrome', 'z')
    box('PodCross', 0.15, 0.007, 0.007, (x, py, 1.937), 'Chrome', 0.002)
# bonnet: twin louvred vents and bonnet pins
bon = math.atan2(yb(0.84) - yb(1.96), 1.12)
for s in (1, -1):
    for k in range(6):
        z = 1.22 + k * 0.06; slab('Louvre', 0.26, 0.018, 0.014, (s * 0.36, yb(z) + 0.03, z), bon + 0.35, 'Black')
    cyl('BonnetPin', 0.02, 0.02, (s * 0.55, yb(1.72) + 0.03, 1.72), 'Chrome', 'y')
# windscreen: sun strip and two wipers parked at the base
ys0 = yb(S0) + 0.024; scr = math.atan2(roof(S1) + 0.015 - ys0, S0 - S1); nrm = (math.cos(scr), math.sin(scr))
at = lambda t, off: (ys0 + (roof(S1) + 0.015 - ys0) * t + nrm[0] * off, S0 - (S0 - S1) * t + nrm[1] * off)
y, z = at(0.85, 0.003); slab('SunStrip', 1.24, 0.15, 0.005, (0, y, z), scr, 'Black')
for x in (0.26, -0.24):
    y, z = at(0.06, 0.014); slab('Wiper', 0.5, 0.014, 0.012, (x, y, z), scr, 'Black', 0.12)
# roof: aerial and a small roof scoop
cyl('AerialBase', 0.02, 0.03, (-0.4, roof(-0.9) + 0.03, -0.9), 'Black', 'y'); cyl('Aerial', 0.005, 0.75, (-0.4, roof(-0.9) + 0.4, -0.9), 'Black', 'y', 8)
# sides: mirrors, door handles, fuel filler, mud flaps, black arch lips
for s in (1, -1):
    box('MirrorArm', 0.07, 0.03, 0.05, (s * 0.85, 0.955, 0.64), 'Black', 0.01)
    box('Mirror', 0.1, 0.1, 0.16, (s * 0.92, 0.985, 0.62), 'Black', 0.035)
    box('MirrorGlass', 0.075, 0.07, 0.01, (s * 0.92, 0.985, 0.536), 'Chrome', 0.003)
    box('Handle', 0.03, 0.03, 0.13, (s * (side_x(-0.3, 0.8) + 0.006), 0.8, -0.3), 'Black', 0.01)
    for z in (0.86, -1.80): box('MudFlap', 0.03, 0.3, 0.32, (s * (hw(z) - 0.04), 0.27, z), 'Black', 0.012)
    for zc in (1.33, -1.33):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.415, minor_radius=0.024, major_segments=48, minor_segments=8, location=G(s * (hw(zc) + 0.004), 0.37, zc), rotation=(0, math.pi / 2, 0))
        o = bpy.context.active_object; o.name = 'ArchLip'
        lb = bmesh.new(); lb.from_mesh(o.data)
        bmesh.ops.delete(lb, geom=[v for v in lb.verts if (o.matrix_world @ v.co).z < 0.31], context='VERTS'); lb.to_mesh(o.data); lb.free()
        o.data.materials.append(M['Black']); bpy.ops.object.shade_smooth()
        for c in o.users_collection: c.objects.unlink(o)
        col.objects.link(o)
for s in (1, -1): box('RubStrip', 0.02, 0.045, 1.08, (s * (side_x(0.1, 0.42) + 0.006), 0.42, 0.1), 'Black', 0.01)   # rubbing strip along the door
cyl('FuelCap', 0.055, 0.02, (side_x(-0.98, 0.78) + 0.008, 0.78, -0.98), 'Chrome', 'x')
# tail: light band with ribs across the tail panel, reversing lights, plate, deep bumper, diffuser, exhaust, roof wing
RZ = ZR - 0.03
box('TailBand', 1.6, 0.16, 0.03, (0, 0.79, RZ), 'Brake', 0.01)
for y in (0.765, 0.815): box('Rib', 1.6, 0.007, 0.02, (0, y, RZ - 0.016), 'Black', 0.003)
for s in (1, -1):
    box('Reverse', 0.13, 0.08, 0.012, (s * 0.27, 0.79, RZ - 0.018), 'Lamp', 0.004)
    box('RearIndicator', 0.1, 0.16, 0.012, (s * 0.74, 0.79, RZ - 0.018), 'Indicator', 0.004)
box('RearPlate', 0.5, 0.11, 0.012, (0, 0.63, RZ - 0.006), 'White', 0.006)
box('RearBumper', 1.86, 0.23, 0.2, (0, 0.425, RZ + 0.04), 'Black', 0.07, 4)
box('Diffuser', 1.3, 0.05, 0.3, (0, 0.30, RZ + 0.02), 'Black', 0.01)
for x in (-0.4, -0.13, 0.13, 0.4): box('Fin', 0.012, 0.1, 0.26, (x, 0.30, RZ + 0.0), 'Black', 0.003)
cyl('Exhaust', 0.055, 0.2, (0.56, 0.32, RZ - 0.05), 'Chrome', 'z', 16); cyl('ExhaustHole', 0.04, 0.01, (0.56, 0.32, RZ - 0.151), 'Black', 'z', 16)
wy = roof(H0) + 0.075
for s in (1, -1): box('EndPlate', 0.02, 0.11, 0.3, (s * 0.66, wy - 0.02, H0 - 0.1), 'Black', 0.008)
slab('Wing', 1.36, 0.3, 0.03, (0, wy, H0 - 0.1), 0.07, 'Black'); slab('Gurney', 1.36, 0.015, 0.035, (0, wy + 0.012, H0 - 0.245), 0, 'Black')

# ---------- interior, seen through the tinted glass: floor, seats, a crew in helmets, a roll cage, the dashboard and wheel ----------
def tube(name, p0, p1, r, m):
    a, b = Vector(G(*p0)), Vector(G(*p1)); d = b - a
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=d.length, vertices=10, location=(a + b) / 2, rotation=d.to_track_quat('Z', 'Y').to_euler())
    o = bpy.context.active_object; o.name = name; o.data.materials.append(M[m]); bpy.ops.object.shade_smooth()
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); return o
def ball(name, r, at, m, sz=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=16, ring_count=10, location=G(*at)); o = bpy.context.active_object; o.name = name
    o.scale = (sz[0], sz[2], sz[1]); bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(M[m]); bpy.ops.object.shade_smooth()
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); return o
box('Floor', 1.62, 0.02, 2.6, (0, 0.85, -0.5), 'Black', 0)
box('Dash', 1.4, 0.12, 0.26, (0, 0.95, 0.6), 'Black', 0.02)
for s, who in ((1, 'Driver'), (-1, 'CoDriver')):   # +x is the car's left: driver on the left
    x = s * 0.36
    box(who + 'SeatBack', 0.44, 0.4, 0.1, (x, 1.04, -0.55), 'Black', 0.04)
    box(who + 'Body', 0.36, 0.22, 0.24, (x, 0.98, -0.36), 'Red', 0.06)
    ball(who + 'Helmet', 0.1, (x, 1.16, -0.34), 'White', (1, 1.05, 1.08))
    box(who + 'Visor', 0.13, 0.05, 0.02, (x, 1.16, -0.24), 'Glass', 0.01)
bpy.ops.mesh.primitive_torus_add(major_radius=0.12, minor_radius=0.014, major_segments=24, minor_segments=8, location=G(0.36, 1.03, 0.42), rotation=(math.radians(60), 0, 0))
o = bpy.context.active_object; o.name = 'Wheel'; o.data.materials.append(M['Black'])
for c in o.users_collection: c.objects.unlink(o)
col.objects.link(o)
for sx in (1, -1):   # cage: main hoop behind the seats, bars along the roof to the screen pillars
    tube('CageHoop', (sx * 0.62, 0.86, -0.72), (sx * 0.6, 1.29, -0.72), 0.022, 'White')
    tube('CageRoof', (sx * 0.6, 1.29, -0.72), (sx * 0.6, 1.29, 0.1), 0.022, 'White')
tube('CageTop', (0.6, 1.29, -0.72), (-0.6, 1.29, -0.72), 0.022, 'White')
tube('CageDiag', (0.6, 1.29, -0.72), (-0.62, 0.88, -0.72), 0.02, 'White')

# ---------- export ----------
if OUT:
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in col.objects:
        if o.visible_get(): o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True, export_materials='EXPORT', export_yup=True)
    print('EXPORTED', os.path.abspath(OUT))
