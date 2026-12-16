import {
  EXCEPTION_KINDS,
  ROTATION_MODES,
  SHIFT_TYPES,
  createDefaultPattern,
  formatDateLong,
  formatDateShort,
  formatTimeRange,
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

  // Correction mode fields (A. Corregir turno programado)
  const corrType = uiState.corrShiftType || existingCorr?.shift_type || 'morning';
  const corrPreset = SHIFT_TYPES[corrType] || SHIFT_TYPES.morning;
  const corrIsOff = isOffShiftType(corrType);
  const corrStart = uiState.corrStartTime ?? existingCorr?.start_time ?? corrPreset.defaultStart;
  const corrEnd = uiState.corrEndTime ?? existingCorr?.end_time ?? corrPreset.defaultEnd;
  const corrCustom = uiState.corrCustomLabel ?? existingCorr?.custom_label ?? '';
  const corrNotes = uiState.corrNotes ?? existingCorr?.notes ?? '';

  // Exception mode fields (B. Excepción temporal)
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
            <span class="page-eyebrow">${editMode === 'correction' ? 'A · Corregir turno programado' : 'B · Excepción temporal'}</span>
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
            Corregir turno programado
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
                Corrige directamente el turno programado para esta fecha (${escapeHtml(dateStr)}) sin crear una excepción y conservando intacto tu ciclo 6×2 y días libres.
              </p>

              <form id="form-shift-correction" class="form-stack">
                <input type="hidden" name="correctionDate" value="${escapeHtml(dateStr)}" />
                <input type="hidden" name="cycleId" value="${escapeHtml(cycle?.id || '')}" />

                <div class="field">
                  <label class="field-label" for="corr-shift-type">Turno programado correcto</label>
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
                      <span class="field-hint">Este día quedará programado como <strong>${escapeHtml(corrPreset.label)}</strong> sin horario laboral.</span>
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
                <span class="field-hint">Esta corrección NO marca el día como excepción ni altera tus visitas confirmadas.</span>

                <div class="field">
                  <label class="field-label" for="corr-notes">Observación (opcional)</label>
                  <input class="field-input" id="corr-notes" name="notes" type="text" value="${escapeHtml(corrNotes)}" placeholder="Ej. Turno real ingresado correctamente" />
                </div>

                <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
                  ${uiState.busy ? 'Guardando…' : 'Guardar corrección programada'}
                </button>

                ${
                  existingCorr
                    ? `
                      <button type="button" id="btn-delete-correction" data-correction-date="${escapeHtml(dateStr)}" class="btn btn-outline btn-block">
                        Restaurar turno original del ciclo 6×2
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
                        Eliminar excepción y volver al turno programado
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

function describePatternDays(pattern = []) {
  if (!Array.isArray(pattern) || pattern.length !== 6) return 'Sin configurar';
  const firstType = pattern[0]?.shiftType || 'morning';
  const isUniform = pattern.every((d) => (d.shiftType || 'morning') === firstType);
  if (isUniform) {
    if (firstType === 'morning') return '6 Mañanas + 2 Libres';
    if (firstType === 'afternoon') return '6 Tardes + 2 Libres';
    if (firstType === 'night') return '6 Noches + 2 Libres';
    if (firstType === 'off') return '6 Libres + 2 Libres';
    if (firstType === 'holiday') return '6 Feriados + 2 Libres';
    return '6 Personalizados + 2 Libres';
  }
  const shortCodes = pattern.map((d) => {
    const t = d.shiftType;
    if (t === 'morning') return 'M';
    if (t === 'afternoon') return 'T';
    if (t === 'night') return 'N';
    if (t === 'holiday') return 'Fer';
    if (t === 'off') return 'L';
    return 'Esp';
  });
  return `Mixto (${shortCodes.join('·')}) + 2 L`;
}

function renderCycleConfigurator(cycleOrCycles, uiState) {
  const cycles = Array.isArray(cycleOrCycles) ? cycleOrCycles : cycleOrCycles ? [cycleOrCycles] : [];
  const editingTarget = uiState.editingCycleId
    ? cycles.find((c) => c.id === uiState.editingCycleId) || cycles[cycles.length - 1] || null
    : cycles[cycles.length - 1] || null;
  const startDate = uiState.draftStartDate || editingTarget?.start_date || toLocalDateString();
  const rotationMode = uiState.draftRotationMode || editingTarget?.rotation_mode || 'forward';
  const pattern =
    uiState.draftPattern ||
    (Array.isArray(editingTarget?.pattern_days) && editingTarget.pattern_days.length === 6
      ? editingTarget.pattern_days
      : createDefaultPattern('morning'));
  const firstType = pattern[0]?.shiftType || 'morning';
  const isUniformPattern = pattern.every((d) => (d.shiftType || 'morning') === firstType);
  const presetValue = isUniformPattern && SHIFT_TYPES[firstType] ? firstType : 'mixed';
  const patternSummary = describePatternDays(pattern);
  const futureOverrides = cycles.filter(
    (c) => c.start_date > startDate && c.id !== uiState.editingCycleId
  );

  return `
    <article class="card" id="cycle-config-card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${cycles.length ? 'Modificar ciclo laboral 6×2' : 'Configurar ciclo laboral 6×2'}</h2>
          <p class="card-muted">
            Elige la fecha desde la cual aplica este ciclo (Día 1 en adelante) y tu rotación 6×2. Los días anteriores del calendario conservan su historial y no se sobrescriben.
          </p>
        </div>
        ${
          cycles.length
            ? `<button type="button" class="btn btn-outline btn-sm" id="btn-cancel-cycle-config">Volver</button>`
            : ''
        }
      </div>

      <form id="form-cycle-config" class="form-stack">
        <div class="grid-2">
          <div class="field">
            <label class="field-label" for="cycle-start-date">Aplicar desde fecha (Día 1)</label>
            <input
              class="field-input"
              id="cycle-start-date"
              name="startDate"
              type="date"
              value="${escapeHtml(startDate)}"
              required
            />
            <span class="field-hint">Solo aplica desde este día en adelante (no modifica días anteriores).</span>
          </div>

          <div class="field">
            <label class="field-label" for="cycle-first-preset">Tipo de jornada 6×2 (6 trabajo + 2 libres)</label>
            <div style="display:flex;gap:8px;">
              <select class="field-input" id="cycle-first-preset">
                ${
                  presetValue === 'mixed'
                    ? `<option value="mixed" selected>Personalizado / mixto (ver detalle abajo)</option>`
                    : ''
                }
                <option value="morning" ${presetValue === 'morning' ? 'selected' : ''}>6 Mañanas + 2 Libres</option>
                <option value="afternoon" ${presetValue === 'afternoon' ? 'selected' : ''}>6 Tardes + 2 Libres</option>
                <option value="night" ${presetValue === 'night' ? 'selected' : ''}>6 Noches + 2 Libres</option>
                <option value="custom" ${presetValue === 'custom' ? 'selected' : ''}>6 Días personalizados (Otro)</option>
              </select>
              <button type="button" class="btn btn-soft btn-sm" id="btn-apply-cycle-preset">Aplicar</button>
            </div>
            <span class="field-hint">Bloque actual: <strong>${escapeHtml(patternSummary)}</strong>. Al elegir una opción se completan automáticamente los 6 días de trabajo iguales más 2 días libres.</span>
          </div>
        </div>

        ${
          futureOverrides.length > 0
            ? `
              <div class="alert-box status-warning" id="cycle-future-override-alert">
                <strong>Hay ${futureOverrides.length} tramo${futureOverrides.length === 1 ? '' : 's'} guardado${futureOverrides.length === 1 ? '' : 's'} después del ${escapeHtml(formatDateShort(startDate))}</strong>
                (desde ${escapeHtml(futureOverrides.map((f) => formatDateShort(f.start_date)).join(', '))}).
                <label class="checkbox-row" style="margin-top:8px;min-height:32px;">
                  <input type="checkbox" id="chk-replace-future-cycles" name="replaceFutureCycles" checked />
                  <span>Reemplazar tramos posteriores a esta fecha para mantener la secuencia 6×2 continua</span>
                </label>
              </div>
            `
            : ''
        }

        <div class="field">
          <label class="field-label" for="cycle-rotation-mode">Rotación cada ciclo 6×2 (días 7 y 8 siempre libres)</label>
          <select class="field-input" id="cycle-rotation-mode" name="rotationMode">
            ${Object.values(ROTATION_MODES)
              .map(
                (m) =>
                  `<option value="${m.id}" ${rotationMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="shift-list">
          ${pattern
            .map((day, idx) => {
              const type = day.shiftType || 'morning';
              const isCustom = type === 'custom';
              const isDayOff = isOffShiftType(type);
              const dayKindTag = type === 'holiday' ? 'Feriado' : isDayOff ? 'Libre' : 'Laboral';
              return `
                <div class="cycle-day-card" data-cycle-day="${idx + 1}">
                  <div class="cycle-day-header">
                    <strong>Día ${idx + 1} (${dayKindTag})</strong>
                    <span class="shift-badge ${shiftClass(type)}">
                      ${escapeHtml(isCustom ? day.label || 'Otro' : SHIFT_TYPES[type]?.label || 'Mañana')}
                    </span>
                  </div>

                  <div class="cycle-day-grid">
                    <div class="field">
                      <label class="field-label" for="day-type-${idx}">Tipo de turno</label>
                      <select class="field-input cycle-day-type" id="day-type-${idx}" name="type_${idx}" data-day-idx="${idx}">
                        ${Object.values(SHIFT_TYPES)
                          .map(
                            (t) => `<option value="${t.id}" ${type === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                          )
                          .join('')}
                      </select>
                    </div>

                    ${
                      isDayOff
                        ? `
                          <div class="field" style="grid-column:span 2;justify-content:center;">
                            <span class="field-hint" style="margin:0;">Sin horario laboral (${escapeHtml(dayKindTag)}).</span>
                          </div>
                        `
                        : `
                          <div class="field">
                            <label class="field-label" for="day-start-${idx}">Inicio</label>
                            <input
                              class="field-input"
                              id="day-start-${idx}"
                              name="start_${idx}"
                              type="time"
                              value="${escapeHtml(day.startTime || '07:00')}"
                              required
                            />
                          </div>

                          <div class="field">
                            <label class="field-label" for="day-end-${idx}">Término</label>
                            <input
                              class="field-input"
                              id="day-end-${idx}"
                              name="end_${idx}"
                              type="time"
                              value="${escapeHtml(day.endTime || '15:00')}"
                              required
                            />
                          </div>
                        `
                    }
                  </div>

                  ${
                    isCustom
                      ? `
                        <div class="field">
                          <label class="field-label" for="day-label-${idx}">Nombre personalizado</label>
                          <input
                            class="field-input"
                            id="day-label-${idx}"
                            name="label_${idx}"
                            type="text"
                            value="${escapeHtml(day.label || '')}"
                            placeholder="Ej. Turno intermedio"
                            required
                          />
                        </div>
                      `
                      : ''
                  }
                </div>
              `;
            })
            .join('')}

          ${
            pattern.some((d) => isOffShiftType(d.shiftType))
              ? `
                <div class="alert-box status-warning">
                  Tienes días marcados como <strong>Libre o Feriado</strong> dentro de los Días 1–6, por lo que trabajarás menos de 6 días en este bloque. Si buscas una jornada <strong>6×2 completa (6 de trabajo + 2 libres)</strong>, selecciona arriba <em>6 Mañanas</em>, <em>6 Tardes</em> o <em>6 Noches + 2 Libres</em> y aplica días libres/feriados puntuales desde el Calendario.
                </div>
              `
              : ''
          }

          <div class="shift-row">
            <div class="shift-row-main">
              <span class="shift-row-date">Días 7 y 8 del ciclo</span>
              <span class="shift-row-time">Descanso consecutivo automático (—)</span>
            </div>
            <span class="shift-badge shift-off">Libre × 2 días</span>
          </div>
        </div>

        <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
          ${uiState.busy ? 'Guardando ciclo…' : 'Guardar configuración 6×2'}
        </button>
      </form>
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
            La administración del ciclo 6×2 y sus ajustes pertenece exclusivamente al propietario. Como miembro autorizado puedes consultar todos los turnos y horarios en el Calendario, responder propuestas de visitas y registrar acuerdos externos.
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

  if (!cycles.length || uiState.editingCycle) {
    return `
      <section class="content-area" data-view="turnos">
        <div class="page-header">
          <span class="page-eyebrow">Mis turnos • Sistema 6×2 rotativo</span>
          <h1 class="page-title">Mis turnos</h1>
          <p class="page-lead">
            Configura tu bloque de 6 días laborales y 2 libres rotativos desde la fecha elegida en adelante.
          </p>
        </div>

        ${renderCycleConfigurator(cycles, uiState)}
      </section>
    `;
  }

  const summary = getShiftsSummary(todayStr, cycles, exceptions, corrections);
  const todayInfo = summary?.today || null;
  const nextFree = summary?.nextFree || null;

  const daysLeftText =
    nextFree?.daysRemaining === 0
      ? 'Hoy es tu día libre'
      : nextFree?.daysRemaining === 1
      ? 'Falta 1 día'
      : nextFree && nextFree.daysRemaining > 1
      ? `Faltan ${nextFree.daysRemaining} días`
      : '—';

  return `
    <section class="content-area" data-view="turnos">
      <div class="page-header">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">Mis turnos • Sistema 6×2 rotativo</span>
            <h1 class="page-title" style="margin-top:6px;">Mis turnos</h1>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-soft btn-sm" id="btn-edit-cycle">
              ${iconSvg('settings', 18)}
              <span>Configurar / cambiar desde fecha</span>
            </button>
          </div>
        </div>
      </div>

      <article class="card card-hero">
        <div class="card-header">
          <div>
            <span class="shift-metric-label" style="color:rgba(242,238,227,0.82);">Turno de hoy • ${escapeHtml(formatDateShort(todayStr))}</span>
            <h2 class="page-title" style="margin-top:4px;">${
              todayInfo
                ? escapeHtml(todayInfo.effective.label)
                : `Inicia el ${escapeHtml(formatDateShort(summary.futureCycleStart))}`
            }</h2>
          </div>
          <span class="shift-badge ${todayInfo ? shiftClass(todayInfo.effective.shiftType) : 'shift-off'}">
            ${todayInfo ? `Día ${todayInfo.cycleDay} de 8` : 'Pendiente de inicio'}
          </span>
        </div>

        <p class="card-muted" style="font-size:1.05rem;font-weight:700;">
          ${
            todayInfo
              ? `Horario de hoy: ${escapeHtml(
                  formatTimeRange(
                    todayInfo.effective.startTime,
                    todayInfo.effective.endTime,
                    todayInfo.effective.shiftType
                  )
                )}`
              : `Tu ciclo comienza desde el ${escapeHtml(formatDateLong(summary.futureCycleStart))} en adelante.`
          }
        </p>

        ${
          todayInfo?.hasException
            ? `<span class="exception-tag">Excepción temporal · Programado: ${escapeHtml(todayInfo.base.label)}</span>`
            : todayInfo?.hasCorrection
            ? `<span class="correction-tag">Turno programado corregido</span>`
            : ''
        }

        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          ${
            todayInfo
              ? `
                <button type="button" class="btn btn-hero btn-sm" data-open-correction="${escapeHtml(todayStr)}">
                  Corregir turno de hoy
                </button>
                <button type="button" class="btn btn-outline btn-sm" style="color:#FFFFFF;border-color:rgba(255,255,255,0.45);" data-open-exception="${escapeHtml(todayStr)}">
                  ${todayInfo.hasException ? 'Editar / quitar excepción' : '+ Excepción temporal'}
                </button>
              `
              : ''
          }
          <button type="button" class="btn btn-outline btn-sm" style="color:#FFFFFF;border-color:rgba(255,255,255,0.45);" data-nav="calendario">
            Ver en Calendario
          </button>
        </div>
      </article>

      <div class="grid-3">
        <article class="card shift-metric-card">
          <span class="shift-metric-label">Próximo día libre</span>
          <span class="shift-metric-value">${nextFree ? escapeHtml(formatDateShort(nextFree.date)) : '—'}</span>
          <span class="shift-metric-sub">${escapeHtml(daysLeftText)}</span>
        </article>

        <article class="card shift-metric-card">
          <span class="shift-metric-label">Días para descanso</span>
          <span class="shift-metric-value">${nextFree ? `${nextFree.daysRemaining} día${nextFree.daysRemaining === 1 ? '' : 's'}` : '—'}</span>
          <span class="shift-metric-sub">Solo disponibilidad laboral</span>
        </article>

        <article class="card shift-metric-card">
          <span class="shift-metric-label">Próximo ciclo (Día 1)</span>
          <span class="shift-metric-value">${summary?.nextCycleDate ? escapeHtml(formatDateShort(summary.nextCycleDate)) : '—'}</span>
          <span class="shift-metric-sub">${
            cycle
              ? `Vigente desde ${escapeHtml(formatDateShort(cycle.start_date))} · ${escapeHtml(
                  ROTATION_MODES[cycle.rotation_mode || 'none']?.shortLabel || 'Fijo'
                )}`
              : ''
          }</span>
        </article>
      </div>

      ${
        cycles.length > 0
          ? `
            <article class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Tramos programados (vigentes desde fecha en adelante)</h2>
                  <p class="card-muted">Cada cambio aplica desde su fecha de inicio en adelante sin alterar los días anteriores.</p>
                </div>
                <button type="button" class="btn btn-soft btn-sm" id="btn-new-cycle-tramo">+ Nuevo tramo desde fecha</button>
              </div>
              <div class="shift-list">
                ${cycles
                  .map((c) => {
                    const summaryLabel = describePatternDays(c.pattern_days || []);
                    const rotLabel = ROTATION_MODES[c.rotation_mode || 'none']?.shortLabel || 'Fijo';
                    return `
                      <div class="shift-row">
                        <div class="shift-row-main">
                          <span class="shift-row-date">Desde ${escapeHtml(formatDateLong(c.start_date))}</span>
                          <span class="shift-row-time">${escapeHtml(summaryLabel)} · ${escapeHtml(rotLabel)}</span>
                        </div>
                        <div class="shift-row-actions">
                          <button type="button" class="btn btn-soft btn-sm" data-edit-cycle-id="${escapeHtml(c.id)}">Editar</button>
                          ${
                            cycles.length > 1
                              ? `<button type="button" class="btn btn-outline btn-sm" data-delete-cycle-id="${escapeHtml(c.id)}">Eliminar</button>`
                              : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </article>
          `
          : ''
      }

      <div class="grid-2">
        <article class="card">
          <div class="card-header">
            <h2 class="card-title">Próximos turnos (14 días)</h2>
            <button type="button" class="btn btn-soft btn-sm" id="btn-new-exception-picker">
              + Excepción
            </button>
          </div>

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
                      <span class="shift-row-time">
                        Ciclo ${day.cycleDay}/8 · ${escapeHtml(timeText)}
                      </span>
                    </div>

                    <div class="shift-row-actions">
                      ${day.hasCorrection ? `<span class="correction-tag">Corregido</span>` : ''}
                      ${day.hasException ? `<span class="exception-tag">Excepción</span>` : ''}
                      <span class="shift-badge ${shiftClass(day.effective.shiftType)}">
                        ${escapeHtml(day.effective.label)}
                      </span>
                      <button type="button" class="btn btn-soft btn-sm" data-open-correction="${escapeHtml(day.date)}">
                        Corregir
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
        </article>

        <article class="card">
          <h2 class="card-title">Próximos días libres</h2>
          <p class="card-muted">
            Representan únicamente descanso laboral; no crean visitas automáticamente.
          </p>
          <div class="shift-list">
            ${summary.upcomingFreeDays
              .map(
                (day) => `
                  <div class="shift-row">
                    <div class="shift-row-main">
                      <span class="shift-row-date">${escapeHtml(formatDateLong(day.date))}</span>
                      <span class="shift-row-time">Día ${day.cycleDay} de 8${day.hasException ? ' · Excepción' : ''}</span>
                    </div>
                    <span class="shift-badge shift-off">${escapeHtml(day.effective.label)}</span>
                  </div>
                `
              )
              .join('')}
          </div>
        </article>
      </div>

      ${renderExceptionModal(uiState, cycle)}
    </section>
  `;
}
