import { formatDateLong } from './shifts.js';

export const INVITATION_STATUS_META = {
  pending: { id: 'pending', label: 'Pendiente', pillClass: 'event-visit-proposed' },
  accepted: { id: 'accepted', label: 'Aceptada', pillClass: 'event-visit-confirmed' },
  rejected: { id: 'rejected', label: 'Rechazada', pillClass: 'event-visit-muted' },
  revoked: { id: 'revoked', label: 'Cancelada', pillClass: 'event-visit-muted' },
  expired: { id: 'expired', label: 'Expirada', pillClass: 'status-warning' },
};

export const SHIFT_SHARING_OPTIONS = [
  {
    id: 'full_calendar',
    label: 'Calendario compartido completo (Mañana, Tarde, Noche, Libres y horarios)',
    desc: 'Permite que los miembros autorizados vean exactamente los mismos turnos y horarios en modo solo lectura.',
  },
  {
    id: 'availability_only',
    label: 'Solo disponibilidad (Disponible / No disponible)',
    desc: 'Muestra únicamente si estás disponible o no disponible, sin horarios ni tipo de turno.',
  },
  {
    id: 'none',
    label: 'Privado (oculto)',
    desc: 'Tus turnos y disponibilidad laboral no se muestran a otros miembros.',
  },
];

export function resolveActiveHouseholdState(userId, profile, households = []) {
  if (!userId || !Array.isArray(households) || households.length === 0) {
    return {
      activeHousehold: null,
      isSharedActive: false,
      isOwner: true,
      myRole: 'owner',
      effectiveMode: 'individual',
    };
  }

  const activeHouseholds = households.filter((h) => {
    const members = h.household_members || [];
    if (h.owner_id === userId) return true;
    return members.some((m) => m.user_id === userId && m.status === 'active');
  });

  const preferred =
    activeHouseholds.find((h) => h.id === profile?.default_household_id) ||
    activeHouseholds.find((h) => h.kind === 'family') ||
    activeHouseholds.find((h) => h.owner_id === userId) ||
    activeHouseholds[0] ||
    null;

  if (!preferred) {
    return {
      activeHousehold: null,
      isSharedActive: false,
      isOwner: true,
      myRole: 'owner',
      effectiveMode: 'individual',
    };
  }

  const activeMembers = (preferred.household_members || []).filter((m) => m.status === 'active');
  const myMember = activeMembers.find((m) => m.user_id === userId);
  const isOwner = preferred.owner_id === userId;
  const isSharedActive = preferred.kind === 'family' && activeMembers.length > 1;

  return {
    activeHousehold: preferred,
    isSharedActive,
    isOwner,
    myRole: isOwner ? 'owner' : 'member',
    effectiveMode: isSharedActive ? 'family' : 'individual',
  };
}

export function buildInvitationLink(rawToken, origin = '') {
  const base =
    origin || (typeof window !== 'undefined' ? window.location.origin : 'https://samitime.pages.dev');
  return `${base}/?invite=${encodeURIComponent(String(rawToken || '').trim())}`;
}

export function buildInvitationShareText({ inviterName = 'Enzo', householdName = 'SamiTime', inviteLink, expiresAt }) {
  const expText = expiresAt ? ` (vigente hasta ${formatDateLong(String(expiresAt).slice(0, 10))})` : '';
  return [
    `Hola, te invito a unirte a "${householdName}" en SamiTime para coordinar las visitas y actividades de Samuel.`,
    `Invita: ${inviterName}${expText}`,
    `Ingresa con tu correo autorizado desde este enlace seguro de un solo uso:`,
    inviteLink,
  ].join('\n');
}

export function normalizeAvailabilitySummaryToCalendarEvents(rows = []) {
  return (rows || [])
    .filter((r) => r?.availability_date && r?.availability_status)
    .map((r) => {
      const isAvail = r.availability_status === 'available';
      return {
        id: `availability:${r.availability_date}`,
        source: 'availability',
        group: 'laboral',
        filterCategory: isAvail ? 'free' : 'shifts',
        date: r.availability_date,
        title: isAvail ? 'Disponible · Día libre (Propietario)' : 'No disponible · Día laboral (Propietario)',
        shortLabel: isAvail ? 'Día libre' : 'Día laboral',
        startTime: '',
        endTime: '',
        timeText: isAvail
          ? 'Día libre autorizado del propietario (sin horarios)'
          : 'Día laboral autorizado del propietario (sin horarios)',
        crossesMidnight: false,
        colorClass: isAvail ? 'event-free' : 'event-visit-muted',
        icon: isAvail ? 'leaf' : 'clock',
        hasException: false,
        meta: {
          availabilityStatus: r.availability_status,
        },
      };
    });
}

export function normalizeSharedCalendarShiftsToEvents(rows = []) {
  return (rows || [])
    .filter((r) => r?.shift_date && r?.shift_type)
    .map((r) => {
      const st = r.shift_type;
      const isOff = st === 'off' || st === 'holiday';
      const isMaskedUnavailable = st === 'unavailable';

      let colorClass = 'event-shift-custom';
      let icon = 'shifts';
      let filterCategory = 'shifts';
      if (isOff) {
        colorClass = 'event-free';
        icon = 'leaf';
        filterCategory = 'free';
      } else if (isMaskedUnavailable) {
        colorClass = 'event-visit-muted';
        icon = 'clock';
      } else if (st === 'morning') {
        colorClass = 'event-shift-morning';
        icon = 'sun';
      } else if (st === 'afternoon') {
        colorClass = 'event-shift-afternoon';
        icon = 'sunset';
      } else if (st === 'night') {
        colorClass = 'event-shift-night';
        icon = 'moon';
      }

      const timeText =
        !r.is_work_day
          ? 'Sin jornada laboral'
          : isMaskedUnavailable || !r.start_time || !r.end_time
          ? 'Día laboral autorizado'
          : `${r.start_time}–${r.end_time}${r.crosses_midnight ? ' (+1 día)' : ''}`;

      return {
        id: `shared-shift:${r.shift_date}`,
        source: 'shifts',
        group: 'laboral',
        filterCategory,
        date: r.shift_date,
        title: r.label || (isOff ? 'Libre' : 'Turno'),
        shortLabel: r.label || (isOff ? 'Libre' : 'Turno'),
        startTime: r.start_time || '',
        endTime: r.end_time || '',
        timeText,
        crossesMidnight: Boolean(r.crosses_midnight),
        colorClass,
        icon,
        hasCorrection: Boolean(r.has_correction),
        hasException: Boolean(r.has_exception),
        meta: {
          readOnly: true,
          cycleDay: r.cycle_day || null,
          cycleNumber: r.cycle_number || null,
          isWorkDay: Boolean(r.is_work_day),
          shiftType: st,
          hasCorrection: Boolean(r.has_correction),
          exceptionKindLabel: r.exception_kind || '',
          notes: r.notes || '',
        },
      };
    });
}
