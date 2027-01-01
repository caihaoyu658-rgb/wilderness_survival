import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arts, forms, linkHint, paths, towerPaths } from '../src/game/siege/guard.ts'
import { battleTier, renderSize } from '../src/game/quality.ts'

test('职业与进化提示覆盖所有分支，旧塔和敌方单位不出现菜单',()=>{
  assert.equal(Object.keys(arts).length,16)
  assert.equal(new Set(Object.values(arts).map(a=>a.title)).size,16)
  assert.equal(Object.keys(paths).length,6)
  for (const kind of Object.keys(paths)) {
    const pair=towerPaths({kind,level:1})
    assert.equal(pair.length,2)
    assert.notEqual(pair[0][0],pair[1][0])
    assert.equal(towerPaths({kind}),undefined)
  }
  assert.equal(towerPaths({kind:'wolf',level:1}),undefined)
})
test('双守提示分开等待与接招，失去距离优先提示靠近',()=>{
  for (const form of Object.keys(forms)) {
    const s={form,windowMs:3100,near:true,by:'first'}
    assert.match(linkHint(s,'first'),/等队友/)
    assert.match(linkHint(s,'second'),/接招/)
    assert.match(linkHint({...s,near:false},'second'),/靠近/)
    assert.match(linkHint({...s,flashMs:500},'first'),/能量/)
    assert.equal(linkHint({form},'second'),'')
  }
})
test('暂时降低一档，始终保持相同比例，解除后回到原选项',()=>{
  for (const [pref,effective] of [['smooth','smooth'],['hd','smooth'],['ultra','hd']]) {
    assert.equal(battleTier(pref,true),effective)
    const {width,height}=renderSize(1600,1000,effective)
    assert.equal(width/height,1.6)
    assert.equal(battleTier(pref,false),pref)
  }
})
