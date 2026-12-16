import {
  EXTERNAL_CHANNELS,
  FREQUENT_PLACES,
  TRANSFER_PERSONS,
  VISIT_ACTION_LABELS,
  VISIT_STATUS_META,
  buildVisitShareText,
  calculateVisitDuration,
  canUserDigitallyAccept,
  detectExternalAgreementConflicts,
  formatVisitDateRange,
  formatVisitTimeWindow,
  getConfirmationOriginBadge,
  partitionVisitsForDashboard,
  resolveVisitEndDate,
  splitPersonForForm,
  splitPlaceForForm,
} from '../../domain/visits.js';
import { formatDateLong, formatDateShort, toLocalDateString } from '../../domain/shifts.js';
import { buildConfirmedVisitsWhatsAppSummary } from '../../domain/export.js';
import { escapeHtml, iconSvg } from '../icons.js';

function renderOriginPill(visit, actorNames) {
  const badge = getConfirmationOriginBadge(visit, actorNames);
  if (!badge) return '';
  return `<span class="ev-pill ${badge.pillClass}">${escapeHtml(badge.label)}</span>`;
}

function renderStatusPill(status) {
  const meta = VISIT_STATUS_META[status] || VISIT_STATUS_META.proposed;
  return `<span class="ev-pill ${meta.pillClass}">${escapeHtml(meta.label)}</span>`;
}

function renderDurationPreview(startTime, endTime, visitDate = '', endDate = '') {
  try {
    const dur = calculateVisitDuration(startTime, endTime, visitDate, endDate);
    return `Duración estimada: ${dur.formatted}`;
  } catch (err) {
    return err.message;
  }
}

