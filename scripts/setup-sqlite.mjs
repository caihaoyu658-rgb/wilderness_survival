// Windows 构建使用固定版本的 SQLite 官方 amalgamation，Linux 使用系统开发包。
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dir = fileURLToPath(new URL('../tools/', import.meta.url))
const name = 'sqlite-amalgamation-3550000'
const archive = join(dir, name + '.zip')
const digest = data => createHash('sha256').update(data).digest('hex')
const valid = (file, hash) => existsSync(file) && digest(readFileSync(file)) === hash
const sourcesOk = () =>
  valid(join(dir, name, 'sqlite3.c'), 'd16663a4682aed21b2e595c68d94758b94c1efba655636093cf18f12b4c1df5a') &&
  valid(join(dir, name, 'sqlite3.h'), '40f64c4288bb9ec835d5f8926bfcbb610e715af625d4041a4d82beaaa3945ed6')
if (!sourcesOk()) {
  mkdirSync(dir, { recursive: true })
  const hash = 'c3408626159420e3096ff78825648787eb92e3e1250ecbae1ea096cfeb1fd782'
  if (!valid(archive, hash)) {
    const response = await fetch('https://sqlite.org/2026/' + name + '.zip', { signal: AbortSignal.timeout(60000) })
    if (!response.ok) throw Error('SQLite 下载失败: ' + response.status)
    const data = Buffer.from(await response.arrayBuffer())
    if (digest(data) !== hash) throw Error('SQLite 压缩包校验失败')
    writeFileSync(archive, data)
  }
  execFileSync('tar', ['-xf', archive, '-C', dir, name + '/sqlite3.c', name + '/sqlite3.h'], { windowsHide: true })
  if (!sourcesOk()) throw Error('SQLite 源文件校验失败')
}
