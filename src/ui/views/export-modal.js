import {
  EXPORT_AUDIENCES,
  EXPORT_PERIODS,
  buildCalendarExportData,
  buildCalendarWhatsAppSummary,
} from '../../domain/export.js';
import { toLocalDateString } from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';

export function renderExportModal(state, calendarUi = {}, exportUi = {}) {
  if (!exportUi?.open) return '';

  const todayStr = toLocalDateString();
  const [tYear, tMonth] = todayStr.split('-').map(Number);
  const period = exportUi.period || 'week';
  const customStart = exportUi.customStart || todayStr;
  const customEnd = exportUi.customEnd || todayStr;
  const isOwner = state.isHouseholdOwner !== false;
  const audience = isOwner && exportUi.audience === 'personal' ? 'personal' : 'family';

  const cycle = state.shifts?.cycles?.length ? state.shifts.cycles : state.shifts?.cycle || null;
  const corrections = state.shifts?.corrections || [];
  const exceptions = state.shifts?.exceptions || [];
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
  const availability = state.calendarSources?.availability || [];

  let previewData = null;
  let rangeError = '';
  try {
    previewData = buildCalendarExportData({
      period,
      anchorDate: calendarUi.selectedDate || todayStr,
      year: calendarUi.year || tYear,
      month: calendarUi.month || tMonth,
      customStart,
      customEnd,
      audience,
      isHouseholdOwner: isOwner,
      householdName: state.activeHousehold?.name || 'SamiTime',
      sources: {
        cycle,
        corrections,
        exceptions,
        visits,
        activities,
        school,
        pickups,
        sportsActivities,
        activityExceptions,
        availability,
      },
    });
  } catch (err) {
    rangeError = err.message;
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://samitime.pages.dev';
  const safeShareData = previewData
    ? buildCalendarExportData({
        period,
        anchorDate: calendarUi.selectedDate || todayStr,
        year: calendarUi.year || tYear,
        month: calendarUi.month || tMonth,
        customStart,
        customEnd,
        audience: 'family',
        isHouseholdOwner: false,
        householdName: state.activeHousehold?.name || 'SamiTime',
        sources: {
          cycle: null,
          exceptions: [],
          visits,
          activities,
          school,
          pickups,
          sportsActivities,
          activityExceptions,
          availability: [],
        },
      })
    : null;
  const waText = safeShareData
    ? buildCalendarWhatsAppSummary(safeShareData, { appUrl: `${origin}/#/calendario` })
    : '';
  const waHref = waText ? `https://wa.me/?text=${encodeURIComponent(waText)}` : '#';

  return `
    <div class="modal-backdrop" id="export-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="export-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">${iconSvg('download', 14)} Exportar y compartir</span>
            <h2 id="export-modal-title" class="card-title" style="margin-top:6px;">Exportar calendario</h2>
          </div>
          <button type="button" class="icon-btn" id="btn-close-export-modal" aria-label="Cerrar">✕</button>
        </div>

        <div class="form-stack">
          <div class="field">
            <label class="field-label" for="export-period-select">Período a exportar</label>
            <select class="field-input" id="export-period-select" name="period">
              ${EXPORT_PERIODS.map(
                (p) => `<option value="${p.id}" ${period === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
              ).join('')}
            </select>
          </div>

          ${
            period === 'custom'
              ? `
                <div class="grid-2">
                  <div class="field">
                    <label class="field-label" for="export-custom-start">Desde</label>
                    <input class="field-input" id="export-custom-start" type="date" value="${escapeHtml(customStart)}" />
                  </div>
                  <div class="field">
                    <label class="field-label" for="export-custom-end">Hasta</label>
                    <input class="field-input" id="export-custom-end" type="date" value="${escapeHtml(customEnd)}" />
                  </div>
                </div>
              `
              : ''
          }

          ${
            isOwner
              ? `
                <div class="field">
                  <label class="field-label" for="export-audience-select">Destinatario y privacidad</label>
                  <select class="field-input" id="export-audience-select" name="audience">
                    ${EXPORT_AUDIENCES.map(
                      (a) => `<option value="${a.id}" ${audience === a.id ? 'selected' : ''}>${escapeHtml(a.label)}</option>`
                    ).join('')}
                  </select>
                  <span class="field-hint">
                    ${
                      audience === 'family'
                        ? 'Los turnos laborales privados del propietario NO aparecen en esta exportación.'
                        : 'Solo para tu archivo personal. Al compartir por WhatsApp se omitirán siempre tus turnos laborales.'
                    }
                  </span>
                </div>
              `
              : `
                <div class="alert-box status-success">
                  Exportación familiar: incluye visitas, colegio, retiros y actividades deportivas.
                </div>
              `
          }

          ${
            rangeError
              ? `<div class="alert-box status-error">${escapeHtml(rangeError)}</div>`
              : previewData
              ? `
                <div class="info-list" id="export-preview-summary">
                  <div class="info-row">
                    <span class="info-key">Período</span>
                    <span class="info-val">${escapeHtml(previewData.periodLabel)} (${previewData.stats.totalDays} días)</span>
                  </div>
                  <div class="info-row">
                    <span class="info-key">Contenido</span>
                    <span class="info-val">
                      ${previewData.stats.confirmedVisits} confirmadas · ${previewData.stats.proposedVisits} propuestas · ${previewData.stats.schoolEvents} colegio · ${previewData.stats.soccerEvents} fútbol
                    </span>
                  </div>
                </div>
              `
              : ''
          }

          <div class="grid-2">
            <button type="button" class="btn btn-primary btn-block" id="btn-export-pdf" ${exportUi.busy || rangeError ? 'disabled' : ''}>
              ${iconSvg('download', 18)}
              <span>${exportUi.busy === 'pdf' ? 'Generando PDF…' : 'Descargar PDF'}</span>
            </button>
            <button type="button" class="btn btn-secondary btn-block" id="btn-export-png" ${exportUi.busy || rangeError ? 'disabled' : ''}>
              ${iconSvg('download', 18)}
              <span>${exportUi.busy === 'png' ? 'Generando PNG…' : 'Descargar PNG'}</span>
            </button>
          </div>

          <hr style="border:0;border-top:1px solid var(--border-subtle);width:100%;margin:2px 0;" />

          <h3 class="card-title" style="font-size:0.98rem;">Compartir por WhatsApp</h3>
          <p class="card-muted" style="font-size:0.86rem;">
            Nunca envía mensajes ni información laboral privada automáticamente. Siempre revisas y confirmas antes de enviar.
          </p>

          <div class="grid-2">
            <button type="button" class="btn btn-soft btn-block" id="btn-share-calendar-wa" ${exportUi.busy || rangeError ? 'disabled' : ''}>
              ${iconSvg('share', 18)}
              <span>${exportUi.busy === 'share' ? 'Preparando…' : 'Compartir imagen calendario'}</span>
            </button>
            <a
              href="${waHref}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-outline btn-block ${rangeError ? 'disabled' : ''}"
              id="btn-open-wa-calendar-text"
            >
              Abrir resumen en WhatsApp
            </a>
          </div>

          ${
            exportUi.lastFallbackNotice
              ? `
                <div class="alert-box status-warning" id="export-fallback-notice">
                  ${escapeHtml(exportUi.lastFallbackNotice)}
                </div>
              `
              : ''
          }
        </div>
      </div>
    </div>
  `;
}
