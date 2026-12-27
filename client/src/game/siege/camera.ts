import type { Point, SiegeInit, SiegeObstacle } from '../../../../shared/siege'

export const core = { x:800, y:500 }
export const boundsOf = (init:SiegeInit) => init.bounds ?? {x:0,y:0,w:1600,h:1000}

/** 画布始终使用 1600×1000 逻辑像素。指针、预览和战场共用这一组坐标变换。 */
export class SiegeCamera {
  readonly bounds: SiegeObstacle
  readonly minZoom:number
  private readonly defender:boolean
  private hero:Point=core
  private peek?: {id:string|number;at:number;left:number;top:number;zoom:number;following:boolean}
  zoom=1
  following=false
  left=0
  top=0

  constructor(init:SiegeInit) {
    this.bounds=boundsOf(init)
    this.minZoom=Math.max(1600/this.bounds.w,1000/this.bounds.h)
    this.defender=init.self!==init.attacker
    this.reset()
    if(!this.defender) this.fit()
  }

  get width() {return 1600/this.zoom}
  get height() {return 1000/this.zoom}
  private position(x:number,y:number) {
    const b=this.bounds
    this.left=Math.max(b.x,Math.min(b.x+b.w-this.width,x))
    this.top=Math.max(b.y,Math.min(b.y+b.h-this.height,y))
  }
  private center(p:Point) {this.position(p.x-this.width/2,p.y-this.height/2)}

  world(p:Point):Point {
    return {x:this.left+p.x/this.zoom,y:this.top+p.y/this.zoom}
  }
  target(p:Point):Point {
    const at=this.world(p)
    return {x:Math.round(at.x),y:Math.round(at.y)}
  }
  // 先推进本帧跟随镜头，再用与松手提交相同的变换投影准星。触屏瞄准时不传跟随目标。
  frameCursor(screen:Point|undefined,dt:number,follow?:Point) {
    if (follow) this.track(follow,dt)
    return screen && this.target(screen)
  }
  /** 短按固定镜头，长按只是侦察。键盘与触屏共享同一份快照，旧按键松开不能打断新手势。 */
  scout(p:Point,id?:string|number,now=performance.now()) {
    const {left,top,zoom,following}=this.peek ?? this
    const b=this.bounds
    this.jump((p.x-b.x)/b.w,(p.y-b.y)/b.h)
    if (id!==undefined) this.peek={id,at:now,left,top,zoom,following}
  }
  isScouting(now:number) { return !!this.peek && now-this.peek.at>=280 }
  followScout(p:Point,now:number) {
    if (this.isScouting(now)) this.center(p)
  }
  keepView() { this.peek=undefined }
  releaseScout(id?:string|number,cancel=false,now=performance.now()) {
    const saved=this.peek
    if (!saved || (id!==undefined && saved.id!==id)) return
    const restore=cancel || this.isScouting(now)
    this.keepView()
    if (!restore) return
    this.zoom=saved.zoom
    this.following=saved.following
    if (this.following) this.center(this.hero)
    else this.position(saved.left,saved.top)
  }
  reset() {
    this.keepView()
    this.following=this.defender
    this.zoom=Math.max(this.minZoom,this.defender ? .9 : 1)
    this.center(this.defender?this.hero:core)
  }
  fit() {
    this.keepView()
    this.following=false
    this.zoom=this.minZoom
    this.center(core)
  }
  track(p:Point,dt:number) {
    this.hero=p
    if(!this.following) return
    const speed=1-Math.exp(-dt/94)
    this.position(this.left+(p.x-this.left-this.width/2)*speed,this.top+(p.y-this.top-this.height/2)*speed)
  }
  jump(fx:number,fy:number) {
    this.keepView()
    this.following=false
    if(this.zoom===this.minZoom) this.zoom=1
    const b=this.bounds
    this.center({x:b.x+fx*b.w,y:b.y+fy*b.h})
  }
  pan(dx:number,dy:number) {
    this.keepView()
    this.following=false
    this.position(this.left-dx/this.zoom,this.top-dy/this.zoom)
  }
  zoomBy(factor:number,p:Point=core) {
    this.keepView()
    const anchor=this.world(p)
    this.zoom=Math.max(this.minZoom,Math.min(2,factor*this.zoom))
    if(this.following) this.center(this.hero)
    else this.position(anchor.x-p.x/this.zoom,anchor.y-p.y/this.zoom)
  }
}
