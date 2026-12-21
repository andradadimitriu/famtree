// The one boundary that knows about absolute filesystem paths for
// uploaded photos — everywhere else deals only with the relative
// `filePath` stored with each photo. See specs/persistence/spec.md.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

// Overridable so tests never touch the real uploads.
export const UPLOADS_DIR = process.env.FAMTREE_UPLOADS_DIR ?? path.join(process.cwd(), 'data', 'uploads')

// Resolves a photo's stored relative path to an absolute path on disk,
// rejecting anything that would escape the uploads directory.
export function resolvePhotoPath(filePath) {
  const absolute = path.join(/* turbopackIgnore: true */ UPLOADS_DIR, filePath)
  if (absolute !== UPLOADS_DIR && !absolute.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error(`Invalid photo path: ${filePath}`)
  }
  return absolute
}

// Length of a thumbnail's short side, in pixels. Thumbnails are always
// shown cropped to fill a small box, so the short side is what limits
// sharpness; this leaves room for high-density screens and tree zoom.
const THUMBNAIL_SIZE = 480

function thumbnailPathFor(filePath) {
  return resolvePhotoPath(`${filePath}.thumb.webp`)
}

async function createThumbnail(filePath) {
  const thumbnail = await sharp(resolvePhotoPath(filePath))
    .autoOrient() // phone photos store rotation as metadata, which WebP output drops
    .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: 'outside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer()
  await fs.promises.writeFile(thumbnailPathFor(filePath), thumbnail)
  return thumbnail
}

// `turbopackIgnore` stops the build bundling the whole project because
// these paths are only known at runtime.
export async function readPhoto(filePath) {
  return { data: await fs.promises.readFile(/* turbopackIgnore: true */ resolvePhotoPath(filePath)), type: mimeTypeFor(filePath) }
}

// Creates the thumbnail if it's missing, which covers photos uploaded
// before thumbnails existed. Falls back to the original if the image
// can't be processed. See specs/todo/cost-saving/spec.md.
export async function readThumbnail(filePath) {
  try {
    return { data: await fs.promises.readFile(/* turbopackIgnore: true */ thumbnailPathFor(filePath)), type: 'image/webp' }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  try {
    return { data: await createThumbnail(filePath), type: 'image/webp' }
  } catch (err) {
    console.error(`Could not create a thumbnail for ${filePath}`, err)
    return readPhoto(filePath)
  }
}

const MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
}

export function mimeTypeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

const ALLOWED_UPLOAD_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024

// Validates and writes an uploaded photo `File` to disk, returning the
// relative path to store with the photo. See
// specs/person-details/spec.md.
export async function savePhotoFile(personId, file) {
  if (!(file instanceof File) || file.size === 0) {
    throw new Error('No file provided')
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File is too large (max 15MB)')
  }
  const ext = ALLOWED_UPLOAD_TYPES[file.type]
  if (!ext) {
    throw new Error('Only JPEG, PNG, WebP, or GIF images are supported')
  }

  const filename = `${personId}-${Date.now()}-${crypto.randomUUID()}${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())
  // Not on import: Amplify can't write here, and must still load this file.
  await fs.promises.mkdir(UPLOADS_DIR, { recursive: true })
  await fs.promises.writeFile(resolvePhotoPath(filename), buffer)
  try {
    await createThumbnail(filename)
  } catch (err) {
    // The upload itself succeeded; readThumbnail falls back to the original.
    console.error(`Could not create a thumbnail for ${filename}`, err)
  }
  return filename
}

export async function deletePhotoFile(filePath) {
  await fs.promises.rm(resolvePhotoPath(filePath), { force: true })
  await fs.promises.rm(thumbnailPathFor(filePath), { force: true })
}
