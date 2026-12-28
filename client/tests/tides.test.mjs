import test from 'node:test'
import assert from 'node:assert/strict'
import { newLesson, lessonInput, lessonTick, nextMove } from '../src/game/siege/lesson.ts'
import { battleNote, debrief, hitNote, sourceLabel, stamp, tideCards, tidePrompt } from '../src/game/siege/tides.ts'
import { rememberRoom, scoreDuel } from '../src/services/party.ts'

test('起手提醒只给没有出手的单人潮印，选牌和危急状态优先',()=>{
  const s={phase:'playing',tides:{}}
  assert.match(battleNote(s,true,4000,false),/禁区外/)
  assert.match(battleNote(s,false,7999,false),/放在晨晶旁/)
  assert.equal(battleNote(s,false,3999,false),undefined)
  assert.equal(battleNote(s,false,8000,false),undefined)
  assert.equal(battleNote(s,false,5000,true),undefined)
  for (const patch of [{tides:undefined},{tides:{offers:['shell']}},{tides:{surgeMs:3000}},{ferry:{}},{phase:'finished'}])
    assert.equal(battleNote({...s,...patch},false,5000,false),undefined)
})

test('分工只在守方当前快照有效，旧服、对手、切出战斗都不显示',()=>{
  const state={phase:'playing'}
  for (const partner of ['west','east','cover','altar','ferry']) {
    const s={...state,partner}
    assert.ok(battleNote(s,false,12000,true))
    assert.equal(battleNote(s,true,12000,true),undefined)
    assert.equal(battleNote({...s,phase:'finished'},false,12000,true),undefined)
  }
  assert.equal(battleNote(state,false,12000,true),undefined)
})

for (const attack of [false,true]) {
  test('初渡：' + (attack?'攻':'守') + '两次落点与结束条件', () => {
    const s=newLesson(attack)
    assert.ok(nextMove(s).includes(attack?'风狼':'星矢塔'))
    assert.equal(lessonInput(s,'spell'),false)
    for (const step of ['unit','ring','spell','ring']) {
      const before={...s}
      lessonTick(s)
      assert.deepEqual(s,before)
      assert.equal(lessonInput(s,step),true)
      assert.equal(lessonInput(s,step),false)
    }
    for (let i=0;i<32;i++) lessonTick(s)
    assert.equal(s.step,'done')
    assert.equal(s.crystal,attack?0:24)
    assert.equal(s.wolfHp,attack?50:0)
    const before={...s}
    lessonTick(s)
    assert.deepEqual(s,before)
  })
}

function start(id, attacker, {next=true, other='乙', map=1, bot=false, self='1'}={}) {
  const members=[{id:'1',name:'甲'}, {id:'2',name:other,bot}]
  rememberRoom({id:String(id),name:next?'再战·'+(id-1):'普通房',hostId:'1',selfId:self,
    siege:true,arena:false,maxPlayers:2,startLevel:map,attacker,members})
}

test('好友三局两胜：两侧记分、同局去重、换边、结束重置',()=>{
  for(const self of ['1','2']){
    rememberRoom(null)
    start(1,'甲',{self})
    const one=scoreDuel('1','attack')
    assert.equal(one.mine,self==='1'?1:0)
    assert.deepEqual(scoreDuel('1','attack'),one)
    start(2,'乙',{self})
    const two=scoreDuel('2','attack')
    assert.deepEqual([two.mine,two.theirs,two.complete],[1,1,false])
    start(3,'甲',{self})
    const three=scoreDuel('3','defend')
    assert.equal(three.complete,true)
    assert.equal(three.mine,self==='1'?1:2)
    start(4,'乙',{self})
    const four=scoreDuel('4','defend')
    assert.equal(four.theirs+four.mine,1)
  }
})

