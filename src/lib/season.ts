export type Season = 'spring' | 'summer' | 'autumn' | 'winter'
export type RGB = [number, number, number]

/** 一個季節的氣氛設定。sky／table 的顏色是線性色彩值，亮度請低於 0.9，以免整片天空觸發泛光。 */
export type Theme = {
  label: string
  title: string
  aria: string
  plaque: string
  /** 瀏覽器介面顏色 */
  themeColor: string
  /** 按鈕底色與滑過時的顏色 */
  accent: [string, string]
  background: string
  sky: {
    top: RGB
    bottom: RGB
    /** 地平線附近疊加的霧光 */
    haze: RGB
    far: RGB
    near: RGB
    /** 遠景剪影：松林、圓丘、海平面 */
    shape: 'pine' | 'hill' | 'sea'
    sun?: { dir: RGB; color: RGB }
    clouds: number
  }
  table: { glow: RGB; fade: RGB }
  bokeh: { palette: string[]; strength: number }
  /** 玻璃反射與環境光用的室內環境 */
  env: {
    horizon: RGB
    top: RGB
    floor: RGB
    window: [string, number]
    strip: [string, number]
    hearth: [string, number]
    dots: [string, number]
    intensity: number
  }
  /** 唯一投射陰影的主光 */
  sun: { color: string; intensity: number; position: RGB }
  /** 屋內與路燈暖光的倍率 */
  lamps: number
  fill: { color: string; intensity: number }
}

