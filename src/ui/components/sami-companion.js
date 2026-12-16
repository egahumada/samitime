import { escapeHtml } from '../icons.js';

export const SAMI_STATES = {
  idle: {
    id: 'idle',
    label: 'Listo',
    img: '/assets/character/pose-ready.png',
    motionClass: 'sami-motion-idle',
  },
  saludo: {
    id: 'saludo',
    label: 'Saludo',
    img: '/assets/character/pose-ready.png',
    motionClass: 'sami-motion-wave',
  },
  felicidad: {
    id: 'felicidad',
    label: 'Felicidad',
    img: '/assets/character/pose-celebrating.png',
    motionClass: 'sami-motion-happy',
  },
  pensando: {
    id: 'pensando',
    label: 'Pensando',
    img: '/assets/character/pose-pointing.png',
    motionClass: 'sami-motion-think',
  },
  calendario: {
    id: 'calendario',
    label: 'Calendario',
    img: '/assets/character/pose-pointing.png',
    motionClass: 'sami-motion-calendar',
  },
  esperando: {
    id: 'esperando',
    label: 'Esperando',
    img: '/assets/character/pose-thumbsup.png',
    motionClass: 'sami-motion-waiting',
  },
  corriendo: {
    id: 'corriendo',
    label: 'Corriendo',
    img: '/assets/character/pose-running.png',
    motionClass: 'sami-motion-run',
  },
  sentado: {
    id: 'sentado',
    label: 'En descanso',
    img: '/assets/character/pose-ready.png',
    motionClass: 'sami-motion-seated',
  },
  cheering: {
    id: 'cheering',
    label: '¡Visita hoy!',
    img: '/assets/character/pose-cheering.png',
    motionClass: 'sami-motion-happy',
  },
  partido: {
    id: 'partido',
    label: 'Día de partido',
    img: '/assets/character/pose-kicking.png',
    motionClass: 'sami-motion-kick',
  },
  atencion: {
    id: 'atencion',
    label: 'Ajuste especial',
    img: '/assets/character/pose-diving.png',
    motionClass: 'sami-motion-think',
  },
};

export function resolveSamiStateConfig(stateKey = 'idle') {
  return SAMI_STATES[stateKey] || SAMI_STATES.idle;
}

export function renderSamiAvatar({
  stateKey = 'idle',
  alt = 'Personaje SamiTime',
  size = 'md', // 'sm' | 'md' | 'lg'
  interactive = false,
} = {}) {
  const cfg = resolveSamiStateConfig(stateKey);
  const sizeClass = size === 'sm' ? 'sami-box-sm' : size === 'lg' ? 'sami-box-lg' : 'sami-box-md';

  return `
    <div
      class="sami-stage-box ${sizeClass} ${interactive ? 'is-interactive' : ''}"
      data-sami-state="${escapeHtml(cfg.id)}"
      aria-label="${escapeHtml(`${alt} (${cfg.label})`)}"
    >
      <span class="sami-stage-aura" aria-hidden="true"></span>
      ${
        cfg.id === 'pensando'
          ? `<span class="sami-think-dots" aria-hidden="true"><span></span><span></span><span></span></span>`
          : ''
      }
      <img
        src="${cfg.img}"
        alt="${escapeHtml(alt)}"
        class="sami-sprite-img ${cfg.motionClass}"
        loading="eager"
        decoding="async"
      />
      <span class="sami-stage-shadow" aria-hidden="true"></span>
    </div>
  `;
}
