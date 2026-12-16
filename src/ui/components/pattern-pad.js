const NODE_COORDS = [
  { x: 50, y: 50 },
  { x: 150, y: 50 },
  { x: 250, y: 50 },
  { x: 50, y: 150 },
  { x: 150, y: 150 },
  { x: 250, y: 150 },
  { x: 50, y: 250 },
  { x: 150, y: 250 },
  { x: 250, y: 250 },
];

export function renderPatternPad({ idPrefix = 'pattern', ariaLabel = 'Cuadrícula de patrón 3 por 3' } = {}) {
  const buttons = NODE_COORDS.map((_, idx) => {
    const row = Math.floor(idx / 3) + 1;
    const col = (idx % 3) + 1;
    return `
      <button
        type="button"
        class="pattern-node"
        data-pattern-node="${idx}"
        id="${idPrefix}-node-${idx}"
        aria-label="Punto fila ${row} columna ${col}"
        aria-pressed="false"
      >
        <span class="pattern-node-ring"></span>
        <span class="pattern-node-dot"></span>
      </button>
    `;
  }).join('');

  return `
    <div class="pattern-pad-shell" data-pattern-pad="${idPrefix}">
      <div
        class="pattern-grid-board"
        id="${idPrefix}-board"
        role="group"
        aria-label="${ariaLabel}"
      >
        <svg class="pattern-lines-svg" viewBox="0 0 300 300" aria-hidden="true">
          <polyline class="pattern-line-path" points="" fill="none" />
          <line class="pattern-line-preview" x1="0" y1="0" x2="0" y2="0" visibility="hidden" />
        </svg>
        <div class="pattern-nodes-grid">${buttons}</div>
      </div>
      <div class="pattern-pad-toolbar">
        <span class="field-hint" id="${idPrefix}-count-hint">Conecta al menos 4 puntos</span>
        <button type="button" class="btn btn-soft btn-sm" id="${idPrefix}-clear-btn">
          Limpiar trazo
        </button>
      </div>
    </div>
  `;
}

export function bindPatternPad({
  idPrefix = 'pattern',
  minNodes = 4,
  onChange = null,
  onComplete = null,
} = {}) {
  const board = document.getElementById(`${idPrefix}-board`);
  if (!board) return null;

  const polyline = board.querySelector('.pattern-line-path');
  const previewLine = board.querySelector('.pattern-line-preview');
  const clearBtn = document.getElementById(`${idPrefix}-clear-btn`);
  const countHint = document.getElementById(`${idPrefix}-count-hint`);
  const nodeButtons = Array.from(board.querySelectorAll('[data-pattern-node]'));

  let activePoints = [];
  let dragging = false;
  let tapMode = false;

  const syncVisuals = (pointerSvgPos = null) => {
    const activeSet = new Set(activePoints);
    for (const btn of nodeButtons) {
      const idx = Number(btn.getAttribute('data-pattern-node'));
      const isActive = activeSet.has(idx);
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }

    if (polyline) {
      const pts = activePoints.map((idx) => `${NODE_COORDS[idx].x},${NODE_COORDS[idx].y}`).join(' ');
      polyline.setAttribute('points', pts);
    }

    if (previewLine) {
      if (dragging && pointerSvgPos && activePoints.length > 0) {
        const last = NODE_COORDS[activePoints[activePoints.length - 1]];
        previewLine.setAttribute('x1', String(last.x));
        previewLine.setAttribute('y1', String(last.y));
        previewLine.setAttribute('x2', String(pointerSvgPos.x));
        previewLine.setAttribute('y2', String(pointerSvgPos.y));
        previewLine.setAttribute('visibility', 'visible');
      } else {
        previewLine.setAttribute('visibility', 'hidden');
      }
    }

    if (countHint) {
      countHint.textContent =
        activePoints.length === 0
          ? `Conecta al menos ${minNodes} puntos`
          : `${activePoints.length} ${activePoints.length === 1 ? 'punto conectado' : 'puntos conectados'}`;
    }

    onChange?.([...activePoints]);
  };

  const reset = () => {
    activePoints = [];
    dragging = false;
    board.classList.remove('is-error');
    syncVisuals();
  };

  const markError = () => {
    board.classList.add('is-error');
  };

  const clientToBoardSvg = (clientX, clientY) => {
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * 300,
      y: ((clientY - rect.top) / rect.height) * 300,
    };
  };

  const hitNodeIndex = (clientX, clientY) => {
    for (const btn of nodeButtons) {
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const radius = Math.max(rect.width, rect.height) * 0.46;
      const dist = Math.hypot(clientX - cx, clientY - cy);
      if (dist <= radius) {
        return Number(btn.getAttribute('data-pattern-node'));
      }
    }
    return null;
  };

  const appendNodeIfNew = (idx) => {
    if (idx == null || Number.isNaN(idx)) return false;
    if (activePoints.includes(idx)) return false;
    activePoints.push(idx);
    board.classList.remove('is-error');
    return true;
  };

  board.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const hit = hitNodeIndex(e.clientX, e.clientY);
    if (hit == null) return;
    e.preventDefault();
    tapMode = false;
    dragging = true;
    activePoints = [];
    appendNodeIfNew(hit);
    board.setPointerCapture?.(e.pointerId);
    syncVisuals(clientToBoardSvg(e.clientX, e.clientY));
  });

  board.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const hit = hitNodeIndex(e.clientX, e.clientY);
    if (hit != null) {
      appendNodeIfNew(hit);
    }
    syncVisuals(clientToBoardSvg(e.clientX, e.clientY));
  });

  const finishDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    const captured = [...activePoints];
    syncVisuals(null);
    if (captured.length >= 1) {
      onComplete?.(captured, { reset, markError });
    }
    if (e?.pointerId != null) {
      try {
        board.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if pointer wasn't captured
      }
    }
  };

  board.addEventListener('pointerup', finishDrag);
  board.addEventListener('pointercancel', finishDrag);

  // Accessible keyboard / click fallback per node
  for (const btn of nodeButtons) {
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        tapMode = true;
        const idx = Number(btn.getAttribute('data-pattern-node'));
        appendNodeIfNew(idx);
        syncVisuals(null);
        if (activePoints.length >= minNodes) {
          onComplete?.([...activePoints], { reset, markError });
        }
      }
    });
  }

  clearBtn?.addEventListener('click', reset);

  syncVisuals(null);

  return {
    reset,
    markError,
    getPoints: () => [...activePoints],
    isTapMode: () => tapMode,
  };
}
