# Guatavita

*La laguna donde nació la leyenda de El Dorado.*

App de escritorio para seguir acciones y criptomonedas en vivo, operar desde un solo lugar y programar bots. Pensada para macOS, Windows y Linux; por ahora solo se ha probado en macOS.

> **Esqueleto (v0.1).** Opera con una cuenta simulada y con cuentas de práctica. El dinero real está bloqueado en el código. No es asesoría financiera.

![Pantalla de mercado](docs/captura.png)

## Qué hace
- **Mercado en vivo.** Las criptomonedas funcionan sin clave. Las acciones de EE. UU. necesitan una clave de práctica de [Alpaca](https://alpaca.markets/) y muestran las operaciones del mercado IEX, que son solo una parte del total.
- **Cartera y órdenes** en una cuenta simulada de 10.000 USD, en Alpaca (práctica) o en Binance (red de pruebas).
- **Bots programados:** compra periódica y dos reglas de tendencia experimentales. Nacen apagados y solo corren con la app abierta.
- **Frenos:** límite por orden, límite diario de compras y un botón para pausar todo.

## Usarla
Necesitas [Node.js](https://nodejs.org/) 22 o superior.

```bash
git clone https://github.com/SantiagoSantafe/guatavita.git
cd guatavita
npm install
npm start
```

Para crear el instalador de tu sistema: `npm run instalador` (queda en `dist/`). No está firmado, así que el sistema mostrará un aviso al abrirlo.

## Tus claves
- Se escriben en la app, en **Cuentas y límites**; nunca en el código ni en este repositorio.
- Se cifran con el llavero del sistema y se guardan en tu equipo. La interfaz solo ve los últimos 4 caracteres.
- Créalas **sin permiso de retiro** y, si el bróker lo permite, limitadas a tu IP.

## Cómo está organizado
| Carpeta | Contenido |
|---|---|
| `src/nucleo/` | La lógica, sin depender de Electron: mercado, órdenes, límites y bots |
| `src/nucleo/brokers/` | Un archivo por bróker, con dos métodos: `cuenta()` y `ordenar()` |
| `src/nucleo/estrategias.js` | Las estrategias de los bots |
| `src/interfaz/` | Las pantallas; no tienen acceso a la red ni a las claves |
| `src/main/` | Arranque de la app y confirmación de órdenes |

Toda orden pasa por `Nucleo.ordenar()`, que aplica la pausa y los límites. Un bot actúa como mucho una vez por período, y se apaga solo si no puede saber si una orden entró.

Pruebas: `npm test`.

## Pendiente
- [ ] Probar Alpaca y Binance con claves de práctica reales. Hasta ahora solo se probaron con respuestas simuladas.
- [ ] Después de eso, decidir si se activa el dinero real (`REAL_HABILITADO` en `src/nucleo/brokers/index.js`).
- [ ] Seguir las órdenes de Alpaca que quedan en espera hasta que se ejecuten.
- [ ] Gráficos e historial de la cartera.
- [ ] Instaladores firmados.

Las reglas de tendencia vienen de estudios publicados y **no superaron todas las pruebas contra el sobreajuste**: úsalas solo en simulación.

## Licencia
[MIT](LICENSE)
