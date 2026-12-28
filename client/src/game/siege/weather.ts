import type { SiegeInit } from '../../../../shared/siege'

type Brush=CanvasRenderingContext2D
type View={left:number;top:number;width:number;height:number}

// 只覆盖服务端原有掩体，不在可行走区域伪造新的障碍。折面和光晕在建图时烘焙。
export function paintOutposts(c:Brush, init:SiegeInit) {
  const theme=init.variant??init.map
  if(theme<3) return
  for (const [index,box] of init.obstacles.entries()) {
    const {x,y,w,h}=box
    if (w<100 || h<80 || (theme===5 && index%3!==0)) continue
    c.save()
    c.translate(x+w/2,y+h*.63)
    c.scale(Math.min(w,h)/100,Math.min(w,h)/100)
    if(x>800) c.scale(-1,1)
    const facet=(color:string,...p:number[])=>{
      c.fillStyle=color
      c.beginPath()
      c.moveTo(p[0],p[1])
      for(let i=2;i<p.length;i+=2) c.lineTo(p[i],p[i+1])
      c.closePath()
      c.fill()
    }
    c.fillStyle='#06132e69'
    c.beginPath(); c.ellipse(0,10,45,16,0,0,2*Math.PI); c.fill()
    if(theme===3) {
      for (const [dx,scale,tilt] of [[-24,.6,-.4],[23,.76,.36],[0,1.1,.08]]) {
        c.save()
        c.translate(dx,5); c.rotate(tilt); c.scale(scale,scale)
        facet('#489cca',-16,-2,-13,-46,0,-72,16,-48,14,0,0,10)
        facet('#c3f8ff',-16,-2,-13,-46,0,-31,0,10)
        facet('#62daee',0,-31,16,-48,14,0,0,10)
        facet('#fcffff',-13,-46,0,-72,0,-31)
        facet('#9befff',0,-72,16,-48,0,-31)
        c.restore()
      }
    } else if(theme===4) {
      // 双塔门与悬在门楣上的太阳徽记。
      for(const dx of [-22,22]) {
        c.save()
        c.translate(dx,0)
        facet('#83432b',-18,11,-10,-45,10,-45,18,11)
        facet('#df9e50',-18,11,-10,-45,2,-45,6,11)
        facet('#ffd083',-15,-48,15,-48,11,-41,-12,-41)
        c.fillStyle='#813121'
        c.fillRect(-6,-34,4,22)
        c.restore()
      }
      facet('#efa652',-40,-55,40,-55,34,-45,-34,-45)
      facet('#92432c',-9,-51,0,-67,9,-51,0,-38)
      facet('#ffdf81',-5,-51,0,-60,5,-51,0,-43)
    } else {
      facet('#121a43',-24,9,-12,-40,12,-40,24,9)
      facet('#5862a9',-19,6,-11,-38,0,-38,0,10)
      facet('#232842',-21,-44,21,-44,15,-34,-15,-34)
      c.fillStyle='#ffcd68';c.fillRect(-12,-65,24,21)
      c.fillStyle='#fffaac';c.fillRect(-5,-65,10,21)
      facet('#212043',-23,-65,0,-84,23,-65)
      const glow=c.createRadialGradient(0,-54,2,0,-54,64)
      glow.addColorStop(0,'#ffef9bcf');glow.addColorStop(1,'#ffb23500')
      c.fillStyle=glow;c.fillRect(-64,-118,128,128)
    }
    c.restore()
  }
}

// 帧内只做定长路径绘制，无粒子数组、随机数或渐变分配。
export function weather(c:Brush, view:View, theme:number, now:number) {
  const night=theme===5, sand=theme===4
  const wind=sand ? 1.6 : theme===3 ? .32 : .1
  c.save()
  c.translate(view.left,view.top)
  c.scale(view.width/1600,view.height/1000)
  for (let layer=1;layer<=2;layer++) {
    const t=now*layer*.035
    c.beginPath()
    for(let i=1;i<=27;i++){
      const x=(i*547+wind*t+Math.sin(t/24+i)*14+1620)%1620-10
      const y=(i*379+(night||theme===2?1000-t%1000:theme===3?t:0)+Math.sin(i+t/38)*9+1000)%1000
      c.moveTo(x,y)
      if(sand) c.quadraticCurveTo(x+16,y-3,x+27+layer*8,y)
      else if(theme===1) c.lineTo(x+8,y+3)
      else c.lineTo(x+layer,y+(night?1:layer*2))
    }
    c.lineCap='round'
    c.lineWidth=layer*1.7
    c.globalAlpha=night ? .52+.22*Math.cos(t/17) : .2+layer*.1
    c.strokeStyle=night?'#fff293':theme===2?'#ffb85f':sand?'#ffeba1':theme===3?'#ebffff':'#ffc3d1'
    c.stroke()
  }
  c.restore()
}
