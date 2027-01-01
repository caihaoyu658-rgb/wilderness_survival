import type { Point, SiegeFerry } from '../../../../shared/siege'
import type { Pulse } from './impact'

type Brush=CanvasRenderingContext2D
const quarter=Math.PI/2

// 船边与 HUD 共用攻右守左的读数。铜菱是实际得灯线，不是满环才得灯。
export function ferryGauge(c:Brush,f:SiegeFerry) {
  if (!(f.limit>0 && f.threshold>0)) return
  const {x,y,radius:r}=f
  const sweep=Math.PI*Math.max(-1,Math.min(1,f.charge/f.limit))
  c.save()
  c.translate(x,y)
  c.lineWidth=8
  c.strokeStyle=f.charge>0?'#ff8649':'#5ceafa'
  if (sweep) {
    c.beginPath()
    c.arc(0,0,r,-quarter,-quarter+sweep,sweep<0)
    c.stroke()
  }
  c.strokeStyle='#fff6d7'
  c.lineWidth=4
  c.beginPath()
  c.moveTo(0,-r-7); c.lineTo(0,-r+7); c.stroke()
  for (const sign of [-1,1]) {
    c.save()
    c.rotate(sign*Math.PI*f.threshold/f.limit)
    c.fillStyle=f.leader===(sign>0?'attack':'defend')?'#fff6cb':'#362339'
    c.strokeStyle='#ffcd79'
    c.lineWidth=3
    c.beginPath()
    c.moveTo(0,-r-12); c.lineTo(8,-r); c.lineTo(0,-r+12); c.lineTo(-8,-r)
    c.closePath(); c.fill(); c.stroke()
    c.restore()
  }
  c.restore()
}

// 船头系结，绳尾朝船后分开，随船一起镜像。
export function swallowKnot(c:Brush,x:number,y:number,light:string) {
  c.save()
  c.translate(x,y)
  c.strokeStyle='#ffcf84'
  c.fillStyle='#923e46'
  c.lineWidth=2.5
  c.beginPath()
  c.moveTo(0,0); c.quadraticCurveTo(-17,-2,-37,-9)
  c.lineTo(-28,2); c.lineTo(-39,8); c.quadraticCurveTo(-11,11,0,0)
  c.fill(); c.stroke()
  c.fillStyle=light
  c.beginPath()
  c.moveTo(0,0); c.bezierCurveTo(-30,-4,-12,-29,0,0)
  c.bezierCurveTo(10,-27,27,-6,0,0)
  c.fill(); c.stroke()
  c.restore()
}

// 只沿来袭方向亮起一段切面。挡住的打击向内收成护弧，破防则向外散开。
export function crystalImpact(c:Brush,p:Point,kind:Pulse['kind'],angle:number,t:number,tone:string,quiet:boolean) {
  const guard=kind==='ward', first=kind==='first', light=kind==='tap'
  const ease=quiet?0:1-(1-t)**3
  const r=guard?82-18*ease:59+(light?9:25)*ease
  const arc=guard ? 1.08 : first ? .92 : light ? .32 : .65
  c.save()
  c.translate(p.x,p.y-47)
  c.rotate(angle)
  c.lineCap='round'
  c.lineWidth=light?3:5
  c.strokeStyle=tone
  c.globalAlpha=quiet ? .88 : Math.min(1,(1-t)*1.55)
  c.beginPath()
  c.arc(0,0,r,-arc,arc)
  c.stroke()
  if (guard || first) {
    c.lineWidth=2.5
    c.strokeStyle='#fff8db'
    c.beginPath()
    c.arc(0,0,r-8,-arc*.76,arc*.76)
    if (first) {
      c.moveTo(-r*Math.cos(arc),r*Math.sin(arc))
      c.arc(0,0,r,Math.PI-arc,Math.PI+arc)
    }
    c.stroke()
  }
  if (!quiet) {
    const count=light?1:guard?3:first?7:5
    c.fillStyle=tone
    for (let i=0;i<count;i++) {
      c.save()
      c.rotate(count===1?0:arc*(2*i/(count-1)-1))
      const x=guard?r:r+6+ease*(i%2?10:22)
      const len=(light?7:i%2?8:13)*(1-.65*t)
      c.beginPath()
      c.moveTo(x+len,0); c.lineTo(x,4); c.lineTo(x-len,0); c.lineTo(x,-4)
      c.closePath(); c.fill()
      c.restore()
    }
  }
  c.restore()
}

