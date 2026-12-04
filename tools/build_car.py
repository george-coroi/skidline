# Builds the Skidline rally car in Blender and exports it to models/car.glb.
# Early-80s box-flared rally coupe in the spirit of the Audi Quattro (no badges or branding).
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

# ---------- lower body: lofted cross-sections ----------
# each station: z, half width, bottom, shoulder height, deck height at the centre line
def lerp(a, b, t): return a + (b - a) * t
def deck(z):  # top of the body along its length: bonnet rises to the cowl, a flat waist under the cabin, the boot lid behind
    pts = [(2.24, 0.80), (2.20, 0.835), (2.05, 0.845), (0.98, 0.875), (-1.70, 0.95), (-2.16, 0.95), (-2.24, 0.91)]   # a flat bonnet and boot with square ends
    for (za, ya), (zb, yb) in zip(pts, pts[1:]):
        if zb <= z <= za: return lerp(ya, yb, (za - z) / (za - zb))
    return pts[-1][1]
def half_width(z):   # box flares front and rear, slimmer doors between, with sloped ends
    if z >= 0.76 or z <= -0.80: base = 0.98   # squared-off box arches that stand proud of the doors
    elif z >= 0.66: base = lerp(0.875, 0.98, (z - 0.66) / 0.10)
    elif z <= -0.66: base = lerp(0.875, 0.98, (-0.66 - z) / 0.14)
    else: base = 0.875
    if z > 2.16: base = lerp(0.98, 0.94, (z - 2.16) / 0.08)     # nearly square nose corners
    if z < -2.16: base = lerp(0.98, 0.94, (-2.16 - z) / 0.08)
    return base
def bottom(z):
    return 0.30 if -2.12 < z < 2.12 else lerp(0.30, 0.38, (abs(z) - 2.12) / 0.12)

stations = [2.24, 2.22, 2.18, 2.12, 2.0, 1.75, 1.5, 1.33, 1.1, 0.9, 0.80, 0.70, 0.62, 0.3, 0.0, -0.3, -0.62, -0.74, -0.86, -1.1, -1.33, -1.6, -1.70, -1.9, -2.05, -2.12, -2.18, -2.22, -2.24]
def section(z):
    hw, b, top = half_width(z), bottom(z), deck(z); sh = top - 0.025
    half = [(0, b), (hw - 0.04, b), (hw, b + 0.04), (hw, sh - 0.012), (hw - 0.012, sh), (hw * 0.55, top - 0.002)]   # upright sides, a crisp shoulder
    ring = half + [(0, top)] + [(-x, y) for x, y in reversed(half[1:])]   # right side, crown, left side back down
    return [G(x, y, z) for x, y in ring]

bm = bmesh.new(); rings = []
for z in stations: rings.append([bm.verts.new(p) for p in section(z)])
n = len(rings[0])
for a, b in zip(rings, rings[1:]):
    for i in range(n): bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
bm.faces.new(rings[0]); bm.faces.new(list(reversed(rings[-1])))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
body = new_obj('Body', bm, ['Paint', 'Black'])

# wheel openings: cut with cylinders whose faces become the black arch liners
for zc in (1.33, -1.33):
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.43, depth=2.4, location=G(0, 0.37, zc), rotation=(0, math.pi / 2, 0))
    cut = bpy.context.active_object; cut.name = 'ArchCut'; cut.data.materials.append(M['Black'])
    m = body.modifiers.new('Arch', 'BOOLEAN'); m.object = cut; m.operation = 'DIFFERENCE'; m.solver = 'EXACT'
    if hasattr(m, 'material_mode'): m.material_mode = 'TRANSFER'
    cut.hide_set(True); cut.hide_render = True
bevel(body, 0.01, 2, 30)

# panel gaps cut into the body (after the bevel, so the gaps stay crisp): door shut lines, bonnet and boot lid outlines
def slab(name, w, length, thick, at, pitch=0.0, m='Black', yaw=0.0):
    """a box w across, length along the car, thick up; pitch tilts its front end down (radians), yaw turns it"""
    bpy.ops.mesh.primitive_cube_add(size=1, location=G(*at), rotation=(pitch, 0, yaw))
    o = bpy.context.active_object; o.name = name; o.scale = (w, length, thick); bpy.ops.object.transform_apply(scale=True, rotation=True)
    o.data.materials.append(M[m])
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); return o
cuts = []
for s in (1, -1):
    for z in (0.60, -0.60): cuts.append(slab('Gap', 0.06, 0.009, 0.6, (s * 0.88, 0.66, z)))          # door front and rear shut lines
    cuts.append(slab('Gap', 0.06, 0.009, 0.6, (s * 0.98, 0.66, -0.98)))                               # rear quarter panel seam
    bon = math.atan2(0.875 - 0.825, 2.05 - 0.98)
    cuts.append(slab('Gap', 0.009, 1.2, 0.04, (s * 0.80, deck(1.55) - 0.028, 1.55), bon))              # bonnet sides
