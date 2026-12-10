import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const root = path.resolve(import.meta.dirname, '..')

// Original KlaraData brand mark: minimal geometric K prism (split stem + crisp chevron + sky-cyan focus node)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 48 48" fill="none">
  <defs>
    <linearGradient id="kd-bg" x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1E222A" />
      <stop offset="100%" stop-color="#0B0C0F" />
    </linearGradient>
    <linearGradient id="kd-stem" x1="14" y1="12" x2="14" y2="36" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="100%" stop-color="#D7E0EC" />
    </linearGradient>
    <linearGradient id="kd-arm" x1="20" y1="13" x2="33" y2="36" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="55%" stop-color="#F1F5F9" />
      <stop offset="100%" stop-color="#CBD5E1" />
    </linearGradient>
    <radialGradient id="kd-glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(32.8 12.6) rotate(90) scale(11.5)">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.32" />
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect x="1" y="1" width="46" height="46" rx="11.5" fill="url(#kd-bg)" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1.2" />
  <circle cx="32.8" cy="12.6" r="11.5" fill="url(#kd-glow)" />
  <path d="M14.6 12.6V35.4" stroke="url(#kd-stem)" stroke-width="4.2" stroke-linecap="round" />
  <path d="M31.6 13.8L21.2 24L32.4 35.4" stroke="url(#kd-arm)" stroke-width="4.1" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="32.8" cy="12.6" r="3.2" fill="#38BDF8" />
</svg>
`

await fs.writeFile(path.join(root, 'resources', 'klaradata-logo.svg'), svg, 'utf8')

const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = await Promise.all(
  sizes.map((size) => sharp(Buffer.from(svg)).resize(size, size).png().toBuffer())
)
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
for (let i = 0; i < sizes.length; i++) {
  const start = 6 + i * 16
  header[start] = sizes[i] === 256 ? 0 : sizes[i]
  header[start + 1] = header[start]
  header.writeUInt16LE(1, start + 4)
  header.writeUInt16LE(32, start + 6)
  header.writeUInt32LE(images[i].length, start + 8)
  header.writeUInt32LE(offset, start + 12)
  offset += images[i].length
}
const ico = Buffer.concat([header, ...images])

for (const target of ['build/icon.ico', 'resources/icon.ico', 'resources/win_tray.ico']) {
  await fs.writeFile(path.join(root, target), ico)
}

const png512 = await sharp(Buffer.from(svg)).resize(512, 512).png().toBuffer()
for (const target of [
  'build/icon.png',
  'resources/icon.png',
  'src/renderer/src/assets/logo.png',
  'src/renderer/src/assets/logo-dark.png'
]) {
  await fs.writeFile(path.join(root, target), png512)
}

console.log('Generated KlaraData application, tray, and renderer logo assets.')
