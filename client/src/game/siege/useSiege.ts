import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { ClientMessage, Role, ServerMessage } from '../../../../shared/protocol'
import type { CardKind, Point, SiegeCard, SiegeInit, SiegeSpell, SiegeState } from '../../../../shared/siege'
import { getCurrentUser } from '@/services/auth'
import { serverUrl } from '@/net/GameClient'
import { blocked, boundsOf, buildings, distance, gateIndex, monsters, price, spellInfo, spellsFor } from './cards'
import { SiegeField } from './field'
import type { ArtProgress } from './art'
import { playCue, sampleFrame } from '../feedback'

export function useSiege(props: {party?:string; role:Role}) {
  const canvas=ref<HTMLCanvasElement>()
  const mini=ref<HTMLCanvasElement>()
  const zoom=ref(1)
  const following=ref(false)
  const panning=ref(false)
  const expanded=ref(false)
  const overGate=ref(false)
  const init=shallowRef<SiegeInit>()
  const state=shallowRef<SiegeState>()
  const selected=ref<CardKind>()
  const focus=ref('')
  const aiming=ref<SiegeSpell|''>('')
  const confirmSell=ref(false)
  const notice=ref('')
  const failure=ref('')
  const modal=ref<'help'|'leave'>()
  const loaded=ref(false)
  const loading=shallowRef<ArtProgress>()
  const config=computed(()=>init.value?.config)
  const attacker=computed(()=>!!init.value && init.value.self===init.value.attacker)
  const deck=computed(()=>attacker.value?monsters:buildings)
  const me=computed(()=>state.value?.units.find(u=>u.name===init.value?.self))
  const target=computed(()=>state.value?.units.find(u=>u.id===focus.value))
  const casters=computed(()=>state.value?.units.filter(u=>u.skillMs!==undefined) ?? [])
  const amount=computed(()=>attacker.value?state.value?.attackSource??0:state.value?.defendSource??0)
  const cap=computed(()=>attacker.value?state.value?.attackCap??0:state.value?.defendCap??0)
  const inPlay=computed(()=>state.value?.phase==='playing' && !failure.value && !modal.value)
  const current=computed(()=>selected.value ?? (target.value?.kind!=='hero'?target.value?.kind:undefined))
  const details=computed<SiegeCard|undefined>(()=>current.value?config.value?.[current.value]:undefined)
  const skill=computed(()=>attacker.value && target.value?.skillMs!==undefined && !selected.value && !aiming.value?details.value:undefined)
  const tactics=computed(()=>config.value?.tactics)
  const order=computed(()=>state.value?.orders?.[attacker.value?'attack':'defend'])
  const spells=computed(()=>{
    const match=init.value
    if (!match || !tactics.value) return []
    // 未扩展地图的旧主机仅支持第一种法术。
    return spellsFor(attacker.value).slice(0,match.bounds?3:1).map((id,i)=>({
      id,key:['E','R','F'][i],...spellInfo(id,match.config),
    }))
  })
  const spell=computed(()=>spells.value.find(s=>s.id===aiming.value))
  const placementCost=computed(()=>{
    const match=init.value
    if (!match || !selected.value) return
    return price(selected.value, overGate.value ? match.gates?.[0] : undefined, match)
  })
  const building=computed(()=>{
    const u=target.value
    return u && u.kind!=='hero' && buildings.includes(u.kind) && u.level ? u : undefined
  })
  const canManage=computed(()=>!attacker.value && !!building.value &&
    (!building.value.owner || building.value.owner===init.value?.self))

  let field: SiegeField | undefined
  let socket: WebSocket
  // 鼠标 / 手指保留在画布坐标系，跟随镜头移动时每帧重新投影到世界。
  let pointer: Point | undefined
  let held: {
    id:number; button:number; start:Point; previous:Point; hit:string
    mode:'place'|'tap'|'move'|'pan'
    card?:CardKind; spell:SiegeSpell|''
  } | undefined
  const fingers=new Map<number,Point>()
  let miniPointer:number|undefined
  let lastMove=0, moving=false, stopped=false
  let frame=0, toast=0, timeout=0, sellTimer=0
  const keys=new Set<string>()

  function inform(message:string) {
    notice.value=message
    clearTimeout(toast)
    toast=window.setTimeout(()=>notice.value='',1650)
  }
  function send(msg:ClientMessage) {
    if (socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify(msg))
  }
  function select(k?:CardKind) {
    if (!inPlay.value) return
    aiming.value=''
    expanded.value=false
    selected.value=selected.value===k?undefined:k
    notice.value=''
    if(selected.value) focus.value=''
  }
  function inspect(id:string) {
    aiming.value=''
    expanded.value=false
    selected.value=undefined
    focus.value=id
  }
  function cast() {
    if (!skill.value || !target.value || !inPlay.value) return
    if (target.value.skillMs) return inform('技能正在冷却')
    if (amount.value<(skill.value.skillCost??0)) return inform('生命源不足')
    send({type:'siegeSkill',id:target.value.id})
  }
  function commandReady(id:SiegeSpell) {
    const info=spells.value.find(s=>s.id===id)
    if (!inPlay.value || !info || !order.value) return false
    if (!attacker.value && !me.value?.hp) return inform('复活后才能施放法术')
    if (order.value.cooldownMs) return inform('阵营法术正在冷却')
    if (amount.value<info.cost) return inform('生命源不足')
    return true
  }
  function toggleCommand(id:SiegeSpell) {
    if (aiming.value===id) {
      aiming.value=''
      return
    }
    if (!commandReady(id)) {
      // 切换失败时收起旧法术，防止下一次点击误施放。
      aiming.value=''
      return
    }
    // 保留已选怪物，战鼓落地后可以直接接 Q，省去在怪群里重新点选。
    selected.value=undefined
    expanded.value=false
    confirmSell.value=false
    notice.value=''
    aiming.value=id
  }
  function issue(id:SiegeSpell,p:Point) {
    aiming.value=''
    // 同伴可能在瞄准期间花掉共用的生命源或使用本方指令。
    if (commandReady(id)) send({type:'siegeOrder',spell:init.value?.bounds?id:undefined,...p})
  }
  function manage(action:'upgrade'|'sell') {
    const u=building.value
    if (!inPlay.value || !u || !canManage.value) return
    if (!me.value?.hp) return inform('复活后才能管理建筑')
    if (action==='upgrade') {
      if (!u.upgradeCost) return
      if (amount.value<u.upgradeCost) return inform('生命源不足')
    } else if (!confirmSell.value) {
      confirmSell.value=true
      clearTimeout(sellTimer)
      sellTimer=window.setTimeout(()=>confirmSell.value=false,3000)
      return
    }
    confirmSell.value=false
    send({type:'siegeBuilding',action,id:u.id})
  }
  function move(now:number,force=false) {
    if (attacker.value) return
    const hero=me.value
    let dx=0,dy=0
    if (hero?.hp && inPlay.value) {
      dx=Number(keys.has('d')||keys.has('arrowright'))-Number(keys.has('a')||keys.has('arrowleft'))
      dy=Number(keys.has('s')||keys.has('arrowdown'))-Number(keys.has('w')||keys.has('arrowup'))
      const walking=held?.mode==='move' && pointer ? world(pointer) : undefined
      if (!dx && !dy && walking && distance(hero,walking)>18) {
        dx=walking.x-hero.x
        dy=walking.y-hero.y
      }
    }
    const active=!!(dx||dy)
    if (active!==moving || (active && (force || now-lastMove>125))) {
      moving=active
      lastMove=now
      send({type:'siegeMove',dx,dy})
    }
  }
  function stopGesture() {
    held=undefined
    panning.value=false
    pointer=undefined
    overGate.value=false
    move(performance.now())
  }
  function resetPointer() {
    fingers.clear()
    miniPointer=undefined
    stopGesture()
  }
  function blur() {
    keys.clear()
    resetPointer()
  }
  watch(modal, open => { if (open) blur() })
  watch([focus,modal,selected],()=>{
    confirmSell.value=false
    expanded.value=false
  })
  function screen(e:MouseEvent) {
    const r=canvas.value!.getBoundingClientRect()
    return {x:(e.clientX-r.left)*1600/r.width,y:(e.clientY-r.top)*1000/r.height}
  }
  function world(screenPoint:Point):Point {
    const p=field!.camera.world(screenPoint)
    return {x:Math.round(p.x),y:Math.round(p.y)}
  }
  function cameraAction(action:'in'|'out'|'reset'|'fit') {
    if (!inPlay.value || !field) return
    const camera=field.camera
    if (action==='fit') camera.fit()
    else if (action==='reset') camera.reset()
    else camera.zoomBy(action==='in'?1.25:.8)
  }
  function locateSpell() {
    const target=state.value?.orders?.[attacker.value?'defend':'attack']
    if(!field || !target?.ms || !inPlay.value) return
    const b=field.camera.bounds
    field.camera.jump((target.x-b.x)/b.w,(target.y-b.y)/b.h)
  }
  function wheel(e:WheelEvent) {
    if (inPlay.value && field && e.deltaY) {
      const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?600:1)
      field.camera.zoomBy(Math.exp(Math.max(-.35,Math.min(.35,-delta*.002))),screen(e))
    }
  }
  function navigate(e:PointerEvent) {
    const map=mini.value
    if (!map || !field || !inPlay.value) return
    if (e.type==='pointerdown' && e.button===0 && miniPointer===undefined) {
      miniPointer=e.pointerId
      map.setPointerCapture(e.pointerId)
    }
    if (e.pointerId!==miniPointer) return
    if (e.type==='pointerup' || e.type==='pointercancel') miniPointer=undefined
    if (e.type==='pointercancel') return
    const r=map.getBoundingClientRect()
    const clamp=(v:number)=>Math.max(0,Math.min(1,v))
    field.camera.jump(clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height))
  }
  function leave(e:PointerEvent) {
    if (!held && !fingers.size && e.pointerType!=='touch') pointer=undefined
  }
  function pointerMove(e:PointerEvent) {
    if (!field || !inPlay.value) return
    const here=screen(e)
    if (fingers.has(e.pointerId)) {
      const previous=fingers.get(e.pointerId)!
      fingers.set(e.pointerId,here)
      // 两指缩放以两指中点为锚，松开最后一指前不再恢复出牌或移动。
      if (fingers.size===2) {
        const other=Array.from(fingers).find(([id])=>id!==e.pointerId)![1]
        field.camera.pan((here.x-previous.x)/2,(here.y-previous.y)/2)
        const start=distance(previous,other), now=distance(here,other)
        if (Math.min(start,now)>1) field.camera.zoomBy(now/start,{x:(here.x+other.x)/2,y:(here.y+other.y)/2})
        return
      }
      if (!held) return
    }
    if (held && held.id!==e.pointerId) return
    pointer=here
    if (!held) return
    if (held.mode==='tap') {
      const pixels=distance(held.start,here)*canvas.value!.clientWidth/1600
      if (pixels<(e.pointerType==='touch'?8:4)) return
      held.mode=attacker.value || held.button!==0 ? 'pan' : 'move'
    }
    if (held.mode==='pan') {
      panning.value=true
      field.camera.pan(here.x-held.previous.x,here.y-held.previous.y)
      held.previous=here
    }
  }
  function down(e:PointerEvent) {
    if (!inPlay.value || !field || e.button>2) return
    const start=screen(e)
    if (e.pointerType==='touch') {
      canvas.value!.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId,start)
      if (fingers.size>1) return stopGesture()
    }
    if (held) return
    if (e.pointerType!=='touch') canvas.value!.setPointerCapture(e.pointerId)
    expanded.value=false
    pointer=start
    held={id:e.pointerId,button:e.button,start,previous:start,mode:'tap',hit:'',spell:aiming.value,card:selected.value}
    if (e.button!==0) return
    if (aiming.value || selected.value) {
      held.mode='place'
      return
    }
    const p=world(start)
    const scale=1600/canvas.value!.clientWidth/field.camera.zoom
    let radius=e.pointerType==='touch'?Math.min(82,Math.max(43,16*scale)):43
    for (const u of state.value!.units) {
      if (!u.hp) continue
      const d=distance({x:u.x,y:u.y-20},p)
      if (d<=radius) {
        radius=d
        held.hit=u.id
      }
    }
    if (!attacker.value && !held.hit) {
      held.mode='move'
      focus.value=''
      move(performance.now(),true)
    }
  }
  function up(e:PointerEvent) {
    fingers.delete(e.pointerId)
    if (held?.id!==e.pointerId || !field) return
    const action=held
    const end=screen(e)
    const p=world(end)
    stopGesture()
    if (!inPlay.value || end.x<0 || end.x>1600 || end.y<0 || end.y>1000) return
    if (action.mode==='tap') {
      if (action.button!==1) inspect(action.hit)
      return
    }
    if (action.mode!=='place') return
    const {x,y,w,h}=boundsOf(init.value!)
    if (p.x<x || p.x>x+w || p.y<y || p.y>y+h) return inform('请在地图内选点')
    if (action.spell) {
      if (aiming.value===action.spell) issue(action.spell,p)
      return
    }
    const kind=action.card
    if (!kind || kind!==selected.value) return
    if (amount.value<price(kind,p,init.value!)) return inform('生命源不足')
    const warning=blocked(p,init.value!,state.value!)
    if (warning) return inform(warning)
    send({type:'siegePlace',kind,...p})
    if (!e.shiftKey) selected.value=undefined
  }
  function key(e:KeyboardEvent) {
    const k=e.key.toLowerCase()
    if (e.type==='keyup') {
      keys.delete(k)
      move(performance.now(),true)
      return
    }
    if(e.altKey||e.metaKey||e.ctrlKey||e.repeat) return
    if (k==='escape') {
      if (modal.value) modal.value=undefined
      else if (expanded.value) expanded.value=false
      else if(aiming.value || selected.value || focus.value) inspect('')
      else if(inPlay.value) modal.value='leave'
      return
    }
    if (!inPlay.value) return
    const hotkey=spells.value.find(s=>s.key.toLowerCase()===k)
    if (k==='q') cast()
    else if (k===' ' && state.value?.orders?.[attacker.value?'defend':'attack'].ms) {
      e.preventDefault()
      locateSpell()
    }
    else if (hotkey) toggleCommand(hotkey.id)
    else if (k==='i' && (target.value || selected.value) && !aiming.value) expanded.value=!expanded.value
    else if (k==='home') cameraAction('reset')
    else if (k==='0') cameraAction('fit')
    else if (k==='+' || k==='=') cameraAction('in')
    else if (k==='-') cameraAction('out')
    else if (deck.value[Number(k)-1]) select(deck.value[Number(k)-1])
    else if (/^([wasd]|arrow(left|right|up|down))$/.test(k)) {
      e.preventDefault()
      keys.add(k)
      move(performance.now(),true)
    }
  }
  function draw(now:number) {
    if(stopped) return
    move(now)
    if (field && loaded.value) {
      sampleFrame(now)
      const cursor=pointer && !panning.value ? world(pointer) : undefined
      overGate.value=!!(cursor && selected.value && attacker.value && init.value?.gates && gateIndex(cursor,init.value)>=0)
      field.draw(now,selected.value,cursor,aiming.value?'':focus.value,aiming.value)
      if (mini.value) field.drawMini(mini.value)
      following.value=field.camera.following
      zoom.value=Math.round(field.camera.zoom*100)/100
    }
    frame=requestAnimationFrame(draw)
  }
  function fail(reason:string) {
    failure.value=reason
    socket.close()
  }
  async function receive(msg:ServerMessage) {
    if (msg.type==='joinFailed') return fail(msg.reason)
    if (msg.type==='siegeError') return inform(msg.reason)
    if (msg.type==='siegeInit') {
      init.value=msg
      if (field) {
        field.init=msg
        inform('主机已更新对局参数')
        return
      }
      field=new SiegeField(canvas.value!,msg)
      try {
        await field.prepare(progress => {
          if (!stopped && !failure.value) loading.value=progress
        })
      } catch {
        if (!stopped && !failure.value && state.value?.phase!=='finished')
          fail('战场图片加载失败，重试后仍无法读取，请检查游戏资源')
        return
      }
      if (stopped || failure.value || state.value?.phase==='finished') return
      loaded.value=true
      send({type:'ready'})
      return
    }
    if (msg.type!=='siege') return
    clearTimeout(timeout)
    const prev=state.value
    if (msg.phase==='finished' && prev?.phase!=='finished' && msg.winner) {
      playCue(msg.winner===(attacker.value?'attack':'defend')?'win':'loss')
    } else if (msg.phase==='playing' && prev) {
      if (msg.hp<prev.hp) playCue(attacker.value?'hit':'hurt')
      if (msg.effects.some(e=>e.kind==='order')) playCue('skill')
      if (msg.effects.some(e=>e.kind==='capture')) playCue('pickup')
      if (prev.ms>30000 && msg.ms<=30000) playCue('warning')
    }
    state.value=msg
    field?.update(msg)
    if (order.value?.cooldownMs || (!attacker.value && !me.value?.hp)) aiming.value=''
    if (msg.phase==='finished') {
      modal.value=undefined
      inspect('')
    } else if (attacker.value && !selected.value && !aiming.value) {
      const fresh=[...casters.value].reverse().find(u=>msg.effects.some(e=>e.kind==='spawn' && e.id===u.id))
      if (fresh && !focus.value) focus.value=fresh.id
      else if (!target.value && focus.value) focus.value=''
    } else if (focus.value && !target.value) focus.value=''
  }
  onMounted(()=>{
    socket=new WebSocket(serverUrl())
    socket.onopen=()=>send({type:'join',token:getCurrentUser()?.token??'',mode:'siege',role:props.role,party:props.party})
    socket.onmessage=event=>{if(!stopped) void receive(JSON.parse(event.data) as ServerMessage)}
    socket.onclose=()=>{
      clearTimeout(timeout)
      if (!stopped && !failure.value && state.value?.phase!=='finished') failure.value='与游戏服务器的连接已断开'
    }
    timeout=window.setTimeout(()=>fail('进入攻防对局超时，请检查服务器版本'),12000)
    window.addEventListener('keydown',key)
    window.addEventListener('keyup',key)
    window.addEventListener('blur',blur)
    frame=requestAnimationFrame(draw)
  })
  onBeforeUnmount(()=>{
    stopped=true
    clearTimeout(toast)
    clearTimeout(sellTimer)
    clearTimeout(timeout)
    cancelAnimationFrame(frame)
    socket.close()
    window.removeEventListener('keydown',key)
    window.removeEventListener('keyup',key)
    window.removeEventListener('blur',blur)
  })
  return {canvas,init,state,config,selected,focus,notice,failure,modal,loaded,loading,attacker,deck,me,target,casters,amount,cap,
    current,details,skill,inspect,select,cast,down,up,pointerMove,resetPointer,leave,
    mini,navigate,wheel,cameraAction,locateSpell,following,panning,zoom,expanded,placementCost,overGate,
    aiming,order,tactics,spells,spell,toggleCommand,building,canManage,confirmSell,manage}
}
