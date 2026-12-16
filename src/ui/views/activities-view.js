import {
  PICKUP_BY_OPTIONS,
  SCHOOL_ACTIVITY_TYPE_IDS,
  SCHOOL_ACTIVITY_TYPES,
  SPORT_RECREATION_TYPES,
  SPORTS_TYPES,
  WEEKDAYS,
  createEmptyWeeklySchedule,
  getUpcomingActivityPreview,
  splitPickupBy,
} from '../../domain/activities.js';
import { formatDateLong, formatDateShort, toLocalDateString } from '../../domain/shifts.js';
import { VISIT_STATUS_META, formatVisitTimeWindow } from '../../domain/visits.js';
import { escapeHtml, iconSvg } from '../icons.js';

function renderSchoolModal(school, uiState) {
  if (!uiState?.schoolModalOpen) return '';
  const schedule =
    Array.isArray(school?.weekly_schedule) && school.weekly_schedule.length === 7
      ? school.weekly_schedule
      : createEmptyWeeklySchedule();

  return `
    <div class="modal-backdrop" id="school-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="school-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <h2 id="school-modal-title" class="card-title">Configurar colegio</h2>
          <button type="button" class="icon-btn" id="btn-close-school-modal" aria-label="Cerrar">✕</button>
        </div>

        <form id="form-school-config" class="form-stack">
          <div class="field">
            <label class="field-label" for="school-name">Nombre del colegio</label>
            <input class="field-input" id="school-name" name="name" type="text" value="${escapeHtml(school?.name || '')}" placeholder="Ej. Colegio San José" required />
          </div>
          <div class="field">
            <label class="field-label" for="school-address">Dirección</label>
            <input class="field-input" id="school-address" name="address" type="text" value="${escapeHtml(school?.address || '')}" placeholder="Ej. Av. Los Robles 450" />
          </div>
          <div class="field">
            <label class="field-label" for="school-notes">Observaciones</label>
            <input class="field-input" id="school-notes" name="notes" type="text" value="${escapeHtml(school?.notes || '')}" placeholder="Ej. Acceso por portón norte" />
          </div>

          <div class="shift-list">
            <span class="field-label">Días de clases y horarios</span>
            ${schedule
              .map(
                (day) => `
                  <div class="cycle-day-card">
                    <label class="checkbox-row" style="min-height:32px;">
                      <input type="checkbox" name="day_enabled_${day.weekday}" ${day.enabled ? 'checked' : ''} />
                      <strong>${escapeHtml(day.label)}</strong>
                    </label>
                    <div class="grid-2">
                      <div class="field">
                        <label class="field-label" for="school-entry-${day.weekday}">Entrada</label>
                        <input class="field-input" id="school-entry-${day.weekday}" name="day_entry_${day.weekday}" type="time" value="${escapeHtml(day.entryTime || '08:00')}" />
                      </div>
                      <div class="field">
                        <label class="field-label" for="school-exit-${day.weekday}">Salida</label>
                        <input class="field-input" id="school-exit-${day.weekday}" name="day_exit_${day.weekday}" type="time" value="${escapeHtml(day.exitTime || '15:30')}" />
                      </div>
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>

          <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
            ${uiState.busy ? 'Guardando…' : 'Guardar configuración del colegio'}
          </button>
        </form>
      </div>
    </div>
  `;
}

function renderPickupModal(state, uiState) {
  if (!uiState?.pickupModalOpen) return '';
  const draft = uiState.pickupDraft || {};
  const school = state.activities?.school || null;
  const visits = (state.visits?.items || []).filter(
    (v) => v.status !== 'rejected' && v.status !== 'cancelled'
  );
  const by = splitPickupBy(draft.pickup_by || 'Papá');
  const todayStr = toLocalDateString();

  return `
    <div class="modal-backdrop" id="pickup-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="pickup-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <h2 id="pickup-modal-title" class="card-title">${draft.id ? 'Modificar retiro del colegio' : 'Registrar retiro del colegio'}</h2>
          <button type="button" class="icon-btn" id="btn-close-pickup-modal" aria-label="Cerrar">✕</button>
        </div>

        <p class="card-muted">
          Registrar un retiro no confirma ni crea una visita automáticamente. Si corresponde a una visita, puedes asociarla abajo.
        </p>

        <form id="form-school-pickup" class="form-stack">
          <input type="hidden" name="id" value="${escapeHtml(draft.id || '')}" />

          <label class="checkbox-row">
            <input type="checkbox" id="pickup-is-recurring" name="isRecurring" ${draft.is_recurring ? 'checked' : ''} />
            <span>Configurar como retiro recurrente semanal</span>
          </label>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="pickup-date">Fecha (o inicio si es recurrente)</label>
              <input class="field-input" id="pickup-date" name="pickupDate" type="date" value="${escapeHtml(draft.pickup_date || todayStr)}" required />
            </div>
            <div class="field">
              <label class="field-label" for="pickup-time">Hora de retiro</label>
              <input class="field-input" id="pickup-time" name="pickupTime" type="time" value="${escapeHtml(draft.pickup_time || '15:30')}" required />
            </div>
          </div>

          <div class="field ${draft.is_recurring ? '' : 'sr-only'}" id="pickup-weekday-wrap">
            <label class="field-label" for="pickup-weekday">Día semanal de retiro</label>
            <select class="field-input" id="pickup-weekday" name="recurrenceWeekday">
              ${WEEKDAYS.map(
                (w) => `<option value="${w.weekday}" ${Number(draft.recurrence_weekday || 5) === w.weekday ? 'selected' : ''}>${escapeHtml(w.label)}</option>`
              ).join('')}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="pickup-by-preset">Quién retira a Samuel</label>
            <select class="field-input" id="pickup-by-preset" name="pickupByPreset">
              ${PICKUP_BY_OPTIONS.map(
                (p) => `<option value="${escapeHtml(p)}" ${by.preset === p ? 'selected' : ''}>${escapeHtml(p)}</option>`
              ).join('')}
            </select>
            <input
              class="field-input ${by.preset === 'Otra persona' ? '' : 'sr-only'}"
              id="pickup-by-custom"
              name="pickupByCustom"
              type="text"
              value="${escapeHtml(by.custom)}"
              placeholder="Nombre de quien retira"
            />
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="pickup-place">Lugar de retiro</label>
              <input class="field-input" id="pickup-place" name="pickupPlace" type="text" value="${escapeHtml(draft.pickup_place || school?.name || 'Colegio')}" required />
            </div>
            <div class="field">
              <label class="field-label" for="pickup-destination">Destino posterior</label>
              <input class="field-input" id="pickup-destination" name="destination" type="text" value="${escapeHtml(draft.destination || '')}" placeholder="Ej. Casa del papá / Cancha" />
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="pickup-linked-visit">Asociar a una visita existente (opcional)</label>
            <select class="field-input" id="pickup-linked-visit" name="linkedVisitId">
              <option value="">Sin visita asociada (pendiente de coordinación)</option>
              ${visits
                .map((v) => {
                  const st = VISIT_STATUS_META[v.status]?.label || v.status;
                  return `<option value="${escapeHtml(v.id)}" ${draft.linked_visit_id === v.id ? 'selected' : ''}>${escapeHtml(formatDateShort(v.visit_date))} · ${escapeHtml(formatVisitTimeWindow(v.start_time, v.end_time))} (${escapeHtml(st)})</option>`;
                })
                .join('')}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="pickup-notes">Observaciones</label>
            <input class="field-input" id="pickup-notes" name="notes" type="text" value="${escapeHtml(draft.notes || '')}" placeholder="Ej. Autorizado en inspectoría" />
          </div>

          <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
            ${uiState.busy ? 'Guardando…' : 'Guardar retiro'}
          </button>
        </form>
      </div>
    </div>
  `;
}

function renderSportsModal(uiState) {
  if (!uiState?.sportModalOpen) return '';
  const draft = uiState.sportDraft || {};
  const todayStr = toLocalDateString();
  const type = draft.activity_type || 'training';
  const modalScope = uiState.sportModalScope || (SCHOOL_ACTIVITY_TYPE_IDS.has(type) ? 'school' : 'sport');
  const isSchoolKind = modalScope === 'school';
  const typeOptions = isSchoolKind
    ? Object.values(SCHOOL_ACTIVITY_TYPES)
    : Object.values(SPORT_RECREATION_TYPES);

  return `
    <div class="modal-backdrop" id="sport-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sport-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <h2 id="sport-modal-title" class="card-title">${
            draft.id
              ? isSchoolKind
                ? 'Modificar actividad escolar'
                : 'Modificar deporte o recreación'
              : isSchoolKind
              ? 'Nueva actividad escolar'
              : 'Deporte o actividad recreativa'
          }</h2>
          <button type="button" class="icon-btn" id="btn-close-sport-modal" aria-label="Cerrar">✕</button>
        </div>

        <p class="card-muted" style="margin:0;">
          ${
            isSchoolKind
              ? 'Registra trabajos (ej. artes, maquetas), lectura de libros, estudio o reuniones de apoderados con comentarios y sugerencias.'
              : 'Registra entrenamientos de fútbol u otro deporte, partidos o actividades recreativas.'
          }
        </p>

        <form id="form-sport-activity" class="form-stack">
          <input type="hidden" name="id" value="${escapeHtml(draft.id || '')}" />

          <div class="field">
            <label class="field-label" for="sport-type">${isSchoolKind ? 'Tipo de actividad escolar' : 'Tipo de actividad deportiva o recreativa'}</label>
            <select class="field-input" id="sport-type" name="activityType">
              ${typeOptions
                .map(
                  (t) => `<option value="${t.id}" ${type === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="sport-title">Título</label>
            <input class="field-input" id="sport-title" name="title" type="text" value="${escapeHtml(draft.title || '')}" placeholder="${
              isSchoolKind
                ? 'Ej. Trabajo de Artes / Leer libro / Reunión de apoderados'
                : 'Ej. Entrenamiento escuela de fútbol / Partido / Paseo deportivo'
            }" required />
          </div>

          <label class="checkbox-row">
            <input type="checkbox" id="sport-is-recurring" name="isRecurring" ${draft.is_recurring ? 'checked' : ''} />
            <span>${isSchoolKind ? 'Se repite todas las semanas (ej. taller o estudio fijo)' : 'Entrenamiento o actividad recurrente semanal'}</span>
          </label>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="sport-date">${draft.id && draft.is_recurring ? 'Vigente desde' : isSchoolKind ? 'Fecha / entrega' : 'Fecha (o inicio si es recurrente)'}</label>
              <input class="field-input" id="sport-date" name="activityDate" type="date" value="${escapeHtml(draft.id && draft.is_recurring ? todayStr : draft.activity_date || todayStr)}" required />
            </div>
            <div class="field ${draft.is_recurring ? '' : 'sr-only'}" id="sport-weekday-wrap">
              <label class="field-label" for="sport-weekday">Día semanal</label>
              <select class="field-input" id="sport-weekday" name="recurrenceWeekday">
                ${WEEKDAYS.map(
                  (w) => `<option value="${w.weekday}" ${Number(draft.recurrence_weekday || 5) === w.weekday ? 'selected' : ''}>${escapeHtml(w.label)}</option>`
                ).join('')}
              </select>
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="sport-start">Hora inicio</label>
              <input class="field-input" id="sport-start" name="startTime" type="time" value="${escapeHtml(draft.start_time || (isSchoolKind ? '16:00' : '17:30'))}" required />
            </div>
            <div class="field">
              <label class="field-label" for="sport-end">Hora término</label>
              <input class="field-input" id="sport-end" name="endTime" type="time" value="${escapeHtml(draft.end_time || (isSchoolKind ? '17:00' : '19:00'))}" required />
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="sport-location">${isSchoolKind ? 'Lugar o sala (opcional)' : 'Cancha / Ubicación'}</label>
              <input class="field-input" id="sport-location" name="location" type="text" value="${escapeHtml(draft.location || '')}" placeholder="${
                isSchoolKind ? 'Ej. En casa / Colegio / Videollamada' : 'Ej. Cancha Municipal / Parque'
              }" />
            </div>
            <div class="field">
              <label class="field-label" for="sport-team">${isSchoolKind ? 'Asignatura o curso (opcional)' : 'Deporte, equipo o categoría (opcional)'}</label>
              <input class="field-input" id="sport-team" name="teamCategory" type="text" value="${escapeHtml(draft.team_category || '')}" placeholder="${
                isSchoolKind ? 'Ej. Artes / Lenguaje / 4° Básico' : 'Ej. Fútbol Sub-10 / Recreación'
              }" />
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="sport-notes">${isSchoolKind ? 'Comentarios y sugerencias' : 'Observaciones o implementos'}</label>
            <textarea class="field-input" id="sport-notes" name="notes" rows="${isSchoolKind ? 3 : 2}" placeholder="${
              isSchoolKind
                ? 'Ej. Traer cartulina y témpera, Sami debe leer páginas 12 a 25 del libro, reforzar repaso...'
                : 'Ej. Llevar canilleras, hidratación o bloqueador'
            }">${escapeHtml(draft.notes || '')}</textarea>
          </div>

          <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
            ${uiState.busy ? 'Guardando…' : isSchoolKind ? 'Guardar actividad escolar' : 'Guardar actividad deportiva / recreativa'}
          </button>
        </form>
      </div>
    </div>
  `;
}

function renderActivityExceptionModal(uiState) {
  const ctx = uiState?.exceptionContext;
  if (!ctx) return '';
  const todayStr = toLocalDateString();

  return `
    <div class="modal-backdrop" id="act-exception-backdrop" role="dialog" aria-modal="true" aria-labelledby="act-ex-title">
      <div class="modal-card">
        <div class="card-header">
          <h2 id="act-ex-title" class="card-title">Excepción puntual · ${escapeHtml(ctx.label || '')}</h2>
          <button type="button" class="icon-btn" id="btn-close-act-ex" aria-label="Cerrar">✕</button>
        </div>
        <p class="card-muted">
          Aplica únicamente a la fecha elegida sin modificar el resto de las semanas ni el historial pasado.
        </p>
        <form id="form-activity-exception" class="form-stack">
          <input type="hidden" name="targetKind" value="${escapeHtml(ctx.targetKind)}" />
          <input type="hidden" name="targetId" value="${escapeHtml(ctx.targetId)}" />

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="act-ex-date">Fecha específica</label>
              <input class="field-input" id="act-ex-date" name="exceptionDate" type="date" value="${escapeHtml(ctx.date || todayStr)}" required />
            </div>
            <div class="field">
              <label class="field-label" for="act-ex-action">Tipo de excepción</label>
              <select class="field-input" id="act-ex-action" name="action">
                <option value="modified">Modificar horario / lugar ese día</option>
                <option value="cancelled">Suspender solo ese día</option>
              </select>
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="act-ex-start">Nueva hora inicio</label>
              <input class="field-input" id="act-ex-start" name="overrideStartTime" type="time" value="${escapeHtml(ctx.startTime || '')}" />
            </div>
            <div class="field">
              <label class="field-label" for="act-ex-end">Nueva hora término</label>
              <input class="field-input" id="act-ex-end" name="overrideEndTime" type="time" value="${escapeHtml(ctx.endTime || '')}" />
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="act-ex-location">Nueva ubicación (opcional)</label>
            <input class="field-input" id="act-ex-location" name="overrideLocation" type="text" value="${escapeHtml(ctx.location || '')}" placeholder="Solo si cambia ese día" />
          </div>

          ${
            ctx.targetKind === 'school_pickup'
              ? `
                <div class="field">
                  <label class="field-label" for="act-ex-pickup-by">Quién retira ese día (opcional)</label>
                  <input class="field-input" id="act-ex-pickup-by" name="overridePickupBy" type="text" placeholder="Ej. Mamá / Papá" />
                </div>
              `
              : ''
          }

          <div class="field">
            <label class="field-label" for="act-ex-notes">Observación</label>
            <input class="field-input" id="act-ex-notes" name="notes" type="text" placeholder="Ej. Suspendido por lluvia" />
          </div>

          <button type="submit" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
            ${uiState.busy ? 'Guardando…' : 'Guardar excepción'}
          </button>
        </form>
      </div>
    </div>
  `;
}

export function renderActivitiesView(state, uiState = {}) {
  const canManageActivities = Boolean(state.session?.user?.id);
  const school = state.activities?.school || null;
  const pickups = state.activities?.pickups || [];
  const sportsActivities = state.activities?.sportsActivities || [];
  const activityExceptions = state.activities?.activityExceptions || [];
  const visits = state.visits?.items || [];
  const todayStr = toLocalDateString();

  const preview = getUpcomingActivityPreview({
    todayStr,
    days: 21,
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits,
  });

  const activeSchoolItems = sportsActivities.filter(
    (a) => SCHOOL_ACTIVITY_TYPE_IDS.has(a.activity_type) && a.recurrence_status === 'active'
  );
  const enabledDays = (school?.weekly_schedule || []).filter((d) => d.enabled);

  return `
    <section class="content-area" data-view="actividades">
      <div class="page-header">
        <div class="page-header-row">
          <div>
            <span class="page-eyebrow">Colegio y Fútbol</span>
            <h1 class="page-title" style="margin-top:6px;">Actividades de Samuel</h1>
          </div>
          <div class="page-header-actions">
            <button type="button" class="btn btn-soft btn-sm" data-nav="calendario">
              Ver en Calendario
            </button>
          </div>
        </div>
        <p class="page-lead">
          Tanto el propietario como los miembros autorizados pueden ingresar horarios escolares, trabajos, reuniones de apoderados, estudios, retiros, entrenamientos y partidos sin crear visitas automáticamente.
        </p>
      </div>

      <div class="grid-3">
        <button type="button" id="btn-new-school-activity" class="btn btn-primary btn-block">
          ${iconSvg('school', 20)}
          <span>Actividad escolar</span>
        </button>
        <button type="button" id="btn-new-sport-activity" class="btn btn-secondary btn-block">
          ${iconSvg('soccer', 20)}
          <span>Deporte y recreación</span>
        </button>
        <button type="button" id="btn-new-pickup" class="btn btn-soft btn-block">
          ${iconSvg('clock', 20)}
          <span>Registrar retiro</span>
        </button>
      </div>
      <div>
        <button type="button" id="btn-config-school" class="btn btn-outline btn-sm">
          ${iconSvg('school', 18)}
          <span>Configurar establecimiento y horarios base</span>
        </button>
      </div>

      ${
        preview.conflicts.length > 0
          ? `
            <article class="card" id="card-activity-conflicts">
              <h2 class="card-title">Advertencias con visitas confirmadas (${preview.conflicts.length})</h2>
              <div class="shift-list">
                ${preview.conflicts
                  .map(
                    (c) => `
                      <div class="alert-box status-warning">
                        <strong>${escapeHtml(formatDateShort(c.activity_date))} · ${escapeHtml(c.title)}:</strong>
                        ${escapeHtml(c.conflictWarning)}
                      </div>
                    `
                  )
                  .join('')}
              </div>
            </article>
          `
          : ''
      }

      <!-- CATEGORÍA 1: COLEGIO -->
      <article class="card" id="card-school-section">
        <div class="card-header">
          <h2 class="card-title">Colegio</h2>
          <span class="ev-pill event-school">${iconSvg('school', 15)} Establecimiento</span>
        </div>

        ${
          !school
            ? `<p class="card-muted">Aún no has configurado el colegio de Samuel. Pulsa <strong>Configurar colegio</strong> para ingresar sus horarios.</p>`
            : `
              <div class="info-list">
                <div class="info-row">
                  <span class="info-key">Establecimiento</span>
                  <span class="info-val">${escapeHtml(school.name)}</span>
                </div>
                ${
                  school.address
                    ? `<div class="info-row"><span class="info-key">Dirección</span><span class="info-val">${escapeHtml(school.address)}</span></div>`
                    : ''
                }
                ${
                  school.notes
                    ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(school.notes)}</span></div>`
                    : ''
                }
              </div>

              <h3 class="card-title" style="font-size:0.98rem;">Horarios semanales (${enabledDays.length} días)</h3>
              <div class="shift-list">
                ${
                  enabledDays.length === 0
                    ? `<p class="field-hint">No hay días de clases activados todavía.</p>`
                    : enabledDays
                        .map(
                          (d) => `
                            <div class="info-row">
                              <span class="info-key">${escapeHtml(d.label)}</span>
                              <span class="info-val">${escapeHtml(d.entryTime)} – ${escapeHtml(d.exitTime)}</span>
                            </div>
                          `
                        )
                        .join('')
                }
              </div>

              <h3 class="card-title" style="font-size:0.98rem;">Próximos días de clases</h3>
              <div class="shift-list">
                ${preview.schoolDays
                  .slice(0, 5)
                  .map(
                    (d) => `
                      <div class="info-row">
                        <span class="info-key">${escapeHtml(formatDateShort(d.activity_date))}</span>
                        <span class="info-val">${escapeHtml(d.start_time)}–${escapeHtml(d.end_time)}</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
        }

        <h3 class="card-title" style="font-size:0.98rem;">Retiros programados (${pickups.filter((p) => p.coordination_status !== 'suspended').length})</h3>
        ${
          pickups.length === 0
            ? `<p class="card-muted">No hay retiros registrados todavía.</p>`
            : `
              <div class="shift-list">
                ${pickups
                  .map((pk) => {
                    const isSusp = pk.coordination_status === 'suspended';
                    const wdLabel = pk.is_recurring
                      ? WEEKDAYS.find((w) => w.weekday === Number(pk.recurrence_weekday))?.label || ''
                      : '';
                    return `
                      <div class="shift-row" data-pickup-row="${escapeHtml(pk.id)}">
                        <div class="shift-row-main">
                          <span class="shift-row-date">
                            ${pk.is_recurring ? `Todos los ${escapeHtml(wdLabel)}` : escapeHtml(formatDateShort(pk.pickup_date))} · ${escapeHtml(pk.pickup_time)}
                          </span>
                          <span class="shift-row-time">
                            Retira: ${escapeHtml(pk.pickup_by)} en ${escapeHtml(pk.pickup_place)}${pk.destination ? ` → ${escapeHtml(pk.destination)}` : ''}
                          </span>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
                            <span class="ev-pill ${pk.linked_visit_id ? 'event-visit-confirmed' : 'event-school'}">
                              ${isSusp ? 'Suspendido' : pk.linked_visit_id ? 'Asociado a visita' : 'Pendiente de coordinación'}
                            </span>
                          </div>
                        </div>
                        ${
                          canManageActivities && !isSusp
                            ? `
                              <div class="shift-row-actions">
                                <button type="button" class="btn btn-outline btn-sm" data-edit-pickup="${escapeHtml(pk.id)}">Modificar</button>
                                ${
                                  pk.is_recurring
                                    ? `<button type="button" class="btn btn-soft btn-sm" data-ex-pickup="${escapeHtml(pk.id)}">Excepción</button>`
                                    : ''
                                }
                                <button type="button" class="btn btn-danger btn-sm" data-suspend-pickup="${escapeHtml(pk.id)}">Suspender</button>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }

        <h3 class="card-title" style="font-size:0.98rem;">Trabajos escolares, lectura, estudio y reuniones (${activeSchoolItems.length})</h3>
        ${
          activeSchoolItems.length === 0
            ? `<p class="card-muted">Sin trabajos escolares, lecturas ni reuniones registradas todavía.</p>`
            : `
              <div class="shift-list">
                ${activeSchoolItems
                  .map((act) => {
                    const typeMeta = SPORTS_TYPES[act.activity_type] || { label: 'Actividad escolar' };
                    const wdLabel = act.is_recurring
                      ? WEEKDAYS.find((w) => w.weekday === Number(act.recurrence_weekday))?.label || ''
                      : '';
                    const authorName =
                      state.visits?.actorNames?.[act.created_by] ||
                      (state.householdAccess?.members || []).find((m) => m.user_id === act.created_by)?.displayName ||
                      '';
                    return `
                      <div class="shift-row" data-school-activity-row="${escapeHtml(act.id)}">
                        <div class="shift-row-main">
                          <span class="shift-row-date">${escapeHtml(typeMeta.label)} · ${escapeHtml(act.title)}</span>
                          <span class="shift-row-time">
                            ${act.is_recurring ? `Todos los ${escapeHtml(wdLabel)}` : escapeHtml(formatDateShort(act.activity_date))} · ${escapeHtml(act.start_time)}–${escapeHtml(act.end_time)}
                            ${act.location ? ` · ${escapeHtml(act.location)}` : ''}
                            ${act.team_category ? ` · ${escapeHtml(act.team_category)}` : ''}
                            ${authorName ? ` · Por ${escapeHtml(authorName)}` : ''}
                          </span>
                          ${act.notes ? `<span class="field-hint">${escapeHtml(act.notes)}</span>` : ''}
                        </div>
                        ${
                          canManageActivities
                            ? `
                              <div class="shift-row-actions">
                                <button type="button" class="btn btn-outline btn-sm" data-edit-sport="${escapeHtml(act.id)}">Modificar</button>
                                ${
                                  act.is_recurring
                                    ? `<button type="button" class="btn btn-soft btn-sm" data-ex-sport="${escapeHtml(act.id)}">Excepción</button>`
                                    : ''
                                }
                                <button type="button" class="btn btn-danger btn-sm" data-suspend-sport="${escapeHtml(act.id)}">Suspender</button>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </article>

      <!-- CATEGORÍA 2: FÚTBOL -->
      <article class="card" id="card-sports-section">
        <div class="card-header">
          <h2 class="card-title">Fútbol y actividades</h2>
          <span class="ev-pill event-training">${iconSvg('soccer', 15)} Deportivo</span>
        </div>

        <h3 class="card-title" style="font-size:0.98rem;">Reglas y próximos entrenamientos</h3>
        ${
          sportsActivities.filter((a) => a.activity_type === 'training' && a.recurrence_status === 'active').length === 0
            ? `<p class="card-muted">Sin entrenamientos activos. Agrega uno individual o recurrente semanal.</p>`
            : `
              <div class="shift-list">
                ${sportsActivities
                  .filter((a) => a.activity_type === 'training' && a.recurrence_status === 'active')
                  .map((act) => {
                    const wdLabel = act.is_recurring
                      ? WEEKDAYS.find((w) => w.weekday === Number(act.recurrence_weekday))?.label || ''
                      : '';
                    return `
                      <div class="shift-row" data-sport-row="${escapeHtml(act.id)}">
                        <div class="shift-row-main">
                          <span class="shift-row-date">${escapeHtml(act.title)}</span>
                          <span class="shift-row-time">
                            ${act.is_recurring ? `Todos los ${escapeHtml(wdLabel)}` : escapeHtml(formatDateShort(act.activity_date))} · ${escapeHtml(act.start_time)}–${escapeHtml(act.end_time)}
                            ${act.location ? ` · ${escapeHtml(act.location)}` : ''}
                            ${act.team_category ? ` · ${escapeHtml(act.team_category)}` : ''}
                          </span>
                        </div>
                        ${
                          canManageActivities
                            ? `
                              <div class="shift-row-actions">
                                <button type="button" class="btn btn-outline btn-sm" data-edit-sport="${escapeHtml(act.id)}">Modificar</button>
                                ${
                                  act.is_recurring
                                    ? `<button type="button" class="btn btn-soft btn-sm" data-ex-sport="${escapeHtml(act.id)}">Excepción</button>`
                                    : ''
                                }
                                <button type="button" class="btn btn-danger btn-sm" data-suspend-sport="${escapeHtml(act.id)}">Suspender</button>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }

        <h3 class="card-title" style="font-size:0.98rem;">Próximos partidos y actividades especiales</h3>
        ${
          preview.upcomingMatches.length === 0
            ? `<p class="card-muted">Sin partidos ni actividades especiales próximas.</p>`
            : `
              <div class="shift-list">
                ${preview.upcomingMatches
                  .map(
                    (ev) => `
                      <div class="shift-row" data-match-date="${escapeHtml(ev.activity_date)}">
                        <div class="shift-row-main">
                          <span class="shift-row-date">${escapeHtml(formatDateShort(ev.activity_date))} · ${escapeHtml(ev.title)}</span>
                          <span class="shift-row-time">
                            ${escapeHtml(ev.start_time)}–${escapeHtml(ev.end_time)}${ev.location ? ` · ${escapeHtml(ev.location)}` : ''}${ev.team_category ? ` · ${escapeHtml(ev.team_category)}` : ''}
                          </span>
                          ${ev.conflictWarning ? `<span class="exception-tag">${escapeHtml(ev.conflictWarning)}</span>` : ''}
                        </div>
                        ${
                          canManageActivities
                            ? `
                              <div class="shift-row-actions">
                                <button type="button" class="btn btn-outline btn-sm" data-edit-sport="${escapeHtml(ev.sourceEntityId)}">Modificar</button>
                                <button type="button" class="btn btn-danger btn-sm" data-suspend-sport="${escapeHtml(ev.sourceEntityId)}">Suspender</button>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
        }

        <h3 class="card-title" style="font-size:0.98rem;">Historial de actividades</h3>
        ${
          sportsActivities.filter((a) => a.recurrence_status !== 'active').length === 0 && preview.pastSports.length === 0
            ? `<p class="card-muted">Las actividades pasadas, finalizadas o suspendidas aparecerán aquí.</p>`
            : `
              <div class="shift-list">
                ${sportsActivities
                  .filter((a) => a.recurrence_status !== 'active')
                  .map(
                    (act) => `
                      <div class="info-row" data-history-sport="${escapeHtml(act.id)}">
                        <div>
                          <span class="info-val">${escapeHtml(act.title)} (${act.recurrence_status === 'ended' ? 'Regla actualizada' : 'Suspendida'})</span>
                          <div class="field-hint">
                            Desde ${escapeHtml(formatDateShort(act.activity_date))}${act.effective_until ? ` hasta ${escapeHtml(formatDateShort(act.effective_until))}` : ''} · ${escapeHtml(act.start_time)}–${escapeHtml(act.end_time)}
                          </div>
                        </div>
                      </div>
                    `
                  )
                  .join('')}
                ${preview.pastSports
                  .slice(0, 6)
                  .map(
                    (ev) => `
                      <div class="info-row">
                        <span class="info-key">${escapeHtml(formatDateShort(ev.activity_date))} · ${escapeHtml(ev.title)}</span>
                        <span class="info-val">${escapeHtml(ev.start_time)}–${escapeHtml(ev.end_time)}</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
        }
      </article>

      ${canManageActivities ? renderSchoolModal(school, uiState) : ''}
      ${canManageActivities ? renderPickupModal(state, uiState) : ''}
      ${canManageActivities ? renderSportsModal(uiState) : ''}
      ${canManageActivities ? renderActivityExceptionModal(uiState) : ''}
    </section>
  `;
}
