import {
  formatDateShort,
  formatTimeRange,
  getShiftsSummary,
  toLocalDateString,
} from '../../domain/shifts.js';
import { escapeHtml, iconSvg } from '../icons.js';
import { renderSamiAvatar } from '../components/sami-companion.js';

function getSamiPoseAndMessage({
  summary,
  isOwner,
  isShared,
  todayStr,
  confirmedUpcoming,
  pendingVisits,
  sportsActivities,
  sharedTodayShift,
}) {
  const upcomingMatch = (sportsActivities || []).find(
    (a) => a.activity_type === 'match' && a.recurrence_status === 'active' && (!a.activity_date || a.activity_date >= todayStr)
  );
  const upcomingTraining = (sportsActivities || []).find(
    (a) => a.activity_type === 'training' && a.recurrence_status === 'active'
  );
  const nextConfirmed = confirmedUpcoming?.[0] || null;
  const hasVisitToday = nextConfirmed && nextConfirmed.visit_date === todayStr;

  if (hasVisitToday) {
    return {
      stateKey: 'felicidad',
      badge: 'Visita hoy',
      title: '¡Hoy hay visita confirmada!',
      text: `Visita programada de ${nextConfirmed.start_time || ''} a ${nextConfirmed.end_time || ''}. ¡Todo listo para disfrutar con Samuel!`,
    };
  }

  if (pendingVisits?.length > 0 && !isOwner) {
    return {
      stateKey: 'esperando',
      badge: 'Respuesta pendiente',
      title: `Tienes ${pendingVisits.length} propuesta${pendingVisits.length === 1 ? '' : 's'} por revisar`,
      text: 'Puedes aceptarla, rechazarla o registrar un acuerdo externo en la sección Visitas.',
    };
  }

  if (pendingVisits?.length > 0 && isOwner) {
    return {
      stateKey: 'esperando',
      badge: 'Esperando respuesta',
      title: `${pendingVisits.length} propuesta${pendingVisits.length === 1 ? '' : 's'} en revisión`,
      text: 'Cuando el miembro responda tu propuesta recibirás una notificación y el calendario se actualizará.',
    };
  }

  if (upcomingMatch && upcomingMatch.activity_date === todayStr) {
    return {
      stateKey: 'partido',
      badge: 'Día de partido',
      title: `¡Hoy juega Samuel: ${upcomingMatch.title}!`,
      text: `${upcomingMatch.start_time || ''} · ${upcomingMatch.location || 'Cancha confirmada'}.`,
    };
  }

  if (!isOwner && isShared) {
    if (sharedTodayShift && !sharedTodayShift.is_work_day) {
      return {
        stateKey: 'sentado',
        badge: `Hoy: ${sharedTodayShift.label || 'Día libre'}`,
        title: 'Hoy figura día libre en el calendario',
        text: nextConfirmed
          ? `Próxima visita confirmada: ${formatDateShort(nextConfirmed.visit_date)}.`
          : 'Consulta el calendario completo autorizado y las actividades compartidas.',
      };
    }
    if (nextConfirmed) {
      return {
        stateKey: 'calendario',
        badge: 'Coordinación activa',
        title: `Próxima visita: ${formatDateShort(nextConfirmed.visit_date)}`,
        text: 'Puedes consultar turnos, días libres, visitas confirmadas y actividades de Samuel.',
      };
    }
    if (upcomingTraining) {
      return {
        stateKey: 'corriendo',
        badge: 'Actividades al día',
        title: 'Agenda familiar sincronizada',
        text: 'Consulta los entrenamientos, horarios escolares y responde propuestas cuando aparezcan.',
      };
    }
    return {
      stateKey: 'saludo',
      badge: 'Modo compartido',
      title: '¡Te damos la bienvenida a SamiTime!',
      text: 'Consulta el calendario completo autorizado, responde propuestas o registra acuerdos externos.',
    };
  }

  if (!summary) {
    return {
      stateKey: 'idle',
      badge: 'Sami listo',
      title: '¡Bienvenido a SamiTime!',
      text: 'Asigna tus turnos mes a mes en Mis turnos para empezar a ver tu calendario.',
    };
  }

  if (!summary.today) {
    return {
      stateKey: 'calendario',
      badge: summary.isManualMode ? 'Sin turno hoy' : 'Inicio programado',
      title: summary.futureCycleStart
        ? `Tu ciclo inicia el ${formatDateShort(summary.futureCycleStart)}`
        : 'Hoy sin turno asignado',
      text: summary.isManualMode
        ? 'Los días y meses futuros permanecen en blanco hasta que designes el turno correspondiente en Mis turnos.'
        : 'Desde la fecha de inicio elegida en adelante verás tu rotación 6×2 en el calendario.',
    };
  }

  if (!summary.today.isWorkDay) {
    return {
      stateKey: 'sentado',
      badge: 'Día libre',
      title: '¡Hoy tienes día libre!',
      text: 'Disfruta tu descanso. Los días libres indican disponibilidad y nunca crean visitas automáticamente.',
    };
  }

  if (summary.today.hasException) {
    return {
      stateKey: 'pensando',
      badge: 'Excepción activa',
      title: `Hoy: ${summary.today.effective.label} (excepción)`,
      text: 'Este día tiene un ajuste temporal extraordinario sobre tu turno programado.',
    };
  }

  const daysLeft = summary.nextFree?.daysRemaining;
  if (daysLeft === 1) {
    return {
      stateKey: 'felicidad',
      badge: `Turno ${summary.today.effective.label}`,
      title: '¡Ya falta poquito para descansar!',
      text: `Mañana (${formatDateShort(summary.nextFree.date)}) comienza tu descanso.`,
    };
  }

  if (upcomingTraining) {
    return {
      stateKey: 'calendario',
      badge: summary.today.cycleDay ? `Día ${summary.today.cycleDay} de 8` : 'Turno de hoy',
      title: `Hoy: ${summary.today.effective.label}`,
      text: `Horario ${formatTimeRange(
        summary.today.effective.startTime,
        summary.today.effective.endTime,
        summary.today.effective.shiftType
      )}${daysLeft != null ? ` · Descanso en ${daysLeft} día${daysLeft === 1 ? '' : 's'}.` : '.'}`,
    };
  }

  return {
    stateKey: 'saludo',
    badge: summary.today.cycleDay ? `Día ${summary.today.cycleDay} de 8` : 'Turno de hoy',
    title: `Hoy: ${summary.today.effective.label}`,
    text: `Horario ${formatTimeRange(
      summary.today.effective.startTime,
      summary.today.effective.endTime,
      summary.today.effective.shiftType
    )}${daysLeft != null ? ` · Descanso en ${daysLeft} día${daysLeft === 1 ? '' : 's'}.` : '.'}`,
  };
}

