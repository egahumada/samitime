import { getSupabaseConfig, saveSupabaseConfig } from './config.js';
import { getState, setState, subscribe } from './state/store.js';
import { applyTheme, getStoredTheme } from './services/theme.js';
import { initPwa, promptPwaInstall } from './services/pwa.js';
import {
  consumeAuthCallbackFromUrl,
  resendSignupConfirmation,
  restoreValidSession,
  sendPasswordRecovery,
  signInWithPassword,
  signOut,
  signUp,
  updatePassword,
} from './services/supabase-auth.js';
import {
  ensureIndividualWorkspace,
  logAuditEvent,
  testSupabaseConnection,
  upsertMyProfile,
} from './services/supabase-db.js';
import { renderBottomNav, renderSidebar, renderTopBar } from './ui/components/navigation.js';
import { showToast } from './ui/components/toast.js';
import { renderAuthView } from './ui/views/auth-view.js';
import { renderHomeView } from './ui/views/home-view.js';
import { renderEmptyModuleView } from './ui/views/empty-modules-view.js';
import { renderSettingsView } from './ui/views/settings-view.js';

const VALID_ROUTES = new Set(['inicio', 'calendario', 'visitas', 'turnos', 'configuracion']);

let authUiState = {
  mode: 'login',
  busy: false,
  feedback: null,
  email: '',
  canResend: false,
};

function getRouteFromHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
  return VALID_ROUTES.has(raw) ? raw : 'inicio';
}

function navigateTo(route) {
  const target = VALID_ROUTES.has(route) ? route : 'inicio';
  if (window.location.hash !== `#/${target}`) {
    window.history.replaceState({}, '', `#/${target}`);
  }
  setState({ route: target });
}

async function hydrateAuthenticatedUser(session) {
  try {
    const { profile, households } = await ensureIndividualWorkspace(session);
    const preferredTheme = profile?.theme_preference;
    if (preferredTheme === 'light' || preferredTheme === 'dark') {
      applyTheme(preferredTheme);
      setState({ theme: preferredTheme });
    }
    setState({
      session,
      profile,
      households,
      activeMode: profile?.active_mode || 'individual',
    });
  } catch (err) {
    setState({
      session,
      profile: {
        id: session.user?.id,
        email: session.user?.email,
        display_name: session.user?.email?.split('@')[0] || 'Usuario',
        active_mode: 'individual',
      },
      households: [],
      activeMode: 'individual',
    });
    showToast(err.message || 'Sesión iniciada, pero faltó sincronizar perfil.', { variant: 'error' });
  }
}

async function refreshConnectionStatus() {
  const status = await testSupabaseConnection();
  setState({ supabaseStatus: status });
  return status;
}

async function handleThemeChange(nextTheme) {
  const applied = applyTheme(nextTheme);
  setState({ theme: applied });
  const { session } = getState();
  if (session?.access_token) {
    try {
      const profile = await upsertMyProfile(session, { theme_preference: applied });
      setState({ profile });
    } catch {
      // Local theme remains applied even if offline
    }
  }
}