// 晨晶、落点、命中共用四瓣晶纹。根据相机比例调整线宽，纹样不代表实际攻击半径。
export function seal(c:Brush,p:Point,r:number,color:string,phase:number,line:number) {
  c.save()
  c.translate(p.x,p.y)
  c.scale(1,.58)
  c.rotate(phase)
  c.lineWidth=line
  c.strokeStyle=color
  c.fillStyle='#122942d9'
  c.beginPath()
  for (let i=0;i<4;i++) {
    const a=quarter*i+.21
    c.moveTo(r*Math.cos(a),r*Math.sin(a))
    c.arc(0,0,r,a,a+quarter-.42)
  }
  c.stroke()
  for (let i=0;i<4;i++) {
    c.rotate(quarter)
    c.beginPath()
    c.moveTo(0,-r*1.23)
    c.lineTo(r*.115,-r)
    c.lineTo(0,-r*.77)
    c.lineTo(-r*.115,-r)
    c.closePath()
    c.fill()
    c.stroke()
  }
  c.restore()
}

// 用两侧短弧标记当前覆盖到的单位，保留中间的模型和血条。
export function brackets(c:Brush,p:Point,r:number,color:string,line:number) {
  c.save()
  c.translate(p.x,p.y-18)
  c.lineCap='round'
  c.beginPath()
  for (const a of [0,Math.PI]) {
    c.moveTo(r*Math.cos(a-.57),r*Math.sin(a-.57))
    c.arc(0,0,r,a-.57,a+.57)
  }
  c.strokeStyle='#061429bb'
  c.lineWidth=line*2.2
  c.stroke()
  c.strokeStyle=color
  c.lineWidth=line
  c.stroke()
  c.restore()
}

// 烽台的外圆就是服务器的站位半径。两段琥珀箭头指向各自增援来向。
export function beaconMark(c:Brush,p:Point,r:number,progress:number,lit:boolean,phase:number,east:boolean) {
  const hue=lit?'#6cffe0':'#ffb557'
  c.save()
  c.translate(p.x,p.y)
  c.fillStyle=lit?'#084f5499':'#381826b0'
  c.strokeStyle=hue
  c.lineWidth=3
  c.beginPath()
  c.arc(0,0,r,0,Math.PI*2)
  c.fill()
  c.stroke()
  if (progress>0) {
    c.beginPath()
    c.arc(0,0,r-6,-quarter,-quarter+Math.PI*2*progress)
    c.strokeStyle='#fff9cd'
    c.lineWidth=5
    c.stroke()
  }
  if (!lit) {
    c.save()
    if (east) c.scale(-1,1)
    c.lineWidth=4
    for (let i=0;i<2;i++) {
      const x=-r-12-12*i+4*Math.sin(phase*2)
      c.beginPath()
      c.moveTo(x-9,-10); c.lineTo(x,0); c.lineTo(x-9,10)
      c.stroke()
    }
    c.restore()
  }
  // 深色铜座与双色晶芯；低动态档只保留静态菱形和真实进度。
  c.fillStyle='#10203a'
  c.strokeStyle=hue
  c.lineWidth=2.5
  c.beginPath()
  c.moveTo(-22,0); c.lineTo(0,10); c.lineTo(22,0)
  c.lineTo(14,17); c.lineTo(0,22); c.lineTo(-14,17); c.closePath()
  c.fill(); c.stroke()
  c.translate(0,-15+3*Math.sin(phase))
  c.beginPath()
  c.moveTo(0,-23); c.lineTo(13,0); c.lineTo(0,16); c.lineTo(-13,0); c.closePath()
  c.fillStyle=lit?'#36caca':'#e26534'
  c.fill(); c.stroke()
  c.beginPath()
  c.moveTo(0,-22); c.lineTo(11,0); c.lineTo(0,12); c.lineTo(-4,-1); c.closePath()
  c.fillStyle=lit?'#cdfff3':'#fff2a1'
  c.fill()
  c.restore()
}

// 斩击的尖角随命中方向张开；使用一个路径，不为每颗火星创建对象。
export function impactSpark(c:Brush,x:number,y:number,angle:number,t:number,hue:string,heavy:boolean) {
  if (t>=.65) return
  const f=t/.65
  c.save()
  c.translate(x,y-20)
  c.rotate(angle)
  c.globalAlpha*=1-f*f
  const reach=(heavy?82:44)*(.5+.5*f)
  c.fillStyle=hue
  c.beginPath()
  for (let i=0;i<8;i++) {
    const tip=reach*(i%2?.52:i%4?.76:1)
    const root=tip*f, half=(heavy?7:4)*(1-f)
    c.moveTo(root,-half); c.lineTo(tip,0); c.lineTo(root,half); c.closePath()
    c.rotate(quarter/2)
  }
  c.fill()
  c.fillStyle='#fffce1'
  c.beginPath()
  c.arc(0,0,(heavy?14:8)*(1-f),0,Math.PI*2)
  c.fill()
  c.restore()
}

