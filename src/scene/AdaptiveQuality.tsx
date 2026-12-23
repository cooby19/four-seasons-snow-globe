import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'

const WINDOW = 1.6 // 每次取樣的秒數
const TARGET_FPS = 42

type Props = {
  canLower: boolean
  /** first：這一輪變慢後的第一次降級，呼叫端應記下目前畫質 */
  onLower: (first: boolean) => void
  /** 降級沒有幫助（例如 iOS 低耗電模式鎖 30fps），還原這一輪之前的畫質 */
  onUseless: () => void
  /** 幾乎無法執行，直接降到最低 */
  onHopeless: () => void
}

/** 持續量測幀率，連續兩個視窗過低就要求降級。 */
export function AdaptiveQuality({ canLower, onLower, onUseless, onHopeless }: Props) {
  const s = useRef({ time: 0, frames: 0, slow: 0, skip: 2.5, before: 0, long: 0, stopped: false })
  useFrame((_, delta) => {
    const a = s.current
    if (a.stopped) return
    // 單一長幀多半是切換分頁或編譯 shader，不列入；連續出現才代表真的跑不動
    if (delta > 0.4) {
      a.time = a.frames = 0
      if (++a.long === 5) onHopeless()
      return
    }
    a.long = 0
    if (a.skip > 0) {
      a.skip -= delta
      return
    }
    a.time += delta
    a.frames++
    if (a.time < WINDOW) return
    const fps = a.frames / a.time
    a.time = a.frames = 0
    if (fps >= TARGET_FPS) {
      a.slow = a.before = 0
      return
    }
    if (++a.slow < 2) return
    a.slow = 0
    a.skip = 2.5 // 等新設定的 shader 編譯完
    const first = !a.before
    if (first) a.before = fps
    if (canLower) onLower(first)
    else {
      a.stopped = true
      if (!first && fps > a.before * 0.9 && fps < a.before * 1.12) onUseless()
    }
  })
  return null
}
