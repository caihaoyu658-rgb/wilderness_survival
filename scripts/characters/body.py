"""Costume meshes and poses for the three sword fighters. Metres, Z up, facing -Y."""
from math import sin, cos, pi, exp
import bpy
from mathutils import Vector as V, Euler, Quaternion

TAU = 2 * pi
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))

# Satin, satin shadow, lining, contrasting fabric, enamel, metal, crystal, leggings
LOOKS = {
    'ember':   ('a52332','70142a','4e1424','251b26','e85552','ffc77f','e52435','492e3d'),
    'tide':    ('3858b3','192754','728bd5','edf0ff','91e8ff','d6e6ff','22b1ff','3d3959'),
    'kestrel': ('227164','133f3c','4a9b88','fff6e9','b3f5bb','ffc973','11c198','382b34'),
}
DARK, BLACK, PEARL, SKIN = '191928','100f1e','fff8e9','ffdccb'
SHEER = {'9acaff':.54, 'b7d7ff':.54, 'd3ddff':.68, '7ab9ae':.86}
BLADE, EDGE, GEM = '769beb','d8fcff','4bcaff'


def material(color, metal=False):
    key = 'Sword.' + color + ('.Metal' if metal else '')
    if key in bpy.data.materials:
        return bpy.data.materials[key]
    mat = bpy.data.materials.new(key)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    tint = tuple((int(color[i:i+2], 16) / 255) ** 2.2 for i in (0, 2, 4)) + (1,)
    shader.inputs['Base Color'].default_value = tint
    shader.inputs['Roughness'].default_value = .30 if metal else .60
    shader.inputs['Specular IOR Level'].default_value = .41 if metal else .18
    if color in (GEM,EDGE,'22b1ff','e52435','11c198',SKIN):
        shader.inputs['Emission Color'].default_value = tint
        shader.inputs['Emission Strength'].default_value = .34 if color==SKIN else .40
    shader.inputs['Metallic'].default_value = .43 if metal else .02
    if color in SHEER:
        shader.inputs['Alpha'].default_value = SHEER[color]
        mat.surface_render_method = 'BLENDED'
        mat.use_transparency_overlap = False
    mat.diffuse_color = tint
    return mat


class Parts:
    """Batch the surfaces of one moving body part into a single mesh."""
    def __init__(self, name):
        self.name = name
        self.verts, self.faces, self.colors, self.soft = [], [], [], []

    def face(self, poly, color, soft=False):
        self.faces.append(poly)
        self.colors.append(color)
        self.soft.append(soft)

    def join(self, rings, color, loop=True, caps=False, soft=True):
        n = len(rings[0])
        base = len(self.verts)
        for r in rings:
            self.verts.extend(r)
        if caps:
            self.face(tuple(reversed(range(base,base+n))), color)
        prev = base
        for _ in rings[1:]:
            for i in range(n if loop else n - 1):
                a, b = prev+i, prev+(i+1)%n
                self.face((a,b,b+n,a+n), color, soft)
            prev += n
        if caps:
            self.face(tuple(range(prev,prev+n)),color)

    def finish(self, metal):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.verts, [], self.faces)
        colors = dict.fromkeys(self.colors)
        for i, c in enumerate(colors):
            colors[c] = i
            data.materials.append(material(c, c in (metal, EDGE, BLADE, 'ffc45e')))
        data.polygons.foreach_set('material_index',[colors[c] for c in self.colors])
        data.polygons.foreach_set('use_smooth',self.soft)
        data.update()
        obj = bpy.data.objects.new(self.name, data)
        bpy.context.collection.objects.link(obj)
        return obj

    def bead(self, p, r, color, n=10, sharp=False, axes=None):
        if isinstance(r,(float,int)):
            r = (r,r,r)
        u,v,w = axes or (X,Y,Z)
        lat = 3 if sharp else 6
        rings = []
        for j in range(lat+1):
            a = (j/lat-.5)*(pi-.02)
            c = p + w*(r[2]*sin(a))
            rings.append([c + u*(r[0]*cos(a)*cos(TAU*i/n)) + v*(r[1]*cos(a)*sin(TAU*i/n)) for i in range(n)])
        self.join(rings,color,caps=True,soft=not sharp)

    def loft(self, p, axes, profile, color, n=20, soft=True):
        """Profile bottom to top: z, radius x, radius y, optional y and x offsets."""
        u, v, w = axes
        rings = []
        for h, a, b, *offset in profile:
            y, x = (offset + [0,0])[:2]
            c = p + u*x + v*y + w*h
            rings.append([c + u*(a*sin(TAU*i/n)) - v*(b*cos(TAU*i/n)) for i in range(n)])
        self.join(rings,color,caps=True,soft=soft)

    def tube(self, points, r, color, n=6):
        prev = None
        rings = []
        for i, p in enumerate(points):
            normal = (points[min(len(points)-1,i+1)]-points[max(0,i-1)]).normalized()
            if prev is None:
                prev = X if abs(normal.x) < .9 else Y
            v = normal.cross(prev).normalized()
            u = v.cross(normal)
            prev = u
            radius = r[i] if isinstance(r, (tuple,list)) else r
            rings.append([p + (u*cos(TAU*j/n)+v*sin(TAU*j/n))*radius for j in range(n)])
        self.join(rings,color,caps=True)

    def strip(self, rows, color, trim, thickness=.002):
        # Hem on both sides. Fabric is modelled as a single, two-sided surface.
        self.join(rows, color,loop=False)
        if trim:
            for j in (0,-1):
                self.tube([row[j] for row in rows],thickness,trim,5)


