import { useLayoutEffect, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { SHARED_MATERIALS } from './materials'

/** 卸載時釋放子樹的 geometry、材質與貼圖。R3F 不會釋放以 prop 傳入的資源，反覆換季會一直累積。 */
export function Disposer({ children }: { children: ReactNode }) {
  const ref = useRef<THREE.Group>(null!)
  useLayoutEffect(() => {
    const root = ref.current
    return () => {
      root.traverse((o) => {
        const { geometry, material } = o as Partial<THREE.Mesh>
        geometry?.dispose()
        if (o instanceof THREE.InstancedMesh) o.dispose()
        for (const m of material ? [material].flat() : []) {
          if (SHARED_MATERIALS.has(m)) continue
          for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose()
          m.dispose()
        }
      })
    }
  }, [])
  return <group ref={ref}>{children}</group>
}
