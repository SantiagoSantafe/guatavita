/* global app */
const $ = (id) => document.getElementById(id);
const dinero = new Intl.NumberFormat('es', { style: 'currency', currency: 'USD' });
const cantidad = new Intl.NumberFormat('es', { maximumFractionDigits: 6 });
const porciento = new Intl.NumberFormat('es', { style: 'percent', minimumFractionDigits: 2, signDisplay: 'exceptZero' });
const hora = new Intl.DateTimeFormat('es', { timeStyle: 'medium' });
const fecha = new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' });

let e;                       // último estado recibido
let vista = 'mercado';
const filas = new Map();     // símbolo -> celdas de la tabla de precios

/** Crea un elemento. El texto siempre entra como texto, nunca como HTML. */
function crear(tag, props = {}, ...hijos) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...hijos);
  return n;
}

function avisar(texto) {
  $('aviso').textContent = texto;
  $('aviso').hidden = false;
  clearTimeout(avisar.reloj);
  avisar.reloj = setTimeout(() => { $('aviso').hidden = true; }, 6000);
}

async function hacer(...args) {
  try {
    return { valor: await app.pedir(...args) };
  } catch (err) {
    avisar(err.message);
    return null;
  }
}

function alEnviar(id, f) {
  $(id).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const boton = ev.target.querySelector('button');
    boton.disabled = true;      // evita enviar dos veces la misma orden
    try {
      await f(Object.fromEntries(new FormData(ev.target)), ev.target);
    } finally {
      boton.disabled = false;
    }
  });
}

// ---------- mercado ----------
function pintarPrecio(p) {
  const f = filas.get(p.simbolo);
  if (!f) return;
  f.precio.textContent = dinero.format(p.precio);
  f.cambio.textContent = p.cambio === null ? '–' : porciento.format(p.cambio);
  f.cambio.className = `n ${p.cambio > 0 ? 'sube' : p.cambio < 0 ? 'baja' : ''}`;
  f.hora.textContent = hora.format(p.hora);
}

function pintarMercado() {
  if ([...filas.keys()].join() !== e.simbolos.join()) {
    filas.clear();
    $('precios').replaceChildren(...e.simbolos.map((s) => {
      const f = { precio: crear('td', { className: 'n', textContent: '–' }), cambio: crear('td', { className: 'n', textContent: '–' }), hora: crear('td', { className: 'n vacio', textContent: 'sin datos' }) };
      filas.set(s, f);
      const quitar = crear('button', { textContent: 'Quitar', onclick: () => hacer('quitarSimbolo', s) });
      quitar.setAttribute('aria-label', `Quitar ${s}`);
      return crear('tr', {}, crear('td', {}, crear('strong', { textContent: s })), f.precio, f.cambio, f.hora, crear('td', { className: 'n' }, quitar));
    }));
    $('lista-simbolos').replaceChildren(...e.simbolos.map((s) => crear('option', { value: s })));
  }
  Object.values(e.precios).forEach(pintarPrecio);
  $('conexion').textContent = `Acciones: ${e.mercado.accion} · Cripto: ${e.mercado.cripto}`;
}

// ---------- cartera ----------
let turno = 0;
async function pintarCartera() {
  const id = $('cuenta').value;
  const mio = ++turno;
  const r = await hacer('cuenta', id);
  if (mio !== turno) return;      // llegó tarde: ya se eligió otra cuenta
  const c = r?.valor;
  $('total').textContent = c ? `${dinero.format(c.total)}${c.completa ? '' : ' (faltan precios)'}` : '–';
  const vacia = crear('tr', {}, crear('td', { colSpan: 4, className: 'vacio', textContent: c ? 'Sin inversiones todavía.' : 'No se pudo leer la cuenta.' }));
  $('posiciones').replaceChildren(
    ...(c?.posiciones.length ? c.posiciones.map((p) => crear('tr', {},
      crear('td', { textContent: p.simbolo }), crear('td', { className: 'n', textContent: cantidad.format(p.cantidad) }),
      crear('td', { className: 'n', textContent: p.precio === null ? '–' : dinero.format(p.precio) }),
      crear('td', { className: 'n', textContent: p.valor === null ? '–' : dinero.format(p.valor) }))) : [vacia]),
    ...(c ? [crear('tr', {}, crear('td', { colSpan: 3, textContent: 'Efectivo' }), crear('td', { className: 'n', textContent: dinero.format(c.efectivo) }))] : []),
  );
}

const usable = (c) => !c.bloqueada && (!c.pideClaves || c.clave);
function opcionesDeCuenta(select, cuentas) {
  const antes = select.value;
  select.replaceChildren(...cuentas.map((c) => crear('option', { value: c.id, textContent: c.nombre })));
  if (cuentas.some((c) => c.id === antes)) select.value = antes;
}

