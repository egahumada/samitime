import {
  buildExceptionsMap,
  computeShiftForDate,
  formatDateLong,
  formatMonthTitle,
  formatTimeRange,
  getMonthGrid,
  toLocalDateString,
} from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';
import { renderExceptionModal } from './shifts-view.js';

function shiftClass(shiftType) {
  if (shiftType === 'morning') return 'shift-morning';
  if (shiftType === 'afternoon') return 'shift-afternoon';
  if (shiftType === 'night') return 'shift-night';
  if (shiftType === 'off') return 'shift-off';
  return 'shift-custom';
}

export function renderCalendarView(state, calendarUi = {}, exceptionUi = {}) {
  const todayStr = toLocalDateString();
  const [tYear, tMonth] = todayStr.split('-').map(Number);

  const year = calendarUi.year || tYear;
  const month = calendarUi.month || tMonth;
  const selectedDate = calendarUi.selectedDate || todayStr;

  const cycle = state.shifts?.cycle || null;
  const exceptions = state.shifts?.exceptions || [];
  const exMap = buildExceptionsMap(exceptions);

  const cells = getMonthGrid(year, month);
  const selectedInfo = cycle ? computeShiftForDate(selectedDate, cycle, exMap) : null;

  return `
    <section class="content-area" data-view="calendario">
      <div class="page-header">
        <span class="page-eyebrow">Calendario • Turnos 6×2</span>
        <h1 class="page-title">Calendario</h1>
        <p class="page-lead">
          Visualiza tus turnos laborales y días libres por mes. Puedes navegar a meses anteriores o futuros sin alterar tu ciclo.
        </p>
      </div>

      ${
        !cycle
          ? `
            <article class="card empty-state-card">
              <div class="empty-state-icon">${iconSvg('calendar', 30)}</div>
              <h2 class="empty-state-title">Configura tu ciclo para ver tus turnos en el calendario</h2>
              <p class="empty-state-desc">
                Una vez configurado tu ciclo 6×2 en Mis turnos, cada día aparecerá automáticamente con su color y horario.
              </p>
              <button type="button" class="btn btn-primary" data-nav="turnos">
                Configurar Mis turnos 6×2
              </button>
            </article>
          `
          : `
            <article class="card">
              <div class="calendar-toolbar">
                <button type="button" class="btn btn-outline btn-sm" id="btn-cal-prev">← Anterior</button>
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                  <h2 class="calendar-month-title">${escapeHtml(formatMonthTitle(year, month))}</h2>
                  <button type="button" class="btn btn-soft btn-sm" id="btn-cal-today">Hoy</button>
                </div>
                <button type="button" class="btn btn-outline btn-sm" id="btn-cal-next">Siguiente →</button>
              </div>

              <div class="calendar-legend" aria-label="Leyenda de colores">
                <span class="shift-badge shift-morning">Mañana</span>
                <span class="shift-badge shift-afternoon">Tarde</span>
                <span class="shift-badge shift-night">Noche</span>
                <span class="shift-badge shift-off">Libre</span>
                <span class="exception-tag">● Excepción</span>
              </div>

              <div class="calendar-weekdays" aria-hidden="true">
                <span>Lun</span>
                <span>Mar</span>
                <span>Mié</span>
                <span>Jue</span>
                <span>Vie</span>
                <span>Sáb</span>
                <span>Dom</span>
              </div>

              <div class="calendar-grid" role="grid" aria-label="${escapeHtml(formatMonthTitle(year, month))}">
                ${cells
                  .map((cell) => {
                    const info = computeShiftForDate(cell.date, cycle, exMap);
                    const cls = shiftClass(info.effective.shiftType);
                    const isToday = cell.date === todayStr;
                    const isSelected = cell.date === selectedDate;
                    return `
                      <button
                        type="button"
                        class="cal-cell ${cls} ${cell.inMonth ? '' : 'outside-month'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}"
                        data-cal-date="${escapeHtml(cell.date)}"
                        aria-label="${escapeHtml(`${cell.date}: ${info.effective.label}`)}"
                      >
                        ${info.hasException ? `<span class="cal-exception-dot" title="Día con excepción"></span>` : ''}
                        <span class="cal-day-num">${cell.dayNumber}</span>
                        <span class="cal-shift-short">${escapeHtml(info.effective.label)}</span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </article>

            ${
              selectedInfo
                ? `
                  <article class="card" id="calendar-day-detail">
                    <div class="card-header">
                      <div>
                        <span class="shift-metric-label">Detalle del día seleccionado</span>
                        <h2 class="card-title" style="margin-top:4px;">${escapeHtml(formatDateLong(selectedDate))}</h2>
                      </div>
                      <span class="shift-badge ${shiftClass(selectedInfo.effective.shiftType)}">
                        ${escapeHtml(selectedInfo.effective.label)}
                      </span>
                    </div>

                    <div class="info-list">
                      <div class="info-row">
                        <span class="info-key">Horario</span>
                        <span class="info-val">${escapeHtml(
                          formatTimeRange(
                            selectedInfo.effective.startTime,
                            selectedInfo.effective.endTime,
                            selectedInfo.effective.shiftType
                          )
                        )}</span>
                      </div>
                      <div class="info-row">
                        <span class="info-key">Posición en ciclo 6×2</span>
                        <span class="info-val">Día ${selectedInfo.cycleDay} de 8</span>
                      </div>
                      ${
                        selectedInfo.hasException
                          ? `
                            <div class="info-row">
                              <span class="info-key">Excepción aplicada</span>
                              <span class="info-val">
                                ${escapeHtml(selectedInfo.effective.exceptionKindLabel)} (original: ${escapeHtml(selectedInfo.base.label)})
                              </span>
                            </div>
                          `
                          : ''
                      }
                    </div>

                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-primary btn-sm" data-open-exception="${escapeHtml(selectedDate)}">
                        ${selectedInfo.hasException ? 'Editar / quitar excepción' : 'Modificar este día'}
                      </button>
                      <button type="button" class="btn btn-soft btn-sm" data-nav="turnos">
                        Ir a Mis turnos
                      </button>
                    </div>

                    <p class="field-hint">
                      Nota: Los días libres muestran disponibilidad laboral únicamente y no generan visitas automáticamente.
                    </p>
                  </article>
                `
                : ''
            }
          `
      }

      ${renderExceptionModal(exceptionUi, cycle)}
    </section>
  `;
}
