import * as THREE from 'three'
import { mulberry32 } from './random'

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  draw(el.getContext('2d')!)
  const t = new THREE.CanvasTexture(el)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 窗內暖光：窗簾、室內漸層，冬天再加一棵小樹剪影 */
export function windowTexture(tree = true) {
  return canvas(256, 256, (c) => {
    const g = c.createRadialGradient(128, 105, 8, 128, 128, 190)
    g.addColorStop(0, '#fff0c4')
    g.addColorStop(0.45, '#ffc062')
    g.addColorStop(1, '#c9591a')
    c.fillStyle = g
    c.fillRect(0, 0, 256, 256)
    c.fillStyle = 'rgba(110,42,12,.55)'
    for (const [y, w] of tree ? [[150, 26], [175, 38], [202, 50]] : []) {
      c.beginPath()
      c.moveTo(176, y - 38)
      c.lineTo(176 - w, y + 10)
      c.lineTo(176 + w, y + 10)
      c.fill()
    }
    c.fillRect(0, 226, 256, 30)
    for (const s of [0, 1]) {
      c.save()
      if (s) {
        c.translate(256, 0)
        c.scale(-1, 1)
      }
      const cg = c.createLinearGradient(0, 0, 70, 0)
      cg.addColorStop(0, 'rgba(168,42,22,.95)')
      cg.addColorStop(1, 'rgba(214,92,44,.75)')
      c.fillStyle = cg
      c.beginPath()
      c.moveTo(0, 0)
      c.lineTo(96, 0)
      c.quadraticCurveTo(80, 120, 26, 170)
      c.lineTo(34, 256)
      c.lineTo(0, 256)
      c.fill()
      c.restore()
    }
  })
}

export function brickTexture() {
  const r = mulberry32(4)
  return canvas(128, 256, (c) => {
    c.fillStyle = '#5b4c48'
    c.fillRect(0, 0, 128, 256)
    for (let y = 0; y < 12; y++)
      for (let x = -1; x < 4; x++) {
        c.fillStyle = `hsl(${10 + r() * 10} ${34 + r() * 14}% ${27 + r() * 13}%)`
        c.fillRect(x * 40 + (y % 2) * 20 + 2, y * 21.4 + 2, 36, 17.5)
      }
  })
}

/** 木紋：planks > 1 時會畫出拼接的木板 */
export function woodTexture(seed: number, size: number, planks: number, hue = 24, light = 22) {
  const r = mulberry32(seed)
  const t = canvas(size, size, (c) => {
    const h = size / planks
    for (let i = 0; i < planks; i++) {
      const l = light + (r() - 0.5) * 7
      c.save()
      c.beginPath()
      c.rect(0, i * h, size, h)
      c.clip()
      c.fillStyle = `hsl(${hue + (r() - 0.5) * 6} 42% ${l}%)`
      c.fillRect(0, i * h, size, h)
      const lines = Math.round(h / 2.2)
      for (let k = 0; k < lines; k++) {
        const y = i * h + r() * h
        // 整數週期讓貼圖左右可無縫重複
        const f = 1 + Math.floor(r() * 2)
        const amp = 1 + r() * 5
        const ph = r() * 6.28
        c.strokeStyle = `hsla(${hue - 4} 48% ${r() > 0.35 ? l - 9 : l + 8}% / ${0.1 + r() * 0.3})`
        c.lineWidth = 0.5 + r() * 1.8
        c.beginPath()
        for (let x = 0; x <= size; x += 16) c.lineTo(x, y + Math.sin((x / size) * Math.PI * 2 * f + ph) * amp)
        c.stroke()
      }
      if (planks > 1) {
        c.fillStyle = 'rgba(0,0,0,.6)'
        c.fillRect(0, i * h, size, 3)
      }
      c.restore()
    }
  })
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

export function plaqueTexture(text: string) {
  return canvas(1024, 192, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 192)
    g.addColorStop(0, '#f0cf8a')
    g.addColorStop(0.5, '#c4934a')
    g.addColorStop(1, '#e3b768')
    c.fillStyle = g
    c.fillRect(0, 0, 1024, 192)
    c.strokeStyle = '#573613'
    c.lineWidth = 5
    c.strokeRect(16, 16, 992, 160)
    c.fillStyle = '#3d230b'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = 'italic 600 98px "Snell Roundhand", "Palatino Linotype", Palatino, Georgia, serif'
    c.fillText(text, 512, 100)
  })
}
