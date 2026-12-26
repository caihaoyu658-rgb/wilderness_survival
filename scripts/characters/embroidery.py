"""Jewellery, forged blades and fabric inlays for body.Parts."""
from math import sin, cos, pi
from mathutils import Vector as V

UP = V((0,0,1))
TAU = 2*pi


# Burnished edge, pale reflection, crystal core, setting and silk cord.
STONES = {
    'ember': ('ac6736','ffe2a3','c70d30','431625','9a1026'),
    'tide': ('788daf','ecfbff','0969da','102861','315abc'),
    'kestrel': ('a45f2c','ffe7ac','049879','103833','277c67'),
}


def _curve(points, count=10):
    """Cubic Bézier in either pattern space or character space."""
    a,b,c,d = points
    for i in range(count+1):
        t = i/count
        k = 1-t
        yield a*(k*k*k) + b*(3*t*k*k) + c*(3*k*t*t) + d*(t*t*t)


def _setting(part, center, axes, r, h, gold, palette):
    """A stepped metal bezel, an exposed girdle and a raised kite-cut stone."""
    brass, pale, ruby, ink, _ = palette
    u,v,w = axes
    def ring(scale,depth):
        return [center + (u*(r*x)+w*(h*y))*scale - v*(r*depth)
                for x,y in ((1,0),(.1,.88),(0,1),(-.1,.88),(-1,0),(-.11,-.85),(0,-1),(.11,-.85))]
    for a,b,c in [((.92,-.12),(1,.02),brass),((1,.02),(.83,.17),gold),
                  ((.83,.17),(.71,.08),pale),((.71,.08),(.64,.09),ink),
                  ((.64,.09),(.42,.34),ruby)]:
        part.join([ring(*a),ring(*b)],c,soft=False)
    part.join([ring(.42,.34),ring(.07,.49)],ruby,caps=True,soft=False)
    part.tube([center-u*r*.46-v*r*.27,center-u*r*.1-v*r*.28+w*h*.44],
              [r*.055,r*.015],pale,4)


def _tassel(part, base, length, width, lean, tone, metal):
    """Wrapped cap and separately tapered threads aligned with gravity."""
    down = (lean-UP).normalized()
    side = down.cross(V((0,1,0))).normalized()
    axes = side,down.cross(side),down
    part.loft(base,axes,[(0,width*.34,width*.34),(length*.085,width*.52,width*.52),
                         (length*.7,width*.81,width*.81),(length,width,width)],tone,12)
    part.loft(base,axes,[(0,width*.24,width*.24),(length*.056,width*.59,width*.59),
                         (length*.13,width*.58,width*.58)],metal,12)
    for i in range(10):
        angle = i*TAU/10
        radial = (side*cos(angle)+axes[1]*sin(angle))*width
        part.tube([base+down*length*.117+radial*.49,base+down*length*.7+radial*.81,
                   base+down*length*(1+.055*sin(i*7))+radial*1.036],
                  [width*.086,width*.14,width*.084],tone,4)