// ---------- bots ----------
function pintarBots() {
  $('lista-bots').replaceChildren(...(e.bots.length ? e.bots.map((b) => {
    const est = e.estrategias.find((x) => x.id === b.estrategia);
    const cta = e.cuentas.find((x) => x.id === b.cuenta);
    return crear('li', {},
      crear('div', {},
        crear('strong', { textContent: `${est.nombre}: ${b.simbolos.join(', ')}` }), crear('br'),
        crear('span', { className: 'vacio', textContent: `${cta.nombre} · ${dinero.format(b.monto)} · ${b.frecuencia} a las ${b.hora} · ${b.activo ? 'encendido' : 'apagado'}` })),
      crear('button', { textContent: b.activo ? 'Apagar' : 'Encender', onclick: () => hacer('activarBot', b.id, !b.activo) }),
      crear('button', { textContent: 'Borrar', disabled: b.activo, title: b.activo ? 'Apágalo antes de borrarlo' : '', onclick: () => hacer('borrarBot', b.id) }));
  }) : [crear('li', { className: 'vacio', textContent: 'Todavía no hay bots.' })]));
}

function ajustarFormularioBot() {
  const est = e.estrategias.find((x) => x.id === $('f-bot').estrategia.value);
  $('detalle').textContent = est.detalle;
  $('l-frecuencia').hidden = Boolean(est.frecuencia);
  $('t-monto').textContent = est.frecuencia ? 'Capital del bot (USD)' : 'Monto por compra (USD)';
  opcionesDeCuenta($('f-bot').cuenta, e.cuentas.filter((c) => usable(c) && c.tipos.some((t) => est.tipos.includes(t))));
}

// ---------- cuentas ----------
function pintarCuentas() {
  $('cuentas').replaceChildren(...e.cuentas.filter((c) => c.pideClaves).map((c) => {
    if (c.bloqueada) return crear('div', { className: 'tarjeta' }, crear('h3', { textContent: c.nombre }), crear('p', { textContent: 'Bloqueada en esta versión: primero hay que validar todo en práctica.' }));
    if (c.clave) {
      return crear('div', { className: 'tarjeta' }, crear('h3', { textContent: c.nombre }),
        crear('p', { textContent: `Clave guardada, terminada en ${c.clave}.` }),
        crear('div', { className: 'linea' }, crear('button', { textContent: 'Borrar claves', onclick: () => hacer('borrarClaves', c.id) })));
    }
    const campo = (nombre, texto) => crear('label', {}, texto, crear('input', { name: nombre, type: 'password', autocomplete: 'off', required: true }));
    const f = crear('form', { className: 'tarjeta' }, crear('h3', { textContent: c.nombre }),
      crear('div', { className: 'linea' }, campo('clave', 'Clave de API'), campo('secreto', 'Secreto'), crear('button', { textContent: 'Guardar' })));
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      hacer('guardarClaves', c.id, Object.fromEntries(new FormData(f)));
      f.reset();
    });
    return f;
  }));
}

// ---------- general ----------
let firmaCuentas;
async function actualizar() {
  const r = await hacer('estado');
  if (!r) return;
  e = r.valor;
  pintarMercado();
  pintarBots();
  const firma = JSON.stringify(e.cuentas);
  if (firma !== firmaCuentas) {       // no redibujar mientras se escribe una clave
    firmaCuentas = firma;
    pintarCuentas();
    opcionesDeCuenta($('cuenta'), e.cuentas.filter(usable));
    if (!$('f-bot').estrategia.options.length) {
      $('f-bot').estrategia.replaceChildren(...e.estrategias.map((x) => crear('option', { value: x.id, textContent: x.nombre })));
    }
    ajustarFormularioBot();
  }
  if (!$('f-limites').contains(document.activeElement)) {
    $('f-limites').porOrden.value = e.limites.porOrden;
    $('f-limites').porDia.value = e.limites.porDia;
  }
  $('pausa').textContent = e.pausado ? 'En pausa: reanudar' : 'Pausar todo';
  $('pausa').classList.toggle('activa', e.pausado);
  $('registro').replaceChildren(...(e.actividad.length ? e.actividad.map((a) => crear('li', { className: a.tipo },
    crear('time', { textContent: fecha.format(a.hora) }), crear('span', { textContent: a.tipo }), crear('div', { textContent: a.texto })))
    : [crear('li', { className: 'vacio', textContent: 'Nada por ahora.' })]));
  if (vista === 'cartera') pintarCartera();
}

for (const b of document.querySelectorAll('[data-ir]')) {
  b.addEventListener('click', () => {
    vista = b.dataset.ir;
    for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== vista;
    for (const x of document.querySelectorAll('[data-ir]')) x.toggleAttribute('aria-current', x === b);
    if (vista === 'cartera') pintarCartera();
  });
}
$('pausa').addEventListener('click', () => hacer('pausar', !e.pausado));
$('cuenta').addEventListener('change', pintarCartera);
$('f-bot').estrategia.addEventListener('change', ajustarFormularioBot);
alEnviar('f-simbolo', async (d, f) => { if (await hacer('agregarSimbolo', d.simbolo)) f.reset(); });
alEnviar('f-orden', async (d, f) => { if ((await hacer('ordenar', { ...d, cuenta: $('cuenta').value }))?.valor) f.reset(); });
alEnviar('f-bot', async (d, f) => {
  if (await hacer('crearBot', { ...d, simbolos: d.simbolos.split(',').filter((s) => s.trim()) })) { f.reset(); ajustarFormularioBot(); }
});
alEnviar('f-limites', async (d) => { document.activeElement.blur(); await hacer('fijarLimites', d); });

app.alPrecio(pintarPrecio);
let pendiente;
app.alCambiar(() => { clearTimeout(pendiente); pendiente = setTimeout(actualizar, 80); });
actualizar();