cuts.append(slab('Gap', 1.6, 0.009, 0.05, (0, deck(2.08) - 0.01, 2.08), bon))                          # bonnet front edge
bpy.ops.object.select_all(action='DESELECT')
for c in cuts: c.select_set(True)
bpy.context.view_layer.objects.active = cuts[0]; bpy.ops.object.join(); gaps = cuts[0]; gaps.name = 'GapCut'
m = body.modifiers.new('Gaps', 'BOOLEAN'); m.object = gaps; m.operation = 'DIFFERENCE'; m.solver = 'EXACT'; m.use_self = True   # the cutters cross each other
if hasattr(m, 'material_mode'): m.material_mode = 'TRANSFER'
gaps.hide_set(True); gaps.hide_render = True

# ---------- glasshouse: upright screen, flat roof, long rear window; sides lean in ----------
def cw(y): return 0.82 - (y - 0.885) * 0.15           # half width of the cabin at height y (slight tumblehome: boxy cabin)
prof = [(0.98, 0.875), (0.40, 1.42), (-0.45, 1.43), (-1.52, 1.415), (-1.97, 0.99)]   # hatchback: the roof runs back flat, then a steep glass hatch   # a more upright screen and rear window (notchback)   # (z, y) along the top
base_b = lambda z: lerp(0.875, 0.95, (0.98 - z) / 2.68)
bm = bmesh.new()
top = [[bm.verts.new(G(s * cw(y), y, z)) for s in (1, -1)] for z, y in prof]
bz = -0.45; bb = [bm.verts.new(G(s * cw(base_b(bz)), base_b(bz), bz)) for s in (1, -1)]   # B pillar foot on the belt line
faces = {}
faces['screen'] = bm.faces.new((top[0][0], top[0][1], top[1][1], top[1][0]))
faces['roof1'] = bm.faces.new((top[1][0], top[1][1], top[2][1], top[2][0]))
faces['roof2'] = bm.faces.new((top[2][0], top[2][1], top[3][1], top[3][0]))
faces['rear'] = bm.faces.new((top[3][0], top[3][1], top[4][1], top[4][0]))
side = {}
for k, s in ((0, 'R'), (1, 'L')):
    side['front' + s] = bm.faces.new((top[0][k], top[1][k], top[2][k], bb[k]))
    side['quarter' + s] = bm.faces.new((bb[k], top[2][k], top[3][k], top[4][k]))
floor = bm.faces.new((top[0][0], bb[0], top[4][0], top[4][1], bb[1], top[0][1]))   # floor: dark, it shows through the tinted glass
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
for f in bm.faces: f.material_index = 0   # paint
faces['roof1'].material_index = faces['roof2'].material_index = 2   # white roof carries the number
floor.material_index = 3
for key, thick in (('screen', 0.05), ('rear', 0.06)):
    r = bmesh.ops.inset_individual(bm, faces=[faces[key]], thickness=thick, depth=-0.004)
    faces[key].material_index = 1
for key, thick in (('frontR', 0.045), ('frontL', 0.045), ('quarterR', 0.10), ('quarterL', 0.10)):   # broad C pillar
    bmesh.ops.inset_individual(bm, faces=[side[key]], thickness=thick, depth=-0.006)
    side[key].material_index = 1
cab = new_obj('Cabin', bm, ['Paint', 'Glass', 'White', 'Black'])
bevel(cab, 0.007, 2, 25)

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

# bumpers with a bright rubbing strip, a splitter under the nose, red tow straps and plain number plates
for d in (1, -1):
    box('Bumper', 1.96, 0.22, 0.26, (0, 0.42, d * 2.18), 'Black', 0.05, 3)
    box('BumperStrip', 1.86, 0.025, 0.012, (0, 0.45, d * 2.312), 'Chrome', 0.004)
    box('Plate', 0.52, 0.11, 0.012, (0, 0.38, d * 2.316), 'White', 0.006)
    box('TowStrap', 0.05, 0.14, 0.012, (-0.62, 0.36, d * 2.318), 'Red', 0.004)
