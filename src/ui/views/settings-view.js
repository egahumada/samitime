import { getSupabaseConfig } from '../../config.js';
import { escapeHtml, iconSvg } from '../icons.js';

export function renderSettingsView(state) {
  const cfg = getSupabaseConfig();
  const profile = state.profile || {};
  const userEmail = state.session?.user?.email || profile.email || '—';
  const household = state.households?.[0] || null;
  const isLight = state.theme !== 'dark';

  return `
    <section class="content-area" data-view="configuracion">
      <div class="page-header">
        <span class="page-eyebrow">Perfil y ajustes</span>
        <h1 class="page-title">Configuración</h1>
        <p class="page-lead">
          Administra tu perfil individual, apariencia visual, instalación PWA y seguridad de acceso.
        </p>
      </div>

      <div class="grid-2">
        <article class="card">
          <h2 class="card-title">Tu perfil (Modo individual)</h2>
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
        <article class="card">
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

        <article class="card">
          <h2 class="card-title">Seguridad y sesión</h2>
          <p class="card-muted">
            Tu sesión se valida contra Supabase Auth con persistencia segura. Al cerrar sesión se revoca el token y se limpia el estado local.
          </p>
          <button type="button" id="btn-logout" class="btn btn-danger btn-block">
            ${iconSvg('logout', 20)}
            <span>Cerrar sesión</span>
          </button>
        </article>
      </div>
    </section>
  `;
}
