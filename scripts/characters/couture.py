"""Parametric garment patterns fitted to the torso, flowing silk and mantle."""
from math import pi, cos, sin, exp
from mathutils import Vector as V
from body import X, Y, Z, TAU, Parts, LOOKS, DARK, SKIN, PEARL
from embroidery import draw_trim, embellish, drape


def curve(values, t):
    """Cardinal interpolation with exact end points."""
    n = len(values)-1
    x = min(1, max(t, 0))*n
    i = min(int(x), n-1)
    f = x-i
    a,b,c,d = (values[k] for k in (max(0,i-1),i,i+1,min(n,i+2)))
    return b + .5*f*((c-a)+f*((2*a-5*b+4*c-d)+f*(3*(b-c)+d-a)))


def patch(part, get, color, metal=None, m=12, n=12, border=(0,1,2), line=.00165):
    """Upper to lower, negative transverse coordinate to positive."""
    rows = [[get(j/m, 2*i/n-1) for i in range(n+1)] for j in range(m+1)]
    part.join(rows[::-1],color,loop=False)
    if metal:
        edges = ([row[0] for row in rows], [row[-1] for row in rows], rows[-1], rows[0])
        for i in border:
            part.tube(edges[i],line,metal,5)
    return rows


def costume(role, frame, at, place, axes, breath, knees, time):
    silk, shade, lining, contrast, light, gold, crystal, tights = LOOKS[role]
    red, blue, green = role=='ember',role=='tide',role=='kestrel'
    run, attack = 2<=frame<8, frame>=8
    u,v,w = axes
    # Ribcage, corseted waist, pelvic girdle and the blouse are lofted
    # separately from the overlay panels but share the same pattern block.
    profile = [
        (.765,.195,.156,.006),(.902,.168,.118,.009),(.968,.163,.116,.012),
        (1.016,.153,.108,.010),(1.064,.132,.096,.005),(1.105,.112,.085,.002),
        (1.145,.097,.077,.001),(1.182,.095,.076,.001),(1.222,.104,.080,.002),
        (1.255,.115,.088,.002),(1.285,.128,.096,.000),(1.312,.139,.105,-.004),
        (1.343,.143,.107,-.006),(1.376,.145,.098,-.003),(1.404,.153,.086,.003),
        (1.423,.165,.076,.004),(1.438,.141,.065,.005),(1.449,.106,.056,.006),
        (1.463,.062,.047,.005),(1.476,.041,.039,.004)]
    def surface(z,t,offset=.003):
        i = next((k for k in range(1,len(profile)) if profile[k][0]>=z),len(profile)-1)
        a,b = profile[i-1:i+1]
        f = (z-a[0])/(b[0]-a[0])
        rx,ry,dy = (a[j]+f*(b[j]-a[j]) for j in (1,2,3))
        x = sin(t)*(rx+offset)
        y = dy-cos(t)*(ry+offset)
        if z>1.24 and cos(t)>0:
            pressure = exp(-((z-1.333)/.068)**2)
            y -= (.056-.021*exp(-(x/.033)**2))*pressure*cos(t)**.82
        if z<1.18:
            y += .012*max(0,-cos(t))*exp(-((z-.966)/.105)**2)
        return at(x,y,z+breath*max(0,z-1.15)*3.1)

    bodice = Parts('Tailored jacket')
    def wrap(zmin,zmax,tone,depth=0,n=3,shift=lambda t,f:0):
        rows = [[surface(zmin+(zmax-zmin)*f/n+shift(t,f/n),t,depth)
                 for t in (TAU*i/56 for i in range(56))] for f in range(n+1)]
        bodice.join(rows,tone)
        return rows
    if red:
        bodice.join([[surface(.889+.185*f/9,t,-.032*(1-f/9)**4)
                      for t in (TAU*i/56 for i in range(56))] for f in range(10)],contrast)
    else:
        wrap(.931,1.074,shade,n=6)
    wrap(1.073,1.252,SKIN if red else contrast,n=8)
    wrap(1.251,1.463,silk if red else contrast,n=18)
    wrap(1.462,1.476,SKIN,n=3)
    def panel(z0,z1,left,right,c,depth,edges=(0,1),lift=lambda t,f:0):
        def get(f,h):
            a,b=left(f),right(f)
            t=a+(b-a)*(h+1)*.5
            z=z0+f*(z1-z0)+lift(t,f)
            return surface(z,t,depth)
        return patch(bodice,get,c,gold,20,14,edges)
    if red:
        # Cropped wrap jacket with an exposed band of waist, offset cross front
        # and a fitted under-layer continuing under the sleeves.
        wrap(1.221,1.256,silk,.001,3,lambda t,f:.030*cos(t)**3*(1-f))
        for i in (-1,1):
            panel(1.449,1.223,lambda f:i*(.36+1.24*f),lambda f:i*3.15,contrast,.003,(0,))
        panel(1.45,1.224,lambda f:-.635+.625*f,lambda f:.65-.64*f,SKIN,.004,(),
              lambda t,f:.138*f)
        panel(1.447,1.221,lambda f:.65-1.0*f-.15*sin(f*pi),lambda f:2.07-.91*f,
              contrast,.006,(0,2),lambda t,f:.017*f*cos(t*2))
        panel(1.448,1.24,lambda f:-.65+1.26*f,lambda f:-.54+1.26*f,
              '391a24',.005,(0,))
        panel(1.446,1.24,lambda f:.54-1.08*f,lambda f:.65-1.08*f,DARK,.008,(1,))
        for s in [-1,1]:
            bodice.tube([surface(z,s*t,.009) for z,t in [(1.425,.84),(1.40,.99),
                (1.36,1.08),(1.318,1.09),(1.26,.86),(1.245,.80)]],.0013,'d19b66')
        # Bias-cut dark binding covers the seam of the cropped wrap top.
        bound = wrap(1.218,1.248,contrast,.010,6,
                     lambda t,f: .014*cos(t*2)+.009*sin(t*3)*f)
        bodice.tube(bound[0]+bound[0][:1],.0015,gold)
        bodice.tube(bound[-1]+bound[-1][:1],.0012,'c48759')
        wrap(1.04,1.136,shade,.009,6,lambda t,f:-.012*cos(t))
        for z,d,c in [(1.045,.013,contrast),(1.116,.013,contrast),(1.074,.015,silk)]:
            wrap(z,z+.021,c,d,3,lambda t,f:-.013*cos(t)+(.022 if z<1.1 else -.022)*sin(t))
            wrap(z,z+.003,gold,d+.001,1,lambda t,f:-.013*cos(t)+(.022 if z<1.1 else -.022)*sin(t))
    else:
        # Curved princess seams, crossing halter and basque with pointed tabs.
        for i in (-1,1):
            panel(1.457,1.046,lambda f:i*(.74+.12*sin(4*pi*f)+.18*f),
                  lambda f:i*2.05,shade if blue else 'f1e2ca',.003,(0,))
            if blue:
                panel(1.456,1.348,lambda f:i*(.38+.69*sin(f*1.54)),
                      lambda f:i*(2.6-.84*f),SKIN,.005,(),
                      lambda t,f:-.029*f*sin(t*1.8)**2)
                panel(1.45,1.324,lambda f:i*(.03+.94*sin(f*1.61)),
                      lambda f:i*(.55+.567*sin(f*1.61)),shade,.008,(0,1))
                panel(1.352,1.287,lambda f:i*(.96+.34*f),
                      lambda f:i*(1.13+1.15*f),shade,.007,(0,),
                      lambda t,f:.011*f*sin(t*3))
            else:
                panel(1.45,1.34,lambda f:i*(.0+1.02*f),
                      lambda f:i*(.61+.48*f),contrast,.007,(0,1))
        if blue:
            def crest(t,f):
                return -(.066*exp(-(sin(t)/.35)**2))*f+.013*cos(4*t)
            rows=wrap(1.046,1.264,shade,.008,12,crest)
            for f in (0,1):
                bodice.tube(rows[-f]+rows[-f][:1],.0024,gold)
            for i in [-1,1]:
                for j in [0,1]:
                    bodice.tube([surface(1.082+.034*j+.069*sin(pi*f/1.5),i*1.65*f,.011)
                                 for f in (n/24 for n in range(25))],.0027,gold)
        else:
            panel(1.408,1.068,lambda f:-.036,lambda f:.036,shade,.006,(0,1))
            wrap(1.04,1.118,shade,.005,5,lambda t,f:-.014*cos(2*t))
            for i in (-1,1):
                panel(1.16,.996,lambda f:i*(.0+.26*f*f),lambda f:i*(.95+.02*f),
                      contrast,.008,(0,2),lambda t,f:.041*f*cos(t*2))
            belt=wrap(1.047,1.074,'392323',.015,4,lambda t,f:-.051*sin(t)+.006*cos(t))
            for row in [belt[0],belt[-1]]:
                bodice.tube(row+row[:1],.0016,gold)

    neck=at(0,.004,1.451+breath)
    head=at(0,0,1.631+breath)
    neck_shift=head-neck-w*.180+.011*u
    neck_y=neck_shift.dot(v)
    neck_x=neck_shift.dot(u)
    bodice.loft(neck,axes,[
        (-.005,.056,.049),(0,.052,.044),(.03,.039,.037),(.059,.036,.034),
        (.086,.036,.034,neck_y*.26,neck_x*.25),(.107,.036,.037,neck_y*.73,neck_x*.68),(.156,.038,.037,neck_y,neck_x)],SKIN,32)
    # A flared collar follows the upper chest where it meets the shoulder.
    # Attach the metallic piping to the same surface as the moving cloth.
    for s in (-1,1):
        def collar(f,h,extra=0):
            t=s*((h+1)*pi*.5+.05*(1-f))
            drop=max(0,cos(t))**16
            bottom=1.439+.016*min(1,(1-cos(t))*2)
            z=(1.512-.025*drop)*(1-f)+bottom*f
            a=.041+.018*f*f+extra
            b=.039+.022*f*f+extra
            if z<=1.481:
                # Ease from the shoulder up to the neck.
                a,b=max(a,.049+max(0,1.474-z)*2.92+extra),max(b,.047+max(0,1.474-z)*.79+extra)
            return at(a*sin(t),.003-b*cos(t),z+breath)
        patch(bodice,collar,contrast if not blue else shade,gold,18,48,(0,2,3),.00155)
        bodice.tube([collar(.878,-1+i/18,.001) for i in range(37)],.00082,gold,5)
        # Embroidered leaves climbing the collar.
        for i in range(3):
            points=[]
            for j in range(15):
                t=j/14
                f=.71-.09*i-.25*t
                h=-.956+.114*i+.075*t
                r=.015*sin(pi*t)
                points.append([collar(f,h-r,.0011),collar(f,h+r,.0011)])
            bodice.join(points,gold,loop=False)
            bodice.tube([row[0] for row in points],.00066,gold,5)
    embellish(role,bodice,surface,axes,frame)
    bodice.finish(gold)

    skirt = Parts('Silk and petticoat')
    front=max(0,-min(q.y for q in knees)-.045)
    back=max(0,max(q.y for q in knees)-.045)
    if not red:
        def hem(f,t,layer=0,offset=0):
            fold=.011*sin(13*t+.7*f)+.008*sin(19*t-.65*f)+.012*cos(7*t)
            extra=offset+(.014*layer+fold*f**.7)*f
            flare=.122*f**1.25 + .016*(1-(1-f)**5)
            dx=sin(t)*(.13+flare+extra)
            dy=-cos(t)*(.103+.69*flare+extra+f*.63*(front if cos(t)>0 else back))
            dip=.023*sin(t*4+.72)+.04*cos(t)+.011*sin(13*t-f)
            if blue:
                dip+=.021*cos(t)-.036*abs(sin(t))**3
            dz=1.047-(.279-dip-.032*layer)*f
            if run:
                dz+=.059*f*max(cos(t),0)
            # Blend the waistline into the jacket as the hips counter-rotate.
            p=place(dx,dy,dz)
            return p.lerp(surface(dz,t,.001+offset*.3),max(0,1-f*3.8))
        # An ivory underskirt, rich fluted outer fabric and overlapping panels.
        for layer in (0,1):
            rings=[[hem(f/11,i*TAU/168,layer) for i in range(168)] for f in range(12)]
            skirt.join(rings[::-1],contrast if not layer else silk if blue else shade)
            skirt.tube(rings[-1]+rings[-1][:1],.0023,gold)
        for index in range(9):
            t = TAU*index/9
            def panel_get(f,h,offset=.0005):
                a=t+h*(.295+.079*f)+.047*sin(f*pi)
                return hem(f*(.973-.093*abs(h)**2),a,1,.003+offset)
            tone=contrast if blue and index in [0,1,8] else shade if blue else silk
            patch(skirt,panel_get,tone,gold,10,14,(0,2))
            if index in (0,7,8):
                draw_trim(role,skirt,'skirt',panel_get)
            if index%2:
                skirt.tube([panel_get(1,h/8,.0025)+Z*.01 for h in range(-8,9)],.00135,gold)

    if not red:
        drape(role,skirt,lambda f,t,d:hem(f,t,1,d),surface)

    # A continuous train combines curved splines with a twisted transverse
    # section. Long layers share the same wind direction but end at unequal tips.
    tails={
      'ember':[
        ('4e1524',.25,[(-.09,.059,1.08),(-.18,.15,.82),(-.29,.26,.56),(-.41,.28,.29),(-.45,.24,.114)]),
        (shade,.18,[(-.12,.02,1.07),(-.23,.102,.835),(-.385,.103,.65),(-.516,.175,.49),(-.633,.125,.194)]),
        (silk,.16,[(-.134,-.03,1.072),(-.222,-.02,.871),(-.34,.055,.698),(-.476,.02,.546),(-.526,.05,.349)]),
        ('7f1629',.146,[(.083,.055,1.067),(.187,.078,.887),(.184,.18,.56),(.242,.121,.408),(.182,.103,.156)]),
        ('8c1e2f',.13,[(-.112,-.02,1.076),(-.165,.21,.844),(-.246,.208,.56),(-.32,.157,.38),(-.37,.169,.063)])],
      'tide':[
        (shade,.224,[(-.07,.078,1.071),(-.112,.204,.812),(-.179,.29,.604),(-.26,.25,.33),(-.356,.258,.105)]),
        (silk,.191,[(-.11,.028,1.07),(-.165,.172,.813),(-.31,.263,.613),(-.425,.21,.413),(-.437,.239,.157)]),
        ('9acaff',.225,[(-.11,-.01,1.066),(-.247,.082,.847),(-.404,.122,.615),(-.59,.113,.413),(-.493,.129,.164)]),
        ('b7d7ff',.176,[(-.125,.02,1.067),(-.221,.099,.857),(-.392,.064,.724),(-.563,.041,.626),(-.629,.068,.514)]),
        (lining,.182,[(-.123,-.022,1.069),(-.189,.047,.888),(-.322,.027,.739),(-.382,.024,.583),(-.336,.011,.485)]),
        ('d3ddff',.131,[(.087,.05,1.071),(.141,.106,.92),(.142,.136,.797),(.169,.197,.629),(.16,.202,.483)])],
      'kestrel':[
        ('7ab9ae',.088,[(-.127,-.033,1.071),(-.223,.009,.915),(-.358,.064,.856),(-.534,.046,.849),(-.495,.081,.734)]),
        (lining,.077,[(-.125,-.048,1.066),(-.223,-.052,.878),(-.358,-.023,.748),(-.516,.013,.641),(-.431,-.017,.469)]),
        (silk,.056,[(-.116,.005,1.07),(-.219,.02,.913),(-.359,.063,.736),(-.493,.052,.62),(-.567,.054,.603)])]}
    for j,(tone,width,path) in enumerate(tails[role]):
        pts=[V(p) for p in path]
        def tail(f,h,offset=0):
            p=curve(pts,f)
            t=(.7*j + f*7.6 + .26*sin(time+4*f))
            r=width*(.23+.83*sin(f*pi)**.73)*(1-.4*f**3)
            p.x+=h*r*(.65+.30*sin(t))+.034*f*sin(time-f*4+j*1.7)
            p.y+=r*(h*cos(t)+.25*sin(h*4+t)+.15*h*h)-offset
            p.z+=r*h*.29*sin(t)+(.088*h*h+.041*h)*f**4
            if run or attack:
                p.y+=f*f*(.43 if run else .28)
                p.z+=f*f*(.21 if run else .12)
                return place(*p)
            root_y = -.062 if red else -.020
            return p+V((.036,.0,.0))+V((.019,root_y,0))*(1-f)**3*(-1 if j==3 and red else 1)
        rows=patch(skirt,tail,tone,gold if j else shade,25,14,
                    (0,1,2),.0018 if j else .001)
        if j in ([1] if green else [2,3,4] if red else [1,4]):
            draw_trim(role,skirt,'tail',tail)
        if blue or green:
            point=tail(1,-.19)
            skirt.tube([point,point-Z*.031],.00145,gold)
            skirt.bead(point-Z*.041,(.008,.005,.015),crystal if blue else gold,6,True)
    skirt.finish(gold)

    if green:
        cloak=Parts('Petal mantle')
        for s in [-1,1]:
            for layer in (0,1):
                def mantle(f,h,offset=0):
                    a=.68+((1-h) if s<0 else (h+1))*1.24
                    t=s*a
                    fall=.281-.146*cos(t)+.042*sin(7*t+.3)-.063*layer
                    l=sin(f*pi*.425)
                    x=(.048+(.265+layer*.009)*l)*sin(t)
                    y=.006-(.048+(.137+layer*.009)*l)*cos(t)-offset
                    z=1.475-.017*l-.055*l**3-f**2.7*(fall-.069)+.006*sin(4*a)
                    x-=s*.105*max(0,cos(t))**3*f
                    z+=.021*layer*f
                    return at(x,y,z+breath)
                patch(cloak,mantle,shade if layer else contrast,gold,13,46,line=.0024)
            p=mantle(.413,.99*s*-1,.002)
            cloak.bead(p,(.021,.011,.019),gold,12,False,axes)
            cloak.bead(p-v*.007,(.013,.008,.014),crystal,8,True,axes)
            for i in range(3):
                q=p+V((s*.004*i,0,-.018*(i+1)))
                cloak.bead(q,.0045,gold if i%2 else crystal)
            cloak.tube([p,q],.0018,gold)
            cloak.tube([q,q-Z*.041],[.004,.01],gold,10)
            if s<0:
                def field(f,h,offset=.0025):
                    return mantle(.19+.81*f,.66+.30*h,offset)
                draw_trim(role,cloak,'cape',field)
        cloak.finish(gold)
