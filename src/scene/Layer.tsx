import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Group } from 'three'

/** 把整個子樹放進指定圖層。燈光則對所有圖層生效。 */
export function Layer({ index, children }: { index: number; children: ReactNode }) {
  const ref = useRef<Group>(null!)
  useLayoutEffect(() => {
    ref.current.traverse((o) => {
      if ((o as { isLight?: boolean }).isLight) o.layers.enableAll()
      else o.layers.set(index)
    })
  })
  return <group ref={ref}>{children}</group>
}
