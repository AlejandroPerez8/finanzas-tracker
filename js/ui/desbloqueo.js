/**
 * Pantalla para abrir los datos cifrados al iniciar (6.5). Sin PIN o huella no hay datos que
 * mostrar: los datos solo existen descifrados en memoria después de este paso.
 */
import { h, montar } from './dom.js';
import { claveConPin, borrarTodo } from '../db.js';
import { abrirConHuella } from '../services/cifrado_local.js';
import { secretoDeHuella, nombreBiometria, pedirAlAbrir } from '../services/biometria.js';
import { registrarFalloPin, segundosDeEspera, guardarFallosPin } from '../services/freno_pin.js';

const BIO = nombreBiometria();

/**
 * Muestra la pantalla de bloqueo y resuelve con la clave de datos cuando el PIN o la huella son
 * correctos. Si el usuario borra los datos por olvido del PIN, recarga la app vacía.
 */
export function pedirDesbloqueo(paquete, { caja = document.getElementById('overlayPin'), recargar } = {}) {
  return new Promise((resolve) => {
    const entrada = h('input', {
      type: 'password',
      inputmode: 'numeric',
      maxlength: '8',
      'aria-label': 'PIN',
      autocomplete: 'off',
      id: 'pinCifrado',
    });
    const mensaje = h('p', { role: 'alert', class: 'nota', id: 'mensajeCifrado' });
    let ocupado = false;

    const abrir = (clave) => {
      guardarFallosPin(null);
      caja.hidden = true;
      montar(caja);
      resolve(clave);
    };

    const conPin = async () => {
      if (ocupado) return;
      const faltan = segundosDeEspera();
      if (faltan > 0) {
        mensaje.textContent = `Demasiados intentos. Espera ${faltan} s y vuelve a probar.`;
        entrada.value = '';
        return;
      }
      ocupado = true;
      mensaje.textContent = 'Abriendo…';
      try {
        const clave = await claveConPin(paquete, entrada.value);
        if (clave) return abrir(clave);
        mensaje.textContent = registrarFalloPin();
        entrada.value = '';
        entrada.focus();
      } finally {
        ocupado = false;
      }
    };

    const conHuella = async (automatico = false) => {
      if (ocupado || !paquete.huella) return;
      ocupado = true;
      try {
        const secreto = await secretoDeHuella(paquete.huella, paquete.huella.salPrf);
        const clave = await abrirConHuella(paquete, secreto);
        if (clave) return abrir(clave);
        mensaje.textContent = `La ${BIO} no abrió los datos. Escribe tu PIN.`;
      } catch (err) {
        if (automatico && err?.name === 'NotAllowedError') return;
        mensaje.textContent =
          err?.name === 'NotAllowedError'
            ? `${BIO} cancelada. Inténtalo de nuevo o escribe tu PIN.`
            : `${BIO} no funcionó (${err.message}). Escribe tu PIN.`;
      } finally {
        ocupado = false;
      }
    };

    const olvido = () => {
      const confirmar = h('input', {
        type: 'text',
        'aria-label': 'Escribe BORRAR',
        autocomplete: 'off',
        id: 'confirmarBorrado',
      });
      const nota = h('p', { role: 'alert', class: 'nota' });
      montar(
        caja,
        h(
          'div',
          { class: 'pin-caja' },
          h('h2', {}, '¿Olvidaste el PIN?'),
          h(
            'p',
            { class: 'nota' },
            'Sin el PIN nadie puede abrir los datos de este celular, tampoco nosotros. Puedes borrarlos y ' +
              'recuperarlos desde tu copia en la nube (Ajustes › Copias: conecta otra vez el script con la ' +
              'misma URL y token, y escribe tu frase) o desde un archivo de copia descargado.',
          ),
          h('p', { class: 'nota' }, 'Para borrar los datos de este celular, escribe BORRAR:'),
          confirmar,
          nota,
          h(
            'button',
            {
              class: 'btn-ghost peligro',
              id: 'borrarCifrados',
              onclick: async () => {
                if (confirmar.value.trim().toUpperCase() !== 'BORRAR') {
                  nota.textContent = 'Escribe BORRAR para confirmar.';
                  return;
                }
                await borrarTodo();
                guardarFallosPin(null);
                (recargar ?? (() => location.reload()))();
              },
            },
            'Borrar datos de este celular',
          ),
          h('button', { class: 'btn-ghost', onclick: pantalla }, 'Volver'),
        ),
      );
      confirmar.focus();
    };

    entrada.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') conPin();
    });

    function pantalla() {
      mensaje.textContent = '';
      montar(
        caja,
        h(
          'div',
          { class: 'pin-caja' },
          h('h2', {}, 'Finanzas'),
          h('p', { class: 'nota' }, 'Tus datos están cifrados en este celular.'),
          paquete.huella
            ? h(
                'button',
                { class: 'btn-accent', id: 'entrarHuellaCifrado', onclick: () => conHuella() },
                `Entrar con ${BIO}`,
              )
            : null,
          entrada,
          mensaje,
          h(
            'button',
            { class: paquete.huella ? 'btn-ghost' : 'btn-accent', id: 'entrarPinCifrado', onclick: conPin },
            paquete.huella ? 'Entrar con PIN' : 'Entrar',
          ),
          h('button', { class: 'btn-ghost', id: 'olvidePin', onclick: olvido }, 'Olvidé el PIN'),
        ),
      );
      caja.hidden = false;
    }

    pantalla();
    if (paquete.huella && pedirAlAbrir()) conHuella(true);
    else if (!paquete.huella) entrada.focus();
  });
}
