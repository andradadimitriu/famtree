'use client'

import { useId, useMemo, useRef, useState } from 'react'
import * as d3 from 'd3'
import { buildFamilyTree, findDisconnectedGroups } from '../data/familyGraph'
import { formatPartialDate } from '../lib/partialDate'
import { createPerson } from '../db/actions'
import { thumbnailUrl } from '../lib/photoUrl'
import PersonPanel from './PersonPanel'
import './FamilyTree.css'

const NODE_WIDTH = 190
// Grown by the same amount CARD_HEIGHT was (see below), so the gap
// between one generation's card bottoms and the next row stays the
// 38px it always was.
const NODE_HEIGHT = 174
const CARD_WIDTH = 150
// Tall enough for, top to bottom: the "collapse parents" toggle's own
// reserved strip, the profile-photo rectangle, the name, and the born
// year — see specs/profile-photo/spec.md.
const CARD_HEIGHT = 136
const PARENT_TOGGLE_SLOT = 22
// The layout's width/height end exactly at the outermost cards' edges,
// so without a margin the SVG clips the outer half of their borders.
const SVG_PADDING = 8

// Profile photo renders as a rectangle above the name (not a circular
// badge) — right below the parent-row/ancestor toggle's reserved strip,
// so it never collides with those top-center badges. A card with no
// profile photo still reserves this space (nothing drawn there) rather
// than shrinking — d3.tree's nodeSize is fixed per node, so every card
// in a row is the same height regardless of which ones have a photo.
// Accepted rough edge, same spirit as `unionSide`'s own doc comment
// below.
const PHOTO_WIDTH = CARD_WIDTH - 16
const PHOTO_HEIGHT = 56
const PHOTO_X = -PHOTO_WIDTH / 2
const PHOTO_Y = -CARD_HEIGHT / 2 + PARENT_TOGGLE_SLOT + 2
const NAME_Y = PHOTO_Y + PHOTO_HEIGHT + 14
const META_Y = NAME_Y + 18

// Married nodes render extra cards (one per spouse) joined to the person
// by a marriage node, so they need more horizontal room than a single card.
const MARRIAGE_GAP = 46
const STEP = CARD_WIDTH + MARRIAGE_GAP

// Multiple marriages alternate sides of the person (1st to the right, 2nd
// to the left, 3rd further right, ...) so a common remarriage (one spouse
// each side) never crosses lines. 3+ marriages on the same side will
// visually crowd — an acceptable simplification for this sample app.
const unionSide = (i) => (i % 2 === 0 ? 1 : -1)
const unionRank = (i) => Math.floor(i / 2) + 1
const spouseCenterX = (i) => unionSide(i) * unionRank(i) * STEP

// Minimum breathing room between the edges of two adjacent nodes' cards,
// matching what unmarried siblings/cousins got before marriages existed.
const SIBLING_GAP = NODE_WIDTH - CARD_WIDTH
const COUSIN_GAP = NODE_WIDTH * 2 - CARD_WIDTH

// Where a marriage's "add children" toggle sits below the card: distance
// from the card's vertical center to the toggle's own center, plus its
// radius — the real lowest extent of a card's rendered content, needed to
// size the SVG tall enough that the bottom row's toggle isn't clipped.
const UNION_TOGGLE_OFFSET = 14
const UNION_TOGGLE_RADIUS = 9

// The marriage dot is split into a left half and a right half (see
// `halfCirclePath`), each independently clickable, so either side of a
// relationship can be hidden without touching the other.
const MARRIAGE_DOT_RADIUS = 9

// An SVG path for one half of a circle, split along its vertical
// diameter — `rightHalf` picks which side. Used for the marriage dot so
// its left and right halves can carry their own click handlers.
function halfCirclePath(cx, cy, r, rightHalf) {
  const sweep = rightHalf ? 1 : 0
  return `M ${cx} ${cy - r} A ${r} ${r} 0 0 ${sweep} ${cx} ${cy + r} Z`
}
// A marriage line that would otherwise run straight behind another
// spouse's card (a 3rd+ marriage on one side, or a spouse's 2nd+ other
// marriage — see `collectUnions`) is routed below the cards instead:
// down from the person's card, along a lane in the gap between this
// row's "add children" toggles and the next row's cards, then up into
// its dot. Otherwise the line reads as belonging to the card it passes
// through. Several such lines from one card each get their own lane,
// LANE_SPACING apart, and leave the card LANE_SPACING further in.
const DETOUR_LANE_Y = CARD_HEIGHT / 2 + UNION_TOGGLE_OFFSET + UNION_TOGGLE_RADIUS + 6
const LANE_SPACING = 5
const DETOUR_START_INSET = 16
const BOTTOM_MARGIN = DETOUR_LANE_Y + 1

// Vertical gap between stacked trees — the main one and, below it, one
// per disconnected island (see `findDisconnectedRoots`). Each tree
// already carries its own top/bottom breathing room (`topMargin`'s
// NODE_HEIGHT/2 and `height`'s matching term below), so this only needs
// to add the same card-to-card gap used between generations within a
// tree, not another full row.
const TREE_GAP = NODE_HEIGHT - CARD_HEIGHT

// Flattens a person's own `marriages` plus, recursively, any further
// marriages their spouse has (already stripped of the marriage that
// connects the two of them — see familyGraph.js's `buildPerson`) into one
// ordered list of renderable unions. Each entry carries the x offsets
// (relative to this person's own card at x=0) its connector dot/line,
// spouse card, and any further-nested union all share — kept in one place
// here instead of recomputed separately by the layout, the renderer, and
// the hierarchy's children accessor.
//
// A nested union (a spouse's *own* other marriage) anchors further out
// along the same side as the marriage connecting the two of them, rather
// than taking its own slot in this person's alternating-sides sequence —
// so it reads as attached to the spouse's card, not this person's. Like
// `unionSide`'s own doc comment, 3+ unions stacked this way will visually
// crowd — an acceptable simplification for this sample app.
//
// `parentMarriage` is the marriage whose spouse sits on this union's near
// side (null for a top-level union, where the near side is the person
// themselves rather than another marriage) — the marriage dot's "hide
// whatever's on that side" half-click needs it to know which marriage's
// spouse to toggle when the near side is clicked, as opposed to this
// union's own spouse on the far side.
function collectUnions(marriages, selfX = 0, side = 0, parentMarriage = null) {
  const unions = []
  ;(marriages ?? []).forEach((marriage, i) => {
    const unionSideI = side || unionSide(i)
    const cardX = side ? selfX + unionSideI * STEP * (i + 1) : spouseCenterX(i)
    const connX = cardX - unionSideI * (CARD_WIDTH / 2 + MARRIAGE_GAP / 2)
    unions.push({ marriage, originX: selfX, cardX, connX, side: unionSideI, parentMarriage })
    if (marriage.spouse?.marriages?.length) {
      unions.push(...collectUnions(marriage.spouse.marriages, cardX, unionSideI, marriage))
    }
  })
  return unions
}

