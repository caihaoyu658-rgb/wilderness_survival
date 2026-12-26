"""Curved face, lids, nose, lips and drop earrings in local head coordinates."""
from math import sin, cos, sqrt, exp, pi
import bpy
from complexion import atlas


def rgb(code):
    return tuple(((int(code[i:i+2], 16)/255+.055)/1.055)**2.4 for i in (0,2,4))+(1.,)


def complexion(role):
    name = 'Complexion • ' + role
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgb('f6cdbc')
    mat.use_nodes = True
    tree = mat.node_tree
    shader = tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value = .84
    shader.inputs['Specular IOR Level'].default_value = .12
    texture = tree.nodes.new('ShaderNodeTexImage')
    texture.image = atlas(role)
    texture.location = (-440, 220)
    for channel in ['Base Color', 'Emission Color']:
        tree.links.new(texture.outputs['Color'], shader.inputs[channel])
    shader.inputs['Emission Strength'].default_value = .32
    return mat


# Millimetres from chin to crown. A pointed chin flows into softly rounded cheeks.
PROFILE = [(-133,.1,63,63),(-131,10,69,49),(-125,21,75,23),
           (-114,36,81,5),(-94,55,86,-30),(-70,75,92,-62),
           (-49,87,95,-79),(-27,92,95,-89),(0,95,96,-95),
           (26,96,93,-96),(54,92,85,-89),(78,83,69,-76),
           (98,63,52,-58),(114,36,31,-31),(120,.1,.1,-.1)]


def section(z):
    i = next((k for k in range(len(PROFILE)-1) if z <= PROFILE[k+1][0]), len(PROFILE)-2)
    a,b,c,d = PROFILE[max(i-1,0)],PROFILE[i],PROFILE[i+1],PROFILE[min(i+2,len(PROFILE)-1)]
    u = (z-b[0])/(c[0]-b[0])
    return tuple(q + .5*u*((r-p)+u*((2*p-5*q+4*r-s)+u*(3*q-p-3*r+s)))
                 for p,q,r,s in zip(a[1:],b[1:],c[1:],d[1:]))


def relief(x,z):
    # Shallow sockets, gently convex eye, a ridge for the upper lashes,
    # high cheekbones, alar plane and separated lips.
    def bump(cx,cz,rx,rz):
        return exp(-((x-cx)/rx)**2-((z-cz)/rz)**2)
    y = 2.9*bump(42,-22,33,20) - 3.8*bump(43,-26,19,9)
    y -= 1.2*bump(45,-15,23,2.9) + 1.6*bump(49,-48,27,13)
    y -= 8.3*bump(0,-60,7.2,7.4) + 6.2*bump(0,-45,8.5,22)
    y -= 1.55*bump(6,-63,3.9,3.8)
    y -= 1.72*bump(0,-87,19,9) + 1.26*bump(0,-85,13,3.0)
    y -= 1.43*bump(0,-91,13,3.4)
    return y


def sculpt(role):
    vertices, uv, faces = [], [], []
    # Forehead and the rear of the head use the unpainted margin of the atlas.
    n = 144
    heights = [-133,-132,-131,-129,-127,-125] + list(range(-123,9,2)) + list(range(11,120,3)) + [120]
    for j,z in enumerate(heights):
        w,front,back = section(z)
        narrow = max(0.,1-((z+95.)/66.)**2)
        w *= 1. + narrow*{'ember':-.015, 'tide':-.041, 'kestrel':.015}[role]
        for i in range(n):
            ang = 2*pi*i/n
            c = cos(ang)
            x = w*sin(ang)
            y = -(front+back)/2 - (front-back)/2*c
            if c>0:
                y += c*(relief(abs(x),z) - .099*(front-back)*(1-c*c))
            vertices.append((.001*x,.001*y,.001*z))
            uv.append((.5+x/204., min(.992,(z+138)/204.) if c>=-.001 else .99))
            if j:
                a,b = (j-1)*n+i,(j-1)*n+(i+1)%n
                faces.append((a,b,b+n,a+n))
    mesh = bpy.data.meshes.new('Porcelain')
    mesh.from_pydata(vertices,[],faces)
    mesh.materials.append(complexion(role))
    mesh.polygons.foreach_set('use_smooth',[True]*len(faces))
    layer = mesh.uv_layers.new(name='Face')
    layer.data.foreach_set('uv',[d for loop in mesh.loops for d in uv[loop.vertex_index]])
    head = bpy.data.objects.new('Face',mesh)
    bpy.context.collection.objects.link(head)


def accent(code, metal=False):
    key = 'Filigree ' + code
    mat = bpy.data.materials.get(key)
    if not mat:
        mat = bpy.data.materials.new(key)
        mat.diffuse_color = rgb(code)
        mat.use_nodes = True
        shader = mat.node_tree.nodes['Principled BSDF']
        shader.inputs['Base Color'].default_value = mat.diffuse_color
        shader.inputs['Roughness'].default_value = .26 if metal else .62
        shader.inputs['Metallic'].default_value = .56 if metal else 0.
    return mat


def earrings(role,side):
    gold = 'f4bc68' if role!='tide' else 'd2e0ff'
    stone,light = {'ember':('9c1825','ff6361'),'tide':('0a53bd','69e9ff'),
                   'kestrel':('027365','60ffca')}[role]
    verts,faces,indices = [],[],[]
    def lathe(x,y,levels,k,material):
        base = len(verts)
        for j,(z,w,h) in enumerate(levels):
            for i in range(k):
                phase = 2*pi*i/k
                verts.append(((side*x+w*sin(phase))*.001,(y-h*cos(phase))*.001,z*.001))
                if j:
                    a = base+(j-1)*k
                    b,c = a+i,a+(i+1)%k
                    faces.append((b,c,c+k,b+k))
                    indices.append(material if material!=3 else (4 if (i+j*2)%6==0 else 3))

    lathe(92,-5,[(-57,.4,.4),(-52,7,4),(-36,14,8),(-27,12,5),(-24,.5,.5)],16,0)
    lathe(96,-11,[(-49,.1,.1),(-38,5,2),(-29,.1,.1)],12,1)
    lathe(96,-14,[(-59,0,0),(-55,4,4),(-51,0,0)],10,2)
    lathe(96,-14,[(-88,.8,.8),(-56,.8,.8)],7,2)
    for z in (-61,-68):
        lathe(96,-14,[(z-2,.1,.1),(z,2,2),(z+2,.1,.1)],8,2)
    w = 8.4 if role=='tide' else 5.8
    lathe(96,-14,[(-99,0,0),(-88,w,3),(-71,0,0)],8,2)
    lathe(96,-14,[(-96,0,0),(-87,w-1.7,5),(-75,0,0)],8,3)
    mesh = bpy.data.meshes.new('Earring')
    mesh.from_pydata(verts,[],faces)
    for code in ['efb6a6','c47a73',gold,stone,light]:
        mesh.materials.append(accent(code,code==gold))
    mesh.polygons.foreach_set('material_index',indices)
    mesh.polygons.foreach_set('use_smooth',[i<=1 for i in indices])
    bpy.context.collection.objects.link(bpy.data.objects.new('Pendant',mesh))


def build_face(role,frame):
    sculpt(role)
    for side in (-1,1):
        earrings(role,side)