def build_sword(role, sword, palm, sword_axes, frame):
    from body import LOOKS, EDGE, BLACK
    gold = LOOKS[role][5]
    palette = STONES[role]
    brass,pale,gem,ink,cord = palette
    su,sv,sw = sword_axes
    blue = role=='tide'
    def point(h,r=0,d=0):
        return palm + sw*h + su*r + sv*d

    # Tapered leather binding, with the winding visible above the fingers.
    sword.loft(palm,sword_axes,[(-.101,.01,.01),(-.087,.014,.013),(-.041,.011,.011),
                                 (.06,.012,.012),(.087,.014,.014)], BLACK,14)
    for a in (-.093,-.08,.069,.082):
        sword.loft(palm,sword_axes,[(a,.014,.014),(a+.002,.015,.015),(a+.005,.014,.014)],gold,14)
    for j in range(-5,5):
        path = []
        for i in range(13):
            a = i*TAU/12
            h = (j+i/12)*.015
            radius = .0117+.002*(h/.075)**2
            path.append(point(h,radius*sin(a),-radius*cos(a)))
        sword.tube(path,.00125,'393043' if not blue else '444d81',5)
    sword.loft(palm,sword_axes,[(-.129,.001,.001),(-.111,.015,.015),(-.102,.015,.015),
                                 (-.089,.008,.008)],gold,8,False)
    _setting(sword,point(-.108,0,-.014),sword_axes,.009,.016,gold,palette)

    # Long ridgeline, bright edges and cool reflected sky on the polished blade.
    gauge = [(.118,.018,.009),(.177,.020,.007),(.23,.016,.006),
             (.586,.0125,.004),(.692,.0096,.003),(.784,.00015,.00012)]
    for side in (-1,1):
        for face in (-1,1):
            rows = [[point(h,side*r*x,face*d*y) for x,y in
                    ((0,1),(.145,.825),(.714,.56),(1,0))] for h,r,d in gauge]
            colors = ('769beb' if blue else 'b7d9de',
                      '879cbc' if side>0 else 'd3e6fc', EDGE)
            for j,tint in enumerate(colors):
                span = [row[j:j+2] for row in rows]
                if side==face:
                    span.reverse()
                sword.join(span,tint,loop=False,soft=False)

    # Each quillon is a lenticular forged arc with a dark trough and
    # independently polished ridge. The same form reads from the back.
    def spur(side, profile, width, color):
        samples = list(_curve([V((side*x,z)) for x,z in profile],12))
        rings = []
        glint = []
        for j,p in enumerate(samples):
            along = (samples[min(j+1,12)]-samples[max(j-1,0)]).normalized()
            n = su*along.y - sw*along.x
            center = point(p.y,p.x)
            r = width*(1.015-(j/12)**1.36)
            depth = .73*r
            rings.append([center+n*r,center+n*r*.62+sv*depth*.8,center+sv*depth,
                          center-n*r*.62+sv*depth*.8,center-n*r,center-n*r*.58-sv*depth*.86,
                          center-sv*depth,center+n*r*.58-sv*depth*.86])
            glint.append(center-sv*depth)
        sword.join(rings,color,caps=True,soft=False)
        if width>.006:
            sword.tube(glint,[width*(1.03-j/12)*.13 for j in range(13)],pale,5)

    for s in (-1,1):
        spur(s,[(0,.105),(.034,.098),(.064,.104),(.084,.134)],.015,gold)
        spur(s,[(.009,.121),(.027,.108),(.053,.109),(.073,.127)],.008,ink)
        spur(s,[(.006,.098),(.036,.105),(.053,.092),(.058,.08)],.007,gold)
        spur(s,[(.015,.123),(.028,.139),(.008,.16),(.026,.176)],.008,gold)
        if blue:
            spur(s,[(.008,.109),(.04,.124),(.053,.141),(.072,.132)],.006,gold)
            spur(s,[(.01,.121),(.017,.153),(.038,.143),(.044,.16)],.010,gold)
            spur(s,[(.012,.154),(.013,.181),(.021,.203),(.017,.226)],.005,gold)
        for sign in (-1,1):
            line = [point(.115,0,sign*.012),point(.138,.017*s,sign*.008),
                    point(.170,.011*s,sign*.007),point(.193 if blue else .179,0,sign*.0075)]
            sword.tube(line,[.004,.005,.002,.0005],gold,6)
    for face in (-1,1):
        axes = (-face*su,-face*sv,sw)
        _setting(sword,point(.108,0,face*.013),axes,.023,.035,gold,palette)
        _setting(sword,point(.152,0,face*.009),axes,.011,.023,gold,(brass,pale,ink,ink,cord))
        if blue:
            _setting(sword,point(.221,0,face*.006),axes,.009,.025,gold,palette)
    if not blue:
        # Choose the inner guard tip in the idle stance. During a running
        # stride carry the cord toward the trailing edge of the blade.
        start = point(.129,.079,-.0008)
        swing = sin((frame-2)*TAU/6) if 2<=frame<8 else 0
        lean = V((-.09+.24*swing,-.09,.0)) if frame<8 else V((-.66,-.56,0))
        end = start+(lean-UP).normalized()*.072
        link = list(_curve([start,start+su*.012+sw*.019,end+UP*.027,end],14))
        sword.tube(link,.00235,cord,6)
        for j in (1,2,3):
            sword.bead(link[6+2*j],.006 if j==2 else .004,
                        gem if j==2 else gold,8)
        _tassel(sword,end,.089,.016,lean,cord,gold)