// A union with no recorded spouse and no children renders nothing at
// all in FamilyNode below (no line, no dot, no card) — see its own
// `unions.map`. `personExtent` below needs to agree with that, or an
// invisible placeholder marriage (e.g. a leftover incomplete marriage
// from "Link to" with nobody ever filled in) silently claims layout
// width for a card that's never actually drawn.
function isRenderedUnion({ marriage }) {
  return Boolean(marriage.spouse) || Boolean(marriage.children || marriage._children)
}

// Whether FamilyNode draws a dot and line for this union at all: a
// spouse (shown or hidden via the dot — the dot stays either way) or
// children. Broader than `isRenderedUnion`, which is about card width.
function showsUnion(marriage) {
  return Boolean(marriage.spouse || marriage._spouse || marriage.children || marriage._children)
}

// Lane index (0, 1, ...) for each union whose card-to-dot line would
// pass behind another union's card, keyed by the union entry itself —
// see DETOUR_LANE_Y. Unions sharing an origin card are numbered in
// `collectUnions` order, which is nearest first, so a farther union's
// line runs on a lower lane and leaves the card further in, and the
// routed lines never cross each other.
function detourLanes(unions) {
  const lanes = new Map()
  const nextLane = new Map()
  unions.forEach((union) => {
    if (!showsUnion(union.marriage)) return
    const lo = Math.min(union.originX, union.connX)
    const hi = Math.max(union.originX, union.connX)
    const blocked = unions.some(
      (other) => other !== union && showsUnion(other.marriage) && other.cardX > lo && other.cardX < hi,
    )
    if (!blocked) return
    const lane = nextLane.get(union.originX) ?? 0
    nextLane.set(union.originX, lane + 1)
    lanes.set(union, lane)
  })
  return lanes
}

// Real left/right extent of a person's own card plus their unions'
// spouse cards. A union is almost always one-sided (`unionSide(0)` is
// always to the right) — used both for the real minX/maxX below, and
// (asymmetrically, one side at a time) for `separation()`'s sibling
// spacing, so a card with a one-sided spouse doesn't phantom-reserve
// matching space on the side nothing is drawn into.
function personExtent(marriages) {
  const half = CARD_WIDTH / 2
  return collectUnions(marriages)
    .filter(isRenderedUnion)
    .reduce(
      (acc, union) => ({
        left: Math.min(acc.left, union.cardX - half),
        right: Math.max(acc.right, union.cardX + half),
      }),
      { left: -half, right: half },
    )
}

// How many *expanded* ancestor generations sit above a person (0 if
// collapsed/absent). Ancestor stacks aren't part of the d3.hierarchy
// layout, so nothing else accounts for the vertical room they need —
// without this, a deep enough expansion renders above the SVG's
// viewBox and is invisible rather than merely crowded.
function ancestorDepth(person) {
  if (!person.parents) return 0
  return 1 + Math.max(...person.parents.map(ancestorDepth))
}

// Horizontal counterpart to `ancestorDepth`: how far left/right an
// *expanded* ancestor stack reaches, recursively, from the x of the card
// it's attached to. Like `ancestorDepth`, nothing else accounts for this
// — `personExtent` only knows about spouse cards, not the parent pairs
// `AncestorStack` draws above any of them — so a person (or spouse) whose
// ancestors are expanded near the edge of the tree can render past the
// SVG's viewBox and be invisible rather than merely crowded. An
// unrecorded second parent still costs `UnknownPersonCard`'s width, but
// doesn't recurse further (there's no person there to have ancestors).
function ancestorHorizontalExtent(person, x) {
  const half = CARD_WIDTH / 2
  if (!person.parents) return { left: x - half, right: x + half }
  const positions = [x - STEP / 2, x + STEP / 2]
  const leftExtent = ancestorHorizontalExtent(person.parents[0], positions[0])
  const rightExtent =
    person.parents.length === 2
      ? ancestorHorizontalExtent(person.parents[1], positions[1])
      : { left: positions[1] - half, right: positions[1] + half }
  return { left: leftExtent.left, right: rightExtent.right }
}

// Collapse state lives per marriage (`marriage.children` vs
// `marriage._children`, d3's convention), not on the person — so
// expanding/collapsing one marriage never touches another. This is the
// `d3.hierarchy` children accessor: it flattens whichever marriages are
// currently expanded — including nested ones hanging off a spouse's own
// other marriage, via `collectUnions` — into one list, tagging each child
// with its union's connector x so links can be drawn from there rather
// than the person's card.
function childrenAccessor(node) {
  if (!node.marriages) return node.children
  const unions = collectUnions(node.marriages).sort((a, b) => a.connX - b.connX)
  const flatChildren = unions.flatMap((union) => {
    const kids = union.marriage.children
    if (!kids) return []
    kids.forEach((child) => {
      child.__anchorX = union.connX
    })
    return kids
  })
  return flatChildren.length > 0 ? flatChildren : undefined
}

// Mutates `node`, moving each marriage's `children` into `_children` for
// every marriage at or past `maxDepth`, so the tree opens partially
// collapsed instead of dumping every generation on screen at once.
function collapseBelowDepth(node, maxDepth, depth = 0) {
  node.marriages?.forEach((marriage) => {
    // A spouse's *own* other marriage is the same generation as this
    // one, not a generation down — recurse at the same `depth`, same as
    // ordinary siblings.
    if (marriage.spouse) collapseBelowDepth(marriage.spouse, maxDepth, depth)
    if (!marriage.children) return
    if (depth >= maxDepth) {
      marriage._children = marriage.children
      marriage.children = undefined
    }
    ;(marriage.children ?? marriage._children ?? []).forEach((child) =>
      collapseBelowDepth(child, maxDepth, depth + 1),
    )
  })
}

