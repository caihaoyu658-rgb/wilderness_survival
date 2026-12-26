"""Original swept hairstyles and ornaments in head-local mm (+Z up, facing -Y)."""
import math
import bpy
import numpy as np
from mathutils import Vector

PI = math.pi
TAU = 2 * PI
COS = math.cos
SIN = math.sin

# Dark roots through translucent tips, followed by ribbon lining, silk and piping.
SWATCHES = {
    'ember': ('2a0d1a','561520','841f2b','b33944','ff9d97','180f1b','391221','cb6a61'),
    'tide': ('2a315c','606e9f','a4add7','c7d0f3','f4fbff','11193f','0969bd','83f3ff'),
    'kestrel': ('60311f','a3633e','d5965d','f1bf81','ffedbd','17403d','549d8e','a5dfc1')
}
def _material(label, color, metal=0, roughness=.52):
    name = 'Hair / ' + label
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    m = bpy.data.materials.new(name)
    rgb = [int(color[i:i+2], 16) / 255. for i in (0, 2, 4)]
    m.diffuse_color = [((c+.055)/1.055)**2.4 if c > .04045 else c/12.92 for c in rgb] + [1]
    m.metallic, m.roughness = metal, roughness
    m.use_nodes = True
    node = m.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value = m.diffuse_color
    node.inputs['Roughness'].default_value = roughness
    node.inputs['Metallic'].default_value = metal
    node.inputs['Specular IOR Level'].default_value = .25 if not metal else .5
    return m


def _spline(points, count):
    # Catmull-Rom through xyz + half-width control points.
    pts = [Vector(p) for p in points]
    pts = [pts[0]] + pts + [pts[-1]]
    for a,b,c,d in zip(pts,pts[1:],pts[2:],pts[3:]):
        # Refine the high-curvature turn at the crown only. Even a long
        # ponytail needs very few sections along its straight portions.
        steps = count*2 if count>=4 and len(points)>=8 and max(b.z,c.z)>80 else count
        for j in range(steps):
            t = j / steps
            yield b + .5*t*((c-a) + t*((2*a-5*b+4*c-d) + t*(-a+3*b-3*c+d)))
    yield pts[-1]


def _silk(role):
    """Bake longitudinal brush strokes and broken specular bands for Blender and glTF.

    Four rows of one texture give the undercoat, midtones, top locks and fine hairs.
    Both faces share the same UVs, with the seam hidden at the edge of each lock.
    """
    name = role + ' / brushed silk'
    if name in bpy.data.images:
        return bpy.data.images[name]
    width, height = 256, 192
    x = np.linspace(0, 1, width)[None,:]
    t = np.linspace(0, 1, height)[:,None]
    palette = np.array([tuple(bytes.fromhex(c)) for c in SWATCHES[role][:5]]) / 255.
    seed = np.random.default_rng(416)
    img = np.ones((height*4, width, 4), dtype=np.float32)
    def glow(x, w):
        return np.exp(-(x/w)**2)
    for layer in range(4):
        u = x+.018*np.sin(t*7+x*4+layer)*np.sin(x*PI)
        # Superimpose broader shaded folds with fine, irregular streaks that
        # converge into the tip along with the underlying mesh.
        brush = np.zeros_like(u)
        for period, strength in [(3,.19),(5,.14),(9,.10),(18,.09),(43,.06),(61,.04)]:
            brush += strength*np.sin(TAU*period*u+seed.uniform(0,TAU)+t*.9)
        brush += np.interp(u, x[0], seed.normal(0,.13,width))
        slope = .055*np.sin(x*7+layer)+.032*brush
        shine = glow(t-.43-slope,.088)+.48*glow(t-.78+.05*np.sin(x*6),.065)
        fleck = glow(t-.42-slope,.038)*np.clip(.18+brush*1.8,0,1)
        value = ((.95,1.50,1.9,2.39)[layer] + .64*np.sin(PI*x)**.5
                 - 1.04*glow(t,.15) + .36*t**3 - .32*glow(t-.63,.08)
                 + brush*1.11 + shine*.62 + fleck*1.24)
        for j in range(3):
            img[layer*height:(layer+1)*height,:,j] = np.interp(value, np.arange(5), palette[:,j])
    tex = bpy.data.images.new(name, width=width, height=height*4, alpha=False)
    tex.pixels.foreach_set(img.ravel())
    tex.update()
    tex.pack()
    return tex


