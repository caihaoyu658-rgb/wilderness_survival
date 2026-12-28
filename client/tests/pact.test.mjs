import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readChallenge, challengeQuery, watchQuery, ledger, dailyResult, comparison, rememberTarget, crest, lords, rituals } from '../src/game/siege/pact.ts'
import { describeResult, recordBook } from '../src/game/siege/stream.ts'
import { ranks, tiers } from '../src/game/siege/tides.ts'

const match={self:'a',attacker:'bot',bots:['bot'],variant:5,night:4}
const state={
  phase:'finished',concluded:true,participated:true,winner:'defend',wave:11,hp:77,
  contributions:[{name:'a',eligible:true},{name:'b',eligible:true}],
  pact:{day:'2026-12-28',kills:35,bosses:1,uses:2,best:4},
}
const result=describeResult(state,match,123)

test('每日仅统计有效完赛，阵容由锁定席位而非是否取得 MVP 决定',()=>{
  assert.equal(describeResult({...state,participated:false},match,123),undefined)
  assert.equal(describeResult({...state,concluded:false},match,123),undefined)
  assert.equal(describeResult({...state,contributions:[{name:'a',eligible:false}]},match,123),undefined)
  assert.equal(result.team,'双守')
  assert.equal(describeResult({...state,contributions:state.contributions.slice(0,1)},match,124).team,'单守')
  assert.equal(describeResult(state,{...match,bots:['bot','ally']},125).team,'人机搭档')
  assert.equal(recordBook([result]).best[4],11)
  assert.deepEqual(dailyResult(result),{score:11427,team:'双守',day:'2026-12-28'})
  assert.equal(dailyResult({...result,night:3}),undefined)
})

test('分享链接只允许日期、阵容和有界整数，跨天或跨阵容不比较',()=>{
  const daily=dailyResult(result)
  const q=challengeQuery(daily)
  assert.deepEqual(watchQuery({...q,token:'private',redirect:'site'}),q)
  assert.deepEqual(readChallenge(q),daily)
  for (const watchScore of ['1.1','1e3','-5',['1'],'12345678',5])
    assert.equal(readChallenge({...q,watchScore}),undefined)
  assert.equal(readChallenge({...q,watchDay:'2026-02-30'}),undefined)
  assert.equal(readChallenge({...q,watchTeam:'zzz'}),undefined)
  rememberTarget(daily)
  assert.equal(comparison({...daily,team:'单守'}),'')
  assert.equal(comparison({...daily,day:'2026-12-29'}),'')
  assert.equal(comparison({...daily,score:11428}),'超过好友 1 分')
})

test('夜巡本机记录按账号分开，去重、保留搭档最高分与纯外观进度',()=>{
  const db=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),
  }})
  try {
    assert.equal(crest(ledger('a',result)).title,'逐星')
    assert.equal(ledger('a',result).bosses,1)
    assert.equal(ledger('b').board.length,0)
    const second=ledger('a',{...result,hp:1,time:124})
    assert.equal(second.board[0].score,11427)
    assert.equal(crest(ledger('a',{...result,time:125,mate:'c'})).title,'猎王')
    assert.equal(ledger('a').board.length,2)
    assert.equal(crest(ledger('a',{...result,time:126,saved:true})).title,'逆晓')
    db.set('siege:pact:a','not-json')
    assert.equal(ledger('a').bosses,0)
  } finally { delete globalThis.localStorage }
})
test('卡池五阶、首领与协同技能均有提示',()=>{
  assert.equal(Object.keys(ranks).length,10)
  assert.equal(tiers.length,5)
  assert.equal(Object.keys(lords).length,6)
  assert.equal(Object.keys(rituals).length,4)
  assert.ok(Object.values(lords).every(v=>v.tip.length>0 && /^#[a-f0-9]{6}$/.test(v.color)))
})
