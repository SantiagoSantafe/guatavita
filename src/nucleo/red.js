/** Petición JSON sin reintentos: repetir una orden a ciegas podría duplicarla. */
export async function pedirJson(url, opciones = {}) {
  let r;
  try {
    r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    const error = new Error(`Sin respuesta de ${new URL(url).host}`, { cause: e });
    // Si era una orden, no sabemos si llegó
    error.incierto = (opciones.method ?? 'GET') !== 'GET';
    throw error;
  }
  const texto = await r.text();
  let cuerpo;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    cuerpo = null;
  }
  if (!r.ok) {
    const error = new Error(`${new URL(url).host} respondió ${r.status}: ${cuerpo?.message ?? cuerpo?.msg ?? 'sin detalle'}`);
    error.incierto = r.status >= 500 && (opciones.method ?? 'GET') !== 'GET';
    throw error;
  }
  return cuerpo;
}
