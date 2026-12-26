"""Studio cyclorama and camera-space halo. All gradients and lights are procedural."""
from math import cos, sin, pi
import bpy
import numpy as np


def palette(h):
    return np.array(tuple(bytes.fromhex(h)),dtype='f')


def smooth(x):
    x = np.clip(x,0,1)
    return x*x*(3-2*x)


def radiance(role,w,h,focus,headshot):
    base,edge,lit,spark = map(palette,{
        'ember':   ('1d162b','68263d','ffc2a0','ffce82'),
        'tide':    ('0b1838','2a5283','b4ebff','92f1ff'),
        'kestrel': ('0d2530','216362','ffefa1','f6dc86'),
        None:      ('101b36','414e74','a6bfe2','ffe9b7'),
    }[role])
    X,Y = np.meshgrid((np.arange(w,dtype='f')+.5)/w,(np.arange(h,dtype='f')+.5)/h)
    x,y = (X-focus[0])*w/h,Y-focus[1]
    def blend(a,b,t):
        return a+(b-a)*t[:,:,None]
    colour = blend(base,edge,.95*np.exp(-((x/.39)**2+((y+.08)/.54)**2)))
    # Ambient haze and a soft pool of light behind the silhouette.
    radius = .34 if headshot else .172
    d2 = x*x+y*y
    d = np.sqrt(d2)
    colour = blend(colour,lit,.59*np.exp(-d2/(radius*.9)**2))
    if role:
        theta = np.arctan2(y,x)
        for rad,thick,opacity in [(radius,.0011,.78),(radius+.009,.00054,.4),(radius*.77,.00047,.24)]:
            diff = abs(d-rad)
            strength = .57+.43*np.cos(theta*3+.7)
            colour = blend(colour,spark,opacity*np.exp(-(diff/thick)**2)*strength)
            colour += spark*(.085*np.exp(-diff/.007)*strength)[:,:,None]

        # Small compass jewels on the reticle, leaving the entire face unobscured.
        for i in range(11):
            t = i*pi/6+.16
            u,v = x-radius*cos(t), y-radius*sin(t)
            dot = (abs((u*cos(t)+v*sin(t))/.010) + abs((v*cos(t)-u*sin(t))/.0036))
            colour = blend(colour,spark,.85*smooth((1.1-dot)*5))
        # Pinpoint lights of different sizes and depths.
        seed = np.random.default_rng(603 + ord(role[0]))
        for _ in range(int(155*w/h)):
            cx,cy = seed.integers(w), seed.integers(int(.15*h),h)
            k = seed.uniform(.0005,.003)*h
            blur = seed.random() < .19
            if blur: k *= 4
            l = int(k*6)+2
            region = np.s_[max(0,cy-l):cy+l+1,max(0,cx-l):cx+l+1]
            dx,dy = (X[region]*w-cx)/k,(Y[region]*h-cy)/k
            dist = dx*dx+dy*dy
            if blur:
                strength = .065*np.exp(-dist)
            else:
                strength = (.62*np.exp(-dist*2)+.081*np.exp(-dist*.14))*seed.uniform(.18,1.)
                if seed.random()<.2:
                    strength += .6*np.exp(-np.abs(dx*dy*5)-dist*.12)
            colour[region] += spark*strength[:,:,None]

    if not headshot:
        horizon = np.exp(-((Y-.19)/.094)**2) * np.exp(-((X-.5)/.7)**2)
        colour = blend(colour,lit,.29*horizon)
        ground = np.exp(-((Y-.063)/.04)**2 - ((X-.5)/.27)**2)
        colour = blend(colour,lit,.33*ground)
    rgba = np.ones((h,w,4),dtype='f')
    rgba[:,:,:3] = np.clip(colour/255,0,1)
    image = bpy.data.images.new('Astral backdrop',width=w,height=h,alpha=False)
    image.pixels.foreach_set(rgba.ravel())
    image.update()
    image.pack()
    return image


def stage(scene,role,focus,headshot=False):
    w,h = scene.render.resolution_x,scene.render.resolution_y
    atlas = radiance(role,w,h,focus,headshot)
    # Ground transitions to a seamless wall behind the subject.
    levels = [(-9.,0.)]+[(1.2+.6*sin(i*pi/28),.6-.6*cos(i*pi/28)) for i in range(15)]+[(1.8,8.)]
    vertices = [(x,y,z) for y,z in levels for x in (-10.,10.)]
    faces = [(k,k+1,k+3,k+2) for k in range(0,len(vertices)-2,2)]
    data = bpy.data.meshes.new('Cyclorama')
    data.from_pydata(vertices,[],faces)
    obj = bpy.data.objects.new('Studio',data)
    obj.visible_shadow = obj.visible_diffuse = obj.visible_glossy = False
    bpy.context.collection.objects.link(obj)
    mat = bpy.data.materials.new('Stage • '+str(role))
    mat.use_nodes = True
    mat.cycles.emission_sampling = 'NONE'
    data.materials.append(mat)
    tree = mat.node_tree
    nodes, link = tree.nodes,tree.links.new
    nodes.clear()
    def node(kind,x,y):
        o = nodes.new('ShaderNode'+kind)
        o.location = x,y
        return o
    tex = node('TexImage',-520,40)
    tex.image = atlas
    coord = node('TexCoord',-760,10)
    link(coord.outputs['Window'], tex.inputs['Vector'])
    glow = node('Emission',-180,40)
    link(tex.outputs['Color'],glow.inputs['Color'])
    out = node('OutputMaterial',340,10)
    if headshot:
        link(glow.outputs[0],out.inputs['Surface'])
    else:
        xy = node('SeparateXYZ',-530,290)
        link(coord.outputs['Window'],xy.inputs[0])
        fac = node('MapRange',-180,300)
        fac.inputs[1].default_value = .05
        fac.inputs[2].default_value = .15
        link(xy.outputs['Y'],fac.inputs[0])
        diffuse = node('BsdfDiffuse',-180,-120)
        link(tex.outputs['Color'],diffuse.inputs['Color'])
        mix = node('MixShader',93,62)
        link(fac.outputs[0],mix.inputs[0])
        link(diffuse.outputs[0],mix.inputs[1])
        link(glow.outputs[0],mix.inputs[2])
        link(mix.outputs[0],out.inputs['Surface'])