class _Hair:
    def __init__(self, role, frame):
        self.role = role
        self.verts, self.faces, self.colors, self.uv = [], [], [], []
        self.strand = 0
        moving = 2 <= frame < 8
        phase = (frame-2)*TAU/6
        self.wind = (11 + COS(phase)*6 if moving else (2 if frame==1 else 0) if frame<2
                     else (14, 30, 23, 8)[frame-8])
        self.wave = SIN(phase)*19 if moving else ((0, -3)[frame] if frame<2 else (17, -34, -28, 5)[frame-8])

    def finish(self):
        mesh = bpy.data.meshes.new(self.role + ' / coiffure')
        mesh.from_pydata(self.verts, [], self.faces)
        for i, color in enumerate(SWATCHES[self.role]):
            mat = _material(self.role + str(i), color)
            if i == 2 and not mat.node_tree.nodes.get('Image Texture'):
                tree = mat.node_tree
                tex = tree.nodes.new('ShaderNodeTexImage')
                tex.image = _silk(self.role)
                tex.location = (-325,350)
                shader = tree.nodes.get('Principled BSDF')
                tree.links.new(tex.outputs['Color'], shader.inputs['Base Color'])
                shader.inputs['Specular IOR Level'].default_value = .17
            mesh.materials.append(mat)
        for label, code, metal in [('gilt', 'e6a451', .59), ('glint','fff0b9', .34),
                                   ('enamel', 'b61230', .25), ('silver','cfebff', .45),
                                   ('aqua', '24cefa', .25), ('jade', '116654', .35),
                                   ('bronze','774221',.55), ('sapphire','124095',.34)]:
            mesh.materials.append(_material(label, code, metal, .29))
        mesh.polygons.foreach_set('material_index', self.colors)
        mesh.polygons.foreach_set('use_smooth', [True]*len(self.faces))
        uv = mesh.uv_layers.new(name='Silk')
        loops = np.empty(len(mesh.loops),dtype=np.int32)
        mesh.loops.foreach_get('vertex_index',loops)
        uv.data.foreach_set('uv', np.asarray(self.uv,dtype=np.float32)[loops].ravel())
        mesh.update()
        obj = bpy.data.objects.new(self.role + ' / hair & ornaments', mesh)
        bpy.context.collection.objects.link(obj)
        return obj

    def point(self, v, uv=(0.,0.)):
        self.verts.append(tuple(x*.001 for x in v))
        self.uv.append(uv)

    def ring(self, n, color):
        i = len(self.verts) - 2*n
        for k in range(n):
            a, b = i+k, i+(k+1)%n
            self.faces.append((a,b,b+n,a+n))
            self.colors.append(color)

    def lock(self, path, color=2, *, axis=None, depth=.38, tilt=0, twist=0,
             plain=False, res=4, feather=False):
        """Elliptical sweep. Keep the broad face of curls in the XZ plane even at horizontal turns."""
        if not plain and res>1:
            path = [(x+self.wave*t*t, y+self.wind*3*t*t, z+self.wind*t*t, w)
                    for x,y,z,w in path for t in [max(0, -z/640)]]
        samples = list(_spline(path, res))
        count = len(samples)
        guide = Vector(axis).normalized() if axis else None
        seg = 8 if plain else 12 if max(p[3] for p in path)>9 else 6
        profile = [(COS(k*TAU/seg),SIN(k*TAU/seg)) for k in range(seg)]
        prev = None
        self.strand += 1
        phase = self.strand*2.4
        rim = []
        for i, p in enumerate(samples):
            f = i/(count-1)
            radius = max(.04, p[3])
            tangent = (samples[min(i+1,count-1)] - samples[max(i-1,0)]).to_3d().normalized()
            width = (guide - tangent*guide.dot(tangent) if guide else Vector((-tangent.z,0,tangent.x)))
            if prev is not None:
                if width.dot(prev)<0: width.negate()
                if width.length < .27: width = prev - tangent*tangent.dot(prev)
            if width.length < .01: width = tangent.orthogonal()
            width.normalize()
            prev = width
            norm = tangent.cross(width)
            rot = tilt+f*twist
            a = width*COS(rot) + norm*SIN(rot)
            b = norm*COS(rot) - width*SIN(rot)
            value = (color-1+.02+.96*f**(1+.22*SIN(phase)))/4
            for u,v in profile:
                self.point(p.to_3d()+a*(u*radius)+b*(v*radius*depth),(.5+.5*u,value))
            if feather:
                # A loose lock springs away from each visible contour.
                side = (.68+.55*SIN(f*6+phase))*(1 if SIN(phase)>0 else -1)
                center = p.to_3d()+a*(side*(radius+f*f*7))+b*(radius*.85*depth)
                rim.append((*center,.07+max(0,radius*.095)*SIN(PI*f)**.55))
            if i: self.ring(seg,color if plain else 2)
        self.faces.extend([tuple(range(len(self.verts)-count*seg,len(self.verts)-(count-1)*seg))[::-1],
                           tuple(range(len(self.verts)-seg,len(self.verts)))])
        self.colors.extend([color if plain else 2]*2)
        if rim:
            self.lock(rim,min(color+1,4),depth=.72,res=1)

    def wire(self, coords, r, color):
        self.lock([(*p,r) for p in coords],color,plain=True,res=2,depth=1)

    def stone(self, pos, scale, color, n=12):
        x,y,z = pos
        a,b,c = scale
        for j in range(9):
            h = (j-4)*PI/8
            for i in range(n):
                t = i*TAU/n
                self.point((x+a*COS(t)*COS(h), y+b*SIN(t)*COS(h), z+c*SIN(h)))
            if j: self.ring(n,color)

    def cap(self):
        for v in range(20,-1,-1):
            for i in range(64):
                ang = TAU*i/64
                t = min(1,max(0,(abs((ang+PI)%TAU-PI)-.38)/1.42))
                # Shape a rounded, swept hairline beneath the exposed part.
                part = .12 if self.role=='kestrel' else .08
                hairline = 1.16 - .17*max(0,COS(ang-part)-.88)**2/.12**2
                lat = PI/2 - (hairline + 1.34*t*t*(3-2*t))*v/20
                self.point((109*SIN(ang)*COS(lat), 3-109*COS(ang)*COS(lat), 7+128*SIN(lat)),
                           (.5+.49*COS(ang*8),.29+.18*v/20))
            if v<20: self.ring(64,2)
        # Combed hair under the top layer. These flatten into the sideburns at each ear.
        for sign in (-1,1):
            for i in range(6):
                a = sign*(.92 + .4*i)
                pts=[]
                for z,w in [(1.49,8),(1.04,21),(.51,27),(.01,26),(-.72,15),(-1.03,.1)]:
                    pts.append((110*SIN(a)*COS(z),5-110*COS(a)*COS(z),7+131*SIN(z),w))
                self.lock(pts,2,axis=(COS(a),SIN(a),0),depth=.31,res=3)
            self.lock([(51*sign,-64,98,6),(78*sign,-66,68,21),
                       (87*sign,-59,21,21),(101*sign,-34,-37,11),(90*sign,-19,-76,.1)],
                      2,axis=(.5,.8*sign,0),depth=.6)
            if self.role=='tide':
                for i in range(4):
                    k=sign*(i+.5)
                    self.lock([(k*7,15,127,3),(k*17,75,99,19),(k*23,112-8*i,37,24),
                               (k*27,143-11*i,-57,27),(k*31-18,165-13*i,-128,29),
                               (k*42-95,206-13*i,-259,19),(k*49-150,207-14*i,-337,.1)],
                              2+i%2,axis=(1,-sign*.21*i,0),depth=.57,res=3)
            else:
                for i in range(5):
                    # The nape is combed upward into one or two high ties.
                    dst = -55 if self.role=='ember' else sign*99
                    pts=[]
                    for j,(lat,w) in enumerate([(-1.07,4),(-.8,14),(-.4,21),(.1,23),(.53,21),(.92,13)]):
                        ang=sign*(.12+i*.315) * (1-.055*j)
                        if self.role=='kestrel':
                            ang+=sign*.049*j*j
                        pts.append((115*SIN(ang)*COS(lat),7+118*COS(ang)*COS(lat),
                                    7+131*SIN(lat),w))
                    pts.append((dst,42,108 if self.role=='ember' else 86,.18))
                    self.lock(pts,2+(i%2),axis=(1,-sign*.21*i,0),depth=.42,res=3)
                self.lock([(75*sign,47,47,6),(106*sign,42,-15,11),(91*sign,26,-60,9),
                           (83*sign,21,-93,4),(73*sign,2,-110,.15)],2,depth=.67)
                self.lock([(62*sign,49,-64,4),(61*sign,47,-92,6),
                           (70*sign,31,-109,3),(80*sign,24,-116,.1)],
                          2,depth=.75)

    def bangs(self):
        # Each style parts in two scalloped ridges above the forehead. From
        # there the layers sweep out over the brow, leaving the eyes open.
        tide = self.role=='tide'
        ember = self.role=='ember'
        part = -7 if ember else -14 if tide else 4
        for s in (-1,1):
            for k in range(4):
                y = -72+34*k
                self.lock([(part,y*.6,119+5*k,2),(part+s*37,y,124+7*k-2*k*k,22),
                           (s*(70+5*k),y,95+3*k,22),(s*(93+5*k),y+12,57,21),
                           (s*108,y+36,12,11),(s*107,y+47,-40,.1)],
                          2+(k%2),axis=(.12,s,0),depth=.36,twist=.37*s)
            if not tide:
                for j in range(4):
                    self.lock([(s*(61+8*j),-61+15*j,73-27*j,2),
                               (s*(98+5*j),-49+18*j,48-31*j,18),
                               (s*(91+5*j),32+9*j,55-23*j,20),
                               (s*68,67+6*j,76-8*j,17),(s*34,87,109-8*j,.1)],
                              2 if j else 3,axis=(0,.1,s),depth=.34,tilt=.18)
            # Wisps springing above the crown and temple.
            self.lock([(part,-50,117,1),(part+27*s,-56,141,2),
                       (part+62*s,-47,132,1),(part+89*s,-45,95,.05)],3,depth=.72)
            self.lock([(s*45,-59,116,.4),(s*82,-62,89,2),
                       (s*112,-50,34,1.35),(s*132,-49,22,.1)],3,depth=.75)
        sweep = -145 if tide else -154 if ember else -129
        self.lock([(part,-65,111,3),(-37,-79,111,24),(-76,-77,70,30),
                   (-91,-71,17,23),(-108,-64,-32,14),(sweep,-55,-60,.1)],2,
                  depth=.63,tilt=-.29,feather=True)
        self.lock([(part,-69,113,4),(-39,-86,106,27),(-51,-104,65,28),
                   (-71,-104,22,19),(-103,-92,-9,11),(-139,-86,-16,.1)],3,
                  depth=.47,tilt=-.21,twist=.54,feather=True)
        self.lock([(part,-71,111,1),(-31,-91,104,17),(-40,-110,67,23),
                   (-49,-113,33,16),(-68,-103,6,8),(-96,-94,-7,.1)],2,depth=.42)
        self.lock([(part-4,-83,113,.4),(-43,-99,96,6),(-67,-108,45,8),
                   (-91,-104,3,3),(-131,-93,-16,.1)],3,twist=.64)
        self.lock([(-28,-105,88,.4),(-48,-121,43,4),(-70,-112,9,3),(-106,-99,-13,.1)],3)
        if ember:
            crown = [(part,-61,118,5),(24,-72,120,24),(42,-95,83,28),
                     (53,-104,43,23),(75,-98,9,14),(108,-91,-8,4),(121,-82,-4,.1)]
        elif tide:
            crown = [(part,-58,116,5),(18,-81,111,26),(41,-96,76,28),
                     (63,-101,37,24),(92,-93,4,14),(127,-72,-16,4),(159,-51,-16,.1)]
        else:
            crown = [(part,-53,119,5),(25,-76,118,22),(42,-98,77,23),
                     (61,-107,36,18),(86,-99,4,12),(114,-87,-4,4),(132,-83,5,.1)]
        self.lock([(part,-47,119,5),(51,-62,115,28),(77,-75,76,27),
                   (94,-69,24,23),(101,-64,-11,16),(116,-54,-45,.1)],2,depth=.56,tilt=.32)
        self.lock(crown,3,depth=.52,twist=-.3,feather=True)
        self.lock([(part,-83,109,2),(23,-95,100,12),(38,-109,66,14),
                   (56,-113,33,8),(82,-104,5,4),(110,-95,-8,.1)],2,depth=.52)
        self.lock([(part,-81,113,.1),(20,-95,100,3),(39,-115,66,5),
                   (67,-116,23,3),(94,-103,0,.1)],3,depth=.65)
        self.lock([(part+7,-83,107,1),(26,-104,75,4),(35,-112,49,3),
                   (35,-110,17,.07)],2,depth=.64)
        # A distinct centre curl and fine interleaving points at the part.
        if ember:
            center = [(part,-78,107,4),(-24,-94,98,19),(-28,-111,61,23),
                      (-21,-119,19,16),(-8,-116,-8,9),(8,-110,-24,.1)]
        elif tide:
            center = [(part,-76,110,4),(-22,-98,95,17),(-22,-113,57,23),
                      (-16,-119,18,17),(-5,-114,-10,9),(14,-109,-29,.1)]
        else:
            center = [(part,-77,111,3),(-12,-95,99,19),(-12,-114,58,23),
                      (-7,-119,24,20),(-3,-115,-2,10),(-9,-109,-20,.1)]
        self.lock(center,3,depth=.61,tilt=-.21,twist=.51,feather=True)
        for side in (-1,1):
            self.lock([(part,-76,108,1),(part+6*side,-87,96,6),
                       (part+13*side,-94,83,7),(part+20*side,-99,64,5),
                       (part+24*side,-101,46,.1)],2,depth=.61)
        self.lock([(part,-83,109,1),(part+1,-103,83,11),(part+8,-116,47,11),
                   (part+7,-117,12,6),(part+12,-113,-9,.1)],2,depth=.57,tilt=.12)
        self.lock([(part,-85,109,.1),(part-18,-108,85,4),(part-21,-126,45,5),
                   (part-20,-124,18,3),(part-29,-116,-5,.1)],3,depth=.54)
        self.lock([(part,-92,105,.1),(part-9,-115,74,2),(part-4,-133,29,3),
                   (part+2,-121,2,1),(part+8,-115,-12,.1)],4,depth=.56)
        for s in (-1,1):
            # At the ear, the shorter layers turn back toward the cheek.
            self.lock([(s*66,-69,88,2),(s*87,-72,41,19),(s*87,-72,-3,15),
                       (s*79,-73,-42,10),(s*58,-81,-67,.1)],
                      2,depth=.6,tilt=s*.4,feather=True)
            self.lock([(s*82,-83,37,.5),(s*86,-83,-5,4),(s*78,-88,-42,3),
                       (s*66,-95,-51,.1)],3,depth=.52)
            self.lock([(s*82,-58,54,1),(s*99,-59,-4,12),(s*100,-61,-43,11),
                       (s*110,-55,-72,6),(s*131,-53,-83,.1)],3,tilt=s*.25)
            self.lock([(s*91,-61,21,1),(s*113,-57,-22,3),(s*125,-52,-56,2),
                       (s*121,-49,-75,.1)],3,depth=.68)
            if ember or (tide and s<0):
                # One longer serpentine lock comes in front of the shoulder.
                self.lock([(s*86,-49,26,4),(s*98,-39,-25,17),
                           (s*95,-42,-100,15),(s*101,-81,-155,14),
                           (s*126,-120,-204,15),(s*114,-143,-251,9),
                           (s*95,-152,-286,6),(s*101,-151,-311,.1)],2,depth=.55,
                          tilt=.49*s,twist=-1.06*s,feather=True)
                self.lock([(s*109,-44,-29,2),(s*106,-60,-97,6),(s*94,-88,-153,5),
                           (s*112,-133,-210,4),(s*106,-151,-250,2),(s*87,-155,-273,.1)],3)
            elif not tide:
                self.lock([(s*82,-25,12,4),(s*103,-34,-33,13),(s*107,-49,-79,12),
                           (s*82,-75,-122,8),(s*77,-93,-151,6),
                           (s*94,-106,-163,2),(s*106,-104,-155,.1)],3,
                          depth=.61,twist=1.27*s,feather=True)

    def _tail(self, path, n, spread, flip=1):
        """Sweep a bundle around a curved spine, including full-length locks
        on the back, then release strands individually on the last bend."""
        normals = []
        for j in range(len(path)):
            x,y,z,w = path[max(0,j-1)]
            xx,yy,zz,_ = path[min(len(path)-1,j+1)]
            normal = Vector((z-zz,0,xx-x)).normalized()
            normals.append(normal)
        for i in range(n):
            theta = TAU*(i+.2)/n
            points = []
            for j,((x,y,z,w),normal) in enumerate(zip(path,normals)):
                t = j/(len(path)-1)
                bend = theta + flip*(.25*SIN(t*7)+1.52*t)
                fall = t**4*spread
                dx = (.74*w+fall)*COS(bend)
                points.append((x + normal.x*dx + fall*.61*SIN(theta*3),
                               y + (.54*w+.3*fall)*SIN(bend),
                               z + normal.z*dx + fall*COS(theta*2),
                               .06 if j==len(path)-1 else w*(.48+.11*SIN(3*i+1))))
            self.lock(points, 2+(i%2), depth=.64, tilt=flip*COS(theta)*.76,
                      twist=flip*(.5+SIN(theta)*.8),feather=(i%2==0),res=4)
        self.lock(path,1,depth=.72,twist=.27)
        for i in range(4):
            points = []
            for j,((x,y,z,w),normal) in enumerate(zip(path,normals)):
                t = j/(len(path)-1)
                dx = (1.14+.31*SIN(t*12+i*4))*w*(-1)**i
                points.append((x+normal.x*dx+spread*SIN(t*7+i)*t*t,
                               y+w*.61*SIN(i+t*8),
                               z+normal.z*dx+spread*COS(i+t*7)*t*t,
                               .06 if j==len(path)-1 else (.36+.029*w) * (1 if i<2 else .45)))
            self.lock(points,3 if i<2 else 4,depth=.73,res=6)

    def _ribbon(self, path, edge=7):
        self.lock(path,6,plain=True,depth=.19,tilt=.12,twist=-.53)
        self.lock([(x-w*.65,y-w*.3,z,max(.08,w*.052)) for x,y,z,w in path],edge,plain=True,depth=.72)

    def _jewel(self, x,y,z,w,h,metal,crystal):
        # Pointed kite cut in a fine metal setting.
        self.lock([(x,y,z+h,.1),(x,y,z+h*.18,w),(x,y,z-h,.1)],metal,plain=True,depth=.77,res=1)
        self.lock([(x,y-.34*w,z+h*.82,.1),(x,y-.48*w,z+h*.18,w*.8),
                   (x,y-.38*w,z-h*.79,.1)],crystal,plain=True,depth=.73,res=1)
        self.wire([(x-.36*w,y-w,z+h*.23),(x-.18*w,y-w*.99,z+h*.46)],w*.092,9 if metal==8 else 11)

    def _pendant(self, pos, metal, crystal):
        x,y,z = pos
        for i in range(2):
            xx = x+i*13
            self.wire([(x,y,z),(xx+2,y-2,z-19),(xx,y-3,z-42+i*19)],1.08,metal)
            for j in range(3-i):
                self.stone((xx,y-3,z-12-13*j),(2.67,2.67,2.67),metal,8)
            self._jewel(xx,y-4,z-51+i*18,6-i,13-i*3,metal,crystal)

    def ember(self):
        self._tail([(-47,64,107,25),(-103,76,157,52),(-170,83,124,66),
                    (-221,95,-7,83),(-312,128,-137,99),(-471,148,-234,97),
                    (-567,134,-365,78),(-519,94,-487,57),(-492,68,-605,38),
                    (-600,47,-705,.1)],8,82)
        # Independent S-curves cross in front of the main fall.
        self.lock([(-54,54,128,2),(-123,32,158,23),(-189,29,94,29),
                   (-248,18,-28,24),(-314,11,-71,19),(-410,-5,-47,14),
                   (-453,-15,-64,8),(-475,-5,-111,3),(-457,-1,-148,.1)],
                  3,depth=.78,twist=1.85,feather=True)
        self.lock([(-76,54,141,.5),(-146,46,182,6),(-207,36,153,4),
                   (-251,30,78,2),(-305,33,53,.1)],3,depth=.8,res=9)
        self.lock([(-163,92,119,2),(-231,56,35,7),(-332,30,5,9),
                   (-387,7,-50,5),(-383,14,-102,.1)],3,depth=.73,res=6)
        self.lock([(-145,103,108,4),(-162,99,-18,40),(-206,92,-179,47),
                   (-288,78,-289,29),(-362,61,-275,17),(-373,42,-238,8),
                   (-348,34,-198,.1)],2,tilt=-.8,twist=1.3,depth=.72,feather=True)
        self.lock([(-205,132,-64,2),(-250,90,-145,13),(-306,46,-185,11),
                   (-338,18,-255,9),(-303,17,-321,6),(-249,19,-322,.1)],3,twist=.87)
        self.lock([(-320,128,-145,1),(-478,91,-225,23),(-550,47,-330,21),
                   (-522,42,-397,18),(-417,43,-465,15),(-403,67,-511,6),
                   (-435,72,-551,.1)],3,twist=1.5,feather=True)
        self.lock([(-463,141,-263,2),(-572,101,-322,12),(-625,70,-420,9),
                   (-590,29,-490,6),(-523,21,-481,.1)],3,depth=.76)
        self.lock([(-542,137,-338,3),(-469,109,-436,17),(-417,105,-511,16),
                   (-421,73,-561,8),(-489,43,-581,.1)],2,twist=-.7)
        self.lock([(-490,64,-551,2),(-487,30,-624,7),(-562,1,-689,6),
                   (-574,-12,-735,3),(-541,-15,-756,.1)],3,depth=.64)
        self.lock([(-466,73,-272,1),(-583,23,-331,12),(-626,5,-404,17),
                   (-614,-3,-479,18),(-549,7,-535,12),(-483,19,-596,7),
                   (-470,29,-642,4),(-507,26,-665,.1)],3,twist=1.45,feather=True)
        self.lock([(-545,93,-382,2),(-615,51,-493,11),(-620,8,-584,13),
                   (-580,-23,-658,10),(-591,-41,-706,5),(-639,-27,-736,.1)],2,
                  depth=.62,twist=1.54,feather=True)
        self.lock([(-512,87,-284,.2),(-638,43,-308,4),(-699,28,-362,2.4),
                   (-674,8,-424,2),(-611,-8,-444,.1)],3,res=7)
        self.lock([(-204,42,47,2),(-339,11,14,7),(-484,7,-35,6),
                   (-505,0,-115,7),(-466,7,-180,4),(-414,22,-203,.1)],3,depth=.57,res=6)
        # A black-red satin bow tied at the crown.
        self.stone((-58,20,121),(30,39,24),5)
        for i in range(2):
            self.lock([(-58,8,114,7),(-96,-4,132-i*20,16),(-133,3,118-i*27,22),
                       (-119,18,103-i*23,17),(-68,29,109,6)],6 if i==0 else 5,
                      plain=True,depth=.41,tilt=.54)
            self.wire([(-63,-1,121),(-103,-16,136-i*21),(-128,-8,126-i*29),(-134,-7,118-i*29)],1.18,7)
        self._ribbon([(-63,1,116,8),(-110,-5,105,10),(-143,-4,62,15),
                      (-174,2,23,19),(-190,2,15,.1)],7)
        self._ribbon([(-60,5,109,7),(-133,7,58,12),(-149,14,-17,15),
                      (-181,5,-82,17),(-206,-1,-89,.3)],5)
        # Upward facing crescent. Two tapered bright lips border an inset
        # enamel channel and a small set of granules along the lower rim.
        for rad,depth,wid,mat in [(33,0,9,8),(33,-4.2,5.2,14),(40,-4.9,1.7,9),
                                  (28,-5,1.9,9),(33,-5.7,2.8,8)]:
            rim=[]
            for j in range(25):
                a = .93*PI + j*1.31*PI/24
                x,y,z = 87+COS(a)*rad,-123+COS(a)*10+depth,67+SIN(a)*rad
                w = .08+wid*SIN(PI*j/24)
                for k in range(8):
                    u,v = COS(k*TAU/8),SIN(k*TAU/8)
                    self.point((x+COS(a)*w*u, y-w*.58*v, z+SIN(a)*w*u))
                if j: self.ring(8,mat)
                if mat==14 and 6<=j<=18:
                    rim.append((x,y-4,z))
            for xyz in rim: self.stone(xyz,(1.36,1,1.36),9,6)
        # A comb behind the crescent connects it to the fringe in profile.
        self.lock([(72,-89,31,4),(80,-101,37,8),(87,-122,36,5)],14,plain=True,depth=.6)
        self.wire([(94,-123,32),(102,-113,27),(103,-111,16)],1.54,8)
        self._jewel(103,-113,9,11,19,8,10)
        self._pendant((108,-112,-4),8,10)
        self.wire([(96,-119,35),(112,-110,18),(129,-91,-6),(133,-81,-36),(133,-83,-59)],1.3,8)
        self._jewel(133,-83,-69,5,12,8,10)
        for i in range(4):
            self.stone((132,-84,-17-12*i),(2.1,2.1,2.1),8,8)

    def tide(self):
        self._tail([(-22,64,85,45),(-64,109,-32,77),(-127,151,-174,107),
                    (-263,184,-252,130),(-441,164,-330,101),(-518,116,-451,76),
                    (-443,84,-554,53),(-339,62,-577,.1)],9,71)
        self._tail([(47,70,88,42),(68,112,-40,70),(73,172,-169,77),
                    (-26,222,-306,110),(-195,220,-417,109),(-253,185,-515,83),
                    (-216,164,-586,51),(-157,137,-598,.1)],8,46,-1)
        # The back sheet is combed outward in two layers to keep its volume
        # and show individual curls from behind, even where the tails split.
        self.lock([(4,36,116,7),(-14,104,35,59),(-52,187,-77,74),
                   (-137,232,-202,82),(-261,243,-323,69),(-320,213,-468,51),
                   (-285,167,-567,24),(-216,119,-593,.1)],2,depth=.48,feather=True)
        self.lock([(-81,10,55,3),(-112,36,-40,33),(-143,47,-138,41),
                   (-228,62,-238,42),(-340,69,-324,34),(-416,61,-447,31),
                   (-395,14,-527,17),(-332,9,-558,.1)],3,depth=.52,twist=1.6,feather=True)
        self.lock([(83,17,67,3),(105,40,-45,27),(120,65,-132,35),
                   (161,88,-215,39),(157,115,-278,28),(86,156,-362,16),
                   (19,195,-383,.1)],3,depth=.74,twist=.83,feather=True)
        self.lock([(93,14,-18,2),(138,48,-90,12),(196,71,-164,9),
                   (211,83,-225,6),(176,77,-263,2),(138,53,-271,.1)],3)
        self.lock([(82,50,4,2),(134,56,-109,8),(185,78,-155,9),
                   (233,70,-221,6),(216,43,-292,3),(174,13,-302,.1)],3,depth=.83)
        self.lock([(-75,21,25,2),(-122,8,-42,21),(-184,4,-96,12),
                   (-201,3,-142,8),(-188,5,-197,5),(-156,5,-218,.1)],3,twist=1.2)
        self.lock([(-108,54,-70,.2),(-208,52,-126,3),(-346,66,-162,3),
                   (-395,71,-224,1.7),(-360,54,-288,.1)],4)
        self.lock([(-129,126,-162,1),(-211,76,-202,19),(-327,64,-237,19),
                   (-418,31,-304,15),(-437,24,-384,6),(-423,14,-418,.1)],3,twist=1.1)
        self.lock([(-310,132,-269,.2),(-439,69,-337,6),(-546,26,-372,5),
                   (-615,3,-451,3),(-596,-3,-505,2),(-541,-6,-526,.1)],3,depth=.87)
        self.lock([(-284,152,-248,3),(-399,105,-332,31),(-461,66,-413,29),
                   (-438,36,-493,19),(-367,12,-529,12),(-334,-4,-522,.1)],
                  3,depth=.69,twist=-1.2,feather=True)
        self.lock([(-416,96,-302,1),(-547,54,-371,23),(-582,36,-481,18),
                   (-551,29,-562,11),(-479,13,-604,7),(-408,1,-585,.1)],
                  3,depth=.74,twist=1.7,feather=True)
        self.lock([(-380,131,-271,1),(-537,104,-316,8),(-634,46,-355,11),
                   (-661,24,-419,7),(-636,4,-469,4),(-590,-5,-471,.1)],
                  3,depth=.58,res=6)
        self.lock([(-531,77,-345,1),(-591,55,-439,8),(-581,10,-552,7),
                   (-511,-11,-609,6),(-421,-26,-639,4),(-374,-26,-623,.1)],
                  3,depth=.79,res=6)
        # Openwork silver butterfly with indigo scallops, azure cells and
        # luminous teardrops. The wing nearest the ear trails two fine chains.
        for dx,dz,w in [(47,81,22),(-45,54,14),(-40,14,12),(57,-23,18)]:
            length = math.hypot(dx,dz)
            axis = (-dz/length,0,dx/length)
            for layer,color in enumerate([11,5,15,6,12]):
                d = (1,.96,.91,.84,.67)[layer]
                x,y,z=99,-111-3*layer,49
                wing=[]
                for t,weight in [(0,.1),(.39,.8),(.62,1),(.85,.63),(1,.02)]:
                    wing.append((x+dx*t*d, y+dx*t*.28, z+dz*t*d, w*weight*(1-.125*layer)))
                self.lock(wing,color,axis=axis,plain=True,depth=.14,res=3)
            for side in (-1,1):
                pts=[]
                for t in [0,.33,.56,.76]:
                    pts.append((99+dx*t+side*w*axis[0]*SIN(t*PI)*.62,
                                -127+dx*t*.28,49+dz*t+side*w*axis[2]*SIN(t*PI)*.62))
                self.wire(pts,.87,5)
                self.stone(pts[-1],(1.6,1,1.6),11,6)
            self.wire([(99,-128,49),(99+dx*.72,-127+dx*.20,49+dz*.72)],.71,11)
            if length>48:
                for side in (-1,1):
                    x = 99+dx*.4+axis[0]*w*side*.3
                    z = 49+dz*.4+axis[2]*w*side*.3
                    self.stone((x,-127+dx*.11,z),(1.7,1.3,1.7),11,6)
        self.lock([(84,-76,43,6),(91,-101,49,8),(99,-122,50,4)],5,plain=True,depth=.85)
        self._jewel(99,-130,50,6,16,11,12)
        for i in range(2):
            points=[(99,-114,45),(105,-101,-6-12*i),(121,-76,-20-12*i),(143,-95,31-4*i)]
            self.wire(points,1.1,11)
            for p in points[1:-1]: self.stone(p,(2.7,2.7,2.7),11,8)
        self.wire([(141,-96,32),(157,-64,13),(166,-51,-26),
                   (170,-49,-61),(166,-47,-107)],1.35,11)
        for i in range(8):
            self.stone((min(169,156+i*4),-64+min(i*4,15),10-i*15),(2,2,2),11,8)
        self._jewel(167,-53,-39,7,16,11,15)
        self._jewel(166,-51,-104,7,17,11,6)
        self._jewel(123,-80,-54,8,18,11,6)
        self.wire([(123,-78,-22),(122,-81,-36)],1.45,11)

    def _bell(self, s):
        # Revolve the inside as well as the outside, with a lip and clapper.
        def bell(x,y,z):
            return (146*s+x*.94-z*.34*s,-86+y*.98+z*.19,-39+z*.92+x*.34*s-y*.18)
        profile=[(1,10,14),(11,9,14),(21,-23,14),(25,-24,8),(27,-23,9),
                 (27,-20,8),(24,-18,14),(21,-14,8),(20,-11,9),(18,-9,8),
                 (15,8,8),(13,14,8),(9,18,8),(4,19,9),(1,19,8)]
        for j,(r,h,c) in enumerate(profile):
            for i in range(20):
                a = TAU*i/20
                self.point(bell(r*COS(a),r*SIN(a),h))
            if j: self.ring(20,c)
        self.wire([bell(0,0,-8),bell(0,0,-29)],2,14)
        self.stone(bell(0,0,-30),(5,5,6),8,10)
        self.wire([bell(0,0,17),bell(-4,0,24),bell(0,0,28),bell(4,0,24),bell(0,0,17)],1.7,8)
        self.wire([bell(-8,-11,9),bell(-9,-13,3),bell(-10,-14,-7)],1.8,9)
        for i in range(5):
            a = TAU*i/5
            self.stone(bell(5*COS(a),-16,5*SIN(a)),(1.4,1,2.3),14,6)

    def kestrel(self):
        self._tail([(-96,24,78,27),(-157,43,96,52),(-202,56,18,62),
                    (-226,71,-111,68),(-324,110,-225,72),(-479,90,-320,63),
                    (-565,60,-422,48),(-556,28,-525,33),(-476,8,-586,28),
                    (-479,-13,-631,15),(-528,-23,-638,.1)],7,25,-1)
        self._tail([(96,24,78,27),(155,41,88,52),(206,63,11,66),
                    (194,98,-81,65),(227,112,-196,70),(354,86,-282,65),
                    (421,46,-350,44),(397,19,-421,28),(331,12,-442,.1)],7,36)
        self.lock([(-136,12,108,4),(-197,17,59,15),(-247,7,-41,13),
                   (-285,-2,-117,11),(-275,-11,-171,7),(-247,-24,-201,.1)],
                  3,depth=.72,twist=1.14,feather=True)
        self.lock([(-196,79,-42,4),(-213,66,-157,40),(-315,80,-266,45),
                   (-388,54,-343,53),(-402,33,-420,32),(-332,8,-491,31),
                   (-323,-18,-539,20),(-358,-41,-561,13),(-399,-53,-542,.1)],
                  3,depth=.75,twist=-1.23,feather=True)
        self.lock([(-242,58,-161,3),(-370,26,-277,19),(-438,6,-354,16),
                   (-444,-11,-411,12),(-387,-28,-472,10),(-274,-33,-527,7),
                   (-250,-34,-572,4),(-277,-26,-600,.1)],3,twist=1.45,feather=True)
        self.lock([(-295,81,-216,.1),(-416,10,-265,10),(-545,8,-314,11),
                   (-624,-3,-422,8),(-614,-11,-487,4),(-551,-16,-511,.1)],3,twist=.68)
        self.lock([(-355,40,-246,.1),(-481,23,-279,4),(-572,7,-331,3),
                   (-606,-15,-434,2),(-580,-18,-462,.1)],4)
        self.lock([(-401,51,-355,.1),(-532,7,-380,10),(-632,-19,-428,7),
                   (-665,-18,-481,4),(-645,-23,-523,1),(-617,-21,-530,.1)],3,twist=.74)
        self.lock([(143,27,91,3),(197,6,44,27),(204,-2,-46,24),(159,-3,-108,18),
                   (134,-22,-163,13),(156,-37,-192,.1)],3,depth=.76,twist=1.35,feather=True)
        self.lock([(164,61,20,1),(194,64,-123,31),(274,56,-224,35),
                   (389,42,-282,32),(476,21,-374,19),(469,1,-440,17),
                   (403,-16,-489,12),(363,-22,-483,7),(352,-26,-456,.1)],
                  3,twist=1.08,depth=.65,feather=True)
        self.lock([(173,57,85,.1),(209,39,64,4),(234,31,-24,4),(272,21,-98,3),
                   (283,8,-151,2),(255,-2,-199,.1)],4)
        self.lock([(198,71,-100,1),(310,36,-152,7),(337,32,-202,6),
                   (325,11,-256,3),(278,-2,-285,.1)],3)
        self.lock([(185,62,-141,.1),(243,24,-190,8),(334,18,-219,8),
                   (382,2,-266,4),(363,-9,-330,.1)],3,depth=.77)
        self.lock([(205,83,-41,2),(193,45,-150,28),(227,33,-248,31),
                   (281,28,-327,29),(278,17,-401,21),(251,13,-441,15),
                   (205,1,-444,9),(180,-3,-416,.1)],3,depth=.61,twist=1.42,feather=True)
        self.lock([(172,91,-108,1),(248,33,-235,17),(354,19,-327,16),
                   (355,12,-383,11),(309,-4,-455,8),(328,-20,-497,4),
                   (356,-16,-501,.1)],2,twist=.54,res=6)
        self.lock([(185,71,-103,1),(244,41,-169,9),(375,11,-230,11),
                   (471,6,-266,9),(509,-3,-333,7),(475,-4,-407,3),
                   (419,-12,-440,.1)],3,twist=.64,res=6)
        self.lock([(208,49,5,1),(287,35,-63,6),(318,24,-148,7),
                   (367,10,-215,6),(436,2,-265,4),(465,-3,-322,.1)],3,twist=.67)
        for s in (-1,1):
            # Folded mint silk leaves, with smaller gilt leaves and a gem clasp.
            for dx,dz,w in [(31,78,23),(-4,57,16),(67,-12,21),(37,-37,14)]:
                axis=(-dz*s,0,dx)
                for j,c in enumerate([5,6]):
                    y = -41-10*j
                    self.lock([(s*98,y,64,3),(s*(98+dx*.45),y-6,64+dz*.45,w*.9),
                               (s*(98+dx*.67),y-3,64+dz*.67,w),
                               (s*(98+dx),y+3,64+dz,.17)],c,
                              plain=True,depth=.53,axis=axis,twist=.62*s)
                self.lock([(s*98,-61,64,.3),(s*(98+dx*.39),-67,64+dz*.39,4),
                           (s*(98+dx*.73),-63,64+dz*.73,2),(s*(98+dx),-48,64+dz,.1)],
                          7,plain=True,depth=.45,axis=axis)
            self.wire([(s*74,-92,111),(s*94,-98,74),(s*114,-95,42)],1.64,8)
            for j in range(5):
                x,z=96+(j-2)*7,72-(j-2)*11
                dx,dz=(13,22) if j%2 else (-16,14)
                self.lock([(s*x,-99,z,1),(s*(x+dx*.51),-101,z+dz*.51,6),
                           (s*(x+dx),-91,z+dz,.1)],8,plain=True,depth=.68,axis=(-dz*s,0,dx))
                self.wire([(s*x,-103,z),(s*(x+dx*.5),-106,z+dz*.51),(s*(x+dx),-93,z+dz)],1,9)
            self.lock([(s*99,-56,68,6),(s*98,-81,69,9),(s*96,-101,70,6)],8,plain=True,depth=.75)
            self._jewel(s*96,-108,70,9,14,8,13)
            self.wire([(s*96,-100,68),(s*106,-96,52),(s*122,-91,38),(s*126,-90,15),
                       (s*137,-84,-17)],1.9,8)
            self._jewel(s*124,-93,23,6,10,8,14)
            self._bell(s)


def build_hair(role, frame=0):
    hair = _Hair(role, frame)
    hair.cap()
    hair.bangs()
    {'ember':hair.ember, 'tide':hair.tide, 'kestrel':hair.kestrel}[role]()
    return hair.finish()
