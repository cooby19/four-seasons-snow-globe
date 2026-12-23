import { noise2, smoothstep } from './random'

/** 所有座標都以雪球中心為原點。 */
export const GLOBE_R = 1.5
export const GROUND_Y = -0.62
export const TABLE_Y = -1.5

export const CABIN = { x: -0.46, z: -0.12, rot: 0.3, w: 0.84, d: 0.78, h: 0.46, rise: 0.46 }
export const TREE = { x: 0.58, z: 0.04, height: 1.36, radius: 0.5 }
export const LAMP = { x: -0.86, z: 0.62, height: 0.5 }
export const SNOWMAN = { x: 0.08, z: 0.82 }

/**
 * 圖層分工：
 *  OUTER 桌面、底座、背景（兩個 pass 都會畫）
 *  INNER 雪球內的東西（只畫進折射用的 buffer）
 *  GLASS 玻璃（只畫在主畫面，透過折射取樣 buffer）
 */
export const LAYER = { OUTER: 0, INNER: 1, GLASS: 2 } as const

const doorLocal = { x: -0.17, z: CABIN.d / 2 }
const cr = Math.cos(CABIN.rot)
const sr = Math.sin(CABIN.rot)
export const DOOR = {
  x: CABIN.x + doorLocal.x * cr + doorLocal.z * sr,
  z: CABIN.z - doorLocal.x * sr + doorLocal.z * cr,
}

/** 小屋的區域座標 */
export function toCabin(x: number, z: number) {
  const dx = x - CABIN.x
  const dz = z - CABIN.z
  return { x: dx * cr - dz * sr, z: dx * sr + dz * cr }
}

/** 門口通往前方的小徑中心線 */
export const pathX = (z: number) => DOOR.x + 0.02 + Math.sin((z - DOOR.z) * 3.4) * 0.07

/** 小徑遮罩 0..1 */
export function pathMask(x: number, z: number) {
  if (z < DOOR.z - 0.05) return 0
  return 1 - smoothstep(0.07, 0.14, Math.abs(x - pathX(z)))
}

export function groundHeight(x: number, z: number) {
  const r = Math.hypot(x, z)
  let h = (noise2(x * 2.1 + 7, z * 2.1 + 3) - 0.5) * 0.12
  h += (noise2(x * 6 + 1, z * 6 + 9) - 0.5) * 0.022
  h += smoothstep(0.2, 1.3, -z) * 0.12
  h += smoothstep(1.0, 1.36, r) * 0.05
  // 小屋周圍壓平，牆邊再堆一點積雪
  const c = toCabin(x, z)
  const d = Math.max(Math.abs(c.x) - CABIN.w / 2, Math.abs(c.z) - CABIN.d / 2)
  h *= smoothstep(-0.02, 0.3, d)
  h += 0.035 * Math.exp(-Math.pow((d - 0.03) / 0.07, 2)) * (1 - pathMask(x, z))
  h += 0.05 * Math.exp(-(Math.pow(x - TREE.x, 2) + Math.pow(z - TREE.z, 2)) / 0.05)
  h -= pathMask(x, z) * 0.028
  return GROUND_Y + h
}

/** 飄落物會停留的高度：地面，或小屋的屋頂。 */
export function restHeight(x: number, z: number, ground = groundHeight) {
  const c = toCabin(x, z)
  if (Math.abs(c.x) < CABIN.w / 2 + 0.1 && Math.abs(c.z) < CABIN.d / 2 + 0.12) {
    const slope = CABIN.rise / (CABIN.w / 2)
    return GROUND_Y + CABIN.h + CABIN.rise + 0.12 - Math.abs(c.x) * slope
  }
  return ground(x, z)
}
