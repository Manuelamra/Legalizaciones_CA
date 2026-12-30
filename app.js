'use strict';
const $ = id => document.getElementById(id);
const MAX_DIAS = 30;
const CATS = [['Transporte', 'bus'], ['Gasolina', 'fuel'], ['Hospedaje', 'bed'], ['Hospedaje + Alimentación', 'hotel'], ['Desayuno', 'coffee'], ['Almuerzo', 'utensils'], ['Cena', 'moon'], ['Herramientas', 'wrench'], ['Otros', 'ellipsis']];
const MOTIVOS = ['Se perdió o se dañó', 'El proveedor no entrega factura', 'La factura llega después', 'Otro'];

// ---------- Utilidades ----------
const icono = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const plata = n => (n < 0 ? '-' : '') + '$' + Math.abs(+n || 0).toLocaleString('es-CO');
const digitos = s => String(s).replace(/\D/g, '').slice(0, 10);
const miles = s => { const d = digitos(s); return d ? Number(d).toLocaleString('es-CO') : ''; };
const iso = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const hoy = () => iso(new Date());
const mover = (f, n) => { const d = new Date(f + 'T12:00'); d.setDate(d.getDate() + n); return iso(d); };
const dia = (f, o = {weekday: 'long', day: 'numeric', month: 'long'}) => new Date(f + 'T12:00').toLocaleDateString('es-CO', o);
const mayus = s => s[0].toUpperCase() + s.slice(1);
const nombreDia = f => f === hoy() ? 'Hoy' : f === mover(hoy(), -1) ? 'Ayer' : mayus(dia(f));
const suma = l => l.reduce((s, r) => s + (r.valor || 0), 0);
const plano = s => String(s || '').trim().toLowerCase();
const codigo = v => v.trim().toUpperCase().replace(/\s+/g, '-').replace(/[^A-Z0-9Ñ_-]/g, '').replace(/^-+/, '');
const varios = (n, uno, mas) => n + ' ' + (n === 1 ? uno : mas);

let relojToast;
function toast(t) {
  $('toast').textContent = t; $('toast').classList.add('si');
  clearTimeout(relojToast); relojToast = setTimeout(() => $('toast').classList.remove('si'), 3500);
}
function preguntar(titulo, texto, si, no = 'Cancelar') {
  $('dTitulo').textContent = titulo; $('dTexto').textContent = texto; $('dSi').textContent = si;
  $('dNo').textContent = no; $('dNo').hidden = !no;
  const d = $('dialogo');
  return new Promise(ok => {
    let r = false;
    $('dSi').onclick = () => { r = true; d.close(); };
    $('dNo').onclick = () => d.close();
    d.onclose = () => ok(r);
    d.showModal();
  });
}
function error(id, msg) {
  if (!$(id + '-e')) return !!msg;
  $(id + '-e').textContent = msg;
  const c = $(id);
  if (c?.matches('input')) c.setAttribute('aria-invalid', !!msg);
  return !!msg;
}

// ---------- Estado ----------
let aj = {}, regs = [], gastos = [], cierres = [], diaSel = hoy(), falla = '', enviando = false;

async function guardarAj(cambios) {
  Object.assign(aj, cambios);
  await Promise.all(Object.entries(cambios).map(([k, v]) => guardarAjuste(k, v)));
}
async function cargar() {
  regs = await leerRegistros();
  const vivos = regs.filter(r => !r.borrado);
  cierres = vivos.filter(r => r.tipo === 'cierre');
  gastos = vivos.filter(r => r.tipo !== 'cierre').sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
  pintar();
}
const delDia = f => gastos.filter(r => r.fecha === f);
const completos = l => l.filter(r => !r.borrador);
function estadoDia(f) {
  const l = delDia(f), c = cierres.find(x => x.fecha === f);
  if (c && c.total === suma(l) && c.cantidad === l.length && !l.some(r => r.borrador)) return 'cerrado';
  return l.length ? 'abierto' : 'falta';
}
const primerDia = () => aj.inicio || gastos.at(-1)?.fecha || hoy();
function diasPorCerrar() {
  const out = [], tope = aj.fin && aj.fin < hoy() ? aj.fin : mover(hoy(), -1);
  for (let f = primerDia(), i = 0; f <= tope && i < MAX_DIAS; f = mover(f, 1), i++) if (estadoDia(f) !== 'cerrado') out.push(f);
  return out;
}