box('Splitter', 1.9, 0.025, 0.2, (0, 0.3, 2.24), 'Black', 0.006)
# grille: dark recess, chrome slats between the lamps
box('Grille', 1.56, 0.22, 0.03, (0, 0.62, 2.245), 'Black', 0.008)
for y in (0.56, 0.6, 0.64, 0.68): box('Slat', 0.5, 0.012, 0.02, (0, y, 2.262), 'Chrome', 0.004)
# quad headlamps: chrome bezel, lens with a thin divider; amber indicators outboard; fog lamps in the bumper
for s in (1, -1):
    for x in (0.38, 0.6):
        box('Bezel', 0.215, 0.155, 0.02, (s * x, 0.62, 2.252), 'Chrome', 0.006)
        box('Headlamp', 0.19, 0.13, 0.02, (s * x, 0.62, 2.262), 'Lamp', 0.012)
        box('Divider', 0.19, 0.008, 0.008, (s * x, 0.62, 2.273), 'Chrome', 0.002)
    box('Indicator', 0.1, 0.14, 0.03, (s * 0.765, 0.62, 2.248), 'Indicator', 0.01)
    cyl('FogRing', 0.07, 0.02, (s * 0.5, 0.4, 2.31), 'Chrome', 'z')
    cyl('FogLamp', 0.058, 0.02, (s * 0.5, 0.4, 2.318), 'Lamp', 'z')
# bonnet: two louvred vents and chrome bonnet pins
bon = math.atan2(0.875 - 0.825, 2.05 - 0.98)
for s in (1, -1):
    slab('Vent', 0.3, 0.36, 0.012, (s * 0.38, deck(1.45) + 0.0, 1.45), bon, 'Black')
    for k in range(5):
        z = 1.31 + k * 0.07; slab('Louvre', 0.28, 0.02, 0.012, (s * 0.38, deck(z) + 0.006, z), bon + 0.35, 'Paint')
    cyl('BonnetPin', 0.022, 0.02, (s * 0.6, deck(2.0) - 0.004, 2.0), 'Chrome', 'y')
# windscreen: a dark sun strip along the top and two wipers resting at the bottom
scr = math.atan2(1.42 - 0.875, 0.98 - 0.40); nrm = (math.cos(scr), math.sin(scr))   # screen tilt; its outward normal in (y, z)
at = lambda t, off: (0.875 + (1.42 - 0.875) * t + nrm[0] * off, 0.98 - (0.98 - 0.40) * t + nrm[1] * off)
y, z = at(0.86, 0.004); slab('SunStrip', 2 * cw(1.28) - 0.12, 0.15, 0.006, (0, y, z), scr, 'Black')
for x in (0.28, -0.22):
    y, z = at(0.07, 0.012); slab('Wiper', 0.5, 0.014, 0.012, (x, y, z), scr, 'Black', 0.12)
# roof: chrome drip rails and an aerial
for s in (1, -1): box('Drip', 0.016, 0.016, 1.88, (s * (cw(1.415) + 0.004), 1.415, -0.56), 'Chrome', 0.004)
cyl('AerialBase', 0.02, 0.03, (-0.45, 1.445, -0.72), 'Black', 'y'); cyl('Aerial', 0.005, 0.75, (-0.45, 1.82, -0.72), 'Black', 'y', 8)
# sides: mirrors with glass, door handles, sills, a fuel cap, mud flaps behind every wheel, black lips round the arches
for s in (1, -1):
    box('Mirror', 0.09, 0.1, 0.16, (s * 0.92, 1.0, 0.86), 'Black', 0.035)
    box('MirrorGlass', 0.07, 0.075, 0.01, (s * 0.92, 1.0, 0.775), 'Chrome', 0.004)
    box('MirrorArm', 0.08, 0.03, 0.04, (s * 0.85, 0.95, 0.86), 'Black', 0.01)
    box('Handle', 0.03, 0.03, 0.12, (s * 0.885, 0.82, -0.42), 'Chrome', 0.01)
    box('Sill', 0.05, 0.1, 1.3, (s * 0.88, 0.35, 0), 'Black', 0.02)
    for z in (0.84, -1.86): box('MudFlap', 0.03, 0.3, 0.3, (s * (0.86 if z > 0 else 0.93), 0.28, z), 'Black', 0.012)
    for zc in (1.33, -1.33):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.45, minor_radius=0.028, major_segments=40, minor_segments=8, location=G(s * 0.98, 0.37, zc), rotation=(0, math.pi / 2, 0))
        o = bpy.context.active_object; o.name = 'ArchLip'
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if (o.matrix_world @ v.co).z < 0.36], context='VERTS'); bm.to_mesh(o.data); bm.free()
        o.data.materials.append(M['Black']); bpy.ops.object.shade_smooth()
        for c in o.users_collection: c.objects.unlink(o)
        col.objects.link(o)