def align(direction):
    w = direction.normalized()
    v = w.cross(X if abs(w.x) < .82 else Y).normalized()
    return v.cross(w), v, w


def high_boot(leg,role,s,ankle,knee,high_axes,low_axes,shoe):
    silk,shade,lining,contrast,light,gold,crystal,tights=LOOKS[role]
    red,blue=role=='ember',role=='tide'
    boot = '241c29' if red else 'dae2f7' if blue else '312329'
    welt = '453039' if red else shade if blue else '483239'
    shin=(ankle-knee).length
    a,b,c=low_axes
    cuff=shin-.03 if red else shin*.69 if blue else shin*.463
    profile=[(-.042,.036,.042),(.005,.035,.04),(.036,.033,.036),(.054,.036,.042),(.064,.034,.037)]
    if not red and not blue:
        profile+=[(.115,.037,.042),(cuff,.048,.054)]
    else:
        profile+=[(.107,.038,.042),(.175,.046,.053),(.241,.051,.059),(cuff,.049,.054)]
    leg.loft(ankle,low_axes,profile,boot,24)
    # Painted front seam and winged ankle reinforcement.
    for side in (-1,1):
        p=[ankle+c*z+a*(side*rx*.45)-b*(ry*.91) for z,rx,ry in profile]
        leg.tube(p,.00155,welt)
        leg.tube([ankle-b*.046-Z*.018,ankle-b*.037+a*(side*.026)+Z*.013,
                  ankle+a*(side*.038)+Z*.055],.002,gold)
    if red:
        leg.loft(knee,high_axes,[(-.055,.051,.054),(-.01,.055,.06),(.046,.057,.065),(.081,.06,.068)],boot,24)
        a,b,c=high_axes
        root=knee
        cuff=.078
        rx,ry=.061,.069
    else:
        root=ankle
        rx,ry=.051,.058
    def lip(t,h):
        return root+c*(cuff+h-.025*max(0,cos(t))**3)+a*rx*sin(t)-b*ry*cos(t)
    for y in (-.047,-.026):
        leg.join([[lip(i*TAU/28,f) for i in range(28)] for f in (y,.023)],welt if blue else boot)
    for z in (-.028,.023):
        leg.tube([lip(i*TAU/28,z) for i in range(29)],.0025,gold)
    p=lip(0,-.007)
    for side in (-1,1):
        leg.tube([p+c*.024,p+c*.004+a*.024*side,p+a*.042*side-c*.022+b*.014,
                  lip(side*1.5,-.014)],.003,gold)
    for pt,r in [(p,.016),(ankle-b*.040+c*.041,.011)]:
        leg.bead(pt,(r,.007,r*1.68),gold,4,True,(a,b,c))
        leg.bead(pt-b*.006,(r*.68,.005,r*1.12),crystal,4,True,(a,b,c))
    if not blue and not red:
        a,b,c=low_axes
        leg.loft(ankle,low_axes,[(.073,.041,.046),(.099,.042,.046)],'261b1d')
        q=ankle-a*.024-b*.038+c*.086
        leg.tube([q+a*x+c*z for x,z in [(-.013,.016),(.013,.016),(.013,-.016),(-.013,-.016),(-.013,.016)]],.002,gold)
    # Pointed toe box, vaulted arch and narrow heel.
    x,y,z=shoe
    arch=[(-.052,.012,.087,.122),(-.04,.032,.083,.137),(-.02,.037,.080,.158),
          (0,.038,.075,.165),(.034,.036,.051,.158),(.054,.037,.024,.125),
          (.078,.042,.008,.093),(.105,.046,.006,.071),(.128,.043,.006,.060),
          (.146,.037,.006,.052),(.167,.023,.007,.037),(.184,.003,.011,.023)]
    foot=ankle-z*.134
    def sole(i,t):
        q,r,bot,up=arch[i]
        return foot-y*q+x*r*sin(t)+z*(bot+(up-bot)*(.5-.5*cos(t)))
    leg.join([[sole(i,j*TAU/20) for j in range(20)] for i in range(len(arch))],boot,caps=True)
    for side in (-1,1):
        leg.tube([sole(i,side*.70)-z*.005 for i in range(len(arch))],.0038,'181319')
        leg.tube([sole(i,side*.78) for i in range(len(arch))],.00165,gold)
        leg.tube([sole(9,pi),sole(8,pi+side*.46),sole(8,pi+side*1.16),sole(7,pi+side*2.2)],.0019,gold)
    leg.loft(foot,shoe,[(.001,.008,.008,.034),(.009,.008,.009,.034),(.056,.009,.011,.031),
                        (.079,.017,.022,.023),(.092,.033,.036,.011)],welt,14)
    leg.loft(foot,shoe,[(.003,.0082,.009,.034),(.009,.0082,.01,.034)],gold,10)


