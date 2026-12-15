import { INVITATION_STATUS_META } from '../../domain/household.js';
import { formatDateLong } from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';

export function renderInviteModal(state, busy = false) {
  const invite = state.pendingInvite;
  if (!invite) return '';

  const userEmail = state.session?.user?.email || '';
  const statusMeta = INVITATION_STATUS_META[invite.status] || INVITATION_STATUS_META.pending;
  const canRespond = invite.found && invite.status === 'pending' && invite.email_matches;

  return `
    <div class="modal-backdrop" id="invite-response-backdrop" role="dialog" aria-modal="true" aria-labelledby="invite-modal-title">
      <div class="modal-card">
        <div class="card-header">
          <div>
            <span class="page-eyebrow">${iconSvg('visits', 15)} Invitación familiar</span>
            <h2 id="invite-modal-title" class="card-title" style="margin-top:6px;">
              ${invite.found ? escapeHtml(invite.household_name || 'Hogar SamiTime') : 'Invitación no válida'}
            </h2>
          </div>
          <button type="button" class="icon-btn" id="btn-close-invite-modal" aria-label="Cerrar">✕</button>
        </div>

        ${
          !invite.found
            ? `
              <div class="alert-box status-error">
                ${escapeHtml(invite.reason || 'No se encontró esta invitación o el enlace no es válido.')}
              </div>
              <button type="button" id="btn-dismiss-invite" class="btn btn-soft btn-block">Cerrar</button>
            `
            : `
              <div class="info-list">
                <div class="info-row">
                  <span class="info-key">Invita</span>
                  <span class="info-val">${escapeHtml(invite.inviter_name || 'Administrador')}</span>
                </div>
                <div class="info-row">
                  <span class="info-key">Correo destinatario</span>
                  <span class="info-val">${escapeHtml(invite.invited_email)}</span>
                </div>
                <div class="info-row">
                  <span class="info-key">Estado</span>
                  <span class="ev-pill ${statusMeta.pillClass}">${escapeHtml(statusMeta.label)}</span>
                </div>
                ${
                  invite.expires_at
                    ? `
                      <div class="info-row">
                        <span class="info-key">Vigencia</span>
                        <span class="info-val">Hasta ${escapeHtml(formatDateLong(String(invite.expires_at).slice(0, 10)))}</span>
                      </div>
                    `
                    : ''
                }
              </div>

              <div class="alert-box status-success">
                <strong>Qué podrás hacer al aceptar:</strong> consultar y responder propuestas de visitas, ver visitas confirmadas, colegio y actividades deportivas. Los horarios laborales detallados permanecen privados.
              </div>

              ${
                !invite.email_matches
                  ? `
                    <div class="alert-box status-error">
                      Ingresaste con <strong>${escapeHtml(userEmail)}</strong>, pero esta invitación pertenece únicamente a <strong>${escapeHtml(invite.invited_email)}</strong>. Cierra sesión e ingresa con ese correo.
                    </div>
                  `
                  : invite.status !== 'pending'
                  ? `
                    <div class="alert-box status-warning">
                      Esta invitación ya no está pendiente (estado: ${escapeHtml(statusMeta.label)}).
                    </div>
                  `
                  : ''
              }

              ${
                canRespond
                  ? `
                    <div class="grid-2">
                      <button type="button" id="btn-accept-invite" class="btn btn-primary btn-block" ${busy ? 'disabled' : ''}>
                        ${busy ? 'Uniéndote…' : 'Aceptar invitación'}
                      </button>
                      <button type="button" id="btn-reject-invite" class="btn btn-danger btn-block" ${busy ? 'disabled' : ''}>
                        Rechazar
                      </button>
                    </div>
                  `
                  : `<button type="button" id="btn-dismiss-invite" class="btn btn-soft btn-block">Cerrar</button>`
              }
            `
        }
      </div>
    </div>
  `;
}