// Adds every data object in a d3.hierarchy subtree (node included) to
// `hiddenData`, by reference — used to fold away a whole sibling branch
// when a different sibling is focused. See specs/collapse-parents/spec.md.
function hideSubtree(node, hiddenData) {
  hiddenData.add(node.data)
  node.children?.forEach((child) => hideSubtree(child, hiddenData))
}

// `familyGraph.js`'s output isn't deduped by person id — the same person
// can appear as several independent node objects (themselves, a spouse's
// own ancestor entry, etc.), so an edit has to patch every occurrence
// rather than one. Walks collapsed branches too (`_children`/`_parents`),
// so a later expand shows the correction instead of stale data. See
// specs/edit-identity/spec.md.
function patchPersonInTree(node, personId, updates) {
  if (node.id === personId) Object.assign(node, updates)
  ;(node.marriages ?? []).forEach((marriage) => {
    if (marriage.spouse) patchPersonInTree(marriage.spouse, personId, updates)
    ;(marriage.children ?? marriage._children ?? []).forEach((child) =>
      patchPersonInTree(child, personId, updates),
    )
  })
  ;(node.parents ?? node._parents ?? []).forEach((parent) =>
    patchPersonInTree(parent, personId, updates),
  )
}

// Photo clipped to a circle, or an initial-letter placeholder when the
// person has no profile photo set — see specs/profile-photo/spec.md.
// `useId` keyed per instance (not per person id) since the same person
// can render as more than one card at once (e.g. as a spouse's own
// ancestor) — a shared clipPath id across those would be invalid SVG.
// Renders nothing when no profile photo is set — no placeholder. See
// specs/profile-photo/spec.md.
function PersonAvatar({ url }) {
  const clipId = useId()
  if (!url) return null
  return (
    <g className="node__avatar">
      <clipPath id={clipId}>
        <rect x={PHOTO_X} y={PHOTO_Y} width={PHOTO_WIDTH} height={PHOTO_HEIGHT} rx={4} />
      </clipPath>
      <image
        href={thumbnailUrl(url)}
        x={PHOTO_X}
        y={PHOTO_Y}
        width={PHOTO_WIDTH}
        height={PHOTO_HEIGHT}
        preserveAspectRatio="xMidYMid slice"
        clipPath={`url(#${clipId})`}
      />
      <rect
        className="node__avatar-outline"
        x={PHOTO_X}
        y={PHOTO_Y}
        width={PHOTO_WIDTH}
        height={PHOTO_HEIGHT}
        rx={4}
      />
    </g>
  )
}

function PersonCard({ person, x, y = 0, isSpouse, isAncestor, onSelectPerson }) {
  return (
    <g
      transform={`translate(${x}, ${y})`}
      className={`node__person${isSpouse ? ' node__person--spouse' : ''}${isAncestor ? ' node__person--ancestor' : ''}`}
    >
      <rect
        className="node__card"
        x={-CARD_WIDTH / 2}
        y={-CARD_HEIGHT / 2}
        width={CARD_WIDTH}
        height={CARD_HEIGHT}
        rx={8}
      />
      <PersonAvatar url={person.profilePhotoUrl} />
      <text
        className="node__name node__name--clickable"
        y={NAME_Y}
        textAnchor="middle"
        onClick={() => onSelectPerson(person.id)}
      >
        {person.name}
      </text>
      {person.born && (
        <text className="node__meta" y={META_Y} textAnchor="middle">
          b. {formatPartialDate(person.born)}
        </text>
      )}
    </g>
  )
}

// Stand-in card for a marriage's unrecorded spouse (`marriages.spouse2Id`
// is null) — only rendered where that marriage actually has children to
// show, so a plain remarriage-less, childless record doesn't grow a
// placeholder nobody asked for. Not clickable — there's no person behind it.
function UnknownPersonCard({ x, y = 0 }) {
  return (
    <g transform={`translate(${x}, ${y})`} className="node__person node__person--unknown">
      <rect
        className="node__card node__card--unknown"
        x={-CARD_WIDTH / 2}
        y={-CARD_HEIGHT / 2}
        width={CARD_WIDTH}
        height={CARD_HEIGHT}
        rx={8}
      />
      <text className="node__name node__name--unknown" y={NAME_Y} textAnchor="middle">
        Unknown
      </text>
    </g>
  )
}

