const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('app', {
  async pedir(nombre, ...args) {
    const r = await ipcRenderer.invoke('accion', nombre, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.valor;
  },
  alCambiar: (f) => ipcRenderer.on('cambio', () => f()),
  alPrecio: (f) => ipcRenderer.on('precio', (_, p) => f(p)),
});
