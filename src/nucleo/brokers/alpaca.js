import { randomUUID } from 'node:crypto';
import { pedirJson } from '../red.js';

/** Acciones de EE. UU. Documentación: https://docs.alpaca.markets/ */
export class Alpaca {
  constructor({ clave, secreto }, { real = false, pedir = pedirJson } = {}) {
    this.base = real ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets';
    this.cabeceras = { 'APCA-API-KEY-ID': clave, 'APCA-API-SECRET-KEY': secreto };
    this.pedir = pedir;
  }

  #api(ruta, opciones = {}) {
    return this.pedir(this.base + ruta, { ...opciones, headers: { ...this.cabeceras, ...opciones.headers } });
  }

  async cuenta() {
    const [c, ps] = await Promise.all([this.#api('/v2/account'), this.#api('/v2/positions')]);
    return {
      efectivo: Number(c.cash),
      total: Number(c.equity),
      posiciones: ps.map((p) => ({
        simbolo: p.symbol, cantidad: Number(p.qty), precio: Number(p.current_price), valor: Number(p.market_value),
      })),
      completa: true,
    };
  }

  async ordenar({ simbolo, lado, monto, cantidad }) {
    const o = await this.#api('/v2/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: simbolo,
        side: lado === 'compra' ? 'buy' : 'sell',
        type: 'market',
        time_in_force: 'day',
        client_order_id: randomUUID(),
        ...(cantidad ? { qty: String(cantidad) } : { notional: monto.toFixed(2) }),
      }),
    });
    // Alpaca responde antes de ejecutar; con la bolsa cerrada la orden queda en espera.
    const lista = o.status === 'filled';
    return {
      id: o.id,
      estado: lista ? 'ejecutada' : 'enviada',
      cantidad: Number(o.filled_qty) || null,
      precio: Number(o.filled_avg_price) || null,
    };
  }
}