// Renders a person's parents as a small pair above their card, joined by
// the same marriage-dot connector style used for spouses, recursing
// upward for grandparents-in-law. This is *not* part of the d3.hierarchy
// layout `FamilyNode` sits in — it's a fixed local offset above whichever
// card it's attached to, so (per specs/ancestors/spec.md) it can visually
// overlap a neighboring node in a wide/deep tree. Accepted for now.
function AncestorStack({ person, x, y, onToggle, onToggleParent, onSelectPerson }) {
  const hasAncestors = Boolean(person.parents || person._parents)
  if (!hasAncestors) return null

  const isCollapsed = Boolean(person._parents)
  // Same reserved strip as the "collapse parents" toggle on an ordinary
  // tree child (see PARENT_TOGGLE_SLOT) — the badge itself sits inside
  // the card, but the connecting line up to an expanded ancestor pair
  // still meets the card at its actual top edge, not at the badge, so it
  // doesn't appear to cut across the card's interior.
  const toggleY = y - CARD_HEIGHT / 2 + PARENT_TOGGLE_SLOT / 2
  const cardTopY = y - CARD_HEIGHT / 2

  return (
    <g className="node__ancestors">
      <g
        className="node__toggle node__toggle--interactive node__toggle--inline"
        transform={`translate(${x}, ${toggleY})`}
        onClick={() => onToggle(person)}
      >
        <circle r={7} />
        <text textAnchor="middle" dy={3}>
          {isCollapsed ? '+' : '–'}
        </text>
      </g>
      {!isCollapsed &&
        (() => {
          const parents = person.parents
          const parentY = y - NODE_HEIGHT
          // A marriage record always has at least one known spouse (see
          // schema.js) — one recorded parent still means a couple, just
          // with the other slot unrecorded, so this always lays out as a
          // pair rather than centering a lone card.
          const positions = [x - STEP / 2, x + STEP / 2]

          // Each parent can be hidden independently via its own half of
          // the dot below — tracked by id, same per-owner-instance mutate
          // pattern as `_parents`/`_spouse` elsewhere. Only a *recorded*
          // second parent is hideable; an unrecorded one renders as
          // `UnknownPersonCard` regardless, same as an unrecorded spouse.
          const hiddenIds = person._hiddenParentIds
          const leftHidden = Boolean(hiddenIds?.has(parents[0].id))
          const rightHidden = parents.length === 2 && Boolean(hiddenIds?.has(parents[1].id))

          return (
            <>
              <line
                className="node__marriage-line"
                x1={x}
                x2={x}
                y1={parentY}
                y2={cardTopY}
              />
              {!leftHidden && (
                <line
                  className="node__marriage-line"
                  x1={positions[0] + CARD_WIDTH / 2}
                  x2={x}
                  y1={parentY}
                  y2={parentY}
                />
              )}
              {!rightHidden && (
                <line
                  className="node__marriage-line"
                  x1={x}
                  x2={positions[1] - CARD_WIDTH / 2}
                  y1={parentY}
                  y2={parentY}
                />
              )}
              <path
                className="node__marriage node__marriage--left node__marriage--interactive"
                d={halfCirclePath(x, parentY, MARRIAGE_DOT_RADIUS, false)}
                onClick={() => onToggleParent(person, parents[0].id)}
              />
              <path
                className={`node__marriage node__marriage--right${parents.length === 2 ? ' node__marriage--interactive' : ''}`}
                d={halfCirclePath(x, parentY, MARRIAGE_DOT_RADIUS, true)}
                onClick={parents.length === 2 ? () => onToggleParent(person, parents[1].id) : undefined}
              />
              {!leftHidden && (
                <g>
                  <PersonCard
                    person={parents[0]}
                    x={positions[0]}
                    y={parentY}
                    isAncestor
                    onSelectPerson={onSelectPerson}
                  />
                  <AncestorStack
                    person={parents[0]}
                    x={positions[0]}
                    y={parentY}
                    onToggle={onToggle}
                    onToggleParent={onToggleParent}
                    onSelectPerson={onSelectPerson}
                  />
                </g>
              )}
              {parents.length === 2 ? (
                !rightHidden && (
                  <g>
                    <PersonCard
                      person={parents[1]}
                      x={positions[1]}
                      y={parentY}
                      isAncestor
                      onSelectPerson={onSelectPerson}
                    />
                    <AncestorStack
                      person={parents[1]}
                      x={positions[1]}
                      y={parentY}
                      onToggle={onToggle}
                      onToggleParent={onToggleParent}
                      onSelectPerson={onSelectPerson}
                    />
                  </g>
                )
              ) : (
                <UnknownPersonCard x={positions[1]} y={parentY} />
              )}
            </>
          )
        })()}
    </g>
  )
}

