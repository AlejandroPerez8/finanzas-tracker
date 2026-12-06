/** Aviso para instalar la app en la pantalla de inicio. (Antes vivía dentro de js/app.js.) */

import { h, montar } from './dom.js';

export function crearInstalarUI() {
  let promptDiferido = null;
  const banner = () => document.getElementById('installBanner');

  const esInstalada = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  function render() {
    if (esInstalada()) {
      banner().classList.remove('show');
      return;
    }
    const agente = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(agente);
    const android = /Android/i.test(agente);
    let instalarBtn = document.getElementById('installNowBtn');
    const entendido = document.getElementById('installDismissBtn');
    if (!instalarBtn) {
      instalarBtn = h('button', {
        id: 'installNowBtn',
        class: 'btn-accent boton-pequeno boton-pequeno--separado',
      });
      entendido.parentElement.insertBefore(instalarBtn, entendido);
    }

    if (promptDiferido) {
      montar(
        'installBannerText',
        'La app está lista para instalarse. Pulsa ',
        h('b', {}, 'Instalar app'),
        '.',
      );
      instalarBtn.hidden = false;
      instalarBtn.textContent = 'Instalar app';
      instalarBtn.onclick = async () => {
        promptDiferido.prompt();
        try {
          await promptDiferido.userChoice;
        } catch {
          // El usuario cerró el diálogo: no hay nada que hacer.
        }
        promptDiferido = null;
        render();
      };
    } else if (ios) {
      montar(
        'installBannerText',
        'En iPhone/iPad: toca ',
        h('b', {}, 'Compartir'),
        ' ↑ y luego ',
        h('b', {}, '“Añadir a pantalla de inicio”'),
        '.',
      );
      instalarBtn.hidden = true;
    } else if (android) {
      montar(
        'installBannerText',
        'En Android: abre el menú ⋮ y busca ',
        h('b', {}, '“Instalar app”'),
        ' o ',
        h('b', {}, '“Añadir a pantalla de inicio”'),
        '.',
      );
      instalarBtn.hidden = true;
    } else {
      // En un computador sin opción de instalar no hay nada útil que decir.
      banner().classList.remove('show');
      return;
    }
    banner().classList.add('show');
  }

  function iniciar() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      promptDiferido = e;
      render();
    });
    document.getElementById('installDismissBtn').addEventListener('click', () => {
      banner().classList.remove('show');
    });
  }

  return { iniciar, render };
}
