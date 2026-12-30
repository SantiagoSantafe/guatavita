const COMISION = 0.001;

/** Cuenta ficticia: ejecuta al último precio en vivo y cobra 0,1 % de comisión. */
export class Simulado {
  constructor(almacen, precioDe) {
    this.almacen = almacen;
    this.precioDe = precioDe;
  }

  get cuentaSim() {
    return this.almacen.datos.simulada;
  }

  #precio(simbolo) {
    const p = this.precioDe(simbolo);
    if (!p) throw new Error(`Aún no hay precio en vivo de ${simbolo}`);
    return p;
  }

  async cuenta() {
    const { efectivo, unidades } = this.cuentaSim;
    const posiciones = Object.entries(unidades).map(([simbolo, cantidad]) => {
      const precio = this.precioDe(simbolo) ?? null;
      return { simbolo, cantidad, precio, valor: precio === null ? null : precio * cantidad };
    });
    const total = posiciones.reduce((s, p) => s + (p.valor ?? 0), efectivo);
    return { efectivo, total, posiciones, completa: posiciones.every((p) => p.valor !== null) };
  }

  /** orden = { simbolo, lado: 'compra'|'venta', monto (USD) o cantidad } */
  async ordenar({ simbolo, lado, monto, cantidad }) {
    const s = this.cuentaSim;
    const precio = this.#precio(simbolo);
    let q = cantidad ?? monto / precio;
    if (lado === 'compra') {
      if (q * precio * (1 + COMISION) > s.efectivo) throw new Error('No hay efectivo suficiente en la cuenta simulada');
      s.efectivo -= q * precio * (1 + COMISION);
      s.unidades[simbolo] = (s.unidades[simbolo] ?? 0) + q;
    } else {
      const tengo = s.unidades[simbolo] ?? 0;
      if (!tengo) throw new Error(`No tienes ${simbolo} en la cuenta simulada`);
      q = Math.min(q, tengo);
      s.efectivo += q * precio * (1 - COMISION);
      if (tengo - q < 1e-9) delete s.unidades[simbolo];
      else s.unidades[simbolo] = tengo - q;
    }
    this.almacen.guardar();
    return { id: `sim-${Date.now()}`, estado: 'ejecutada', cantidad: q, precio };
  }
}