// ---------- Pantallas ----------
const TITULOS = {inicio: '', hoy: 'Hoy', gastos: 'Mis gastos', servicio: 'Mi servicio', gasto: 'Gasto'};
let vista = '';
function navegar() {
  let v = location.hash.slice(1);
  if (!aj.servicio || !aj.nombre || aj.corrigiendo) v = 'inicio';
  else if (!TITULOS[v] || v === 'gasto' && !F) v = 'hoy';
  if (vista === 'gasto' && v !== 'gasto') soltarFormulario();
  if ($('dialogo').open) $('dialogo').close();
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  const cambio = v !== vista;
  vista = v;
  for (const x of Object.keys(TITULOS)) $('v-' + x).hidden = x !== v;
  $('cabeza').hidden = v === 'inicio';
  $('menu').hidden = v === 'inicio' || v === 'gasto';
  document.querySelectorAll('#menu a').forEach(a => a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('titulo').textContent = TITULOS[v];
  pintar();
  if (cambio) { scrollTo(0, 0); if (v !== 'inicio') $('titulo').focus({preventScroll: true}); }
}
const ir = v => { if (location.hash === '#' + v) navegar(); else location.hash = v; };
addEventListener('hashchange', navegar);

function pintar() {
  pintarEnvio();
  if (vista === 'hoy') pintarHoy();
  if (vista === 'gastos') pintarLista();
  if (vista === 'servicio') pintarServicio();
}
function pintarEnvio() {
  const n = regs.filter(porEnviar).length;
  const [i, t, ojo] = !OFICINA ? ['cloud-off', 'Sin conectar', 1]
    : falla === 'clave' ? ['triangle-alert', 'Actualiza la app', 1]
    : !n ? ['circle-check', 'Todo enviado']
    : !navigator.onLine ? ['cloud-off', varios(n, 'guardado', 'guardados') + ' sin señal']
    : falla === 'oficina' ? ['triangle-alert', varios(n, 'pendiente', 'pendientes'), 1]
    : enviando ? ['cloud-upload', 'Enviando ' + n] : ['clock', n + ' por enviar'];
  const h = icono(i) + `<span>${t}</span>`;
  if ($('envio').dataset.h !== h) { $('envio').innerHTML = h; $('envio').dataset.h = h; }
  $('envio').classList.toggle('ojo', !!ojo);
}
$('envio').onclick = async () => {
  const n = regs.filter(porEnviar).length;
  const texto = !OFICINA ? 'La oficina todavía no ha terminado de configurar la app. Tus gastos quedan guardados en este celular.'
    : falla === 'clave' ? 'Cierra la app y ábrela otra vez con señal. Tus gastos siguen guardados en este celular.'
    : !n ? 'La oficina ya recibió todo lo que registraste.'
    : !navigator.onLine ? 'No hay señal. Sigue registrando con tranquilidad: todo queda guardado en este celular y se envía cuando vuelva la señal.'
    : falla === 'oficina' ? 'La oficina no pudo recibir algunos gastos. Siguen guardados y se intentará otra vez.' : 'Tus gastos están guardados en este celular y se están enviando.';
  if (await preguntar(!n ? 'Estás al día' : varios(n, 'registro por enviar', 'registros por enviar'), texto, n && navigator.onLine && OFICINA ? 'Enviar ahora' : 'Entendido', '') && n) sincronizar();
};

// ---------- Hoy ----------
function pintarHoy() {
  const fin = hoy();
  if (diaSel > fin) diaSel = fin;
  $('titulo').textContent = nombreDia(diaSel);
  let f = primerDia();
  if (f < mover(fin, 1 - MAX_DIAS)) f = mover(fin, 1 - MAX_DIAS);
  if (f > fin) f = fin;
  let h = '';
  for (; f <= fin; f = mover(f, 1)) {
    const e = estadoDia(f), fuera = aj.fin && f > aj.fin, pend = e !== 'cerrado' && f < fin && !fuera;
    h += `<button type="button" data-f="${f}" class="${pend ? 'falta' : ''}" aria-pressed="${f === diaSel}" aria-label="${dia(f)}, ${e === 'cerrado' ? 'cerrado' : pend ? 'falta cerrar' : 'abierto'}">
      <span>${f === fin ? 'Hoy' : dia(f, {weekday: 'short'}).replace('.', '')}</span><b>${+f.slice(8)}</b>${e === 'cerrado' ? icono('check') : pend ? icono('triangle-alert') : '<svg class="i"></svg>'}</button>`;
  }
  $('tira').innerHTML = h;
  const sel = $('tira').querySelector('[aria-pressed=true]');
  if (sel) $('tira').scrollLeft = sel.offsetLeft - $('tira').clientWidth / 2 + 27;

  const avisos = [], dev = gastos.filter(r => r.revision === 'Devuelto').length, borr = gastos.filter(r => r.borrador), atr = diasPorCerrar();
  if (dev) avisos.push(['gastos', `Contabilidad devolvió ${varios(dev, 'gasto', 'gastos')}. Toca para corregir.`]);
  if (borr.length) avisos.push(['borrador', `${varios(borr.length, 'factura quedó', 'facturas quedaron')} sin valor. Toca para completar.`]);
  if (atr.length) avisos.push(['atraso', `${atr.length === 1 ? 'Falta' : 'Faltan'} ${varios(atr.length, 'día', 'días')} por cerrar. Toca para ir al primero.`]);
  $('avisos').innerHTML = avisos.slice(0, 2).map(([a, t]) => `<button type="button" class="aviso" data-a="${a}">${icono('triangle-alert')}<span>${t}</span></button>`).join('');

  const l = delDia(diaSel).slice().reverse(), e = estadoDia(diaSel);
  $('recibo').innerHTML = `<h2>${mayus(dia(diaSel))}</h2>` +
    (l.length ? l.map(r => `<button type="button" class="linea" data-id="${r.id}"><span>${r.borrador ? 'Falta el valor' : esc(r.prov || r.cat)}</span><i></i><b>${plata(r.valor)}</b></button>`).join('')
      : '<p class="vacio">Aún no hay gastos este día.</p>') +
    `<p class="total"><span>Total del día</span><b>${plata(suma(l))}</b></p>` + (e === 'cerrado' ? `<p class="sello">${icono('calendar-check')}Día cerrado</p>` : '');
  $('cerrar').hidden = e === 'cerrado';
  $('cerrar').textContent = l.length ? 'Cerrar el día' : 'No gasté nada este día';
  $('cerrar').className = l.length ? 'pri' : 'sec';
}
$('tira').onclick = e => { const b = e.target.closest('button'); if (b) { diaSel = b.dataset.f; pintarHoy(); $('tira').querySelector('[aria-pressed=true]').focus({preventScroll: true}); } };
$('recibo').onclick = e => abrirPorId(e.target.closest('[data-id]')?.dataset.id);
$('avisos').onclick = e => {
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (a === 'gastos') ir('gastos');
  if (a === 'borrador') editar(gastos.find(r => r.borrador));
  if (a === 'atraso') { diaSel = diasPorCerrar()[0]; pintarHoy(); }
};
$('cerrar').onclick = async () => {
  const f = diaSel, l = delDia(f);
  const b = l.find(r => r.borrador);
  if (b) { if (await preguntar('Falta completar una factura', 'Escribe el valor antes de cerrar el día.', 'Completar')) editar(b); return; }
  if (!await preguntar(l.length ? '¿Está todo lo de este día?' : '¿No gastaste nada este día?', l.length ? `${mayus(dia(f))}: ${varios(l.length, 'gasto', 'gastos')} por ${plata(suma(l))}.` : mayus(dia(f)) + '.', l.length ? 'Sí, cerrar el día' : 'Sí, no gasté')) return;
  const id = Date.now(), c = cierres.find(x => x.fecha === f), base = {servicio: aj.servicio, fecha: f, rev: id, sync: false};
  if (!await escribir(t => {
    const s = t.objectStore('r');
    if (!l.length) s.put({...base, id, cat: 'Sin gastos', valor: 0});
    s.put({...base, id: c ? c.id : id + 1, tipo: 'cierre', total: suma(l), cantidad: l.length || 1});
  })) return;
  toast('Día cerrado');
};
// Guarda y avisa si el celular no pudo hacerlo
async function escribir(fn) {
  try { await tx(['r', 'fotos'], 'readwrite', fn); }
  catch { await preguntar('No se pudo guardar', 'Libera espacio en el celular e inténtalo otra vez.', 'Entendido', ''); return false; }
  await cargar(); sincronizar();
  return true;
}

// ---------- Registrar un gasto ----------
let F = null;          // gasto abierto en el formulario
let relojBorrador;
$('cats').innerHTML = CATS.map(([c, i]) => `<label>${icono(i)}<input type="radio" name="cat" value="${c}">${c}</label>`).join('');
$('motivos').innerHTML = MOTIVOS.map(m => `<label><input type="radio" name="motivo" value="${m}">${m}</label>`).join('');
const elegido = n => document.querySelector(`[name=${n}]:checked`)?.value || '';
const elegir = (n, v) => document.querySelectorAll(`[name=${n}]`).forEach(x => x.checked = x.value === v);

$('camara').onchange = () => recibirArchivo($('camara'), true);
$('archivo').onchange = () => recibirArchivo($('archivo'), false);
$('sinFactura').onclick = () => abrirForm({id: Date.now(), servicio: aj.servicio, fecha: diaSel, valor: 0, cat: '', borrador: true, sinFactura: true});

async function recibirArchivo(input, camara) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const pdf = file.type === 'application/pdf';
  if (pdf && file.size > 5e6) return preguntar('El PDF es muy pesado', 'El máximo es 5 MB. Puedes tomarle una foto a la factura.', 'Entendido', '');
  toast(pdf ? 'Guardando archivo' : 'Guardando foto');
  let img;
  try { img = pdf ? {data: await leerArchivo(file), mini: await Lector.listo().then(s => s ? Lector.imagenPDF(file, 160) : undefined).catch(() => undefined)} : await preparar(file); }
  catch { return preguntar('No se pudo abrir la foto', 'Tómala otra vez.', 'Entendido', ''); }
  const ahora = Date.now();
  const foto = {fotoId: 'f' + ahora, fotoTipo: pdf ? 'pdf' : 'img', mini: img.mini, chica: !!img.chica, lat: undefined, lng: undefined, prec: undefined,
    nota: camara ? '' : 'Archivo adjunto, sin ubicación', ubicando: camara ? ahora : 0, sinFactura: false};
  const r = vista === 'gasto' && F ? {...leerForm(), ...foto} : {id: ahora, servicio: aj.servicio, fecha: diaSel, valor: 0, cat: '', borrador: true, ...foto};
  // La foto queda en disco de inmediato, aunque se cierre la app antes de escribir el valor
  try { await tx(['r', 'fotos'], 'readwrite', t => { t.objectStore('fotos').put({id: r.fotoId, data: img.data}); if (r.borrador) t.objectStore('r').put(limpiar(r)); }); }
  catch { return preguntar('No se pudo guardar la foto', 'Libera espacio en el celular e inténtalo otra vez.', 'Entendido', ''); }
  await cargar();
  abrirForm(r);
  $('toast').classList.remove('si');
  leerFactura(r.fotoId, file);
  if (camara) ubicar(r.id, r.fotoId); // después de abrir, para que el formulario reciba el resultado
}
const leerArchivo = file => new Promise((ok, no) => { const l = new FileReader(); l.onload = () => ok(l.result); l.onerror = no; l.readAsDataURL(file); });
async function preparar(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const a = img.naturalWidth, b = img.naturalHeight;
    const dibujar = (max, q) => {
      const k = Math.min(1, max / Math.max(a, b)), c = document.createElement('canvas');
      c.width = Math.round(a * k); c.height = Math.round(b * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', q);
    };
    return {data: dibujar(1600, .75), mini: dibujar(160, .6), chica: Math.max(a, b) < 900};
  } finally { URL.revokeObjectURL(url); }
}
// Busca la ubicación sin hacer esperar a la persona. El GPS funciona sin internet
function ubicar(id, fotoId) {
  const listo = async u => {
    const poner = r => ({...r, ...u, ubicando: 0});
    if (F?.id === id && F.fotoId === fotoId) { F = poner(F); pintarSoporte(); }
    await cambiar(id, a => a.fotoId === fotoId ? poner(a) : undefined);
    await cargar(); sincronizar();
  };
  if (!navigator.geolocation) return listo({nota: 'No disponible'});
  navigator.geolocation.getCurrentPosition(
    p => listo({lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), prec: Math.round(p.coords.accuracy), nota: 'Capturada al tomar la foto'}),
    e => listo({nota: e.code === 1 ? 'Permiso negado' : 'Sin señal GPS'}),
    {enableHighAccuracy: true, timeout: 75000, maximumAge: 60000});
}
function limpiar(r) { const {sinFactura, chica, ...x} = r; return x; }

