import { bindings } from '@/game/bindings'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { ClientMessage, Role, ServerMessage } from '../../../../shared/protocol'
import type { CardKind, Point, SiegeCard, SiegeInit, SiegeSpell, SiegeState } from '../../../../shared/siege'
import { getCurrentUser } from '@/services/auth'
import { serverUrl } from '@/net/GameClient'
import { receiveLatency, resetLagScene, startLatency, stopLatency } from '@/net/latency'
import { blocked, boundsOf, buildings, core, distance, gateIndex, gateRadius, monsters, price, spellInfo, spellsFor } from './cards'
import { gateName, gateSpot, placementLimit } from './aim'
import { BattleRhythm, closingPressure } from './impact'
import { meteorInTime, skillWindow, spellCycle } from './resonance'
import { SiegeField } from './field'
import { ledger } from './pact'
import { createDecoder, qualityMeter, refreshProbe, historyFor, describeResult } from './stream'
import type { CallKind } from '../../../../shared/siege'
import { scanFront } from '../compass'
import type { ArtProgress } from './art'
import { feedback, playCue, sampleFrame } from '../feedback'
import { createFrameGate } from '../quality'
import { newSiegeLog, recordSiege } from '../battleLog'
import { unlockLetter } from './dawn'
import { soloTides, tideCards } from './tides'
import type { TideKey, Ritual, TowerAction } from '../../../../shared/siege'

