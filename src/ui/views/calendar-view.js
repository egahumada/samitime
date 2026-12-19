import {
  DEFAULT_CALENDAR_FILTERS,
  formatWeekRangeTitle,
  getCalendarEventsForDates,
  getMonthCalendarData,
  getWeekCalendarData,
} from '../../domain/calendar.js';
import {
  addDays,
  formatDateLong,
  formatDateShort,
  formatMonthTitle,
  formatTimeRange,
  toLocalDateString,
} from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';
import { renderSamiAvatar } from '../components/sami-companion.js';
import { renderExportModal } from './export-modal.js';
import { renderExceptionModal } from './shifts-view.js';

const FILTER_LABELS = [
  { key: 'shifts', label: 'Turnos' },
  { key: 'free', label: 'Días libres' },
  { key: 'visits', label: 'Visitas' },
  { key: 'school', label: 'Colegio' },
  { key: 'soccer', label: 'Fútbol' },
  { key: 'other', label: 'Otros eventos' },
];

function renderLegend(isOpen, hasFullShifts = true, hasAvailabilityOnly = false) {
  return `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div class="card-header">
        <span class="shift-metric-label">Identificación visual</span>
        <button type="button" class="btn btn-outline btn-sm" id="btn-toggle-legend" aria-expanded="${isOpen ? 'true' : 'false'}">
          ${isOpen ? 'Ocultar leyenda' : 'Mostrar leyenda'}
        </button>
      </div>
      ${
        isOpen
          ? `
            <div class="calendar-legend" id="calendar-legend-box" aria-label="Leyenda de colores y eventos">
              ${
                hasFullShifts
                  ? `
                    <span class="ev-pill event-shift-morning">${iconSvg('sun', 14)} Mañana</span>
                    <span class="ev-pill event-shift-afternoon">${iconSvg('sunset', 14)} Tarde</span>
                    <span class="ev-pill event-shift-night">${iconSvg('moon', 14)} Noche</span>
                    <span class="ev-pill event-free">${iconSvg('leaf', 14)} Día libre</span>
                    <span class="correction-tag">● Turno corregido</span>
                    <span class="exception-tag">● Excepción temporal</span>
                  `
                  : hasAvailabilityOnly
                  ? `
                    <span class="ev-pill event-visit-muted">${iconSvg('clock', 14)} Día laboral (autorizado)</span>
                    <span class="ev-pill event-free">${iconSvg('leaf', 14)} Día libre (autorizado)</span>
                  `
                  : ''
              }
              <span class="ev-pill event-visit-proposed">⏳ Visita propuesta</span>
              <span class="ev-pill event-visit-confirmed">✓ Visita confirmada</span>
              <span class="ev-pill event-school">${iconSvg('school', 14)} Colegio</span>
              <span class="ev-pill event-training">${iconSvg('soccer', 14)} Entrenamiento</span>
              <span class="ev-pill event-match">${iconSvg('trophy', 14)} Partido</span>
            </div>
          `
          : ''
      }
    </div>
  `;
}

function renderEventCardButton(ev) {
  return `
    <button
      type="button"
      class="event-card-btn ${ev.colorClass}"
      data-open-event="${escapeHtml(ev.id)}"
    >
      <span class="event-card-left">
        ${iconSvg(ev.icon, 18)}
        <span>
          <span class="event-card-title">${escapeHtml(ev.title)}</span>
          <span class="event-card-sub">${escapeHtml(ev.timeText)}</span>
        </span>
      </span>
      <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
        ${ev.meta?.conflictWarning ? `<span class="exception-tag">Conflicto</span>` : ''}
        ${ev.hasCorrection && !ev.hasException ? `<span class="correction-tag">Corregido</span>` : ''}
        ${ev.hasException ? `<span class="exception-tag">Excepción</span>` : ''}
        <span aria-hidden="true">›</span>
      </span>
    </button>
  `;
}

