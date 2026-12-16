import { detectBrowserNotificationSupport, getNotificationCategoryLabel } from '../../domain/notifications.js';
import { formatDateShort } from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';

function getCategoryPillClass(category) {
  if (category === 'visit_confirmed' || category === 'upcoming_visit') return 'event-visit-confirmed';
  if (category === 'new_proposal' || category === 'change_request') return 'event-visit-proposed';
  if (category === 'visit_cancelled' || category === 'proposal_response') return 'event-visit-muted';
  if (category === 'relevant_activity') return 'event-training';
  return 'event-other';
}

export function renderNotificationsModal(state, uiState = {}) {
  if (!uiState?.open) return '';

  const items = state.notifications?.items || [];
  const unreadCount = items.filter((n) => !n.read_at).length;
  const support = detectBrowserNotificationSupport();

  return `
    <div class="modal-backdrop" id="notifications-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="notifications-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">${iconSvg('bell', 14)} Avisos internos</span>
            <h2 id="notifications-modal-title" class="card-title" style="margin-top:6px;">
              Notificaciones ${unreadCount > 0 ? `(${unreadCount} nuevas)` : ''}
            </h2>
          </div>
          <button type="button" class="icon-btn" id="btn-close-notifications" aria-label="Cerrar notificaciones">✕</button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center;">
          ${
            unreadCount > 0
              ? `<button type="button" class="btn btn-soft btn-sm" id="btn-mark-all-notifs-read">Marcar todas como leídas</button>`
              : `<span class="field-hint">Estás al día con tus notificaciones.</span>`
          }
          <button type="button" class="btn btn-outline btn-sm" id="btn-go-notif-prefs">
            Preferencias
          </button>
        </div>

        ${
          items.length === 0
            ? `
              <div class="alert-box status-success">
                No tienes notificaciones pendientes. Cuando haya propuestas, respuestas, cambios, confirmaciones o actividades relevantes aparecerán aquí.
              </div>
            `
            : `
              <div class="shift-list" id="notifications-list">
                ${items
                  .map((n) => {
                    const isUnread = !n.read_at;
                    const pillClass = getCategoryPillClass(n.category);
                    const catLabel = getNotificationCategoryLabel(n.category);
                    const datePart = n.event_date ? formatDateShort(n.event_date) : '';
                    const timePart = n.event_time ? n.event_time : '';

                    return `
                      <div class="notif-item ${isUnread ? 'is-unread' : ''}" data-notif-row="${escapeHtml(n.id)}">
                        <div class="notif-item-top">
                          <span class="ev-pill ${pillClass}">${escapeHtml(catLabel)}</span>
                          ${isUnread ? `<span class="notif-dot" aria-label="Sin leer">Nueva</span>` : ''}
                        </div>
                        <div class="notif-item-title">${escapeHtml(n.title)}</div>
                        ${n.body ? `<div class="notif-item-body">${escapeHtml(n.body)}</div>` : ''}
                        <div class="notif-item-meta">
                          ${datePart ? `<span>${escapeHtml(datePart)}${timePart ? ` · ${escapeHtml(timePart)}` : ''}</span>` : ''}
                        </div>
                        <div class="shift-row-actions" style="margin-top:4px;">
                          <button
                            type="button"
                            class="btn btn-primary btn-sm"
                            data-open-notif="${escapeHtml(n.id)}"
                          >
                            Abrir sección
                          </button>
                          ${
                            isUnread
                              ? `<button type="button" class="btn btn-outline btn-sm" data-read-notif="${escapeHtml(n.id)}">Marcar leída</button>`
                              : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }

        <div class="field-hint" style="border-top:1px solid var(--border-subtle);padding-top:10px;">
          ${escapeHtml(support.availabilityText)} Push con app cerrada: pendiente de configuración externa (VAPID / Edge Function).
        </div>
      </div>
    </div>
  `;
}
