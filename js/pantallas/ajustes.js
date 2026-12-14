/** Recordatorio diario y notificaciones. */
import { data, saveData } from './base.js';
import { renderAll } from '../app.js';

export function renderSettings() {
  document.getElementById('reminderToggle').classList.toggle('on', !!data.settings.reminderOn);
  document.getElementById('reminderToggle').setAttribute('aria-checked', String(!!data.settings.reminderOn));
  document.getElementById('reminderHour').value = data.settings.reminderHour;
  const notifDesc = document.getElementById('notifDesc');
  const notifBtn = document.getElementById('notifBtn');
  if (!('Notification' in window)) {
    notifDesc.textContent = 'Tu navegador no soporta notificaciones — usa el aviso dentro de la app.';
    notifBtn.style.display = 'none';
  } else if (Notification.permission === 'granted') {
    notifDesc.textContent = 'Notificaciones activadas mientras la pestaña esté abierta.';
    notifBtn.textContent = 'Activado';
    notifBtn.disabled = true;
  } else {
    notifDesc.textContent = 'Notificaciones del navegador (solo con la pestaña abierta).';
  }
}

document.getElementById('reminderToggle').addEventListener('click', async () => {
  data.settings.reminderOn = !data.settings.reminderOn;
  await saveData();
  renderAll();
});

document.getElementById('reminderHour').addEventListener('change', async (e) => {
  let h = parseInt(e.target.value);
  if (isNaN(h)) h = 20;
  h = Math.max(0, Math.min(23, h));
  data.settings.reminderHour = h;
  await saveData();
  renderAll();
});

document.getElementById('notifBtn').addEventListener('click', async () => {
  if ('Notification' in window) {
    await Notification.requestPermission();
    renderSettings();
  }
});
