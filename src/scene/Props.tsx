import { useMemo } from 'react'
import * as THREE from 'three'
import { LAMP, SNOWMAN, TREE, groundHeight, pathMask } from '../lib/layout'
import { mergeParts, pillow, type Part } from '../lib/geometry'
import { mulberry32 } from '../lib/random'
import { paintedMaterial, snowMaterial } from './materials'

/** 雪人、路燈、柵欄、禮物：上色零件與積雪各合併成一個 mesh */
export function Props() {
  const { painted, snow, lampY } = useMemo(() => {
    const r = mulberry32(42)
    const painted: Part[] = []
    const snow: Part[] = []

    // 雪人
    const sx = SNOWMAN.x
    const sz = SNOWMAN.z
    const sy = groundHeight(sx, sz) - 0.012
    const ball = (y: number, k: number) => snow.push({ geo: new THREE.SphereGeometry(k, 28, 20), pos: [sx, sy + y, sz], scale: [1, 0.94, 1] })
    ball(0.085, 0.098)
    ball(0.215, 0.07)
    ball(0.318, 0.051)
    const coal = (x: number, y: number, z: number, k = 0.0068) =>
      painted.push({ geo: new THREE.SphereGeometry(k, 8, 6), pos: [sx + x, sy + y, sz + z], color: '#14161c' })
    coal(-0.018, 0.33, 0.046)
    coal(0.018, 0.33, 0.046)
    for (let i = -2; i <= 2; i++) coal(i * 0.0085, 0.301 + i * i * 0.0016, 0.048, 0.0035)
    for (const y of [0.245, 0.215, 0.185]) coal(0, y, 0.068 - Math.abs(y - 0.215) * 0.2)
    painted.push({ geo: new THREE.ConeGeometry(0.0085, 0.056, 8), pos: [sx, sy + 0.317, sz + 0.074], rot: [Math.PI / 2, 0, 0], color: '#e8731e' })
    painted.push({ geo: new THREE.TorusGeometry(0.047, 0.0145, 10, 28), pos: [sx, sy + 0.272, sz], rot: [Math.PI / 2, 0, 0], color: '#b51f22' })
    painted.push({ geo: new THREE.BoxGeometry(0.024, 0.085, 0.012), pos: [sx + 0.03, sy + 0.232, sz + 0.062], rot: [-0.15, 0.3, 0.12], color: '#b51f22' })
    painted.push({ geo: new THREE.CylinderGeometry(0.058, 0.058, 0.007, 24), pos: [sx, sy + 0.36, sz], rot: [0, 0, -0.1], color: '#17181f' })
    painted.push({ geo: new THREE.CylinderGeometry(0.038, 0.036, 0.062, 24), pos: [sx + 0.003, sy + 0.392, sz], rot: [0, 0, -0.1], color: '#17181f' })
    painted.push({ geo: new THREE.CylinderGeometry(0.0385, 0.0375, 0.014, 24), pos: [sx + 0.001, sy + 0.371, sz], rot: [0, 0, -0.1], color: '#b51f22' })
    for (const s of [1, -1]) {
      painted.push({ geo: new THREE.CylinderGeometry(0.004, 0.0055, 0.15, 6), pos: [sx + s * 0.125, sy + 0.25, sz], rot: [0, 0, s * -1.05], color: '#4a2f1d' })
      painted.push({ geo: new THREE.CylinderGeometry(0.0025, 0.003, 0.045, 5), pos: [sx + s * 0.178, sy + 0.297, sz], rot: [0, 0, s * -0.3], color: '#4a2f1d' })
    }

    // 路燈
    const ly = groundHeight(LAMP.x, LAMP.z)
    const iron = '#1a1d26'
    const L = (geo: THREE.BufferGeometry, y: number, rot?: Part['rot']) => painted.push({ geo, pos: [LAMP.x, ly + y, LAMP.z], rot, color: iron })
    L(new THREE.CylinderGeometry(0.009, 0.013, LAMP.height, 10), LAMP.height / 2)
    L(new THREE.CylinderGeometry(0.02, 0.03, 0.05, 12), 0.025)
    L(new THREE.CylinderGeometry(0.03, 0.02, 0.012, 6), LAMP.height)
    L(new THREE.ConeGeometry(0.05, 0.035, 6), LAMP.height + 0.1)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      painted.push({ geo: new THREE.BoxGeometry(0.004, 0.08, 0.004), pos: [LAMP.x + Math.cos(a) * 0.031, ly + LAMP.height + 0.045, LAMP.z + Math.sin(a) * 0.031], color: iron })
    }
    snow.push({ geo: new THREE.SphereGeometry(0.04, 16, 10), pos: [LAMP.x, ly + LAMP.height + 0.112, LAMP.z], scale: [1, 0.42, 1] })

    // 沿著玻璃內緣的木柵欄
    for (const [a0, a1] of [[0.12, 1.2], [1.95, 2.9]]) {
      const n = Math.round((a1 - a0) / 0.095)
      let prev: THREE.Vector3 | null = null
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n
        const x = Math.cos(a) * 1.2
        const z = Math.sin(a) * 1.2
        if (pathMask(x, z) > 0.1) {
          prev = null
          continue
        }
        const y = groundHeight(x, z)
        const c = `hsl(${22 + r() * 8}, 34%, ${32 + r() * 9}%)`
        painted.push({ geo: new THREE.BoxGeometry(0.02, 0.15, 0.02), pos: [x, y + 0.06, z], rot: [(r() - 0.5) * 0.12, -a, (r() - 0.5) * 0.12], color: c })
        snow.push({ geo: new THREE.SphereGeometry(0.0165, 10, 8), pos: [x, y + 0.137, z], scale: [1, 0.62, 1] })
        const cur = new THREE.Vector3(x, y, z)
        if (prev) {
          const mid = prev.clone().add(cur).multiplyScalar(0.5)
          const len = prev.distanceTo(cur)
          const yaw = -Math.atan2(cur.z - prev.z, cur.x - prev.x)
          for (const h of [0.05, 0.1]) painted.push({ geo: new THREE.BoxGeometry(len + 0.01, 0.013, 0.009), pos: [mid.x, mid.y + h, mid.z], rot: [0, yaw, 0], color: c })
          snow.push({ geo: pillow(len, 0.018, 0.011, i, 8, 6), pos: [mid.x, mid.y + 0.106, mid.z], rot: [0, yaw, 0] })
        }
        prev = cur
      }
    }

    // 樹下的禮物
    const gifts: [number, number, number, number, string, string][] = [
      [-0.2, 0.5, 0.12, 0.09, '#a5191d', '#f0c875'],
      [-0.02, 0.6, 0.1, 0.12, '#1f5f46', '#e9e2d2'],
      [0.17, 0.53, 0.13, 0.075, '#d9c49a', '#a5191d'],
      [0.1, 0.68, 0.07, 0.06, '#27406f', '#f0c875'],
    ]
    for (const [ox, oz, w, h, body, ribbon] of gifts) {
      const x = TREE.x + ox
      const z = TREE.z + oz
      const y = groundHeight(x, z) - 0.008
      const rot = r() * 1.2 - 0.6
      const put = (geo: THREE.BufferGeometry, oy: number, color: string) => painted.push({ geo, pos: [x, y + oy, z], rot: [0, rot, 0], color })
      put(new THREE.BoxGeometry(w, h, w), h / 2, body)
      put(new THREE.BoxGeometry(w * 1.02, h * 1.02, w * 0.17), h / 2, ribbon)
      put(new THREE.BoxGeometry(w * 0.17, h * 1.02, w * 1.02), h / 2, ribbon)
      for (const s of [1, -1])
        painted.push({ geo: new THREE.TorusGeometry(w * 0.15, w * 0.045, 8, 16), pos: [x + s * w * 0.13 * Math.cos(rot), y + h * 1.02 + w * 0.09, z - s * w * 0.13 * Math.sin(rot)], rot: [0, rot, s * 0.5], color: ribbon })
    }
    return { painted: mergeParts(painted), snow: mergeParts(snow), lampY: ly + LAMP.height + 0.046 }
  }, [])

  return (
    <>
      <mesh geometry={painted} material={paintedMaterial} castShadow receiveShadow />
      <mesh geometry={snow} material={snowMaterial} castShadow receiveShadow />
      <mesh position={[LAMP.x, lampY, LAMP.z]}>
        <sphereGeometry args={[0.021, 14, 10]} />
        <meshBasicMaterial color={[7, 4.2, 1.7]} toneMapped={false} />
      </mesh>
    </>
  )
}
