import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CUENTAS } from '../nucleo/brokers/index.js';
import { Nucleo } from '../nucleo/nucleo.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PAGINA = join(AQUI, '../interfaz/index.html');

const cifrador = {
  // En Linux sin llavero, Electron "cifra" con una clave fija: eso no protege nada
  disponible: () => safeStorage.isEncryptionAvailable()
    && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  cifrar: (t) => safeStorage.encryptString(t),
  descifrar: (b) => safeStorage.decryptString(b),
};

let ventana;
let nucleo;

async function confirmar(mensaje, detalle) {
  const { response } = await dialog.showMessageBox(ventana, {
    type: 'warning', message: mensaje, detail: detalle, buttons: ['Cancelar', 'Continuar'], defaultId: 0, cancelId: 0,
  });
  return response === 1;
}

/** Única puerta de la interfaz a la lógica. La confirmación la pide el sistema, no la página. */
const acciones = {
  estado: () => nucleo.estado(),
  cuenta: (id) => nucleo.cuenta(id),
  agregarSimbolo: (s) => nucleo.agregarSimbolo(s),
  quitarSimbolo: (s) => nucleo.quitarSimbolo(s),
  guardarClaves: (cuenta, claves) => nucleo.guardarClaves(cuenta, claves),
  borrarClaves: (cuenta) => nucleo.borrarClaves(cuenta),
  fijarLimites: (l) => nucleo.fijarLimites(l),
  pausar: (si) => nucleo.pausar(si),
  crearBot: (b) => nucleo.crearBot(b),
  borrarBot: (id) => nucleo.borrarBot(id),
  async ordenar(o) {
    if (o?.cuenta !== 'simulada' && !(await confirmar(
      `¿Enviar ${o?.lado} de ${o?.monto} USD en ${o?.simbolo}?`, `Cuenta: ${CUENTAS[o?.cuenta]?.nombre ?? o?.cuenta}`))) return null;
    return nucleo.ordenar({ cuenta: o.cuenta, simbolo: o.simbolo, lado: o.lado, monto: o.monto });
  },
  async activarBot(id, si) {
    const b = nucleo.estado().bots.find((x) => x.id === id);
    if (si && b && b.cuenta !== 'simulada' && !(await confirmar(
      '¿Encender este bot?', `Operará solo en ${CUENTAS[b.cuenta].nombre} con hasta ${b.monto} USD por ejecución, sin volver a preguntar.`))) return null;
    return nucleo.activarBot(id, si);
  },
};

ipcMain.handle('accion', async (evento, nombre, ...args) => {
  if (evento.senderFrame?.url !== pathToFileURL(PAGINA).href) throw new Error('Origen no permitido');
  if (!Object.hasOwn(acciones, nombre)) throw new Error('Acción desconocida');
  try {
    return { ok: true, valor: await acciones[nombre](...args) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

function abrirVentana() {
  ventana = new BrowserWindow({
    width: 1120, height: 760, minWidth: 760, minHeight: 520, title: 'Master Inversiones',
    webPreferences: { preload: join(AQUI, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  ventana.setMenuBarVisibility(false);
  ventana.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ventana.webContents.on('will-navigate', (e) => e.preventDefault());
  ventana.on('closed', () => { ventana = null; });
  ventana.loadFile(PAGINA);
}

const avisar = (canal, datos) => ventana?.webContents.send(canal, datos);

if (!app.requestSingleInstanceLock()) {
  app.quit();     // dos copias a la vez duplicarían las órdenes de los bots
} else {
  app.on('second-instance', () => (ventana ? ventana.focus() : abrirVentana()));
  app.whenReady().then(() => {
    nucleo = new Nucleo({ carpeta: app.getPath('userData'), cifrador });
    nucleo.on('cambio', () => avisar('cambio'));
    nucleo.mercado.on('precio', (p) => avisar('precio', p));
    nucleo.mercado.on('estado', () => avisar('cambio'));
    nucleo.iniciar();
    abrirVentana();
    app.on('activate', () => ventana ?? abrirVentana());
  });
  // En macOS cerrar la ventana no detiene los bots; salir de la app, sí
  app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
  app.on('will-quit', () => nucleo?.detener());
}
