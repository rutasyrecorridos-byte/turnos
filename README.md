# Turnos · gestión de turnos, anotaciones y alertas

App de turnos para móvil (Android) y PC, con los mismos datos en los dos sitios.
Funciona **sin cobertura**: todo va dentro del APK, sin depender de nada externo.

## Qué hace

- **Calendario mensual y anual** con colores por tipo de turno, y marcas de nota (•), alerta (• ámbar) y horas extra.
- **Modo Pintar**: eliges un turno y vas tocando días para asignarlo rápido.
- **Ciclos de turnos**: defines una secuencia (por ejemplo 7 de Servicio + 7 de Libre) y la aplicas a un periodo.
- **Anotaciones** por día y **horas extra**.
- **Alertas programadas** (notificaciones locales, suenan con la app cerrada y el móvil bloqueado):
  recordatorios con día, hora, antelación y repetición, y aviso antes de cada turno que tenga hora de entrada.
- **Resumen** anual y mensual de horas, días trabajados y horas extra.
- **Panel de PC** con el mismo aspecto, aprovechando la pantalla grande.
- **Sincronización** entre el móvil y el PC a través de un repositorio privado de GitHub.
- **Copia de seguridad** exportable e importable, compatible con las copias de versiones anteriores.

## Las dos formas de usarla

| | Móvil | PC |
|---|---|---|
| Cómo | APK instalado | Navegador, en la dirección de GitHub Pages |
| Alertas | Sí, suenan con el móvil bloqueado | No (solo se ven en la agenda) |
| Datos | Los mismos en los dos, si activas la sincronización | |

---

# Sincronizar móvil y PC

Los datos se guardan en un archivo JSON dentro de un repositorio **privado** tuyo.
Cada cambio lleva su hora, así que si tocas el mismo día en los dos sitios se queda
el más reciente, y lo que tocaste en uno no borra lo del otro.

## 1. Crear el repositorio de datos

1. En GitHub, **New repository**.
2. Nombre: `turnos-datos`.
3. Marca **Private**. Esto es importante: ahí van tus turnos y tus notas.
4. Marca **Add a README file** para que no quede vacío.
5. **Create repository**.

## 2. Crear la clave de acceso

1. Entra en <https://github.com/settings/personal-access-tokens/new>.
2. **Token name**: `Turnos`.
3. **Expiration**: elige la que prefieras. Si pones una fecha, cuando llegue habrá que repetir este paso.
4. **Repository access** → **Only select repositories** → elige `turnos-datos`.
5. **Permissions** → **Repository permissions** → busca **Contents** y ponlo en **Read and write**.
6. **Generate token** y copia la clave que aparece. **Solo se ve una vez.**

Si el repositorio está dentro de la organización `rutasyrecorridos-byte`, el propietario
de la organización tiene que aprobar la clave en *Settings → Personal access tokens*.

## 3. Conectar cada dispositivo

En la app (da igual el móvil o el PC): **Ajustes → Sincronización → Conectar con GitHub**.

- Usuario u organización: `rutasyrecorridos-byte`
- Repositorio privado: `turnos-datos`
- Archivo: `datos.json`
- Rama: `main`
- Clave de acceso: la que acabas de copiar

Pulsa **Conectar**. El indicador de la cabecera pasa a **Al día**.
Repite lo mismo en el otro dispositivo, con la misma clave.

El primero que conectes sube lo que ya tenga. El segundo recibe eso y le suma lo suyo.

## Cómo se comporta

- Los cambios se envían solos unos segundos después de hacerlos.
- Se comprueba si hay novedades al abrir la app, al volver a ella y cada minuto y medio.
- El indicador de la cabecera muestra el estado. Si lo pulsas, sincroniza en el momento.
- Sin cobertura la app sigue funcionando igual; al recuperarla se pone al día sola.
- Si editas el mismo día en los dos sitios, se queda el cambio más reciente.
- Si borras un día en un sitio, se borra también en el otro.

## Seguridad

- El repositorio de datos tiene que ser **privado**.
- La clave se guarda solo en el dispositivo donde la escribes. No viaja a ningún otro sitio.
- Si pierdes el móvil, entra en GitHub, borra esa clave y haz una nueva. El móvil perdido deja de tener acceso.
- El repositorio `turnos` (el del código) puede ser público sin problema: ahí no hay datos tuyos.

---

# Ver el panel en el PC

Se publica con GitHub Pages desde este mismo repositorio.

1. En el repositorio `turnos`, **Settings → Pages**.
2. En **Source**, elige **Deploy from a branch**.
3. Rama **main**, carpeta **/ (root)**. **Save**.
4. Espera uno o dos minutos. La dirección queda así:

   `https://rutasyrecorridos-byte.github.io/turnos/`

Guárdala en favoritos. El archivo `index.html` de la raíz solo redirige a `www/`,
que es donde está la app.

El panel aparece a partir de 1000 píxeles de ancho. Por debajo se ve la versión
de móvil, así que la misma dirección sirve también desde el teléfono.

---

# Compilar el APK

1. Cada `push` a `main` lanza **Actions → Compilar APK Android** (unos 5–8 min). También se puede lanzar a mano con *Run workflow*.
2. Descarga el APK en la ejecución terminada → **Artifacts** → `Turnos-1.0.N` (viene en un .zip).
3. Para publicar una versión con el APK adjunto, crea una etiqueta `v1.0.0` en *Releases*.

Todas las compilaciones se firman con `keystore/debug.keystore`, así que el APK nuevo
se instala **encima** del anterior y conserva los datos. Si borras o cambias ese
archivo, habrá que desinstalar, y eso borraría los datos: exporta antes una copia.

## Primer uso en el móvil

1. Instala el APK (permite *instalar apps de origen desconocido* si lo pide).
2. Acepta **Notificaciones**.
3. En **Ajustes → Alertas** pulsa *Probar (10 s)* y bloquea el móvil para comprobarlo.
4. Recomendado: Ajustes de Android → Aplicaciones → Turnos → Batería → **Sin restricciones**
   (algunas marcas como Xiaomi, Huawei o Samsung retrasan los avisos si no).
5. Pon la **hora de entrada** en cada tipo de turno si quieres aviso antes de empezar.

---

# Estructura del proyecto

```
index.html                 → redirección a www/ para GitHub Pages
www/                       → la app (HTML + CSS + JS, sin dependencias externas)
  js/app.js                → calendario, alertas, resumen y ajustes
  js/sync.js               → sincronización con GitHub
  css/app.css              → estilo del móvil y del panel de PC
resources/                 → icono.svg y capas del icono adaptativo
resources/android/res      → PNG ya generados (iconos, splash, notificación)
scripts/patch-android.js   → copia iconos, añade permisos y pone la versión
scripts/generate_icons.py  → regenera los PNG si cambias el SVG
keystore/debug.keystore    → firma fija para poder actualizar sin desinstalar
.github/workflows/         → compilación automática del APK
```

La carpeta `android/` **no se sube**: GitHub Actions la crea en cada compilación.

## Cambiar el icono

Edita `resources/icon.svg` y ejecuta:

```
pip install cairosvg pillow
python scripts/generate_icons.py
```

## Probar en el ordenador

Abre `www/index.html` en el navegador. Funciona todo salvo las alertas, que solo
suenan en la app de Android.