function renderSelectedDayStructuredSummary(events) {
  const shiftEv = events.find((e) => e.source === 'shifts' || e.source === 'availability') || null;
  const visitEvs = events.filter((e) => e.source === 'visits');
  const activityEvs = events.filter((e) => e.source === 'activities');
  const firstVisit = visitEvs[0] || null;
  const vm = firstVisit?.meta || {};
  const obsList = [
    shiftEv?.meta?.notes ? `Turno: ${shiftEv.meta.notes}` : '',
    ...visitEvs.filter((v) => v.meta?.notes).map((v) => `Visita: ${v.meta.notes}`),
    ...activityEvs.filter((a) => a.meta?.notes).map((a) => `${a.shortLabel}: ${a.meta.notes}`),
  ].filter(Boolean);

  return `
    <div class="info-list" id="calendar-day-structured-ficha">
      <div class="info-row">
        <span class="info-key">Turno del día</span>
        <span class="info-val">
          ${
            shiftEv
              ? `${escapeHtml(shiftEv.title)}${shiftEv.hasException ? ' · Excepción temporal' : shiftEv.hasCorrection ? ' · Programado corregido' : ''}`
              : 'Sin turno asignado (en blanco)'
          }
        </span>
      </div>
      <div class="info-row">
        <span class="info-key">Horario del turno</span>
        <span class="info-val">${shiftEv ? escapeHtml(shiftEv.timeText) : '—'}</span>
      </div>
      ${
        firstVisit
          ? `
            <div class="info-row">
              <span class="info-key">Estado de visita</span>
              <span class="info-val">${escapeHtml(vm.statusLabel || firstVisit.shortLabel)} · ${escapeHtml(firstVisit.timeText)}</span>
            </div>
            <div class="info-row">
              <span class="info-key">Retiro</span>
              <span class="info-val">${escapeHtml(firstVisit.startTime || '—')}${vm.pickupLocation ? ` · ${escapeHtml(vm.pickupLocation)}` : ''}</span>
            </div>
            <div class="info-row">
              <span class="info-key">Entrega</span>
              <span class="info-val">${escapeHtml(firstVisit.endTime || '—')}${vm.dropoffLocation ? ` · ${escapeHtml(vm.dropoffLocation)}` : ''}</span>
            </div>
          `
          : ''
      }
      ${
        activityEvs.length > 0
          ? `
            <div class="info-row">
              <span class="info-key">Actividades</span>
              <span class="info-val">${escapeHtml(activityEvs.map((a) => `${a.title} (${a.timeText})`).join(' · '))}</span>
            </div>
          `
          : ''
      }
      ${
        obsList.length > 0
          ? `
            <div class="info-row">
              <span class="info-key">Observaciones</span>
              <span class="info-val">${escapeHtml(obsList.join(' | '))}</span>
            </div>
          `
          : ''
      }
    </div>
  `;
}

