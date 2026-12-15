export function showToast(message, { variant = 'info', duration = 3200 } = {}) {
  const region = document.getElementById('toast-region');
  if (!region) return;

  const toast = document.createElement('div');
  toast.className = `toast ${variant === 'error' ? 'toast-error' : ''}`;
  toast.setAttribute('role', 'status');
  toast.textContent = message;

  region.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, duration);
}
