"""Procedural face paint for the head UVs. Dimensions below are in millimetres.
The swatches, eyelids, iris optics and lip contours are part of the model.
No reference images or external files are sampled at run time.
"""
import bpy
import numpy as np


def colour(code):
    return np.array(tuple(bytes.fromhex(code)), dtype='f') / 255.


def ramp(x):
    t = np.clip(x, 0., 1.)
    return t*t*(3.-2.*t)


def gaussian(x, y):
    return np.exp(-np.square(x) - np.square(y))


def atlas(role):
    # Iris shadow, centre, lower rim, transmitted light, brow, lip, cheek, skin.
    dark, iris, rim, glow, brow, lipstick, cheek, skin = {
        'ember': ('421129','ad2534','fa7734','ffe58b','572435','a5273c','e25660','ffdfd0'),
        'tide': ('16193b','17579b','23beff','b9f8ff','564063','a53d5c','e67596','fce3e0'),
        'kestrel': ('073334','00765a','35d7a0','c9ff8b','804529','b44136','ed7163','ffddc5')
    }[role]
    hot, blue = role == 'ember', role == 'tide'
    size = 1024
    s = (np.arange(size, dtype='f')+.5)/size
    xx, zz = np.meshgrid(204*s-102,204*s-138)
    pixels = np.empty((size,size,4), dtype='f')
    pixels[:,:,:3] = colour(skin)
    pixels[:,:,3] = 1
    paint = pixels[:,:,:3]

    def layer(hue, opacity):
        c = colour(hue) if isinstance(hue, str) else hue
        paint[:] += np.clip(opacity, 0, 1)[:,:,None]*(c-paint)

    # Face planes, temple shade, soft peach contouring, nose and philtrum.
    x, z = np.abs(xx), zz
    def mist(cx,cz,w,h):
        return gaussian((x-cx)/w,(z-cz)/h)

    layer('a75568', .43*ramp((x-46)/56) + .4*ramp((z+9)/55))
    layer('a34f59', .21*ramp((-z-95)/38))
    layer('ffece0', .54*mist(0,-68,39,45))
    layer(cheek, .34*mist(56,-50,29,16) + .2*mist(61,-41,25,9))
    layer('fff3df', .27*mist(38,-50,12,5))
    layer('a54355', .39*mist(46,-12,29,13) + .27*mist(70,-22,17,11))
    layer('8d4659', .29*mist(15,-21,9,14))
    layer('c0575c', .32*mist(0,-62,12,9)+.19*mist(7,-46,7,18))
    layer('fff1df', .51*mist(0,-41,3,12))
    layer('b45355', .36*mist(0,-66,6,3))
    layer('8b4248', .75*mist(6,-64,1.6,.95))
    layer('fff7ef', .97*gaussian((xx+1.4)/1.8,(z+59)/1.3))
    layer('c7787d', .32*mist(0,-77,2,4))
    layer('b05a5f', .26*mist(0,-99,13,3))
    layer('fff3e6', .33*mist(0,-109,15,6))
    # Lips wrap around the face. An asymmetrical smile, double arch and gloss.
    lip_area = np.s_[160:355,292:732]
    paint = pixels[lip_area][:,:,:3]
    x, z = xx[lip_area], zz[lip_area]
    width = 23 if hot else 21.4 if blue else 24.5
    t = x/width
    volume = np.clip(1.-t*t,0.,1.)
    seam = -88 + (3.1 if hot else 1.65 if blue else 4.7)*t*t + (1.1 if hot else .4)*t
    seam += .9*np.exp(-np.square(t/.21)) - .44*np.exp(-np.square((abs(t)-.5)/.18))
    top = seam + volume*(4.8-1.3*np.exp(-np.square(t/.13)))
    low = seam - volume**.8*(6.7 if blue else 6.0)
    mask = ramp((1-abs(t))/.065)
    layer(cheek, .46*gaussian(t/.89,(z+87)/8))
    layer(lipstick, .82*mask*ramp((top-z+2)/3.5)*ramp((z-low+1.65)/3))
    layer('ff9390' if not blue else 'fc97aa', .89*mask*ramp((z-low+1.9)/3)*ramp((seam-z-.3)/3.1))
    layer('6a182f', .93*mask*np.exp(-np.square((z-seam)/1.05)))
    layer('260d1a', .89*gaussian((abs(t)-.88)/.11,(z-seam)/1.1))
    if not hot:
        layer('ffe6cf',.84*gaussian(t/.33,(z-seam+.55)/.92))
    layer('fff4e9',.89*gaussian((t+.14)/.23,(z+91.8-.4*t)/.68))
    layer('fff4f2',.72*gaussian((t-.16)/.065,(z+91.7)/.65))

    # The upper arc, lashes, limbal ring and catch lights use a common eye axis.
    eyes = np.s_[455:815,:]
    paint = pixels[eyes][:,:,:3]
    signed, z = xx[eyes],zz[eyes]
    x = abs(signed)
    u = (x-18)/51
    v = np.clip(u,0.,1.)
    arch = np.maximum(np.sin(np.pi*v),0.)**.79
    edge = -31.2 + (10.3 if hot else 6.1 if blue else 8.0)*v
    top = edge + (9. if hot else 11.2 if blue else 10.5)*arch
    bottom = edge - (8.7 if hot else 9.5)*arch
    clip = ramp(u*60)*ramp((1-u)*60)
    layer('994355', .47*np.exp(-np.square((z-top-3.4)/4.7))*clip)
    layer('773648', .44*np.exp(-np.square((z-top-6.2)/.84))*clip*arch)
    layer('ffddce', .5*np.exp(-np.square((z-top-4.5)/.74))*clip*arch)
    layer('b24d58', .52*np.exp(-np.square((z-bottom+1.3)/3.8))*clip)
    layer('ffdccc', .55*np.exp(-np.square((z-bottom+3)/1.05))*arch)
    opening = clip*ramp((top-z+.2)*2)*ramp((z-bottom+.35)*2)
    layer('fff7ec',opening)
    layer('81728c', opening*(.76*ramp((z-top+10)/9)+.46*(1-arch)))
    layer('c7877e', opening*ramp((abs(v-.5)-.28)/.2))

    dx = (x-42.9 + np.sign(signed)*.52)/12.3
    dy = (z+(24.2 if hot else 25.1))/13.5
    r = np.hypot(dx,dy)
    a = np.arctan2(dy,dx)
    circle = opening*ramp((1.-r)*34)
    layer('201120' if hot else '151127', circle)
    layer(dark, circle*ramp((.96-r)*14))
    layer(iris,circle*ramp((.90-r)*20)*ramp((.36-dy)*1.9))
    layer(rim,circle*ramp((.83-r)*12)*ramp((-dy+.08)*1.3))
    # Radial filaments, a caustic crescent and a halo bordering the pupil.
    grain = .43 + .27*np.cos(37*a+np.sin(a*11)) + .16*np.cos(61*a+r*5) + .14*np.sin(89*a)
    layer(glow, circle*grain*.65*ramp((.85-r)*18)*ramp((r-.4)*10)*ramp((.25-dy)*1.6))
    layer(glow, circle*.68*np.exp(-np.square((r-.73)/.085))*ramp(-dy*1.4))
    pupil = np.hypot(dx*1.28,(dy-.048)*.82)
    layer(dark, circle*ramp((.55-pupil)*10))
    layer('170f25', circle*ramp((.44-pupil)*27))
    layer('74416e', circle*.48*gaussian(dx/.18,(dy+.26)/.17))
    layer('22142c', .85*opening*ramp((z-top+7.)/6.6))
    def glint(px,py,rx,ry,shade,strength=1,exponent=1):
        d = ((dx-px*np.sign(signed))/rx)**2 + ((dy-py)/ry)**2
        layer(shade,opening*strength*np.exp(-d**exponent))

    glint(-.51,.3,.4,.28,glow,.58)
    glint(-.48,.31,.17,.155,'fffdf5',1,3)
    glint(-.69,.10,.074,.075,'fffaf7')
    glint(.42,-.48,.15,.115,glow,1,3)
    glint(.57,-.27,.065,.09,'fffdfa')
    glint(-.27,-.6,.081,.059,'fff4ff')
    # A slim wing, individual tapered lashes and softer lower lash line.
    liner = '281120' if hot else '251627' if blue else '341622'
    def stroke(y, radius, opacity, shade):
        layer(shade,opacity*ramp((radius-abs(z-y)+.32)/.61))

    stroke(top+.9, .37+2.4*arch+.68*v, clip, liner)
    stroke(bottom,.29+.6*v,clip*(.24+.73*v),'642637')
    stroke(top+1.65, .55*arch,clip*.46,'75414c')
    for i in range(7):
        p = .57+i*.061
        k = (u-p)/(.048+.013*i)
        extent = np.clip(k,0.,1.)
        y0 = -31.2+(10.3 if hot else 6.1 if blue else 8)*p
        y0 += (9 if hot else 11.2 if blue else 10.5)*np.sin(np.pi*p)**.79
        stroke(y0+1.6+extent*(3.1+.4*i)-np.sin(extent*np.pi)*1.03,
               (.83+.065*i)*(1-extent),ramp(k*18)*ramp((1-k)*18),liner)
    wing = np.clip((u-.84)/.38,0.,1.)
    stroke(-31.2+(10.3 if hot else 6.1 if blue else 8)+3.5+wing*4.4-2*np.sin(wing*np.pi),
           3.25*(1-wing),ramp((u-.84)*26)*ramp((1.22-u)*36),liner)
    for i in range(5):
        p = .59+.077*i
        k = (u-p)/(.055+.009*i)
        y0 = -31.2+(10.3 if hot else 6.1 if blue else 8)*p-(8.7 if hot else 9.5)*np.sin(np.pi*p)**.79
        stroke(y0-k*2.6, .61*(1-k),ramp(k*21)*ramp((1-k)*18)*.9,'562437')
    # Distinctive brow tension and finely separated tips.
    b = np.clip((x-12)/60,0.,1.)
    y0 = (-4.6 if hot else .4)+np.sin(b*2.56)*(10.5 if hot else 7.6) - 4*b**4
    stroke(y0, (1.95+1.5*np.sin(b*4.1))*(1-b**2),ramp(b*9)*.92,brow)
    for i in range(4):
        stroke(y0 + (i-2)*1.35 + np.sin(b*5+i*.3)*.6,
               (1.-b)*.44,ramp(b*16)*ramp((1-b)*6)*.55,brow)

    image = bpy.data.images.new(role+' • Makeup',width=size,height=size,alpha=False)
    image.pixels.foreach_set(pixels.ravel())
    image.update()
    image.pack()
    return image