// A person and, for each marriage, their spouse — rendered as separate
// cards joined by a small marriage node. Clicking a marriage's connector
// expands/collapses only that marriage's children, independent of any
// other marriage this person has.
function FamilyNode({
  node,
  onToggleMarriage,
  onToggleSpouse,
  onToggleSelf,
  onToggleAncestors,
  onToggleParent,
  onToggleParentRow,
  onSelectPerson,
}) {
  const { data, x, y } = node
  // Includes, recursively, any further marriage a spouse has of their own
  // (e.g. David's earlier marriage, shown hanging off his card even though
  // *this* node is Margaret) — see `collectUnions`'s comment.
  const unions = collectUnions(data.marriages)
  const lanes = detourLanes(unions)
  // Hidden via a top-level union's near-side half-click (`onToggleSelf`) —
  // the card disappears but the union/dot, spouse, and children all stay,
  // same spirit as hiding a spouse via the far side.
  const selfHidden = Boolean(data._hiddenSelf)

  // Ordinary tree members (reached walking down from the root) have their
  // parents rendered as the real hierarchy row above them, rather than
  // via the fetched `parents`/`_parents` ancestor stack (which only
  // spouses/the root use — see specs/ancestors/spec.md). Those two cases
  // are mutually exclusive, so this toggle and <AncestorStack> never both
  // apply to the same card. See specs/collapse-parents/spec.md.
  //
  // If `node.parent.data._focusedChild` is set to something else, this
  // node was filtered out of `nodes` entirely (its whole branch is
  // folded away — see the `hiddenData` pass in the component below), so
  // by the time this renders, a truthy `_focusedChild` here can only mean
  // *this* node is the one focused on.
  const showParentRowToggle = Boolean(node.parent) && !data.parents && !data._parents
  const parentRowHidden = showParentRowToggle && Boolean(node.parent.data._focusedChild)

  return (
    <g className="node" transform={`translate(${x}, ${y})`}>
      {unions.map((union, i) => {
        const { marriage, originX, cardX, connX, side, parentMarriage } = union
        const lane = lanes.get(union)
        const hasChildren = Boolean(marriage.children || marriage._children)
        const isCollapsed = Boolean(marriage._children)
        // A real spouse, shown or currently hidden via the pink dot below
        // (`marriage._spouse`) — distinct from a marriage that never had
        // one recorded (the "Unknown" placeholder case), which has
        // neither `spouse` nor `_spouse` and hides via `_hiddenUnknown`.
        const hasSpouse = Boolean(marriage.spouse || marriage._spouse)
        // A marriage with no recorded spouse but recorded children still
        // gets the couple's connector/placeholder treatment (see
        // UnknownPersonCard) — only a childless unrecorded-spouse marriage
        // renders as if it were just the one person, with nothing to connect.
        const showUnion = hasSpouse || hasChildren
        // The line is two segments split at the dot — this person's card
        // out to the dot (always drawn while showUnion), and the dot on
        // out to whatever's on the far side. That second segment is
        // skipped while the spouse is hidden (`_spouse`), since there's
        // nothing out there to connect to anymore; it's still drawn for
        // a visible spouse or a visible Unknown placeholder.
        //
        // `_hiddenUnknown` is the same "hidden via the dot" state for the
        // Unknown placeholder, which has no `spouse` to move into `_spouse`.
        const farHidden = Boolean(marriage._spouse || marriage._hiddenUnknown)
        const showFarSegment = showUnion && !farHidden
        // Mirrors `showFarSegment` for the near side — skipped once the
        // near-side entity (this person, for a top-level union) is
        // hidden. A nested union's near side is a previous spouse, who by
        // construction (see `collectUnions`) is never hidden while this
        // union still exists, so it's always shown there.
        const showNearSegment = showUnion && (parentMarriage ? true : !selfHidden)

        // The dot's far half (toward `cardX`) always hides/reveals this
        // union's own spouse, or its Unknown placeholder. Its near half
        // (toward `originX`) hides whatever produced that side instead —
        // for a nested union that's `parentMarriage`'s spouse; for a
        // top-level union it's the person themselves (`onToggleSelf`).
        const farAction = showUnion ? () => onToggleSpouse(marriage) : undefined
        const nearAction = parentMarriage
          ? () => onToggleSpouse(parentMarriage)
          : () => onToggleSelf(data, marriage)
        const rightAction = side === 1 ? farAction : nearAction
        const leftAction = side === 1 ? nearAction : farAction

        return (
          <g key={marriage.id ?? i} className="node__union">
            {showUnion && (
              <g>
                {showNearSegment && lane === undefined && (
                  <line
                    className="node__marriage-line"
                    x1={originX + side * (CARD_WIDTH / 2)}
                    x2={connX}
                    y1={0}
                    y2={0}
                  />
                )}
                {showNearSegment && lane !== undefined && (
                  <path
                    className="node__marriage-line node__marriage-line--detour"
                    d={`M ${originX + side * (CARD_WIDTH / 2 - DETOUR_START_INSET - lane * LANE_SPACING)} ${CARD_HEIGHT / 2} V ${DETOUR_LANE_Y + lane * LANE_SPACING} H ${connX} V ${MARRIAGE_DOT_RADIUS}`}
                  />
                )}
                {showFarSegment && (
                  <line
                    className="node__marriage-line"
                    x1={connX}
                    x2={cardX - side * (CARD_WIDTH / 2)}
                    y1={0}
                    y2={0}
                  />
                )}
                <path
                  className={`node__marriage node__marriage--right${rightAction ? ' node__marriage--interactive' : ''}`}
                  d={halfCirclePath(connX, 0, MARRIAGE_DOT_RADIUS, true)}
                  onClick={rightAction}
                />
                <path
                  className={`node__marriage node__marriage--left${leftAction ? ' node__marriage--interactive' : ''}`}
                  d={halfCirclePath(connX, 0, MARRIAGE_DOT_RADIUS, false)}
                  onClick={leftAction}
                />
              </g>
            )}
            {hasChildren && (
              <g
                className="node__toggle node__toggle--interactive"
                transform={`translate(${connX}, ${CARD_HEIGHT / 2 + UNION_TOGGLE_OFFSET})`}
                onClick={() => onToggleMarriage(marriage)}
              >
                <circle r={UNION_TOGGLE_RADIUS} />
                <text textAnchor="middle" dy={4}>
                  {isCollapsed ? '+' : '–'}
                </text>
              </g>
            )}
          </g>
        )
      })}
      {!selfHidden && (
        <>
          <PersonCard person={data} x={0} onSelectPerson={onSelectPerson} />
          {showParentRowToggle && (
            <g
              className="node__toggle node__toggle--interactive node__toggle--inline"
              transform={`translate(0, ${-CARD_HEIGHT / 2 + PARENT_TOGGLE_SLOT / 2})`}
              onClick={() => onToggleParentRow(node)}
            >
              <circle r={7} />
              <text textAnchor="middle" dy={3}>
                {parentRowHidden ? '+' : '–'}
              </text>
            </g>
          )}
          <AncestorStack
            person={data}
            x={0}
            y={0}
            onToggle={onToggleAncestors}
            onToggleParent={onToggleParent}
            onSelectPerson={onSelectPerson}
          />
        </>
      )}
      {unions.map(({ marriage, cardX }, i) => {
        if (marriage.spouse) {
          return (
            <g key={marriage.id ?? i}>
              <PersonCard
                person={marriage.spouse}
                x={cardX}
                isSpouse
                onSelectPerson={onSelectPerson}
              />
              <AncestorStack
                person={marriage.spouse}
                x={cardX}
                y={0}
                onToggle={onToggleAncestors}
                onToggleParent={onToggleParent}
                onSelectPerson={onSelectPerson}
              />
            </g>
          )
        }
        // Hidden via the pink dot (`onToggleSpouse`), not unrecorded —
        // render nothing rather than the "Unknown" placeholder, which
        // would otherwise wrongly imply there was never a spouse here.
        if (marriage._spouse || marriage._hiddenUnknown) return null
        const hasChildren = Boolean(marriage.children || marriage._children)
        return hasChildren ? <UnknownPersonCard key={marriage.id ?? i} x={cardX} /> : null
      })}
    </g>
  )
}

