import test from 'node:test'
import assert from 'node:assert/strict'
import { archive, ending, ferryMessage, letterFor, letters, unlockLetter } from '../src/game/siege/dawn.ts'

test('两图两岸：四封不同的来信、四种战果，不给取消局配结局', () => {
  assert.equal(new Set(letters.map(l => l.id)).size, 4)
  const endings = new Set()
  for (const entry of letters) {
    assert.equal(letterFor(entry.map, entry.attack), entry)
    endings.add(ending(entry.map, entry.attack ? 'attack' : 'defend'))
  }
  assert.equal(endings.size, 4)
  assert.equal(ending(1, ''), '')
})

test('正常完赛不论胜负收信；中退、取消和旧服不解锁，重复完赛不覆盖其他信', () => {
  const values = new Map()
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
    } })
    for (const state of [{ winner: 'attack' }, { concluded: false, winner: 'defend' }, { concluded: true, winner: '' },
      { concluded: true, winner: 'attack', participated: false }]) {
      assert.equal(unlockLetter(2, true, state), undefined)
    }
    assert.equal(archive().length, 0)
    const done = { concluded: true, winner: 'attack' }
    for (const l of letters) {
      assert.equal(unlockLetter(l.map, l.attack, done), l)
      assert.equal(unlockLetter(l.map, l.attack, done), undefined)
    }
    assert.deepEqual(archive(), letters)
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('disabled') } })
    assert.deepEqual(archive(), [])
    assert.equal(unlockLetter(1, true, done), undefined)
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before)
    else delete globalThis.localStorage
  }
})

test('渡灯：预警方向、双方提示、争夺和结算取服务端实值', () => {
  const f = { phase: 'warning', ms: 4200, x: 240, leader: '' }
  assert.match(ferryMessage(f, true).title, /西岸渡灯.*5s/)
  assert.match(ferryMessage(f, true).text, /召怪/)
  assert.match(ferryMessage({ ...f, x: 1360 }, false).title, /东岸/)
  assert.match(ferryMessage(f, false).text, /英雄/)
  assert.match(ferryMessage({ ...f, phase: 'crossing', contested: true }, true).text, /争夺/)
  const result = { ...f, phase: 'result', amount: 9 }
  assert.match(ferryMessage(result, false).text, /双方未得灯/)
  assert.match(ferryMessage({ ...result, leader: 'attack' }, false).text, /晨晶 −9/)
  assert.match(ferryMessage({ ...result, leader: 'defend' }, true).text, /生命源 \+9/)
  assert.match(ferryMessage({ ...result, amount: 0, leader: 'defend' }, false).text, /生命源已满/)
  assert.match(ferryMessage({ ...result, amount: 0, leader: 'attack' }, true).text, /晨晶未受损/)
})

test('渡灯倒计时：够得灯、只够争平、胜负已定时给出不同选择', () => {
  const msg = (charge, ms, attack, ward, contested = false) => ferryMessage({
    x: 320, phase: 'crossing', leader: charge >= 1000 ? 'attack' : charge <= -1000 ? 'defend' : '',
    threshold: 1000, charge, ms, contested,
  }, attack, ward).text
  const f = { x: 340, phase: 'crossing', leader: 'attack', threshold: 1000, charge: 1300 }
  const read = (ms, ward='ready') => ferryMessage({ ...f, ms }, false, ward)
  assert.match(read(2030).title, /2\.1s/)
  assert.equal(read(1801).highlightWard, false)
  assert.equal(read(1800).highlightWard, true)
  assert.match(read(301).text, /争平或守护晨晶/)
  assert.equal(read(301).focusCore, false)
  assert.equal(read(300).focusCore, true)
  assert.equal(read(300, 'covered').highlightWard, false)
  assert.match(msg(-1030, 2030, true), /独占还需 2\.1s/)
  assert.match(msg(1030, 2029, false), /独占争平/)
  assert.match(msg(1300, 301, false, undefined, true), /清敌争平/)
  assert.match(msg(1300, 300, false, 'ready'), /施放守护/)
  assert.match(msg(1300, 300, false, 'covered'), /已罩住/)
  assert.match(msg(1300, 300, false), /回防晨晶/)
  assert.match(msg(-1300, 300, true), /转攻晨晶/)
  assert.match(msg(-1300, 300, false), /稳得灯/)
  assert.match(msg(-1300, 301, false), /守住灯圈/)
  assert.match(msg(600, 400, true), /独占还需 0.4s/)
  assert.match(msg(-600, 400, true), /守住平局/)
  assert.match(msg(0, 999, false), /将平/)
})
