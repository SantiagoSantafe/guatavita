import { Alpaca } from './alpaca.js';
import { Binance } from './binance.js';
import { Simulado } from './simulado.js';

/**
 * Interruptor general del dinero real. Está apagado a propósito: las órdenes reales no se han
 * probado. Antes de cambiarlo, valida todo con las cuentas de práctica.
 */
export const REAL_HABILITADO = false;

export const CUENTAS = {
  simulada: { nombre: 'Simulada', tipos: ['accion', 'cripto'], pideClaves: false },
  'alpaca-practica': { nombre: 'Alpaca (práctica)', tipos: ['accion'], pideClaves: true },
  'binance-practica': { nombre: 'Binance (red de pruebas)', tipos: ['cripto'], pideClaves: true },
  'alpaca-real': { nombre: 'Alpaca (real)', tipos: ['accion'], pideClaves: true, real: true },
  'binance-real': { nombre: 'Binance (real)', tipos: ['cripto'], pideClaves: true, real: true },
};

export const tipoDe = (simbolo) => (/USDT$/.test(simbolo) ? 'cripto' : 'accion');

export function abrirCuenta(id, { boveda, almacen, precioDe, pedir }) {
  const c = CUENTAS[id];
  if (!c) throw new Error(`Cuenta desconocida: ${id}`);
  if (c.real && !REAL_HABILITADO) throw new Error('Las cuentas reales están bloqueadas en esta versión');
  if (id === 'simulada') return new Simulado(almacen, precioDe);
  const claves = boveda.leer(id);
  if (!claves) throw new Error(`Añade primero las claves de ${c.nombre}`);
  const Broker = id.startsWith('alpaca') ? Alpaca : Binance;
  return new Broker(claves, { real: Boolean(c.real), pedir });
}
