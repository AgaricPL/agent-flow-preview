// Initial viewport of the diagram. Pure, so it can be tested with node:test.
// Fits the whole flow when that keeps it readable (zoom >= minZoom). Otherwise
// it uses minZoom and centers the focus node (the active stage, else the first
// node), without scrolling past either end of the flow.

export function initialViewport({ nodes, width, height, padding = 0.15, minZoom = 0.7, maxZoom = 1, focusId = null }) {
  if (!nodes?.length || !(width > 0) || !(height > 0)) return { x: 0, y: 0, zoom: 1 };
  const box = (nd) => ({ x: nd.position.x, y: nd.position.y, w: nd.width ?? 0, h: nd.height ?? 0 });
  const boxes = nodes.map(box);
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));
  const padX = width * padding;
  const padY = height * padding;
  const fit = Math.min((width - 2 * padX) / Math.max(1, maxX - minX), (height - 2 * padY) / Math.max(1, maxY - minY), maxZoom);

  const center = (lo, hi, size, zoom) => size / 2 - ((lo + hi) / 2) * zoom;
  if (fit >= minZoom) {
    return { x: center(minX, maxX, width, fit), y: center(minY, maxY, height, fit), zoom: fit };
  }

  const zoom = minZoom;
  const EDGE = 48; // margin kept before the first and after the last node when scrolled
  const focus = box(nodes.find((nd) => nd.id === focusId) ?? nodes[0]);
  const axis = (lo, hi, size, pad, fLo, fSize) => {
    if ((hi - lo) * zoom <= size - 2 * pad) return center(lo, hi, size, zoom);
    const v = size / 2 - (fLo + fSize / 2) * zoom;
    const m = Math.min(pad, EDGE);
    return Math.min(m - lo * zoom, Math.max(size - m - hi * zoom, v));
  };
  return {
    x: axis(minX, maxX, width, padX, focus.x, focus.w),
    y: axis(minY, maxY, height, padY, focus.y, focus.h),
    zoom,
  };
}
