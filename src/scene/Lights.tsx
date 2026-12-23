import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import type { Theme } from '../lib/season'
import { CABIN, GROUND_Y, LAMP, TREE } from '../lib/layout'

const at = (x: number, y: number, z: number): [number, number, number] => [
  CABIN.x + x * Math.cos(CABIN.rot) + z * Math.sin(CABIN.rot),
  GROUND_Y + y,
  CABIN.z - x * Math.sin(CABIN.rot) + z * Math.cos(CABIN.rot),
]

/** 雪球內的暖色光源位置，雪花 shader 也會用到 */
export const WARM_LIGHTS = {
  window: at(0.16, 0.2, CABIN.d / 2 + 0.34),
  side: at(CABIN.w / 2 + 0.2, 0.27, 0),
  tree: [TREE.x - 0.05, GROUND_Y + 0.42, TREE.z + 0.58] as [number, number, number],
  lamp: [LAMP.x, GROUND_Y + LAMP.height + 0.08, LAMP.z] as [number, number, number],
}

/** 主光（日光或月光）：唯一投射陰影的光源 */
export function MainLight({ shadowSize, sun }: { shadowSize: number; sun: Theme['sun'] }) {
  const ref = useRef<THREE.DirectionalLight>(null!)
  useEffect(() => {
    const l = ref.current
    l.layers.enableAll()
    // 變更陰影解析度時必須重建 shadow map
    l.shadow.mapSize.set(shadowSize, shadowSize)
    l.shadow.map?.dispose()
    l.shadow.map = null
  }, [shadowSize])
  return (
    <directionalLight
      ref={ref}
      position={sun.position}
      color={sun.color}
      intensity={sun.intensity}
      castShadow
      shadow-radius={5}
      shadow-bias={-0.0004}
      shadow-normalBias={0.012}
      shadow-camera-left={-2.6}
      shadow-camera-right={2.6}
      shadow-camera-top={2.6}
      shadow-camera-bottom={-2.6}
      shadow-camera-near={1}
      shadow-camera-far={13}
    />
  )
}

/** 各季光源數量相同，切換季節時材質不必因燈光數改變而重新編譯 */
export function InnerLights({ lamps: k, fill }: Pick<Theme, 'lamps' | 'fill'>) {
  return (
    <>
      <pointLight position={WARM_LIGHTS.window} color="#ff9a3d" intensity={0.4 * k} distance={2} decay={2} />
      {/* 底座正面的補光 */}
      <pointLight position={[1.8, 0.5, 4.3]} color={fill.color} intensity={fill.intensity} distance={6} decay={2} />
      <pointLight position={WARM_LIGHTS.side} color="#ff9a3d" intensity={0.22 * k} distance={1.3} decay={2} />
      <pointLight position={WARM_LIGHTS.tree} color="#ffb45e" intensity={0.42 * k} distance={1.7} decay={2} />
      <pointLight position={WARM_LIGHTS.lamp} color="#ffa24a" intensity={0.3 * k} distance={1.6} decay={2} />
    </>
  )
}
