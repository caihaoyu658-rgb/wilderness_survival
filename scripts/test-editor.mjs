// Node 22.16+。只向独立测试进程的临时账号发请求。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const exe = process.env.ARENA_TEST_EXE ?? ('server/build/wilderness-server' + (process.platform === 'win32' ? '.exe' : ''))
const dir = mkdtempSync(join(tmpdir(),'wilderness-editor-'))
const path = join(dir,'accounts.json')
// 仅占用本次测试的临时文件名，模拟磁盘写入失败，不修改目录权限或正式存档。
async function withoutWrites(check) {
  mkdirSync(path + '.tmp')
  try { await check() } finally { rmdirSync(path + '.tmp') }
}
const port = 36100 + Math.floor(Math.random()*8000)
const origin = 'http://127.0.0.1:'+(port+1)
const gameUrl = 'ws://127.0.0.1:'+port+'/ws'
const editUrl = origin.replace('http:', 'ws:')+'/edit'
const sockets = []
let server
async function start() {
  server = spawn(exe,['--data',path],{windowsHide:true,env:{...process.env,PORT:String(port),EDITOR_PORT:String(port+1),WS_LOOPBACK_ONLY:'1'}})
  let log = ''
  server.stderr.on('data',d=>{log+=d})
  server.stdout.on('data',d=>{log+=d})
  for (let i=0;i<60;i++) {
    if (server.exitCode!==null) break
    if (log.includes(origin)) return
    await delay(50)
  }
  throw Error('测试服未启动 '+log)
}
async function stop() {
  for (const ws of sockets.splice(0)) ws.close()
  if (server.exitCode===null) {
    server.kill()
    await once(server,'exit')
  }
}
async function connect(url) {
  const ws = new WebSocket(url, url===editUrl ? {headers:{Origin:origin}} : [])
  sockets.push(ws)
  const messages = []
  ws.onmessage = e=>messages.push(JSON.parse(e.data))
  await once(ws,'open',{signal:AbortSignal.timeout(3000)})
  return {
    send:msg=>ws.send(JSON.stringify(msg)),
    async take(type) {
      for(let i=0;i<150;i++){
        const idx=messages.findIndex(m=>m.type===type)
        if(idx>=0) return messages.splice(idx,1)[0]
        await delay(20)
      }
      throw Error('没有收到 '+(type??'编辑器快照'))
    }
  }
}
try {
  await start()
  const response = await fetch(origin)
  assert.equal(response.status,200)
  const page = await response.text()
  assert.ok(page.includes('实时编辑器'))
  assert.ok(page.includes('data-group="siege"'))
  assert.ok(page.includes('id="operations"'))
  new Function(page.split('<script>')[1].split('</script>')[0])
  assert.equal((await fetch(origin+'/edit',{headers:{Origin:'https://example.org'}})).status,403)
  assert.equal((await fetch(origin+'/edit')).status,403)
  const client = await connect(gameUrl)
  await withoutWrites(async () => {
    client.send({type:'register',username:'editTest',password:'test-only'})
    const failed = await client.take('authResult')
    assert.equal(failed.ok,false)
    assert.equal(failed.token,undefined)
    assert.match(failed.reason,/存档/)
  })
  client.send({type:'register',username:'editTest',password:'test-only'})
  const {token} = await client.take('authResult')
  const {account} = await client.take('account')
  assert.ok(token)
  const editor = await connect(editUrl)
  const state = await editor.take()
  assert.ok(state.readable)
  assert.equal(state.operations.accounts,1)
  assert.equal(state.operations.days.length,7)
  assert.equal(state.operations.days[0].newUsers,1)
  assert.equal(state.operations.days[0].active,0)
  assert.ok(!JSON.stringify(state.operations).includes('editTest'))
  const {siege} = JSON.parse(readFileSync('shared/game-config.json','utf8'))
  const siegeFields = state.fields.filter(f=>f.group==='siege')
  for (const [id, card] of Object.entries(siege)) {
    for (const [key, value] of Object.entries(card)) {
      if (key === 'name' || (id === 'brute' && key === 'skillRadius')) continue
      const field = siegeFields.find(f=>f.id===id && f.key===key)
      assert.equal(field?.value, value, '编辑器初始值有误 '+id+'.'+key)
      assert.equal(field.name, card.name)
    }
  }
  for (const [id,key] of [['charger','chargeSpeed'],['bloom','mendAmount'],['splitter','splitCount'],['prism','warningMs'],['dragon','warningMs']]) {
    assert.ok(state.fields.some(f=>f.group==='monsters' && f.id===id && f.key===key && f.value>0),
      '编辑器缺少新怪物属性 '+id+'.'+key)
  }
  const old = {gold:account.gold,diamonds:account.diamonds}
  assert.deepEqual(state.players,[{id:'editTest',...old}])
  const wallet = {type:'save',group:'players',id:'editTest',old,values:{gold:1300,diamonds:70}}
  client.send(wallet)
  editor.send({...wallet,values:{gold:-1,diamonds:10}})
  assert.notEqual((await editor.take()).result,'ok')
  editor.send(wallet)
  assert.equal((await editor.take()).result,'ok')
  assert.equal((await client.take('account')).account.gold,1300)
  editor.send(wallet)
  assert.match((await editor.take()).result,/变化/)
  client.send({type:'join',token,mode:'campaign',role:'shooter'})
  const welcome = await client.take('welcome')
  await client.take('balance')
  editor.send({...wallet,old:wallet.values,values:{gold:100,diamonds:99}})
  assert.equal((await editor.take()).result,'ok')
  assert.equal((await client.take('reward')).totalDiamonds,99)
  const modify = async (group,id,fields) => {
    const old = Object.fromEntries(state.fields.filter(f=>f.group===group && f.id===id).map(f=>[f.key,f.value]))
    editor.send({type:'save',group,id,old,values:{...old,...fields}})
    return (await editor.take()).result
  }
  assert.notEqual(await modify('roles','shooter',{cooldown:0}),'ok')
  assert.equal(await modify('roles','shooter',{maxHp:30,damage:4,bulletSpeed:780}),'ok')
  const update = await client.take('liveStats')
  const original = state.fields.find(f=>f.group==='roles'&&f.id==='shooter'&&f.key==='maxHp')
  assert.equal(update.players[0].maxHp,welcome.players[0].maxHp+30-original.value)
  assert.equal(update.players[0].hp,update.players[0].maxHp)
  client.send({type:'attack',dirX:1,dirY:0})
  assert.equal((await client.take('bulletFired')).bullet.vx,780)
  // 三种外观共享一组编辑字段。改动后，三个独立角色编号收到完全相同的数值。
  assert.ok(!state.fields.some(f=>f.group==='roles' && ['tide','kestrel'].includes(f.id)))
  assert.equal(await modify('roles','ember',{maxHp:14,damage:3,speed:1.2,cooldown:435}),'ok')
  const preview = await connect(gameUrl)
  const {roles} = await preview.take('balance')
  for (const id of ['ember','tide','kestrel']) {
    assert.deepEqual(roles.find(r=>r.id===id), {id,maxHp:14,damage:3,speed:1.2,cooldown:435})
  }
  assert.equal(await modify('monsters','archer',{cooldown:720,bulletSpeed:400}),'ok')
  assert.notEqual(await modify('monsters','splitter',{splitCount:6}),'ok')
  assert.equal(await modify('monsters','prism',{warningMs:900}),'ok')
  assert.notEqual(await modify('siege','core',{regenEnabled:2}),'ok')
  assert.notEqual(await modify('siege','core',{regenIntervalMs:0}),'ok')
  assert.notEqual(await modify('siege','brute',{skillPower:101}),'ok')
  assert.notEqual(await modify('siege','ram',{buildingsOnly:0.5}),'ok')
  assert.notEqual(await modify('siege','spells',{wardPower:101}),'ok')
  assert.notEqual(await modify('siege','spells',{meteorMs:0}),'ok')
  const spellOverrides={meteorMs:2100,meteorCost:31,veilMs:2600,wardPower:70,healPower:60}
  assert.equal(await modify('siege','spells',spellOverrides),'ok')
  const changedCore = {maxHp:777,regenEnabled:1-siege.core.regenEnabled,regenDelayMs:12000,regenIntervalMs:2100,regenAmount:9}
  assert.equal(await modify('siege','core',changedCore),'ok')
  assert.match(await modify('siege','core',{maxHp:111}),/变化/)
  assert.equal(await modify('siege','frost',{slowPct:54}),'ok')
  assert.equal(await modify('siege','witch',{skillCost:18,skillCooldownMs:7200}),'ok')
  const changes = JSON.parse(readFileSync(join(dir,'balance.json'),'utf8'))
  assert.equal(changes['monsters.archer.cooldown'],720)
  assert.equal(changes['siege.core.regenEnabled'],changedCore.regenEnabled)
  const bag = await connect(gameUrl)
  bag.send({type:'auth',token})
  const before = (await bag.take('account')).account
  for (const count of [0,1.5,100,'1']) {
    bag.send({type:'buy',kind:'relic',id:'shell',count})
    assert.equal((await bag.take('shopResult')).ok,false)
  }
  await withoutWrites(async () => {
    const previous = readFileSync(path)
    bag.send({type:'buy',kind:'relic',id:'shell'})
    const failed = await bag.take('shopResult')
    assert.equal(failed.ok,false)
    assert.match(failed.reason,/存档/)
    assert.ok(readFileSync(path).equals(previous))
    bag.send({type:'auth',token})
    assert.deepEqual((await bag.take('account')).account,before)
  })
  console.log('注册及商店写入失败回滚、背包与余额一致、非法数量拒绝通过')
  bag.send({type:'buy',kind:'relic',id:'shell'})
  assert.ok((await bag.take('shopResult')).ok)
  const bought = (await bag.take('account')).account
  assert.ok(bought.diamonds < 99)
  bag.send({type:'equipRelic',id:'shell'})
  assert.ok((await bag.take('shopResult')).ok)
  await stop()
  await start()
  const restartedEditor = await connect(editUrl)
  const restored = await restartedEditor.take()
  assert.deepEqual(restored.players,[{id:'editTest',gold:100,diamonds:bought.diamonds}])
  const after = await connect(gameUrl)
  after.send({type:'auth',token})
  const saved = (await after.take('account')).account
  assert.deepEqual(saved.relics,['shell'])
  assert.equal(saved.equippedRelic,'shell')
  after.send({type:'equipRelic',id:''})
  assert.equal((await after.take('account')).account.equippedRelic,'')
  assert.equal(restored.fields.find(f=>f.id==='shooter'&&f.key==='maxHp').value,30)
  assert.equal(restored.fields.find(f=>f.id==='archer'&&f.key==='cooldown').value,720)
  assert.equal(restored.fields.find(f=>f.id==='prism'&&f.key==='warningMs').value,900)
  const values = (snapshot,id) => Object.fromEntries(snapshot.fields.filter(f=>f.group==='siege' && f.id===id).map(f=>[f.key,f.value]))
  const core = values(restored,'core')
  for (const [key,value] of Object.entries(changedCore)) assert.equal(core[key],value)
  assert.equal(values(restored,'frost').slowPct,54)
  assert.equal(values(restored,'witch').skillCost,18)
  assert.equal(values(restored,'witch').skillCooldownMs,7200)
  const spells=values(restored,'spells')
  for(const [key,value] of Object.entries(spellOverrides)) assert.equal(spells[key],value)
  // 在已有房间恢复默认，两端都应立即收到配置，无需重开对局。
  const other = await connect(gameUrl)
  other.send({type:'register',username:'siegeTest',password:'test-only'})
  const guest = await other.take('authResult')
  after.send({type:'createRoom',siegeSize:2,attacker:true,role:'shooter'})
  const {room} = await after.take('room')
  other.send({type:'joinRoom',room:room.id,role:'tank'})
  await after.take('room')
  after.send({type:'startRoom'})
  for (const [socket, key] of [[after,token],[other,guest.token]]) {
    await socket.take('roomStarted')
    socket.send({type:'join',mode:'siege',party:room.id,token:key})
    const {config} = await socket.take('siegeInit')
    assert.equal(config.core.maxHp,changedCore.maxHp)
    assert.equal(config.frost.slowPct,54)
    assert.equal(config.witch.skillCost,18)
    assert.deepEqual(config.spells,{...siege.spells,...spellOverrides})
  }
  restartedEditor.send({type:'save',group:'siege',id:'core',old:core,values:values(state,'core')})
  assert.equal((await restartedEditor.take()).result,'ok')
  for (const socket of [after,other]) assert.deepEqual((await socket.take('siegeInit')).config.core,siege.core)
  restartedEditor.send({type:'save',group:'siege',id:'spells',old:spells,values:values(state,'spells')})
  assert.equal((await restartedEditor.take()).result,'ok')
  for(const socket of [after,other]) assert.deepEqual((await socket.take('siegeInit')).config.spells,siege.spells)
  const reset = JSON.parse(readFileSync(join(dir,'balance.json'),'utf8'))
  assert.ok(!Object.keys(reset).some(key=>key.startsWith('siege.core.')))
  console.log('编辑器页面、来源限制、余额校验、在线同步、实战弹速、怪物调参、水晶攻防、装备穿戴与重启持久化通过')
} finally {
  await stop()
  rmSync(dir,{recursive:true,force:true})
}
