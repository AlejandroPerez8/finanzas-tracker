/**
 * Arranque: carga los datos, inicia la interfaz y define renderAll.
 * Cada pantalla original vive en js/pantallas/ (una por archivo); las nuevas, en js/ui;
 * las reglas de dinero, en js/domain.
 */
import { cargar, abrirCifrados } from './db.js';
import { pedirDesbloqueo } from './ui/desbloqueo.js';
import { migrar } from './services/migraciones.js';
import { iniciarInterfaz } from './ui/principal.js';
import { activarCombobox } from './ui/combobox.js';
import {
  askConfirm,
  bloquearGuardado,
  data,
  descargar,
  hoyKey,
  interfaz,
  ponerDatos,
  saveData,
  showToast,
  uid,
} from './pantallas/base.js';
import { populateAccountSelect, populateCategoryDatalist } from './pantallas/registro.js';
import { renderAccounts } from './pantallas/cuentas.js';
import { renderSummary, renderWheelAndHeader } from './pantallas/resumen.js';
import { renderPocketsAndGoalSources } from './pantallas/bolsillos.js';
import { renderHistory } from './pantallas/historial.js';
import { renderGoals } from './pantallas/metas.js';
import { renderInvestments } from './pantallas/cdt.js';
import { renderReports } from './pantallas/reportes.js';
import { renderSettings } from './pantallas/ajustes.js';

export function renderAll() {
  populateCategoryDatalist();
  populateAccountSelect();
  renderAccounts();
  renderPocketsAndGoalSources();
  renderWheelAndHeader();
  renderSummary();
  renderHistory();
  renderGoals();
  renderInvestments();
  renderReports();
  renderSettings();
  interfaz.render();
}

(async function init() {
  document.getElementById('txDate').value = hoyKey();
  let carga = await cargar();
  const cifrada = Boolean(carga.bloqueado);
  if (cifrada) {
    // Datos cifrados: nada se descifra hasta que el PIN o la huella entreguen la clave.
    const clave = await pedirDesbloqueo(carga.bloqueado);
    carga = await abrirCifrados(carga.bloqueado, clave);
  }
  if (carga.error) {
    // Los datos siguen intactos en el dispositivo: se bloquea la escritura y se avisa.
    bloquearGuardado('Guardado bloqueado para proteger tus datos');
    const aviso = document.getElementById('errorDatos');
    aviso.textContent = `No se pudieron abrir tus datos (${carga.error}). No se ha modificado nada.`;
    aviso.classList.add('show');
    ponerDatos(migrar({}).datos);
  } else {
    ponerDatos(carga.datos);
  }
  data.investments.forEach((inv) => {
    if (inv.termMonths == null && inv.termDays != null)
      inv.termMonths = Math.max(1, Math.round(inv.termDays / 30));
  });
  populateCategoryDatalist();
  await iniciarInterfaz(interfaz, {
    datos: () => data,
    reemplazarDatos: ponerDatos,
    guardar: saveData,
    renderAll,
    toast: showToast,
    preguntar: askConfirm,
    uid,
    descargar,
    yaDesbloqueado: cifrada,
  });
  // iniciarInterfaz ya hizo el primer pintado completo y mostró el contenido.
  activarCombobox();
  setInterval(renderWheelAndHeader, 60000);
})();
