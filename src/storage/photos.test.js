// Covers thumbnail creation, fallback and cleanup against a disposable
// temp uploads folder. See specs/todo/cost-saving/spec.md.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famtree-photos-test-'))
process.env.FAMTREE_UPLOADS_DIR = tmpDir
const { savePhotoFile, deletePhotoFile, readPhoto, readThumbnail } = await import('./photos.js')

after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))

function makeJpeg(width, height, orientation) {
  const image = sharp({ create: { width, height, channels: 3, background: 'teal' } })
  return (orientation ? image.withMetadata({ orientation }) : image).jpeg().toBuffer()
}

const upload = (data) => savePhotoFile('someone', new File([data], 'photo.jpg', { type: 'image/jpeg' }))

test('upload keeps the original and stores a small WebP thumbnail', async () => {
  const original = await makeJpeg(2000, 1000)
  const filePath = await upload(original)
  assert.equal(fs.readdirSync(tmpDir).filter((name) => name.startsWith(filePath)).length, 2)

  const photo = await readPhoto(filePath)
  assert.equal(photo.type, 'image/jpeg')
  assert.deepEqual(photo.data, original)

  const thumbnail = await readThumbnail(filePath)
  assert.equal(thumbnail.type, 'image/webp')
  const { width, height } = await sharp(thumbnail.data).metadata()
  assert.deepEqual([width, height], [960, 480])
})

test('applies the rotation stored in phone photos', async () => {
  const filePath = await upload(await makeJpeg(2000, 1000, 6))
  const { width, height } = await sharp((await readThumbnail(filePath)).data).metadata()
  assert.deepEqual([width, height], [480, 960])
})

test('creates a missing thumbnail for a photo that predates thumbnails', async () => {
  fs.writeFileSync(path.join(tmpDir, 'old.jpg'), await makeJpeg(1000, 1000))
  assert.equal((await readThumbnail('old.jpg')).type, 'image/webp')
  assert.ok(fs.existsSync(path.join(tmpDir, 'old.jpg.thumb.webp')))
})

test('an unreadable image still uploads and falls back to the original', async (t) => {
  t.mock.method(console, 'error', () => {})
  const filePath = await upload(Buffer.from('not really a jpeg'))
  const result = await readThumbnail(filePath)
  assert.equal(result.type, 'image/jpeg')
  assert.equal(result.data.toString(), 'not really a jpeg')
})

test('deleting a photo also deletes its thumbnail', async () => {
  const filePath = await upload(await makeJpeg(1000, 1000))
  await deletePhotoFile(filePath)
  assert.equal(fs.readdirSync(tmpDir).filter((name) => name.startsWith(filePath)).length, 0)
})