function renderEventDetailModal(event, selectedDate, isOwner = true) {
  if (!event) return '';
  const m = event.meta || {};
  let rowsHtml = '';
  let actionHtml = '';

  if (event.source === 'shifts') {
    if (m.isWorkDay) {
      rowsHtml = `
        <div class="info-row">
          <span class="info-key">Tipo de turno</span>
          <span class="info-val">${escapeHtml(event.title)}</span>
        </div>
        <div class="info-row">
          <span class="info-key">Hora de inicio</span>
          <span class="info-val">${escapeHtml(event.startTime || '—')}</span>
        </div>
        <div class="info-row">
          <span class="info-key">Hora de término</span>
          <span class="info-val">${escapeHtml(event.endTime || '—')}${event.crossesMidnight ? ' (al día siguiente)' : ''}</span>
        </div>
        ${
          m.cycleDay != null
            ? `
              <div class="info-row">
                <span class="info-key">Ciclo 6×2</span>
                <span class="info-val">Día ${m.cycleDay} de 8</span>
              </div>
            `
            : ''
        }
        ${
          event.hasException
            ? `
              <div class="info-row">
                <span class="info-key">Excepción aplicada</span>
                <span class="info-val">${escapeHtml(m.exceptionKindLabel)} (original: ${escapeHtml(m.baseLabel)})</span>
              </div>
            `
            : ''
        }
        ${
          m.notes
            ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(m.notes)}</span></div>`
            : ''
        }
      `;
    } else {
      const nextShift = m.nextWorkShift;
      rowsHtml = `
        <div class="info-row">
          <span class="info-key">Estado</span>
          <span class="info-val">Día libre (disponibilidad laboral; no crea visita)</span>
        </div>
        ${
          m.cycleDay != null
            ? `
              <div class="info-row">
                <span class="info-key">Ciclo 6×2</span>
                <span class="info-val">Día ${m.cycleDay} de 8</span>
              </div>
            `
            : ''
        }
        <div class="info-row">
          <span class="info-key">Próximo turno programado</span>
          <span class="info-val">${
            nextShift
              ? `${escapeHtml(formatDateShort(nextShift.date))} · ${escapeHtml(nextShift.effective.label)} (${escapeHtml(
                  formatTimeRange(nextShift.effective.startTime, nextShift.effective.endTime, nextShift.effective.shiftType)
                )})`
              : 'Sin turno próximo calculado'
          }</span>
        </div>
        ${
          event.hasException
            ? `<div class="info-row"><span class="info-key">Motivo excepción</span><span class="info-val">${escapeHtml(m.exceptionKindLabel)} (original: ${escapeHtml(m.baseLabel)})</span></div>`
            : ''
        }
      `;
    }
    actionHtml = isOwner
      ? `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
        <button type="button" class="btn btn-primary" data-open-correction="${escapeHtml(selectedDate)}">
          Asignar / editar turno
        </button>
        <button type="button" class="btn btn-soft" data-open-exception="${escapeHtml(selectedDate)}">
          ${event.hasException ? 'Editar o quitar excepción' : 'Excepción temporal'}
        </button>
      </div>
    `
      : `
      <div class="alert-box status-success">
        Modo solo lectura · Horario autorizado por el propietario del hogar.
      </div>
    `;
  } else if (event.source === 'visits') {
    rowsHtml = `
      <div class="info-row">
        <span class="info-key">Fecha</span>
        <span class="info-val">${escapeHtml(m.isMultiDay && m.dateRangeLabel ? m.dateRangeLabel : formatDateLong(event.date))}</span>
      </div>
      <div class="info-row">
        <span class="info-key">Horario</span>
        <span class="info-val">${escapeHtml(m.isMultiDay && m.fullTimeWindow ? m.fullTimeWindow : event.timeText)}</span>
      </div>
      <div class="info-row">
        <span class="info-key">Estado</span>
        <span class="info-val">${escapeHtml(m.statusLabel)}</span>
      </div>
      ${
        m.pickupLocation
          ? `<div class="info-row"><span class="info-key">Lugar de retiro</span><span class="info-val">${escapeHtml(m.pickupLocation)}</span></div>`
          : ''
      }
      ${
        m.dropoffLocation
          ? `<div class="info-row"><span class="info-key">Lugar de entrega</span><span class="info-val">${escapeHtml(m.dropoffLocation)}</span></div>`
          : ''
      }
      ${
        m.notes
          ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(m.notes)}</span></div>`
          : ''
      }
    `;
    if (m.visitId) {
      actionHtml = `
        <button type="button" class="btn btn-primary btn-block" data-open-visit-from-cal="${escapeHtml(m.visitId)}">
          Ver detalle e historial en Visitas
        </button>
      `;
    }
  } else if (event.source === 'availability') {
    const isAvail = m.availabilityStatus === 'available';
    rowsHtml = `
      <div class="info-row">
        <span class="info-key">Disponibilidad</span>
        <span class="info-val">${isAvail ? 'Día libre autorizado' : 'Día laboral autorizado (no disponible)'}</span>
      </div>
      <div class="info-row">
        <span class="info-key">Privacidad</span>
        <span class="info-val">Solo lectura (los horarios y notas laborales son privados del propietario)</span>
      </div>
    `;
  } else if (event.filterCategory === 'soccer') {
    rowsHtml = `
      <div class="info-row">
        <span class="info-key">Tipo de actividad</span>
        <span class="info-val">${escapeHtml(m.activityTypeLabel)}</span>
      </div>
      <div class="info-row">
        <span class="info-key">Horario</span>
        <span class="info-val">${escapeHtml(event.timeText)}</span>
      </div>
      ${
        m.location
          ? `<div class="info-row"><span class="info-key">Ubicación</span><span class="info-val">${escapeHtml(m.location)}</span></div>`
          : ''
      }
      ${
        m.teamCategory
          ? `<div class="info-row"><span class="info-key">Equipo / categoría</span><span class="info-val">${escapeHtml(m.teamCategory)}</span></div>`
          : ''
      }
      ${
        m.notes
          ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(m.notes)}</span></div>`
          : ''
      }
    `;
  } else if (event.filterCategory === 'school') {
    rowsHtml = `
      <div class="info-row">
        <span class="info-key">Actividad escolar</span>
        <span class="info-val">${escapeHtml(m.activityTypeLabel)}</span>
      </div>
      <div class="info-row">
        <span class="info-key">Horario</span>
        <span class="info-val">${escapeHtml(event.timeText)}</span>
      </div>
      ${
        m.location
          ? `<div class="info-row"><span class="info-key">Lugar</span><span class="info-val">${escapeHtml(m.location)}</span></div>`
          : ''
      }
      ${
        m.pickupInfo
          ? `<div class="info-row"><span class="info-key">Información del retiro</span><span class="info-val">${escapeHtml(m.pickupInfo)}</span></div>`
          : ''
      }
      ${
        m.notes
          ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(m.notes)}</span></div>`
          : ''
      }
    `;
  } else {
    rowsHtml = `
      <div class="info-row">
        <span class="info-key">Horario</span>
        <span class="info-val">${escapeHtml(event.timeText)}</span>
      </div>
      ${
        m.location
          ? `<div class="info-row"><span class="info-key">Ubicación</span><span class="info-val">${escapeHtml(m.location)}</span></div>`
          : ''
      }
      ${
        m.notes
          ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(m.notes)}</span></div>`
          : ''
      }
    `;
  }

  return `
    <div class="modal-backdrop" id="event-detail-backdrop" role="dialog" aria-modal="true" aria-labelledby="event-detail-title">
      <div class="modal-card">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="ev-pill ${event.colorClass}">${iconSvg(event.icon, 16)} ${escapeHtml(event.shortLabel)}</span>
          </div>
          <button type="button" class="icon-btn" id="btn-close-event-detail" aria-label="Cerrar detalle">✕</button>
        </div>
        <h2 id="event-detail-title" class="card-title">${escapeHtml(event.title)}</h2>
        <p class="card-muted">${escapeHtml(formatDateLong(event.date))}</p>
        ${
          m.conflictWarning
            ? `<div class="alert-box status-warning">${escapeHtml(m.conflictWarning)}</div>`
            : ''
        }
        <div class="info-list">${rowsHtml}</div>
        ${actionHtml}
      </div>
    </div>
  `;
}

function formatCalendarVisitBadgeText(visitEv, count = 1) {
  if (!visitEv) return '';
  const isConfirmed = Boolean(visitEv.meta?.isConfirmed);
  const rawShort = String(visitEv.shortLabel || 'Visita');
  let baseLabel = rawShort;
  if (!isConfirmed) {
    baseLabel =
      visitEv.meta?.status === 'change_requested'
        ? 'Cambio'
        : rawShort === 'Propuesta pendiente'
        ? 'Propuesta'
        : rawShort;
  }
  const prefix = isConfirmed ? '✓ ' : '⏳ ';
  const suffix = count > 1 ? ` (${count})` : '';
  return `${prefix}${baseLabel}${suffix}`;
}

function formatActivityShortTag(ev) {
  if (!ev) return '';
  if (ev.meta?.activityType === 'match') return 'Partido';
  if (ev.meta?.activityType === 'training') return 'Fútbol';
  if (ev.filterCategory === 'school') return 'Colegio';
  return ev.shortLabel || 'Evento';
}

function renderMonthView(year, month, selectedDate, todayStr, sources) {
  const cells = getMonthCalendarData(year, month, sources);

  return `
    <div class="calendar-weekdays" aria-hidden="true">
      <span>Lun</span><span>Mar</span><span>Mié</span><span>Jue</span><span>Vie</span><span>Sáb</span><span>Dom</span>
    </div>

    <div class="calendar-grid" role="grid" aria-label="${escapeHtml(formatMonthTitle(year, month))}">
      ${cells
        .map((cell) => {
          const shiftEv = cell.events.find((e) => e.source === 'shifts' || e.source === 'availability') || null;
          const visitEvs = cell.events.filter((e) => e.source === 'visits');
          const confirmedVisit = visitEvs.find((v) => v.meta?.isConfirmed) || null;
          const primaryVisit = confirmedVisit || visitEvs[0] || null;
          const activityEvs = cell.events.filter((e) => e !== shiftEv && e.source !== 'visits');

          const primaryEv = shiftEv || primaryVisit || activityEvs[0] || null;
          const cellClass = primaryEv ? primaryEv.colorClass : '';
          const visitCellClass = confirmedVisit
            ? 'has-visit-confirmed'
            : primaryVisit
            ? 'has-visit-proposed'
            : '';
          const hasCorrection = Boolean(shiftEv?.hasCorrection);
          const hasException = Boolean(shiftEv?.hasException);
          const isToday = cell.date === todayStr;
          const isSelected = cell.date === selectedDate;
          const shownActivities = shiftEv || primaryVisit ? activityEvs : activityEvs.slice(1);

          return `
            <button
              type="button"
              class="cal-cell ${cellClass} ${visitCellClass} ${cell.inMonth ? '' : 'outside-month'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}"
              data-cal-date="${escapeHtml(cell.date)}"
              aria-label="${escapeHtml(
                `${cell.date}: ${cell.events.map((e) => e.title).join(', ') || 'Sin eventos'}`
              )}"
            >
              ${hasCorrection && !hasException ? `<span class="cal-correction-dot" title="Turno programado corregido"></span>` : ''}
              ${hasException ? `<span class="cal-exception-dot" title="Turno con excepción temporal"></span>` : ''}
              <span class="cal-day-num">${cell.dayNumber}</span>
              ${
                shiftEv
                  ? `<span class="cal-shift-short">${escapeHtml(shiftEv.shortLabel)}</span>`
                  : !primaryVisit && activityEvs[0]
                  ? `<span class="cal-shift-short">${escapeHtml(formatActivityShortTag(activityEvs[0]))}</span>`
                  : !primaryVisit
                  ? `<span class="cal-shift-short cal-shift-empty">—</span>`
                  : ''
              }
              ${
                primaryVisit
                  ? `
                    <span class="cal-visit-pill ${primaryVisit.colorClass}" title="${escapeHtml(primaryVisit.title)}">
                      ${escapeHtml(formatCalendarVisitBadgeText(primaryVisit, visitEvs.length))}
                    </span>
                  `
                  : ''
              }
              ${
                shownActivities.length > 0
                  ? `
                    <span class="cal-cell-activities" aria-label="${escapeHtml(shownActivities.map((a) => a.title).join(', '))}">
                      ${shownActivities
                        .slice(0, 2)
                        .map(
                          (ev) =>
                            `<span class="cal-act-chip ${ev.colorClass}" title="${escapeHtml(ev.title)}">${escapeHtml(formatActivityShortTag(ev))}</span>`
                        )
                        .join('')}
                    </span>
                  `
                  : ''
              }
            </button>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderWeekView(selectedDate, todayStr, sources) {
  const weekDays = getWeekCalendarData(selectedDate, sources);

  return `
    <div class="week-stack" data-calendar-week="true">
      ${weekDays
        .map((day) => {
          const isToday = day.date === todayStr;
          const isSelected = day.date === selectedDate;
          return `
            <article class="week-day-card ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}" data-week-date="${escapeHtml(day.date)}">
              <div class="week-day-header">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  data-cal-date="${escapeHtml(day.date)}"
                  style="min-height:36px;padding:4px 12px;"
                >
                  ${escapeHtml(formatDateShort(day.date))}${isToday ? ' · Hoy' : ''}
                </button>
                <span class="field-hint">${day.events.length} evento${day.events.length === 1 ? '' : 's'}</span>
              </div>

              ${
                day.events.length === 0
                  ? `<p class="field-hint" style="margin:0;">Sin eventos visibles con los filtros actuales.</p>`
                  : `<div class="shift-list">${day.events.map(renderEventCardButton).join('')}</div>`
              }
            </article>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderDayView(selectedDate, todayStr, sources, isOwner = true) {
  const { byDate } = getCalendarEventsForDates([selectedDate], sources);
  const events = byDate.get(selectedDate) || [];
  const laboral = events.filter((e) => e.group === 'laboral');
  const familiar = events.filter((e) => e.group === 'familiar');

  return `
    <div class="week-stack" data-calendar-day="true">
      <div class="card-header">
        <div>
          <span class="shift-metric-label">${selectedDate === todayStr ? 'Hoy' : 'Fecha seleccionada'}</span>
          <h3 class="card-title" style="margin-top:4px;">${escapeHtml(formatDateLong(selectedDate))}</h3>
        </div>
        ${
          isOwner
            ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn btn-soft btn-sm" data-open-correction="${escapeHtml(selectedDate)}">Asignar / editar turno</button>
                <button type="button" class="btn btn-outline btn-sm" data-open-exception="${escapeHtml(selectedDate)}">Excepción</button>
              </div>
            `
            : `<span class="status-pill status-success">Solo lectura</span>`
        }
      </div>

      ${renderSelectedDayStructuredSummary(events)}

      ${
        events.length === 0
          ? `
            <div class="alert-box status-warning">
              No hay eventos registrados para esta fecha con los filtros activos.
            </div>
          `
          : `
            ${
              laboral.length > 0
                ? `
                  <p class="daily-group-label">${isOwner ? 'Laboral (Mis turnos)' : 'Turno autorizado del propietario'}</p>
                  <div class="shift-list">${laboral.map(renderEventCardButton).join('')}</div>
                `
                : ''
            }

            ${
              familiar.length > 0
                ? `
                  <p class="daily-group-label">Visitas y actividades familiares</p>
                  <div class="shift-list">${familiar.map(renderEventCardButton).join('')}</div>
                `
                : `
                  <p class="daily-group-label">Visitas y actividades familiares</p>
                  <p class="field-hint" style="margin:0;">
                    Sin visitas ni actividades escolares o deportivas registradas para esta fecha.
                  </p>
                `
            }
          `
      }
    </div>
  `;
}

export function renderCalendarView(state, calendarUi = {}, exceptionUi = {}, exportUi = {}, samiRuntime = null) {
  const todayStr = toLocalDateString();
  const [tYear, tMonth] = todayStr.split('-').map(Number);

  const viewMode = calendarUi.viewMode || 'month'; // 'month' | 'week' | 'day'
  const year = calendarUi.year || tYear;
  const month = calendarUi.month || tMonth;
  const selectedDate = calendarUi.selectedDate || todayStr;
  const filters = calendarUi.filters || DEFAULT_CALENDAR_FILTERS;
  const legendOpen = calendarUi.legendOpen !== false;

  const isOwner = state.isHouseholdOwner !== false;
  const ownerCycles = state.shifts?.cycles?.length ? state.shifts.cycles : state.shifts?.cycle || null;
  const cycle = isOwner ? ownerCycles : null;
  const corrections = isOwner ? state.shifts?.corrections || [] : [];
  const exceptions = isOwner ? state.shifts?.exceptions || [] : [];
  const visits = state.visits?.items?.length ? state.visits.items : state.calendarSources?.visits || [];
  const activities = state.calendarSources?.activities || [];
  const school = state.activities?.school || state.calendarSources?.school || null;
  const pickups = state.activities?.pickups?.length
    ? state.activities.pickups
    : state.calendarSources?.pickups || [];
  const sportsActivities = state.activities?.sportsActivities?.length
    ? state.activities.sportsActivities
    : state.calendarSources?.sportsActivities || [];
  const activityExceptions = state.activities?.activityExceptions?.length
    ? state.activities.activityExceptions
    : state.calendarSources?.activityExceptions || [];
  const sharedShifts = !isOwner ? state.calendarSources?.sharedShifts || [] : [];
  const availability = !isOwner ? state.calendarSources?.availability || [] : [];
  const hasFullSharedShifts = isOwner || sharedShifts.some((s) => s.shift_type !== 'unavailable');
  const hasAnyShiftVisibility = isOwner || sharedShifts.length > 0 || availability.length > 0;
  const hasAvailabilityOnly = !hasFullSharedShifts && (sharedShifts.length > 0 || availability.length > 0);

  const sources = {
    cycle,
    corrections,
    exceptions,
    visits,
    activities,
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    sharedShifts,
    availability,
    filters,
  };

  const toolbarTitle =
    viewMode === 'month'
      ? formatMonthTitle(year, month)
      : viewMode === 'week'
      ? formatWeekRangeTitle(selectedDate)
      : formatDateLong(selectedDate);

  // Selected day detail panel (shown under Month and Week views)
  const { byDate: selectedMap, allFiltered } = getCalendarEventsForDates([selectedDate], sources);
  const selectedEvents = selectedMap.get(selectedDate) || [];
  const activeEvent =
    calendarUi.activeEventId
      ? allFiltered.find((e) => e.id === calendarUi.activeEventId) ||
        getCalendarEventsForDates([calendarUi.activeEventDate || selectedDate], sources).allFiltered.find(
          (e) => e.id === calendarUi.activeEventId
        ) ||
        null
      : null;

  const samiVisible = samiRuntime ? samiRuntime.visible !== false : true;
  const samiAnimations = samiRuntime ? samiRuntime.animationsEnabled !== false : true;
  const nearDates = [todayStr, addDays(todayStr, 1)];
  const nearResult = samiVisible ? getCalendarEventsForDates(nearDates, { ...sources, filters: DEFAULT_CALENDAR_FILTERS }) : null;
  const nextHighlight = nearResult
    ? nearDates
        .flatMap((d) => nearResult.byDate.get(d) || [])
        .find((ev) => ev.filterCategory === 'soccer' || ev.filterCategory === 'school' || ev.meta?.isConfirmed)
    : null;
  const calSamiState =
    samiRuntime?.overrideState ||
    (nextHighlight?.filterCategory === 'soccer' ? 'futbol' : 'calendario');
  const calSamiBubble = samiRuntime?.bubbleText || '';

  return `
    <section class="content-area" data-view="calendario">
      <div class="page-header">
        <div class="page-header-row">
          <div>
            <span class="page-eyebrow">Calendario general</span>
            <h1 class="page-title" style="margin-top:6px;">Calendario</h1>
          </div>
          <div class="page-header-actions">
            ${
              !isOwner && state.isSharedActive
                ? `<button type="button" class="btn btn-soft btn-sm" id="btn-cal-refresh" title="Sincronizar últimos cambios del propietario">Sincronizar</button>`
                : ''
            }
            <button type="button" class="btn btn-primary btn-sm" id="btn-open-calendar-export">
              ${iconSvg('download', 16)}
              <span>Exportar / Compartir</span>
            </button>
            <button type="button" class="btn btn-soft btn-sm" data-nav="actividades">
              Colegio y Fútbol
            </button>
          </div>
        </div>
        <p class="page-lead">
          ${
            isOwner
              ? 'Visualiza y gestiona tus turnos mes a mes, excepciones, visitas y actividades escolares o de fútbol.'
              : 'Calendario compartido autorizado (solo lectura): visualiza turnos de mañana, tarde, noche, días libres, visitas y actividades de Samuel.'
          }
        </p>
        ${
          samiVisible && nextHighlight
            ? `
              <div class="sami-cal-tip" id="calendar-sami-tip">
                ${renderSamiAvatar({
                  stateKey: calSamiState,
                  alt: 'Sami señalando actividad próxima',
                  size: 'sm',
                  interactive: true,
                  animationsEnabled: samiAnimations,
                  bubbleText: calSamiBubble,
                })}
                <div class="sami-cal-tip-text">
                  <strong>${escapeHtml(nextHighlight.date === todayStr ? 'Hoy' : 'Mañana')} · ${escapeHtml(nextHighlight.title)}</strong>
                  <span>${escapeHtml(nextHighlight.timeText)}</span>
                </div>
              </div>
            `
            : ''
        }
      </div>

      ${
        !cycle && corrections.length === 0 && isOwner
          ? `
            <article class="card card-soft">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Turnos aún sin asignar</h2>
                  <p class="card-muted">Ingresa tus turnos mes a mes en Mis turnos para verlos aquí. Los meses posteriores permanecen en blanco hasta que los designes.</p>
                </div>
                <button type="button" class="btn btn-primary btn-sm" data-nav="turnos">
                  Ir a Mis turnos
                </button>
              </div>
            </article>
          `
          : ''
      }

      <article class="card">
        <div class="cal-mode-tabs" role="tablist" aria-label="Modalidades del calendario">
          <button type="button" class="cal-mode-tab ${viewMode === 'month' ? 'active' : ''}" data-cal-mode="month">Mes</button>
          <button type="button" class="cal-mode-tab ${viewMode === 'week' ? 'active' : ''}" data-cal-mode="week">Semana</button>
          <button type="button" class="cal-mode-tab ${viewMode === 'day' ? 'active' : ''}" data-cal-mode="day">Día</button>
        </div>

        <div class="calendar-toolbar">
          <button type="button" class="btn btn-outline btn-sm cal-nav-prev" id="btn-cal-prev">← Anterior</button>
          <div class="calendar-toolbar-center">
            <h2 class="calendar-month-title">${escapeHtml(toolbarTitle)}</h2>
            <button type="button" class="btn btn-soft btn-sm" id="btn-cal-today">Hoy</button>
          </div>
          <button type="button" class="btn btn-outline btn-sm cal-nav-next" id="btn-cal-next">Siguiente →</button>
        </div>

        <div class="cal-filter-row" aria-label="Filtros por categoría">
          ${FILTER_LABELS.filter((f) => hasAnyShiftVisibility || (f.key !== 'shifts' && f.key !== 'free'))
            .map((f) => {
              const active = filters[f.key] !== false;
              const chipLabel =
                hasAvailabilityOnly && f.key === 'shifts'
                  ? 'Días laborales'
                  : f.label;
              return `
                <button
                  type="button"
                  class="cal-filter-chip ${active ? 'active' : ''}"
                  data-cal-filter="${f.key}"
                  aria-pressed="${active ? 'true' : 'false'}"
                >
                  ${escapeHtml(chipLabel)}
                </button>
              `;
            })
            .join('')}
        </div>

        ${renderLegend(legendOpen, hasFullSharedShifts, hasAvailabilityOnly)}

        ${
          viewMode === 'month'
            ? renderMonthView(year, month, selectedDate, todayStr, sources)
            : viewMode === 'week'
            ? renderWeekView(selectedDate, todayStr, sources)
            : renderDayView(selectedDate, todayStr, sources, isOwner)
        }
      </article>

      ${
        viewMode !== 'day'
          ? `
            <article class="card" id="calendar-day-detail">
              <div class="card-header">
                <div>
                  <span class="shift-metric-label">Ficha del día</span>
                  <h2 class="card-title" style="margin-top:4px;">${escapeHtml(formatDateLong(selectedDate))}</h2>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  ${
                    isOwner
                      ? `
                        <button type="button" class="btn btn-soft btn-sm" data-open-correction="${escapeHtml(selectedDate)}">Asignar / editar turno</button>
                        <button type="button" class="btn btn-outline btn-sm" data-open-exception="${escapeHtml(selectedDate)}">Excepción</button>
                      `
                      : `<span class="status-pill status-success">Solo lectura</span>`
                  }
                </div>
              </div>

              ${renderSelectedDayStructuredSummary(selectedEvents)}

              ${
                selectedEvents.length === 0
                  ? `<p class="card-muted">No hay eventos visibles para esta fecha.</p>`
                  : `<div class="shift-list">${selectedEvents.map(renderEventCardButton).join('')}</div>`
              }

              <p class="field-hint" style="margin:0;">
                Regla: los días libres solo indican disponibilidad laboral y nunca generan visitas automáticamente.
              </p>
            </article>
          `
          : ''
      }

      ${renderEventDetailModal(activeEvent, selectedDate, isOwner)}
      ${isOwner ? renderExceptionModal(exceptionUi, cycle) : ''}
      ${renderExportModal(state, calendarUi, exportUi)}
    </section>
  `;
}
