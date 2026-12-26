// Riquadro di firma (mouse, dito o penna) e modulo nome/cognome.
import { h, L, api, state, field, errorLine, guard } from './core.js';

function signaturePad() {
  const canvas = h('canvas', { width: 600, height: 200, className: 'sign-pad', 'aria-label': L('Riquadro per la firma', 'Signature box') });
  const ctx = canvas.getContext('2d');
  let drawing = false;
  let length = 0;
  let last;
  const clear = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    length = 0;
  };
  const point = (e) => {
    const box = canvas.getBoundingClientRect();
    return [(e.clientX - box.left) * (canvas.width / box.width), (e.clientY - box.top) * (canvas.height / box.height)];
  };
  const line = (to) => {
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(...last);
    ctx.lineTo(...to);
    ctx.stroke();
    length += Math.hypot(to[0] - last[0], to[1] - last[1]);
    last = to;
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drawing = true;
    last = point(e);
  });
  canvas.addEventListener('pointermove', (e) => drawing && line(point(e)));
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => (drawing = false));
  clear();
  // un semplice clic o un puntino non valgono come firma
  return { canvas, clear, signed: () => length > 60, data: () => canvas.toDataURL('image/png') };
}

export function signatureForm(shareId) {
  const pad = signaturePad();
  const error = errorLine();
  return h('form', {
    className: 'sign-form',
    onsubmit: guard(async (e) => {
      if (!pad.signed()) return (error.textContent = L('Firma nel riquadro', 'Please sign in the box'));
      const data = new FormData(e.target);
      try {
        await api(`/shares/${shareId}/sign`, {
          method: 'POST',
          body: { firstName: data.get('firstName'), lastName: data.get('lastName'), signature: pad.data() },
        });
        state.render();
      } catch (err) { error.textContent = err.message; }
    }),
  },
  h('h2', {}, L('Firma per scaricare', 'Sign to download')),
  h('div', { className: 'grid' },
    field(L('Nome', 'First name'), { name: 'firstName', required: true, maxLength: 60, autocomplete: 'given-name' }),
    field(L('Cognome', 'Last name'), { name: 'lastName', required: true, maxLength: 60, autocomplete: 'family-name' })),
  h('div', { className: 'muted' }, L('Firma qui sotto con il mouse o con il dito', 'Sign below with mouse or finger')),
  pad.canvas,
  h('p', { className: 'muted' }, L('Nome, firma, indirizzo IP, browser e orario vengono registrati e sono visibili a chi ha condiviso i file.',
    'Name, signature, IP address, browser and time are recorded and visible to the person who shared the files.')),
  error,
  h('div', { className: 'row' },
    h('button', {}, L('Conferma firma', 'Confirm signature')),
    h('button', { type: 'button', className: 'ghost', onclick: () => { pad.clear(); error.textContent = ''; } }, L('Cancella', 'Clear'))));
}
