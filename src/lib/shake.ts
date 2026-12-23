import * as THREE from 'three'
import { mulberry32 } from './random'

const rand = mulberry32(99)

/** 搖晃事件的共用狀態；每一幀由雪花模擬與雪球晃動各自讀取，不觸發 React render。 */
export const shake = {
  /** 遞增序號，讀取端比對後就知道有新的搖晃 */
  id: 0,
  dir: new THREE.Vector3(),
  strength: 0,
}

export function triggerShake(strength = 1, dir?: { x: number; y: number; z: number }) {
  const a = rand() * Math.PI * 2
  if (dir) shake.dir.set(dir.x, dir.y, dir.z)
  else shake.dir.set(Math.cos(a), 0.35, Math.sin(a) * 0.6)
  if (shake.dir.lengthSq() < 1e-6) shake.dir.set(1, 0, 0)
  shake.dir.normalize()
  shake.strength = strength
  shake.id++
}

export type MotionState = 'unsupported' | 'insecure' | 'prompt' | 'on' | 'denied'

type IOSMotion = { requestPermission?: () => Promise<'granted' | 'denied'> }

const isTouch = () => navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches

export function initialMotionState(): MotionState {
  if (!isTouch()) return 'unsupported'
  if (!window.isSecureContext) return 'insecure'
  if (typeof DeviceMotionEvent === 'undefined') return 'unsupported'
  return (DeviceMotionEvent as unknown as IOSMotion).requestPermission ? 'prompt' : 'on'
}

/** iOS 必須在使用者手勢中呼叫 */
export async function requestMotion(): Promise<MotionState> {
  try {
    const r = await (DeviceMotionEvent as unknown as IOSMotion).requestPermission!()
    return r === 'granted' ? 'on' : 'denied'
  } catch {
    return 'denied'
  }
}

export function listenMotion() {
  const gravity = new THREE.Vector3()
  const a = new THREE.Vector3()
  let primed = false
  let last = 0
  const onMotion = (e: DeviceMotionEvent) => {
    const lin = e.acceleration
    if (lin && lin.x !== null) {
      a.set(lin.x ?? 0, lin.y ?? 0, lin.z ?? 0)
    } else {
      const g = e.accelerationIncludingGravity
      if (!g || g.x === null) return
      a.set(g.x ?? 0, g.y ?? 0, g.z ?? 0)
      // 沒有線性加速度的裝置：用低通濾波估計重力再扣除
      if (!primed) {
        gravity.copy(a)
        primed = true
      }
      gravity.lerp(a, 0.1)
      a.sub(gravity)
    }
    const m = a.length()
    if (m > 9 && e.timeStamp - last > 110) {
      last = e.timeStamp
      triggerShake(Math.min(1.3, m / 20), a)
    }
  }
  window.addEventListener('devicemotion', onMotion)
  return () => window.removeEventListener('devicemotion', onMotion)
}
