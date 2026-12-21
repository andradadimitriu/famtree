import { getPhoto, getTree } from '../../../../src/db/queries'
import { readPhoto, readThumbnail } from '../../../../src/storage/photos'

// `?size=thumb` serves a small version — see src/lib/photoUrl.js.
export async function GET(request, { params }) {
  const { treeId, id } = await params
  const photo = (await getTree(treeId)) && (await getPhoto(treeId, id))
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
