import { EventEmitter } from 'node:events';
import { tipoDe } from './brokers/index.js';
import { pedirJson } from './red.js';

const BINANCE = 'wss://data-stream.binance.vision/stream?streams=';
const ALPACA = 'wss://stream.data.alpaca.markets/v2/iex';

/** Conexión que se reabre sola, con esperas crecientes. */
class Canal {
  constructor({ url, alAbrir, alMensaje, alEstado, WebSocket }) {
    Object.assign(this, { url, alAbrir, alMensaje, alEstado, WS: WebSocket, intentos: 0 });
    this.#abrir();
  }

  #abrir() {
    this.alEstado('conectando');
    const ws = new this.WS(this.url);
    this.ws = ws;
    ws.onopen = () => this.alAbrir?.(ws);
    ws.onmessage = (m) => {
      this.#vigilar();
      this.alMensaje(JSON.parse(m.data), this);
    };
    ws.onclose = () => {
      clearTimeout(this.vigia);
      if (this.cerrado) return;
      this.alEstado('reconectando');
      this.espera = setTimeout(() => this.#abrir(), Math.min(1000 * 2 ** this.intentos++, 60_000));
    };
    ws.onerror = () => ws.close();
    this.#vigilar();
  }

  // Una conexión muerta puede no avisar: en cripto, 60 s sin datos es señal de corte
  #vigilar() {
    clearTimeout(this.vigia);
    if (this.url.startsWith(BINANCE)) this.vigia = setTimeout(() => this.ws.close(), 60_000);
  }

  vivo() {
    this.intentos = 0;
    this.alEstado('en vivo');
  }

  cerrar() {
    this.cerrado = true;
    clearTimeout(this.espera);
    clearTimeout(this.vigia);
    this.ws.close();
  }
}

/** Precios en tiempo real. Eventos: 'precio' {simbolo, precio, cambio, hora} y 'estado' {accion, cripto}. */
export class Mercado extends EventEmitter {
  constructor({ WebSocket = globalThis.WebSocket, pedir = pedirJson } = {}) {
    super();
    this.WS = WebSocket;
    this.pedir = pedir;
    this.precios = new Map();
    this.estado = { accion: 'sin símbolos', cripto: 'sin símbolos' };
  }

  precioDe = (simbolo) => this.precios.get(simbolo)?.precio;

  #poner(simbolo, precio, referencia, hora = Date.now()) {
    const ref = referencia || this.precios.get(simbolo)?.referencia || null;
    const p = { simbolo, precio, referencia: ref, cambio: ref ? precio / ref - 1 : null, hora };
    this.precios.set(simbolo, p);
    this.emit('precio', p);
  }

  #estado(tipo, valor) {
    if (this.estado[tipo] === valor) return;
    this.estado[tipo] = valor;
    this.emit('estado', { ...this.estado });
  }

  /** Vuelve a suscribirse. clavesAlpaca: {clave, secreto} o null. */
  seguir(simbolos, clavesAlpaca) {
    this.detener();
    const cripto = simbolos.filter((s) => tipoDe(s) === 'cripto');
    const acciones = simbolos.filter((s) => tipoDe(s) === 'accion');
    if (cripto.length) {
      this.canalCripto = new Canal({
        WebSocket: this.WS,
        url: BINANCE + cripto.map((s) => `${s.toLowerCase()}@miniTicker`).join('/'),
        alEstado: (e) => this.#estado('cripto', e),
        alMensaje: ({ data: d }, canal) => {
          if (!d?.c) return;
          canal.vivo();
          this.#poner(d.s, Number(d.c), Number(d.o), d.E);
        },
      });
    } else this.#estado('cripto', 'sin símbolos');

    if (acciones.length && clavesAlpaca) this.#acciones(acciones, clavesAlpaca);
    else this.#estado('accion', acciones.length ? 'falta la clave de Alpaca' : 'sin símbolos');
  }

  #acciones(acciones, { clave, secreto }) {
    // Último precio y cierre anterior, para mostrar algo también con la bolsa cerrada
    this.pedir(`https://data.alpaca.markets/v2/stocks/snapshots?feed=iex&symbols=${acciones.join(',')}`, {
      headers: { 'APCA-API-KEY-ID': clave, 'APCA-API-SECRET-KEY': secreto },
    }).then((r) => {
      for (const [s, x] of Object.entries(r)) {
        if (x?.latestTrade) this.#poner(s, x.latestTrade.p, x.prevDailyBar?.c, Date.parse(x.latestTrade.t));
      }
    }).catch((e) => this.emit('aviso', `Acciones: ${e.message}`));

    this.canalAcciones = new Canal({
      WebSocket: this.WS,
      url: ALPACA,
      alEstado: (e) => this.#estado('accion', e),
      alAbrir: (ws) => ws.send(JSON.stringify({ action: 'auth', key: clave, secret: secreto })),
      alMensaje: (mensajes, canal) => {
        for (const m of mensajes) {
          if (m.T === 'success' && m.msg === 'authenticated') {
            canal.ws.send(JSON.stringify({ action: 'subscribe', trades: acciones }));
            canal.vivo();
          } else if (m.T === 't') this.#poner(m.S, m.p, null, Date.parse(m.t));
          else if (m.T === 'error') {
            this.emit('aviso', `Alpaca: ${m.msg}`);
            if (m.code === 402 || m.code === 401) {     // clave rechazada: no insistir
              canal.cerrar();
              this.#estado('accion', 'clave rechazada');
            }
          }
        }
      },
    });
  }

  detener() {
    this.canalCripto?.cerrar();
    this.canalAcciones?.cerrar();
    this.canalCripto = this.canalAcciones = null;
  }
}
