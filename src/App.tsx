import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import * as THREE from 'three'
import { LAYER } from './lib/layout'
import { SEASONS, THEMES, rememberSeason, seasonFromUrl, type Season } from './lib/season'
import { TIERS, TIER_LABEL, choiceFromUrl, detectTier, nextTierDown, type QualityChoice, type Settings, type Tier } from './lib/quality'
import { initialMotionState, listenMotion, requestMotion, triggerShake, type MotionState } from './lib/shake'
import { AdaptiveQuality } from './scene/AdaptiveQuality'
import { Backdrop } from './scene/Backdrop'
import { Base } from './scene/Base'
import { CameraRig, FOV } from './scene/CameraRig'
import { Disposer } from './scene/Disposer'
import { Effects } from './scene/Effects'
import { Glass } from './scene/Glass'
import { GlobeRig } from './scene/GlobeRig'
import { Layer } from './scene/Layer'
import { InnerLights, MainLight } from './scene/Lights'
import { useSeasonEnvironment } from './scene/SeasonEnvironment'
import { Autumn } from './scene/seasons/Autumn'
import { Spring } from './scene/seasons/Spring'
import { Summer } from './scene/seasons/Summer'
import { Winter } from './scene/seasons/Winter'

const CONTENT = { spring: Spring, summer: Summer, autumn: Autumn, winter: Winter } satisfies Record<Season, unknown>

function Scene({ season, settings, onReady }: { season: Season; settings: Settings; onReady: (s: Season) => void }) {
  const theme = THEMES[season]
  const Content = CONTENT[season]
  const env = useSeasonEnvironment(theme.env)
  const motion = useMemo(() => ({ active: false }), [])
  const frames = useRef(0)
  const get = useThree((s) => s.get)
  useEffect(() => {
    // 開發時可在主控台用 __globe() 取得 R3F 狀態來量測效能
    if (import.meta.env.DEV) Object.assign(window, { __globe: get })
  }, [get])
  // 換季後等新場景畫過幾幀（shader 編譯完）再淡入
  useLayoutEffect(() => {
    frames.current = 0
  }, [season])
  useFrame(() => {
    if (++frames.current === 4) onReady(season)
  })
  return (
    <>
      <CameraRig />
      <color attach="background" args={[theme.background]} />
      <MainLight shadowSize={settings.shadow} sun={theme.sun} />
      <Disposer key={season}>
        <Backdrop theme={theme} />
      </Disposer>
      <GlobeRig motion={motion}>
        <Base text={theme.plaque} />
        <Layer index={LAYER.INNER}>
          <InnerLights lamps={theme.lamps} fill={theme.fill} />
          <Disposer key={season}>
            <Content settings={settings} />
          </Disposer>
        </Layer>
        <Glass env={env} settings={settings} motion={motion} scene={season} />
      </GlobeRig>
      <Effects settings={settings} />
    </>
  )
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return <p className="fallback">這個瀏覽器無法啟用 WebGL 2，請更新瀏覽器或開啟硬體加速後再試一次。</p>
  }
}

const HINT: Record<MotionState, string> = {
  unsupported: '拖曳旋轉視角，滾輪縮放',
  insecure: '用 HTTPS 開啟才能搖晃手機，請改用按鈕',
  prompt: '拖曳旋轉視角，點一下按鈕可啟用手機搖晃',
  on: '拖曳旋轉視角，或搖一搖手機',
  denied: '未開啟動作感測，請用按鈕搖晃雪球',
}

const MIN_DPR_SCALE = 0.64

const CHOICES: QualityChoice[] = ['auto', 'high', 'medium', 'low']

/** 換季時先淡出再換場景 */
const FADE_MS = 450

