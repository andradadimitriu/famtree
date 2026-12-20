// Small version of a `/photos/{id}` URL, for anywhere a photo is shown
// small (tree cards, avatars, gallery grids). See app/photos/[id]/route.js.
export function thumbnailUrl(url) {
  return `${url}?size=thumb`
}