def _stitch(part, surface, path, width, color, reflection, offset=.003):
    """A satin stitch with two sloping sides. Pattern coordinates stay on
    the cloth, but width is in metres and independent of UV distortion."""
    pts = list(_curve([V(p) for p in path],14))
    centers = [surface(p.x,p.y,offset) for p in pts]
    rows = []
    for i,p in enumerate(pts):
        c = centers[i]
        df = surface(p.x+.001,p.y,offset)-c
        dh = surface(p.x,p.y+.001,offset)-c
        normal = df.cross(dh).normalized()
        if (surface(p.x,p.y,offset+.001)-c).dot(normal)<0:
            normal.negate()
        along = centers[min(i+1,14)] - centers[max(i-1,0)]
        r = width*(.026+sin(i*pi/14)**1.1)
        across = along.cross(normal).normalized()*r
        rows.append((c-across,c+normal*min(.0011,r*.38),c+across))
    part.join([row[:2] for row in rows],color,loop=False)
    part.join([row[1:] for row in rows],reflection,loop=False)


def draw_trim(role, part, name, get):
    from body import LOOKS
    metal = LOOKS[role][5]
    _,pale,_,_,_ = STONES[role]
    def stitch(width, *path):
        _stitch(part,get,path,width,metal,pale)
    if name=='tail':
        # Fire, curling spray or a laurel shoot, read from the hem up.
        if role=='ember':
            stitch(.008,(.991,.16),(.888,-.8),(.85,.84),(.699,.69))
            stitch(.012,(.904,.17),(.798,.03),(.866,-.87),(.637,-.54))
            stitch(.005,(.81,-.5),(.768,.18),(.741,.04),(.683,-.06))
            stitch(.007,(.77,-.63),(.75,-.94),(.687,-.78),(.64,-.88))
            stitch(.003,(.929,.15),(.863,.98),(.819,.58),(.83,.89))
            stitch(.004,(.665,.7),(.592,.52),(.595,.84),(.512,.91))
        elif role=='tide':
            for s in (-1,1):
                stitch(.006,(.992,0),(.91,.08*s),(.893,.8*s),(.794,.85*s))
                stitch(.009,(.91,.45*s),(.792,.88*s),(.824,.13*s),(.849,.39*s))
                stitch(.004,(.977,0),(.918,.08*s),(.944,.86*s),(.863,.86*s))
                stitch(.004,(.86,.71*s),(.77,.53*s),(.766,.91*s),(.639,.85*s))
            stitch(.005,(.959,0),(.855,.22),(.794,-.12),(.759,0))
        else:
            stitch(.0026,(.983,0),(.805,.89),(.621,-.94),(.39,.47))
            for i,x in enumerate((.47,.56,.66,.78,.881)):
                side = 1 if i%2 else -1
                y = -.06 if i<3 else .204
                stitch(.008,(x,y),(x-.075,y+.18*side),(x-.062,.592*side),(x-.107,.797*side))
                stitch(.005,(x+.013,y),(x-.055,.15*-side),(x-.043,.32*-side),(x-.084,.545*-side))
    elif name=='skirt':
        for s in (-1,1):
            stitch(.002,(.97,.012*s),(.849,.255*s),(.975,.548*s),(.865,.93*s))
            if role=='tide':
                stitch(.004,(.927,.387*s),(.736,.283*s),(.75,.832*s),(.808,.595*s))
                stitch(.003,(.956,.033*s),(.88,.277*s),(.789,.011*s),(.684,.154*s))
            else:
                stitch(.004,(.916,.56*s),(.84,.64*s),(.81,.88*s),(.709,.896*s))
                stitch(.003,(.914,.643*s),(.824,.59*s),(.845,.369*s),(.787,.367*s))
    elif name=='cape':
        stitch(.002,(.87,-.935),(1.053,-.243),(.73,.321),(.911,.948))
        for i in range(4):
            x,y = .875-.048*sin(i*pi/3),-.68+i*.38
            stitch(.0015,(x+.038,y-.192),(x+.01,y),(x-.05,y),(x-.098,y+.082))
            stitch(.004,(x,y),(x-.103,y-.083),(x-.104,y+.148),(x-.32,y+.21))
            stitch(.003,(x-.11,y+.055),(x-.238,y-.039),(x-.148,y-.154),(x-.282,y-.185))