export function App() {
  /** 使用者選的季節；shown 是畫布上實際的季節，淡出結束後才跟上 */
  const [season, setSeason] = useState<Season>(seasonFromUrl)
  const [shown, setShown] = useState(season)
  const theme = THEMES[season]
  const [choice, setChoice] = useState<QualityChoice>(choiceFromUrl)
  const [autoTier, setAutoTier] = useState<Tier>(detectTier)
  /** 最低畫質仍不夠快時，再逐步降低解析度 */
  const [dprScale, setDprScale] = useState(1)
  /** WebGL context 被系統回收又恢復時，重建整個畫布 */
  const [epoch, setEpoch] = useState(0)
  const [readySeason, setReadySeason] = useState<Season | null>(null)
  const ready = readySeason === season && shown === season
  const [motion, setMotion] = useState<MotionState>(initialMotionState)

  const tier = choice === 'auto' ? autoTier : choice
  const settings = TIERS[tier]
  const dpr = Math.min(window.devicePixelRatio || 1, settings.dpr) * (choice === 'auto' ? dprScale : 1)

  const lowerTier = nextTierDown(autoTier)
  const before = useRef({ tier: autoTier, scale: dprScale })
  const onLower = useCallback((first: boolean) => {
    if (first) before.current = { tier: autoTier, scale: dprScale }
    if (lowerTier) setAutoTier(lowerTier)
    else setDprScale((s) => Math.max(MIN_DPR_SCALE, s * 0.8))
  }, [lowerTier, autoTier, dprScale])
  const onUseless = useCallback(() => {
    setAutoTier(before.current.tier)
    setDprScale(before.current.scale)
  }, [])
  const onHopeless = useCallback(() => {
    setAutoTier('low')
    setDprScale(MIN_DPR_SCALE)
  }, [])

  const pickSeason = (s: Season) => {
    if (s === season) return
    setSeason(s)
    rememberSeason(s)
  }
  useEffect(() => {
    if (shown === season) return
    const id = setTimeout(() => {
      setReadySeason(null)
      setShown(season)
    }, FADE_MS)
    return () => clearTimeout(id)
  }, [season, shown])
  useEffect(() => {
    document.title = theme.title
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.themeColor)
    document.documentElement.style.background = theme.background
  }, [theme])

  useEffect(() => (motion === 'on' ? listenMotion() : undefined), [motion])

  const onShake = () => {
    triggerShake(1)
    if (motion === 'prompt') requestMotion().then(setMotion)
  }

  return (
    <main className={ready ? 'ready' : ''} style={{ '--amber': theme.accent[0], '--amber-hover': theme.accent[1] } as CSSProperties}>
      <Boundary>
        <Canvas
          key={epoch}
          onCreated={({ gl }) => gl.domElement.addEventListener('webglcontextrestored', () => setEpoch((n) => n + 1), { once: true })}
          tabIndex={0}
          className="stage"
          shadows={{ type: THREE.PCFShadowMap }}
          dpr={dpr}
          camera={{ fov: FOV, near: 1, far: 90, position: [0, 0.6, 9] }}
          gl={{ antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' }}
          aria-label={`${theme.aria}。用方向鍵旋轉，加減鍵縮放`}
          role="application"
        >
          <Suspense fallback={null}>
            <Scene season={shown} settings={settings} onReady={setReadySeason} />
          </Suspense>
          {choice === 'auto' && <AdaptiveQuality key={shown} canLower={!!lowerTier || dprScale > MIN_DPR_SCALE} onLower={onLower} onUseless={onUseless} onHopeless={onHopeless} />}
        </Canvas>
      </Boundary>

      <fieldset className="seasons">
        <legend>季節</legend>
        {SEASONS.map((s) => (
          <label key={s}>
            <input type="radio" name="season" value={s} checked={s === season} onChange={() => pickSeason(s)} />
            <span>{THEMES[s].label}</span>
          </label>
        ))}
      </fieldset>

      <div className="controls">
        <button className="shake" type="button" onClick={onShake}>
          搖晃雪球
        </button>
        <p role="status">{HINT[motion]}</p>
      </div>

      <label className="quality">
        畫質
        <select value={choice} onChange={(e) => setChoice(e.target.value as QualityChoice)}>
          {CHOICES.map((c) => (
            <option key={c} value={c}>
              {c === 'auto' ? `自動（${TIER_LABEL[autoTier]}）` : TIER_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
    </main>
  )
}
