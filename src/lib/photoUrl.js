// Where the app serves a photo. See app/photos/[treeId]/[id]/route.js.
export function photoUrl(treeId, photoId) {
  return `/photos/${treeId}/${photoId}`
}

// Small version of a photo's URL, for anywhere a photo is shown small
// (tree cards, avatars, gallery grids).
export function thumbnailUrl(url) {
  return `${url}?size=thumb`
}