def _crescent(part, center, axes, r, metal, pale):
    u,v,w = axes
    arc = []
    radii = []
    for i in range(25):
        f = i/24
        a = 1.675+f*4.12
        radial = u*cos(a)+w*sin(a)
        arc.append(center+radial*(r*(.99-.184*sin(f*pi))))
        radii.append(r*(.012+.227*sin(f*pi)))
    part.tube(arc,radii,metal,10)
    part.tube([p-v*d for p,d in zip(arc,radii)],[.106*d for d in radii],pale,4)


def _bell(part, center, axes, metal, palette):
    u,v,w = axes
    burnt,pale,green,ink,_ = palette
    part.loft(center,axes,[(-.023,.038,.038),(-.014,.040,.040),(0,.038,.038),
                           (.015,.032,.032),(.024,.021,.021),(.029,.005,.005)],metal,26)
    part.loft(center,axes,[(-.024,.038,.038),(-.023,.038,.038)],burnt,26)
    part.loft(center,axes,[(-.020,.0388,.0388),(-.019,.039,.039)],pale,26)
    for j in range(5):
        a = TAU*j/5
        p = center-v*.038+w*.001+(u*sin(a)+w*cos(a))*.01
        part.bead(p,(.0035,.0017,.0044),ink,6,True,axes)
    down=(-w-.38*v-.23*u).normalized()
    part.tube([center+down*.015,center+down*.077],.002,metal)
    part.bead(center+down*.034,.009,metal,10)
    part.bead(center+down*.065,.007,green,10)
    _tassel(part,center+down*.074,.065,.012,-u*.25-v*.39,metal,metal)


