'use strict';
/* Datos y envío. Lo usan la página (app.js) y el trabajador en segundo plano (sw.js).
   Almacenes: r = registros livianos, fotos = soportes, ajustes = nombre, servicio, etc. */

let conexionDB = null;
function abrirDB() {
  return conexionDB ??= new Promise((ok, no) => {
    const q = indexedDB.open('gastos', 2);
    q.onupgradeneeded = () => {
      const d = q.result, t = q.transaction;
      const r = d.objectStoreNames.contains('r') ? t.objectStore('r') : d.createObjectStore('r', {keyPath: 'id'});
      const fotos = d.createObjectStore('fotos', {keyPath: 'id'});
      d.createObjectStore('ajustes');
      // Versión anterior: la foto estaba dentro del registro
      r.openCursor().onsuccess = e => {
        const c = e.target.result;
        if (!c) return;
        const {foto, fotoOk, previo, ...v} = c.value;
        if (foto) {
          v.fotoId = 'f' + v.id;
          v.fotoTipo = foto.startsWith('data:application/pdf') ? 'pdf' : 'img';
          if (v.sync || fotoOk) v.fotoEn = v.fotoId;
          fotos.put({id: v.fotoId, data: foto});
        }
        c.update(v);
        c.continue();
      };
    };
    q.onsuccess = () => {
      q.result.onversionchange = () => { q.result.close(); conexionDB = null; };
      ok(q.result);
    };
    q.onerror = () => { conexionDB = null; no(q.error); };
  });
}

// Ejecuta fn en una transacción y resuelve cuando los datos ya quedaron en disco
async function tx(almacenes, modo, fn) {
  const d = await abrirDB();
  return new Promise((ok, no) => {
    const t = d.transaction(almacenes, modo);
    const r = fn(t);
    t.oncomplete = () => ok(r instanceof IDBRequest ? r.result : r);
    t.onabort = t.onerror = () => no(t.error);
  });
}
const leerRegistros = () => tx('r', 'readonly', t => t.objectStore('r').getAll());
const leerFoto = id => tx('fotos', 'readonly', t => t.objectStore('fotos').get(id)).then(f => f?.data || '');
const guardarAjuste = (k, v) => tx('ajustes', 'readwrite', t => { t.objectStore('ajustes').put(v, k); });
async function leerAjustes() {
  const o = {};
  await tx('ajustes', 'readonly', t => {
    t.objectStore('ajustes').openCursor().onsuccess = e => { const c = e.target.result; if (c) { o[c.key] = c.value; c.continue(); } };
  });
  return o;
}
// Cambia un registro leyendo primero su valor actual. fn devuelve el nuevo valor, null para borrarlo o undefined para no tocarlo
const cambiar = (id, fn) => tx(['r', 'fotos'], 'readwrite', t => {
  const s = t.objectStore('r');
  s.get(id).onsuccess = e => {
    const a = e.target.result;
    if (!a) return;
    const n = fn(a);
    if (n === undefined) return;
    if (n === null) { s.delete(id); if (a.fotoId) t.objectStore('fotos').delete(a.fotoId); } else s.put(n);
  };
});

async function llamarOficina(cuerpo, ms) {
  const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), ms);
  try {
    const r = await fetch('https://script.google.com/macros/s/' + OFICINA + '/exec',
      {method: 'POST', body: JSON.stringify({...cuerpo, clave: CLAVE}), signal: corte.signal});
    return await r.json();
  } finally { clearTimeout(reloj); }
}

const ESPERA_GPS = 90000; // Un gasto espera su ubicación como máximo este tiempo antes de enviarse
const porEnviar = r => !r.sync && !r.borrador;
const listoParaEnviar = r => porEnviar(r) && !(r.ubicando && Date.now() - r.ubicando < ESPERA_GPS);

// Envía lo pendiente, uno por uno. Un candado evita que la página y el segundo plano envíen a la vez
function enviarPendientes(avisar) {
  const tarea = () => enviarTodo(avisar);
  return navigator.locks ? navigator.locks.request('envio', {ifAvailable: true}, c => c ? tarea() : {ocupado: true}) : tarea();
}
async function enviarTodo(avisar) {
  const res = {error: '', bloqueados: 0, enviados: 0};
  const aj = await leerAjustes();
  if (!OFICINA || !aj.nombre || !aj.equipo) return res;
  for (const r of (await leerRegistros()).filter(listoParaEnviar)) {
    let j;
    try {
      const foto = r.fotoId && r.fotoEn !== r.fotoId && !r.borrado ? await leerFoto(r.fotoId) : '';
      j = await llamarOficina({
        accion: r.tipo === 'cierre' ? 'cierre' : 'gasto', uid: aj.equipo + '-' + r.id, nombre: aj.nombre,
        servicio: r.servicio, fecha: r.fecha, rev: r.rev, borrado: r.borrado, total: r.total, cantidad: r.cantidad,
        cat: r.cat, valor: r.valor, prov: r.prov, nit: r.nit, num: r.num, motivo: r.motivo,
        foto, lat: r.lat, lng: r.lng, prec: r.prec, nota: r.nota || (r.ubicando ? 'Sin señal GPS' : '')
      }, 180000);
    } catch { res.error = 'red'; break; }
    if (!j.ok) {
      res.error = j.error === 'clave' ? 'clave' : 'oficina';
      if (j.error === 'clave') break;
      continue;
    }
    if (j.bloqueado) res.bloqueados++;
    res.enviados++;
    await cambiar(r.id, a => {
      if (j.bloqueado) return {...(a.previo || a), borrado: false, previo: undefined, sync: true, revision: 'Aprobado'};
      if (a.borrado) return r.borrado ? null : undefined;
      const n = {...a, fotoEn: r.fotoId};
      if (a.rev === r.rev) Object.assign(n, {sync: true, recibido: j.recibido, previo: undefined, ubicando: 0});
      return n;
    });
    avisar?.();
  }
  return res;
}
