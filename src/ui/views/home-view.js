import { escapeHtml, iconSvg } from '../icons.js';

export function renderHomeView(state) {
  const displayName =
    state.profile?.display_name ||
    state.profile?.full_name ||
    state.session?.user?.email?.split('@')[0] ||
    'Sami';

  const personalHousehold = state.households?.[0] || null;
  const connOk = state.supabaseStatus?.ok;

  return `
    <section class="content-area" data-view="inicio">
      <div class="page-header">
        <span class="page-eyebrow">Etapa 1 • Fundación</span>
        <h1 class="page-title">Hola, ${escapeHtml(displayName)}</h1>
        <p class="page-lead">
          Tu espacio en SamiTime está listo en modo individual y protegido con Supabase.
        </p>
      </div>

      <div class="grid-2">
        <article class="card card-hero">
          <div class="card-header">
            <h2 class="card-title">Espacio activo</h2>
            <span class="status-pill status-success">Modo individual</span>
          </div>
          <p class="card-muted">
            ${escapeHtml(personalHousehold?.name || 'Mi espacio personal')} está configurado como tu hogar base. En etapas futuras podrás invitar a tu familia de forma segura.
          </p>
          <button type="button" class="btn btn-hero" data-nav="configuracion">
            ${iconSvg('settings', 20)}
            <span>Ver perfil y configuración</span>
          </button>
        </article>

        <article
          class="card"
          aria-label="Espacio reservado para el personaje Anime de Sami"
        >
          <div class="card-header">
            <h2 class="card-title">Compañero Sami</h2>
            <span class="status-pill status-warning">Etapa futura</span>
          </div>
          <div id="sami-character-slot" class="sami-reserved-slot" data-character-status="reserved">
            <span class="sami-slot-badge">${iconSvg('frame', 16)} Espacio reservado</span>
            <p class="sami-slot-title">Espacio reservado para Sami</p>
            <p class="sami-slot-desc">
              Aquí se ubicará el personaje Anime oficial de Sami cuando sea definido en una etapa posterior.
            </p>
          </div>
        </article>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Secciones principales</h2>
          <span class="status-pill ${connOk ? 'status-success' : 'status-warning'}">
            ${escapeHtml(state.supabaseStatus?.message || 'Estado pendiente')}
          </span>
        </div>

        <div class="grid-3">
          <button type="button" class="action-tile" data-nav="calendario">
            <span class="action-tile-icon">${iconSvg('calendar', 24)}</span>
            <span>
              <span class="action-tile-title">Calendario</span>
              <span class="action-tile-sub">Estado vacío • Próximamente</span>
            </span>
          </button>

          <button type="button" class="action-tile" data-nav="visitas">
            <span class="action-tile-icon">${iconSvg('visits', 24)}</span>
            <span>
              <span class="action-tile-title">Visitas</span>
              <span class="action-tile-sub">Estado vacío • Próximamente</span>
            </span>
          </button>

          <button type="button" class="action-tile" data-nav="turnos">
            <span class="action-tile-icon">${iconSvg('shifts', 24)}</span>
            <span>
              <span class="action-tile-title">Mis turnos</span>
              <span class="action-tile-sub">Estado vacío • Próximamente</span>
            </span>
          </button>
        </div>
      </div>
    </section>
  `;
}
