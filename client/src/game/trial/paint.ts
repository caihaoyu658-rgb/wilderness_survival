import { heroSheet, HERO_SIZE } from '../heroes'
import { renderMonster } from '../monsters'
import { lightEffects, feedback } from '../feedback'
import { presets } from '../quality'
import { blastRadius, side, type Point, type TrialRun } from './run'

const turn=Math.PI*2
function floorTile() {
  const tile=document.createElement('canvas')
  tile.width=tile.height=side
  const ctx=tile.getContext('2d')!
  const shade=ctx.createRadialGradient(270,240,40,270,270,360)
  shade.addColorStop(0,'#235054')
  shade.addColorStop(.8,'#132e3e')
  shade.addColorStop(1,'#08192b')
  ctx.fillStyle=shade
  ctx.fillRect(0,0,side,side)
  // 缓存地面草叶、石砖与中央封印，不需要外部素材或逐帧生成纹理。
  for(let i=0;i<480;i++) {
    const x=i*181%side,y=(i*213+i*i*7)%side
    ctx.fillStyle=i%2?'#80c99e1c':'#061a2c3d'
    ctx.fillRect(x,y,3+i%7,2)
    ctx.fillRect(x+3,y-2,2,3)
  }
  ctx.strokeStyle='#7fe6c52e'
  for (const r of [80,88,185,190]) {
    ctx.beginPath();ctx.arc(270,270,r,0,turn);ctx.stroke()
  }
  ctx.translate(270,270)
  for(let i=0;i<12;i++) {
    ctx.rotate(turn/12)
    ctx.strokeRect(-4,178,8,18)
    ctx.beginPath();ctx.moveTo(0,78);ctx.lineTo(44,0);ctx.lineTo(0,-78);ctx.stroke()
  }
  return tile
}

export function painter(canvas:HTMLCanvasElement) {
  const c=canvas.getContext('2d',{alpha:false})!
  const floor=floorTile(), fox=heroSheet('fox')
  const bodies={slime:renderMonster('slime'),wolf:renderMonster('wolf'),golem:renderMonster('golem')}
  function disk(p:Point,r:number,fill:string,outline?:string) {
    c.beginPath();c.arc(p.x,p.y,r,0,turn)
    c.fillStyle=fill;c.fill()
    if (outline) { c.strokeStyle=outline;c.lineWidth=2;c.stroke() }
  }
  return (run:TrialRun,stick?:{start:Point;end:Point})=>{
    const px=Math.round(side*presets[feedback.quality].scale)
    if (canvas.width!==px || canvas.height!==px) canvas.width=canvas.height=px
    c.setTransform(px/side,0,0,px/side,0,0)
    c.imageSmoothingEnabled=false
    c.drawImage(floor,0,0)
    const simple=lightEffects()
    if (!simple) {
      for (let i=0;i<presets[feedback.quality].particles;i++) {
        const x=(i*157+run.elapsed*6)%side, y=(i*117+run.elapsed*12)%side
        c.fillStyle=i%2?'#ffe48c9c':'#9ff2da6e'
        c.fillRect(x,y,2,2)
      }
    }
    const blast=run.blast
    if (blast) {
      disk(blast,blastRadius,'#f5454236','#ff8e73')
      disk(blast,blastRadius*(1-blast.left),'#ff68478a')
    }
    for (const m of run.enemies) {
      const boss=m.kind==='golem', s=boss?82:42
      c.save()
      c.translate(m.x,m.y)
      if (m.x>run.hero.x) c.scale(-1,1)
      c.drawImage(bodies[m.kind],-s/2,-s/2,s,s)
      c.restore()
      if (m.flash>0 && !simple) disk(m,s*.32,'#fff5bd55')
      if (m.slow>0) disk(m,s*.36,'#85ddff28','#a2e4ff')
      if (boss || m.hp<m.max) {
        const top=Math.max(4,m.y-s*.5)
        c.fillStyle='#0e1923';c.fillRect(m.x-s*.4,top,s*.8,4)
        c.fillStyle=boss?'#ff9177':'#ffcd87';c.fillRect(m.x-s*.4,top,s*.8*m.hp/m.max,4)
      }
    }
    const hero=run.hero
    disk(hero,21,run.invulnerable>0?'#ff947866':'#80edd52b',run.invulnerable>0?'#ff9b74':'#72ffdf')
    c.beginPath()
    c.ellipse(hero.x,hero.y+16,24,9,0,0,Math.PI*2)
    c.strokeStyle='#142035';c.lineWidth=5;c.stroke()
    c.strokeStyle='#ffed79';c.lineWidth=2.5;c.stroke()
    const pose=run.firing>0?9:run.moving?2+Math.floor(run.elapsed*10)%6:0
    c.save()
    c.translate(hero.x,hero.y);c.scale(run.face,1)
    c.drawImage(fox,pose*HERO_SIZE,0,HERO_SIZE,HERO_SIZE,-23,-25,46,46)
    c.restore()
    c.lineWidth=3;c.strokeStyle='#ffdf98'
    c.beginPath()
    for(const a of run.arrows) {
      c.moveTo(a.x,a.y);c.lineTo(a.x-a.vx*.03,a.y-a.vy*.03)
    }
    c.stroke()
    c.strokeStyle='#92f4ff'
    for(const {a,b} of run.arcs) {
      c.beginPath();c.moveTo(a.x,a.y);c.lineTo((a.x+b.x)/2+9,(a.y+b.y)/2-9);c.lineTo(b.x,b.y);c.stroke()
    }
    if (stick) {
      disk(stick.start,33,'#10233977','#ffffff77')
      disk(stick.end,13,'#fff3d59c')
    }
  }
}