test('普通新局、换图、换对手、同边、中断和人机不继承',()=>{
  for (const change of [{next:false},{map:2},{other:'丙'},{same:true}]) {
    start(10,'甲',{next:false})
    scoreDuel('10','defend')
    start(11,change.same?'甲':(change.other??'乙'),change)
    const s=scoreDuel('11','attack')
    assert.equal(s.mine+s.theirs,1)
    assert.equal(scoreDuel('10','attack'),undefined)
  }
  start(12,'甲',{bot:true})
  assert.equal(scoreDuel('12','attack'),undefined)
  start(13,'乙')
  assert.equal(scoreDuel('13',''),undefined)
  start(14,'甲')
  assert.equal(scoreDuel('14','attack').mine,1)
})

test('复盘：零破防不伪造受损，取消不展示，正确换算时刻',()=>{
  const state={concluded:true,turns:{first:-1,critical:-1,peak:0,loss:0,elapsed:180000}}
  assert.equal(stamp(59999),'0:59')
  assert.equal(debrief(state,true).duration,'3:00')
  assert.deepEqual(debrief(state,true).entries,['全程未破防'])
  assert.equal(debrief({...state,concluded:false},true),undefined)
  assert.equal(debrief({},false),undefined)
  state.turns={first:8000,peakAt:72123,peak:28,critical:76500,loss:354,elapsed:120000}
  assert.deepEqual(debrief(state,false).entries,['0:08 首次破防','1:12 最重一击 −28','1:16 晨晶告急'])
  assert.match(debrief({...state,crossings:['attack']},false).tip,/守护/)
})

test('受击快照：用服务端实扣，不把技能面板或渡灯伤害当成普攻',()=>{
  const config={ram:{name:'破城甲虫'},witch:{name:'雾巫'}}
  const skills={witch:'雾蚀'}
  const hit={kind:'witch',skill:true,amount:8,prevented:12,side:'west'}
  const note=hitNote(hit,config,skills)
  assert.equal(note.text,'西侧 · 雾巫 · 雾蚀 −8 · 减免 12')
  assert.equal(note.short,'雾蚀')
  assert.equal(sourceLabel({...hit,skill:false},config,skills),'雾巫')
  assert.equal(hitNote(undefined,config,skills),undefined)
  const shielded=hitNote({...hit,kind:'ferry',skill:false,amount:0},config,skills)
  assert.equal(shielded.short,'渡灯')
  assert.equal(shielded.value,'抵挡')
  assert.equal(shielded.blocked,true)
})

test('战报：最大累计伤害与最后一击分开，完全挡下的渡灯不误导复盘',()=>{
  const ram={kind:'ram',skill:false,amount:180}
  const witch={kind:'witch',skill:true,amount:7}
  const t={first:2000,critical:13000,peakAt:9000,peak:15,loss:187,elapsed:16000,
    prevented:25,restored:0,sources:[witch,ram]}
  const s={concluded:true,winner:'attack',hp:0,crossings:['attack'],turns:t,coreHit:{...ram,amount:3}}
  const report=debrief(s,false)
  assert.equal(report.main.kind,'ram')
  assert.equal(report.last.amount,3)
  assert.equal(report.sources[0].amount,180)
  assert.equal(t.sources[0],witch)
  assert.doesNotMatch(report.tip,/渡灯/)
  assert.match(report.tip,/攻城怪/)
  assert.match(debrief({...s,coreHit:witch},false).tip,/范围技能/)
  const ferry={...witch,skill:false,kind:'ferry'}
  assert.match(debrief({...s,coreHit:ferry,turns:{...t,sources:[ram,ferry]}},false).tip,/渡灯/)
  const survived={...s,hp:25,winner:'defend',turns:{...t,restored:35}}
  assert.equal(debrief(survived,true).last,undefined)
  assert.match(debrief(survived,true).tip,/回血/)
  assert.equal(debrief({...s,concluded:false},false),undefined)
})

test('潮印显示：兼容旧服务端，不混用攻守的爆发效果',()=>{
  assert.equal(tidePrompt({},true),'')
  assert.deepEqual(Object.keys(tideCards).sort(),[
    'haste','shell','spell','stride','supply',
    'roots','interest','fury','wildfire','frostbite','spark','chrono','tempest','wraith','volley',
  ].sort())
  const state={tides:{surgeMs:1001}}
  assert.match(tidePrompt(state,true),/攻速.*2秒/)
  assert.match(tidePrompt(state,false),/减伤.*2秒/)
})
