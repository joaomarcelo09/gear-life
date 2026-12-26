import bpy
import math
import os
import sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
out = os.path.abspath(args[0]) if args else os.path.dirname(os.path.abspath(__file__))
os.makedirs(out, exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0


def material(name, color, metallic=0.0, roughness=0.5):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Roughness'].default_value = roughness
    return mat


paint = material('Blue paint', (0.075, 0.24, 0.38), 0.25)
glass = material('Dark glass', (0.035, 0.09, 0.12), 0.1, 0.25)
trim = material('Black trim', (0.025, 0.028, 0.03))
rubber = material('Rubber', (0.018, 0.02, 0.022), 0, 0.9)
metal = material('Wheel metal', (0.5, 0.52, 0.52), 0.5)
headlamp = material('Headlamps', (0.8, 0.83, 0.75))
tail = material('Tail lamps', (0.65, 0.025, 0.015))
indicator = material('Indicators', (0.85, 0.34, 0.025))


def mesh(name, vertices, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def box(name, center, size, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.materials.append(mat)
    return obj


def panel(name, points, mat):
    return mesh(name, points, [tuple(range(len(points)))], mat)


def line(name, points, radius, mat):
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = 1
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for point, coord in zip(spline.points, points):
        point.co = (*coord, 1)
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    obj.select_set(False)
    return obj


def side_shell(name, y):
    profile = [(-1.78, 0.28), (-1.78, 0.94), (1.78, 0.94), (1.78, 0.28)]
    for x in (1.12, -1.12):
        profile.append((x + 0.43, 0.28))
        for i in range(13):
            angle = math.pi * i / 12
            profile.append((x + 0.43 * math.cos(angle), 0.34 + 0.43 * math.sin(angle)))
        profile.append((x - 0.43, 0.28))
    face = tuple(range(len(profile)))
    return mesh(name, [(x, y, z) for x, z in profile], [face if y > 0 else face[::-1]], paint)


side_shell('body_left', 0.76)
side_shell('body_right', -0.76)
box('body_floor', (-0.49, 0, 0.29), (2.58, 1.48, 0.08), paint)
box('engine_bay_floor', (1.16, 0, 0.30), (1.08, 1.38, 0.06), trim)
box('engine_bay_firewall', (0.57, 0, 0.62), (0.08, 1.45, 0.64), paint)
box('front_panel', (1.76, 0, 0.57), (0.06, 1.48, 0.72), paint)
box('rear_panel', (-1.76, 0, 0.61), (0.06, 1.48, 0.68), paint)
box('rear_window_sill', (-1.77, 0, 0.985), (0.06, 1.36, 0.09), paint)
box('hood', (1.17, 0, 0.96), (1.12, 1.48, 0.055), paint)
box('roof', (-0.57, 0, 1.65), (1.92, 1.36, 0.07), paint)

for side, y in [('left', 0.765), ('right', -0.765)]:
    front = [(0.52,y,0.98),(-0.48,y,0.98),(-0.48,y,1.57),(0.14,y,1.57)]
    rear = [(-0.55,y,0.98),(-1.65,y,0.98),(-1.55,y,1.57),(-0.55,y,1.57)]
    panel('glass_side_front_' + side, front if y > 0 else front[::-1], glass)
    panel('glass_side_rear_' + side, rear if y > 0 else rear[::-1], glass)
    line('window_frame_front_' + side, front + [front[0]], 0.035, paint)
    line('window_frame_rear_' + side, rear + [rear[0]], 0.035, paint)
    roof_edge = [(-1.57,y,1.57),(0.14,y,1.57),(0.14,y*0.89,1.65),(-1.53,y*0.89,1.65)]
    panel('roof_edge_' + side, roof_edge[::-1] if y > 0 else roof_edge, paint)
    line('door_seam_' + side, [(0.52,y*1.002,0.96),(0.48,y*1.002,0.36),(-0.57,y*1.002,0.36),(-0.57,y*1.002,0.96)], 0.008, trim)
    box('door_handle_' + side, (-0.37, y*1.013, 0.88), (0.18,0.025,0.035), trim)
    box('side_mirror_' + side, (0.42, y*1.10, 1.04), (0.18,0.15,0.12), trim)

panel('glass_windshield', [(0.54,-0.70,0.98),(0.54,0.70,0.98),(0.16,0.66,1.58),(0.16,-0.66,1.58)], glass)
panel('glass_rear', [(-1.60,-0.65,1.57),(-1.60,0.65,1.57),(-1.77,0.67,1.02),(-1.77,-0.67,1.02)], glass)
panel('rear_roof_bridge', [(-1.60,-0.65,1.57),(-1.53,-0.68,1.615),(-1.53,0.68,1.615),(-1.60,0.65,1.57)], paint)
for side in (-1, 1):
    windshield_pillar = [(0.54,side*0.70,0.98),(0.52,side*0.765,0.98),(0.14,side*0.765,1.57),(0.16,side*0.66,1.58)]
    hatch_pillar = [(-1.77,side*0.67,1.02),(-1.65,side*0.765,0.98),(-1.55,side*0.765,1.57),(-1.60,side*0.65,1.57)]
    panel('windshield_pillar_' + str(side), windshield_pillar if side > 0 else windshield_pillar[::-1], paint)
    panel('hatch_pillar_' + str(side), hatch_pillar[::-1] if side > 0 else hatch_pillar, paint)
line('windshield_frame', [(0.54,-0.70,0.98),(0.54,0.70,0.98),(0.16,0.66,1.58),(0.16,-0.66,1.58),(0.54,-0.70,0.98)], 0.035, paint)
line('rear_window_frame', [(-1.77,-0.67,1.02),(-1.77,0.67,1.02),(-1.60,0.65,1.57),(-1.60,-0.65,1.57),(-1.77,-0.67,1.02)], 0.035, paint)
line('hatch_seam', [(-1.795,-0.65,0.46),(-1.795,0.65,0.46),(-1.795,0.65,0.99),(-1.60,0.65,1.60),(-1.60,-0.65,1.60),(-1.795,-0.65,0.99),(-1.795,-0.65,0.46)], 0.008, trim)
box('bumper_front', (1.82,0,0.38), (0.16,1.58,0.18), trim)
box('bumper_rear', (-1.82,0,0.38), (0.16,1.58,0.18), trim)
box('front_grille', (1.80,0,0.75), (0.035,0.67,0.16), trim)
for side, y in [('left',0.54),('right',-0.54)]:
    box('headlamp_' + side, (1.80,y,0.79), (0.04,0.34,0.19), headlamp)
    box('indicator_' + side, (1.805,y*1.32,0.79), (0.045,0.10,0.19), indicator)
    box('tail_lamp_' + side, (-1.80,y*1.20,0.77), (0.045,0.16,0.34), tail)

for slot, x, y in [('fl',1.12,0.77),('fr',1.12,-0.77),('rl',-1.12,0.77),('rr',-1.12,-0.77)]:
    bpy.ops.mesh.primitive_torus_add(major_segments=48, minor_segments=16, location=(x,y,0.34), rotation=(math.pi/2,0,0), major_radius=0.26, minor_radius=0.08)
    tire = bpy.context.object
    tire.name = 'uno_tire_' + slot
    tire.data.materials.append(rubber)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.185, depth=0.20, location=(x,y,0.34), rotation=(math.pi/2,0,0))
    rim = bpy.context.object
    rim.name = 'uno_rim_' + slot
    rim.data.materials.append(metal)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

def cylinder(name, center, radius, depth, mat):
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=radius, depth=depth, location=center)
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def assembly(name, parts):
    bpy.ops.object.select_all(action='DESELECT')
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    parts[0].name = name


filter_paint = material('Filter blue', (0.12, 0.32, 0.62))
battery_paint = material('Battery charcoal', (0.08, 0.09, 0.11))
air_paint = material('Air housing dark grey', (0.16, 0.17, 0.18))
reservoir_paint = material('Reservoir ivory', (0.78, 0.78, 0.60))
assembly('uno_oil_filter', [cylinder('filter_can', (1.40,-0.43,0.52), 0.11, 0.28, filter_paint), cylinder('filter_rim', (1.40,-0.43,0.67), 0.105, 0.025, metal)])
assembly('uno_battery', [box('battery_case', (1.37,0.38,0.52), (0.36,0.29,0.34), battery_paint), box('battery_lid', (1.37,0.38,0.70), (0.38,0.31,0.035), trim), cylinder('battery_terminal_a', (1.27,0.38,0.74), 0.025, 0.05, metal), cylinder('battery_terminal_b', (1.47,0.38,0.74), 0.025, 0.05, metal)])
assembly('uno_air_filter_housing', [box('air_case', (0.85,-0.27,0.56), (0.40,0.36,0.26), air_paint), box('air_lid', (0.85,-0.27,0.71), (0.43,0.39,0.05), trim)])
assembly('uno_coolant_reservoir', [box('reservoir_tank', (0.88,0.36,0.52), (0.30,0.28,0.30), reservoir_paint), cylinder('reservoir_neck', (0.88,0.36,0.70), 0.07, 0.08, reservoir_paint), cylinder('reservoir_cap', (0.88,0.36,0.75), 0.075, 0.04, trim)])

assembly('uno_steering_gear', [box('steering_case', (0.66,0,0.39), (0.16,0.75,0.12), metal), cylinder('steering_shaft', (0.66,0,0.48), 0.045, 0.22, trim)])
assembly('uno_radiator', [box('radiator_core', (1.61,0,0.58), (0.10,0.76,0.53), metal), box('radiator_top', (1.61,0,0.86), (0.14,0.78,0.06), trim)])
assembly('uno_coolant_hoses', [line('hose_upper', [(1.53,-0.30,0.81),(1.30,-0.30,0.87),(1.10,-0.18,0.79)], 0.045, rubber), line('hose_lower', [(1.54,0.30,0.39),(1.32,0.23,0.34),(1.15,0.12,0.42)], 0.045, rubber)])
assembly('uno_water_pump', [cylinder('pump_body', (1.13,0.02,0.48), 0.11, 0.16, metal), cylinder('pump_hub', (1.13,0.02,0.58), 0.05, 0.06, trim)])
assembly('uno_thermostat', [cylinder('thermostat_case', (1.08,-0.02,0.75), 0.08, 0.12, metal), cylinder('thermostat_neck', (1.08,-0.02,0.83), 0.04, 0.06, trim)])
assembly('uno_cooling_fan', [cylinder('fan_hub', (1.48,0,0.58), 0.08, 0.08, trim), box('fan_blade_a', (1.48,0,0.58), (0.05,0.55,0.08), air_paint), box('fan_blade_b', (1.48,0,0.58), (0.05,0.08,0.55), air_paint)])

bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'uno-2003-v2.glb'), export_format='GLB', export_yup=True)
