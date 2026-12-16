import { escapeHtml, iconSvg } from '../icons.js';
import { renderPatternPad } from '../components/pattern-pad.js';
import { renderSamiAvatar } from '../components/sami-companion.js';

export function renderLockView(state, lockUiState = {}) {
  const isDark = state.theme === 'dark';
  const displayName =
    state.profile?.display_name ||
    state.profile?.full_name ||
    state.session?.user?.email?.split('@')[0] ||
    'Usuario';
  const email = state.session?.user?.email || '';
  const feedback = lockUiState.feedback || null;
  const busy = Boolean(lockUiState.busy);
  const samiState = busy ? 'pensando' : feedback?.type === 'error' ? 'esperando' : 'saludo';
  const lockReasonText =
    lockUiState.reason === 'inactivity'
      ? 'Se bloqueó automáticamente por inactividad para proteger tu agenda.'
      : 'Dibuja tu patrón 3×3 para desbloquear tu agenda familiar.';

  return `
    <main class="auth-screen lock-screen-shell" id="app-lock-screen" data-view="lock">
      <div class="auth-topbar">
        <div class="brand-mark">
          <div class="brand-emblem">${iconSvg('lock', 20)}</div>
          <div class="brand-title-wrap">
            <span class="brand-name">SamiTime</span>
            <span class="brand-subtitle">Acceso protegido</span>
          </div>
        </div>
        <button
          type="button"
          class="icon-btn"
          id="btn-theme-toggle"
          aria-label="${isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}"
        >
          ${iconSvg(isDark ? 'sun' : 'moon', 18)}
          <span>${isDark ? 'Claro' : 'Oscuro'}</span>
        </button>
      </div>

      <section class="card auth-card lock-screen-card" aria-labelledby="lock-screen-title">
        <div class="lock-user-banner">
          <div class="lock-sami-avatar">
            ${renderSamiAvatar({ stateKey: samiState, alt: 'Sami protegiendo tu sesión', size: 'sm' })}
          </div>
          <div>
            <span class="page-eyebrow">${iconSvg('shield', 14)} Sesión protegida</span>
            <h1 class="page-title" id="lock-screen-title" style="font-size:1.35rem;margin-top:4px;">
              Hola, ${escapeHtml(displayName)}
            </h1>
            ${email ? `<p class="card-muted" style="margin:2px 0 0;font-size:0.86rem;">${escapeHtml(email)}</p>` : ''}
          </div>
        </div>

        <p class="card-muted" style="margin:0;">
          ${escapeHtml(lockReasonText)} Tu sesión de Supabase sigue segura.
        </p>

        <div
          id="lock-feedback"
          class="alert-box ${feedback ? (feedback.type === 'error' ? 'status-error' : 'status-success') : 'sr-only'}"
          role="status"
          aria-live="polite"
        >
          ${feedback ? escapeHtml(feedback.text) : ''}
        </div>

        ${renderPatternPad({
          idPrefix: 'lock-pattern',
          ariaLabel: 'Patrón de desbloqueo de SamiTime',
        })}

        <div class="lock-actions-stack">
          <button type="button" class="btn btn-primary btn-block" id="btn-verify-pattern" ${busy ? 'disabled' : ''}>
            ${iconSvg('unlock', 18)}
            <span>${busy ? 'Verificando...' : 'Desbloquear con patrón'}</span>
          </button>
          <button type="button" class="btn btn-outline btn-block" id="btn-lock-logout" ${busy ? 'disabled' : ''}>
            ${iconSvg('logout', 18)}
            <span>Cerrar sesión e ingresar con correo</span>
          </button>
        </div>
      </section>
    </main>
  `;
}