function renderVisitFormModal(uiState, state = {}) {
  if (!uiState?.formMode) return '';
  const mode = uiState.formMode; // 'proposal' | 'external' | 'change'
  const base = uiState.formDraft || {};
  const todayStr = toLocalDateString();

  const visitDate = base.visitDate || todayStr;
  const endDate = base.endDate && base.endDate >= visitDate ? base.endDate : visitDate;
  const startTime = base.startTime || '10:00';
  const endTime = base.endTime || '19:00';

  const pickupPlace = splitPlaceForForm(base.pickupPlace || 'Colegio');
  const dropoffPlace = splitPlaceForForm(base.dropoffPlace || 'Casa de la mamá');
  const pickupBy = splitPersonForForm(base.pickupBy || 'Papá', 'Papá');
  const dropoffBy = splitPersonForForm(base.dropoffBy || 'Papá', 'Papá');

  const externalConflicts =
    mode === 'external'
      ? detectExternalAgreementConflicts({
          visitDate,
          endDate,
          startTime,
          endTime,
          existingVisits: state.visits?.items || [],
          school: state.activities?.school || null,
          pickups: state.activities?.pickups || [],
          sportsActivities: state.activities?.sportsActivities || [],
          activityExceptions: state.activities?.activityExceptions || [],
          excludeVisitId: base.existingVisitId || null,
        })
      : [];

  const title =
    mode === 'external'
      ? base.existingVisitId
        ? 'Registrar acuerdo externo'
        : 'Nuevo acuerdo externo'
      : mode === 'change'
      ? 'Proponer cambio (nueva versión)'
      : 'Nueva propuesta de visita';

  return `
    <div class="modal-backdrop" id="visit-form-backdrop" role="dialog" aria-modal="true" aria-labelledby="visit-form-title">
      <div class="modal-card">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">${mode === 'external' ? 'Acuerdo externo · Ambos roles' : 'Propuesta interna del propietario'}</span>
            <h2 id="visit-form-title" class="card-title" style="margin-top:6px;">${escapeHtml(title)}</h2>
          </div>
          <button type="button" class="icon-btn" id="btn-close-visit-form" aria-label="Cerrar formulario">✕</button>
        </div>

        <form id="form-visit-proposal" class="form-stack">
          <input type="hidden" name="formMode" value="${escapeHtml(mode)}" />
          <input type="hidden" name="existingVisitId" value="${escapeHtml(base.existingVisitId || '')}" />

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="visit-date">Fecha de retiro (inicio)</label>
              <input class="field-input" id="visit-date" name="visitDate" type="date" value="${escapeHtml(visitDate)}" required />
            </div>
            <div class="field">
              <label class="field-label" for="visit-end-date">Fecha de entrega (devolución)</label>
              <input class="field-input" id="visit-end-date" name="endDate" type="date" value="${escapeHtml(endDate)}" min="${escapeHtml(visitDate)}" required />
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <span class="field-hint" style="margin:0;">Atajos rápidos:</span>
            <button type="button" class="cal-filter-chip" data-visit-days-offset="0">Mismo día</button>
            <button type="button" class="cal-filter-chip" data-visit-days-offset="1">+1 día</button>
            <button type="button" class="cal-filter-chip" data-visit-days-offset="2">+2 días</button>
            <button type="button" class="cal-filter-chip" data-visit-days-offset="3">+3 días</button>
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="visit-start">Hora de retiro</label>
              <input class="field-input" id="visit-start" name="startTime" type="time" value="${escapeHtml(startTime)}" required />
            </div>
            <div class="field">
              <label class="field-label" for="visit-end">Hora de entrega</label>
              <input class="field-input" id="visit-end" name="endTime" type="time" value="${escapeHtml(endTime)}" required />
            </div>
          </div>
          <div class="alert-box status-success" id="visit-duration-preview">
            ${escapeHtml(renderDurationPreview(startTime, endTime, visitDate, endDate))}
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="visit-pickup-preset">Lugar de retiro</label>
              <select class="field-input" id="visit-pickup-preset" name="pickupPlacePreset">
                ${FREQUENT_PLACES.map(
                  (p) => `<option value="${escapeHtml(p)}" ${pickupPlace.preset === p ? 'selected' : ''}>${escapeHtml(p)}</option>`
                ).join('')}
              </select>
              <input
                class="field-input ${pickupPlace.preset === 'Otro' ? '' : 'sr-only'}"
                id="visit-pickup-custom"
                name="pickupPlaceCustom"
                type="text"
                value="${escapeHtml(pickupPlace.custom)}"
                placeholder="Especifica lugar de retiro"
              />
            </div>

            <div class="field">
              <label class="field-label" for="visit-dropoff-preset">Lugar de entrega</label>
              <select class="field-input" id="visit-dropoff-preset" name="dropoffPlacePreset">
                ${FREQUENT_PLACES.map(
                  (p) => `<option value="${escapeHtml(p)}" ${dropoffPlace.preset === p ? 'selected' : ''}>${escapeHtml(p)}</option>`
                ).join('')}
              </select>
              <input
                class="field-input ${dropoffPlace.preset === 'Otro' ? '' : 'sr-only'}"
                id="visit-dropoff-custom"
                name="dropoffPlaceCustom"
                type="text"
                value="${escapeHtml(dropoffPlace.custom)}"
                placeholder="Especifica lugar de entrega"
              />
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="visit-pickup-by-preset">Quién retira a Samuel</label>
              <select class="field-input" id="visit-pickup-by-preset" name="pickupByPreset">
                ${TRANSFER_PERSONS.map(
                  (p) => `<option value="${escapeHtml(p)}" ${pickupBy.preset === p ? 'selected' : ''}>${escapeHtml(p)}</option>`
                ).join('')}
              </select>
              <input
                class="field-input ${pickupBy.preset === 'Otra persona' ? '' : 'sr-only'}"
                id="visit-pickup-by-custom"
                name="pickupByCustom"
                type="text"
                value="${escapeHtml(pickupBy.custom)}"
                placeholder="Nombre de quien retira"
              />
            </div>

            <div class="field">
              <label class="field-label" for="visit-dropoff-by-preset">Quién lo devuelve</label>
              <select class="field-input" id="visit-dropoff-by-preset" name="dropoffByPreset">
                ${TRANSFER_PERSONS.map(
                  (p) => `<option value="${escapeHtml(p)}" ${dropoffBy.preset === p ? 'selected' : ''}>${escapeHtml(p)}</option>`
                ).join('')}
              </select>
              <input
                class="field-input ${dropoffBy.preset === 'Otra persona' ? '' : 'sr-only'}"
                id="visit-dropoff-by-custom"
                name="dropoffByCustom"
                type="text"
                value="${escapeHtml(dropoffBy.custom)}"
                placeholder="Nombre de quien devuelve"
              />
            </div>
          </div>

          ${
            mode === 'external'
              ? `
                <div class="grid-2">
                  <div class="field">
                    <label class="field-label" for="visit-ext-channel">Medio del acuerdo</label>
                    <select class="field-input" id="visit-ext-channel" name="externalChannel">
                      ${EXTERNAL_CHANNELS.map(
                        (c) => `<option value="${c.id}" ${(base.externalChannel || 'whatsapp') === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
                      ).join('')}
                    </select>
                  </div>
                  <div class="field">
                    <label class="field-label" for="visit-ext-by">Con quién se acordó / comunicó</label>
                    <input
                      class="field-input"
                      id="visit-ext-by"
                      name="externalCommunicatedBy"
                      type="text"
                      value="${escapeHtml(base.externalCommunicatedBy || '')}"
                      placeholder="Ej. Conversado por WhatsApp"
                      required
                    />
                  </div>
                </div>
                <div id="external-conflict-preview" class="${externalConflicts.length > 0 ? 'alert-box status-warning' : 'sr-only'}">
                  ${externalConflicts.map((w) => `<div>${escapeHtml(w)}</div>`).join('')}
                </div>
              `
              : ''
          }

          ${
            mode === 'change'
              ? `
                <div class="field">
                  <label class="field-label" for="visit-change-comment">Motivo o comentario del cambio</label>
                  <input
                    class="field-input"
                    id="visit-change-comment"
                    name="changeComment"
                    type="text"
                    value="${escapeHtml(base.changeComment || '')}"
                    placeholder="Ej. Ajustar horario por partido o turno"
                    required
                  />
                </div>
              `
              : ''
          }

          <div class="field">
            <label class="field-label" for="visit-notes">Observaciones (opcional)</label>
            <input
              class="field-input"
              id="visit-notes"
              name="notes"
              type="text"
              value="${escapeHtml(base.notes || '')}"
              placeholder="Ej. Llevar bolso deportivo y colación"
            />
          </div>

          ${
            mode === 'external'
              ? `
                <button type="submit" data-submit-kind="external" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
                  ${uiState.busy ? 'Guardando…' : 'Guardar acuerdo externo confirmado'}
                </button>
              `
              : mode === 'change'
              ? `
                <button type="submit" data-submit-kind="change" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
                  ${uiState.busy ? 'Guardando nueva versión…' : 'Proponer nueva versión'}
                </button>
              `
              : `
                <div class="grid-2">
                  <button type="submit" data-submit-kind="send" class="btn btn-primary btn-block" ${uiState.busy ? 'disabled' : ''}>
                    ${uiState.busy ? 'Enviando…' : 'Enviar propuesta'}
                  </button>
                  <button type="submit" data-submit-kind="draft" class="btn btn-soft btn-block" ${uiState.busy ? 'disabled' : ''}>
                    Guardar borrador
                  </button>
                </div>
              `
          }
        </form>
      </div>
    </div>
  `;
}

function renderShareModal(visit) {
  if (!visit) return '';
  const summary = buildVisitShareText(visit);
  const waHref = `https://wa.me/?text=${encodeURIComponent(summary)}`;

  return `
    <div class="modal-backdrop" id="visit-share-backdrop" role="dialog" aria-modal="true" aria-labelledby="visit-share-title">
      <div class="modal-card">
        <div class="card-header">
          <h2 id="visit-share-title" class="card-title">Compartir propuesta</h2>
          <button type="button" class="icon-btn" id="btn-close-visit-share" aria-label="Cerrar">✕</button>
        </div>
        <p class="card-muted">
          Comparte este resumen por WhatsApp o el menú del dispositivo. Compartir el mensaje no marca la visita como recibida ni aceptada automáticamente.
        </p>
        <textarea class="field-input" id="visit-share-textarea" rows="6" readonly style="min-height:132px;resize:vertical;">${escapeHtml(summary)}</textarea>
        <div class="grid-2">
          <button type="button" id="btn-copy-visit-share" class="btn btn-primary btn-block">
            Copiar texto
          </button>
          <button type="button" id="btn-native-visit-share" class="btn btn-soft btn-block">
            Compartir dispositivo
          </button>
        </div>
        <a href="${waHref}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-block">
          Abrir en WhatsApp
        </a>
      </div>
    </div>
  `;
}

function renderConfirmedSummaryShareModal(visits, actorNames, open) {
  if (!open) return '';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://samitime.pages.dev';
  const summary = buildConfirmedVisitsWhatsAppSummary(visits, {
    actorNames,
    appUrl: `${origin}/#/visitas`,
  });
  const waHref = `https://wa.me/?text=${encodeURIComponent(summary)}`;

  return `
    <div class="modal-backdrop" id="confirmed-share-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirmed-share-title">
      <div class="modal-card">
        <div class="card-header">
          <h2 id="confirmed-share-title" class="card-title">Compartir visitas confirmadas</h2>
          <button type="button" class="icon-btn" id="btn-close-confirmed-share" aria-label="Cerrar">✕</button>
        </div>
        <p class="card-muted">
          Revisa el resumen de próximas visitas confirmadas antes de compartirlo. No incluye turnos laborales privados.
        </p>
        <textarea class="field-input" id="confirmed-share-textarea" rows="7" readonly style="min-height:152px;resize:vertical;">${escapeHtml(summary)}</textarea>
        <div class="grid-2">
          <button type="button" id="btn-copy-confirmed-share" class="btn btn-primary btn-block">
            Copiar texto
          </button>
          <button type="button" id="btn-native-confirmed-share" class="btn btn-soft btn-block">
            Compartir dispositivo
          </button>
        </div>
        <a href="${waHref}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-block" id="btn-wa-confirmed-share">
          Abrir en WhatsApp
        </a>
      </div>
    </div>
  `;
}

function renderVisitDetailModal(state, uiState) {
  const visitId = uiState?.detailVisitId;
  if (!visitId) return '';

  const visits = state.visits?.items || [];
  const visit = visits.find((v) => v.id === visitId);
  if (!visit) return '';

  const versions = state.visits?.versionsByVisit?.[visit.id] || [];
  const events = state.visits?.eventsByVisit?.[visit.id] || [];
  const actorNames = state.visits?.actorNames || {};
  const userId = state.session?.user?.id || '';
  const isOwner = state.isHouseholdOwner !== false;

  const visitEndDate = resolveVisitEndDate(visit);
  const duration = calculateVisitDuration(visit.start_time, visit.end_time, visit.visit_date, visitEndDate);
  const canDigitalAccept = canUserDigitallyAccept(visit, versions, userId);
  const isTerminal = visit.status === 'rejected' || visit.status === 'cancelled';
  const isPending = visit.status === 'proposed' || visit.status === 'change_requested' || visit.status === 'draft';

  return `
    <div class="modal-backdrop" id="visit-detail-backdrop" role="dialog" aria-modal="true" aria-labelledby="visit-detail-title">
      <div class="modal-card">
        <div class="card-header">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${renderStatusPill(visit.status)}
            ${renderOriginPill(visit, actorNames)}
          </div>
          <button type="button" class="icon-btn" id="btn-close-visit-detail" aria-label="Cerrar detalle">✕</button>
        </div>

        <h2 id="visit-detail-title" class="card-title">
          Visita · ${escapeHtml(formatVisitDateRange(visit.visit_date, visitEndDate, formatDateLong))}
        </h2>

        <div class="info-list">
          <div class="info-row">
            <span class="info-key">Horario</span>
            <span class="info-val">${escapeHtml(formatVisitTimeWindow(visit.start_time, visit.end_time, visit.visit_date, visitEndDate))} (${escapeHtml(duration.durationLabel)})</span>
          </div>
          <div class="info-row">
            <span class="info-key">Retiro</span>
            <span class="info-val">${escapeHtml(visit.pickup_place)} · ${escapeHtml(visit.pickup_by)}</span>
          </div>
          <div class="info-row">
            <span class="info-key">Entrega</span>
            <span class="info-val">${escapeHtml(visit.dropoff_place)} · ${escapeHtml(visit.dropoff_by)}</span>
          </div>
          <div class="info-row">
            <span class="info-key">Creada por</span>
            <span class="info-val">${escapeHtml(actorNames[visit.created_by] || 'Usuario')} (v${visit.current_version_number || 1})</span>
          </div>
          ${
            visit.confirmed_at
              ? `
                <div class="info-row">
                  <span class="info-key">Confirmación</span>
                  <span class="info-val">${escapeHtml(getConfirmationOriginBadge(visit, actorNames)?.detail || '')}</span>
                </div>
              `
              : ''
          }
          ${
            visit.notes
              ? `<div class="info-row"><span class="info-key">Observaciones</span><span class="info-val">${escapeHtml(visit.notes)}</span></div>`
              : ''
          }
          ${
            visit.status === 'cancelled'
              ? `
                <div class="info-row">
                  <span class="info-key">Cancelación</span>
                  <span class="info-val">Por ${escapeHtml(actorNames[visit.cancelled_by] || 'Usuario')}${visit.cancellation_reason ? `: ${escapeHtml(visit.cancellation_reason)}` : ''}</span>
                </div>
              `
              : ''
          }
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-soft btn-sm" data-share-visit="${escapeHtml(visit.id)}">
            Compartir propuesta
          </button>

          ${
            isOwner && visit.status === 'draft'
              ? `<button type="button" class="btn btn-primary btn-sm" data-send-draft="${escapeHtml(visit.id)}">Enviar propuesta</button>`
              : ''
          }

          ${
            canDigitalAccept
              ? `<button type="button" class="btn btn-primary btn-sm" data-accept-digital="${escapeHtml(visit.id)}">${
                  isOwner && visit.confirmation_origin === 'external' ? 'Confirmar acuerdo externo' : 'Aceptar propuesta'
                }</button>`
              : ''
          }

          ${
            isOwner && isPending
              ? `
                <button type="button" class="btn btn-secondary btn-sm" data-open-external-for="${escapeHtml(visit.id)}">
                  Confirmar como acuerdo externo
                </button>
              `
              : ''
          }

          ${
            isOwner && !isTerminal
              ? `
                <button type="button" class="btn btn-outline btn-sm" data-open-change-for="${escapeHtml(visit.id)}">
                  ${visit.status === 'confirmed' ? 'Proponer cambio' : 'Modificar propuesta'}
                </button>
              `
              : ''
          }
        </div>

        ${
          isPending && !canDigitalAccept && isOwner
            ? `
              <p class="field-hint" style="margin:0;">
                En modo individual (o siendo autor de esta versión), utiliza <strong>Confirmar como acuerdo externo</strong> cuando se confirme por WhatsApp o llamada.
              </p>
            `
            : isPending && !canDigitalAccept && !isOwner
            ? `
              <p class="field-hint" style="margin:0;">
                Este acuerdo externo fue registrado para revisión. El propietario debe confirmarlo, rechazarlo o proponer un cambio.
              </p>
            `
            : ''
        }

        ${
          !isTerminal && (isOwner || isPending)
            ? `
              <div class="card card-soft form-stack" style="padding:14px;">
                <div class="field">
                  <label class="field-label" for="visit-action-reason">Motivo o comentario (opcional)</label>
                  <input class="field-input" id="visit-action-reason" type="text" placeholder="Ej. Cambio de planes, error de carga o imprevisto" />
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  ${
                    isPending
                      ? `<button type="button" class="btn btn-outline btn-sm" data-reject-visit="${escapeHtml(visit.id)}">Rechazar propuesta</button>`
                      : ''
                  }
                  ${
                    isOwner
                      ? `<button type="button" class="btn btn-danger btn-sm" data-cancel-visit="${escapeHtml(visit.id)}">Cancelar visita</button>`
                      : ''
                  }
                  ${
                    isOwner
                      ? `<button type="button" class="btn btn-outline btn-sm" style="color:var(--danger);border-color:var(--danger);" data-delete-visit="${escapeHtml(visit.id)}" title="Elimina permanentemente si se creó por error">Eliminar</button>`
                      : ''
                  }
                </div>
              </div>
            `
            : isOwner && isTerminal
            ? `
              <div style="display:flex;justify-content:flex-end;">
                <button type="button" class="btn btn-outline btn-sm" style="color:var(--danger);border-color:var(--danger);" data-delete-visit="${escapeHtml(visit.id)}">
                  Eliminar del historial
                </button>
              </div>
            `
            : ''
        }

        <div style="display:flex;flex-direction:column;gap:8px;">
          <h3 class="card-title" style="font-size:0.98rem;">Versiones (${versions.length})</h3>
          <div class="shift-list">
            ${[...versions]
              .reverse()
              .map(
                (ver) => {
                  const verEnd = resolveVisitEndDate(ver);
                  return `
                  <div class="info-row">
                    <div>
                      <span class="info-val">v${ver.version_number} · ${escapeHtml(formatVisitDateRange(ver.visit_date, verEnd, formatDateShort))} (${escapeHtml(formatVisitTimeWindow(ver.start_time, ver.end_time, ver.visit_date, verEnd))})</span>
                      <div class="field-hint">
                        ${escapeHtml(ver.pickup_place)} → ${escapeHtml(ver.dropoff_place)} · Por ${escapeHtml(actorNames[ver.proposed_by] || 'Usuario')}
                        ${ver.change_comment ? ` · "${escapeHtml(ver.change_comment)}"` : ''}
                      </div>
                    </div>
                  </div>
                `;
                }
              )
              .join('')}
          </div>

          <h3 class="card-title" style="font-size:0.98rem;">Historial de acciones (${events.length})</h3>
          <div class="shift-list">
            ${[...events]
              .reverse()
              .map(
                (ev) => `
                  <div class="info-row">
                    <div>
                      <span class="info-val">${escapeHtml(VISIT_ACTION_LABELS[ev.action] || ev.action)}</span>
                      <div class="field-hint">
                        ${escapeHtml(actorNames[ev.actor_id] || 'Usuario')} · ${escapeHtml(String(ev.created_at || '').slice(0, 16).replace('T', ' '))}
                        ${ev.comment ? ` · ${escapeHtml(ev.comment)}` : ''}
                      </div>
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderVisitRow(visit, actorNames) {
  const endDate = resolveVisitEndDate(visit);
  const timeText = formatVisitTimeWindow(visit.start_time, visit.end_time, visit.visit_date, endDate);
  const dateText = formatVisitDateRange(visit.visit_date, endDate, formatDateShort);
  return `
    <div class="shift-row" data-visit-row="${escapeHtml(visit.id)}">
      <div class="shift-row-main">
        <span class="shift-row-date">
          ${escapeHtml(dateText)} · ${escapeHtml(timeText)}
        </span>
        <span class="shift-row-time">
          ${escapeHtml(visit.pickup_place)} → ${escapeHtml(visit.dropoff_place)}
        </span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
          ${renderStatusPill(visit.status)}
          ${renderOriginPill(visit, actorNames)}
        </div>
      </div>

      <div class="shift-row-actions">
        <button type="button" class="btn btn-soft btn-sm" data-share-visit="${escapeHtml(visit.id)}">
          Compartir
        </button>
        <button type="button" class="btn btn-primary btn-sm" data-open-visit-detail="${escapeHtml(visit.id)}">
          Ver detalle
        </button>
      </div>
    </div>
  `;
}

export function renderVisitsView(state, uiState = {}) {
  const visits = state.visits?.items || [];
  const actorNames = state.visits?.actorNames || {};
  const isOwner = state.isHouseholdOwner !== false;
  const todayStr = toLocalDateString();
  const dashboard = partitionVisitsForDashboard(visits, todayStr);
  const historyFilter = uiState.historyFilter || 'all';

  const filteredHistory = dashboard.history.filter((v) => {
    const endDate = resolveVisitEndDate(v);
    if (historyFilter === 'future') return endDate >= todayStr;
    if (historyFilter === 'past') return endDate < todayStr;
    return true;
  });

  const shareVisit = uiState.shareVisitId
    ? visits.find((v) => v.id === uiState.shareVisitId) || null
    : null;

  return `
    <section class="content-area" data-view="visitas">
      <div class="page-header">
        <span class="page-eyebrow">Visitas y acuerdos • ${isOwner ? 'Propietario' : 'Miembro autorizado'}</span>
        <h1 class="page-title">Visitas</h1>
        <p class="page-lead">
          ${
            isOwner
              ? 'Propón fechas, registra acuerdos realizados por WhatsApp o llamada, y conserva el historial completo con Samuel.'
              : 'Consulta propuestas de visita, acéptalas o recházalas, registra acuerdos externos y revisa tus visitas confirmadas.'
          }
        </p>
      </div>

      ${
        isOwner
          ? `
            <div class="grid-2">
              <button type="button" id="btn-new-proposal" class="btn btn-primary btn-block">
                ${iconSvg('visits', 20)}
                <span>Nueva propuesta</span>
              </button>
              <button type="button" id="btn-new-external-visit" class="btn btn-soft btn-block">
                ${iconSvg('check', 20)}
                <span>Registrar acuerdo externo</span>
              </button>
            </div>
          `
          : `
            <button type="button" id="btn-new-external-visit" class="btn btn-primary btn-block">
              ${iconSvg('check', 20)}
              <span>Registrar acuerdo externo</span>
            </button>
          `
      }

      <!-- 1. Próxima visita confirmada -->
      <article class="card card-hero" id="card-next-confirmed-visit">
        <div class="card-header">
          <h2 class="card-title">Próxima visita confirmada</h2>
          ${
            dashboard.nextConfirmed
              ? renderOriginPill(dashboard.nextConfirmed, actorNames)
              : `<span class="status-pill status-success">Sin confirmar aún</span>`
          }
        </div>
        ${
          dashboard.nextConfirmed
            ? `
              <p class="card-muted" style="font-size:1.05rem;font-weight:700;">
                ${escapeHtml(formatVisitDateRange(dashboard.nextConfirmed.visit_date, resolveVisitEndDate(dashboard.nextConfirmed), formatDateLong))} · ${escapeHtml(
                  formatVisitTimeWindow(
                    dashboard.nextConfirmed.start_time,
                    dashboard.nextConfirmed.end_time,
                    dashboard.nextConfirmed.visit_date,
                    resolveVisitEndDate(dashboard.nextConfirmed)
                  )
                )}
              </p>
              <p class="card-muted">
                Retiro: ${escapeHtml(dashboard.nextConfirmed.pickup_place)} (${escapeHtml(dashboard.nextConfirmed.pickup_by)}) · Entrega: ${escapeHtml(dashboard.nextConfirmed.dropoff_place)}
              </p>
              <div style="display:flex;gap:10px;flex-wrap:wrap;">
                <button type="button" class="btn btn-hero btn-sm" data-open-visit-detail="${escapeHtml(dashboard.nextConfirmed.id)}">
                  Ver detalle
                </button>
                <button type="button" class="btn btn-outline btn-sm" style="color:#FFFFFF;border-color:rgba(255,255,255,0.45);" data-share-visit="${escapeHtml(dashboard.nextConfirmed.id)}">
                  Compartir propuesta
                </button>
              </div>
            `
            : `
              <p class="card-muted">
                Todavía no hay una visita confirmada próxima. Los días libres de Mis turnos no crean visitas automáticamente.
              </p>
            `
        }
      </article>

      <!-- 2. Propuestas pendientes -->
      <article class="card" id="card-pending-proposals">
        <div class="card-header">
          <h2 class="card-title">Propuestas pendientes (${dashboard.pendingProposals.length})</h2>
          <span class="ev-pill event-visit-proposed">Esperando acuerdo</span>
        </div>
        ${
          dashboard.pendingProposals.length === 0
            ? `<p class="card-muted">No tienes borradores ni propuestas pendientes de confirmación.</p>`
            : `<div class="shift-list">${dashboard.pendingProposals.map((v) => renderVisitRow(v, actorNames)).join('')}</div>`
        }
      </article>

      <!-- 3. Próximas visitas confirmadas -->
      <article class="card" id="card-upcoming-visits">
        <div class="card-header">
          <h2 class="card-title">Próximas visitas confirmadas (${dashboard.upcomingConfirmed.length})</h2>
          <button type="button" class="btn btn-soft btn-sm" id="btn-share-confirmed-visits">
            ${iconSvg('share', 16)}
            <span>Compartir por WhatsApp</span>
          </button>
        </div>
        ${
          dashboard.upcomingConfirmed.length === 0
            ? `<p class="card-muted">Aquí aparecerán todas tus visitas confirmadas próximas.</p>`
            : `<div class="shift-list">${dashboard.upcomingConfirmed.map((v) => renderVisitRow(v, actorNames)).join('')}</div>`
        }
      </article>

      <!-- 4. Historial -->
      <article class="card" id="card-visits-history">
        <div class="card-header">
          <h2 class="card-title">Historial (${filteredHistory.length})</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="cal-filter-chip ${historyFilter === 'all' ? 'active' : ''}" data-visit-history-filter="all">Todas</button>
            <button type="button" class="cal-filter-chip ${historyFilter === 'future' ? 'active' : ''}" data-visit-history-filter="future">Futuras</button>
            <button type="button" class="cal-filter-chip ${historyFilter === 'past' ? 'active' : ''}" data-visit-history-filter="past">Anteriores</button>
          </div>
        </div>
        ${
          filteredHistory.length === 0
            ? `<p class="card-muted">Aún no hay registros de visitas en esta vista.</p>`
            : `
              <div class="shift-list">
                ${filteredHistory
                  .map((v) => {
                    const origin = getConfirmationOriginBadge(v, actorNames);
                    const vEnd = resolveVisitEndDate(v);
                    return `
                      <div class="shift-row" data-history-visit="${escapeHtml(v.id)}">
                        <div class="shift-row-main">
                          <span class="shift-row-date">
                            ${escapeHtml(formatVisitDateRange(v.visit_date, vEnd, formatDateShort))} · ${escapeHtml(formatVisitTimeWindow(v.start_time, v.end_time, v.visit_date, vEnd))}
                          </span>
                          <span class="shift-row-time">
                            ${escapeHtml(v.pickup_place)} → ${escapeHtml(v.dropoff_place)} · Creada por ${escapeHtml(actorNames[v.created_by] || 'Usuario')} (v${v.current_version_number || 1})
                          </span>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
                            ${renderStatusPill(v.status)}
                            ${origin ? `<span class="ev-pill ${origin.pillClass}">${escapeHtml(origin.label)}</span>` : ''}
                          </div>
                          ${
                            origin
                              ? `<span class="field-hint">${escapeHtml(origin.detail)}</span>`
                              : ''
                          }
                          ${
                            v.status === 'cancelled' && v.cancellation_reason
                              ? `<span class="field-hint">Motivo cancelación: ${escapeHtml(v.cancellation_reason)}</span>`
                              : ''
                          }
                        </div>
                        <button type="button" class="btn btn-outline btn-sm" data-open-visit-detail="${escapeHtml(v.id)}">
                          Ver detalle
                        </button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </article>

      ${renderVisitFormModal(uiState, state)}
      ${renderVisitDetailModal(state, uiState)}
      ${renderShareModal(shareVisit)}
      ${renderConfirmedSummaryShareModal(visits, actorNames, Boolean(uiState.shareConfirmedOpen))}
    </section>
  `;
}
