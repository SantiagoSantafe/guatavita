import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { Almacen, Boveda } from './almacen.js';
import { abrirCuenta, CUENTAS, REAL_HABILITADO, tipoDe } from './brokers/index.js';
import { ESTRATEGIAS } from './estrategias.js';
import { Mercado } from './mercado.js';
import { pedirJson } from './red.js';

const INICIAL = {
  simbolos: ['AAPL', 'MSFT', 'SPY', 'BTCUSDT', 'ETHUSDT'],
  simulada: { efectivo: 10_000, unidades: {} },
  limites: { porOrden: 500, porDia: 1000 },
  comprado: { dia: null, monto: 0 },
  pausado: false,
  bots: [],
  actividad: [],
};

const dos = (n) => String(n).padStart(2, '0');
const diaDe = (d) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;

/** Identifica el período en curso, para que un bot actúe una sola vez en cada uno. */
export function periodo(frecuencia, d) {
  if (frecuencia === 'mensual') return diaDe(d).slice(0, 7);
  if (frecuencia === 'semanal') {
    const lunes = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    return `semana ${diaDe(lunes)}`;
  }
  return diaDe(d);
}

export function leToca(bot, ahora) {
  if (!bot.activo) return false;
  const [h, m] = bot.hora.split(':').map(Number);
  const cita = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), h, m);
  return ahora >= cita && cita.getTime() >= bot.activadoEn && bot.ultimoPeriodo !== periodo(bot.frecuencia, ahora);
}

/** Toda la lógica de la app, sin depender de Electron. */
export class Nucleo extends EventEmitter {
  constructor({ carpeta, cifrador, mercado = new Mercado(), pedir = pedirJson }) {
    super();
    this.almacen = new Almacen(join(carpeta, 'datos.json'), INICIAL);
    this.boveda = new Boveda(join(carpeta, 'claves.json'), cifrador);
    this.mercado = mercado;
    this.pedir = pedir;
    this.enCurso = false;
    mercado.on('aviso', (t) => {
      if (this.d.actividad[0]?.texto !== t) this.anotar('aviso', t);     // no repetir en cada reconexión
    });
  }

  get d() {
    return this.almacen.datos;
  }

  iniciar() {
    this.#seguir();
    this.reloj = setInterval(() => this.revisarBots(), 20_000);
  }

  detener() {
    clearInterval(this.reloj);
    this.mercado.detener();
  }