cyl('FuelCap', 0.06, 0.02, (0.985, 0.78, -1.2), 'Chrome', 'x')
# tail: lamp band with ribs, reversing lights and amber corners; a winged spoiler on stands
box('TailBand', 1.8, 0.2, 0.03, (0, 0.72, -2.245), 'Brake', 0.01)
for y in (0.69, 0.75): box('Rib', 1.8, 0.008, 0.02, (0, y, -2.262), 'Black', 0.003)
for s in (1, -1):
    box('Reverse', 0.14, 0.09, 0.012, (s * 0.3, 0.72, -2.262), 'Lamp', 0.004)
    box('RearIndicator', 0.12, 0.17, 0.012, (s * 0.82, 0.72, -2.262), 'Indicator', 0.004)
    box('EndPlate', 0.02, 0.1, 0.3, (s * 0.7, 1.45, -1.6), 'Black', 0.008)   # modern rally roof wing over the hatch
slab('Spoiler', 1.42, 0.3, 0.03, (0, 1.47, -1.62), 0.08, 'Black')
slab('Gurney', 1.42, 0.015, 0.035, (0, 1.48, -1.76), 0, 'Black')
box('Diffuser', 1.5, 0.05, 0.3, (0, 0.3, -2.18), 'Black', 0.01)
box('LampPod', 1.3, 0.2, 0.16, (0, 0.91, 1.86), 'Black', 0.04)
for x in (-0.47, -0.16, 0.16, 0.47):
    cyl('PodLamp', 0.085, 0.05, (x, 0.91, 1.95), 'Lamp', 'z')
    cyl('PodRing', 0.1, 0.03, (x, 0.91, 1.945), 'Chrome', 'z')
    box('PodCross', 0.17, 0.008, 0.008, (x, 0.91, 1.978), 'Chrome', 0.002)
cyl('Exhaust', 0.055, 0.22, (0.6, 0.3, -2.27), 'Chrome', 'z', 16)
cyl('ExhaustHole', 0.04, 0.01, (0.6, 0.3, -2.381), 'Black', 'z', 16)

# ---------- interior, seen through the tinted glass: seats, a crew in helmets, a roll cage, the dashboard and wheel ----------
from mathutils import Vector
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
box('Dash', 1.36, 0.1, 0.22, (0, 0.97, 0.72), 'Black', 0.02)
box('Floor', 1.5, 0.02, 2.3, (0, 0.965, -0.4), 'Black', 0)   # covers the painted body deck under the glass
for s, who in ((1, 'Driver'), (-1, 'CoDriver')):   # +x is the car's left: driver on the left
    x = s * 0.36
    box(who + 'SeatBack', 0.44, 0.38, 0.1, (x, 1.06, -0.5), 'Black', 0.04)
    box(who + 'Body', 0.36, 0.22, 0.24, (x, 1.0, -0.32), 'Red', 0.06)
    ball(who + 'Helmet', 0.1, (x, 1.2, -0.3), 'White', (1, 1.05, 1.08))
    box(who + 'Visor', 0.13, 0.05, 0.02, (x, 1.2, -0.2), 'Glass', 0.01)
bpy.ops.mesh.primitive_torus_add(major_radius=0.12, minor_radius=0.014, major_segments=24, minor_segments=8, location=G(0.36, 1.07, 0.5), rotation=(math.radians(60), 0, 0))
o = bpy.context.active_object; o.name = 'Wheel'; o.data.materials.append(M['Black'])
for c in o.users_collection: c.objects.unlink(o)
col.objects.link(o)
for sx in (1, -1):   # cage: main hoop behind the seats, bars along the roof to the screen pillars
    tube('CageHoop', (sx * 0.62, 0.88, -0.66), (sx * 0.6, 1.36, -0.66), 0.022, 'White')
    tube('CageRoof', (sx * 0.6, 1.36, -0.66), (sx * 0.6, 1.36, 0.32), 0.022, 'White')
tube('CageTop', (0.6, 1.36, -0.66), (-0.6, 1.36, -0.66), 0.022, 'White')
tube('CageDiag', (0.6, 1.36, -0.66), (-0.62, 0.9, -0.66), 0.02, 'White')

# ---------- hot-hatch proportions: everything behind the rear wheel is squeezed to half its length and the nose shortened, so the car is short and square ----------
dg = bpy.context.evaluated_depsgraph_get()
for o in [o for o in col.objects if o.type == 'MESH' and o.visible_get()]:
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data = me; mw = o.matrix_world; inv = mw.inverted()
    for v in me.vertices:
        w = mw @ v.co; gz = -w.y
        if gz < -1.75: w.y = -(-1.75 + (gz + 1.75) * 0.5); v.co = inv @ w
        elif gz > 1.8: w.y = -(1.8 + (gz - 1.8) * 0.6); v.co = inv @ w   # and a short nose

# ---------- export ----------
if OUT:
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in col.objects:
        if o.visible_get(): o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True, export_materials='EXPORT', export_yup=True)
    print('EXPORTED', os.path.abspath(OUT))
