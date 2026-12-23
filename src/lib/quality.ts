export type Tier = 'high' | 'medium' | 'low'

export type Settings = {
  dpr: number
  /** 折射 buffer 相對畫面的解析度 */
  bufferScale: number
  /** 折射 buffer 的 MSAA */
  samples: number
  /** 主畫面的 MSAA（玻璃與底座邊緣） */
  edgeSamples: number
  flakes: number
  branches: number
  needles: number
  shadow: number
  dof: boolean
  dofScale: number
  dispersion: boolean
}

export const TIERS: Record<Tier, Settings> = {
  high: { dpr: 1.6, bufferScale: 1, samples: 4, edgeSamples: 2, flakes: 2600, branches: 760, needles: 15, shadow: 2048, dof: true, dofScale: 0.5, dispersion: true },
  medium: { dpr: 1.5, bufferScale: 0.9, samples: 2, edgeSamples: 2, flakes: 1500, branches: 520, needles: 11, shadow: 1024, dof: true, dofScale: 0.35, dispersion: true },
  low: { dpr: 1.15, bufferScale: 0.8, samples: 0, edgeSamples: 0, flakes: 750, branches: 360, needles: 9, shadow: 1024, dof: false, dofScale: 0.35, dispersion: false },
}

export const TIER_LABEL: Record<Tier, string> = { high: '高', medium: '中', low: '低' }

export const nextTierDown = (t: Tier): Tier | null => (t === 'high' ? 'medium' : t === 'medium' ? 'low' : null)

export function detectTier(): Tier {
  const coarse = matchMedia('(pointer: coarse)').matches
  const cores = navigator.hardwareConcurrency || 4
  const reported = (navigator as { deviceMemory?: number }).deviceMemory
  const memory = reported ?? 8
  // iOS 不提供記憶體資訊且會隱藏真實核心數，先用中畫質，跑不動再自動降級
  if (coarse && reported === undefined) return 'medium'
  if (coarse) return cores <= 4 || memory <= 3 ? 'low' : 'medium'
  return cores <= 4 || memory <= 4 ? 'medium' : 'high'
}

export type QualityChoice = 'auto' | Tier

/** 可用 ?quality=low|medium|high 強制指定 */
export function choiceFromUrl(): QualityChoice {
  const q = new URLSearchParams(location.search).get('quality')
  return q === 'high' || q === 'medium' || q === 'low' ? q : 'auto'
}
