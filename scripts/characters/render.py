"""Blender 4.3+. Run blender -b -t 4 -P scripts/characters/render.py -- --help."""
from pathlib import Path
import sys
import argparse
import bpy
from mathutils import Vector
from math import radians

base = Path(__file__).resolve().parent
sys.path.insert(0, str(base))
from face import build_face
from body import build_body
from hair import build_hair
from stage import stage
from bpy_extras.object_utils import world_to_camera_view

ROLES = ('ember','tide','kestrel')
names = {'ember':'绯月', 'tide':'澜音', 'kestrel':'风铃'}


def character(role, frame, offset):
    sc = bpy.context.scene
    root = bpy.data.objects.new(names[role] + ' / %02d' % frame, None)
    sc.collection.objects.link(root)
    before = set(sc.objects)
    loc, angles = build_body(role, frame)
    for ob in set(sc.objects)-before:
        ob.parent = root
    head = bpy.data.objects.new('Head', None)
    sc.collection.objects.link(head)
    head.parent = root
    before = set(sc.objects)
    build_face(role, frame)
    build_hair(role, frame)
    for ob in set(sc.objects)-before:
        ob.parent = head
    head.location = loc
    head.scale = (.91, .91, .91)
    head.rotation_euler = ((.033, -.166, .067) if role == "ember" else
                           (.017, -.189, .025) if role == "tide" else (-.024, -.205, .091)) if frame < 2 else angles
    root.location = offset
    return root


def light(name, position, power, color, target, radius):
    data = bpy.data.lights.new(name, type='SUN')
    data.energy = power
    data.angle = radians(radius)
    data.color = color
    ob = bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(ob)
    ob.location = position
    ob.rotation_euler = (Vector(target)-Vector(position)).to_track_quat('-Z','Y').to_euler()


def clean_shading(scene):
    """Use Cycles passes to suppress light noise while keeping eyes and embroidery sharp."""
    scene.view_layers[0].cycles.denoising_store_passes = True
    scene.use_nodes = True
    nodes, link = scene.node_tree.nodes, scene.node_tree.links.new
    layer = nodes.get('Render Layers')
    layer.location = (-640,0)
    guide = nodes.new('CompositorNodeMixRGB')
    guide.location = (-360,-160)
    guide.inputs[0].default_value = .38
    link(layer.outputs['Denoising Albedo'],guide.inputs[1])
    link(layer.outputs['Denoising Normal'],guide.inputs[2])
    smooth = nodes.new('CompositorNodeBilateralblur')
    smooth.location = (-125,0)
    smooth.iterations = 1
    smooth.sigma_space = 2.2
    smooth.sigma_color = .068
    link(layer.outputs['Image'],smooth.inputs[0])
    link(guide.outputs[0],smooth.inputs[1])
    link(smooth.outputs[0],nodes.get('Composite').inputs[0])


def setup(w,h,span,target,transparent,samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.samples = samples
    s.cycles.max_bounces = 2
    s.cycles.diffuse_bounces = 1
    s.cycles.use_denoising = False
    s.cycles.sample_clamp_indirect = 2.5
    s.render.film_transparent = transparent
    s.render.resolution_x, s.render.resolution_y = w, h
    s.render.resolution_percentage = 100
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_mode = 'RGBA'
    s.view_settings.view_transform = 'Standard'
    s.view_settings.exposure = -.15
    s.world = bpy.data.worlds.new('Twilight')
    s.world.color = (.14,.15,.22)
    light('Key',(-3.5,-5,5.3),2.25,(1.0,.86,.81),(0,0,1),25)
    light('Bounce',(3,-5,2),1.04,(.75,.83,1),(0,0,1),40)
    light('Hair rim',(3,4,4),4.4,(.85,.94,1.),(0,0,1),11)
    light('Warm edge',(-4,1.5,1.3),2.2,(1,.68,.48),(0,0,.9),12)
    if not transparent:
        clean_shading(s)
    bpy.ops.object.camera_add()
    cam = s.camera = bpy.context.object
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = span
    direction = Vector((.9,-6,1.22 if transparent else .4))
    cam.location = Vector(target) + direction
    cam.rotation_euler = (-direction).to_track_quat('-Z','Y').to_euler()
    return s, cam.rotation_euler.to_matrix() @ Vector((1,0,0))


def render(s, path):
    s.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,default=base.parents[1]/'client/public/characters')
    parser.add_argument('--mode',choices=('poses','studio','lineup','poster','detail'),default='poses')
    parser.add_argument('--role',choices=ROLES)
    parser.add_argument('--samples',type=int)
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    args.out.mkdir(parents=True,exist_ok=True)
    if args.mode == 'lineup':
        s, right = setup(2016,960,4.34,(0,0,.915),False,args.samples or 12)
        for n, role in enumerate(ROLES):
            character(role,0,right*((n-1)*1.405))
        stage(s,None,(.5,.74))
        render(s,args.out/'lineup.png')
        return
    for role in ([args.role] if args.role else ROLES):
        if args.mode == 'poses':
            # Orthographic projection. A single lighting setup keeps every pose consistent.
            width = 2.58
            s, right = setup(12*192,192,width*12,(0,0,.9),True,args.samples or 16)
            for i in range(12):
                character(role,i,right*((i-5.5)*width))
            render(s,args.out/(role+'-poses.png'))
        else:
            poster = args.mode == 'poster'
            detail = args.mode == 'detail'
            if detail:
                w,h,span = 900,900,.526
            elif poster:
                w,h,span = 768,1152,2.36
            else:
                w,h,span = 1080,1440,2.05
            s, _ = setup(w,h,span,(0,0,.915),False,args.samples or (14 if poster else 28))
            character(role,0,Vector((0,0,0)))
            bpy.context.view_layer.update()
            head = bpy.data.objects['Head'].matrix_world.translation
            if detail:
                s.camera.location += head - Vector((0,0,.954))
                bpy.context.view_layer.update()
            focus = world_to_camera_view(s,s.camera,head)
            stage(s,role,focus,detail)
            if poster:
                s.render.image_settings.file_format = 'WEBP'
                s.render.image_settings.color_mode = 'RGB'
                s.render.image_settings.quality = 94
                render(s,args.out/(role+'-poster.webp'))
            elif detail:
                render(s,args.out/(role+'-detail.png'))
            else:
                bpy.ops.wm.save_as_mainfile(filepath=str(args.out/(role+'.blend')),compress=True)
                render(s,args.out/(role+'-studio.png'))


if __name__ == '__main__':
    main()
