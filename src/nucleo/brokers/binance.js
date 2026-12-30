import { createHmac, randomUUID } from 'node:crypto';
import { pedirJson } from '../red.js';

/** Criptomonedas al contado. Documentación: https://developers.binance.com/docs/binance-spot-api-docs */
export class Binance {
  constructor({ clave, secreto }, { real = false, pedir = pedirJson, ahora = Date.now } = {}) {
    this.base = real ? 'https://api.binance.com' : 'https://testnet.binance.vision';
    this.clave = clave;
    this.secreto = secreto;
    this.pedir = pedir;
    this.ahora = ahora;
  }

  #firmado(metodo, ruta, params = {}) {
    const q = new URLSearchParams({ ...params, recvWindow: '5000', timestamp: String(this.ahora()) });
    q.append('signature', createHmac('sha256', this.secreto).update(q.toString()).digest('hex'));
    return this.pedir(`${this.base}${ruta}?${q}`, { method: metodo, headers: { 'X-MBX-APIKEY': this.clave } });
  }

  async cuenta() {
    const [c, precios] = await Promise.all([
      this.#firmado('GET', '/api/v3/account', { omitZeroBalances: 'true' }),
      this.pedir(`${this.base}/api/v3/ticker/price`),
    ]);
    const precio = new Map(precios.map((p) => [p.symbol, Number(p.price)]));
    let efectivo = 0;
    const posiciones = [];
    for (const b of c.balances) {
      const cantidad = Number(b.free) + Number(b.locked);
      if (b.asset === 'USDT') efectivo = cantidad;
      else if (cantidad && precio.has(`${b.asset}USDT`)) {
        const p = precio.get(`${b.asset}USDT`);
        posiciones.push({ simbolo: `${b.asset}USDT`, cantidad, precio: p, valor: p * cantidad });
      }
    }
    posiciones.sort((a, b) => b.valor - a.valor);
    return { efectivo, posiciones, total: posiciones.reduce((s, p) => s + p.valor, efectivo), completa: true };
  }

  async #redondear(simbolo, cantidad) {
    const info = await this.pedir(`${this.base}/api/v3/exchangeInfo?symbol=${encodeURIComponent(simbolo)}`);
    const paso = info.symbols[0].filters.find((f) => f.filterType === 'LOT_SIZE').stepSize;
    const decimales = Math.max(0, paso.replace(/0+$/, '').split('.')[1]?.length ?? 0);
    return (Math.floor(cantidad / Number(paso) + 1e-9) * Number(paso)).toFixed(decimales);
  }

  async ordenar({ simbolo, lado, monto, cantidad }) {
    const o = await this.#firmado('POST', '/api/v3/order', {
      symbol: simbolo,
      side: lado === 'compra' ? 'BUY' : 'SELL',
      type: 'MARKET',
      newClientOrderId: randomUUID(),
      newOrderRespType: 'FULL',
      ...(cantidad ? { quantity: await this.#redondear(simbolo, cantidad) } : { quoteOrderQty: monto.toFixed(2) }),
    });
    const bruta = Number(o.executedQty);
    // Al comprar, Binance puede cobrar la comisión en la propia moneda
    const base = simbolo.replace(/USDT$/, '');
    const comision = lado === 'compra'
      ? (o.fills ?? []).filter((f) => f.commissionAsset === base).reduce((s, f) => s + Number(f.commission), 0) : 0;
    return {
      id: String(o.orderId),
      estado: o.status === 'FILLED' ? 'ejecutada' : o.status.toLowerCase(),
      cantidad: bruta - comision,
      precio: bruta ? Number(o.cummulativeQuoteQty) / bruta : null,
    };
  }
}
