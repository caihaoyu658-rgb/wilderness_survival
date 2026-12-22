import type { SiegeInit } from '../../../../shared/siege'
import { boundsOf, region } from './cards'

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
}