const abrirPorId = id => { const r = id && gastos.find(x => x.id === +id); if (r) editar(r); };
async function editar(r) {
  if (r.revision === 'Aprobado') return preguntar('Este gasto ya está aprobado', 'Contabilidad lo revisó y no se puede cambiar.', 'Entendido', '');
  if (r.cat === 'Sin gastos') {
    if (await preguntar('Día sin gastos', 'Si gastaste algo ese día, quita esta marca o registra la factura.', 'Quitar la marca', 'Dejar así')) await borrar(r);
    return;
  }
  abrirForm({...r, sinFactura: !r.fotoId});
}
function abrirForm(r) {
  F = r;
  $('valor').value = r.valor ? miles(r.valor) : '';
  // "Otros" se guarda como "Otros: parqueadero", para que la oficina vea cuál fue
  const [cat, ...cual] = (r.cat || '').split(': ');
  elegir('cat', cat); $('otro').value = cual.join(': '); $('cajaOtro').hidden = cat !== 'Otros';
  const [m, ...d] = (r.motivo || '').split(': ');
  elegir('motivo', m); $('detalle').value = d.join(': ');
  for (const k of ['prov', 'nit', 'num', 'fecha']) $(k).value = r[k] || '';
  $('fecha').max = hoy();
  $('mas').open = !!(r.prov || r.nit || r.num) || r.revision === 'Devuelto';
  for (const k of ['valor', 'cat', 'otro', 'motivo', 'fecha']) error(k, '');
  const vistos = new Map(gastos.filter(x => x.prov).map(x => [plano(x.prov), x.prov]));
  $('provs').innerHTML = [...vistos.values()].map(p => `<option value="${esc(p)}">`).join('');
  $('guardar').textContent = r.borrador ? 'Guardar gasto' : 'Guardar cambios';
  $('eliminar').hidden = r.borrador && !r.fotoId;
  if (lectura.fotoId !== r.fotoId) lectura = {fotoId: r.fotoId, estado: '', campos: new Set()};
  pintarLectura();
  pintarSoporte();
  ir('gasto');
  // Una foto que quedó a medias y no se alcanzó a leer
  if (r.borrador && r.fotoId && !r.leido && Date.now() - r.id > 5000) leerFoto(r.fotoId).then(d => leerFactura(r.fotoId, d));
}

