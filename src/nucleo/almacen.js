import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** JSON en disco, escrito de forma atómica y legible solo por el usuario. */
export class Almacen {
  constructor(ruta, inicial) {
    this.ruta = ruta;
    this.datos = structuredClone(inicial);
    if (existsSync(ruta)) Object.assign(this.datos, JSON.parse(readFileSync(ruta, 'utf8')));
  }

  guardar() {
    mkdirSync(dirname(this.ruta), { recursive: true });
    writeFileSync(`${this.ruta}.tmp`, JSON.stringify(this.datos, null, 1), { mode: 0o600 });
    renameSync(`${this.ruta}.tmp`, this.ruta);
  }
}

/**
 * Claves de API cifradas con el llavero del sistema (Electron safeStorage).
 * `cifrador` = { disponible(), cifrar(texto) -> Buffer, descifrar(Buffer) -> texto }.
 * Si el sistema no puede cifrar, no se guarda nada.
 */
export class Boveda {
  constructor(ruta, cifrador) {
    this.almacen = new Almacen(ruta, {});
    this.cifrador = cifrador;
  }

  guardar(cuenta, { clave, secreto }) {
    if (!this.cifrador.disponible()) throw new Error('Este sistema no ofrece cifrado seguro; no se guardó la clave');
    clave = String(clave ?? '').trim();
    secreto = String(secreto ?? '').trim();
    if (!clave || !secreto) throw new Error('Faltan la clave o el secreto');
    this.almacen.datos[cuenta] = {
      cifrado: this.cifrador.cifrar(JSON.stringify({ clave, secreto })).toString('base64'),
      final: clave.slice(-4),
    };
    this.almacen.guardar();
  }

  leer(cuenta) {
    const c = this.almacen.datos[cuenta];
    return c ? JSON.parse(this.cifrador.descifrar(Buffer.from(c.cifrado, 'base64'))) : null;
  }

  borrar(cuenta) {
    delete this.almacen.datos[cuenta];
    this.almacen.guardar();
  }

  /** Lo único que ve la interfaz: si hay clave y sus últimos 4 caracteres. */
  final(cuenta) {
    return this.almacen.datos[cuenta]?.final ?? null;
  }
}