// Lays out one tree (the main one, or one of the extra roots for a
// disconnected island — see `findDisconnectedRoots`) via d3.hierarchy —
// pure function of the tree's own root data, so it doesn't care which
// kind of root it was given. Pulled out of the component's useMemo so
// the multi-tree assembly below can call it once per tree.
function layoutOneTree(rootData) {
  const root = d3.hierarchy(rootData, childrenAccessor)
  // d3-hierarchy's tree layout calls `separation(a, b)` with the two
  // sides in inconsistent order — sometimes (right, left), sometimes
  // (left, right), depending on which internal code path triggers it —
  // so a correct separation function can't trust argument position to
  // tell which side is which. A pre-order index does: the layout
  // preserves each level's given left-to-right child order, so for any
  // two same-depth nodes, the one visited first here is always the
  // left one.
  let orderCounter = 0
  const order = new Map()
  root.eachBefore((node) => order.set(node, orderCounter++))
  d3
    .tree()
    .nodeSize([NODE_WIDTH, NODE_HEIGHT])
    .separation((a, b) => {
      const gap = a.parent === b.parent ? SIBLING_GAP : COUSIN_GAP
      const [left, right] = order.get(a) < order.get(b) ? [a, b] : [b, a]
      // Only the touching sides' real extents matter here — a one-sided
      // spouse card on the far side of either node shouldn't force extra
      // room between them (see `personExtent`'s comment).
      const reach = personExtent(left.data.marriages).right - personExtent(right.data.marriages).left
      return (reach + gap) / NODE_WIDTH
    })(root)

  const descendants = root.descendants()
  // Each node's own expanded ancestor stack, plus one per visible spouse
  // (spouses can have their own expanded ancestors too) — see
  // `ancestorHorizontalExtent`'s comment for why `personExtent` alone
  // isn't enough.
  const ancestorExtents = descendants.flatMap((d) => [
    ancestorHorizontalExtent(d.data, d.x),
    ...collectUnions(d.data.marriages)
      .filter((u) => u.marriage.spouse)
      .map((u) => ancestorHorizontalExtent(u.marriage.spouse, d.x + u.cardX)),
  ])
  const minX = Math.min(
    ...descendants.map((d) => d.x + personExtent(d.data.marriages).left),
    ...ancestorExtents.map((e) => e.left),
  )
  const maxX = Math.max(
    ...descendants.map((d) => d.x + personExtent(d.data.marriages).right),
    ...ancestorExtents.map((e) => e.right),
  )
  const maxY = Math.max(...descendants.map((d) => d.y))

  const maxAncestorDepth = Math.max(
    0,
    ...descendants.flatMap((d) => {
      const spouses = collectUnions(d.data.marriages).map((u) => u.marriage.spouse).filter(Boolean)
      return [d.data, ...spouses].map(ancestorDepth)
    }),
  )
  const topMargin = NODE_HEIGHT / 2 + maxAncestorDepth * NODE_HEIGHT

  // A node flagged `_focusedChild` (via handleToggleParentRow) hides
  // itself and every ancestor above it, *and* every sibling of the
  // focused child along with each sibling's own descendants — the tree
  // narrows to just the focused line. Layout above is computed from the
  // full `descendants` list regardless, so focusing never shifts
  // anything else — it just leaves blank space
  // (specs/collapse-parents/spec.md).
  const hiddenData = new Set()
  descendants.forEach((d) => {
    const focusedChild = d.data._focusedChild
    if (!focusedChild) return
    for (let cur = d; cur; cur = cur.parent) hiddenData.add(cur.data)
    d.children?.forEach((child) => {
      if (child.data !== focusedChild) hideSubtree(child, hiddenData)
    })
  })

  return {
    nodes: descendants.filter((d) => !hiddenData.has(d.data)),
    links: root
      .links()
      .filter((link) => !hiddenData.has(link.source.data) && !hiddenData.has(link.target.data)),
    width: maxX - minX,
    height: maxY + NODE_HEIGHT / 2 + BOTTOM_MARGIN + maxAncestorDepth * NODE_HEIGHT,
    offsetX: -minX,
    topMargin,
  }
}