// ---------- Lectura automática de la factura ----------
let lectura = {fotoId: '', estado: '', campos: new Set()};
const LEIBLES = ['valor', 'prov', 'nit', 'num', 'fecha'];
function pintarLectura() {
  const e = F && !F.sinFactura ? lectura.estado : '';
  const [i, t] = {
    leyendo: ['refresh-cw', 'Leyendo la factura. Puedes seguir escribiendo.'],
    leida: ['circle-check', 'Llenamos los campos en azul con lo que dice la factura. Revísalos antes de guardar.'],
    nada: ['pencil', 'No se pudo leer la factura. Escribe los datos.'],
    sinLector: ['pencil', 'El lector aún no se ha descargado. Escribe los datos.']
  }[e] || [];
  $('lectura').hidden = !i;
  $('lectura').className = 'nota ' + e;
  $('lectura').innerHTML = i ? icono(i) + `<span>${t}</span>` : '';
  for (const k of LEIBLES) $(k).classList.toggle('leido', e === 'leida' && lectura.campos.has(k));
}
async function leerFactura(fotoId, fuente) {
  const mia = lectura = {fotoId, estado: 'leyendo', campos: new Set()};
  const vigente = () => F && F.fotoId === fotoId && lectura === mia;
  if (!await Lector.listo().catch(() => false)) {
    mia.estado = 'sinLector';
    if (vigente()) pintarLectura();
    return;
  }
  pintarLectura();
  let o = {};
  try { o = await Lector.leer(fuente); } catch { /* se escribe a mano */ }
  if (!vigente()) return;
  // Una fecha futura, muy vieja o fuera del servicio suele ser una mala lectura
  if (o.fecha && (o.fecha > hoy() || o.fecha < (aj.inicio || mover(hoy(), -45)))) delete o.fecha;
  if (o.nit && !o.prov) o.prov = gastos.find(g => g.prov && g.nit === o.nit)?.prov;
  for (const k of LEIBLES) {
    if (!o[k]) continue;
    const c = $(k), nuevo = k === 'valor' ? miles(o[k]) : String(o[k]);
    // Nunca reemplaza lo que la persona ya escribió. La fecha sí, si nadie la ha tocado
    if (k === 'fecha' ? !F.borrador || c.value !== F.fecha : c.value) continue;
    c.value = nuevo; mia.campos.add(k); error(k, '');
    if (document.activeElement === c && k !== 'fecha') c.select();
  }
  if (o.cat && !elegido('cat')) { elegir('cat', o.cat); error('cat', ''); mia.campos.add('cat'); }
  mia.estado = mia.campos.size ? 'leida' : LEIBLES.some(k => o[k]) ? '' : 'nada';
  F.leido = true;
  if (['prov', 'nit', 'num', 'fecha'].some(k => mia.campos.has(k))) $('mas').open = true;
  pintarLectura(); guardarBorrador();
}
async function pintarLector() {
  let t = '';
  if (await Lector.listo().catch(() => false)) t = icono('circle-check') + 'La lectura automática de facturas funciona sin señal.';
  else t = icono('download') + (navigator.onLine ? 'Descargando la lectura automática de facturas (8 MB, una sola vez).' : 'Falta descargar la lectura automática. Abre la app con señal.');
  document.querySelectorAll('.lector').forEach(p => p.innerHTML = t);
}
function prepararLector() {
  pintarLector();
  if (navigator.onLine) Lector.preparar().catch(() => {}).then(pintarLector);
}
async function pintarSoporte() {
  const r = F;
  $('cajaMotivo').hidden = !r.sinFactura;
  const dev = r.revision === 'Devuelto' ? `<p class="aviso">${icono('triangle-alert')}<span><b>Contabilidad lo devolvió:</b> ${esc(r.obs || 'sin observación')}</span></p>` : '';
  const tomar = t => `<button type="button" class="sec otra">${icono('camera')}${t}</button>`;
  if (r.sinFactura) { $('soporte').innerHTML = dev + tomar('Sí la tengo, tomar foto'); return; }
  const donde = r.lat != null ? `Ubicación guardada (±${r.prec} m)` : r.ubicando && Date.now() - r.ubicando < ESPERA_GPS ? 'Buscando ubicación. Puedes seguir.' : r.nota && r.fotoTipo === 'img' ? 'Sin ubicación: ' + r.nota.toLowerCase() : '';
  const guardada = await leerFoto(r.fotoId), pdf = r.fotoTipo === 'pdf';
  const data = !pdf ? guardada : await Lector.listo().then(s => s ? Lector.imagenPDF(guardada, 1600) : '').catch(() => '');
  if (F?.fotoId !== r.fotoId) return;
  $('soporte').innerHTML = dev + (pdf && !data ? `<div class="pdf">${icono('file-text')}Factura en PDF</div>` : `<button type="button" class="ver" aria-label="Ampliar la factura"><img alt="Factura" src="${data}"></button>
    ${pdf ? '' : `<p><b>${r.chica ? 'La foto es pequeña y puede no leerse impresa.' : '¿Se lee bien?'}</b> Contabilidad la imprime si se pierde el papel.</p>`}`) +
    (donde ? `<p class="donde">${icono('map-pin')}${esc(donde)}</p>` : '') + tomar('Tomar otra foto').replace('sec otra', 'enlace otra');
}
$('soporte').onclick = e => {
  if (e.target.closest('.otra')) return $('camara').click();
  const v = e.target.closest('.ver'); if (!v) return;
  $('visor').querySelector('img').src = v.querySelector('img').src; $('visor').showModal();
};
$('visorCerrar').onclick = () => $('visor').close();
function leerForm() {
  const det = $('detalle').value.trim(), m = elegido('motivo'), cat = elegido('cat'), cual = $('otro').value.trim();
  return {...F, valor: +digitos($('valor').value), cat: cat === 'Otros' && cual ? 'Otros: ' + cual : cat, prov: $('prov').value.trim(), nit: $('nit').value.trim(), num: $('num').value.trim(),
    fecha: $('fecha').value || F.fecha, motivo: F.sinFactura && m ? m + (det ? ': ' + det : '') : ''};
}
$('valor').oninput = $('anticipo').oninput = e => { e.target.value = miles(e.target.value); };
$('prov').onchange = () => {
  const x = gastos.find(g => g.nit && plano(g.prov) === plano($('prov').value));
  if (x && !$('nit').value) $('nit').value = x.nit;
};
$('fGasto').oninput = e => {
  const campo = e.target.name || e.target.id;
  if (campo === 'cat') {
    $('cajaOtro').hidden = e.target.value !== 'Otros';
    if (e.target.value === 'Otros') $('otro').focus();
  }
  if ($(campo + '-e')) error(campo, '');
  if (e.isTrusted && lectura.campos.delete(campo)) e.target.classList.remove('leido');
  if (!F?.borrador || !F.fotoId) return;
  clearTimeout(relojBorrador); relojBorrador = setTimeout(guardarBorrador, 400);
};
async function guardarBorrador() {
  clearTimeout(relojBorrador);
  if (!F?.borrador || !F.fotoId) return;
  const r = limpiar(leerForm());
  await cambiar(r.id, a => a.borrador ? {...r, lat: a.lat, lng: a.lng, prec: a.prec, nota: a.nota, ubicando: a.ubicando} : undefined);
}
let guardado = false;
function soltarFormulario() {
  if (F && !guardado) {
    const b = F.borrador, foto = F.fotoId;
    if (b && foto) { guardarBorrador().then(cargar); toast('La foto quedó guardada. Falta completarla.'); }
    else if (!b && JSON.stringify(limpiar(leerForm())) !== JSON.stringify(limpiar({...F, motivo: F.motivo || '', prov: F.prov || '', nit: F.nit || '', num: F.num || ''}))) toast('No se guardaron los cambios');
  }
  F = null; guardado = false;
}
$('fGasto').onsubmit = async e => {
  e.preventDefault();
  if ($('guardar').disabled) return;
  const n = leerForm();
  const malos = [
    F.sinFactura && error('motivo', n.motivo ? '' : 'Elige un motivo.') && '#motivos input',
    error('valor', n.valor > 0 ? '' : 'Escribe cuánto pagaste.') && '#valor',
    error('cat', n.cat ? '' : 'Elige en qué lo gastaste.') && '#cats input',
    error('otro', n.cat === 'Otros' ? 'Escribe cuál fue el gasto.' : '') && '#otro',
    error('fecha', n.fecha > hoy() ? 'La fecha no puede ser futura.' : '') && '#fecha'].filter(Boolean);
  if (malos.length) { if (malos[0] === '#fecha') $('mas').open = true; document.querySelector(malos[0]).focus(); return; }
  $('guardar').disabled = true;
  try {
    if (lectura.estado === 'leyendo' && lectura.fotoId === F.fotoId && await preguntar('Todavía se está leyendo la factura', 'En unos segundos se llenan el proveedor, el NIT y el número.', 'Esperar', 'Guardar así')) return;
    if (lectura.estado === 'leida' && lectura.fotoId === F.fotoId) {
      const ficha = [['Valor', plata(n.valor)], ['Tipo', n.cat], ['Proveedor', n.prov], ['NIT o cédula', n.nit], ['Factura', n.num], ['Fecha', dia(n.fecha)]];
      if (!await preguntar('¿Los datos están correctos?', 'Compáralos con la factura.\n\n' + ficha.map(([a, b]) => `${a}: ${b || 'sin dato'}`).join('\n'), 'Sí, guardar', 'Corregir')) return;
    }
    const alfa = s => plano(s).replace(/[^a-z0-9]/g, ''), nit9 = s => alfa(s).slice(0, 9);
    const rep = completos(gastos).find(r => r.id !== n.id && r.cat !== 'Sin gastos' && (n.num && alfa(r.num) === alfa(n.num) && (!n.nit || !r.nit || nit9(r.nit) === nit9(n.nit)) || r.fecha === n.fecha && r.valor === n.valor && plano(r.prov) === plano(n.prov)));
    if (rep && !await preguntar('¿Ya lo habías registrado?', `Hay un gasto parecido: ${plata(rep.valor)} en ${(rep.prov || rep.cat).toLowerCase()}, ${dia(rep.fecha)}.`, 'Es otro, guardar', 'Volver')) return;
    if ((aj.inicio && n.fecha < aj.inicio || aj.fin && n.fecha > aj.fin) && !await preguntar('La fecha está fuera del servicio', mayus(dia(n.fecha)) + '.', 'Guardar así', 'Volver')) return;
    clearTimeout(relojBorrador);
    const viejo = gastos.find(r => r.id === n.id && !r.borrador);
    // F puede haber recibido la ubicación mientras se respondían las preguntas
    const r = limpiar({...n, lat: F.lat, lng: F.lng, prec: F.prec, nota: F.nota, ubicando: F.ubicando, borrador: false, rev: Date.now(), sync: false, revision: '', obs: '', previo: viejo ? viejo.sync ? {...viejo, previo: undefined} : viejo.previo : undefined});
    if (!await escribir(t => {
      const s = t.objectStore('r');
      s.put(r);
      gastos.filter(x => x.fecha === r.fecha && x.cat === 'Sin gastos').forEach(x => s.put({...x, borrado: true, sync: false}));
    })) return;
    guardado = true; diaSel = r.fecha;
    navigator.vibrate?.(40);
    toast(viejo ? 'Cambios guardados' : 'Gasto guardado');
    history.length > 1 ? history.back() : ir('hoy');
  } finally { $('guardar').disabled = false; }
};
async function borrar(r) {
  // Un borrador nunca salió del celular. Lo demás se marca, para que la oficina también lo sepa
  if (r.borrador) { await cambiar(r.id, () => null); await cargar(); return; }
  await cambiar(r.id, a => ({...a, borrado: true, sync: false, previo: a.sync ? {...a, previo: undefined} : a.previo}));
  await cargar(); sincronizar();
}
$('eliminar').onclick = async () => {
  if (!await preguntar('¿Eliminar este gasto?', F.borrador ? 'También se borra la foto.' : 'En la oficina quedará marcado como eliminado.', 'Sí, eliminar')) return;
  const r = F; clearTimeout(relojBorrador); guardado = true;
  await borrar(r); toast('Gasto eliminado'); history.back();
};

