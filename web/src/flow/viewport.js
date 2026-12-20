// Initial viewport of the diagram. Pure, so it can be tested with node:test.
// Fits the whole flow when that keeps it readable (zoom >= minZoom). Otherwise
// it uses minZoom and centers the focus node (the active stage, else the first
// node), without scrolling past either end of the flow.

// Keep the complete fork in view when the drawer or timeline resizes the canvas.
// During planning, agents may already belong to a future implementation stage.
export function boardViewport({ nodes, width, height, selected, manual }) {
  if (manual) return manual;
  const agents = nodes.filter(n => n.type === 'agent');
  const current = nodes.find(n => n.type === 'stage' && n.data.active);
  const focus = agents.find(n => n.id === selected || n.data.agent.step === selected)
    ?? agents.find(n => n.data.active)
    ?? agents.find(n => n.data.agent.step === current?.id)
    ?? agents.find(n => n.data.status === 'planned')
    ?? agents[0];
  if (focus) {
    const step = focus.data.agent.step;
    const group = nodes.filter(n => n.id === step || n.data.agent?.step === step);
    return initialViewport({ nodes: group, width, height, padding: 0.045, minZoom: 0.2, maxZoom: 1.15, focusId: focus.id });
  }
  const focusId = current?.id ?? [...nodes].reverse().find(n => n.data.status && n.data.status !== 'pending')?.id;
  return initialViewport({ nodes, width, height, minZoom: 1.25, maxZoom: 1.25, focusId });
}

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