  #seguir() {
    const todos = new Set([...this.d.simbolos, ...this.d.bots.flatMap((b) => b.simbolos), ...Object.keys(this.d.simulada.unidades)]);
    this.mercado.seguir([...todos], this.boveda.leer('alpaca-practica'));
  }

  #guardar() {
    this.almacen.guardar();
    this.emit('cambio');
  }

  anotar(tipo, texto) {
    this.d.actividad = [{ hora: Date.now(), tipo, texto }, ...this.d.actividad].slice(0, 200);
    this.#guardar();
  }

  /** Lo que ve la interfaz. Nunca incluye claves. */
  estado() {
    const { simbolos, limites, pausado, bots, actividad } = this.d;
    return {
      simbolos, limites, pausado, bots, actividad,
      compradoHoy: this.#compradoHoy(),
      mercado: this.mercado.estado,
      precios: Object.fromEntries(this.mercado.precios),
      cuentas: Object.entries(CUENTAS).map(([id, c]) => ({
        id, ...c, bloqueada: Boolean(c.real && !REAL_HABILITADO), clave: this.boveda.final(id),
      })),
      estrategias: Object.entries(ESTRATEGIAS).map(([id, { ordenes, ...e }]) => ({ id, ...e })),
    };
  }

  // ---------- símbolos, claves y límites ----------
  agregarSimbolo(texto) {
    const s = limpiarSimbolo(texto);
    if (!this.d.simbolos.includes(s)) this.d.simbolos.push(s);
    this.#guardar();
    this.#seguir();
  }

  quitarSimbolo(s) {
    this.d.simbolos = this.d.simbolos.filter((x) => x !== s);
    this.#guardar();
    this.#seguir();
  }

  guardarClaves(cuenta, claves) {
    const c = CUENTAS[cuenta];
    if (!c?.pideClaves) throw new Error('Esa cuenta no usa claves');
    if (c.real && !REAL_HABILITADO) throw new Error('Las cuentas reales están bloqueadas en esta versión');
    this.boveda.guardar(cuenta, claves);
    this.anotar('cuenta', `Claves de ${c.nombre} guardadas`);
    this.#seguir();
  }

  borrarClaves(cuenta) {
    this.boveda.borrar(cuenta);
    for (const b of this.d.bots) if (b.cuenta === cuenta) b.activo = false;
    this.anotar('cuenta', `Claves de ${CUENTAS[cuenta]?.nombre} borradas`);
    this.#seguir();
  }

  fijarLimites({ porOrden, porDia }) {
    this.d.limites = { porOrden: positivo(porOrden, 'límite por orden'), porDia: positivo(porDia, 'límite por día') };
    this.anotar('límites', `Máximo ${porOrden} USD por orden y ${porDia} USD de compras al día`);
  }

  pausar(si) {
    this.d.pausado = Boolean(si);
    this.anotar('pausa', si ? 'Todo en pausa: sin compras ni bots' : 'Pausa retirada');
  }

  // ---------- órdenes ----------
  #cuenta(id) {
    return abrirCuenta(id, { boveda: this.boveda, almacen: this.almacen, precioDe: this.mercado.precioDe, pedir: this.pedir });
  }

  cuenta(id) {
    return this.#cuenta(id).cuenta();
  }

  #compradoHoy() {
    return this.d.comprado.dia === diaDe(new Date()) ? this.d.comprado.monto : 0;
  }

  /** Único camino para operar, a mano o con bots: aquí se aplican la pausa y los límites. */
  async ordenar({ cuenta, simbolo, lado, monto, cantidad }, origen = 'manual') {
    simbolo = limpiarSimbolo(simbolo);
    monto = positivo(monto, 'monto');
    if (!['compra', 'venta'].includes(lado)) throw new Error('El lado debe ser compra o venta');
    if (!CUENTAS[cuenta]?.tipos.includes(tipoDe(simbolo))) throw new Error(`Esa cuenta no opera ${simbolo}`);
    const broker = this.#cuenta(cuenta);
    if (lado === 'compra') {
      const { porOrden, porDia } = this.d.limites;
      if (this.d.pausado) throw new Error('Está todo en pausa: solo se puede vender');
      if (monto > porOrden) throw new Error(`Supera el límite de ${porOrden} USD por orden`);
      const hoy = this.#compradoHoy();
      if (hoy + monto > porDia) throw new Error(`Supera el límite de ${porDia} USD de compras al día`);
      // Se descuenta antes de enviar: si la respuesta se pierde, el límite ya cuenta esa orden
      this.d.comprado = { dia: diaDe(new Date()), monto: hoy + monto };
      this.#guardar();
    }
    const quien = `${origen} · ${CUENTAS[cuenta].nombre} · ${lado} ${simbolo}`;
    try {
      const r = await broker.ordenar({ simbolo, lado, monto, cantidad });
      this.anotar('orden', `${quien}: ${r.estado}, ${r.cantidad ? `${+r.cantidad.toFixed(6)} a ${r.precio?.toFixed(2)}` : `${monto.toFixed(2)} USD`}`);
      return r;
    } catch (e) {
      if (lado === 'compra' && !e.incierto) this.d.comprado.monto -= monto;
      this.anotar('error', `${quien}: ${e.message}${e.incierto ? '. Revisa en el bróker si la orden entró' : ''}`);
      throw e;
    }
  }

  // ---------- bots ----------
  crearBot({ estrategia, cuenta, simbolos, monto, frecuencia, hora }) {
    const e = ESTRATEGIAS[estrategia];
    if (!e) throw new Error('Estrategia desconocida');
    const lista = [...new Set((simbolos ?? []).map(limpiarSimbolo))];
    if (!lista.length) throw new Error('Indica al menos un símbolo');
    for (const s of lista) {
      if (!e.tipos.includes(tipoDe(s))) throw new Error(`${e.nombre} no admite ${s}`);
      if (!CUENTAS[cuenta]?.tipos.includes(tipoDe(s))) throw new Error(`Esa cuenta no opera ${s}`);
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new Error('Hora no válida');
    frecuencia = e.frecuencia ?? frecuencia;
    if (!['diaria', 'semanal', 'mensual'].includes(frecuencia)) throw new Error('Frecuencia no válida');
    this.d.bots.push({
      id: randomUUID(), estrategia, cuenta, simbolos: lista, monto: positivo(monto, 'monto'), frecuencia, hora,
      activo: false, activadoEn: null, ultimoPeriodo: null, unidades: {},
    });
    this.anotar('bot', `Bot creado (${e.nombre}, ${lista.join(', ')}). Está apagado`);
    this.#seguir();
  }

  #bot(id) {
    const b = this.d.bots.find((x) => x.id === id);
    if (!b) throw new Error('Ese bot ya no existe');
    return b;
  }

  activarBot(id, si) {
    const b = this.#bot(id);
    if (si) this.#cuenta(b.cuenta);     // falla si faltan claves o la cuenta está bloqueada
    b.activo = Boolean(si);
    b.activadoEn = si ? Date.now() : null;
    this.anotar('bot', `${ESTRATEGIAS[b.estrategia].nombre} (${b.simbolos.join(', ')}) ${si ? 'encendido' : 'apagado'}`);
  }

  borrarBot(id) {
    const b = this.#bot(id);
    this.d.bots = this.d.bots.filter((x) => x !== b);
    this.anotar('bot', `Bot borrado (${b.simbolos.join(', ')}). Lo que compró sigue en la cuenta`);
  }

  async revisarBots(ahora = new Date()) {
    if (this.enCurso || this.d.pausado) return;
    this.enCurso = true;
    try {
      for (const b of this.d.bots) if (leToca(b, ahora)) await this.#correrBot(b, ahora);
    } finally {
      this.enCurso = false;
    }
  }

  async #correrBot(b, ahora) {
    const nombre = `bot ${ESTRATEGIAS[b.estrategia].nombre}`;
    let ordenes;
    try {
      ordenes = await ESTRATEGIAS[b.estrategia].ordenes({ bot: b, precio: this.mercado.precioDe, cierres: this.#cierres });
    } catch (e) {
      // Aún no se envió nada: se volverá a intentar. Se anota una vez por período
      const clave = `${periodo(b.frecuencia, ahora)} ${e.message}`;
      if (b.ultimoFallo !== clave) {
        b.ultimoFallo = clave;
        this.anotar('error', `${nombre}: ${e.message}. Se reintentará`);
      }
      return;
    }
    // Se marca como hecho ANTES de enviar: si la app se cierra a mitad, no compra dos veces
    b.ultimoPeriodo = periodo(b.frecuencia, ahora);
    this.#guardar();
    if (!ordenes.length) this.anotar('bot', `${nombre}: sin cambios`);
    for (const o of ordenes) {
      try {
        const r = await this.ordenar({ ...o, cuenta: b.cuenta }, nombre);
        if (r.cantidad) {
          const q = (b.unidades[o.simbolo] ?? 0) + (o.lado === 'compra' ? 1 : -1) * r.cantidad;
          if (q > 1e-9) b.unidades[o.simbolo] = q;
          else delete b.unidades[o.simbolo];
          this.#guardar();
        }
      } catch (e) {
        if (e.incierto) {
          this.activarBot(b.id, false);     // no se sabe si la orden entró: que lo revise una persona
          return;
        }
      }
    }
  }

  /** Cierres diarios ya terminados, desde la API pública de Binance. */
  #cierres = async (simbolo) => {
    const velas = await this.pedir(
      `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(simbolo)}&interval=1d&limit=1000`);
    return velas.filter((v) => v[6] < Date.now()).map((v) => Number(v[4]));
  };
}

function limpiarSimbolo(t) {
  const s = String(t ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.]{0,14}$/.test(s)) throw new Error(`Símbolo no válido: ${s || '(vacío)'}`);
  return s;
}

function positivo(x, nombre) {
  const n = Number(x);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`El ${nombre} debe ser mayor que cero`);
  return n;
}