// ---------- Mis gastos ----------
function pintarLista() {
  if (!gastos.length) { $('lista').innerHTML = '<p class="nota">Aquí verás cada factura y si la oficina ya la recibió. Empieza en Hoy.</p>'; return; }
  let h = '', f = '';
  for (const r of gastos) {
    if (r.fecha !== f) { f = r.fecha; h += `<h2><span>${nombreDia(f)}</span><span>${plata(suma(delDia(f)))}</span></h2>`; }
    const vacio = r.cat === 'Sin gastos';
    const [i, t, c] = r.borrador ? ['triangle-alert', 'Falta completar', 'ojo'] : r.revision === 'Devuelto' ? ['undo-2', 'Devuelto: ' + (r.obs || 'sin observación'), 'mal']
      : r.revision === 'Aprobado' ? ['circle-check', 'Aprobado'] : r.sync ? ['check', 'Recibido por la oficina'] : ['clock', 'Guardado, por enviar'];
    h += `<button type="button" class="gasto" data-id="${r.id}">${r.mini ? `<img class="mini" alt="" src="${r.mini}">` : `<span class="mini">${icono(vacio ? 'check' : r.fotoId ? 'file-text' : 'file-x')}</span>`}
      <span>${vacio ? 'Sin gastos' : esc(r.prov || r.cat || 'Factura')}${!r.fotoId && !vacio ? ' <small>sin factura</small>' : ''}</span><b>${vacio ? '' : plata(r.valor)}</b><span class="est ${c || ''}">${icono(i)}${esc(t)}</span></button>`;
  }
  $('lista').innerHTML = h;
}
$('lista').onclick = e => abrirPorId(e.target.closest('[data-id]')?.dataset.id);