export default function FamilyTree({ treeId, people, marriages, parentage, rootId: initialRootId, peopleDetails }) {
  // Stays in sync with the prop for every ordinary mutation, but can
  // diverge from it exactly once: a brand-new, empty tree starts with
  // `initialRootId: null` (see specs/multiple_trees/spec.md "Empty
  // trees"), and `handleCreatePerson` promotes that first person to root
  // without a full page reload — see the `nextRootId` override threaded
  // through `handleTreeMutated`/`buildDisconnectedGroups` below.
  const [rootId, setRootId] = useState(initialRootId)
  const rootDataRef = useRef(null)
  // Everyone `buildFamilyTree(rootId)` doesn't reach, split by
  // `findDisconnectedGroups`: `islandTrees` (built the same way the main
  // root is, so a disconnected branch's own relationships still show —
  // see specs/unlink-from/spec.md) and `isolatedPeople` (nobody has a
  // relationship worth its own tree, grouped into one flat row instead
  // of N separate one-card trees).
  const disconnectedRef = useRef(null)

  function buildDisconnectedGroups(currentPeople, currentMarriages, currentParentage, forRootId = rootId) {
    const { islandRoots, isolated } = findDisconnectedGroups(
      currentPeople,
      currentMarriages,
      currentParentage,
      forRootId,
    )
    return {
      islandTrees: islandRoots.map((islandRootId) => {
        const data = buildFamilyTree(currentPeople, currentMarriages, currentParentage, islandRootId)
        collapseBelowDepth(data, 1)
        return data
      }),
      isolatedPeople: isolated.map((id) => ({ id, ...currentPeople[id] })),
    }
  }

  // A brand-new tree has no root yet — see specs/multiple_trees/spec.md
  // "Empty trees". Nothing to build until `handleCreatePerson` promotes
  // the first person to root.
  if (rootId && !rootDataRef.current) {
    const data = buildFamilyTree(people, marriages, parentage, rootId)
    collapseBelowDepth(data, 1)
    rootDataRef.current = data
    disconnectedRef.current = buildDisconnectedGroups(people, marriages, parentage)
  }

  const [version, setVersion] = useState(0)
  // Deliberately not funneled through rootDataRef — peopleDetails is a
  // flat, id-keyed prop read straight from render, so a revalidated
  // fetch after a bio/photo edit flows in immediately without touching
  // the frozen collapse-state tree. See specs/person-details/spec.md.
  const [selectedPersonId, setSelectedPersonId] = useState(null)

  const handleToggleMarriage = (marriage) => {
    if (marriage.children) {
      marriage._children = marriage.children
      marriage.children = undefined
    } else if (marriage._children) {
      marriage.children = marriage._children
      marriage._children = undefined
    } else {
      return
    }
    setVersion((v) => v + 1)
  }

  // Hides/reveals a spouse's own card (and their ancestor stack/nested
  // marriages) by clicking the pink marriage dot — same mutate-then-
  // bump-version pattern as every other collapse toggle here. Doesn't
  // touch `marriage.children`: kids of this couple stay in the tree
  // either way, since `collectUnions`/`childrenAccessor` read them off
  // the marriage record itself, not off `marriage.spouse`.
  const handleToggleSpouse = (marriage) => {
    if (marriage.spouse) {
      marriage._spouse = marriage.spouse
      marriage.spouse = undefined
    } else if (marriage._spouse) {
      marriage.spouse = marriage._spouse
      marriage._spouse = undefined
    } else {
      // No recorded spouse: the far side is the Unknown placeholder.
      marriage._hiddenUnknown = !marriage._hiddenUnknown
    }
    setVersion((v) => v + 1)
  }

  // Hides/reveals a tree member's own card via a top-level union's near
  // side (the far side of that same union is `handleToggleSpouse`) — the
  // union and children stay, only this person's card (and their own
  // ancestor stack/parent-row toggle) disappears.
  //
  // `viaMarriage` is the union whose dot was clicked: its spouse stays
  // shown, still joined to the dot by that union's far segment. Every
  // *other* spouse's only link into the visible tree is this person, so
  // hiding self cascades to those (same `marriage.spouse`/`_spouse` swap
  // `handleToggleSpouse` uses — nested unions hanging off that spouse's
  // own card fold away with it for free, via `collectUnions`'s recursion
  // guard). Which marriages got cascade-hidden is remembered on
  // `_autoHiddenMarriages` so un-hiding self only restores those, not a
  // spouse the user had separately hidden beforehand.
  const handleToggleSelf = (person, viaMarriage) => {
    if (!person._hiddenSelf) {
      const autoHidden = []
      ;(person.marriages ?? []).forEach((marriage) => {
        if (marriage === viaMarriage) return
        if (marriage.spouse) {
          marriage._spouse = marriage.spouse
          marriage.spouse = undefined
          autoHidden.push(marriage)
        } else if (!marriage._spouse && !marriage._hiddenUnknown) {
          // An Unknown placeholder hangs off this person the same way.
          marriage._hiddenUnknown = true
          autoHidden.push(marriage)
        }
      })
      person._hiddenSelf = true
      person._autoHiddenMarriages = autoHidden
    } else {
      ;(person._autoHiddenMarriages ?? []).forEach((marriage) => {
        if (marriage._spouse) {
          marriage.spouse = marriage._spouse
          marriage._spouse = undefined
        }
        marriage._hiddenUnknown = undefined
      })
      person._hiddenSelf = false
      person._autoHiddenMarriages = undefined
    }
    setVersion((v) => v + 1)
  }

  // A field edit (bio, photo, ...) can land on someone who isn't in the
  // main tree at all — a disconnected island, or a fully isolated person
  // rendered as a flat-row `PersonCard` (see `buildDisconnectedGroups`) —
  // so every one of those has to be patched too, not just
  // `rootDataRef.current`. `isolatedPeople` is a flat array of plain
  // `{ id, ...fields }` objects rather than a tree, so it's patched
  // directly instead of via `patchPersonInTree`.
  const handlePersonUpdated = (personId, updates) => {
    patchPersonInTree(rootDataRef.current, personId, updates)
    disconnectedRef.current?.islandTrees.forEach((tree) => patchPersonInTree(tree, personId, updates))
    const isolatedPerson = disconnectedRef.current?.isolatedPeople.find((p) => p.id === personId)
    if (isolatedPerson) Object.assign(isolatedPerson, updates)
    setVersion((v) => v + 1)
  }

  // Structural edits (deleting a person, and eventually adding one) can't
  // be patched in place like a field edit — a person can vanish from
  // several spots at once (themselves, a spouse's ancestor stack, etc.) or
  // the shape around them changes entirely. Simplest correct fix: rebuild
  // the whole tree from the fresh data the mutation handed back, same as
  // the initial build. This does reset every expand/collapse toggle to the
  // default collapsed-at-depth-1 state — an accepted tradeoff for a
  // structural change, unlike `patchPersonInTree`'s field-only patching.
  // See specs/add-remove-people/spec.md.
  const handleTreeMutated = (
    { people: freshPeople, marriages: freshMarriages, parentage: freshParentage },
    nextRootId = rootId,
  ) => {
    const data = buildFamilyTree(freshPeople, freshMarriages, freshParentage, nextRootId)
    collapseBelowDepth(data, 1)
    rootDataRef.current = data
    disconnectedRef.current = buildDisconnectedGroups(freshPeople, freshMarriages, freshParentage, nextRootId)
    if (nextRootId !== rootId) setRootId(nextRootId)
    setVersion((v) => v + 1)
  }

  const [isCreatingPerson, setIsCreatingPerson] = useState(false)
  const [createPending, setCreatePending] = useState(false)
  const [createError, setCreateError] = useState(null)
  const [newPersonName, setNewPersonName] = useState('')
  const [newPersonBorn, setNewPersonBorn] = useState('')
  const [newPersonDied, setNewPersonDied] = useState('')

  async function handleCreatePerson(event) {
    event.preventDefault()
    setCreatePending(true)
    setCreateError(null)
    const formData = new FormData()
    formData.set('name', newPersonName)
    formData.set('born', newPersonBorn)
    formData.set('died', newPersonDied)
    const result = await createPerson(treeId, null, formData)
    setCreatePending(false)
    if (result.error) {
      setCreateError(result.error)
      return
    }
    handleTreeMutated(result, result.rootId)
    setNewPersonName('')
    setNewPersonBorn('')
    setNewPersonDied('')
    setIsCreatingPerson(false)
  }

  const handleToggleAncestors = (person) => {
    if (person.parents) {
      person._parents = person.parents
      person.parents = undefined
    } else if (person._parents) {
      person.parents = person._parents
      person._parents = undefined
    } else {
      return
    }
    setVersion((v) => v + 1)
  }

  // Hides/reveals one parent out of an expanded ancestor pair — same
  // mutate-then-bump-version pattern as `handleToggleSpouse`, but keyed
  // by id in a per-owner set rather than a single backup field, since a
  // pair has two independently toggleable slots instead of one.
  const handleToggleParent = (person, parentId) => {
    const hidden = (person._hiddenParentIds ??= new Set())
    if (hidden.has(parentId)) hidden.delete(parentId)
    else hidden.add(parentId)
    setVersion((v) => v + 1)
  }

  // Collapses the *real* hierarchy row above an ordinary tree child, and
  // focuses on just that child's line, all the way up to the root — every
  // sibling, aunt/uncle, and cousin branch at *every* generation between
  // this person and the root folds away too, not just this person's own
  // siblings, since a parent row can't be shown for one descendant and
  // hidden for another. See specs/collapse-parents/spec.md. This walks
  // the ancestor chain marking, at each generation, which child leads
  // back down to the one being focused on; expanding walks the same
  // chain clearing it, so the toggle stays fully reversible. The focused
  // child at each level is stored on its parent as an object reference
  // (`_focusedChild`), not an id — the built tree nodes don't carry one.
  const handleToggleParentRow = (node) => {
    if (!node.parent) return
    const collapsing = !node.parent.data._focusedChild
    for (let cur = node; cur.parent; cur = cur.parent) {
      cur.parent.data._focusedChild = collapsing ? cur.data : undefined
    }
    setVersion((v) => v + 1)
  }

  // One layout per tree — the main one, then one per disconnected island
  // — stacked vertically and horizontally centered within the widest
  // one's span, so a narrower island's cards sit centered under the main
  // tree rather than pinned to its left edge. Fully isolated people (see
  // `findDisconnectedGroups`) aren't trees at all — they're laid out as
  // one flat row, centered the same way, at the very end.
  const { trees, isolatedNodes, width, height } = useMemo(() => {
    if (!rootDataRef.current) return { trees: [], isolatedNodes: [], width: 0, height: 0 }
    const { islandTrees = [], isolatedPeople = [] } = disconnectedRef.current ?? {}
    const layouts = [rootDataRef.current, ...islandTrees].map(layoutOneTree)
    const isolatedRowWidth = isolatedPeople.length * NODE_WIDTH
    const width = Math.max(...layouts.map((l) => l.width), isolatedRowWidth)

    let y = 0
    const trees = layouts.map((layout) => {
      const tree = { ...layout, offsetX: (width - layout.width) / 2 + layout.offsetX, treeY: y }
      y += layout.height + TREE_GAP
      return tree
    })

    let isolatedNodes = []
    if (isolatedPeople.length > 0) {
      const rowOffsetX = (width - isolatedRowWidth) / 2
      const rowY = y + NODE_HEIGHT / 2
      isolatedNodes = isolatedPeople.map((person, i) => ({
        person,
        x: rowOffsetX + i * NODE_WIDTH + NODE_WIDTH / 2,
        y: rowY,
      }))
      y += NODE_HEIGHT / 2 + BOTTOM_MARGIN + TREE_GAP
    }

    return { trees, isolatedNodes, width, height: Math.max(0, y - TREE_GAP) }
    // `version` is the re-render trigger: toggling a node mutates the plain
    // data object in place, so every tree's layout is rebuilt from scratch
    // here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  const linkPath = d3
    .linkVertical()
    .x((d) => d.x)
    .y((d) => d.y)

  // Shared between the normal tree view and the empty-tree state below —
  // already capable of creating a standalone person with no relationships,
  // so it doubles as the "add your first person" form. See
  // specs/multiple_trees/spec.md "Empty trees".
  const createPersonToolbar = (
    <div className="family-tree__toolbar">
      {isCreatingPerson ? (
        <form className="family-tree__create-form" onSubmit={handleCreatePerson}>
          <input
            type="text"
            className="family-tree__input-name"
            placeholder="Name"
            value={newPersonName}
            onChange={(event) => setNewPersonName(event.target.value)}
            required
            autoFocus
          />
          <input
            type="text"
            className="family-tree__input-born"
            inputMode="numeric"
            placeholder="Born (optional)"
            value={newPersonBorn}
            onChange={(event) => setNewPersonBorn(event.target.value)}
          />
          <input
            type="text"
            className="family-tree__input-died"
            inputMode="numeric"
            placeholder="Died (optional)"
            value={newPersonDied}
            onChange={(event) => setNewPersonDied(event.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              setIsCreatingPerson(false)
              setCreateError(null)
            }}
            disabled={createPending}
          >
            Cancel
          </button>
          <button type="submit" disabled={createPending}>
            {createPending ? 'Creating…' : 'Create'}
          </button>
          {createError && <p className="family-tree__create-error">{createError}</p>}
        </form>
      ) : (
        <button type="button" className="family-tree__create-button" onClick={() => setIsCreatingPerson(true)}>
          + Create person
        </button>
      )}
    </div>
  )

  if (!rootId) {
    return (
      <div className="family-tree">
        <div className="family-tree__empty">
          <p>This tree doesn&apos;t have anyone in it yet.</p>
          <p>Add the first person to get started.</p>
          {createPersonToolbar}
        </div>
      </div>
    )
  }

  return (
    <div className="family-tree">
      <PersonPanel
        treeId={treeId}
        personId={selectedPersonId}
        details={selectedPersonId ? peopleDetails[selectedPersonId] : null}
        people={people}
        marriages={marriages}
        parentage={parentage}
        onClose={() => setSelectedPersonId(null)}
        onPersonUpdated={handlePersonUpdated}
        onTreeMutated={handleTreeMutated}
      />
      <div className="family-tree__viewport">
        <svg
          className="family-tree__svg"
          viewBox={`${-SVG_PADDING} ${-SVG_PADDING} ${width + 2 * SVG_PADDING} ${height + 2 * SVG_PADDING}`}
          // Natural size, so a small tree renders at 1:1 instead of being
          // scaled up to fill the viewport's width (an SVG with only a
          // viewBox defaults to width: 100%). CSS max-width still shrinks
          // trees wider than the viewport.
          width={width + 2 * SVG_PADDING}
          height={height + 2 * SVG_PADDING}
          role="img"
          aria-label="Family tree"
        >
          {trees.map((tree, treeIndex) => (
            <g key={treeIndex} transform={`translate(${tree.offsetX}, ${tree.treeY + tree.topMargin})`}>
              {tree.links.map((link) => {
                // A child links to the connector of the specific union it
                // came from (which may be a nested union, hanging off a
                // spouse's own other marriage — see `collectUnions`), not
                // to the person's own card position.
                const anchorX = link.target.data.__anchorX
                const source =
                  anchorX === undefined
                    ? link.source
                    : {
                        x: link.source.x + anchorX,
                        y: link.source.y,
                      }
                return (
                  <path
                    key={`${link.source.x},${link.source.y}-${link.target.x},${link.target.y}`}
                    className="link"
                    d={linkPath({ source, target: link.target })}
                  />
                )
              })}
              {tree.nodes.map((node) => (
                <FamilyNode
                  key={`${node.x},${node.y},${node.data.name}`}
                  node={node}
                  onToggleMarriage={handleToggleMarriage}
                  onToggleSpouse={handleToggleSpouse}
                  onToggleSelf={handleToggleSelf}
                  onToggleAncestors={handleToggleAncestors}
                  onToggleParent={handleToggleParent}
                  onToggleParentRow={handleToggleParentRow}
                  onSelectPerson={setSelectedPersonId}
                />
              ))}
            </g>
          ))}
          {isolatedNodes.map(({ person, x, y }) => (
            <PersonCard key={person.id} person={person} x={x} y={y} onSelectPerson={setSelectedPersonId} />
          ))}
        </svg>
        {createPersonToolbar}
      </div>
    </div>
  )
}
