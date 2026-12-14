'use strict';
/* =========================================================
   SINCRONIZACIÓN POR GITHUB
   Guarda un único archivo JSON en un repositorio privado y lo
   usa como punto de encuentro entre el móvil y el PC.

   Cómo evita perder datos:
   - Cada registro (día, alerta, tipo de turno) lleva su hora de
     última modificación, y los borrados dejan una marca.
   - Al sincronizar se mezclan los dos lados registro a registro:
     gana siempre el cambio más reciente, venga de donde venga.
   - GitHub devuelve un identificador de versión. Si alguien ha
     escrito mientras tanto, la escritura se rechaza, se vuelve a
     leer y se mezcla otra vez. Nunca se sobrescribe a ciegas.
   ========================================================= */
window.TurnosSync = (function () {

  const CFG_KEY = 'turnos_sync_cfg';
  const API = 'https://api.github.com';
  const MAX_INTENTOS = 4;

  let cfg = null;          // { owner, repo, path, branch, token, device }
  let hooks = {};          // { getLocal, applyMerged }
  let estado = { fase: 'off', texto: 'Sin conectar', hora: 0 };
  let oyentes = [];
  let enCurso = null;      // promesa en vuelo (evita sincronizaciones solapadas)
  let pendiente = false;   // ha habido cambios mientras sincronizaba
  let temporizador = null;
  let shaConocido = null;

  // ---------- Texto <-> base64 con acentos ----------
  function aBase64(txt) {
    const bytes = new TextEncoder().encode(txt);
    let bin = '';
    const trozo = 0x8000;
    for (let i = 0; i < bytes.length; i += trozo) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + trozo));
    }
    return btoa(bin);
  }
  function deBase64(b64) {
    const bin = atob(String(b64).replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  // ---------- Configuración ----------
  function leerCfg() {
    try {
      const v = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (v && v.token && v.owner && v.repo) {
        v.path = v.path || 'datos.json';
        v.branch = v.branch || 'main';
        if (!v.device) { v.device = 'd' + Math.random().toString(36).slice(2, 8); guardarCfg(v); }
        return v;
      }
    } catch (e) { }
    return null;
  }
  function guardarCfg(v) {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(v)); } catch (e) { }
  }

  // ---------- Estado visible ----------
  function setEstado(fase, texto) {
    estado = { fase, texto, hora: Date.now() };
    oyentes.forEach((f) => { try { f(estado); } catch (e) { } });
  }

  // ---------- Llamadas a GitHub ----------
  function url() {
    return `${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}` +
      `/contents/${cfg.path.split('/').map(encodeURIComponent).join('/')}`;
  }
  function cabeceras() {
    return {
      'Authorization': 'Bearer ' + cfg.token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }
  function mensajeError(res, cuerpo) {
    if (res.status === 401) return 'La clave de acceso no es válida o ha caducado';
    if (res.status === 403) return 'La clave no tiene permiso de escritura en ese repositorio';
    if (res.status === 404) return 'No se encuentra el repositorio o la clave no llega a él';
    if (res.status === 409 || res.status === 422) return 'Hay cambios más nuevos en el servidor';
    const d = (cuerpo && cuerpo.message) ? ' · ' + cuerpo.message : '';
    return `Error ${res.status}${d}`;
  }

  async function bajar() {
    const res = await fetch(`${url()}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`, {
      headers: cabeceras(), cache: 'no-store'
    });
    if (res.status === 404) return { datos: null, sha: null };   // aún no existe: lo crearemos
    let cuerpo = null;
    try { cuerpo = await res.json(); } catch (e) { }
    if (!res.ok) { const err = new Error(mensajeError(res, cuerpo)); err.status = res.status; throw err; }
    let datos = null;
    try { datos = JSON.parse(deBase64(cuerpo.content)); } catch (e) { datos = null; }
    return { datos, sha: cuerpo.sha };
  }

  async function subir(datos, sha) {
    const cuerpoEnvio = {
      message: `Turnos · ${new Date().toLocaleString('es-ES')} (${cfg.device})`,
      content: aBase64(JSON.stringify(datos, null, 1)),
      branch: cfg.branch
    };
    if (sha) cuerpoEnvio.sha = sha;
    const res = await fetch(url(), { method: 'PUT', headers: cabeceras(), body: JSON.stringify(cuerpoEnvio) });
    let cuerpo = null;
    try { cuerpo = await res.json(); } catch (e) { }
    if (!res.ok) { const err = new Error(mensajeError(res, cuerpo)); err.status = res.status; throw err; }
    return cuerpo.content ? cuerpo.content.sha : null;
  }

  // ---------- Mezcla ----------
  // Para cada clave se comparan cuatro candidatos: el registro y la
  // marca de borrado de cada lado. Gana la hora más alta.
  function mezclarRegistros(locReg, locBorr, remReg, remBorr) {
    const reg = {}, borr = {};
    const claves = new Set([
      ...Object.keys(locReg || {}), ...Object.keys(remReg || {}),
      ...Object.keys(locBorr || {}), ...Object.keys(remBorr || {})
    ]);
    for (const k of claves) {
      const cands = [];
      if (locReg && locReg[k]) cands.push({ t: +locReg[k].updatedAt || 0, vivo: true, v: locReg[k] });
      if (remReg && remReg[k]) cands.push({ t: +remReg[k].updatedAt || 0, vivo: true, v: remReg[k] });
      if (locBorr && locBorr[k]) cands.push({ t: +locBorr[k] || 0, vivo: false });
      if (remBorr && remBorr[k]) cands.push({ t: +remBorr[k] || 0, vivo: false });
      if (!cands.length) continue;
      // El más reciente manda. A igualdad de hora se respeta el borrado, y
      // entre dos versiones vivas con la misma hora se elige siempre la misma
      // de los dos lados (comparando el contenido), para que los dos equipos
      // lleguen al mismo resultado y dejen de escribirse mutuamente.
      cands.sort((a, b) =>
        (b.t - a.t) ||
        ((a.vivo === b.vivo) ? 0 : (a.vivo ? 1 : -1)) ||
        (JSON.stringify(b.v) < JSON.stringify(a.v) ? -1 : 1)
      );
      const g = cands[0];
      if (g.vivo) reg[k] = g.v; else borr[k] = g.t;
    }
    return { reg, borr };
  }

  // Descarta marcas de borrado viejas para que el archivo no crezca sin fin.
  function limpiarBorrados(borr, dias) {
    const corte = Date.now() - dias * 86400000;
    const out = {};
    for (const [k, t] of Object.entries(borr || {})) if (+t > corte) out[k] = +t;
    return out;
  }

  // Texto canónico: mismas claves en el mismo orden, para poder comparar
  // dos estructuras sin que influya el orden en que se construyeron.
  function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((a, k) => (a[k] = canon(v[k]), a), {});
    }
    return v;
  }
  const txt = (v) => JSON.stringify(canon(v === undefined ? null : v));

  function mezclar(local, remoto) {
    if (!remoto || typeof remoto !== 'object') {
      return { datos: local, cambiaRemoto: true, cambiaLocal: false };
    }
    const salida = { app: 'turnos', version: 3, shiftTypes: {}, assignments: {}, reminders: {}, settings: {}, deleted: {} };
    let cambiaLocal = false;

    for (const parte of ['shiftTypes', 'assignments', 'reminders']) {
      const m = mezclarRegistros(
        local[parte], (local.deleted || {})[parte],
        remoto[parte], (remoto.deleted || {})[parte]
      );
      salida[parte] = canon(m.reg);
      salida.deleted[parte] = canon(limpiarBorrados(m.borr, 120));
      if (txt(m.reg) !== txt(local[parte] || {})) cambiaLocal = true;
    }

    // Los ajustes van en bloque, con una sola hora.
    const tLoc = +((local.settings || {}).updatedAt) || 0;
    const tRem = +((remoto.settings || {}).updatedAt) || 0;
    salida.settings = tRem > tLoc ? remoto.settings : (local.settings || {});
    if (tRem > tLoc) cambiaLocal = true;

    // ¿Hace falta escribir en el servidor? Solo si el contenido difiere.
    const sinFirma = (d) => {
      const c = { app: 'turnos', version: 3, deleted: {} };
      for (const parte of ['shiftTypes', 'assignments', 'reminders']) {
        c[parte] = (d && d[parte]) || {};
        c.deleted[parte] = (d && d.deleted && d.deleted[parte]) || {};
      }
      c.settings = (d && d.settings) || {};
      return txt(c);
    };
    const cambiaRemoto = sinFirma(salida) !== sinFirma(remoto);

    salida.savedAt = Date.now();
    salida.savedBy = (cfg && cfg.device) || '?';
    return { datos: salida, cambiaRemoto, cambiaLocal };
  }

  // ---------- Ciclo completo ----------
  async function ciclo(motivo) {
    if (!cfg) { setEstado('off', 'Sin conectar'); return { ok: false }; }
    if (!navigator.onLine) { setEstado('offline', 'Sin conexión'); return { ok: false, offline: true }; }

    setEstado('sync', motivo === 'manual' ? 'Sincronizando…' : 'Comprobando…');
    let ultimoFallo = null;

    for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
      try {
        const { datos: remoto, sha } = await bajar();
        shaConocido = sha;
        const local = hooks.getLocal();
        const m = mezclar(local, remoto);

        if (m.cambiaLocal) hooks.applyMerged(m.datos);

        if (m.cambiaRemoto) {
          const nuevoSha = await subir(m.datos, sha);
          shaConocido = nuevoSha;
          if (!m.cambiaLocal) hooks.applyMerged(m.datos, true);
        }

        setEstado('ok', 'Al día · ' + new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }));
        return { ok: true, traidos: m.cambiaLocal, enviados: m.cambiaRemoto };

      } catch (e) {
        ultimoFallo = e;
        // Conflicto de versión: alguien escribió entre la lectura y la escritura.
        if ((e.status === 409 || e.status === 422) && intento < MAX_INTENTOS) {
          await new Promise((r) => setTimeout(r, 400 * intento));
          continue;
        }
        break;
      }
    }
    setEstado('error', (ultimoFallo && ultimoFallo.message) || 'No se pudo sincronizar');
    return { ok: false, error: ultimoFallo };
  }

  // Una sola sincronización a la vez; si llegan más peticiones, se encadenan.
  function sincronizar(motivo) {
    if (enCurso) { pendiente = true; return enCurso; }
    enCurso = ciclo(motivo).finally(() => {
      enCurso = null;
      if (pendiente) { pendiente = false; setTimeout(() => sincronizar('encadenada'), 300); }
    });
    return enCurso;
  }

  function programar(ms) {
    if (!cfg) return;
    clearTimeout(temporizador);
    temporizador = setTimeout(() => sincronizar('auto'), ms);
  }

  // ---------- Interfaz pública ----------
  return {
    iniciar(h) {
      hooks = h;
      cfg = leerCfg();
      if (!cfg) { setEstado('off', 'Sin conectar'); return false; }
      setEstado('idle', 'Conectado');
      sincronizar('arranque');
      // Repasos periódicos mientras la app está a la vista.
      setInterval(() => { if (document.visibilityState === 'visible') sincronizar('periodica'); }, 90000);
      window.addEventListener('online', () => sincronizar('vuelve-conexion'));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') sincronizar('vuelve-a-pantalla');
      });
      return true;
    },

    // El resto de la app llama aquí cada vez que guarda algo.
    avisarCambioLocal() { if (cfg) programar(2500); },

    ahora() { return sincronizar('manual'); },

    conectar(datos) {
      const v = {
        owner: String(datos.owner || '').trim(),
        repo: String(datos.repo || '').trim(),
        path: String(datos.path || 'datos.json').trim().replace(/^\/+/, ''),
        branch: String(datos.branch || 'main').trim(),
        token: String(datos.token || '').trim(),
        device: (cfg && cfg.device) || 'd' + Math.random().toString(36).slice(2, 8)
      };
      if (!v.owner || !v.repo || !v.token) return Promise.resolve({ ok: false, error: new Error('Faltan datos') });
      guardarCfg(v);
      cfg = v;
      shaConocido = null;
      return sincronizar('manual');
    },

    desconectar() {
      try { localStorage.removeItem(CFG_KEY); } catch (e) { }
      cfg = null; shaConocido = null;
      clearTimeout(temporizador);
      setEstado('off', 'Sin conectar');
    },

    config() { return cfg ? { ...cfg, token: '' } : null; },
    activa() { return !!cfg; },
    estado() { return estado; },
    alCambiarEstado(f) { oyentes.push(f); f(estado); },

    // Expuesto para las pruebas
    _mezclar: mezclar,
    _mezclarRegistros: mezclarRegistros
  };
})();