// ---------- Mi servicio ----------
function pintarServicio() {
  const sop = suma(gastos.filter(r => r.fotoId && !r.borrador && r.revision !== 'Devuelto')), total = suma(completos(gastos)), ant = +aj.anticipo || 0, falta = ant - sop;
  $('saldo').innerHTML = ant ? `<span>${falta >= 0 ? 'Te falta legalizar' : 'Gastaste de más, por revisar'}</span><strong>${plata(Math.abs(falta))}</strong><progress max="${ant}" value="${Math.min(sop, ant)}" aria-label="Legalizado"></progress><span>Con soporte: ${plata(sop)} de ${plata(ant)}</span>`
    : `<span>Con soporte</span><strong>${plata(sop)}</strong>`;
  if (total !== sop) $('saldo').innerHTML += `<br><span>Sin soporte o devuelto: ${plata(total - sop)}</span>`;
  $('ficha').innerHTML = [['Servicio', aj.servicio], ['Lugar', aj.lugar], ['Nombre', aj.nombre]].filter(x => x[1]).map(([a, b]) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join('');
  for (const k of ['inicio', 'fin', 'anticipo']) {
    if (document.activeElement !== $(k)) $(k).value = k === 'anticipo' ? miles(aj[k] || '') : aj[k] || '';
    $(k).readOnly = !!aj.deOficina?.includes(k);
  }
}
$('fDatos').onsubmit = e => e.preventDefault();
$('fDatos').onchange = async () => {
  const a = $('inicio').value, b = $('fin').value, n = a && b ? Math.round((new Date(b) - new Date(a)) / 864e5) + 1 : 1;
  if (error('fin', n < 1 ? 'El último día no puede ser antes del primero.' : n > MAX_DIAS ? `Un servicio dura máximo ${MAX_DIAS} días.` : '')) return;
  await guardarAj({inicio: a, fin: b, anticipo: +digitos($('anticipo').value) || ''});
  pintar();
};
$('enviarYa').onclick = () => {
  if (!OFICINA || !navigator.onLine || !regs.some(porEnviar)) return $('envio').click();
  toast('Enviando'); sincronizar(); consultar();
};
$('corregir').onclick = async () => { await guardarAj({corrigiendo: true}); prepararInicio(); navegar(); };
$('nuevo').onclick = async () => {
  const n = regs.filter(r => porEnviar(r)).length + gastos.filter(r => r.borrador).length;
  if (n && !await preguntar(varios(n, 'registro no ha salido de este celular', 'registros no han salido de este celular'), 'Si sigues, se pierden. Lo mejor es esperar a tener señal.', 'Borrarlos de todos modos', 'Esperar')) return;
  if (!await preguntar('¿Terminar este servicio?', 'Se borran los registros de este celular. Lo que la oficina ya recibió se conserva.', 'Sí, terminar')) return;
  await tx(['r', 'fotos'], 'readwrite', t => { t.objectStore('r').clear(); t.objectStore('fotos').clear(); });
  await guardarAj({servicio: '', inicio: '', fin: '', anticipo: '', lugar: '', deOficina: []});
  diaSel = hoy(); await cargar(); prepararInicio(); navegar();
};

// ---------- Reporte de respaldo ----------
$('compartir').onclick = async () => {
  if (!completos(gastos).length) return toast('Aún no hay gastos para compartir');
  toast('Preparando reporte');
  const l = completos(gastos).slice().reverse(), partes = [];
  for (const r of l) {
    const foto = r.fotoId ? await leerFoto(r.fotoId) : '';
    partes.push(`<section><p><b>${r.fecha}, ${esc(r.cat)}, ${plata(r.valor)}</b><br>${[r.prov, r.nit && 'NIT ' + r.nit, r.num && 'factura ' + r.num, r.motivo && 'sin factura: ' + r.motivo, r.lat != null && `ubicación ${r.lat}, ${r.lng}`].filter(Boolean).map(esc).join(', ')}</p>` +
      (r.fotoTipo === 'pdf' ? `<a download="factura-${r.id}.pdf" href="${foto}">Descargar el PDF</a>` : foto ? `<img src="${foto}" alt="">` : '') + '</section>');
  }
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Gastos ${esc(aj.servicio)}</title><style>body{font:16px sans-serif;max-width:720px;margin:24px auto;padding:0 16px}img{max-width:100%;max-height:85vh}section{break-inside:avoid;break-before:page}</style><h1>Gastos del servicio ${esc(aj.servicio)}</h1><p>${esc(aj.nombre)}<br>Anticipo: ${plata(aj.anticipo)}<br>Registrado: ${plata(suma(l))}</p>${partes.join('')}</html>`;
  const file = new File([html], `gastos-${aj.servicio}-${hoy()}.html`, {type: 'text/html'});
  try {
    if (navigator.canShare?.({files: [file]})) return await navigator.share({files: [file]});
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Reporte descargado');
};

// ---------- Bienvenida ----------
function prepararInicio() {
  $('iServicio').value = aj.servicio || ''; $('iNombre').value = aj.nombre || '';
  $('fServicio').hidden = false; $('fNombre').hidden = true;
}
let codigoNuevo = '';
$('fServicio').onsubmit = async e => {
  e.preventDefault();
  const b = e.submitter || $('fServicio').querySelector('button'), c = codigo($('iServicio').value);
  if (error('iServicio', c ? '' : 'Escribe el código que te dio la oficina.')) return $('iServicio').focus();
  $('iServicio').value = codigoNuevo = c;
  let nombres = [];
  if (OFICINA && navigator.onLine) {
    b.disabled = true; b.textContent = 'Buscando el servicio';
    try {
      const j = await llamarOficina({accion: 'consulta', servicio: c, nombre: '', uids: []}, 8000);
      if (j.ok) nombres = j.trabajadores;
      if (j.ok && !nombres.length && !await preguntar('Ese código no aparece en la oficina', `Revisa que esté bien escrito: ${c}`, 'Está bien, seguir', 'Corregir')) return;
    } catch { /* sin respuesta: se sigue sin la lista */ }
    finally { b.disabled = false; b.textContent = 'Continuar'; }
  }
  const caja = $('listaNombres');
  caja.hidden = !nombres.length; $('cajaNombre').hidden = !!nombres.length;
  caja.querySelector('div').innerHTML = nombres.map(n => `<button type="button" class="sec" data-n="${esc(n)}">${esc(n)}</button>`).join('') + '<button type="button" class="enlace" data-n="">No estoy en la lista</button>';
  $('fServicio').hidden = true; $('fNombre').hidden = false;
  if (!nombres.length) $('iNombre').focus();
};
$('listaNombres').onclick = e => {
  const b = e.target.closest('[data-n]'); if (!b) return;
  if (b.dataset.n) return empezar(b.dataset.n);
  $('listaNombres').hidden = true; $('cajaNombre').hidden = false; $('iNombre').focus();
};
$('otroCodigo').onclick = () => { $('fNombre').hidden = true; $('fServicio').hidden = false; $('iServicio').focus(); };
$('fNombre').onsubmit = e => {
  e.preventDefault();
  const n = $('iNombre').value.trim().replace(/\s+/g, ' ');
  if (error('iNombre', n.length > 2 ? '' : 'Escribe tu nombre.')) return $('iNombre').focus();
  empezar(n);
};
async function empezar(nombre) {
  const cambia = aj.servicio !== codigoNuevo || aj.nombre !== nombre, primera = !aj.corrigiendo;
  await guardarAj({nombre, servicio: codigoNuevo, corrigiendo: false, ...(cambia ? {deOficina: []} : {})});
  if (cambia) {
    const rev = Date.now();
    await tx('r', 'readwrite', t => regs.filter(r => !r.borrado).forEach(r => t.objectStore('r').put({...r, servicio: codigoNuevo, rev, sync: false, previo: r.sync ? {...r, previo: undefined} : r.previo})));
  }
  await cargar(); ir('hoy'); navegar(); consultar(); sincronizar();
  if (primera && navigator.geolocation) {
    const permiso = await navigator.permissions?.query({name: 'geolocation'}).catch(() => null);
    if (permiso?.state !== 'granted' && await preguntar('Ubicación de las facturas', 'La app guarda el lugar solo cuando tomas una foto, para mostrar dónde se hizo el gasto. No te sigue el resto del tiempo.', 'Permitir', 'Ahora no'))
      navigator.geolocation.getCurrentPosition(() => {}, () => {}, {timeout: 10000});
  }
}

// ---------- Envío y consulta ----------
async function sincronizar() {
  if (enviando || !OFICINA) return;
  if (!navigator.onLine) { pedirSegundoPlano(); return pintarEnvio(); }
  if (!regs.some(listoParaEnviar)) return;
  enviando = true; pintarEnvio();
  let r = {};
  try { r = await enviarPendientes(cargar); } catch { r = {error: 'red'}; }
  enviando = false;
  if (r.ocupado) return pintarEnvio();
  falla = r.error; await cargar();
  if (r.error === 'red') pedirSegundoPlano();
  if (r.error === 'clave') registroSW?.update().catch(() => {});
  if (r.bloqueados) preguntar('Ese gasto ya estaba aprobado', 'Contabilidad lo aprobó antes de recibir tu cambio, así que se conserva como estaba.', 'Entendido', '');
  if (!r.error && regs.some(listoParaEnviar)) sincronizar();
}
const pedirSegundoPlano = () => { if (regs.some(porEnviar)) registroSW?.sync?.register('envio').catch(() => {}); };
let consultando = false;
async function consultar() {
  if (consultando || !OFICINA || !navigator.onLine || !aj.servicio || !aj.nombre) return;
  consultando = true;
  const de = aj.servicio + aj.nombre;
  try {
    const j = await llamarOficina({accion: 'consulta', servicio: aj.servicio, nombre: aj.nombre, uids: gastos.filter(r => r.sync).map(r => aj.equipo + '-' + r.id)}, 30000);
    if (!j.ok) { if (j.error === 'clave') { falla = 'clave'; pintarEnvio(); } return; }
    if (de !== aj.servicio + aj.nombre) return;
    const s = j.servicio;
    if (s) {
      const c = {lugar: s.lugar, deOficina: []};
      for (const k of ['inicio', 'fin', 'anticipo']) if (s[k] !== '') { c[k] = s[k]; c.deOficina.push(k); }
      await guardarAj(c);
    } else await guardarAj({deOficina: []});
    await tx('r', 'readwrite', t => {
      const st = t.objectStore('r');
      for (const [uid, v] of Object.entries(j.revisiones)) st.get(+uid.slice(aj.equipo.length + 1)).onsuccess = e => {
        const a = e.target.result;
        if (a?.sync && (a.revision !== v.revision || a.obs !== v.obs)) st.put({...a, ...v});
      };
    });
    await cargar();
  } catch { /* sin conexión: se intenta la próxima vez */ }
  finally { consultando = false; }
}
let ultimoHoy = hoy();
function despertar() {
  if (ultimoHoy !== hoy()) { if (diaSel === ultimoHoy) diaSel = hoy(); ultimoHoy = hoy(); }
  pintar(); sincronizar(); consultar();
  prepararLector();
  registroSW?.update().catch(() => {});
}
addEventListener('online', despertar);
addEventListener('offline', pintarEnvio);
document.addEventListener('visibilitychange', () => { if (document.hidden) guardarBorrador(); else despertar(); });
setInterval(() => { if (!document.hidden) sincronizar(); }, 45000);

// ---------- Instalación y funcionamiento sin señal ----------
let registroSW = null, instalar = null;
const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalar = e; document.querySelectorAll('.instalar').forEach(b => b.hidden = false); });
addEventListener('appinstalled', () => document.querySelectorAll('.instalar').forEach(b => b.hidden = true));
document.querySelectorAll('.instalar').forEach(b => b.onclick = async () => { if (!instalar) return; instalar.prompt(); await instalar.userChoice; instalar = null; document.querySelectorAll('.instalar').forEach(x => x.hidden = true); });
$('iosAviso').hidden = instalada || !/iPhone|iPad/.test(navigator.userAgent);
if ('serviceWorker' in navigator) {
  const habia = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(r => registroSW = r).catch(() => {});
  navigator.serviceWorker.ready.then(r => { registroSW = r; $('sinSenalListo').hidden = false; });
  navigator.serviceWorker.addEventListener('message', cargar);
  // Al llegar una versión nueva se recarga, salvo que haya un gasto abierto
  let recargar = false;
  const aplicar = () => { if (recargar && vista !== 'gasto' && !enviando && !document.querySelector('dialog[open]')) location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia) { recargar = true; aplicar(); } });
  addEventListener('hashchange', () => setTimeout(aplicar, 1500));
}

// ---------- Arranque ----------
(async () => {
  try {
    aj = await leerAjustes();
    if (!aj.equipo) {
      // Trae los datos de la versión anterior, si existe
      const v = {equipo: localStorage.getItem('equipo') || Array.from(crypto.getRandomValues(new Uint8Array(6)), b => (b % 36).toString(36)).join('')};
      for (const k of ['nombre', 'servicio', 'inicio', 'fin', 'anticipo']) { const x = localStorage.getItem(k); if (x) v[k] = k === 'anticipo' ? +x : x; }
      await guardarAj(v);
      ['clave', 'url', 'destino'].forEach(k => localStorage.removeItem(k));
    }
    navigator.storage?.persist?.();
    codigoNuevo = aj.servicio || '';
    await cargar();
    // Quita fotos que ya no pertenecen a ningún gasto
    const usadas = new Set(regs.flatMap(r => [r.fotoId, r.previo?.fotoId]).filter(Boolean));
    await tx('fotos', 'readwrite', t => { const s = t.objectStore('fotos'); s.getAllKeys().onsuccess = e => e.target.result.forEach(k => { if (!usadas.has(k)) s.delete(k); }); });
  } catch {
    document.querySelector('main').innerHTML = '<div class="bienvenida"><h1>No se puede guardar aquí</h1><p>Este navegador no permite guardar datos. Abre la app en Chrome o Safari, sin modo privado.</p></div>';
    return;
  }
  prepararInicio(); navegar(); consultar(); sincronizar(); prepararLector();
})();
