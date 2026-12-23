// Drawing the selection over the full height of each row.
//
// CodeMirror's own selection covers only the letters' height, which leaves a
// strip above and below where a click hits a line its highlight doesn't
// reach. This takes the shapes CodeMirror works out and stretches them to
// the rows, so the highlight covers what a click would hit. styles.css hides
// the original.

import { EditorSelection, type SelectionRange } from "@codemirror/state";
import { type EditorView, RectangleMarker, layer } from "@codemirror/view";

interface Row {
  top: number;
  bottom: number;
}

/** The row of (possibly wrapped) text a position is on, in window
 * coordinates, without the padding around its line. */
function rowAt(view: EditorView, pos: number, side: 1 | -1): Row | null {
  const coords = view.coordsAtPos(pos, side);
  const { node } = view.domAtPos(pos);
  const line = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line");
  if (!coords || !line) return null;
  const box = line.getBoundingClientRect();
  const style = getComputedStyle(line);
  const top = box.top + parseFloat(style.paddingTop);
  const height = box.bottom - parseFloat(style.paddingBottom) - top;
  const count = Math.max(1, Math.round(height / parseFloat(style.lineHeight)));
  const rowHeight = height / count;
  const middle = (coords.top + coords.bottom) / 2;
  const row = Math.min(count - 1, Math.max(0, Math.floor((middle - top) / rowHeight)));
  return { top: top + row * rowHeight, bottom: top + (row + 1) * rowHeight };
}

function markersFor(view: EditorView, range: SelectionRange): readonly RectangleMarker[] {
  const from = Math.max(range.from, view.viewport.from);
  const to = Math.min(range.to, view.viewport.to);
  if (from >= to) return [];
  const cls = "cm-selectionBackground";
  const markers = RectangleMarker.forRange(view, cls, EditorSelection.range(from, to));
  const first = rowAt(view, from, 1);
  const last = rowAt(view, to, -1);
  if (!markers.length || !first || !last) return markers;

  // Markers are placed relative to the top of the scrolled content.
  const base = view.scrollDOM.getBoundingClientRect().top - view.scrollDOM.scrollTop;
  const at = (marker: RectangleMarker, top: number, bottom: number) =>
    new RectangleMarker(cls, marker.left, top - base, marker.width, Math.max(0, bottom - top));

  if (last.top < first.bottom - 1) return markers.map((marker) => at(marker, first.top, first.bottom));
  // Over several rows the shapes are the first row's, one for the rows in
  // between if there are any, and the last row's.
  const start = markers[0].top;
  const end = markers[markers.length - 1].top;
  const between = markers.some((marker) => marker.top > start && marker.top < end);
  const firstBottom = between ? first.bottom : last.top;
  return markers.map((marker) => {
    if (marker.top === start) return at(marker, first.top, firstBottom);
    if (marker.top === end) return at(marker, last.top, last.bottom);
    return at(marker, first.bottom, last.top);
  });
}

export const selectedRows = layer({
  above: false,
  class: "cm-selectedRows",
  markers: (view) =>
    view.state.selection.ranges.filter((range) => !range.empty).flatMap((range) => markersFor(view, range)),
  update: (update) => update.docChanged || update.selectionSet || update.viewportChanged,
});
