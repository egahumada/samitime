import { iconSvg } from '../icons.js';

const EMPTY_MODULE_COPY = {
  calendario: {
    eyebrow: 'Sección • Calendario',
    title: 'Calendario',
    lead: 'Aquí organizarás tus fechas importantes, turnos y visitas en un mismo lugar.',
    icon: 'calendar',
    emptyTitle: 'Calendario aún sin eventos',
    emptyDesc:
      'Este módulo está preparado en estado vacío durante la Etapa 1. Su funcionalidad completa se construirá en etapas posteriores.',
  },
  visitas: {
    eyebrow: 'Sección • Visitas',
    title: 'Visitas',
    lead: 'Aquí coordinarás visitas y recordatorios compartidos cuando actives el modo familiar.',
    icon: 'visits',
    emptyTitle: 'Sin visitas registradas todavía',
    emptyDesc:
      'Este módulo permanece en estado vacío durante la Etapa 1 mientras consolidamos la base de acceso y seguridad.',
  },
  turnos: {
    eyebrow: 'Sección • Mis turnos',
    title: 'Mis turnos',
    lead: 'Aquí visualizarás tus turnos, horarios y bloques personales.',
    icon: 'shifts',
    emptyTitle: 'Aún no hay turnos cargados',
    emptyDesc:
      'La gestión completa de turnos se desarrollará en una etapa posterior tras aprobar la Etapa 1.',
  },
};

export function renderEmptyModuleView(route) {
  const copy = EMPTY_MODULE_COPY[route] || EMPTY_MODULE_COPY.calendario;

  return `
    <section class="content-area" data-view="${route}">
      <div class="page-header">
        <span class="page-eyebrow">${copy.eyebrow}</span>
        <h1 class="page-title">${copy.title}</h1>
        <p class="page-lead">${copy.lead}</p>
      </div>

      <article class="card empty-state-card" data-empty-module="${route}">
        <div class="empty-state-icon">${iconSvg(copy.icon, 30)}</div>
        <h2 class="empty-state-title">${copy.emptyTitle}</h2>
        <p class="empty-state-desc">${copy.emptyDesc}</p>
        <button type="button" class="btn btn-soft" data-nav="inicio">
          ${iconSvg('home', 20)}
          <span>Volver a Inicio</span>
        </button>
      </article>
    </section>
  `;
}
