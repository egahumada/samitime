import { getSupabaseConfig } from '../../config.js';
import {
  INVITATION_STATUS_META,
  SHIFT_SHARING_OPTIONS,
  buildInvitationLink,
  buildInvitationShareText,
} from '../../domain/household.js';
import {
  NOTIFICATION_CATEGORIES,
  detectBrowserNotificationSupport,
  normalizeNotificationPreferences,
} from '../../domain/notifications.js';
import { formatDateShort } from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';
import { renderPatternPad } from '../components/pattern-pad.js';

function renderPatternSetupModal(settingsUi) {
  if (!settingsUi?.patternModalOpen) return '';
  const step = settingsUi.patternStep === 2 ? 2 : 1;
  const feedback = settingsUi.patternFeedback || null;

  return `
    <div class="modal-backdrop" id="pattern-setup-backdrop">
      <div class="modal-card" id="pattern-setup-modal" role="dialog" aria-modal="true" aria-labelledby="pattern-setup-title">
        <div class="modal-header">
          <div>
            <span class="page-eyebrow">Seguridad del dispositivo</span>
            <h2 class="card-title" id="pattern-setup-title" style="margin-top:4px;">
              ${step === 1 ? 'Paso 1 de 2 · Dibuja tu nuevo patrón' : 'Paso 2 de 2 · Confirma tu patrón'}
            </h2>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="btn-close-pattern-setup">Cerrar</button>
        </div>

        <p class="card-muted" style="margin:0;">
          ${
            step === 1
              ? 'Une al menos 4 puntos en la cuadrícula 3×3. Solo se guarda un hash SHA-256 cifrado en este dispositivo.'
              : 'Dibuja exactamente el mismo patrón otra vez para activarlo.'
          }
        </p>

        <div
          id="setup-pattern-feedback"
          class="alert-box ${feedback ? (feedback.type === 'error' ? 'status-error' : 'status-success') : 'sr-only'}"
          role="status"
          aria-live="polite"
        >
          ${feedback ? escapeHtml(feedback.text) : ''}
        </div>

        ${renderPatternPad({
          idPrefix: 'setup-pattern',
          ariaLabel: step === 1 ? 'Dibujar nuevo patrón 3 por 3' : 'Confirmar patrón 3 por 3',
        })}

        <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
          ${
            step === 2
              ? `<button type="button" class="btn btn-outline" id="btn-setup-pattern-back">Volver al paso 1</button>`
              : ''
          }
          <button type="button" class="btn btn-primary" id="btn-setup-pattern-confirm">
            ${step === 1 ? 'Continuar con este patrón' : 'Guardar y activar patrón'}
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderSettingsView(state, settingsUi = {}, samiRuntime = null) {
  const cfg = getSupabaseConfig();
  const profile = state.profile || {};
  const userEmail = state.session?.user?.email || profile.email || '—';
  const household = state.activeHousehold || state.households?.[0] || null;
  const isLight = state.theme !== 'dark';
  const isOwner = state.isHouseholdOwner !== false;
  const isSharedActive = Boolean(state.isSharedActive);

  const members = state.householdAccess?.members || [];
  const invitations = state.householdAccess?.invitations || [];
  const activeMembers = members.filter((m) => m.status === 'active');
  const pendingInvitations = invitations.filter((i) => i.status === 'pending');

  const activeCycle = state.shifts?.cycle || null;
  const currentSharingMode = activeCycle?.shift_sharing_mode || 'full_calendar';
  const wantsSharedFlow = isSharedActive || settingsUi.selectedMode === 'family' || pendingInvitations.length > 0;
  const notifPrefs = normalizeNotificationPreferences(state.notifications?.preferences);
  const notifSupport = detectBrowserNotificationSupport();

  const lastInvite = settingsUi.lastCreatedInvite || null;
  const lastInviteLink = lastInvite?.raw_token ? buildInvitationLink(lastInvite.raw_token) : '';
  const lastInviteWa = lastInviteLink
    ? `https://wa.me/?text=${encodeURIComponent(
        buildInvitationShareText({
          inviterName: profile.display_name || profile.full_name || 'Papá',
          householdName: household?.name || 'SamiTime',
          inviteLink: lastInviteLink,
          expiresAt: lastInvite.expires_at,
        })
      )}`
    : '';

  return `
    <section class="content-area" data-view="configuracion">
      <div class="page-header">
        <span class="page-eyebrow">Perfil, modalidad y ajustes</span>
        <h1 class="page-title">Configuración</h1>
        <p class="page-lead">
          Administra tu perfil, modalidad individual o compartida, privacidad de turnos, tema e instalación PWA.
        </p>
      </div>

      <!-- MODALIDAD DE SAMITIME (SOLO PROPIETARIO) -->
      ${
        isOwner
          ? `
            <article class="card" id="card-samitime-mode">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Modalidad de SamiTime</h2>
                  <p class="card-muted">
                    La modalidad individual es predeterminada. El modo compartido se activa únicamente cuando la otra persona acepta tu invitación.
                  </p>
                </div>
                <span class="ev-pill ${isSharedActive ? 'event-visit-confirmed' : 'event-free'}">
                  ${isSharedActive ? 'Compartida activa' : 'Individual activa'}
                </span>
              </div>

              <div class="theme-switch-group" role="group" aria-label="Modalidad de SamiTime">
                <button
                  type="button"
                  class="theme-choice ${!wantsSharedFlow ? 'active' : ''}"
                  id="btn-mode-individual"
                >
                  ${iconSvg('user', 20)}
                  <span>A. Individual</span>
                </button>
                <button
                  type="button"
                  class="theme-choice ${wantsSharedFlow ? 'active' : ''}"
                  id="btn-mode-shared"
                >
                  ${iconSvg('visits', 20)}
                  <span>B. Compartida</span>
                </button>
              </div>

              <div class="info-list">
                <div class="info-row">
                  <span class="info-key">Estado actual</span>
                  <span class="info-val">
                    ${
                      isSharedActive
                        ? `Modo compartido activo (${activeMembers.length} miembros autorizados)`
                        : pendingInvitations.length > 0
                        ? 'Modo individual (esperando aceptación de invitación)'
                        : 'Modo individual (sin segunda cuenta requerida)'
                    }
                  </span>
                </div>
                <div class="info-row">
                  <span class="info-key">Tu rol en ${escapeHtml(household?.name || 'este hogar')}</span>
                  <span class="info-val">Propietario / Administrador</span>
                </div>
              </div>

              ${
                isSharedActive
                  ? `
                    <button type="button" id="btn-switch-individual" class="btn btn-danger btn-block">
                      Volver a modo individual
                    </button>
                    <span class="field-hint">
                      Revoca el acceso compartido conservando intactas todas tus visitas, actividades escolares, partidos e historial.
                    </span>
                  `
                  : ''
              }
            </article>
          `
          : ''
      }

      <!-- INVITAR Y GESTIONAR MIEMBROS (SOLO PROPIETARIO) -->
      ${
        isOwner && (wantsSharedFlow || isSharedActive || members.length > 1 || invitations.length > 0)
          ? `
            <article class="card" id="card-members-management">
              <h2 class="card-title">Gestión de miembros e invitaciones</h2>

              <form id="form-create-invitation" class="form-stack">
                <div class="field">
                  <label class="field-label" for="invite-email">Invitar por correo electrónico</label>
                  <input
                    class="field-input"
                    id="invite-email"
                    name="invitedEmail"
                    type="email"
                    placeholder="correo.invitado@ejemplo.com"
                    required
                  />
                  <span class="field-hint">
                    Se genera un token seguro de un solo uso vinculado exclusivamente a ese correo (vigencia 7 días, rol Miembro con permisos limitados). Podrás copiar o compartir el enlace por WhatsApp.
                  </span>
                </div>
                <button type="submit" class="btn btn-primary btn-block" ${settingsUi.busy ? 'disabled' : ''}>
                  ${settingsUi.busy ? 'Generando enlace…' : 'Generar enlace de invitación'}
                </button>
              </form>

              ${
                lastInviteLink
                  ? `
                    <div class="alert-box status-success" id="invite-link-box" style="display:flex;flex-direction:column;gap:8px;">
                      <strong>Enlace seguro generado para ${escapeHtml(lastInvite.invited_email)}:</strong>
                      <input class="field-input" id="generated-invite-link" type="text" readonly value="${escapeHtml(lastInviteLink)}" />
                      <div class="grid-2">
                        <button type="button" id="btn-copy-invite-link" class="btn btn-primary btn-sm">Copiar enlace</button>
                        <a href="${lastInviteWa}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">Compartir por WhatsApp</a>
                      </div>
                    </div>
                  `
                  : ''
              }

              <h3 class="card-title" style="font-size:0.98rem;">Miembros del hogar (${activeMembers.length} activos)</h3>
              <div class="shift-list">
                ${
                  members.length === 0
                    ? `<p class="field-hint">Solo tú perteneces a este espacio por ahora.</p>`
                    : members
                        .map((m) => {
                          const isMe = m.user_id === state.session?.user?.id;
                          const isActive = m.status === 'active';
                          return `
                            <div class="shift-row" data-member-row="${escapeHtml(m.user_id)}">
                              <div class="shift-row-main">
                                <span class="shift-row-date">
                                  ${escapeHtml(m.displayName)}${isMe ? ' (Tú)' : ''} · ${escapeHtml(m.role === 'owner' ? 'Propietario' : 'Miembro')}
                                </span>
                                <span class="shift-row-time">
                                  ${escapeHtml(m.email || '—')} · ${isActive ? `Desde ${escapeHtml(formatDateShort(String(m.joined_at || '').slice(0, 10)))}` : 'Acceso revocado'}
                                </span>
                              </div>
                              <div class="shift-row-actions">
                                <span class="ev-pill ${isActive ? 'event-visit-confirmed' : 'event-visit-muted'}">
                                  ${isActive ? 'Activo' : 'Revocado'}
                                </span>
                                ${
                                  isOwner && isActive && !isMe && m.role !== 'owner'
                                    ? `<button type="button" class="btn btn-danger btn-sm" data-revoke-member="${escapeHtml(m.user_id)}" data-revoke-name="${escapeHtml(m.displayName)}">Revocar acceso</button>`
                                    : ''
                                }
                              </div>
                            </div>
                          `;
                        })
                        .join('')
                }
              </div>

              ${
                invitations.length > 0
                  ? `
                    <h3 class="card-title" style="font-size:0.98rem;">Invitaciones (${invitations.length})</h3>
                    <div class="shift-list">
                      ${invitations
                        .map((inv) => {
                          const st = INVITATION_STATUS_META[inv.status] || INVITATION_STATUS_META.pending;
                          return `
                            <div class="shift-row" data-invitation-row="${escapeHtml(inv.id)}">
                              <div class="shift-row-main">
                                <span class="shift-row-date">${escapeHtml(inv.invited_email)}</span>
                                <span class="shift-row-time">
                                  Expira: ${escapeHtml(formatDateShort(String(inv.expires_at || '').slice(0, 10)))}
                                </span>
                              </div>
                              <div class="shift-row-actions">
                                <span class="ev-pill ${st.pillClass}">${escapeHtml(st.label)}</span>
                                ${
                                  isOwner && inv.status === 'pending'
                                    ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-invitation="${escapeHtml(inv.id)}">Cancelar</button>`
                                    : isOwner && inv.status !== 'accepted'
                                    ? `<button type="button" class="btn btn-soft btn-sm" data-reinvite-email="${escapeHtml(inv.invited_email)}">Volver a invitar</button>`
                                    : ''
                                }
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  `
                  : ''
              }
            </article>
          `
          : ''
      }

      <!-- PRIVACIDAD DE TURNOS LABORALES -->
      ${
        isOwner
          ? `
            <article class="card" id="card-shift-privacy">
              <div class="card-header">
                <h2 class="card-title">Visibilidad del calendario compartido</h2>
                <span class="ev-pill event-shift-morning">
                  ${iconSvg('shield', 14)}
                  ${
                    currentSharingMode === 'full_calendar'
                      ? 'Calendario completo'
                      : currentSharingMode === 'availability_only'
                      ? 'Solo disponibilidad'
                      : 'Privado'
                  }
                </span>
              </div>
              <p class="card-muted">
                Controla cómo visualizan tus turnos los miembros autorizados del grupo familiar. Aunque vean el calendario completo, nunca pueden editar ni crear turnos.
              </p>
              ${
                activeCycle
                  ? `
                    <form id="form-shift-privacy" class="form-stack">
                      <div class="field">
                        <label class="field-label" for="select-shift-sharing">Qué puede ver la otra persona en su calendario</label>
                        <select class="field-input" id="select-shift-sharing" name="shiftSharingMode">
                          ${SHIFT_SHARING_OPTIONS.map(
                            (opt) => `<option value="${opt.id}" ${currentSharingMode === opt.id ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`
                          ).join('')}
                        </select>
                      </div>
                      <button type="submit" class="btn btn-soft btn-block">Guardar privacidad de turnos</button>
                    </form>
                  `
                  : `<p class="field-hint">Configura primero tu ciclo 6×2 en Mis turnos para ajustar esta preferencia.</p>`
              }
            </article>
          `
          : ''
      }

      <!-- NOTIFICACIONES Y PREFERENCIAS (ETAPA 7) -->
      <article class="card" id="card-notification-preferences">
        <div class="card-header">
          <div>
            <h2 class="card-title">Notificaciones y avisos</h2>
            <p class="card-muted">
              Elige qué acontecimientos quieres recibir en tu bandeja interna de SamiTime. Nunca se muestran turnos laborales privados de otra persona.
            </p>
          </div>
          <span class="ev-pill event-visit-confirmed">${iconSvg('bell', 14)} Internas activas</span>
        </div>

        <form id="form-notification-preferences" class="form-stack">
          <div class="shift-list">
            ${NOTIFICATION_CATEGORIES.map(
              (cat) => `
                <label class="checkbox-row notif-pref-row" for="pref-${cat.id}">
                  <input
                    type="checkbox"
                    id="pref-${cat.id}"
                    name="${cat.id}"
                    ${notifPrefs[cat.id] ? 'checked' : ''}
                  />
                  <span>
                    <strong style="display:block;color:var(--text-primary);">${escapeHtml(cat.label)}</strong>
                    <span class="field-hint">${escapeHtml(cat.desc)}</span>
                  </span>
                </label>
              `
            ).join('')}
          </div>

          <button type="submit" class="btn btn-primary btn-block" ${settingsUi.busy ? 'disabled' : ''}>
            ${settingsUi.busy ? 'Guardando preferencias…' : 'Guardar preferencias de notificaciones'}
          </button>
        </form>

        <hr style="border:0;border-top:1px solid var(--border-subtle);width:100%;margin:4px 0;" />

        <div class="form-stack" id="browser-notif-permission-box">
          <h3 class="card-title" style="font-size:0.98rem;">Avisos del navegador y compatibilidad</h3>
          <div class="alert-box status-success">
            <strong>¿Para qué se usan?</strong> Si autorizas los avisos del navegador en este dispositivo, SamiTime podrá mostrarte alertas locales cuando llegue una propuesta, respuesta o recordatorio mientras tengas la app abierta. No se solicita este permiso automáticamente al abrir la app.
          </div>

          <div class="info-list">
            <div class="info-row">
              <span class="info-key">Notificaciones internas en SamiTime</span>
              <span class="info-val">Operativas en iPhone, Android y PC</span>
            </div>
            <div class="info-row">
              <span class="info-key">Estado permiso navegador</span>
              <span class="info-val" id="browser-notif-status-val">
                ${
                  notifSupport.permission === 'granted' && notifPrefs.browser_notifications_enabled
                    ? 'Autorizado y activo (app abierta)'
                    : notifSupport.permission === 'granted'
                    ? 'Permiso concedido (pausado en preferencias)'
                    : notifSupport.permission === 'denied'
                    ? 'Bloqueado en el navegador'
                    : notifSupport.permission === 'unsupported'
                    ? 'No disponible en este navegador'
                    : 'Sin solicitar aún'
                }
              </span>
            </div>
            <div class="info-row">
              <span class="info-key">Web Push con app cerrada</span>
              <span class="info-val">Pendiente de configuración externa (VAPID / Edge Function)</span>
            </div>
          </div>

          <p class="field-hint" style="margin:0;">${escapeHtml(notifSupport.availabilityText)}</p>

          ${
            notifSupport.hasNotificationApi && notifSupport.permission !== 'denied'
              ? `
                <button type="button" id="btn-enable-browser-notifs" class="btn btn-soft btn-block">
                  ${iconSvg('bell', 18)}
                  <span>${
                    notifSupport.permission === 'granted' && notifPrefs.browser_notifications_enabled
                      ? 'Avisos locales del navegador activos'
                      : 'Activar avisos del navegador en este dispositivo'
                  }</span>
                </button>
              `
              : ''
          }
        </div>
      </article>

      <div class="grid-2">
        <article class="card">
          <h2 class="card-title">Tu perfil</h2>
          <form id="form-profile" class="form-stack">
            <div class="field">
              <label class="field-label" for="profile-full-name">Nombre completo</label>
              <input
                class="field-input"
                id="profile-full-name"
                name="fullName"
                type="text"
                value="${escapeHtml(profile.full_name || '')}"
                placeholder="Tu nombre completo"
              />
            </div>
            <div class="field">
              <label class="field-label" for="profile-display-name">Nombre corto</label>
              <input
                class="field-input"
                id="profile-display-name"
                name="displayName"
                type="text"
                value="${escapeHtml(profile.display_name || '')}"
                placeholder="Cómo quieres que te salude SamiTime"
              />
            </div>
            <div class="info-list">
              <div class="info-row">
                <span class="info-key">Correo</span>
                <span class="info-val">${escapeHtml(userEmail)}</span>
              </div>
              <div class="info-row">
                <span class="info-key">Rol asignado</span>
                <span class="info-val">${isOwner ? 'Propietario' : 'Miembro (permisos limitados)'}</span>
              </div>
              <div class="info-row">
                <span class="info-key">Espacio activo</span>
                <span class="info-val">${escapeHtml(household?.name || 'Mi espacio personal')} (${escapeHtml(state.activeMode)})</span>
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-block">
              Guardar perfil
            </button>
          </form>
        </article>

        <article class="card">
          <h2 class="card-title">Apariencia y tema</h2>
          <p class="card-muted">
            El tema claro es el predeterminado con la paleta verde profundo, salvia y crema. Puedes cambiar al tema oscuro cuando prefieras.
          </p>
          <div class="theme-switch-group" role="group" aria-label="Selector de tema">
            <button
              type="button"
              class="theme-choice ${isLight ? 'active' : ''}"
              data-theme-choice="light"
              id="btn-theme-light"
            >
              ${iconSvg('sun', 20)}
              <span>Tema claro</span>
            </button>
            <button
              type="button"
              class="theme-choice ${!isLight ? 'active' : ''}"
              data-theme-choice="dark"
              id="btn-theme-dark"
            >
              ${iconSvg('moon', 20)}
              <span>Tema oscuro</span>
            </button>
          </div>

          <label class="toggle-row" for="chk-sami-visible" style="margin-top:8px;">
            <span>Mostrar compañero interactivo Sami</span>
            <input type="checkbox" id="chk-sami-visible" ${samiRuntime?.visible !== false ? 'checked' : ''} />
          </label>
          <label class="toggle-row" for="chk-sami-animations">
            <span>Activar animaciones suaves de Sami</span>
            <input type="checkbox" id="chk-sami-animations" ${samiRuntime?.userAnimationsSetting !== false ? 'checked' : ''} />
          </label>

          <hr style="border:0;border-top:1px solid var(--border-subtle);width:100%;margin:4px 0;" />

          <h2 class="card-title">Instalación PWA</h2>
          <div class="info-list">
            <div class="info-row">
              <span class="info-key">Service Worker</span>
              <span class="info-val">${state.pwa?.swRegistered ? 'Activo' : 'Pendiente'}</span>
            </div>
            <div class="info-row">
              <span class="info-key">Modo instalado</span>
              <span class="info-val">${state.pwa?.isStandalone ? 'Instalada' : 'Navegador web'}</span>
            </div>
          </div>
          ${
            state.pwa?.canInstall
              ? `
                <button type="button" id="btn-install-pwa" class="btn btn-secondary btn-block">
                  ${iconSvg('smartphone', 20)}
                  <span>Instalar SamiTime en este dispositivo</span>
                </button>
              `
              : state.pwa?.isIOS && !state.pwa?.isStandalone
              ? `
                <div class="alert-box status-success">
                  En iPhone/iPad: toca <strong>Compartir</strong> en Safari y elige <strong>Agregar a inicio</strong>.
                </div>
              `
              : `
                <p class="field-hint">
                  En Android o PC puedes instalar SamiTime desde el menú del navegador o el ícono de instalación en la barra de direcciones.
                </p>
              `
          }
        </article>
      </div>

      <div class="grid-2">
        ${
          isOwner
            ? `
              <article class="card" id="card-supabase-config">
                <div class="card-header">
                  <h2 class="card-title">Conexión Supabase</h2>
                  <span class="status-pill ${state.supabaseStatus?.ok ? 'status-success' : 'status-warning'}">
                    ${escapeHtml(state.supabaseStatus?.message || 'Sin verificar')}
                  </span>
                </div>
                <div class="info-list">
                  <div class="info-row">
                    <span class="info-key">Project URL</span>
                    <span class="info-val">${escapeHtml(cfg.supabaseUrl || 'No configurada')}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-key">Aislamiento RLS</span>
                    <span class="info-val">Activo por usuario / hogar</span>
                  </div>
                </div>
                <button type="button" id="btn-test-supabase" class="btn btn-soft btn-block">
                  Probar conexión ahora
                </button>
              </article>
            `
            : ''
        }

        <article class="card" id="card-pattern-lock">
          <div class="card-header">
            <h2 class="card-title">Bloqueo con patrón 3×3</h2>
            <span class="status-pill ${state.appLock?.configured ? 'status-success' : 'status-warning'}">
              ${state.appLock?.configured ? 'Activado' : 'Sin configurar'}
            </span>
          </div>
          <p class="card-muted">
            Protege el acceso rápido en este dispositivo con un patrón visual 3×3 vinculado a tu cuenta autenticada. No reemplaza tu contraseña de Supabase Auth.
          </p>
          ${
            state.appLock?.configured
              ? `
                <label class="toggle-row" for="chk-pattern-autolock">
                  <span>Pedir patrón al abrir SamiTime en este dispositivo</span>
                  <input type="checkbox" id="chk-pattern-autolock" ${state.appLock.autoLockOnStart ? 'checked' : ''} />
                </label>
                <div class="field">
                  <label class="field-label" for="select-pattern-inactivity">Bloqueo automático por inactividad</label>
                  <select class="field-input" id="select-pattern-inactivity">
                    <option value="0" ${Number(state.appLock.inactivityMinutes || 0) === 0 ? 'selected' : ''}>Desactivado</option>
                    <option value="2" ${Number(state.appLock.inactivityMinutes) === 2 ? 'selected' : ''}>Después de 2 minutos</option>
                    <option value="5" ${Number(state.appLock.inactivityMinutes) === 5 ? 'selected' : ''}>Después de 5 minutos</option>
                    <option value="15" ${Number(state.appLock.inactivityMinutes) === 15 ? 'selected' : ''}>Después de 15 minutos</option>
                  </select>
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                  <button type="button" id="btn-lock-now" class="btn btn-primary">
                    ${iconSvg('lock', 18)}
                    <span>Bloquear ahora</span>
                  </button>
                  <button type="button" id="btn-open-pattern-setup" class="btn btn-soft">
                    Cambiar patrón
                  </button>
                  <button type="button" id="btn-disable-pattern" class="btn btn-outline">
                    Desactivar patrón
                  </button>
                </div>
              `
              : `
                <button type="button" id="btn-open-pattern-setup" class="btn btn-soft btn-block">
                  ${iconSvg('lock', 18)}
                  <span>Configurar patrón de bloqueo 3×3</span>
                </button>
              `
          }
        </article>

        <article class="card" id="card-session-actions">
          <h2 class="card-title">Bloquear, cerrar sesión y salir de la PWA</h2>
          <div class="info-list">
            <div class="info-row">
              <span class="info-key">Bloquear aplicación</span>
              <span class="info-val">Pide patrón 3×3 sin cerrar tu sesión</span>
            </div>
            <div class="info-row">
              <span class="info-key">Cerrar sesión</span>
              <span class="info-val">Revoca el acceso y vuelve al correo</span>
            </div>
            <div class="info-row">
              <span class="info-key">Salir de la PWA</span>
              <span class="info-val">Cierra la ventana/app en tu sistema conservando tus datos</span>
            </div>
          </div>
          <button type="button" id="btn-logout" class="btn btn-danger btn-block">
            ${iconSvg('logout', 20)}
            <span>Cerrar sesión</span>
          </button>
        </article>
      </div>
      ${renderPatternSetupModal(settingsUi)}
    </section>
  `;
}