def build_body(role, frame):
    from couture import costume, patch
    from embroidery import build_sword, draw_trim
    silk, shade, lining, contrast, light, gold, crystal, tights = LOOKS[role]
    red, blue, green = role == 'ember', role == 'tide', role == 'kestrel'
    run = 2 <= frame < 8
    attack = frame >= 8
    idle=not(run or attack)
    k=max(0,frame-8)
    time=(frame-2)*TAU/6 if run else frame*pi
    breath=.006 if frame==1 else 0.
    bob=-.042+.027*cos(time*2) if run else [-.052,-.081,-.055,-.016][k] if attack else 0.
    hip=V((.036 if not run else 0,0,.978+bob))
    turn=.75 if run else [.07,1.,1.5,.62][k] if attack else .61
    heading=Quaternion(Z,turn)
    pitch=.26 if run else [.07,.21,.27,.12][k] if attack else -.051
    twist=-.17*cos(time) if run else [-.52,-.32,.48,.12][k] if attack else .073
    lean=.057 if idle else .04*sin(time)
    body=Euler((pitch,lean,turn+twist)).to_quaternion()
    axes=u,v,w=(body@X,body@Y,body@Z)
    def at(x,y,h):
        p=hip+u*x+v*y+w*(h-.978)
        if idle:
            p.x-=.080*((h-.978)/.67)**2
            p.y-=.082*max(0,h-1.383)/.272
        return p
    def place(x,y,z):
        return hip+heading@V((x,y,z-.978))

    knees=[]
    for s in (-1,1):
        leg=Parts('Leg.'+str(s))
        upper=place(.076*s,.0,.978)
        if run:
            a=.83*cos(time)*s+.25
            b=.66+.61*max(-sin(time)*s,0)-.39*max(sin(time)*s,0)
            knee=upper+heading@V((s*.026,-.423*sin(a),-.423*cos(a)))
            ankle=knee+heading@V((s*.013,-.425*sin(a-b),-.425*cos(a-b)))
            foot_angle=-.30+.55*min(0,s*cos(time))
        elif attack:
            ankle=place(s*.191,-s*.148,.134-bob)
            knee=(ankle+upper)/2+heading@V((s*.009,-.074,0))
            foot_angle=0
        else:
            ankle=V((.098,-.205,.134)) if s<0 else V((-.205 if green else -.164,.249,.134))
            knee=V((.044,-.196,.582)) if s<0 else V((.015,.102,.552))
            foot_angle=0
        knees.append(heading.inverted()@(knee-upper))
        low=align(knee-ankle)
        high=align(upper-knee)
        shin=(ankle-knee).length
        thigh=(upper-knee).length
        # A single continuous stocking avoids a visible seam over the kneecap.
        sections=[]
        def section(pos,axes,profile):
            a,b,c=axes
            for z,rx,ry in profile:
                p=pos+c*z
                sections.append([p+a*(rx*sin(j*TAU/26))-b*(ry*cos(j*TAU/26)) for j in range(26)])
        section(ankle,low,[(.014,.029,.034),(.10,.033,.036),(.14,.038,.043),
            (.21,.046,.051),(.25,.047,.054),(.29,.046,.052),(.34,.042,.047),
            (shin-.048,.041,.043),(shin-.022,.043,.048)])
        section(knee,align(high[2]+low[2]),[(0,.046,.051)])
        section(knee,high,[(.017,.048,.052),(.041,.049,.053),(.066,.053,.060),
            (.106,.059,.068),(.148,.065,.073),(.213,.075,.083),(.273,.083,.091),
            (.35,.087,.098),(thigh,.077,.093),(thigh+.039,.052,.061)])
        leg.join(sections,tights,caps=True)
        leg.loft(knee,high,[(thigh-.131,.084,.095),(thigh-.09,.09,.103),
                (thigh-.022,.088,.098),(thigh+.039,.053,.064)],contrast if red else DARK,28)
        if not green and s<0:
            aa,bb,cc=high
            for z,r in [(.187,.074),(thigh-.133,.086)]:
                leg.loft(knee,high,[(z,r,r+.007),(z+.019,r+.003,r+.011)],'251c29',26)
                leg.loft(knee,high,[(z+.017,r+.004,r+.012),(z+.019,r+.004,r+.012)],gold,26)
                p=knee-aa*.021-bb*(r+.007)+cc*(z+.01)
                if red:
                    leg.tube([p+.016*(aa*cos(a)+cc*sin(a)) for a in [1.+j*4.68/16 for j in range(17)]],
                              [.0006+.0036*sin(pi*j/16) for j in range(17)],gold)
                else:
                    leg.bead(p,(.015,.006,.021),gold,4,True,high)
                    leg.bead(p-bb*.005,(.009,.004,.015),crystal,4,True,high)
                    leg.tube([p,p-Z*.044],.0013,gold)
                    leg.bead(p-Z*.05,(.006,.005,.011),crystal,6,True)
        if green and s<0:
            for root,ax,r in [(knee+high[2]*.272,high,.080),(ankle+low[2]*.293,low,.049)]:
                a,b,c=ax
                for i in range(3):
                    pt=root-a*r*(.55-i*.23)-b*r*(.91+i*.079)-c*i*.035
                    leg.tube([pt-a*.022+c*.012,pt+c*.005,pt+a*.009-c*.007,pt+a*.017-c*.033],
                             [.001,.005,.003,.0001],gold)
        shoe=Quaternion(Z,.36 if s<0 else .89) if idle else heading@Euler((foot_angle,0,s*.21)).to_quaternion()
        high_boot(leg,role,s,ankle,knee,high,low,(shoe@X,shoe@Y,shoe@Z))
        leg.finish(gold)

    costume(role,frame,at,place,axes,breath,knees,time)
    for s in (-1,1):
        arm=Parts('Sleeve.'+str(s))
        shoulder=at(.151*s,.0,1.403+breath)
        if run:
            swing=cos(time)*s
            elbow=shoulder+heading@V((s*.068,.22*swing,-.212))
            palm=elbow+heading@V((s*.046,-.227,.075-.160*swing))
        elif attack:
            if s==1:
                palm=[V((.4,.015,1.66)),V((.575,-.24,1.21)),V((.52,-.16,.925)),V((.36,-.12,.85))][k]
                elbow=[V((.42,.19,1.42)),V((.445,.018,1.29)),V((.35,.11,1.07)),V((.34,.12,1.08))][k]
            else:
                elbow=shoulder+V((-.177,.105,-.198))
                palm=elbow+V((-.25,.01,.07))
        else:
            palm=V((.286,-.115,.927+breath))
            elbow=V((.215,.091,1.146+breath))
            if s<0:
                if red:
                    elbow=V((-.302,-.133,1.229))
                    palm=V((-.08,-.199,1.089))
                else:
                    elbow=V((-.243,-.15,1.199))
                    palm=V((-.427 if blue else -.365,-.287,1.383+breath*2))
        wrist=palm.lerp(elbow,.195)
        hi,lo=align(shoulder-elbow),align(elbow-wrist)
        d=(shoulder-elbow).length
        length=(elbow-wrist).length
        sleeve=SKIN if blue else contrast
        arm.loft(elbow,hi,[(-.024,.026,.032),(-.012,.034,.035),(.013,.037,.038),
            (.084,.042,.042),(.13,.046,.047),(d*.74,.05,.051),(d*.9,.053,.054),
            (d,.051,.053),(d+.024,.043,.047),(d+.038,.029,.035),(d+.043,.009,.016)],sleeve,26)
        arm.bead(shoulder,(.051,.055,.044),sleeve,20,False,axes)
        if blue:
            arm.loft(elbow,hi,[(.123,.057,.059),(.14,.054,.053),(.164,.05,.051)],shade,24)
            for h,r in [(.125,.058),(.16,.052)]:
                arm.loft(elbow,hi,[(h,r,r+.002),(h+.003,r,r+.002)],gold,24)
            p=elbow+hi[2]*.141-Y*.052
            arm.bead(p,(.015,.012,.024),gold,4,True,hi)
            arm.bead(p-Y*.009,(.01,.008,.016),crystal,4,True,hi)
        if red:
            a,b,c=hi
            def plate(f,h,offset=.001):
                t=h*2.4
                r=.028+.056*f**.51
                return shoulder+a*(sin(t)*r)-b*(cos(t)*r)-Y*offset+c*(.067-.171*f+.023*f*cos(t*2))
            patch(arm,plate,contrast,gold,9,28,line=.0028)
            if s<0:
                draw_trim(role,arm,'cape',lambda f,h,offset=.002:plate(f,h*.58,offset))
        arm.bead(elbow,.038,contrast)
        arm.loft(wrist,lo,[(-.005,.024,.023),(.04,.026,.028),(.103,.034,.033),
                (length*.78,.041,.041),(length,.036,.039)],contrast if not red else DARK,22)
        if blue or red:
            # Collapsing silk from the outside of the elbow down to a long point.
            a,b,c=hi
            def sleeve_get(f,h):
                t=h*pi
                r=.051+.028*f+.009*sin(t*7)*f
                p=elbow+c*((.137 if blue else .103)*(1-f)-f*.037)
                flap=(.5+.5*cos(t+s*1.1))**3
                p+=a*sin(t)*r-b*cos(t)*r
                p+=V((.079*s,.072,-.206 if s<0 else -.079))*f**3*flap
                if s<0:
                    p+=V((-.059,.049,-.118))*f**6*flap
                p.x+=f*f*(.029*sin(3*t)*sin(f*6)+.059*flap*sin(f*6))
                return p
            patch(arm,sleeve_get,'d3ddff' if blue else contrast,gold,12,36,(2,),.0023)
            if red:
                def lining_get(f,h):
                    p=sleeve_get(f*.93,h)
                    return p+hi[0]*sin(h*pi)*.006-hi[1]*cos(h*pi)*.006
                patch(arm,lining_get,'521327',gold,11,36,(2,3),.0021)
                # Twin gilt bindings mark the join at the top of the red silk.
                arm.tube([lining_get(.085,h/24) for h in range(-24,25)],.0014,gold)
                for i in (-1,1):
                    arm.bead(lining_get(.043,.5*i),(.006,.006,.009),gold,4,True,hi)
            if blue:
                def ruffle(f,h):
                    return sleeve_get(f*.68,h)+hi[0]*sin(h*pi)*.011-hi[1]*cos(h*pi)*.011
                patch(arm,ruffle,contrast,gold,7,36,(2,))
        a,b,c=lo
        def bracer(f,h):
            t=h*pi
            r=.028+.017*f**1.3+.006*(1-f)**5
            return wrist+a*(sin(t)*r)-b*(cos(t)*r)+c*(length*.82*f-.01-.015*cos(t*3))
        patch(arm,bracer,shade if blue else contrast,gold,9,26,(2,3))
        for side in (-1,1):
            arm.tube([bracer(.11+f*.859,side*(.55*f-.01)) for f in [j/14 for j in range(15)]],
                     [.0015+.002*sin(pi*j/14) for j in range(15)],gold)
        gem=bracer(.23,.0)
        arm.bead(gem,(.009,.005,.015),gold,4,True,lo)
        arm.bead(gem-b*.004,(.006,.003,.01),crystal,4,True,lo)
        if s<0:
            if idle:
                down=V((.409,-.22,-.891)).normalized() if red else V((-.86,-.44,.29)).normalized()
                across=V((.82,-.51,.23)) if red else V((-.41,.78,.23))
            else:
                down,across=-lo[2],lo[0]
            normal=down.cross(across).normalized()
            across=normal.cross(down)
            arm.tube([wrist,(palm+wrist)*.5,palm],[.022,.021,.022],SKIN,12)
            arm.loft(palm,(across,normal,down),[(-.039,.021,.018),(-.025,.023,.017),
                    (-.009,.026,.015),(.006,.028,.014),(.019,.028,.012),(.027,.022,.008)],SKIN,18)
            lift=V((0,.2,-.01)) if red else Z
            for i in range(4):
                p=palm+down*(.020-.002*abs(i-2))+across*((i-1.5)*.0133)
                t=(.76,.985,1.08,.93)[i]
                side=(i-1.5)*(.005 if red else .009)
                q=p+down*.024*t+across*side
                r=q+down*.018*t+across*side+lift*(0 if red or not idle else (.021,.031,.014,.0)[i])
                tip=r+down*.014*t+lift*((.007,.017,.012,.005)[i] if idle else .003)
                if red and idle:
                    r+=V((-.001,.006,-.005))
                    tip+=V((-.002,.014,-.009))*(1.18-.15*i)
                arm.tube([p,q,r,tip],[.0076,.0067,.0058,.0043],SKIN,10)
                arm.bead(tip,.0041,SKIN,8)
                if idle:
                    nail=tip.lerp(r,.24)-Y*.0042
                    arm.bead(nail,(.0031,.0013,.0049),'ac4052' if red else 'f8c6b7',8)
                if i==2:
                    arm.tube([p.lerp(q,.32),p.lerp(q,.45)],.0082,gold,10)
            thumb=palm+across*.022
            thumb_tip=thumb+across*.026+down*.033+Z*.007
            arm.tube([thumb,thumb+across*.015+down*.010,thumb_tip],
                     [.011,.008,.0058],SKIN,10)
            arm.bead(thumb_tip,.0057,SKIN,8)
            if not (run or attack or red):
                # The idle motif matches the hair ornament.
                center = palm + V((-.039,-.013,.097+breath))
                if blue:
                    arm.tube([center-Z*.019,center+Z*.022],.003,shade)
                    for side in (-1,1):
                        for i,angle in enumerate((.69,-.53)):
                            rot = Euler((.16,-side*angle, .2+side*.24)).to_matrix()
                            wing = (rot@X,rot@Y,rot@Z)
                            p = center + wing[0]*side*(.031-.012*i)
                            arm.bead(p,(.033-.01*i,.005,.013),shade,10,False,wing)
                            arm.bead(p-Y*.004,(.028-.01*i,.003,.009),crystal,10,False,wing)
                else:
                    rot = Euler((.25,.67,.2)).to_matrix()
                    wing = (rot@X,rot@Y,rot@Z)
                    arm.bead(center,(.049,.006,.019),silk,8,True,wing)
                    arm.tube([center-wing[0]*.053-Y*.006,center+wing[0]*.038-Y*.006],.0018,light)

        else:
            blade = [V((.83,.36,.43)),V((.76,-.64,-.04)),V((.44,-.81,-.36)),
                     V((.56,.02,-.83))][k] if attack else V((.634,-.45,-.62+.16*swing)) if run else V((.417,-.24,-.87))
            su,sv,sw = align(blade)
            sword_axes = (su,sv,sw)
            if sv.y<0:
                su,sv=-su,-sv
                sword_axes=(su,sv,sw)
            grip=palm+su*.012+sv*.014
            arm.tube([wrist,grip*.56+wrist*.44,grip],[.021,.021,.024],SKIN,14)
            arm.bead(grip,(.024,.02,.041),SKIN,16,False,sword_axes)
            for i in range(4):
                p=palm+sw*((i-1.5)*.015)
                arm.tube([p+su*.023+sv*.008,p+su*.022-sv*.012,p+su*.008-sv*.021,
                          p-su*.012-sv*.016,p-su*.017], [.008,.0082,.0077,.006,.0055],SKIN,9)
            arm.tube([grip-sw*.021,palm-su*.022-sw*.033,palm-su*.022-sv*.013-sw*.012,
                      palm-su*.007-sv*.024+sw*.005],[.013,.011,.009,.006],SKIN,10)
            sword=Parts('Ceremonial sword')
            build_sword(role,sword,palm,sword_axes,frame)
            sword.finish(gold)
        arm.finish(gold)
    head=at(0,0,1.631+breath)
    return tuple(head), (.025,-.16,.1) if idle else (pitch*.65,lean,(turn+twist)*.63+.158)
