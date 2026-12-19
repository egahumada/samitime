import {
  EXCEPTION_KINDS,
  ROTATION_MODES,
  SHIFT_TYPES,
  buildCorrectionsMap,
  buildExceptionsMap,
  computeShiftForDate,
  formatDateLong,
  formatDateShort,
  formatMonthTitle,
  formatTimeRange,
  getDaysInMonth,
  getMonthGrid,
  getShiftsSummary,
  isOffShiftType,
  toLocalDateString,
} from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';

function shiftClass(shiftType) {
  if (shiftType === 'morning') return 'shift-morning';
  if (shiftType === 'afternoon') return 'shift-afternoon';
  if (shiftType === 'night') return 'shift-night';
  if (shiftType === 'off' || shiftType === 'holiday') return 'shift-off';
  return 'shift-custom';
}

export function renderExceptionModal(uiState, cycle) {
  if (!uiState?.exceptionDate) return '';
  const dateStr = uiState.exceptionDate;
  const editMode = uiState.editMode === 'correction' ? 'correction' : 'exception';
  const existing = uiState.existingException || null;
  const existingCorr = uiState.existingCorrection || null;

  // Mode A: Assign or edit shift for a specific date
  const corrType = uiState.corrShiftType || existingCorr?.shift_type || 'morning';
  const corrPreset = SHIFT_TYPES[corrType] || SHIFT_TYPES.morning;
  const corrIsOff = isOffShiftType(corrType);
  const corrStart = uiState.corrStartTime ?? existingCorr?.start_time ?? corrPreset.defaultStart;
  const corrEnd = uiState.corrEndTime ?? existingCorr?.end_time ?? corrPreset.defaultEnd;
  const corrCustom = uiState.corrCustomLabel ?? existingCorr?.custom_label ?? '';
  const corrNotes = uiState.corrNotes ?? existingCorr?.notes ?? '';

  // Mode B: Temporary exception
  const kind = uiState.formKind || existing?.kind || 'replacement';
  const kindMeta = EXCEPTION_KINDS[kind] || EXCEPTION_KINDS.replacement;
  const shiftType =
    kindMeta.isOff
      ? 'off'
      : uiState.formShiftType || (existing?.shift_type && existing.shift_type !== 'off' ? existing.shift_type : 'morning');
  const preset = SHIFT_TYPES[shiftType] || SHIFT_TYPES.morning;
  const startTime = uiState.formStartTime ?? existing?.start_time ?? preset.defaultStart;
  const endTime = uiState.formEndTime ?? existing?.end_time ?? preset.defaultEnd;
  const customLabel = uiState.formCustomLabel ?? existing?.custom_label ?? '';
  const notes = uiState.formNotes ?? existing?.notes ?? '';

  return `
    <div class="modal-backdrop" id="exception-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="exception-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">${editMode === 'correction' ? 'Turno del día' : 'Excepción temporal'}</span>
            <h2 id="exception-modal-title" class="card-title" style="margin-top:6px;">
              ${escapeHtml(formatDateLong(dateStr))}
            </h2>
          </div>
          <button type="button" class="icon-btn" id="btn-close-exception-modal" aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div class="segmented-switch" role="tablist" aria-label="Tipo de ajuste en el día">
          <button
            type="button"
            class="segmented-btn ${editMode === 'correction' ? 'active' : ''}"
            data-shift-edit-mode="correction"
            role="tab"
            aria-selected="${editMode === 'correction' ? 'true' : 'false'}"
          >
            Asignar / editar turno
          </button>
          <button
            type="button"
            class="segmented-btn ${editMode === 'exception' ? 'active' : ''}"
            data-shift-edit-mode="exception"
            role="tab"
            aria-selected="${editMode === 'exception' ? 'true' : 'false'}"
          >
            Excepción temporal
          </button>
        </div>

        ${
          editMode === 'correction'
            ? `
              <p class="card-muted">
                Designa el turno que corresponde a esta fecha (${escapeHtml(dateStr)}) sin alterar otros días ni meses.
              </p>

              <form id="form-shift-correction" class="form-stack">
                <input type="hidden" name="correctionDate" value="${escapeHtml(dateStr)}" />
                <input type="hidden" name="cycleId" value="${escapeHtml(cycle?.id || '')}" />

                <div class="field">
                  <label class="field-label" for="corr-shift-type">Turno para este día</label>
                  <select class="field-input" id="corr-shift-type" name="shiftType">
                    ${Object.values(SHIFT_TYPES)
                      .map(
                        (t) => `<option value="${t.id}" ${corrType === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                      )
                      .join('')}
                  </select>
                </div>

                ${
                  corrType === 'custom'
                    ? `
                      <div class="field">
                        <label class="field-label" for="corr-custom-label">Nombre del turno</label>
                        <input class="field-input" id="corr-custom-label" name="customLabel" type="text" value="${escapeHtml(corrCustom)}" placeholder="Ej. Refuerzo, Especial" required />
                      </div>
                    `
                    : ''
                }

                ${
                  corrIsOff
                    ? `
                      <span class="field-hint">Este día quedará designado como <strong>${escapeHtml(corrPreset.label)}</strong> sin horario laboral.</span>
                    `
                    : `
                      <div class="grid-2">
                        <div class="field">
                          <label class="field-label" for="corr-start">Hora inicio</label>
                          <input class="field-input" id="corr-start" name="startTime" type="time" value="${escapeHtml(corrStart)}" required />
                        </div>
                        <div class="field">
                          <label class="field-label" for="corr-end">Hora término</label>
                          <input class="field-input" id="corr-end" name="endTime" type="time" value="${escapeHtml(corrEnd)}" required />
                        </div>
                      </div>
                    `
                }

                <div class="field">
                  <label class="field-label" for="corr-notes">Observación (opcional)</label>
                  <input class="field-input" id="corr-notes" name="notes" type="text" value="${escapeHtml(corrNotes)}" placeholder="Ej. Turno asignado del mes" />
                </div>

                <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
                  ${uiState.busy ? 'Guardando…' : 'Guardar turno del día'}
                </button>

                ${
                  existingCorr
                    ? `
                      <button type="button" id="btn-delete-correction" data-correction-date="${escapeHtml(dateStr)}" class="btn btn-outline btn-block">
                        Dejar día en blanco
                      </button>
                    `
                    : ''
                }
              </form>
            `
            : `
              <p class="card-muted">
                Usa una excepción únicamente ante una circunstancia extraordinaria en esta fecha (${escapeHtml(dateStr)}): reemplazo, cambio operacional, fuerza mayor o permiso.
              </p>

              <form id="form-shift-exception" class="form-stack">
                <input type="hidden" name="exceptionDate" value="${escapeHtml(dateStr)}" />
                <input type="hidden" name="cycleId" value="${escapeHtml(cycle?.id || '')}" />

                <div class="field">
                  <label class="field-label" for="ex-kind">Motivo de la excepción</label>
                  <select class="field-input" id="ex-kind" name="kind">
                    ${Object.values(EXCEPTION_KINDS)
                      .map(
                        (k) => `<option value="${k.id}" ${kind === k.id ? 'selected' : ''}>${escapeHtml(k.label)}</option>`
                      )
                      .join('')}
                  </select>
                </div>

                ${
                  !kindMeta.isOff
                    ? `
                      <div class="field">
                        <label class="field-label" for="ex-shift-type">Turno excepcional</label>
                        <select class="field-input" id="ex-shift-type" name="shiftType">
                          ${Object.values(SHIFT_TYPES)
                            .filter((t) => !t.isOff)
                            .map(
                              (t) => `<option value="${t.id}" ${shiftType === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                            )
                            .join('')}
                        </select>
                      </div>

                      ${
                        shiftType === 'custom'
                          ? `
                            <div class="field">
                              <label class="field-label" for="ex-custom-label">Nombre del turno</label>
                              <input class="field-input" id="ex-custom-label" name="customLabel" type="text" value="${escapeHtml(customLabel)}" placeholder="Ej. Refuerzo, Capacitación" required />
                            </div>
                          `
                          : ''
                      }

                      <div class="grid-2">
                        <div class="field">
                          <label class="field-label" for="ex-start">Hora inicio</label>
                          <input class="field-input" id="ex-start" name="startTime" type="time" value="${escapeHtml(startTime)}" required />
                        </div>
                        <div class="field">
                          <label class="field-label" for="ex-end">Hora término</label>
                          <input class="field-input" id="ex-end" name="endTime" type="time" value="${escapeHtml(endTime)}" required />
                        </div>
                      </div>
                      <span class="field-hint">Si la hora de término es menor a la de inicio (ej. 23:00 a 07:00), se registra como turno nocturno que termina al día siguiente.</span>
                    `
                    : `<input type="hidden" name="shiftType" value="off" />`
                }

                <div class="field">
                  <label class="field-label" for="ex-notes">Nota (opcional)</label>
                  <input class="field-input" id="ex-notes" name="notes" type="text" value="${escapeHtml(notes)}" placeholder="Ej. Reemplazo con compañero, cambio operacional" />
                </div>

                <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
                  ${uiState.busy ? 'Guardando…' : 'Guardar excepción'}
                </button>

                ${
                  existing
                    ? `
                      <button type="button" id="btn-delete-exception" data-exception-date="${escapeHtml(dateStr)}" class="btn btn-danger btn-block">
                        Eliminar excepción y volver al turno asignado
                      </button>
                    `
                    : ''
                }
              </form>
            `
        }
      </div>
    </div>
  `;
}

const PALETTE_BRUSHES = [
  { id: 'morning', label: 'Mañana', icon: 'sun', pillClass: 'event-shift-morning' },
  { id: 'afternoon', label: 'Tarde', icon: 'sunset', pillClass: 'event-shift-afternoon' },
  { id: 'night', label: 'Noche', icon: 'moon', pillClass: 'event-shift-night' },
  { id: 'off', label: 'Libre', icon: 'leaf', pillClass: 'event-free' },
  { id: 'holiday', label: 'Feriado', icon: 'leaf', pillClass: 'event-free' },
  { id: 'custom', label: 'Otro', icon: 'shifts', pillClass: 'event-shift-custom' },
  { id: 'clear', label: 'Borrar', icon: 'close', pillClass: 'event-visit-muted' },
];

function renderMonthlyPlanner(state, uiState, todayStr) {
  const [tYear, tMonth] = todayStr.split('-').map(Number);
  const year = uiState.editorYear || tYear;
  const month = uiState.editorMonth || tMonth;
  const monthTitle = formatMonthTitle(year, month);
  const daysInMonth = getDaysInMonth(year, month);
  const cells = getMonthGrid(year, month);

  const activeBrush = uiState.activeBrush || 'morning';
  const shiftTimes = uiState.shiftTimes || {
    morning: { startTime: SHIFT_TYPES.morning.defaultStart, endTime: SHIFT_TYPES.morning.defaultEnd },
    afternoon: { startTime: SHIFT_TYPES.afternoon.defaultStart, endTime: SHIFT_TYPES.afternoon.defaultEnd },
    night: { startTime: SHIFT_TYPES.night.defaultStart, endTime: SHIFT_TYPES.night.defaultEnd },
  };
  const customDraft = uiState.customBrush || { label: 'Especial', startTime: '08:00', endTime: '17:00' };

  const corrections = state.shifts?.corrections || [];
  const exceptions = state.shifts?.exceptions || [];
  const savedCorrMap = buildCorrectionsMap(corrections);
  const exMap = buildExceptionsMap(exceptions);

  // Build effective month map from draft (if initialized for this year-month) or saved corrections
  const ymKey = `${year}-${String(month).padStart(2, '0')}`;
  const hasDraftForMonth = uiState.draftMonthKey === ymKey && uiState.draftMonthEntries instanceof Map;
  const monthEntries = new Map();
  if (hasDraftForMonth) {
    for (const [d, val] of uiState.draftMonthEntries.entries()) {
      monthEntries.set(d, val);
    }
  } else {
    for (const [d, c] of savedCorrMap.entries()) {
      if (d.startsWith(`${ymKey}-`)) {
        monthEntries.set(d, {
          date: d,
          shiftType: c.shift_type,
          label:
            c.shift_type === 'custom'
              ? c.custom_label || 'Turno especial'
              : SHIFT_TYPES[c.shift_type]?.label || 'Turno',
          customLabel: c.custom_label || '',
          startTime: c.start_time || '',
          endTime: c.end_time || '',
          notes: c.notes || '',
        });
      }
    }
  }

  const assignedCount = monthEntries.size;
  const hasUnsaved = Boolean(hasDraftForMonth && uiState.draftDirty);

  const quickStartDay = Math.max(1, Math.min(daysInMonth, Number(uiState.quickStartDay || 1)));
  const quickShiftType = uiState.quickShiftType || 'morning';
  const quickPosition = Number(uiState.quickPosition || 1);
  const quickRotation = uiState.quickRotation || 'forward';

  return `
    <article class="card" id="monthly-shift-planner">
      <div class="card-header" style="flex-wrap:wrap;">
        <div>
          <span class="shift-metric-label">Ingreso manual mes a mes</span>
          <h2 class="card-title" style="margin-top:4px;">${escapeHtml(monthTitle)}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="ev-pill ${assignedCount > 0 ? 'event-visit-confirmed' : 'event-visit-muted'}" id="planner-month-status">
            ${assignedCount > 0 ? `${assignedCount} de ${daysInMonth} días asignados` : 'Mes en blanco'}
          </span>
          ${
            hasUnsaved
              ? `<span class="ev-pill event-visit-proposed" id="planner-unsaved-badge">Cambios sin guardar</span>`
              : ''
          }
        </div>
      </div>

      <div class="calendar-toolbar">
        <button type="button" class="btn btn-outline btn-sm cal-nav-prev" id="btn-shift-month-prev">← Mes anterior</button>
        <div class="calendar-toolbar-center">
          <button type="button" class="btn btn-soft btn-sm" id="btn-shift-month-today">Mes actual</button>
        </div>
        <button type="button" class="btn btn-outline btn-sm cal-nav-next" id="btn-shift-month-next">Mes siguiente →</button>
      </div>

      <div class="planner-step-box">
        <div class="planner-step-header">
          <strong>1. Elige un turno y toca los días del calendario</strong>
          <button type="button" class="btn btn-outline btn-xs" id="btn-toggle-shift-times">
            ${uiState.showDefaultTimes ? 'Ocultar horarios' : 'Ajustar horarios'}
          </button>
        </div>

        <div class="shift-palette" role="radiogroup" aria-label="Paleta rápida de turnos">
          ${PALETTE_BRUSHES.map((b) => {
            const isActive = activeBrush === b.id;
            const timeHint =
              b.id === 'morning' || b.id === 'afternoon' || b.id === 'night'
                ? `${shiftTimes[b.id]?.startTime || SHIFT_TYPES[b.id].defaultStart}–${shiftTimes[b.id]?.endTime || SHIFT_TYPES[b.id].defaultEnd}`
                : '';
            return `
              <button
                type="button"
                class="palette-chip ${b.pillClass} ${isActive ? 'is-active' : ''}"
                data-shift-brush="${b.id}"
                aria-pressed="${isActive ? 'true' : 'false'}"
              >
                ${iconSvg(b.icon, 15)}
                <span>${escapeHtml(b.label)}</span>
                ${timeHint ? `<small>${escapeHtml(timeHint)}</small>` : ''}
              </button>
            `;
          }).join('')}
        </div>

        ${
          activeBrush === 'custom'
            ? `
              <div class="planner-subpanel" id="custom-brush-panel">
                <div class="grid-3">
                  <div class="field">
                    <label class="field-label" for="brush-custom-label">Nombre</label>
                    <input class="field-input" id="brush-custom-label" type="text" value="${escapeHtml(customDraft.label)}" placeholder="Ej. Refuerzo" />
                  </div>
                  <div class="field">
                    <label class="field-label" for="brush-custom-start">Inicio</label>
                    <input class="field-input" id="brush-custom-start" type="time" value="${escapeHtml(customDraft.startTime)}" />
                  </div>
                  <div class="field">
                    <label class="field-label" for="brush-custom-end">Término</label>
                    <input class="field-input" id="brush-custom-end" type="time" value="${escapeHtml(customDraft.endTime)}" />
                  </div>
                </div>
              </div>
            `
            : ''
        }

        ${
          uiState.showDefaultTimes
            ? `
              <div class="planner-subpanel" id="default-times-panel">
                <p class="field-hint" style="margin:0 0 8px;">Horarios que se aplican al tocar Mañana, Tarde o Noche:</p>
                <div class="grid-3">
                  ${['morning', 'afternoon', 'night']
                    .map((key) => {
                      const label = SHIFT_TYPES[key].label;
                      const st = shiftTimes[key] || {
                        startTime: SHIFT_TYPES[key].defaultStart,
                        endTime: SHIFT_TYPES[key].defaultEnd,
                      };
                      return `
                        <div class="field">
                          <label class="field-label">${escapeHtml(label)}</label>
                          <div style="display:flex;gap:6px;align-items:center;">
                            <input class="field-input default-shift-time" data-default-shift="${key}" data-bound="start" type="time" value="${escapeHtml(st.startTime)}" />
                            <span>–</span>
                            <input class="field-input default-shift-time" data-default-shift="${key}" data-bound="end" type="time" value="${escapeHtml(st.endTime)}" />
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `
            : ''
        }
      </div>

      <div class="planner-step-box">
        <strong>2. Toca cada día de ${escapeHtml(monthTitle)}</strong>
        <div class="calendar-weekdays" aria-hidden="true">
          <span>Lun</span><span>Mar</span><span>Mié</span><span>Jue</span><span>Vie</span><span>Sáb</span><span>Dom</span>
        </div>

        <div class="calendar-grid manual-month-grid" role="grid" aria-label="Turnos de ${escapeHtml(monthTitle)}">
          ${cells
            .map((cell) => {
              if (!cell.inMonth) {
                return `<div class="cal-cell outside-month is-placeholder" aria-hidden="true"><span class="cal-day-num">${cell.dayNumber}</span></div>`;
              }
              const entry = monthEntries.get(cell.date) || null;
              const ex = exMap.get(cell.date) || null;
              const isToday = cell.date === todayStr;
              const stClass = entry ? shiftClass(entry.shiftType) : 'is-blank';
              const shortText = entry
                ? entry.shiftType === 'custom'
                  ? entry.customLabel || entry.label || 'Otro'
                  : SHIFT_TYPES[entry.shiftType]?.label || entry.label || 'Turno'
                : '—';
              const timeSub =
                entry && !isOffShiftType(entry.shiftType) && entry.startTime && entry.endTime
                  ? `${entry.startTime}–${entry.endTime}`
                  : '';

              return `
                <button
                  type="button"
                  class="cal-cell manual-day-btn ${stClass} ${isToday ? 'is-today' : ''}"
                  data-manual-day="${escapeHtml(cell.date)}"
                  aria-label="${escapeHtml(`${cell.date}: ${entry ? shortText : 'En blanco'}`)}"
                >
                  ${ex ? `<span class="cal-exception-dot" title="Tiene excepción temporal"></span>` : ''}
                  <span class="cal-day-num">${cell.dayNumber}</span>
                  <span class="cal-shift-short">${escapeHtml(shortText)}</span>
                  ${timeSub ? `<span class="manual-day-time">${escapeHtml(timeSub)}</span>` : ''}
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <button type="button" class="btn btn-primary" style="flex:1;min-width:210px;" id="btn-save-manual-month" ${uiState.busy ? 'disabled' : ''}>
          ${uiState.busy ? 'Guardando…' : `Guardar turnos de ${escapeHtml(monthTitle)}`}
        </button>
        <button type="button" class="btn btn-outline btn-sm" id="btn-clear-manual-month" ${uiState.busy ? 'disabled' : ''}>
          Limpiar mes (dejar en blanco)
        </button>
      </div>

      <details class="manual-quick-6x2" ${uiState.quickOpen ? 'open' : ''}>
        <summary>
          <span><strong>Asistente rápido 6×2</strong> · Rellenar solo ${escapeHtml(monthTitle)}</span>
        </summary>
        <div class="manual-quick-body">
          <p class="field-hint" style="margin:0 0 10px;">
            Rellena automáticamente desde el día indicado hasta el último día de <strong>${escapeHtml(monthTitle)}</strong> respetando 6 días de trabajo + 2 días libres. <strong>Los meses posteriores siguen quedando en blanco.</strong>
          </p>
          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="quick-start-day">Desde el día del mes</label>
              <select class="field-input" id="quick-start-day">
                ${Array.from({ length: daysInMonth }, (_, i) => i + 1)
                  .map((d) => `<option value="${d}" ${quickStartDay === d ? 'selected' : ''}>Día ${d}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="quick-shift-type">Turno de inicio</label>
              <select class="field-input" id="quick-shift-type">
                <option value="morning" ${quickShiftType === 'morning' ? 'selected' : ''}>Mañana</option>
                <option value="afternoon" ${quickShiftType === 'afternoon' ? 'selected' : ''}>Tarde</option>
                <option value="night" ${quickShiftType === 'night' ? 'selected' : ''}>Noche</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="quick-position">Empieza en el bloque 6×2</label>
              <select class="field-input" id="quick-position">
                <option value="1" ${quickPosition === 1 ? 'selected' : ''}>Día 1 de 6 (Trabajo)</option>
                <option value="2" ${quickPosition === 2 ? 'selected' : ''}>Día 2 de 6 (Trabajo)</option>
                <option value="3" ${quickPosition === 3 ? 'selected' : ''}>Día 3 de 6 (Trabajo)</option>
                <option value="4" ${quickPosition === 4 ? 'selected' : ''}>Día 4 de 6 (Trabajo)</option>
                <option value="5" ${quickPosition === 5 ? 'selected' : ''}>Día 5 de 6 (Trabajo)</option>
                <option value="6" ${quickPosition === 6 ? 'selected' : ''}>Día 6 de 6 (Trabajo)</option>
                <option value="7" ${quickPosition === 7 ? 'selected' : ''}>Libre 1 de 2 (Descanso)</option>
                <option value="8" ${quickPosition === 8 ? 'selected' : ''}>Libre 2 de 2 (Descanso)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="quick-rotation">Al completar cada 6×2</label>
              <select class="field-input" id="quick-rotation">
                ${Object.values(ROTATION_MODES)
                  .map(
                    (m) =>
                      `<option value="${m.id}" ${quickRotation === m.id ? 'selected' : ''}>${escapeHtml(m.shortLabel)}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>
          <button type="button" class="btn btn-soft btn-block" id="btn-apply-quick-6x2" style="margin-top:10px;">
            Aplicar 6×2 solo en ${escapeHtml(monthTitle)}
          </button>
        </div>
      </details>
    </article>
  `;
}

export function renderShiftsView(state, uiState = {}) {
  const isMemberNonOwner = Boolean(state.isSharedActive && state.isHouseholdOwner === false);
  if (isMemberNonOwner) {
    return `
      <section class="content-area" data-view="turnos">
        <div class="page-header">
          <span class="page-eyebrow">Modo compartido • Acceso familiar</span>
          <h1 class="page-title">Turnos laborales protegidos</h1>
          <p class="page-lead">
            La administración de los turnos pertenece exclusivamente al propietario. Como miembro autorizado puedes consultar los turnos asignados en el Calendario, responder propuestas de visitas y registrar acuerdos externos.
          </p>
        </div>
        <article class="card">
          <div class="alert-box status-success">
            La coordinación de visitas se gestiona desde la sección <strong>Visitas</strong> (aceptar, rechazar o proponer cambios).
          </div>
          <div class="grid-2">
            <button type="button" class="btn btn-primary btn-block" data-nav="visitas">
              Ir a Visitas
            </button>
            <button type="button" class="btn btn-soft btn-block" data-nav="calendario">
              Ver Calendario
            </button>
          </div>
        </article>
      </section>
    `;
  }

  const cycles = state.shifts?.cycles?.length
    ? state.shifts.cycles
    : state.shifts?.cycle
    ? [state.shifts.cycle]
    : [];
  const cycle = cycles[cycles.length - 1] || null;
  const corrections = state.shifts?.corrections || [];
  const exceptions = state.shifts?.exceptions || [];
  const todayStr = toLocalDateString();

  const summary = cycles.length ? getShiftsSummary(todayStr, cycles, exceptions, corrections) : null;
  const todayInfo =
    summary?.today ||
    computeShiftForDate(todayStr, cycles, buildExceptionsMap(exceptions), buildCorrectionsMap(corrections));
  const nextFree = summary?.nextFree || null;

  const daysLeftText =
    nextFree?.daysRemaining === 0
      ? 'Hoy es tu día libre'
      : nextFree?.daysRemaining === 1
      ? 'Falta 1 día'
      : nextFree && nextFree.daysRemaining > 1
      ? `Faltan ${nextFree.daysRemaining} días`
      : 'Según días asignados';

  return `
    <section class="content-area" data-view="turnos">
      <div class="page-header">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">Mis turnos • Manual mes a mes</span>
            <h1 class="page-title" style="margin-top:6px;">Mis turnos</h1>
          </div>
          <button type="button" class="btn btn-soft btn-sm" data-nav="calendario">
            ${iconSvg('calendar', 18)}
            <span>Ver Calendario</span>
          </button>
        </div>
        <p class="page-lead">
          Designa tus turnos mes a mes tocando los días o usando el asistente 6×2 para el mes. Los meses futuros permanecen en blanco hasta que los asignes.
        </p>
      </div>

      ${renderMonthlyPlanner(state, uiState, todayStr)}

      <article class="card card-hero">
        <div class="card-header">
          <div>
            <span class="shift-metric-label" style="color:rgba(242,238,227,0.82);">Hoy • ${escapeHtml(formatDateShort(todayStr))}</span>
            <h2 class="page-title" style="margin-top:4px;">${
              todayInfo ? escapeHtml(todayInfo.effective.label) : 'Sin turno asignado'
            }</h2>
          </div>
          <span class="shift-badge ${todayInfo ? shiftClass(todayInfo.effective.shiftType) : 'shift-off'}">
            ${todayInfo ? (todayInfo.cycleDay ? `Día ${todayInfo.cycleDay} de 8` : 'Asignado') : 'En blanco'}
          </span>
        </div>

        <p class="card-muted" style="font-size:1.02rem;font-weight:700;">
          ${
            todayInfo
              ? `Horario de hoy: ${escapeHtml(
                  formatTimeRange(
                    todayInfo.effective.startTime,
                    todayInfo.effective.endTime,
                    todayInfo.effective.shiftType
                  )
                )}`
              : 'No hay turno designado para hoy. Puedes asignarlo arriba en el planificador mensual.'
          }
        </p>

        ${
          todayInfo?.hasException
            ? `<span class="exception-tag">Excepción temporal · Base: ${escapeHtml(todayInfo.base.label)}</span>`
            : ''
        }

        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" class="btn btn-hero btn-sm" data-open-correction="${escapeHtml(todayStr)}">
            ${todayInfo ? 'Editar turno de hoy' : 'Asignar turno de hoy'}
          </button>
          ${
            todayInfo
              ? `
                <button type="button" class="btn btn-outline btn-sm" style="color:#FFFFFF;border-color:rgba(255,255,255,0.45);" data-open-exception="${escapeHtml(todayStr)}">
                  ${todayInfo.hasException ? 'Editar / quitar excepción' : '+ Excepción temporal'}
                </button>
              `
              : ''
          }
        </div>
      </article>

      <div class="grid-2">
        <article class="card shift-metric-card">
          <span class="shift-metric-label">Próximo día libre asignado</span>
          <span class="shift-metric-value">${nextFree ? escapeHtml(formatDateShort(nextFree.date)) : '—'}</span>
          <span class="shift-metric-sub">${escapeHtml(daysLeftText)}</span>
        </article>

        <article class="card shift-metric-card">
          <span class="shift-metric-label">Días libres próximos</span>
          <span class="shift-metric-value">${summary?.upcomingFreeDays?.length || 0}</span>
          <span class="shift-metric-sub">Solo en meses ya designados</span>
        </article>
      </div>

      <div class="grid-2">
        <article class="card">
          <div class="card-header">
            <h2 class="card-title">Próximos turnos asignados</h2>
            <button type="button" class="btn btn-soft btn-sm" id="btn-new-exception-picker">
              + Excepción
            </button>
          </div>

          ${
            summary?.upcomingDays?.length
              ? `
                <div class="shift-list">
                  ${summary.upcomingDays
                    .map((day) => {
                      const timeText = formatTimeRange(
                        day.effective.startTime,
                        day.effective.endTime,
                        day.effective.shiftType
                      );
                      return `
                        <div class="shift-row" data-shift-date="${escapeHtml(day.date)}">
                          <div class="shift-row-main">
                            <span class="shift-row-date">
                              ${escapeHtml(formatDateShort(day.date))}
                              ${day.date === todayStr ? ' · Hoy' : ''}
                            </span>
                            <span class="shift-row-time">${escapeHtml(timeText)}</span>
                          </div>

                          <div class="shift-row-actions">
                            ${day.hasException ? `<span class="exception-tag">Excepción</span>` : ''}
                            <span class="shift-badge ${shiftClass(day.effective.shiftType)}">
                              ${escapeHtml(day.effective.label)}
                            </span>
                            <button type="button" class="btn btn-soft btn-sm" data-open-correction="${escapeHtml(day.date)}">
                              Editar
                            </button>
                            <button type="button" class="btn btn-outline btn-sm" data-open-exception="${escapeHtml(day.date)}">
                              ${day.hasException ? 'Ver excepción' : '+ Temporal'}
                            </button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `
              : `<p class="card-muted">No hay turnos asignados en los próximos días. Los meses futuros permanecen en blanco hasta que los designes.</p>`
          }
        </article>

        <article class="card">
          <h2 class="card-title">Próximos días libres</h2>
          <p class="card-muted">
            Representan únicamente descanso laboral; no crean visitas automáticamente.
          </p>
          ${
            summary?.upcomingFreeDays?.length
              ? `
                <div class="shift-list">
                  ${summary.upcomingFreeDays
                    .map(
                      (day) => `
                        <div class="shift-row">
                          <div class="shift-row-main">
                            <span class="shift-row-date">${escapeHtml(formatDateLong(day.date))}</span>
                            <span class="shift-row-time">${day.hasException ? 'Excepción' : 'Día libre asignado'}</span>
                          </div>
                          <span class="shift-badge shift-off">${escapeHtml(day.effective.label)}</span>
                        </div>
                      `
                    )
                    .join('')}
                </div>
              `
              : `<p class="card-muted">Sin días libres designados próximamente.</p>`
          }
        </article>
      </div>

      ${renderExceptionModal(uiState, cycle)}
    </section>
  `;
}
