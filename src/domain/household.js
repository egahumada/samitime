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
    id: 'none',
    label: 'Privado (oculto)',
    desc: 'Tus turnos y disponibilidad laboral no se muestran a otros miembros.',
  },
  {
    id: 'availability_only',
    label: 'Solo disponibilidad (Disponible / No disponible)',
    desc: 'Muestra únicamente si estás disponible o no disponible, sin horarios ni detalles del trabajo.',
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