export const THEMES: Record<Season, Theme> = {
  spring: {
    label: '春',
    title: '櫻花小屋｜春日雪球',
    aria: '春天 3D 雪球場景：櫻花樹下的小木屋',
    plaque: 'Spring Blossoms',
    themeColor: '#9fb4d6',
    accent: ['#ffb9cc', '#ffcfdc'],
    background: '#8fa3c4',
    sky: {
      top: [0.13, 0.27, 0.52], bottom: [0.62, 0.42, 0.47], haze: [0.14, 0.07, 0.06],
      far: [0.33, 0.29, 0.4], near: [0.16, 0.24, 0.19], shape: 'hill',
      sun: { dir: [-0.6, 0.35, -0.7], color: [0.3, 0.2, 0.14] }, clouds: 0.5,
    },
    table: { glow: [1, 0.6, 0.55], fade: [0.15, 0.2, 0.17] },
    bokeh: { palette: ['#ffc4d6', '#ffe3ea', '#ff9dbb', '#fff1cf', '#cfe8c4'], strength: 0.55 },
    env: {
      horizon: [0.6, 0.5, 0.55], top: [0.22, 0.36, 0.62], floor: [0.12, 0.13, 0.09],
      window: ['#fff1e6', 5], strip: ['#ffd3e0', 2.5], hearth: ['#ffd0a0', 1.4], dots: ['#ffd9e4', 3], intensity: 0.8,
    },
    sun: { color: '#fff0dc', intensity: 2.6, position: [-3.6, 5, 3.1] },
    lamps: 0.3,
    fill: { color: '#ffd9cf', intensity: 6 },
  },
  summer: {
    label: '夏',
    title: '海灘小屋｜夏日雪球',
    aria: '夏天 3D 雪球場景：椰子樹旁的海灘小屋',
    plaque: 'Endless Summer',
    themeColor: '#3f9fd0',
    accent: ['#ffd84f', '#ffe684'],
    background: '#2f86b8',
    sky: {
      top: [0.025, 0.2, 0.56], bottom: [0.17, 0.5, 0.74], haze: [0.1, 0.1, 0.08],
      far: [0.05, 0.3, 0.38], near: [0.015, 0.2, 0.32], shape: 'sea',
      sun: { dir: [-0.5, 0.6, -0.6], color: [0.3, 0.26, 0.17] }, clouds: 0.5,
    },
    table: { glow: [1, 0.8, 0.5], fade: [0.02, 0.2, 0.31] },
    bokeh: { palette: ['#ffffff', '#c9f4ff', '#fff0b8', '#9fe6ee'], strength: 0.4 },
    env: {
      horizon: [0.45, 0.66, 0.78], top: [0.1, 0.32, 0.68], floor: [0.22, 0.17, 0.1],
      window: ['#ffffff', 6], strip: ['#c4ecff', 2.5], hearth: ['#ffe2a8', 1.6], dots: ['#ffffff', 2], intensity: 0.85,
    },
    sun: { color: '#fff3d6', intensity: 3.2, position: [-3, 6, 2.8] },
    lamps: 0.12,
    fill: { color: '#fff0d2', intensity: 5 },
  },
  autumn: {
    label: '秋',
    title: '楓林小屋｜秋日雪球',
    aria: '秋天 3D 雪球場景：楓樹與南瓜圍繞的小木屋',
    plaque: 'Golden Autumn',
    themeColor: '#7a3d1e',
    accent: ['#ff9f4a', '#ffb673'],
    background: '#4a2418',
    sky: {
      top: [0.09, 0.065, 0.15], bottom: [0.62, 0.23, 0.07], haze: [0.2, 0.09, 0.02],
      far: [0.22, 0.08, 0.05], near: [0.075, 0.03, 0.022], shape: 'hill',
      sun: { dir: [-0.55, 0.06, -0.8], color: [0.5, 0.24, 0.07] }, clouds: 0.45,
    },
    table: { glow: [1, 0.5, 0.18], fade: [0.07, 0.03, 0.02] },
    bokeh: { palette: ['#ff9a3c', '#ffc266', '#ff6a2c', '#ffd9a0', '#e2452a'], strength: 0.9 },
    env: {
      horizon: [0.42, 0.2, 0.09], top: [0.09, 0.07, 0.14], floor: [0.05, 0.028, 0.016],
      window: ['#ffd2a0', 5], strip: ['#ff9a5a', 3], hearth: ['#ff8a35', 2], dots: ['#ffb765', 9], intensity: 0.75,
    },
    sun: { color: '#ffb574', intensity: 2.7, position: [-4.2, 3.6, 3.1] },
    lamps: 0.85,
    fill: { color: '#ffb877', intensity: 7 },
  },
  winter: {
    label: '冬',
    title: '雪夜小屋｜聖誕雪球',
    aria: '聖誕雪球 3D 場景：雪夜裡的小木屋與聖誕樹',
    plaque: 'Merry Christmas',
    themeColor: '#050a18',
    accent: ['#ffc877', '#ffd798'],
    background: '#02050f',
    sky: {
      top: [0.004, 0.009, 0.032], bottom: [0.022, 0.05, 0.135], haze: [0.03, 0.045, 0.09],
      far: [0.012, 0.026, 0.066], near: [0.005, 0.012, 0.032], shape: 'pine', clouds: 0,
    },
    table: { glow: [1, 0.5, 0.18], fade: [0.01, 0.021, 0.055] },
    bokeh: { palette: ['#ffb057', '#ffc988', '#ff8a3c', '#ffd9a0', '#7fa9ff', '#ff5b45'], strength: 1 },
    env: {
      horizon: [0.05, 0.085, 0.2], top: [0.012, 0.022, 0.065], floor: [0.028, 0.016, 0.012],
      window: ['#a9c8ff', 5], strip: ['#7fa8ff', 3], hearth: ['#ff9440', 1.8], dots: ['#ffb765', 14], intensity: 0.68,
    },
    sun: { color: '#9dbdff', intensity: 1.75, position: [-3.6, 5, 3.1] },
    lamps: 1,
    fill: { color: '#ffb877', intensity: 7 },
  },
}

export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter']

const isSeason = (s: string | null): s is Season => SEASONS.includes(s as Season)

/** 可用 ?season=spring|summer|autumn|winter 指定，預設冬天 */
export function seasonFromUrl(): Season {
  const s = new URLSearchParams(location.search).get('season')
  return isSeason(s) ? s : 'winter'
}

/** 讓網址跟著季節走，重新整理或分享時會停在同一季 */
export function rememberSeason(s: Season) {
  const url = new URL(location.href)
  url.searchParams.set('season', s)
  history.replaceState(history.state, '', url)
}
