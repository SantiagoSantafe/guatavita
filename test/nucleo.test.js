import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Alpaca } from '../src/nucleo/brokers/alpaca.js';
import { Binance } from '../src/nucleo/brokers/binance.js';
import { REAL_HABILITADO } from '../src/nucleo/brokers/index.js';
import { pesoDonchian, pesoMomentum } from '../src/nucleo/estrategias.js';
import { Mercado } from '../src/nucleo/mercado.js';
import { leToca, Nucleo, periodo } from '../src/nucleo/nucleo.js';

const cifrador = { disponible: () => true, cifrar: (t) => Buffer.from(t).map((b) => b ^ 90), descifrar: (b) => Buffer.from(b.map((x) => x ^ 90)).toString() };

function mercadoFalso(precios) {
  return Object.assign(new EventEmitter(), {
    precios: new Map(Object.entries(precios).map(([simbolo, precio]) => [simbolo, { simbolo, precio }])),
    precioDe: (s) => precios[s], estado: {}, seguir() {}, detener() {},
  });
}
function nuevo(opciones = {}) {
  const carpeta = opciones.carpeta ?? mkdtempSync(join(tmpdir(), 'mi-'));
  return { carpeta, n: new Nucleo({ carpeta, cifrador, mercado: mercadoFalso({ BTCUSDT: 50_000, AAPL: 200 }), ...opciones }) };
}
const compra = (monto, extra) => ({ cuenta: 'simulada', simbolo: 'BTCUSDT', lado: 'compra', monto, ...extra });

test('la cuenta simulada compra, vende y conserva el dinero al reiniciar', async () => {
  const { n, carpeta } = nuevo();
  await n.ordenar(compra(500));
  let c = await n.cuenta('simulada');
  assert.ok(Math.abs(c.total - 9999.5) < 1e-6);
  await n.ordenar(compra(9999, { lado: 'venta' }));      // vende como mucho lo que hay
  c = await nuevo({ carpeta }).n.cuenta('simulada');
  assert.deepEqual(c.posiciones, []);
  assert.ok(Math.abs(c.total - 9999) < 1e-6);
});

test('los límites y la pausa frenan compras, pero no ventas', async () => {
  const { n } = nuevo();
  await assert.rejects(n.ordenar(compra(501)), /por orden/);
  await n.ordenar(compra(500));
  await n.ordenar(compra(500));
  await assert.rejects(n.ordenar(compra(1)), /al día/);
  n.pausar(true);
  await assert.rejects(n.ordenar(compra(1)), /pausa/);
  await n.ordenar(compra(100, { lado: 'venta' }));
});

test('rechaza montos y símbolos inválidos', async () => {
  const { n } = nuevo();
  for (const monto of [0, -5, NaN, 'x', Infinity]) await assert.rejects(n.ordenar(compra(monto)), /mayor que cero/);
  await assert.rejects(n.ordenar(compra(10, { simbolo: 'BTC&x=1' })), /no válido/);
});

test('las cuentas reales están bloqueadas', async () => {
  const { n } = nuevo();
  assert.equal(REAL_HABILITADO, false);
  assert.throws(() => n.guardarClaves('binance-real', { clave: 'a', secreto: 'b' }), /bloqueadas/);
  await assert.rejects(n.ordenar(compra(10, { cuenta: 'binance-real' })), /bloqueadas/);
});

test('las claves se guardan cifradas y no llegan a la interfaz', () => {
  const { n, carpeta } = nuevo();
  n.guardarClaves('alpaca-practica', { clave: 'CLAVE-PUBLICA-1234', secreto: 'SECRETO-LARGO' });
  assert.deepEqual(n.boveda.leer('alpaca-practica'), { clave: 'CLAVE-PUBLICA-1234', secreto: 'SECRETO-LARGO' });
  const visto = JSON.stringify(n.estado()) + readFileSync(join(carpeta, 'claves.json'), 'utf8') + readFileSync(join(carpeta, 'datos.json'), 'utf8');
  assert.ok(!visto.includes('SECRETO-LARGO') && !visto.includes('CLAVE-PUBLICA'));
  assert.ok(visto.includes('1234'));
});

test('sin cifrado del sistema no se guarda la clave', () => {
  const { n } = nuevo({ cifrador: { ...cifrador, disponible: () => false } });
  assert.throws(() => n.guardarClaves('alpaca-practica', { clave: 'a', secreto: 'b' }), /cifrado/);
});

test('un bot nace apagado y actúa una sola vez por período, aunque se reinicie', async () => {
  const { n, carpeta } = nuevo();
  n.crearBot({ estrategia: 'periodica', cuenta: 'simulada', simbolos: ['btcusdt'], monto: 100, frecuencia: 'diaria', hora: '10:00' });
  const [b] = n.d.bots;
  const a = (dia, h) => new Date(2026, 11, dia, h);
  await n.revisarBots(a(29, 11));
  assert.equal(n.d.simulada.efectivo, 10_000);
  b.activo = true;
  b.activadoEn = a(29, 9).getTime();
  await n.revisarBots(a(29, 9));
  assert.equal(n.d.simulada.efectivo, 10_000);
  await n.revisarBots(a(29, 11));
  await n.revisarBots(a(29, 12));
  assert.ok(Math.abs(n.d.simulada.efectivo - 9899.9) < 1e-6);
  const otro = nuevo({ carpeta }).n;
  await otro.revisarBots(a(29, 13));
  assert.ok(Math.abs(otro.d.simulada.efectivo - 9899.9) < 1e-6);
  await otro.revisarBots(a(30, 10));
  assert.ok(Math.abs(otro.d.simulada.efectivo - 9799.8) < 1e-6);
});

