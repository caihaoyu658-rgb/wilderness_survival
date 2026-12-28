const sheets = ['atlas', 'creatures', 'guardians', 'tactics', 'spells']
const url = (name: string) => '/siege/' + name + (name.startsWith('map') ? '.png' : '.webp')

// 只在已加入攻防房间后预取两张地图共用的图集。切换地图不重复申请。
export function preloadSheets() {
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
  const links = sheets.map(name => {
    const link = document.createElement('link')
    link.rel = 'preload'
    link.as = 'image'
    link.fetchPriority = 'low'
    link.href = url(name)
    document.head.append(link)
    return link
  })
  return () => links.forEach(link => link.remove())
}

export interface ArtProgress { ready: number; total: number; retrying: number }

async function decode(name: string) {
  const image = new Image()
  image.src = url(name)
  try { await image.decode() }
  catch (error) {
    if (!image.src.endsWith('.webp')) throw error
    image.src='/siege/'+name+'.png'
    await image.decode()
  }
  return image
}

// 按已解码的资源计数，不把下载开始当作加载成功。单个文件失败只重试该文件。
export async function loadSiegeArt(map: string, report: (progress: ArtProgress) => void) {
  const files = [map, ...sheets]
  let ready = 0, retrying = 0
  const update = () => report({ ready, total: files.length, retrying })
  update()
  const entries = await Promise.all(files.map(async (name, index) => {
    let image: HTMLImageElement
    try {
      image = await decode(name)
    } catch {
      ++retrying
      update()
      await new Promise(resolve => setTimeout(resolve, 300))
      image = await decode(name)
      --retrying
    }
    ++ready
    update()
    return [index === 0 ? 'map' : name, image] as const
  }))
  return Object.fromEntries(entries)
}
