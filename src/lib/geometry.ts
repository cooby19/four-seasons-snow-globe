import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { noise2 } from './random'

export type Part = {
  geo: THREE.BufferGeometry
  pos?: [number, number, number]
  rot?: [number, number, number]
  scale?: [number, number, number]
  color?: THREE.ColorRepresentation
}

/** 把許多零件合併成單一 geometry（帶頂點色），大幅減少 draw call。 */
export function mergeParts(parts: Part[]) {
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const c = new THREE.Color()
  const list = parts.map(({ geo, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], color = '#fff' }) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone()
    m.compose(new THREE.Vector3(...pos), q.setFromEuler(e.set(...rot)), new THREE.Vector3(...scale))
    g.applyMatrix4(m)
    c.set(color)
    const n = g.attributes.position.count
    const col = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) c.toArray(col, i * 3)
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k)
    }
    return g
  })
  const merged = mergeGeometries(list, false)!
  list.forEach((g) => g.dispose())
  new Set(parts.map((p) => p.geo)).forEach((g) => g.dispose())
  return merged
}

/** 蓬鬆的積雪塊：中央厚、邊緣圓潤收邊，並帶一點不規則起伏。 */
export function pillow(w: number, d: number, t: number, seed = 0, sx = 28, sz = 28) {
  const g = new THREE.PlaneGeometry(1, 1, sx, sz)
  g.rotateX(-Math.PI / 2)
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2
    const v = p.getZ(i) * 2
    // 頂點往邊緣集中，圓角才會平滑
    const uu = Math.sin((u * Math.PI) / 2)
    const vv = Math.sin((v * Math.PI) / 2)
    const profile = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(uu), 5)), 0.5) * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(vv), 5)), 0.5)
    const x = uu * w * 0.5
    const z = vv * d * 0.5
    const n = noise2(x * 9 + seed * 13.7, z * 9 + seed * 5.1)
    const wobble = 1 + (noise2(x * 7 + z * 7 + seed * 3, seed) - 0.5) * 0.07
    p.setXYZ(i, x * wobble, profile * t * (0.65 + n * 0.7), z * wobble)
  }
  g.computeVertexNormals()
  return g
}

/** 一根針葉樹枝，沿 +Z 長度 1。針葉為單片三角形，法線偏上讓受光柔和。 */
export function frond(steps: number) {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const inner = new THREE.Color('#0b2b1f')
  const outer = new THREE.Color('#2f7550')
  const snow = new THREE.Color('#dce9f7')
  const dir = new THREE.Vector3()
  const side = new THREE.Vector3()
  const n = new THREE.Vector3()
  const c = new THREE.Color()
  const rows = [
    [1, 0.05], [-1, 0.05], [0.7, 0.55], [-0.7, 0.55], [0.6, -0.5], [-0.6, -0.5],
  ]
  for (let i = 0; i < steps; i++) {
    const t = 0.06 + (i / (steps - 1)) * 0.92
    rows.forEach(([x, y], k) => {
      const jitter = noise2(i * 3.1, k * 7.7)
      const len = (0.34 * (1 - t * 0.62) + 0.03) * (0.75 + jitter * 0.5)
      const z = t + (k % 2) * (0.4 / steps)
      dir.set(x, y, 0.85 + jitter * 0.3).normalize()
      side.set(-dir.z, 0, dir.x).normalize().multiplyScalar(0.03)
      const tip = dir.clone().multiplyScalar(len)
      pos.push(-side.x, -side.y, z - side.z, side.x, side.y, z + side.z, tip.x, tip.y, z + tip.z)
      n.set(x * 0.5, y + 0.75, 0.35).normalize()
      for (let v = 0; v < 3; v++) nor.push(n.x, n.y, n.z)
      c.copy(inner).lerp(outer, t * 0.55)
      col.push(c.r, c.g, c.b, c.r, c.g, c.b)
      c.copy(outer).lerp(snow, y > 0.3 ? 0.35 + jitter * 0.55 : 0.05)
      col.push(c.r, c.g, c.b)
    })
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/** 兩點之間自然下垂的電線取樣點 */
export function sag(a: THREE.Vector3, b: THREE.Vector3, count: number, drop: number) {
  const out: THREE.Vector3[] = []
  for (let i = 0; i <= count; i++) {
    const t = i / count
    const p = a.clone().lerp(b, t)
    p.y -= drop * 4 * t * (1 - t)
    out.push(p)
  }
  return out
}
