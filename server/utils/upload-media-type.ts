export interface DetectedUploadMediaType {
  mediaType: string
  extension: string
}

const ALLOWED_DECLARED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif',
  'image/bmp',
  'image/tiff',
  'video/webm',
  'video/mp4',
  'video/ogg',
  'video/quicktime'
])

export function normalizeDeclaredMediaType(mediaType?: string): string {
  if (!mediaType) return ''
  return mediaType.split(';')[0]?.trim().toLowerCase() || ''
}

export function isAllowedDeclaredMediaType(mediaType?: string): boolean {
  const normalized = normalizeDeclaredMediaType(mediaType)
  return normalized.length > 0 && ALLOWED_DECLARED_TYPES.has(normalized)
}

function readAscii(buf: Buffer, start: number, end: number): string {
  return buf.subarray(start, end).toString('ascii')
}

function detectIsoBmffType(buf: Buffer): DetectedUploadMediaType | null {
  if (buf.length < 12) return null
  const boxType = readAscii(buf, 4, 8)
  // Older QuickTime files start without the box that names their format.
  if (['moov', 'mdat', 'wide'].includes(boxType)) {
    return { mediaType: 'video/quicktime', extension: 'mov' }
  }
  if (boxType !== 'ftyp') return null

  const boxSize = Math.min(buf.length, buf.readUInt32BE(0))
  const brands = new Set<string>()
  brands.add(readAscii(buf, 8, 12))
  for (let offset = 16; offset + 4 <= boxSize && offset < 64; offset += 4) {
    brands.add(readAscii(buf, offset, offset + 4))
  }

  for (const b of ['avif', 'avis']) {
    if (brands.has(b)) return { mediaType: 'image/avif', extension: 'avif' }
  }
  for (const b of ['heic', 'heix', 'hevc', 'hevx']) {
    if (brands.has(b)) return { mediaType: 'image/heic', extension: 'heic' }
  }
  for (const b of ['mif1', 'msf1', 'heif']) {
    if (brands.has(b)) return { mediaType: 'image/heif', extension: 'heif' }
  }
  if (brands.has('qt  ')) {
    return { mediaType: 'video/quicktime', extension: 'mov' }
  }
  const isMp4 = (brand: string) =>
    /^(iso[m\d]|mp4\d|avc1|hvc1|hev1|dash|MSNV|M4[VA] |f4v |3g[p2].)$/.test(brand)
  if ([...brands].some(isMp4)) return { mediaType: 'video/mp4', extension: 'mp4' }

  return null
}

/**
 * Inspects file header bytes and returns a canonical media type and extension
 * for supported raster image and video formats. Returns null for SVG, HTML,
 * XML, and any unrecognized format.
 */
export function detectUploadMediaType(buf: Buffer): DetectedUploadMediaType | null {
  if (!buf || buf.length < 2) return null

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mediaType: 'image/png', extension: 'png' }
  }

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mediaType: 'image/jpeg', extension: 'jpg' }
  }

  // GIF: GIF87a or GIF89a
  if (buf.length >= 6) {
    const header = readAscii(buf, 0, 6)
    if (header === 'GIF87a' || header === 'GIF89a') {
      return { mediaType: 'image/gif', extension: 'gif' }
    }
  }

  // WebP: RIFF....WEBP
  if (buf.length >= 12 && readAscii(buf, 0, 4) === 'RIFF' && readAscii(buf, 8, 12) === 'WEBP') {
    return { mediaType: 'image/webp', extension: 'webp' }
  }

  // TIFF: II*\0 or MM\0*
  if (
    buf.length >= 4 &&
    ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a))
  ) {
    return { mediaType: 'image/tiff', extension: 'tiff' }
  }

  // BMP: BM
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return { mediaType: 'image/bmp', extension: 'bmp' }
  }

  // Ogg: OggS
  if (buf.length >= 4 && readAscii(buf, 0, 4) === 'OggS') {
    return { mediaType: 'video/ogg', extension: 'ogv' }
  }

  // WebM (EBML header: 1A 45 DF A3)
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mediaType: 'video/webm', extension: 'webm' }
  }

  // ISO BMFF (AVIF, HEIC, HEIF, MP4, QuickTime)
  const bmff = detectIsoBmffType(buf)
  if (bmff) return bmff

  return null
}
