import { useFrame } from '@react-three/fiber'
import { useRef, type ReactNode } from 'react'
import type { Group } from 'three'
import { TABLE_Y } from '../lib/layout'
import { shake } from '../lib/shake'

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** 被搖晃時整顆雪球以彈簧方式晃動再回穩（支點在底座） */
export function GlobeRig({ motion, children }: { motion: { active: boolean }; children: ReactNode }) {
  const ref = useRef<Group>(null!)
  const s = useRef({ x: 0, vx: 0, z: 0, vz: 0, y: 0, vy: 0, seen: shake.id })

  useFrame((_, delta) => {
    const a = s.current
    if (a.seen !== shake.id) {
      a.seen = shake.id
      if (!reduced()) {
        const k = shake.strength
        a.vx = Math.max(-3, Math.min(3, a.vx + shake.dir.x * 2.5 * k))
        a.vz = Math.max(-3, Math.min(3, a.vz + shake.dir.z * 2.5 * k))
        a.vy = Math.min(1.6, a.vy + 1.1 * k)
      }
      motion.active = true
    }
    if (!motion.active) return
    let left = Math.min(delta, 0.05)
    while (left > 0) {
      const dt = Math.min(left, 1 / 120)
      left -= dt
      a.vx += (-260 * a.x - 6.5 * a.vx) * dt
      a.vz += (-260 * a.z - 6.5 * a.vz) * dt
      a.vy -= 13 * dt
      a.x += a.vx * dt
      a.z += a.vz * dt
      a.y += a.vy * dt
      if (a.y < 0) {
        a.y = 0
        a.vy = Math.abs(a.vy) > 0.25 ? -a.vy * 0.3 : 0
      }
    }
    const energy = Math.abs(a.x) + Math.abs(a.z) + a.y + (Math.abs(a.vx) + Math.abs(a.vz) + Math.abs(a.vy)) * 0.05
    if (energy < 0.0015) {
      a.x = a.z = a.y = a.vx = a.vz = a.vy = 0
      motion.active = false
    }
    const g = ref.current
    const tilt = 0.42
    g.rotation.set(a.z * tilt, 0, -a.x * tilt)
    // 傾斜時略微抬高，底座邊緣才不會穿進桌面
    const lift = Math.hypot(a.x, a.z) * tilt * 1.6
    g.position.set(a.x * 0.6, TABLE_Y + a.y + lift, a.z * 0.6)
  })

  return (
    <group ref={ref} position-y={TABLE_Y}>
      <group position-y={-TABLE_Y}>{children}</group>
    </group>
  )
}
