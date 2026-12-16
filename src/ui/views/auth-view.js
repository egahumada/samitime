import { getSupabaseConfig } from '../../config.js';
import { escapeHtml, iconSvg } from '../icons.js';
import { renderSamiAvatar } from '../components/sami-companion.js';

export function renderAuthView(state, authUi = {}) {
  const mode = state.recoveryMode ? 'update-password' : authUi.mode || 'login';
  const isDark = state.theme === 'dark';
  const cfg = getSupabaseConfig();
  const feedback = authUi.feedback || null;
  const samiStateKey = authUi.busy
    ? 'pensando'
    : feedback?.type === 'error'
    ? 'esperando'
    : mode === 'signup'
    ? 'felicidad'
    : 'saludo';

  const formContent =
    mode === 'update-password'
      ? `
        <form id="form-update-password" class="form-stack">
          <div class="alert-box status-success">
            Enlace de recuperación verificado. Define tu nueva contraseña para continuar.
          </div>
          <div class="field">
            <label class="field-label" for="auth-new-password">Nueva contraseña</label>
            <input
              class="field-input"
              id="auth-new-password"
              name="newPassword"
              type="password"
              minlength="6"
              autocomplete="new-password"
              required
              placeholder="Mínimo 6 caracteres"
            />
          </div>
          <button type="submit" class="btn btn-primary btn-block" ${authUi.busy ? 'disabled' : ''}>
            ${authUi.busy ? 'Guardando…' : 'Guardar nueva contraseña'}
          </button>
        </form>
      `
      : mode === 'signup'
      ? `
        <form id="form-signup" class="form-stack">
          <div class="field">
            <label class="field-label" for="signup-name">Nombre</label>
            <input
              class="field-input"
              id="signup-name"
              name="fullName"
              type="text"
              autocomplete="name"
              required
              placeholder="Ej. Camila Pérez"
            />
          </div>
          <div class="field">
            <label class="field-label" for="signup-email">Correo electrónico</label>
            <input
              class="field-input"
              id="signup-email"
              name="email"
              type="email"
              autocomplete="email"
              required
              placeholder="nombre@correo.com"
            />
          </div>
          <div class="field">
            <label class="field-label" for="signup-password">Contraseña</label>
            <input
              class="field-input"
              id="signup-password"
              name="password"
              type="password"
              minlength="6"
              autocomplete="new-password"
              required
              placeholder="Mínimo 6 caracteres"
            />
          </div>
          <button type="submit" class="btn btn-primary btn-block" ${authUi.busy ? 'disabled' : ''}>
            ${authUi.busy ? 'Creando cuenta…' : 'Crear cuenta en modo individual'}
          </button>
        </form>
      `
      : mode === 'recover'
      ? `
        <form id="form-recover" class="form-stack">
          <p class="card-muted">
            Te enviaremos un enlace seguro a tu correo para recuperar el acceso a SamiTime.
          </p>
          <div class="field">
            <label class="field-label" for="recover-email">Correo electrónico</label>
            <input
              class="field-input"
              id="recover-email"
              name="email"
              type="email"
              autocomplete="email"
              value="${escapeHtml(authUi.email || '')}"
              required
              placeholder="nombre@correo.com"
            />
          </div>
          <button type="submit" class="btn btn-primary btn-block" ${authUi.busy ? 'disabled' : ''}>
            ${authUi.busy ? 'Enviando enlace…' : 'Enviar enlace de recuperación'}
          </button>
        </form>
      `
      : `
        <form id="form-login" class="form-stack">
          <div class="field">
            <label class="field-label" for="login-email">Correo electrónico</label>
            <input
              class="field-input"
              id="login-email"
              name="email"
              type="email"
              autocomplete="email"
              value="${escapeHtml(authUi.email || '')}"
              required
              placeholder="nombre@correo.com"
            />
          </div>
          <div class="field">
            <label class="field-label" for="login-password">Contraseña</label>
            <input
              class="field-input"
              id="login-password"
              name="password"
              type="password"
              autocomplete="current-password"
              required
              placeholder="Tu contraseña"
            />
          </div>
          <label class="checkbox-row">
            <input type="checkbox" id="login-remember" name="remember" checked />
            <span>Mantener sesión iniciada de forma segura</span>
          </label>
          <button type="submit" class="btn btn-primary btn-block" ${authUi.busy ? 'disabled' : ''}>
            ${authUi.busy ? 'Ingresando…' : 'Iniciar sesión'}
          </button>
          ${
            authUi.canResend
              ? `
                <button type="button" id="btn-resend-confirmation" class="btn btn-soft btn-block" ${authUi.busy ? 'disabled' : ''}>
                  Reenviar correo de confirmación
                </button>
              `
              : ''
          }
        </form>
      `;

  return `
    <main class="auth-screen">
      <div class="auth-topbar">
        <div class="brand-mark">
          <div class="brand-emblem">${iconSvg('clock', 20)}</div>
          <div class="brand-title-wrap">
            <span class="brand-name">SamiTime</span>
            <span class="brand-subtitle">Organización personal y familiar</span>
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

      <section class="card auth-card" aria-label="Acceso a SamiTime">
        <div class="auth-sami-banner">
          <div class="auth-sami-avatar">
            ${renderSamiAvatar({ stateKey: samiStateKey, alt: 'Sami te da la bienvenida', size: 'sm' })}
          </div>
          <div class="page-header" style="gap:4px;">
            <span class="page-eyebrow">${iconSvg('shield', 15)} Acceso seguro Supabase</span>
            <h1 class="page-title">Bienvenido a SamiTime</h1>
            <p class="page-lead">
              Organiza turnos, visitas y actividades en un solo lugar.
            </p>
          </div>
        </div>

        ${
          authUi.hasPendingInvite
            ? `
              <div class="alert-box status-success">
                Tienes una invitación familiar pendiente. Inicia sesión o crea tu cuenta con el correo invitado para revisarla.
              </div>
            `
            : ''
        }

        ${
          !state.recoveryMode
            ? `
            <div class="auth-tabs" role="tablist" aria-label="Opciones de acceso">
              <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" data-auth-mode="login">
                Entrar
              </button>
              <button type="button" class="auth-tab ${mode === 'signup' ? 'active' : ''}" data-auth-mode="signup">
                Crear cuenta
              </button>
              <button type="button" class="auth-tab ${mode === 'recover' ? 'active' : ''}" data-auth-mode="recover">
                Recuperar
              </button>
            </div>
          `
            : ''
        }

        ${
          feedback
            ? `<div class="alert-box ${
                feedback.type === 'error'
                  ? 'status-error'
                  : feedback.type === 'warning'
                  ? 'status-warning'
                  : 'status-success'
              }" role="alert">${escapeHtml(feedback.text)}</div>`
            : ''
        }

        ${formContent}

        <details class="config-details" ${!cfg.configured ? 'open' : ''}>
          <summary>
            <span>Conexión Supabase ${cfg.configured ? '• Configurada' : '• Pendiente'}</span>
          </summary>
          <form id="form-supabase-config" class="form-stack">
            <div class="field">
              <label class="field-label" for="cfg-supabase-url">Project URL</label>
              <input
                class="field-input"
                id="cfg-supabase-url"
                name="supabaseUrl"
                type="url"
                value="${escapeHtml(cfg.supabaseUrl)}"
                placeholder="https://tu-proyecto.supabase.co"
                required
              />
            </div>
            <div class="field">
              <label class="field-label" for="cfg-supabase-anon">Clave pública (anon / publishable)</label>
              <input
                class="field-input"
                id="cfg-supabase-anon"
                name="supabaseAnonKey"
                type="text"
                value="${escapeHtml(cfg.supabaseAnonKey)}"
                placeholder="eyJ..."
                required
              />
              <span class="field-hint">
                Usa solo la clave pública anon. Nunca ingreses service_role en la app.
              </span>
            </div>
            <button type="submit" class="btn btn-soft btn-block">
              Guardar y probar conexión
            </button>
          </form>
        </details>
      </section>
    </main>
  `;
}
