// Turns picked or pasted image files into data URLs for IGI photos.
// Large phone pictures are shrunk (longest side 1600 px, JPEG) so a form with
// several photos stays small enough to save and to put in the Word file.
const MAX_SIDE = 1600
const KEEP_AS_IS_BYTES = 600 * 1024

const readAsDataUrl = file => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = e => resolve(e.target.result)
  reader.onerror = reject
  reader.readAsDataURL(file)
})

const loadImage = uri => new Promise(resolve => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = () => resolve(null)
  img.src = uri
})

async function shrink(file) {
  const uri = await readAsDataUrl(file)
  const img = await loadImage(uri)
  if (!img) return null
  const big = Math.max(img.naturalWidth, img.naturalHeight)
  if (big <= MAX_SIDE && file.size <= KEEP_AS_IS_BYTES) return uri
  const scale = Math.min(1, MAX_SIDE / big)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export async function readPhotos(files) {
  const images = Array.from(files ?? []).filter(f => f?.type?.startsWith('image/'))
  return (await Promise.all(images.map(shrink))).filter(Boolean)
}