def embellish(role, top, surface, axes, frame):
    from body import LOOKS
    gold = LOOKS[role][5]
    palette = STONES[role]
    _,pale,gem,_,cord = palette
    u,v,w = axes
    def jewel(z,t,r,h,d=.016):
        _setting(top,surface(z,t,d),axes,r,h,gold,palette)
    def stroke(width,*path,depth=.011):
        _stitch(top,surface,path,width,gold,pale,depth)
    belt = surface(1.078,-.04,.024)
    if role=='ember':
        # The two halves of the frog closure meet at the base of the collar.
        for s in (-1,1):
            closure=[(1.446,.009),(1.451,.069),(1.451,.134),
                     (1.447,.176),(1.442,.114),(1.444,.017)]
            top.tube([surface(z,s*t,.009) for z,t in closure],.0016,gold,6)
        jewel(1.446,0,.004,.006,.011)
        _crescent(top,surface(1.312,0,.017),axes,.024,gold,pale)
        for s in (-1,1):
            stroke(.0017,(1.306,.08*s),(1.276,.385*s),(1.273,.715*s),(1.217,1.007*s))
            stroke(.004,(1.288,.4*s),(1.277,.54*s),(1.299,.598*s),(1.309,.745*s))
            stroke(.003,(1.272,.64*s),(1.282,.717*s),(1.29,.907*s),(1.291,.988*s))
            stroke(.003,(1.289,.551*s),(1.29,.705*s),(1.328,.798*s),(1.321,.942*s))
            stroke(.003,(1.081,0),(1.105,.394*s),(1.077,.481*s),(1.11,.571*s),depth=.017)
        stroke(.002,(1.098,-.22),(1.116,-.693),(1.062,-.771),(1.084,-1.153),depth=.017)
        stroke(.004,(1.092,-.572),(1.082,-.675),(1.111,-.728),(1.101,-.876),depth=.017)
        _crescent(top,belt-v*.005,axes,.028,gold,pale)
        # Silk knot and braided cords. The hanging ends follow the outside
        # of the shorts even when the torso and hips turn in opposite directions.
        knot = belt+u*.042-v*.004+w*.012
        for s in (-1,1):
            for side in (-1,1):
                x = u*(.047*side if side>0 else -.03)
                y = w*(.055*s if side>0 else .035*s)
                loop = list(_curve([knot,knot+x+y*.21,knot+x*.83+y,knot],22))
                top.tube(loop,.0057,cord,9)
                top.tube([p-v*.005 for p in loop],.001,'ff7862',5)
        top.bead(knot,(.014,.01,.016),gem,10,False,axes)
        for i,(z,t,length) in enumerate(((.979,-.039,.092),(.894,.21,.135),(.908,.275,.173))):
            line = [knot if i else belt]
            for j in range(1,14):
                f = j/13
                line.append(surface(1.07+(z-1.07)*f,t*f+(.255 if i else -.03)*(1-f),.022+.005*sin(f*pi)))
            top.tube(line,.004 if i else .0025,cord,7)
            for j in (10,12,13):
                top.bead(line[j],.0068 if j==12 else .0045,gem if j==12 else gold,8)
            if i==1:
                _crescent(top,line[6]-v*.012,axes,.019,gold,pale)
            _tassel(top,line[-1],length,.015,-v*.22+u*.042*i,cord if i<2 else gold,gold)
    elif role=='tide':
        jewel(1.439,0,.016,.025)
        for s in (-1,1):
            stroke(.0018,(1.437,0),(1.415,.055*s),(1.404,.21*s),(1.377,.279*s))
            jewel(1.383,.234*s,.007,.017)
            stroke(.003,(1.217,.528*s),(1.255,1.167*s),(1.33,.046*s),(1.361,.683*s))
            stroke(.005,(1.342,.465*s),(1.362,.688*s),(1.358,.765*s),(1.388,.789*s))
            stroke(.002,(1.326,.493*s),(1.289,.57*s),(1.305,.741*s),(1.257,.723*s))
            stroke(.003,(1.231,.629*s),(1.259,.845*s),(1.279,.828*s),(1.298,.741*s))
            stroke(.004,(1.096,0),(1.128,.226*s),(1.147,.851*s),(1.189,1.008*s),depth=.017)
            stroke(.006,(1.093,.111*s),(1.113,.228*s),(1.098,.339*s),(1.167,.507*s),depth=.018)
            stroke(.004,(1.078,.02*s),(1.055,.464*s),(1.071,.607*s),(1.044,.814*s),depth=.017)
        _setting(top,belt,axes,.029,.052,gold,palette)
    else:
        jewel(1.443,0,.021,.024)
        for z in (1.378,1.313,1.247,1.181):
            for side in (-1,1):
                knots = [(0,0),(.014,.003),(.022,.01),(.029,.001),(.022,-.008),
                         (.015,-.002),(.012,.002),(.021,.006)]
                top.tube([surface(z+h,side*x*7.2,.013) for x,h in knots],.0026,gold,7)
            jewel(z,0,.007,.009)
        for s in (-1,1):
            stroke(.002,(1.146,.715*s),(1.242,.607*s),(1.342,.939*s),(1.401,.615*s))
            stroke(.004,(1.102,.58*s),(1.128,.719*s),(1.102,1.051*s),(1.077,1.199*s),depth=.016)
            stroke(.003,(1.10,.58*s),(1.144,.81*s),(1.144,.845*s),(1.14,1.007*s),depth=.016)


