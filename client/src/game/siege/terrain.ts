import type { SiegeInit } from '../../../../shared/siege'
import { boundsOf, region } from './cards'
import { paintOutposts } from './weather'

// 各地块切线分别是河岸、桥头和熔岩走廊边缘，与服务端地表矩形对齐。
// 保持中心战斗区比例，额外的空间留给两侧港湾和南北工坊。
export function paintTerrain(canvas:HTMLCanvasElement, init:SiegeInit, art:Record<string,HTMLImageElement>) {
  const b=boundsOf(init), isles=init.map===1
  canvas.width=b.w
  canvas.height=b.h
  const ctx=canvas.getContext('2d',{alpha:false})!
  const map=art.map!
  ctx.translate(-b.x,-b.y)
  ctx.imageSmoothingQuality='high'
  if(!init.bounds) ctx.drawImage(map,0,0,b.w,b.h)
  else {
    const sx=isles?[0,372,494,714,886,1106,1228,1600]:[0,1600]
    const dx=isles?[b.x,316,500,673,927,1100,1284,b.x+b.w]:[b.x,b.x+b.w]
    const sy=isles?[0,1000]:[0,240,770,1000]
    const dy=isles?[b.y,b.y+b.h]:[b.y,240,770,b.y+b.h]
    const u=map.width/1600,v=map.height/1000
    for(let i=1;i<sx.length;i++) for(let j=1;j<sy.length;j++) {
      ctx.drawImage(map,sx[i-1]!*u,sy[j-1]!*v,(sx[i]!-sx[i-1]!)*u,(sy[j]!-sy[j-1]!)*v,
        dx[i-1]!,dy[j-1]!,dx[i]!-dx[i-1]!,dy[j]!-dy[j-1]!)
    }
  }
  for (const [i,{x,y,w,h}] of init.obstacles.entries()) {
    const large=init.bounds && (isles?[6,7,8,9]:[6,7,14,15]).includes(i)
    const kind=large ? (isles?'sakura':'drill') : isles ? (i%2?'grove':'ruin') : (i%2?'forge':'basalt')
    const r=region(kind)
    const nx=large ? 1 : Math.max(1,Math.round(w/115))
    const ny=large ? 1 : Math.max(1,Math.round(h/104))
    ctx.save()
    ctx.fillStyle='#21112975'
    ctx.shadowColor='#120922aa'
    ctx.shadowBlur=13
    ctx.beginPath()
    ctx.roundRect(x+3,y+6,w,h,16)
    ctx.fill()
    ctx.restore()
    for(let j=0;j<ny;j++) for(let col=0;col<nx;col++) {
      const a=w/nx, h1=h/ny
      ctx.save()
      ctx.translate(x+a*(col+.5), y+h1*(j+.5)-7)
      if (x>800) ctx.scale(-1,1)
      ctx.drawImage(art[r.file]!,r.x,r.y,r.w,r.h,-a*.59,-h1*.67,a*1.18,h1*1.34)
      ctx.restore()
    }
  }
  // 地貌色调和微光只烘焙一次，不在每帧重画，也不影响单位和技能颜色。
  if (init.variant && init.variant>=3) {
    const ice=init.variant===3, night=init.variant===5
    ctx.save()
    const grade=ctx.createLinearGradient(b.x,b.y,b.x+b.w,b.y+b.h)
    grade.addColorStop(0,night?'#2c286b':ice?'#91fbff':'#f7b24c')
    grade.addColorStop(.55,night?'#22537a':ice?'#578be3':'#df733d')
    grade.addColorStop(1,night?'#642e82':ice?'#cbfaff':'#ffda70')
    ctx.globalCompositeOperation='color'
    ctx.globalAlpha=night ? .74 : .61
    ctx.fillStyle=grade
    ctx.fillRect(b.x,b.y,b.w,b.h)
    ctx.globalCompositeOperation='source-over'
    ctx.globalAlpha=1
    ctx.fillStyle=night?'#080e39a0':ice?'#ccffff33':'#ffb54826'
    ctx.fillRect(b.x,b.y,b.w,b.h)
    ctx.fillStyle=night?'#fff7a2b0':ice?'#f6ffffc9':'#ffe7b985'
    for(let i=1;i<=275;i++){
      const x=b.x+(i*1493)%b.w, y=b.y+(i*97+i*i*11)%b.h
      const r=1+i%3
      ctx.fillRect(x,y,ice||night?r:r*3,r)
      if (night && !(i%7)) ctx.fillRect(x-4,y+1,10,1)
    }
    ctx.restore()
    paintOutposts(ctx,init)
  }
  // 障碍轮廓最后绘制，避免夜色与塔楼装饰覆盖协作版的范围提示。
  ctx.save()
  for(const {x,y,w,h} of init.obstacles) {
    ctx.beginPath()
    ctx.roundRect(x,y,w,h,5)
    ctx.strokeStyle='#21162c'
    ctx.lineWidth=7
    ctx.stroke()
    ctx.strokeStyle='#ffce80'
    ctx.lineWidth=3
    ctx.stroke()
  }
  ctx.restore()
}
