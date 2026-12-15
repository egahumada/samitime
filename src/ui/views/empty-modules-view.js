import { iconSvg } from '../icons.js';

export function renderEmptyVisitsView() {
  return `
    <section class="content-area" data-view="visitas">
      <div class="page-header">
        <span class="page-eyebrow">Sección • Visitas</span>
        <h1 class="page-title">Visitas</h1>
        <p class="page-lead">
          Aquí coordinarás visitas y recordatorios compartidos en una etapa posterior.
        </p>
      </div>

      <article class="card empty-state-card" data-empty-module="visitas">
        <div class="empty-state-icon">${iconSvg('visits', 30)}</div>
        <h2 class="empty-state-title">Sin visitas registradas todavía</h2>
        <p class="empty-state-desc">
          Tener días libres en Mis turnos no crea visitas automáticamente. Las visitas se administrarán exclusivamente desde este módulo en la siguiente etapa.
        </p>
        <button type="button" class="btn btn-soft" data-nav="inicio">
          ${iconSvg('home', 20)}
          <span>Volver a Inicio</span>
        </button>
      </article>
    </section>
  `;
}
