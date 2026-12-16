import { escapeHtml, iconSvg } from '../icons.js';

export const MAIN_SECTIONS = [
  { id: 'inicio', label: 'Inicio', icon: 'home' },
  { id: 'calendario', label: 'Calendario', icon: 'calendar' },
  { id: 'visitas', label: 'Visitas', icon: 'visits' },
  { id: 'turnos', label: 'Mis turnos', icon: 'shifts' },
];

function getVisibleSections(state) {
  const isMemberNonOwner = Boolean(state?.isSharedActive && state?.isHouseholdOwner === false);
  if (isMemberNonOwner) {
    return MAIN_SECTIONS.filter((item) => item.id !== 'turnos');
  }
  return MAIN_SECTIONS;
}

export function renderSidebar(state) {
  const displayName =
    state.profile?.display_name ||
    state.profile?.full_name ||
    state.session?.user?.email?.split('@')[0] ||
    'Usuario';

  const navButtons = getVisibleSections(state).map(
    (item) => `
      <button
        type="button"
        class="sidebar-link ${state.route === item.id ? 'active' : ''}"
        data-nav="${item.id}"
        aria-current="${state.route === item.id ? 'page' : 'false'}"
      >
        ${iconSvg(item.icon, 20)}
        <span>${item.label}</span>
      </button>
    `
  ).join('');

  const isOwner = state.isHouseholdOwner !== false;
  const modeLabel = state.isSharedActive
    ? isOwner
      ? 'Modo compartido · Propietario'
      : 'Modo compartido · Miembro'
    : 'Modo individual';

  return `
    <aside class="sidebar-rail" aria-label="Menú principal">
      <div class="brand-mark">
        <div class="brand-emblem">${iconSvg('clock', 20)}</div>
        <div class="brand-title-wrap">
          <span class="brand-name">SamiTime</span>
          <span class="brand-subtitle">${modeLabel}</span>
        </div>
      </div>

      <nav class="sidebar-nav" aria-label="Secciones principales">
        ${navButtons}
      </nav>

      <div class="sidebar-footer">
        <button
          type="button"
          class="sidebar-link ${state.route === 'configuracion' ? 'active' : ''}"
          data-nav="configuracion"
          aria-current="${state.route === 'configuracion' ? 'page' : 'false'}"
        >
          ${iconSvg('settings', 20)}
          <span>Configuración (${escapeHtml(displayName)})</span>
        </button>
      </div>
    </aside>
  `;
}

export function renderTopBar(state) {
  const isDark = state.theme === 'dark';
  const displayName =
    state.profile?.display_name ||
    state.profile?.full_name ||
    state.session?.user?.email?.split('@')[0] ||
    'Perfil';

  const isOwner = state.isHouseholdOwner !== false;
  const topModeLabel = state.isSharedActive
    ? isOwner
      ? 'Compartido · Dueño'
      : 'Compartido · Miembro'
    : 'Individual';
  const unreadCount = (state.notifications?.items || []).filter((n) => !n.read_at).length;

  return `
    <header class="topbar">
      <div class="brand-mark">
        <div class="brand-emblem">${iconSvg('clock', 20)}</div>
        <div class="brand-title-wrap">
          <span class="brand-name">SamiTime</span>
          <span class="brand-subtitle">${topModeLabel}</span>
        </div>
      </div>

      <div class="topbar-actions">
        ${
          state.appLock?.configured
            ? `
              <button
                type="button"
                class="icon-btn"
                id="btn-lock-app"
                aria-label="Bloquear aplicación con patrón"
                title="Bloquear pantalla"
              >
                ${iconSvg('lock', 18)}
                <span class="hide-xs">Bloquear</span>
              </button>
            `
            : ''
        }

        <button
          type="button"
          class="icon-btn notif-bell-btn"
          id="btn-open-notifications"
          aria-label="Notificaciones (${unreadCount} sin leer)"
          title="Notificaciones"
        >
          ${iconSvg('bell', 18)}
          ${unreadCount > 0 ? `<span class="notif-badge" id="notif-unread-badge">${unreadCount > 99 ? '99+' : unreadCount}</span>` : ''}
        </button>

        <button
          type="button"
          class="icon-btn"
          id="btn-theme-toggle"
          aria-label="${isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}"
          title="${isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}"
        >
          ${iconSvg(isDark ? 'sun' : 'moon', 18)}
          <span class="hide-xs">${isDark ? 'Claro' : 'Oscuro'}</span>
        </button>

        <button
          type="button"
          class="icon-btn topbar-user-btn ${state.route === 'configuracion' ? 'active' : ''}"
          data-nav="configuracion"
          id="btn-open-settings"
          aria-label="Abrir perfil y configuración"
        >
          ${iconSvg('user', 18)}
          <span class="topbar-user-name">${escapeHtml(displayName)}</span>
        </button>
      </div>
    </header>
  `;
}

export function renderBottomNav(state) {
  const sections = getVisibleSections(state);
  const items = sections.map(
    (item) => `
      <button
        type="button"
        class="nav-item ${state.route === item.id ? 'active' : ''}"
        data-nav="${item.id}"
        aria-current="${state.route === item.id ? 'page' : 'false'}"
      >
        ${iconSvg(item.icon, 22)}
        <span>${item.label}</span>
      </button>
    `
  ).join('');

  return `
    <nav class="bottom-nav" style="grid-template-columns:repeat(${sections.length}, 1fr);" aria-label="Navegación principal móvil">
      ${items}
    </nav>
  `;
}
