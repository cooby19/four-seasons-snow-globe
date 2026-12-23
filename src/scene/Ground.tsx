import { useMemo } from 'react'
import * as THREE from 'three'
import { GLOBE_R, GROUND_Y, groundHeight } from '../lib/layout'
import { snowMaterial } from './materials'

type Props = {
  height?: (x: number, z: number) => number
  material?: THREE.Material
  /** 需要頂點色的材質才提供；把該點顏色寫入 out（y 為世界高度） */
  paint?: (x: number, z: number, y: number, out: THREE.Color) => void
}

/** 極座標網格的地面，最外圈貼合球面並往下收進底座。height 與 paint 必須是模組層級的固定函式。 */
export function Ground({ height = groundHeight, material = snowMaterial, paint }: Props) {
  const geo = useMemo(() => {
    const rings = 90
    const segs = 160
    const R = GLOBE_R * 0.992
    const pos: number[] = []
    const col: number[] = []
    const c = new THREE.Color()
    const idx: number[] = []
    for (let i = 0; i <= rings + 2; i++) {
      const f = Math.min(1, i / rings)
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * Math.PI * 2
        const rim = Math.sqrt(R * R - GROUND_Y * GROUND_Y)
        let r = f * rim
        let y = height(Math.cos(a) * r, Math.sin(a) * r)
        if (i >= rings) {
          y -= [0, 0.12, 0.4][i - rings]
          r = Math.sqrt(R * R - y * y)
        }
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r)
        if (paint) {
          paint(Math.cos(a) * r, Math.sin(a) * r, y, c)
          col.push(c.r, c.g, c.b)
        }
        if (i < rings + 2 && j < segs) {
          const k = i * (segs + 1) + j
          idx.push(k, k + 1, k + segs + 1, k + 1, k + segs + 2, k + segs + 1)
        }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    if (paint) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }, [height, paint])
  return <mesh geometry={geo} material={material} receiveShadow castShadow />
}