export function renderHomeView(state, samiRuntime = null) {
  const displayName =
    state.profile?.display_name ||
    state.profile?.full_name ||
    state.session?.user?.email?.split('@')[0] ||
    'Sami';

  const personalHousehold = state.activeHousehold || state.households?.[0] || null;
  const isShared = Boolean(state.isSharedActive);
  const isOwner = state.isHouseholdOwner !== false;
  const connOk = state.supabaseStatus?.ok;
  const todayStr = toLocalDateString();
  const ownerCycles = state.shifts?.cycles?.length ? state.shifts.cycles : state.shifts?.cycle || null;
  const summary =
    isOwner && ownerCycles
      ? getShiftsSummary(
          todayStr,
          ownerCycles,
          state.shifts.exceptions,
          state.shifts.corrections
        )
      : null;
  const sharedTodayShift =
    !isOwner && isShared
      ? (state.calendarSources?.sharedShifts || []).find((s) => s.shift_date === todayStr) || null
      : null;
  const visitsList = state.visits?.items || [];
  const confirmedUpcoming = visitsList.filter((v) => v.status === 'confirmed' && v.visit_date >= todayStr);
  const pendingVisits = visitsList.filter((v) => v.status === 'proposed' || v.status === 'change_requested');
  const visitsSubText = confirmedUpcoming.length
    ? `Próxima: ${formatDateShort(confirmedUpcoming[0].visit_date)}`
    : pendingVisits.length
    ? `${pendingVisits.length} propuesta${pendingVisits.length === 1 ? '' : 's'} pendiente${pendingVisits.length === 1 ? '' : 's'}`
    : 'Propuestas y acuerdos';

  const school = state.activities?.school || null;
  const sportsCount = (state.activities?.sportsActivities || []).filter((a) => a.recurrence_status === 'active').length;
  const activitiesSubText = school
    ? `${school.name}${sportsCount ? ` · ${sportsCount} activ.` : ''}`
    : sportsCount
    ? `${sportsCount} actividad${sportsCount === 1 ? '' : 'es'} registrada${sportsCount === 1 ? '' : 's'}`
    : 'Trabajos, reuniones y fútbol';

  const sami = getSamiPoseAndMessage({
    summary: isOwner ? ownerCycles && summary : null,
    isOwner,
    isShared,
    todayStr,
    confirmedUpcoming,
    pendingVisits,
    sportsActivities: state.activities?.sportsActivities || [],
    sharedTodayShift,
  });

  const samiVisible = samiRuntime ? samiRuntime.visible !== false : true;
  const samiAnimations = samiRuntime ? samiRuntime.animationsEnabled !== false : true;
  const effectiveSamiState = samiRuntime?.overrideState || sami.stateKey;
  const samiBubble = samiRuntime?.bubbleText || '';
  const pendingShortcutVisit = pendingVisits?.[0] || null;

  return `
    <section class="content-area" data-view="inicio">
      <div class="page-header">
        <span class="page-eyebrow">SamiTime • ${isShared ? 'Modo compartido' : 'Modo individual'}</span>
        <h1 class="page-title">Hola, ${escapeHtml(displayName)}</h1>
        <p class="page-lead">
          ${
            isShared && !isOwner
              ? 'Estás conectado en modo compartido para consultar el calendario autorizado (turnos, visitas y actividades), responder propuestas y registrar acuerdos externos.'
              : isShared
              ? 'Tu espacio familiar está en modo compartido con control total de turnos y coordinación sincronizada.'
              : 'Tu espacio en SamiTime está activo en modo individual y sincronizado con Supabase.'
          }
        </p>
      </div>

      <div class="grid-2">
        <article class="card card-hero">
          <div class="card-header">
            <h2 class="card-title">Espacio activo</h2>
            <span class="status-pill status-success">${isShared ? 'Modo compartido' : 'Modo individual'}</span>
          </div>
          <p class="card-muted">
            ${
              isShared && !isOwner
                ? `${escapeHtml(personalHousehold?.name || 'Hogar familiar')} comparte el calendario autorizado de turnos, visitas y actividades de Samuel. Puedes aceptar o rechazar propuestas y registrar acuerdos externos.`
                : isShared
                ? `${escapeHtml(personalHousehold?.name || 'Hogar familiar')} sincroniza turnos autorizados, propuestas, acuerdos externos y actividades escolares o deportivas.`
                : `${escapeHtml(personalHousehold?.name || 'Mi espacio personal')} está configurado de forma privada. Puedes activar el modo compartido desde Configuración cuando desees.`
            }
          </p>
          ${
            isOwner
              ? `
                <button type="button" class="btn btn-hero" data-nav="turnos">
                  ${iconSvg('shifts', 20)}
                  <span>${summary ? 'Ver Mis turnos' : 'Asignar mis turnos'}</span>
                </button>
              `
              : `
                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-hero" data-nav="calendario">
                    ${iconSvg('calendar', 20)}
                    <span>Ver Calendario completo</span>
                  </button>
                  <button type="button" class="btn btn-outline" style="color:#FFFFFF;border-color:rgba(255,255,255,0.4);" data-nav="visitas">
                    ${iconSvg('visits', 20)}
                    <span>Visitas</span>
                  </button>
                </div>
              `
          }
        </article>

        ${
          samiVisible
            ? `
              <article class="card" aria-label="Compañero Sami">
                <div class="card-header">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <h2 class="card-title">Sami</h2>
                    <span class="status-pill status-success">${escapeHtml(sami.badge)}</span>
                  </div>
                  <div class="sami-card-controls">
                    <button
                      type="button"
                      class="btn btn-outline btn-xs"
                      id="btn-sami-toggle-anim"
                      aria-pressed="${samiAnimations ? 'true' : 'false'}"
                      title="${samiAnimations ? 'Pausar animaciones de Sami' : 'Activar animaciones de Sami'}"
                    >
                      ${samiAnimations ? 'Pausar' : 'Animar'}
                    </button>
                    <button
                      type="button"
                      class="btn btn-outline btn-xs"
                      id="btn-sami-hide"
                      title="Ocultar temporalmente a Sami"
                    >
                      Ocultar
                    </button>
                  </div>
                </div>
                <div id="sami-character-slot" class="sami-character-stage" data-character-status="active">
                  ${renderSamiAvatar({
                    stateKey: effectiveSamiState,
                    alt: 'Personaje SamiTime',
                    size: 'md',
                    interactive: true,
                    animationsEnabled: samiAnimations,
                    bubbleText: samiBubble,
                  })}
                  ${
                    pendingShortcutVisit
                      ? `
                        <button
                          type="button"
                          class="sami-speech sami-shortcut-btn"
                          id="btn-sami-pending-shortcut"
                          data-open-pending-visit="${escapeHtml(pendingShortcutVisit.id)}"
                          aria-label="Abrir propuesta por revisar en Visitas"
                        >
                          <span class="sami-speech-title">${escapeHtml(sami.title)}</span>
                          <span class="sami-speech-text">${escapeHtml(sami.text)}</span>
                          <span class="sami-shortcut-cta">Ir a revisar propuesta →</span>
                        </button>
                      `
                      : `
                        <div class="sami-speech">
                          <p class="sami-speech-title">${escapeHtml(sami.title)}</p>
                          <p class="sami-speech-text">${escapeHtml(sami.text)}</p>
                        </div>
                      `
                  }
                </div>
              </article>
            `
            : `
              <article class="card sami-collapsed-bar" aria-label="Compañero Sami oculto">
                <div class="card-header">
                  <div>
                    <h2 class="card-title">Sami</h2>
                    <p class="card-muted" style="margin:2px 0 0;">Compañero oculto temporalmente.${
                      pendingShortcutVisit ? ` Tienes ${pendingVisits.length} propuesta por revisar.` : ''
                    }</p>
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    ${
                      pendingShortcutVisit
                        ? `<button type="button" class="btn btn-primary btn-sm" id="btn-sami-pending-shortcut" data-open-pending-visit="${escapeHtml(pendingShortcutVisit.id)}">Revisar propuesta</button>`
                        : ''
                    }
                    <button type="button" class="btn btn-soft btn-sm" id="btn-sami-show">Mostrar a Sami</button>
                  </div>
                </div>
              </article>
            `
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Secciones principales</h2>
          <span class="status-pill ${connOk ? 'status-success' : 'status-warning'}">
            ${escapeHtml(state.supabaseStatus?.message || 'Estado pendiente')}
          </span>
        </div>

        <div class="grid-3">
          ${
            isOwner
              ? `
                <button type="button" class="action-tile" data-nav="turnos">
                  <span class="action-tile-icon">${iconSvg('shifts', 24)}</span>
                  <span>
                    <span class="action-tile-title">Mis turnos</span>
                    <span class="action-tile-sub">${
                      summary?.today
                        ? `Hoy: ${escapeHtml(summary.today.effective.label)}`
                        : summary?.futureCycleStart
                        ? `Inicia: ${escapeHtml(formatDateShort(summary.futureCycleStart))}`
                        : 'Configura tu ciclo 6×2'
                    }</span>
                  </span>
                </button>
              `
              : ''
          }

          <button type="button" class="action-tile" data-nav="calendario">
            <span class="action-tile-icon">${iconSvg('calendar', 24)}</span>
            <span>
              <span class="action-tile-title">Calendario</span>
              <span class="action-tile-sub">Turnos y días libres por mes</span>
            </span>
          </button>

          <button type="button" class="action-tile" data-nav="visitas">
            <span class="action-tile-icon">${iconSvg('visits', 24)}</span>
            <span>
              <span class="action-tile-title">Visitas</span>
              <span class="action-tile-sub">${escapeHtml(visitsSubText)}</span>
            </span>
          </button>

          <button type="button" class="action-tile" data-nav="actividades">
            <span class="action-tile-icon">${iconSvg('school', 24)}</span>
            <span>
              <span class="action-tile-title">Colegio y Fútbol</span>
              <span class="action-tile-sub">${escapeHtml(activitiesSubText)}</span>
            </span>
          </button>
        </div>
      </div>
    </section>
  `;
}