export function useSiege(props: {party?:string; role:Role}) {
  const canvas=ref<HTMLCanvasElement>()
  const mini=ref<HTMLCanvasElement>()
  const zoom=ref(1)
  const following=ref(false)
  const scouting=ref(false)
  const panning=ref(false)
  const expanded=ref(false)
  const gateAim=shallowRef<{index:number;at:Point;hint:string}>()
  const hoveringGate=ref(false)
  const overGate=computed(()=>!!gateAim.value || hoveringGate.value)
  const init=shallowRef<SiegeInit>()
  const state=shallowRef<SiegeState>()
  const recap=ref(newSiegeLog())
  const letter=shallowRef<ReturnType<typeof unlockLetter>>()
  const selected=ref<CardKind>()
  const focus=ref('')
  const aiming=ref<SiegeSpell|''>('')
  const confirmSell=ref(false)
  const notice=ref('')
  const acted=ref(false)
  const failure=ref('')
  const reconnecting=ref(false)
  const net=ref({ping:0,jitter:0,fps:0,limited:false})
  const sampleQuality=qualityMeter(), refresh=refreshProbe()
  let decode=createDecoder()
  let reconnectBy=0, retry=0, probe=0, lastPacket=0, lastGhost=0, ghostVisible=false
  const connected=computed(()=>!!init.value?.siegeV2 && !reconnecting.value)
  const cooperation=computed(()=>connected.value && !attacker.value &&
    state.value?.units.some(u=>u.kind==='hero' && u.name!==init.value?.self && !init.value?.bots?.includes(u.name??'')))
  const modal=ref<'help'|'leave'>()
  const loaded=ref(false)
  const loading=shallowRef<ArtProgress>()
  const config=computed(()=>init.value?.config)
  const attacker=computed(()=>!!init.value && init.value.self===init.value.attacker)
  const deck=computed(()=>attacker.value?monsters:buildings)
  const front=computed(()=>scanFront(state.value?.units ?? [],core,init.value?.self ?? '',monsters))
  const me=computed(()=>state.value?.units.find(u=>u.name===init.value?.self))
  const target=computed(()=>state.value?.units.find(u=>u.id===focus.value))
  const casters=computed(()=>state.value?.units.filter(u=>u.skillMs!==undefined) ?? [])
  const amount=computed(()=>attacker.value?state.value?.attackSource??0:state.value?.defendSource??0)
  const cap=computed(()=>attacker.value?state.value?.attackCap??0:state.value?.defendCap??0)
  const drafting=computed(()=>!!state.value?.tides?.offers?.length)
  const pressure=computed(()=>failure.value?0:closingPressure(state.value))
  const inPlay=computed(()=>state.value?.phase==='playing' && !reconnecting.value && !failure.value && !modal.value && !drafting.value)
  function castPact(spell:Ritual) {
    const p=state.value?.pact
    if (!inPlay.value || (!me.value?.hp && !p?.hopeMs && !p?.pending) || p?.energy!==100) return
    if (p.pending && (p.pending!==spell || p.by===init.value?.self)) return
    send({type:'siegePact',spell,seq:p.seq})
  }
  function pickTide(key:TideKey) {
    const tides=state.value?.tides
    if (tides?.offers?.includes(key)) send({type:'siegePick',round:tides.round,key})
  }
  const current=computed(()=>selected.value ?? (target.value?.kind!=='hero'?target.value?.kind:undefined))
  const details=computed<SiegeCard|undefined>(()=>current.value?config.value?.[current.value]:undefined)
  const skill=computed(()=>attacker.value && target.value?.skillMs!==undefined && !selected.value && !aiming.value?details.value:undefined)
  const skillPreview=computed(()=>skill.value && target.value && state.value
    ? skillWindow(target.value,skill.value,state.value.units,core,monsters) : undefined)
  const tactics=computed(()=>config.value?.tactics)
  const order=computed(()=>state.value?.orders?.[attacker.value?'attack':'defend'])
  const meteorLate=computed(()=>{
    const s=state.value, rules=config.value?.spells
    return attacker.value && s?.phase==='playing' && !!rules && !order.value?.cooldownMs &&
      !meteorInTime(s.ms,rules.meteorMs)
  })
  const meteorExpired='陨星来不及落地，请换用战鼓或暗幕'
  const cycle=ref(0)
  const nextCycle=computed(()=>spellCycle(tactics.value?.orderCooldownMs??0,!!state.value?.tides?.picked.includes('spell')))
  const spells=computed(()=>{
    const match=init.value
    if (!match || !tactics.value) return []
    // 未扩展地图的旧主机仅支持第一种法术。
    return spellsFor(attacker.value).slice(0,match.bounds?3:1).map((id,i)=>({
      id,key:bindings.siege[i+1],...spellInfo(id,match.config),
    }))
  })
  const spell=computed(()=>spells.value.find(s=>s.id===aiming.value))
  const routes=computed(()=>{
    const match=init.value, kind=selected.value
    if (!match?.gates?.length || !kind || !attacker.value) return []
    return match.gates.map((p,index)=>({name:gateName(match.map,index),cost:price(kind,p,match)}))
  })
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
    id:number; button:number; moveAfter:number; start:Point; previous:Point; hit:string
    mode:'place'|'tap'|'move'|'pan'
    card?:CardKind; spell:SiegeSpell|''
  } | undefined
  const fingers=new Map<number,Point>()
  let miniPointer:number|undefined
  let lastMove=0, moving=false, stopped=false
  let lastAccent=-Infinity
  const rhythm=new BattleRhythm()
  let frame=0, toast=0, timeout=0, sellTimer=0
  const due=createFrameGate()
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
    if (selected.value) {
      focus.value=''
      playCue('select')
    }
  }
  function inspect(id:string) {
    aiming.value=''
    expanded.value=false
    selected.value=undefined
    focus.value=id
  }
  function guardAction(dash=false) {
    const hero=me.value
    if (!inPlay.value || !hero?.hp || !state.value?.guard) return
    if (dash?hero.dashMs:hero.artMs) return
    if (dash) move(performance.now(),true)
    send({type:dash?'siegeDash':'siegeArt'})
  }
  function cast() {
    if (state.value?.guard) return guardAction()
    if (!skill.value || !target.value?.hp || !inPlay.value) return
    if (target.value.skillMs) return inform('技能正在冷却')
    if (amount.value<(skill.value.skillCost??0)) return inform('生命源不足')
    send({type:'siegeSkill',id:target.value.id})
  }
  function commandReady(id:SiegeSpell) {
    const info=spells.value.find(s=>s.id===id)
    if (!inPlay.value || !info || !order.value) return false
    if (!attacker.value && !me.value?.hp) return inform('复活后才能施放法术')
    if (order.value.cooldownMs) return inform('阵营法术正在冷却')
    if (id==='meteor' && meteorLate.value) return inform(meteorExpired)
    if (amount.value<info.cost) return inform('生命源不足')
    return true
  }
  function toggleCommand(id:SiegeSpell) {
    if (aiming.value===id) {
      aiming.value=''
      return
    }
    if (!commandReady(id)) {
      // 切换失败也要撤销旧落点，避免下次点击误召唤。保留已查看单位以便接技能。
      aiming.value=''
      selected.value=undefined
      return
    }
    // 保留已选怪物，战鼓落地后可以直接接技能，省去在怪群里重新点选。
    selected.value=undefined
    expanded.value=false
    confirmSell.value=false
    notice.value=''
    aiming.value=id
    playCue('select')
  }
  function issue(id:SiegeSpell,p:Point) {
    aiming.value=''
    // 同伴可能在瞄准期间花掉共用的生命源或使用本方指令。
    if (commandReady(id)) send({type:'siegeOrder',spell:init.value?.bounds?id:undefined,...p})
  }
  function manage(action:TowerAction) {
    const u=building.value
    if (!inPlay.value || !u || !canManage.value) return
    if (!me.value?.hp) return inform('复活后才能管理建筑')
    if (action!=='sell') {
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
      if (held?.moveAfter && now>=held.moveAfter) held.moveAfter=0
      const walking=held?.mode==='move' && !held.moveAfter && pointer ? world(pointer) : undefined
      if (!dx && !dy && walking && distance(hero,walking)>18) {
        if (focus.value) focus.value=''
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
    hoveringGate.value=false
    move(performance.now())
  }
  function lostCapture(e:PointerEvent) {
    if (miniPointer===e.pointerId) miniPointer=undefined
    else if (held?.id===e.pointerId || fingers.has(e.pointerId)) resetPointer()
  }
  function resetPointer() {
    gateAim.value=undefined
    fingers.clear()
    miniPointer=undefined
    stopGesture()
  }
  function blur() {
    field?.camera.releaseScout(undefined,true)
    keys.clear()
    resetPointer()
  }
  watch(modal, open => { if (open) blur() })
  watch(gateAim,(_,old)=>{ if (old?.hint===notice.value) notice.value='' },{flush:'sync'})
  watch([selected,aiming,init,inPlay],()=>{
    gateAim.value=undefined
    if (held?.mode==='place') stopGesture()
  },{flush:'sync'})
  watch([focus,modal,selected],()=>{
    confirmSell.value=false
    expanded.value=false
  })
  function screen(e:MouseEvent) {
    const r=canvas.value!.getBoundingClientRect()
    return {x:(e.clientX-r.left)*1600/r.width,y:(e.clientY-r.top)*1000/r.height}
  }
  function world(screenPoint:Point):Point {
    return field!.camera.target(screenPoint)
  }
  // 镜头跳转会改变同一屏幕坐标对应的世界位置。取消旧手势，不取消手牌或法术。
  function beforeCameraChange() {
    if (held || fingers.size || miniPointer!==undefined) resetPointer()
    else gateAim.value=undefined
  }
  function cameraAction(action:'in'|'out'|'reset'|'fit'|'core') {
    if (!inPlay.value || !field) return
    beforeCameraChange()
    const camera=field.camera
    if (action==='fit') camera.fit()
    else if (action==='reset') camera.reset()
    else if (action==='core') {
      const b=camera.bounds
      camera.jump((core.x-b.x)/b.w,(core.y-b.y)/b.h)
    }
    else camera.zoomBy(action==='in'?1.25:.8)
  }
  function locateFront(ally=false, input?:string|PointerEvent) {
    if (typeof input==='object' && (input.button!==0 || !input.isPrimary)) return
    if (!field || !inPlay.value || (ally && attacker.value)) return
    const target=ally?front.value.ally:front.value.lead
    if (!target) return
    beforeCameraChange()
    if (typeof input==='object') {
      // 队友可能在按住期间倒下，捕获到不随快照消失的按钮栏。
      const bar=(input.currentTarget as HTMLElement).parentElement!
      bar.setPointerCapture(input.pointerId)
    }
    field.camera.scout(target,typeof input==='string'?input:input?.pointerId)
    field.spotlight(target.id,ally)
  }
  function releaseFront(e:PointerEvent) {
    field?.camera.releaseScout(e.pointerId,e.type!=='pointerup')
  }
  function locateSpell() {
    const target=state.value?.orders?.[attacker.value?'defend':'attack']
    if(!field || !target?.ms || !inPlay.value) return
    beforeCameraChange()
    const b=field.camera.bounds
    field.camera.jump((target.x-b.x)/b.w,(target.y-b.y)/b.h)
  }
  function locateFerry() {
    const f=state.value?.ferry
    if (!field || !inPlay.value || !f || f.phase==='result') return
    beforeCameraChange()
    const b=field.camera.bounds
    field.camera.jump(((f.x+f.endX)/2-b.x)/b.w,(f.y-b.y)/b.h)
  }
  function wheel(e:WheelEvent) {
    if (inPlay.value && field && e.deltaY) {
      beforeCameraChange()
      const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?600:1)
      field.camera.zoomBy(Math.exp(Math.max(-.35,Math.min(.35,-delta*.002))),screen(e))
    }
  }
  function navigate(e:PointerEvent) {
    const map=mini.value
    if (!map || !field || !inPlay.value) return
    if (e.type==='pointerdown' && e.button===0 && miniPointer===undefined) {
      resetPointer()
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
    if (e.pointerType==='touch' && !fingers.has(e.pointerId)) return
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
    if (held.mode==='tap' || held.moveAfter) {
      const pixels=distance(held.start,here)*canvas.value!.clientWidth/1600
      if (pixels<(e.pointerType==='touch'?8:4)) return
      held.moveAfter=0
      held.mode=attacker.value || held.button!==0 ? 'pan' : 'move'
    }
    if (held.mode==='pan') {
      panning.value=true
      field.camera.pan(here.x-held.previous.x,here.y-held.previous.y)
      held.previous=here
    }
  }
  function down(e:PointerEvent) {
    if (!inPlay.value || !field || e.button>2 || miniPointer!==undefined) return
    // 在侦察视角开始落牌或走位后，松开侦察键也不能改变手指下的世界坐标。
    field.camera.keepView()
    gateAim.value=undefined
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
    held={id:e.pointerId,button:e.button,moveAfter:0,start,previous:start,mode:'tap',hit:'',spell:aiming.value,card:selected.value}
    if (e.button!==0) return
    if (aiming.value || selected.value) {
      if (!attacker.value && me.value?.hp===0) return stopGesture()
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
      // 为第二根手指留出识别窗口。拖动越过阈值立即移动，鼠标不延迟。
      if (e.pointerType==='touch') held.moveAfter=performance.now()+90
      else move(performance.now(),true)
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
    placeCard(kind,p,e.shiftKey)
  }
  function aimGate(index:number) {
    const match=init.value, s=state.value, card=selected.value
    const gate=match?.gates?.[index]
    if (!inPlay.value || !attacker.value || !field || !match || !gate || !card || !s ||
        held || fingers.size || miniPointer!==undefined) return
    const pin=gateAim.value
    expanded.value=false
    notice.value=''
    stopGesture()
    if (pin?.index===index) {
      gateAim.value=undefined
      placeCard(card,pin.at,false)
      return
    }
    gateAim.value=undefined
    const limit=placementLimit(match,s.units,buildings)
    if (limit) return inform(limit)
    const at=gateSpot(gate,gateRadius,p=>gateIndex(p,match)===index && !blocked(p,match,s))
    if (!at) return inform('这条路线暂时受阻，试试另一侧')
    field.camera.fit()
    const hint='再点'+gateName(match.map,index)+'确认 · '+(match.map===1?'水门传送':'生命 +35%')
    gateAim.value={index,at,hint}
    inform(hint)
  }
  function placeCard(kind:CardKind,p:Point,repeat:boolean) {
    const warning=placementLimit(init.value!,state.value!.units,buildings) || blocked(p,init.value!,state.value!)
    if (warning) return inform(warning)
    const short=price(kind,p,init.value!)-amount.value
    if (short>0) return inform('还差 '+short+' 生命源')
    send({type:'siegePlace',kind,...p})
    if (!repeat) selected.value=undefined
  }
  function call(kind:CallKind) {
    if (cooperation.value && inPlay.value) send({type:'siegeCall',kind})
  }
  function pingCamera() {
    if(!field || !inPlay.value || !state.value?.call) return
    beforeCameraChange()
    field.camera.scout(state.value.call)
  }
  function previewTower(cursor:Point|undefined, now:number) {
    if (!cooperation.value || !inPlay.value) return
    const kind=selected.value
    if (!cursor || !kind || !buildings.includes(kind)) {
      if (ghostVisible) send({type:'siegeGhost',kind:'',x:0,y:0})
      ghostVisible=false
      return
    }
    if (now-lastGhost<175) return
    lastGhost=now
    if (blocked(cursor,init.value!,state.value!)) {
      if (ghostVisible) send({type:'siegeGhost',kind:'',x:0,y:0})
      ghostVisible=false
      return
    }
    ghostVisible=true
    send({type:'siegeGhost',kind,x:cursor.x,y:cursor.y})
  }
  function key(e:KeyboardEvent) {
    const k=e.key.toLowerCase()
    if (e.type==='keyup') {
      if (k==='g' || k==='v') field?.camera.releaseScout(k)
      keys.delete(k)
      move(performance.now(),true)
      return
    }
    if(e.altKey||e.metaKey||e.ctrlKey||e.repeat) return
    if (drafting.value) {
      const option=state.value?.tides?.offers?.[Number(k)-1]
      if (option) { e.preventDefault(); pickTide(option) }
      return
    }
    if (k==='escape') {
      if (modal.value) modal.value=undefined
      else if (expanded.value) expanded.value=false
      else if(aiming.value || selected.value || focus.value) inspect('')
      else if(inPlay.value) modal.value='leave'
      return
    }
    if (!inPlay.value) return
    const hotkey=spells.value.find(s=>s.key.toLowerCase()===k)
    if (k==='shift' && state.value?.guard) guardAction(true)
    else if (k===bindings.siege[0].toLowerCase()) cast()
    else if (k===' ' && state.value?.orders?.[attacker.value?'defend':'attack'].ms) {
      e.preventDefault()
      locateSpell()
    }
    else if (hotkey) toggleCommand(hotkey.id)
    else if (k==='i' && (target.value || selected.value) && !aiming.value) expanded.value=!expanded.value
    else if (k==='g' || k==='v') locateFront(k==='v',k)
    else if (k==='c') cameraAction('core')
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
  let wasResting=false
  function draw(now:number) {
    if(stopped) return
    move(now)
    // 选牌期间服务端暂停战斗；仅降低画布刷新，不限输入、网络和响应式 UI。
    const resting=!!(failure.value || drafting.value || state.value?.phase==='finished')
    const hz=refresh(now,resting)
    if (field && loaded.value && due(now,resting?12:feedback.frameCap)) {
      // 选牌和结算主动限至 12 FPS，不把休息期间的帧间隔计作卡顿。
      if (resting!==wasResting) {
        resetLagScene(socket)
        wasResting=resting
      }
      if (!resting) sampleFrame(now,pressure.value)
      const meter=sampleQuality(now,feedback.frameCap,hz,resting)
      if (meter) {
        net.value={...net.value,...meter}
        field.limited=meter.limited
      }
      const aim={screen:panning.value?undefined:pointer,gate:gateAim.value?.at,
        touch:held?.mode==='place' && fingers.has(held.id)}
      const cursor=field.draw(now,selected.value,aim,aiming.value?'':focus.value,aiming.value,skillPreview.value)
      previewTower(cursor,now)
      hoveringGate.value=!gateAim.value && !!(cursor && selected.value && attacker.value && init.value?.gates && gateIndex(cursor,init.value)>=0)
      if (mini.value) field.drawMini(mini.value,now)
      following.value=field.camera.following
      scouting.value=field.camera.isScouting(now)
      zoom.value=Math.round(field.camera.zoom*100)/100
    }
    frame=requestAnimationFrame(draw)
  }
  function fail(reason:string) {
    failure.value=reason
    stopLatency(socket)
    socket.close()
  }
  async function receive(msg:ServerMessage) {
    if (msg.type==='latencyReply') return receiveLatency(socket,msg)
    if (msg.type==='joinFailed') return fail(msg.reason)
    if (msg.type==='siegeError') return inform(msg.reason)
    if (msg.type==='siegeInit') {
      decode=createDecoder(msg.grove)
      startLatency(socket, 'battle')
      init.value=msg
      if (field) {
        field.init=msg
        if (!reconnecting.value) inform('主机已更新对局参数')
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
      send({type:'ready',tides:soloTides})
      return
    }
    if (msg.type!=='siege') return
    clearTimeout(timeout)
    if (reconnecting.value) {
      reconnectBy=0
      reconnecting.value=false
      inform('已接回角色 · 战场同步完成')
    }
    const prev=state.value
    const {pulse,bell}=rhythm.read(prev,msg)
    if (msg.phase==='playing' || (msg.phase==='finished' && prev?.phase==='playing')) {
      recordSiege(recap.value, attacker.value?'attack':'defend', msg.effects)
      if (!acted.value && msg.tides) {
        acted.value=!!(recap.value.spells || recap.value.harvest || msg.units.some(u=>
          u.kind!=='hero' && (attacker.value?monsters.includes(u.kind):u.owner===init.value?.self)))
      }
    }
    if (msg.phase==='finished' && prev?.phase!=='finished' && msg.winner) {
      const match=init.value
      if (match) {
        const result=describeResult(msg,match,Date.now())
        if(result) {
          historyFor(match.self,result)
          if(msg.pact) ledger(match.self,result)
        }
      }
      if (init.value) letter.value=unlockLetter(init.value.map,attacker.value,msg)
      playCue(msg.winner===(attacker.value?'attack':'defend')?'win':'loss')
    } else if (msg.phase==='playing' && prev && !msg.tides?.offers?.length) {
      // 晨晶和倒计时优先于普通出手音。同一击只选一个音型，不叠加技能、拾取和破防声。
      if (bell) playCue('lastBell')
      if (pulse) {
        playCue(pulse.kind==='first'?'crystalBreak':pulse.kind==='ward'?'crystalWard':
          pulse.kind==='heavy'?'crystalHeavy':attacker.value?'hit':'hurt')
        lastAccent=performance.now()
      } else if (msg.effects.some(e=>e.kind==='riposte')) playCue('riposte')
      else if (msg.effects.some(e=>e.kind==='beaconLink' || e.kind==='duet')) playCue('concord')
      else if (msg.effects.some(e=>e.kind==='beacon')) playCue('pickup')
      else if (msg.pact?.beacons?.wave && !prev.pact?.beacons?.wave) playCue('warning')
      else if (msg.effects.some(e=>e.kind==='resonate' && e.id===me.value?.id)) playCue('art')
      else if (msg.effects.some(e=>e.kind==='order' || (attacker.value && e.kind==='skill'))) playCue('skill')
      // 只对主机已确认的本方落地发声。门、召唤和技能可能在同一帧。
      else if (attacker.value && msg.effects.some(e=>e.kind==='gate')) playCue('gate')
      else if (msg.effects.some(e=>{
        if (e.kind!=='spawn' && e.kind!=='upgrade') return false
        const u=msg.units.find(unit=>unit.id===e.id)
        return u && u.kind!=='hero' && (attacker.value?monsters.includes(u.kind):u.owner===init.value?.self)
      })) playCue('deploy')
      // 齐射只取当前观察的己方单位，给晨晶、法术和落地提示留出听觉空间。
      else if (!bell && feedback.sound && performance.now()-lastAccent>=420) {
        const fallen=msg.effects.some(e=>e.kind==='death' &&
          prev.units.some(u=>u.id===e.id && u.kind!=='hero' && buildings.includes(u.kind)))
        const u=target.value
        if (fallen) {
          lastAccent=performance.now()
          playCue(attacker.value?'hit':'hurt')
        } else if (u && u.kind!=='hero' && (attacker.value?monsters.includes(u.kind):u.owner===init.value?.self)
          && msg.effects.some(e=>e.kind==='attack' && e.id===u.id && e.amount>0)) {
          lastAccent=performance.now()
          playCue(['flare','brute','ram'].includes(u.kind)?'hit':'shot')
        }
      }
      if (!pulse && msg.effects.some(e=>e.kind==='capture')) playCue('pickup')
      if (prev.ms>30000 && msg.ms<=30000) playCue('warning')
      if (msg.ferry?.phase==='warning' && !prev.ferry) playCue('warning')
      if (!pulse && msg.ferry?.phase==='result' && msg.ferry.amount>0 && prev.ferry?.phase!=='result' &&
          msg.ferry.leader===(attacker.value?'attack':'defend')) playCue('pickup')
    }
    const before=order.value?.cooldownMs??0
    state.value=msg
    // 选到回响只改变之后的施法，不缩短旧冷却条。断帧时也不自行推进。
    const remaining=order.value?.cooldownMs??0
    if (remaining>before) {
      const meteor=order.value?.spell==='meteor'?config.value?.spells?.meteorMs??0:0
      cycle.value=Math.max(remaining,spellCycle(tactics.value?.orderCooldownMs??0,!!msg.tides?.picked.includes('spell'),meteor))
    }
    if (msg.tides?.offers && !prev?.tides?.offers) {
      blur()
      inspect('')
      playCue('pickup')
    }
    if (msg.tides && prev?.tides && msg.tides.picked.length>prev.tides.picked.length) {
      const key=msg.tides.picked[msg.tides.picked.length-1]
      if (key) inform('潮印生效 · '+tideCards[key].name)
    }
    if (msg.tides?.surgeMs && !prev?.tides?.surgeMs) playCue('warning')
    field?.update(msg,pulse,front.value)
    if (order.value?.cooldownMs || (!attacker.value && !me.value?.hp)) aiming.value=''
    if (aiming.value==='meteor' && meteorLate.value) {
      aiming.value=''
      inform(meteorExpired)
    }
    if (!attacker.value && me.value?.hp===0 && held?.mode==='place') stopGesture()
    if (msg.phase==='finished') {
      modal.value=undefined
      inspect('')
    } else if (attacker.value && !selected.value && !aiming.value) {
      const fresh=[...casters.value].reverse().find(u=>msg.effects.some(e=>e.kind==='spawn' && e.id===u.id))
      if (fresh && !focus.value) focus.value=fresh.id
      else if (!target.value && focus.value) focus.value=''
    } else if (focus.value && !target.value) focus.value=''
  }
  function connect() {
    if (stopped || failure.value) return
    if (reconnectBy && Date.now()>=reconnectBy) return fail('重连超时，请返回大厅重新组局')
    const ws=socket=new WebSocket(serverUrl())
    lastPacket=performance.now()
    decode=createDecoder()
    ws.onopen=()=>{
      if(ws!==socket || stopped) return
      send({type:'join',token:getCurrentUser()?.token??'',mode:'siege',role:props.role,party:props.party,siegeV2:true,siegeV3:true,siegeV4:true,siegeV5:true,siegeV6:true,siegeV7:true,resume:!!reconnectBy})
    }
    ws.onmessage=event=>{
      if(stopped || ws!==socket || failure.value) return
      const data=JSON.parse(event.data)
      lastPacket=performance.now()
      if (data.type==='siegePong') {
        const ping=Math.max(1,Math.round(lastPacket-data.stamp))
        const prev=net.value
        net.value={...prev,ping,jitter:prev.ping?Math.round(.7*prev.jitter+.3*Math.abs(ping-prev.ping)):0}
        return
      }
      if (data.type==='joinFailed' && reconnectBy && Date.now()<reconnectBy && data.reason?.includes('席位')) {
        ws.close()
        return
      }
      const msg=data.type==='siege'?decode(data):data
      if (msg) void receive(msg)
    }
    ws.onclose=event=>disconnected(ws,event.code)
    timeout=window.setTimeout(()=>{
      if(reconnectBy) abandon(ws)
      else fail('进入攻防对局超时，请检查服务器版本')
    },reconnectBy?4000:12000)
  }
  function disconnected(ws:WebSocket,code?:number) {
    stopLatency(ws)
    if (ws!==socket) return
    if (code===4001) return fail('角色已在其他连接恢复，请返回大厅')
    clearTimeout(timeout)
    if(stopped || failure.value || state.value?.phase==='finished') return
    if (!init.value?.siegeV2 || state.value?.phase!=='playing') {
      failure.value='与游戏服务器的连接已断开'
      return
    }
    if (!reconnectBy) reconnectBy=Date.now()+30000
    if (Date.now()>=reconnectBy) return fail('保留席位已过期，或本局已结束')
    reconnecting.value=true
    blur()
    inspect('')
    retry=window.setTimeout(connect,Math.min(1200,reconnectBy-Date.now()))
  }
  // 断网时浏览器可能长时间停留在 CLOSING；先解绑旧连接，再走一次正常的重试调度。
  function abandon(ws:WebSocket) {
    if (ws!==socket || !ws.onclose) return
    ws.onopen=ws.onclose=ws.onmessage=null
    ws.close()
    disconnected(ws)
  }
  onMounted(()=>{
    connect()
    probe=window.setInterval(()=>{
      if (stopped || !init.value?.siegeV2 || state.value?.phase!=='playing' || socket.readyState!==WebSocket.OPEN) return
      const stamp=performance.now()
      if (stamp-lastPacket>6500) abandon(socket)
      else send({type:'siegeProbe',stamp})
    },2000)
    window.addEventListener('keydown',key)
    window.addEventListener('keyup',key)
    window.addEventListener('blur',blur)
    window.addEventListener('resize',resetPointer)
    frame=requestAnimationFrame(draw)
  })
  onBeforeUnmount(()=>{
    if (connected.value && state.value?.phase==='playing') send({type:'siegeQuit'})
    stopped=true
    clearTimeout(retry)
    clearInterval(probe)
    clearTimeout(toast)
    clearTimeout(sellTimer)
    clearTimeout(timeout)
    cancelAnimationFrame(frame)
    stopLatency(socket)
    socket.close()
    window.removeEventListener('keydown',key)
    window.removeEventListener('keyup',key)
    window.removeEventListener('blur',blur)
    window.removeEventListener('resize',resetPointer)
  })
  return {guardAction,castPact,call,pingCamera,net,reconnecting,cooperation,canvas,init,state,recap,config,drafting,pickTide,selected,focus,notice,failure,modal,loaded,loading,attacker,deck,me,target,casters,amount,cap,
    acted,current,details,skill,skillPreview,cycle,nextCycle,pressure,inspect,select,cast,down,up,pointerMove,resetPointer,lostCapture,leave,gateAim,aimGate,routes,
    mini,navigate,wheel,front,locateFront,releaseFront,cameraAction,locateSpell,locateFerry,letter,following,scouting,panning,zoom,expanded,placementCost,overGate,
    aiming,order,tactics,spells,spell,meteorLate,toggleCommand,building,canManage,confirmSell,manage}
}
