// Optional offline asset step: npm install --no-save sharp@0.34.5 in a separate tooling directory.
// Pass that directory as the first argument. Production builds use the committed lossless WebP files.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { stat } from 'node:fs/promises'
const sharp = createRequire(resolve(process.argv[2] || '.', 'package.json'))('sharp')
sharp.concurrency(2)
const sheets=['atlas','tactics','spells','creatures','guardians','isles','caldera']
for (const name of sheets) {
  const base=resolve('client/public/siege',name)
  const file=base+'.png', out=base+'.webp'
  const result=await sharp(file).webp({lossless:true,effort:5}).toFile(out)
  const before=await sharp(file).ensureAlpha().raw().toBuffer()
  const after=await sharp(out).ensureAlpha().raw().toBuffer()
  if (before.length!==after.length) throw new Error(name)
  for(let i=0;i<before.length;i+=4) {
    if (before[i+3]!==after[i+3] || (before[i+3] && before.readUInt32LE(i)!==after.readUInt32LE(i))) throw new Error('Visible pixel mismatch: '+name)
  }
  console.log(name,(await stat(file)).size,result.size)
}
