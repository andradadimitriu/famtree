import { eq } from 'drizzle-orm'
import { db } from '../../../src/db/client'
import { photos } from '../../../src/db/schema'
import { readPhoto, readThumbnail } from '../../../src/storage/photos'

// `?size=thumb` serves a small version — see src/lib/photoUrl.js.
export async function GET(request, { params }) {
  const { id } = await params
  const photo = db.select().from(photos).where(eq(photos.id, Number(id))).get()
  if (!photo) return new Response('Not found', { status: 404 })

  const wantsThumbnail = request.nextUrl.searchParams.get('size') === 'thumb'
  const { data, type } = await (wantsThumbnail ? readThumbnail : readPhoto)(photo.filePath)
  return new Response(data, {
    headers: {
      'Content-Type': type,
      // A photo's file never changes for a given id, so browsers can keep
      // it. `private` stops shared caches and CDNs storing family photos.
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  })
}