def drape(role, part, hem, surface):
    """Attach ornaments to both the waist and skirt, following the fabric in a stride."""
    from body import LOOKS
    metal = LOOKS[role][5]
    palette = STONES[role]
    brass,pale,_,ink,_ = palette
    v = (hem(.5,0,.0)-hem(.5,0,.02)).normalized()
    w = UP
    u = v.cross(w)
    axes = u,v,w

    def chain(points,r=.00135):
        part.tube([p+v*r*.7 for p in points],r*1.37,brass,5)
        part.tube(points,r,metal,6)
        for j in range(1,len(points)-1,2):
            part.bead(points[j],(r*1.7,r*1.62,r*1.55),pale,6,True,axes)

    if role=='tide':
        # Silver tracery on the blue basque. Two ridges join over a
        # sapphire on each hip, above the fine chains and pendant.
        for side in (-1,1):
            def armor(f,h,d=0):
                t = side*(.785+h*.745+.104*f)
                end = .362+.161*h+.121*abs(h)**.82
                p = surface(1.077+.014*sin(pi*h), t, .019+d)
                bulge=.009*sin(f*pi)**2 if side<0 else 0
                return p.lerp(hem(end*f,t,.018+bulge+d),min(1,2.6*f))
            grid = [[armor(j/10,i/13) for i in range(-13,14)] for j in range(11)]
            part.join(grid if side<0 else grid[::-1],ink,loop=False)
            part.tube(grid[0],.0021,metal)
            part.tube(grid[-1],.0025,metal)
            part.tube([row[0] for row in grid],.0026,metal)
            part.tube([row[-1] for row in grid],.0016,metal)
            for width,path in [
                (.006,[(.946,.006),(.44,.127),(.88,.571),(.712,.96)]),
                (.003,[(.788,.01),(.281,.079),(.212,.341),(.222,.681)]),
                (.005,[(.917,-.01),(.465,-.261),(.814,-.48),(.469,-.846)]),
                (.004,[(.636,-.615),(.41,-.241),(.233,-.237),(.022,-.08)])]:
                _stitch(part,armor,path,width,metal,pale)
            _setting(part,armor(.631,-.03,.006),axes,.012,.023,metal,palette)

        start = surface(1.060,-.04,.029)
        _setting(part,hem(.139,-.045,.027),axes,.008,.017,metal,palette)
        for tier in range(3):
            path=[]
            first = -.766+.061*tier
            last = -.04+.087*tier
            for j in range(29):
                a=j/28
                f=.29+.082*tier-a*.27+(.166+.112*tier)*sin(a*pi)
                p=hem(f,first*(1-a)+last*a,.023+tier*.003)
                path.append(p.lerp(start, max(0,a-.87)/.13))
            chain(path,.00155)
        strand = [hem(.31+j*.027,-.739,.026) for j in range(20)]
        chain(strand)
        _setting(part,strand[-1],axes,.014,.023,metal,palette)
        outer = [hem(.38+.495*j/30,-.78-.758*j/30,.032) for j in range(31)]
        chain(outer,.00115)
        p=outer[-1]
        _setting(part,p,axes,.011,.021,metal,palette)
        _tassel(part,p-w*.018,.065,.012,-v*.16-u*.16,pale,metal)
    else:
        # Two cream jacket points fall over the flared skirt. Their upper
        # edge disappears under the diagonal leather belt.
        for side in (-1,1):
            def tab(f,h,d=0):
                a=.575+.442*h-.113*f
                t=side*a
                z=1.047-.051*sin(t)+.006*cos(t)
                start=surface(z+.004,t,.013+d)
                end=.34-.122*abs(h+.236)+.079*side
                return start.lerp(hem(end,t,.021+d),f)
            grid=[[tab(j/7,i/10) for i in range(-10,11)] for j in range(8)]
            part.join(grid if side<0 else grid[::-1],LOOKS[role][3],loop=False)
            for edge in (grid[-1],[row[0] for row in grid],[row[-1] for row in grid]):
                part.tube(edge,.0017,metal)
            _stitch(part,tab,[(.85,-.186),(.601,.242),(.83,.567),(.472,.831)],.0025,metal,pale)
            _stitch(part,tab,[(.735,.257),(.737,.446),(.495,.413),(.409,.543)],.003,metal,pale)
        ring = surface(1.099,-.797,.026)
        part.tube([ring+u*(.024*cos(pi*i/12))+w*(.019*sin(pi*i/12)) for i in range(25)],.0035,metal,8)
        # Alternate link orientation so the chain reads from side views too.
        center = hem(.425,-.903,.055)
        for j in range(6):
            p = ring.lerp(center,(j+1.08)/8)
            tangent = (center-ring).normalized()
            side = u if j%2 else (u-v).normalized()
            part.tube([p+side*(.006*cos(pi*i/6))+tangent*(.012*sin(pi*i/6)) for i in range(13)],.002,metal)
        part.tube([p,center+w*.025],.0022,metal)
        _bell(part,center,axes,metal,palette)