function render(state) {
  const root = document.getElementById('app');
  if (!root) return;

  if (!state.ready) {
    return;
  }

  if (!state.session || state.recoveryMode) {
    root.innerHTML = renderAuthView(state, authUiState);
    bindEvents();
    return;
  }

  let viewHtml = '';
  if (state.route === 'inicio') {
    viewHtml = renderHomeView(state);
  } else if (state.route === 'configuracion') {
    viewHtml = renderSettingsView(state);
  } else {
    viewHtml = renderEmptyModuleView(state.route);
  }

  root.innerHTML = `
    <div class="app-shell">
      ${renderSidebar(state)}
      <div class="main-column">
        ${renderTopBar(state)}
        <main id="main-content">${viewHtml}</main>
      </div>
      ${renderBottomNav(state)}
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo(btn.getAttribute('data-nav'));
    });
  });

  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    const next = getState().theme === 'dark' ? 'light' : 'dark';
    handleThemeChange(next);
  });

  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleThemeChange(btn.getAttribute('data-theme-choice'));
    });
  });

  document.querySelectorAll('[data-auth-mode]').forEach((tab) => {
    tab.addEventListener('click', () => {
      authUiState = {
        ...authUiState,
        mode: tab.getAttribute('data-auth-mode'),
        busy: false,
        feedback: null,
      };
      render(getState());
    });
  });

  document.getElementById('form-supabase-config')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      saveSupabaseConfig({
        supabaseUrl: form.get('supabaseUrl'),
        supabaseAnonKey: form.get('supabaseAnonKey'),
      });
      const status = await refreshConnectionStatus();
      authUiState = {
        ...authUiState,
        feedback: {
          type: status.ok ? 'success' : 'warning',
          text: status.ok
            ? 'Configuración guardada y conexión verificada con Supabase.'
            : `Configuración guardada, pero la prueba respondió: ${status.message}`,
        },
      };
      render(getState());
    } catch (err) {
      authUiState = {
        ...authUiState,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = form.get('email');
    const password = form.get('password');
    const remember = Boolean(document.getElementById('login-remember')?.checked);

    authUiState = { ...authUiState, busy: true, feedback: null, email: String(email || '') };
    render(getState());

    try {
      const session = await signInWithPassword({ email, password, remember });
      authUiState = { mode: 'login', busy: false, feedback: null, email: '', canResend: false };
      await hydrateAuthenticatedUser(session);
      await logAuditEvent(session, {
        householdId: getState().households?.[0]?.id || null,
        action: 'auth.login',
        entityType: 'session',
      }).catch(() => {});
      navigateTo('inicio');
      showToast('Sesión iniciada correctamente.');
    } catch (err) {
      const needsConfirm = err.message.toLowerCase().includes('confirmar tu correo');
      authUiState = {
        ...authUiState,
        busy: false,
        canResend: needsConfirm,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('btn-resend-confirmation')?.addEventListener('click', async () => {
    const emailInput = document.getElementById('login-email');
    const email = String(emailInput?.value || authUiState.email || '').trim();
    if (!email) {
      authUiState = {
        ...authUiState,
        feedback: { type: 'warning', text: 'Escribe tu correo arriba para reenviar la confirmación.' },
      };
      render(getState());
      return;
    }

    authUiState = { ...authUiState, busy: true, email };
    render(getState());

    try {
      await resendSignupConfirmation({ email });
      authUiState = {
        ...authUiState,
        busy: false,
        canResend: true,
        feedback: {
          type: 'success',
          text: 'Reenviamos el correo de confirmación. Revisa tu bandeja de entrada o spam.',
        },
      };
      render(getState());
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-signup')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fullName = form.get('fullName');
    const email = form.get('email');
    const password = form.get('password');

    authUiState = { ...authUiState, busy: true, feedback: null, email: String(email || '') };
    render(getState());

    try {
      const result = await signUp({ email, password, fullName });
      if (result.session) {
        authUiState = { mode: 'login', busy: false, feedback: null, email: '', canResend: false };
        await hydrateAuthenticatedUser(result.session);
        navigateTo('inicio');
        showToast('Cuenta creada en modo individual.');
      } else {
        authUiState = {
          mode: 'login',
          busy: false,
          email: String(email || ''),
          canResend: true,
          feedback: {
            type: 'success',
            text: 'Cuenta creada. Revisa tu correo para confirmar tu acceso antes de entrar.',
          },
        };
        render(getState());
      }
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-recover')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = form.get('email');

    authUiState = { ...authUiState, busy: true, feedback: null };
    render(getState());

    try {
      await sendPasswordRecovery({ email });
      authUiState = {
        mode: 'recover',
        busy: false,
        feedback: {
          type: 'success',
          text: 'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.',
        },
      };
      render(getState());
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-update-password')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const newPassword = form.get('newPassword');
    const session = getState().session;

    authUiState = { ...authUiState, busy: true, feedback: null };
    render(getState());

    try {
      await updatePassword({ accessToken: session.access_token, newPassword });
      authUiState = { mode: 'login', busy: false, feedback: null };
      setState({ recoveryMode: false });
      await hydrateAuthenticatedUser(session);
      navigateTo('inicio');
      showToast('Contraseña actualizada correctamente.');
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-profile')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fullName = String(form.get('fullName') || '').trim();
    const displayName = String(form.get('displayName') || '').trim();
    const { session, households } = getState();
    if (!session) return;

    try {
      const profile = await upsertMyProfile(session, {
        full_name: fullName,
        display_name: displayName || fullName.split(/\s+/)[0] || '',
      });
      await logAuditEvent(session, {
        householdId: households?.[0]?.id || null,
        action: 'profile.updated',
        entityType: 'profile',
        entityId: session.user?.id || null,
      }).catch(() => {});
      setState({ profile });
      showToast('Perfil actualizado.');
    } catch (err) {
      showToast(err.message || 'No se pudo guardar el perfil.', { variant: 'error' });
    }
  });

  document.getElementById('btn-test-supabase')?.addEventListener('click', async () => {
    const status = await refreshConnectionStatus();
    showToast(status.message, { variant: status.ok ? 'info' : 'error' });
  });

  document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
    const choice = await promptPwaInstall();
    if (choice.outcome === 'accepted') {
      showToast('SamiTime instalado en tu dispositivo.');
    }
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    const { session, households } = getState();
    if (session) {
      await logAuditEvent(session, {
        householdId: households?.[0]?.id || null,
        action: 'auth.logout',
        entityType: 'session',
      }).catch(() => {});
    }
    await signOut({ session });
    authUiState = { mode: 'login', busy: false, feedback: null };
    setState({
      session: null,
      profile: null,
      households: [],
      recoveryMode: false,
      route: 'inicio',
    });
    window.history.replaceState({}, '', window.location.pathname);
    showToast('Sesión cerrada de forma segura.');
  });
}

async function bootstrap() {
  const initialTheme = applyTheme(getStoredTheme());
  setState({ theme: initialTheme, route: getRouteFromHash() });

  subscribe((nextState) => render(nextState));

  initPwa({
    onStateChange: (pwa) => setState({ pwa }),
  });

  const callback = await consumeAuthCallbackFromUrl();

  const cfg = getSupabaseConfig();
  if (cfg.configured) {
    await refreshConnectionStatus();
  }

  let recoveryMode = false;
  let activeSession = null;

  if (callback?.error) {
    authUiState = {
      ...authUiState,
      mode: 'login',
      canResend: true,
      feedback: { type: 'error', text: callback.error },
    };
  }

  if (callback?.session) {
    activeSession = callback.session;
    recoveryMode = callback.type === 'recovery';
  } else {
    activeSession = await restoreValidSession();
  }

  if (activeSession && !recoveryMode) {
    await hydrateAuthenticatedUser(activeSession);
  } else if (activeSession && recoveryMode) {
    setState({ session: activeSession, recoveryMode: true });
  }

  setState({ ready: true });
}

bootstrap();
