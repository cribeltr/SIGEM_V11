# SIGEM · Backend opcional (Google Apps Script)

Backend **opcional** para la app de Gestión de Equipos Críticos (SIGEM). Es un
**Web App de Google Apps Script** que:

- Persiste el **estado de la aplicación** (JSON comprimido en base64, prefijo
  `LZv1:`) dentro de una **hoja de cálculo de Google**, en celdas troceadas.
- Guarda los **archivos adjuntos** de cada equipo en **Google Drive**, con una
  carpeta raíz y una subcarpeta por número de inventario.
- Expone tanto la API de **mismo origen** (`google.script.run`, cuando el HTML de
  la app se sirve desde el propio Web App) como la API **HTTP** (`GET`/`POST`,
  cuando la app se sirve fuera de Apps Script).

La app funciona perfectamente **sin** este backend (persiste local en el
navegador). Este componente solo agrega **respaldo en la nube y adjuntos
compartidos**.

> Archivos de este directorio:
> - `Code.gs` — código del servidor (Apps Script, runtime V8).
> - `appsscript.json` — manifiesto (runtime, zona horaria, permisos, Web App).
> - `README.md` — este documento.

---

## 1. Modos de despliegue

Hay dos formas de montar el proyecto. Elige una:

### A) Enlazado a la hoja (recomendado)

1. Crea (o abre) la **hoja de cálculo de Google** que servirá de base de datos.
2. Menú **Extensiones → Apps Script**. Se abre un proyecto **enlazado** a esa hoja.
3. Pega el contenido de `Code.gs` en el archivo de código.
4. Activa el manifiesto: engranaje **Configuración del proyecto →** marca
   *"Mostrar el archivo de manifiesto appsscript.json en el editor"*. Pega el
   contenido de `appsscript.json`.

En este modo, `SpreadsheetApp.getActiveSpreadsheet()` resuelve la hoja
automáticamente y **no** necesitas tocar `SPREADSHEET_ID`.

### B) Proyecto independiente (standalone)

1. Crea un proyecto nuevo en <https://script.google.com>.
2. Pega `Code.gs` y `appsscript.json` (igual que arriba).
3. Crea la hoja de cálculo aparte, copia su **ID** (el tramo largo de la URL
   `https://docs.google.com/spreadsheets/d/`**`<ID>`**`/edit`) y pégalo en la
   constante `CONFIG.SPREADSHEET_ID` de `Code.gs`.

> En ambos modos, la **primera ejecución** pedirá autorizar los permisos
> (hoja de cálculo, Drive y peticiones externas). Acepta con la cuenta dueña.

---

## 2. Publicar como Web App

1. En el editor de Apps Script: **Implementar → Nueva implementación**.
2. Tipo: **Aplicación web**.
3. Configura:
   - **Ejecutar como:** *Yo* (el usuario que despliega). El backend opera con
     **tus** permisos sobre la hoja y Drive (`executeAs: USER_DEPLOYING`).
   - **Quién tiene acceso:** *Cualquier persona* (`ANYONE_ANONYMOUS`), para que
     la app pueda llamar al endpoint HTTP sin sesión de Google. La protección de
     acceso se hace, si quieres, con el **token compartido** (ver §4).
4. **Implementar** y copia la **URL del Web App** (`.../exec`). Esa es la URL que
   la app usa para las llamadas HTTP.

> Cada vez que cambies `Code.gs` debes **crear una nueva versión** de la
> implementación (o *Administrar implementaciones → editar → Versión nueva*)
> para que los cambios queden publicados en la URL `/exec`.

---

## 3. Cómo se conecta la app

### Mismo origen — `google.script.run`

Si el HTML de SIGEM se sirve **desde este mismo Web App**, la app llama
directamente a las funciones del servidor (sin token, ya que la sesión y los
permisos del Web App protegen el acceso):

```js
google.script.run
  .withSuccessHandler(function (res) { /* { ok, dataB64, updated } */ })
  .withFailureHandler(function (err) { /* ... */ })
  .apiRead();

google.script.run.apiSave({ dataB64: payload, sheets: hojas }); // { ok, ts }
google.script.run.apiSaveData(payload);   // solo estado
google.script.run.apiSaveSheets(hojas);   // solo hojas legibles

// Adjuntos en Drive:
google.script.run.apiSubirArchivo({ inv: '12345', nombre: 'guia.pdf', mime: 'application/pdf', dataB64: b64 });
google.script.run.apiArchivosDe('12345');        // { ok, archivos:[...] }
google.script.run.apiEliminarArchivo({ id: '...' }); // { ok }
```

### HTTP — app servida fuera de Apps Script

Si la app se abre desde `file://` o desde otro hosting, usa la URL `/exec`:

```js
// Leer el estado:
//   GET  <URL>/exec?api=read&token=TU_TOKEN
const r = await fetch(URL + '?api=read&token=' + encodeURIComponent(TOKEN));
const { ok, dataB64, updated } = await r.json();

// Guardar (estado + hojas):
//   POST  cuerpo JSON { token, dataB64, sheets }
await fetch(URL, {
  method: 'POST',
  // Content-Type texto/plano evita la verificación CORS previa (preflight) de
  // Apps Script; el cuerpo sigue siendo JSON y el backend lo parsea igual.
  headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  body: JSON.stringify({ token: TOKEN, dataB64: payload, sheets: hojas })
});
// -> { ok, ts }
```

