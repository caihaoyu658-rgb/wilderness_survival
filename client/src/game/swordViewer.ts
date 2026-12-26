import {
  DirectionalLight, HemisphereLight, Mesh, OrthographicCamera, PCFSoftShadowMap, Scene,
  Texture, Vector3, WebGLRenderer, type Group, type Material,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { SwordHero } from './animeHeroes'

// Hair and complexion maps are embedded in the GLB. Base colour and emission
// can share the same bitmap, so release it only after disposing the materials.
function disposeModel(model: Group) {
  const materials = new Set<Material>()
  const textures = new Set<Texture>()
  const bitmaps = new Set<ImageBitmap>()
  model.traverse(part => {
    if (!(part instanceof Mesh)) return
    part.geometry.dispose()
    if (Array.isArray(part.material)) part.material.forEach(m => materials.add(m))
    else materials.add(part.material)
  })
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value instanceof Texture) textures.add(value)
    mat.dispose()
  }
  for (const tex of textures) {
    if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) bitmaps.add(tex.image)
    tex.dispose()
  }
  for (const bitmap of bitmaps) bitmap.close()
}

/** 只在用户旋转、缩放、切换角色或改变窗口大小时渲染。 */
export function createSwordViewer(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFSoftShadowMap
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 12)
  scene.add(new HemisphereLight(0xfff6ff, 0xc4cbff, 1.12))
  function light(x: number, y: number, z: number, intensity: number, color: number) {
    const lamp = new DirectionalLight(color, intensity)
    lamp.position.set(x,y,z)
    scene.add(lamp)
    return lamp
  }
  const key = light(-3, 6, 5, 1.92, 0xffe7d9)
  key.target.position.y = 1.04
  scene.add(key.target)
  key.castShadow = true
  const size = canvas.clientWidth > 425 ? 2048 : 1024
  key.shadow.mapSize.set(size, size)
  key.shadow.bias = -.0002
  key.shadow.normalBias = .002
  key.shadow.camera = new OrthographicCamera(-1.18, 1.18, 1.18, -1.18, 5, 11)
  light(4, 2, 4, .92, 0xd3e3ff)
  light(2, 3, -4, 4.3, 0xcaddff)
  light(-4, 1, -2, 2.2, 0xffceb0)
  const loader = new GLTFLoader()
  let model: Group | undefined
  let closeUp = false
  let angle = 0
  const focus = new Vector3()
  function render() {
    if (!model) return
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
    const height = closeUp ? Math.max(.69, .44 / aspect)
      : Math.max(canvas.clientHeight < 380 ? 2.56 : 2.34, 1.58 / aspect)
    camera.top = height / 2
    camera.bottom = -camera.top
    camera.right = height * aspect / 2
    camera.left = -camera.right
    model.rotation.y = angle
    focus.set(0, .91, 0)
    if (closeUp) {
      model.getObjectByName('Head')?.getWorldPosition(focus)
      focus.y -= .067
    }
    camera.position.set(focus.x + .68, focus.y + (closeUp ? .13 : .32), focus.z + 5)
    camera.lookAt(focus)
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  const resize = () => {
    if (!canvas.clientHeight || !canvas.clientWidth) return
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  return {
    async load(role: SwordHero, signal: AbortSignal) {
      const response = await fetch('/characters/' + role + '.glb', { signal })
      if (!response.ok) throw new Error('模型加载失败')
      const gltf = await loader.parseAsync(await response.arrayBuffer(), '')
      if (signal.aborted) {
        disposeModel(gltf.scene)
        return
      }
      if (model) {
        scene.remove(model)
        disposeModel(model)
      }
      model = gltf.scene
      model.traverse(part => {
        if (part instanceof Mesh) {
          part.castShadow = !part.material.transparent
          part.receiveShadow = true
        }
      })
      scene.add(model)
      angle = 0
      resize()
    },
    rotate(radians: number) { angle += radians; render() },
    zoom(detail: boolean) { closeUp = detail; render() },
    reset() { angle = 0; render() },
    dispose() {
      observer.disconnect()
      if (model) disposeModel(model)
      key.shadow.dispose()
      renderer.dispose()
    },
  }
}