test('encender un bot después de su hora no lo dispara hoy', () => {
  const b = { activo: true, hora: '10:00', frecuencia: 'diaria', ultimoPeriodo: null, activadoEn: new Date(2026, 11, 29, 15).getTime() };
  assert.equal(leToca(b, new Date(2026, 11, 29, 16)), false);
  assert.equal(leToca(b, new Date(2026, 11, 30, 10)), true);
  assert.equal(periodo('semanal', new Date(2026, 11, 27)), 'semana 2026-12-21');
});

test('si no se sabe si una orden entró, el bot se apaga', async () => {
  let envios = 0;
  const pedir = async (url, o) => {
    if (o?.method === 'POST') { envios++; throw Object.assign(new Error('Sin respuesta'), { incierto: true }); }
    return {};
  };
  const { n } = nuevo({ pedir });
  n.guardarClaves('binance-practica', { clave: 'k', secreto: 's' });
  n.crearBot({ estrategia: 'periodica', cuenta: 'binance-practica', simbolos: ['BTCUSDT', 'ETHUSDT'], monto: 100, frecuencia: 'diaria', hora: '10:00' });
  Object.assign(n.d.bots[0], { activo: true, activadoEn: 0 });
  await n.revisarBots(new Date(2026, 11, 29, 11));
  assert.equal(envios, 1);
  assert.equal(n.d.bots[0].activo, false);
});

test('las reglas de tendencia dan lo mismo que la versión de Python', () => {
  const d = JSON.parse(readFileSync(new URL('./tendencia.json', import.meta.url)));
  for (let k = 0; k < 60; k++) {
    const c = d.cierres.slice(0, d.cierres.length - 59 + k);
    assert.ok(Math.abs(pesoDonchian(c) - d.donchian[k]) < 1e-9, `donchian ${k}`);
    assert.ok(Math.abs(pesoMomentum(c) - d.momentum[k]) < 1e-9, `momentum ${k}`);
  }
});

test('Binance: firma, red de pruebas y descuento de la comisión', async () => {
  let visto;
  const pedir = async (url, o) => {
    visto = { url: new URL(url), ...o };
    return { orderId: 7, status: 'FILLED', executedQty: '0.002', cummulativeQuoteQty: '100', fills: [{ commissionAsset: 'BTC', commission: '0.000002' }] };
  };
  const r = await new Binance({ clave: 'K', secreto: 'S' }, { pedir, ahora: () => 1 }).ordenar(compra(100));
  assert.equal(visto.url.host, 'testnet.binance.vision');
  const q = visto.url.search.slice(1);
  const [cuerpo, firma] = q.split('&signature=');
  assert.equal(firma, createHmac('sha256', 'S').update(cuerpo).digest('hex'));
  assert.equal(visto.url.searchParams.get('quoteOrderQty'), '100.00');
  assert.ok(Math.abs(r.cantidad - 0.001998) < 1e-12);
  assert.equal(r.precio, 50_000);
});

test('Alpaca: usa la cuenta de práctica y no inventa ejecuciones', async () => {
  let visto;
  const pedir = async (url, o) => { visto = { url, ...o }; return { id: 'x', status: 'accepted', filled_qty: '0', filled_avg_price: null }; };
  const r = await new Alpaca({ clave: 'K', secreto: 'S' }, { pedir }).ordenar({ simbolo: 'AAPL', lado: 'compra', monto: 25 });
  assert.equal(visto.url, 'https://paper-api.alpaca.markets/v2/orders');
  assert.equal(JSON.parse(visto.body).notional, '25.00');
  assert.deepEqual(r, { id: 'x', estado: 'enviada', cantidad: null, precio: null });
});

test('mercado: autentica en Alpaca, recibe precios y reconecta', async () => {
  const abiertos = [];
  class WS {
    constructor(url) { this.url = url; this.enviados = []; abiertos.push(this); }
    send(x) { this.enviados.push(JSON.parse(x)); }
    close() { this.onclose?.(); }
  }
  const m = new Mercado({ WebSocket: WS, pedir: async () => ({ AAPL: { latestTrade: { p: 200, t: '2026-12-29T15:00:00Z' }, prevDailyBar: { c: 160 } } }) });
  m.seguir(['AAPL', 'BTCUSDT'], { clave: 'K', secreto: 'S' });
  const [cripto, acciones] = abiertos;
  acciones.onopen();
  acciones.onmessage({ data: '[{"T":"success","msg":"authenticated"}]' });
  assert.deepEqual(acciones.enviados.map((x) => x.action), ['auth', 'subscribe']);
  await new Promise(setImmediate);
  acciones.onmessage({ data: '[{"T":"t","S":"AAPL","p":208,"t":"2026-12-29T15:00:01Z"}]' });
  assert.ok(Math.abs(m.precios.get('AAPL').cambio - 0.3) < 1e-9);
  cripto.onmessage({ data: '{"data":{"s":"BTCUSDT","c":"110","o":"100","E":1}}' });
  assert.equal(m.precioDe('BTCUSDT'), 110);
  assert.deepEqual(m.estado, { accion: 'en vivo', cripto: 'en vivo' });
  cripto.close();
  assert.equal(m.estado.cripto, 'reconectando');
  await new Promise((r) => { setTimeout(r, 1100); });
  assert.equal(abiertos.length, 3);
  m.detener();
});
