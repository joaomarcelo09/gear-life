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
    return mesh(name, [(x, y, z) for x, z in profile], [tuple(range(len(profile)))], paint)


side_shell('body_left', 0.76)
side_shell('body_right', -0.76)
box('body_floor', (-0.49, 0, 0.29), (2.58, 1.48, 0.08), paint)
box('engine_bay_floor', (1.16, 0, 0.30), (1.08, 1.38, 0.06), trim)
box('engine_bay_firewall', (0.57, 0, 0.62), (0.08, 1.45, 0.64), paint)
box('front_panel', (1.76, 0, 0.57), (0.06, 1.48, 0.72), paint)
box('rear_panel', (-1.76, 0, 0.61), (0.06, 1.48, 0.68), paint)
box('hood', (1.17, 0, 0.96), (1.12, 1.48, 0.055), paint)
box('roof', (-0.57, 0, 1.65), (1.92, 1.36, 0.07), paint)

for side, y in [('left', 0.765), ('right', -0.765)]:
    panel('glass_side_front_' + side, [(0.52,y,0.98),(-0.48,y,0.98),(-0.48,y,1.57),(0.14,y,1.57)], glass)
    panel('glass_side_rear_' + side, [(-0.55,y,0.98),(-1.65,y,0.98),(-1.55,y,1.57),(-0.55,y,1.57)], glass)
    line('door_seam_' + side, [(0.52,y*1.002,0.96),(0.48,y*1.002,0.36),(-0.57,y*1.002,0.36),(-0.57,y*1.002,0.96)], 0.008, trim)
    box('door_handle_' + side, (-0.37, y*1.013, 0.88), (0.18,0.025,0.035), trim)
    box('side_mirror_' + side, (0.42, y*1.10, 1.04), (0.18,0.15,0.12), trim)

panel('glass_windshield', [(0.54,-0.70,0.98),(0.54,0.70,0.98),(0.16,0.66,1.58),(0.16,-0.66,1.58)], glass)
panel('glass_rear', [(-1.77,-0.67,1.02),(-1.77,0.67,1.02),(-1.60,0.65,1.57),(-1.60,-0.65,1.57)], glass)
line('hatch_seam', [(-1.795,-0.65,0.46),(-1.795,0.65,0.46),(-1.795,0.65,0.99),(-1.60,0.65,1.60),(-1.60,-0.65,1.60),(-1.795,-0.65,0.99),(-1.795,-0.65,0.46)], 0.008, trim)
box('bumper_front', (1.82,0,0.38), (0.16,1.58,0.18), trim)
box('bumper_rear', (-1.82,0,0.38), (0.16,1.58,0.18), trim)
box('front_grille', (1.80,0,0.75), (0.035,0.67,0.16), trim)
for side, y in [('left',0.54),('right',-0.54)]:
    box('headlamp_' + side, (1.80,y,0.79), (0.04,0.34,0.19), headlamp)
    box('indicator_' + side, (1.805,y*1.32,0.79), (0.045,0.10,0.19), indicator)
    box('tail_lamp_' + side, (-1.80,y*1.20,0.77), (0.045,0.16,0.34), tail)

for name, x, y in [('wheel_fl',1.12,0.77),('wheel_fr',1.12,-0.77),('wheel_rl',-1.12,0.77),('wheel_rr',-1.12,-0.77)]:
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.34, depth=0.22, location=(x,y,0.34), rotation=(math.pi/2,0,0))
    wheel = bpy.context.object
    wheel.name = name
    wheel.data.materials.append(rubber)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.20, depth=0.025, location=(x,y + (0.115 if y > 0 else -0.115),0.34), rotation=(math.pi/2,0,0))
    hub = bpy.context.object
    hub.data.materials.append(metal)
    bpy.ops.object.select_all(action='DESELECT')
    wheel.select_set(True)
    hub.select_set(True)
    bpy.context.view_layer.objects.active = wheel
    bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'uno-2003.glb'), export_format='GLB', export_yup=True)

scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.show_shadows = True
scene.display.shading.show_cavity = True
scene.render.resolution_x = 900
scene.render.resolution_y = 650
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
bpy.ops.object.camera_add()
camera = bpy.context.object
scene.camera = camera
camera.data.type = 'ORTHO'
camera.data.ortho_scale = 4.9
for name, location in [('front',(6,0,1.3)),('rear',(-6,0,1.3)),('left',(0,6,1.3)),('right',(0,-6,1.3)),('front_three_quarter',(5,5,3.1)),('rear_three_quarter',(-5,-5,3.1))]:
    camera.location = location
    camera.rotation_euler = (Vector((0,0,0.85)) - camera.location).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath = os.path.join(out, name + '.png')
    bpy.ops.render.render(write_still=True)