> Los **adjuntos en Drive** (`apiSubirArchivo`, `apiArchivosDe`,
> `apiEliminarArchivo`) están disponibles vía `google.script.run`. Por HTTP, el
> contrato de la §9 cubre solo `read`/`save`; si necesitas adjuntos por HTTP,
> sirve la app desde el Web App o amplía `doPost` con un enrutador propio.

El valor `dataB64` es **opaco** para el backend: la app lo comprime con LZString
(prefijo `LZv1:`) antes de enviarlo y lo descomprime al recibirlo. El backend
solo lo **almacena y devuelve tal cual**.

---

## 4. Token compartido (autenticación opcional)

En `Code.gs`, dentro de `CONFIG`:

```js
var CONFIG = {
  SHARED_TOKEN: '',           // '' = sin autenticación (acceso libre por HTTP)
  DRIVE_ROOT_NAME: 'SIGEM_Adjuntos',
  SPREADSHEET_ID: ''          // solo para despliegue standalone (§1.B)
};
```

- Si `SHARED_TOKEN` queda **vacío**, las llamadas HTTP **no** exigen token.
- Si defines un valor (por ejemplo `'mi-clave-secreta'`), **toda** petición HTTP
  debe enviar el mismo valor en `token` (querystring en `GET`, campo `token` del
  JSON en `POST`). Si no coincide, el backend responde:

  ```json
  { "ok": false, "error": "token" }
  ```

- El token **no** aplica a `google.script.run` (mismo origen): ahí la seguridad
  la da la sesión/permisos del Web App.

> Tras cambiar el token (o cualquier `CONFIG`), **vuelve a publicar** una versión
> nueva de la implementación (§2).

---

## 5. Estructura en la hoja de cálculo

El backend crea y administra estas hojas (todas las de sistema empiezan por `_`
y quedan **ocultas**):

| Hoja           | Visible | Contenido |
|----------------|:------:|-----------|
| `_SIGEM_DATA`  |   No   | Estado comprimido en base64 (`LZv1:...`) **troceado**: una porción de ≤ 45.000 caracteres por celda, en la columna **A**, filas sucesivas. Al leer se **concatena** todo. Al guardar se **limpia** primero el contenido anterior. |
| `_SIGEM_META`  |   No   | Pares **clave / valor** (2 columnas). Claves: `updated` (marca ISO de la última escritura, que devuelve `apiRead`), `driveRoot` (id de la carpeta raíz de Drive, cacheado) y `sheetsSIGEM` (lista blanca, separada por comas, de las hojas legibles que el backend "posee"). |
| *Hojas legibles* | Sí | Las que envía la app en `sheets`: `[{ name, rows, hidden, headerRow }]`. Se escriben **visibles**, con las primeras `headerRow` filas (por defecto 1) en **negrita** y **congeladas**. Si `hidden` es `true`, la hoja se oculta. |

### Poda segura de hojas (lista blanca)

Cuando la app envía las hojas legibles, el backend **elimina** las hojas SIGEM
que ya no vienen en la lista — pero **solo** las que él mismo creó antes. Para
lograrlo guarda en `_SIGEM_META → sheetsSIGEM` la lista de hojas "propias". Así
**nunca borra una hoja ajena** que el usuario haya agregado a mano al libro.

Además, Google Sheets exige **al menos una hoja visible**: antes de borrar la
última visible, el backend crea una hoja marcador llamada `SIGEM`.

---

## 6. Estructura en Google Drive (adjuntos)

```
SIGEM_Adjuntos/            ← carpeta raíz (CONFIG.DRIVE_ROOT_NAME)
├── 12345/                 ← subcarpeta = N° de inventario del equipo
│   ├── manual.pdf
│   └── informe.jpg
├── 67890/
│   └── garantia.pdf
└── ...
```

- La **carpeta raíz** se crea (o se reutiliza) por nombre la primera vez; su id
  se cachea en `_SIGEM_META → driveRoot` para no recorrer Drive en cada llamada.
  Si esa carpeta se borra, el backend la recrea automáticamente.
- Cada `apiSubirArchivo({ inv, nombre, mime, dataB64 })` decodifica el base64,
  crea el archivo dentro de la subcarpeta del inventario y devuelve sus
  metadatos `{ id, name, url, fecha, size }`.
- `apiArchivosDe(inv)` lista los archivos de esa subcarpeta (más recientes
  primero).
- `apiEliminarArchivo({ id })` envía el archivo a la **papelera** de Drive
  (`setTrashed(true)`), no lo borra de forma permanente.

---

## 7. Robustez y concurrencia

- Todos los manejadores envuelven su lógica en `try/catch` y devuelven
  `{ ok:false, error: "..." }` ante cualquier fallo, en vez de lanzar la
  excepción al cliente.
- Las escrituras (`apiSave`, `apiSaveData`, `apiSaveSheets`, y por tanto
  `doPost`) toman un **bloqueo de script** (`LockService`) para evitar la
  corrupción del estado por escrituras concurrentes.

---

## 8. Referencia rápida del contrato (§9)

```text
// Mismo origen (google.script.run):
apiRead()                        -> { ok, dataB64, updated }
apiSave({ dataB64, sheets[] })   -> { ok, ts }
apiSaveData(dataB64)             -> { ok, ts }
apiSaveSheets(sheets)            -> { ok, ts }

// HTTP:
GET  ?api=read&token=...         -> { ok, dataB64, updated }
POST { token, dataB64, sheets }  -> { ok, ts }

// Drive:
apiSubirArchivo({ inv, nombre, mime, dataB64 }) -> { ok, archivo:{id,name,url,fecha,size} }
apiArchivosDe(inv)               -> { ok, archivos:[...] }
apiEliminarArchivo({ id })       -> { ok }
```
