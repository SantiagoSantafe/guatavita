/**
 * Estrategias de los bots. Cada una recibe un contexto y devuelve las órdenes que quiere hacer;
 * no las envía. Para añadir otra, agrégala a ESTRATEGIAS.
 *
 * contexto = { bot, cierres(simbolo) -> Promise<number[]>, precio(simbolo) -> number }
 * Las cantidades compradas por cada bot se guardan en bot.unidades: nunca vende lo que no compró.
 */
const VENTANAS = [5, 10, 20, 30, 60, 90, 150, 250, 360];
const VOL_OBJETIVO = 0.25;
const MINIMO = 10; // USD por orden

function tamano(cierres, i) {
  if (i < 90) return 0;
  const r = [];
  for (let k = i - 89; k <= i; k++) r.push(cierres[k] / cierres[k - 1] - 1);
  const m = r.reduce((a, b) => a + b) / r.length;
  const vol = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) * Math.sqrt(365);
  return vol ? Math.min(VOL_OBJETIVO / vol, 1) : 0;
}

/** Peso de hoy según 9 canales Donchian con stop móvil (Zarattini, Pagani y Barbon, 2025). */
export function pesoDonchian(cierres) {
  let dentro = 0;
  for (const n of VENTANAS) {
    let lado = 0;
    let stop = 0;
    for (let i = n - 1; i < cierres.length; i++) {
      const tramo = cierres.slice(i + 1 - n, i + 1);
      const alto = Math.max(...tramo);
      const bajo = Math.min(...tramo);
      const medio = (alto + bajo) / 2;
      if (lado) {
        stop = Math.max(stop, medio);
        if (cierres[i] <= stop) lado = 0;
      }
      if (!lado && alto > bajo && cierres[i] >= alto) {
        lado = 1;
        stop = medio;
      }
    }
    dentro += lado;
  }
  return (dentro / VENTANAS.length) * tamano(cierres, cierres.length - 1);
}

/** Peso de hoy: largo si el precio supera al de hace 28 días, promediado en 7 días. */
export function pesoMomentum(cierres) {
  const n = cierres.length;
  let s = 0;
  for (let i = n - 7; i < n; i++) if (i >= 28 && cierres[i] > cierres[i - 28]) s++;
  return (s / 7) * tamano(cierres, n - 1);
}

async function seguirTendencia({ bot, cierres, precio }, peso) {
  const ventas = [];
  const compras = [];
  for (const simbolo of bot.simbolos) {
    const c = await cierres(simbolo);
    if (c.length < 400) throw new Error(`${simbolo} tiene poca historia para esta estrategia`);
    const p = precio(simbolo);
    if (!p) throw new Error(`Sin precio en vivo de ${simbolo}`);
    const quiere = (peso(c) * bot.monto) / bot.simbolos.length;
    const tengo = (bot.unidades[simbolo] ?? 0) * p;
    const dif = quiere - tengo;
    if (quiere === 0 && tengo > 0) ventas.push({ simbolo, lado: 'venta', cantidad: bot.unidades[simbolo], monto: tengo });
    else if (Math.abs(dif) < MINIMO || Math.abs(dif) <= 0.2 * Math.max(quiere, tengo)) continue;
    else if (dif < 0) ventas.push({ simbolo, lado: 'venta', cantidad: -dif / p, monto: -dif });
    else compras.push({ simbolo, lado: 'compra', monto: dif });
  }
  return [...ventas, ...compras];
}

export const ESTRATEGIAS = {
  periodica: {
    nombre: 'Compra periódica',
    detalle: 'Compra el mismo monto cada vez, sin mirar el precio.',
    tipos: ['accion', 'cripto'],
    ordenes: async ({ bot }) =>
      bot.simbolos.map((simbolo) => ({ simbolo, lado: 'compra', monto: bot.monto / bot.simbolos.length })),
  },
  donchian: {
    nombre: 'Tendencia por canales',
    detalle: 'Reparte el monto según 9 canales de precio. Experimental: no superó todas las pruebas.',
    tipos: ['cripto'],
    frecuencia: 'diaria',
    ordenes: (ctx) => seguirTendencia(ctx, pesoDonchian),
  },
  momentum: {
    nombre: 'Momentum de 28 días',
    detalle: 'Entra si el precio supera al de hace 28 días. Experimental: no superó todas las pruebas.',
    tipos: ['cripto'],
    frecuencia: 'diaria',
    ordenes: (ctx) => seguirTendencia(ctx, pesoMomentum),
  },
};