// 近战使用朝向来袭方向的短弧，不再让爪击也发射光球。
export function slash(c:Brush,source:Point,target:Point,progress:number,color:string) {
  c.save()
  c.translate(target.x,target.y-20)
  c.rotate(Math.atan2(source.y-target.y,source.x-target.x))
  const a=(progress-.5)*1.6
  c.beginPath()
  c.arc(0,0,35,a-1.25,a+.8)
  c.quadraticCurveTo(10,0,35*Math.cos(a-1.25),35*Math.sin(a-1.25))
  c.fillStyle=color
  c.fill()
  c.lineWidth=2
  c.strokeStyle='#fff3bc'
  c.stroke()
  c.restore()
}

// 晨晶在图集里的菱形晶面，不包括底座和两侧金边。坐标以 137 宽的精灵锚点为原点。
const fractures=[
  [[-17,-71],[-7,-69],[0,-74],[4,-63],[11,-61]],
  [[24,-73],[16,-68],[14,-60],[4,-55],[8,-42],[3,-34]],
  [[0,-74],[7,-80],[3,-91],[6,-96]],
  [[4,-55],[-5,-56],[-7,-46],[-11,-48]],
  [[8,-42],[13,-38],[9,-30]],
] as const

export function crystalScars(c:Brush,x:number,y:number,level:number) {
  if (!level) return
  c.save()
  c.translate(x,y)
  c.lineJoin='round'
  c.lineCap='round'
  c.beginPath()
  const count=level===1?1:level===2?3:5
  for (let i=0;i<count;i++) {
    const path=fractures[i]!
    c.moveTo(path[0][0],path[0][1])
    for (let j=1;j<path.length;j++) c.lineTo(path[j]![0],path[j]![1])
  }
  c.lineWidth=3.4
  c.strokeStyle='#071834db'
  c.stroke()
  c.lineWidth=1.45
  c.strokeStyle=level===3?'#ffb17d':'#c9ffff'
  c.stroke()
  c.restore()
}

// 火炮保留高抛弧线，冰塔和星矢塔使用两种不同的弹头。按轨迹切线旋转。
export function shot(c:Brush,x:number,y:number,dx:number,dy:number,kind:string,color:string) {
  c.save()
  c.translate(x,y)
  c.rotate(Math.atan2(dy,dx))
  const ice=kind==='frost', fire=kind==='flare'
  const tail=fire?21:ice?25:34
  const width=fire?7:ice?5:3
  c.beginPath()
  c.moveTo(-tail,0)
  c.lineTo(-3,-width)
  c.lineTo(8,0)
  c.lineTo(-3,width)
  c.closePath()
  c.fillStyle=color
  c.fill()
  c.fillStyle='#fffbe5'
  c.beginPath()
  if (fire) {
    c.arc(0,0,5.5,0,Math.PI*2)
  } else {
    c.moveTo(-tail*.68,0)
    c.lineTo(-1,-width*.55)
    c.lineTo(7,0)
    c.lineTo(-1,width*.55)
    c.closePath()
  }
  c.fill()
  if (ice) {
    c.beginPath()
    c.moveTo(-12,-7); c.lineTo(-6,0); c.lineTo(-12,7)
    c.strokeStyle='#b9f7ff'
    c.lineWidth=2
    c.stroke()
  }
  c.restore()
}

// 重型单位落足的尘土固定在接地点，不能黏在移动中的脚上。
export function footDust(c:Brush,at:Point,t:number) {
  c.save()
  c.globalAlpha=.43*(1-t)
  c.fillStyle='#f0c793'
  for (let i=-1;i<=1;i++) {
    c.beginPath()
    c.ellipse(at.x+i*(6+17*t),at.y+6-10*t,6+6*t,3+4*t,0,0,Math.PI*2)
    c.fill()
  }
  c.restore()
}

export function rubble(c:Brush,at:Point,color:string,t:number) {
  c.save()
  c.translate(at.x,at.y)
  c.globalAlpha=Math.min(.74,t*5,(1-t)*1.7)
  c.fillStyle='#271e29b8'
  c.beginPath()
  c.ellipse(0,0,36,14,0,0,Math.PI*2)
  c.fill()
  for (let i=0;i<6;i++) {
    const x=Math.cos(i*2.4)*(13+3*i), y=Math.sin(i*2.4)*8
    c.fillStyle=i%2?'#615369':'#473b48'
    c.beginPath()
    c.moveTo(x-6,y+1)
    c.lineTo(x-3,y-6-i%3)
    c.lineTo(x+5,y-4)
    c.lineTo(x+7,y+3)
    c.closePath()
    c.fill()
    c.fillStyle=i%3===0?color:'#af977e'
    c.fillRect(x-2,y-5,6,2)
  }
  c.restore()
}
