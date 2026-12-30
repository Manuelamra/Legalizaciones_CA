'use strict';
/* Lee los datos de una factura en el mismo celular, sin internet.
   1. Código QR de la factura electrónica: trae NIT, número, fecha y total exactos.
   2. Texto del PDF, o de la foto (Tesseract), con reglas para facturas colombianas.
   Ante la duda no devuelve el dato: es mejor un campo vacío que uno equivocado. */
const Lector = (() => {
  const ARCHIVOS = ['lector-tesseract.js', 'lector-worker.js', 'lector-nucleo.wasm.js', 'spa.traineddata.gz', 'lector-qr.js', 'lector-pdf.mjs', 'lector-pdf-worker.mjs'];
  const NIT_COMPRADOR = '811023331'; // la empresa que recibe las facturas: nunca es el proveedor
  const CACHE = 'lector-1';
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const sinTildes = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // ---------- Descarga única de los archivos de lectura ----------
  async function faltantes() {
    const c = await caches.open(CACHE), out = [];
    for (const a of ARCHIVOS) if (!await c.match(a)) out.push(a);
    return out;
  }
  let bajando = null;
  const preparar = () => bajando ??= (async () => {
    const c = await caches.open(CACHE);
    for (const a of await faltantes()) await c.add(a);
    return true;
  })().finally(() => { bajando = null; });
  const listo = async () => !(await faltantes()).length;

  const scripts = {};
  const cargar = src => scripts[src] ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { delete scripts[src]; s.remove(); no(new Error(src)); };
    document.head.append(s);
  });

  // ---------- Reglas ----------
  function digitoVerificacion(nit) {
    const p = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
    const s = [...nit].reverse().reduce((t, d, i) => t + d * p[i], 0) % 11;
    return String(s > 1 ? 11 - s : s);
  }
  function valor(t) {
    t = t.replace(/\s/g, '').replace(/[.,]+$/, '');
    if (/[.,]\d{2}$/.test(t)) t = t.slice(0, -3); // centavos
    const n = +t.replace(/\D/g, '');
    return n >= 100 && n < 1e8 ? n : 0;
  }
  function fechaIso(a, m, d) {
    a = +a; m = +m; d = +d; if (a < 100) a += 2000;
    const f = new Date(Date.UTC(a, m - 1, d));
    return a > 2019 && a < 2100 && f.getUTCMonth() === m - 1 && f.getUTCDate() === d ? f.toISOString().slice(0, 10) : '';
  }
  function buscarFecha(t) {
    let m;
    if (m = t.match(/\b(20\d\d)\s?[-\/.]\s?(\d{1,2})\s?[-\/.]\s?(\d{1,2})(?!\d)/)) return fechaIso(m[1], m[2], m[3]);
    if (m = t.match(/(?<!\d)(\d{1,2})\s?[-\/.]\s?(\d{1,2})\s?[-\/.]\s?(20\d\d|\d\d)(?!\d)/)) return fechaIso(m[3], m[2], m[1]);
    if (m = t.match(/(?<!\d)(\d{1,2})[\s\-\/.]*(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\.?[\s\-\/.,]*(?:de[l]?\s+)?(20\d\d)/i)) return fechaIso(m[3], MESES.indexOf(m[2].toLowerCase()) + 1, m[1]);
    return '';
  }
  // Texto del QR de la DIAN: NumFac, FecFac, NitFac, ValTolFac...
  function deQR(t) {
    const campo = (...n) => { for (const x of n) { const m = t.match(new RegExp('\\b' + x + '\\s*[:=]\\s*([^\\n\\r&;|]+?)(?=\\s+[A-Za-z]{3,}\\s*[:=]|[\\n\\r&;|]|$)', 'i')); if (m) return m[1].trim(); } return ''; };
    const o = {}, nit = campo('NitFac', 'NitOFE', 'NitEmisor').replace(/\D/g, ''), v = campo('ValTolFac', 'ValTotFac', 'ValTotalFac', 'ValTol', 'ValFac');
    if (nit.slice(0, 9) !== NIT_COMPRADOR && nit.length >= 6 && nit.length <= 10) o.nit = nit.length === 10 && /^[89]/.test(nit) ? nit.slice(0, 9) + '-' + nit[9] : nit + '-' + digitoVerificacion(nit);
    const num = campo('NumFac', 'NumDoc'); if (/^[\w-]{1,20}$/.test(num) && /\d/.test(num)) o.num = num.replace(/-/g, '').toUpperCase();
    const f = buscarFecha(campo('FecFac', 'FecDoc')); if (f) o.fecha = f;
    if (v && valor(v)) o.valor = /^\d+[.,]\d{1,2}$/.test(v) ? Math.round(+v.replace(',', '.')) : valor(v);
    return o;
  }
  // lineas: [{texto, conf}] en orden de lectura
  function deTexto(lineas) {
    const l = lineas.map(x => ({...x, p: sinTildes(x.texto).toLowerCase()})), o = {};
    const RESOL = /resoluc|autoriz|vigen|habilit|rango|vence|desde|hasta|dian/, CLIENTE = /client|adquir|razon social|senor|comprador|cajer|vended|c\.?c\.?\b/;

    // NIT del vendedor: el primero que no sea del cliente. Con dígito de verificación, debe cuadrar
    let iNit = -1;
    for (let i = 0; i < l.length && !o.nit; i++) {
      const m = l[i].p.match(/\bn\s?[.,]?\s?[il1]\s?[.,]?\s?t\b[^\d]{0,8}(\d[\d.,\s]{5,13}\d)(?:\s*[-–—]\s*(\d)(?!\d))?/);
      if (!m) continue;
      const cli = CLIENTE.test(l[i].p) || i && CLIENTE.test(l[i - 1].p) && !/\d{5}/.test(l[i - 1].p);
      if (iNit < 0 && !cli) iNit = i;
      const n = m[1].replace(/\D/g, '');
      if (cli || n.startsWith(NIT_COMPRADOR) || n.length < 6 || n.length > 10) continue;
      if (m[2] !== undefined) { if (digitoVerificacion(n) === m[2]) o.nit = n + '-' + m[2]; }
      else if (n.length === 10 && digitoVerificacion(n.slice(0, 9)) === n[9] && /^[89]/.test(n)) o.nit = n.slice(0, 9) + '-' + n[9];
      else if (l[i].conf >= 80) o.nit = n;
    }

    // Proveedor: nombre en el encabezado, cerca y por encima del NIT
    const GEN = /factura|venta|regimen|responsable|direcc|telef|\btel\b|\bcel\b|cra\b|carrera|calle|\bcll?\b|avenida|\bkm\b|bienvenid|gracias|documento|equivalente|fecha|\bnit\b|total|electron|colombia|cliente|recibo|@|www|\biva\b/;
    const cab = l.slice(0, iNit > 0 ? iNit : Math.min(5, l.length)).filter(x => x.conf >= 60 && !/gestion y servicios amb/.test(x.p) && !GEN.test(x.p) && (x.p.match(/[a-z]/g) || []).length >= 4 && (x.p.match(/\d/g) || []).length <= 3 && /[a-z]{4}/.test(x.p) && /[aeiou]/.test(x.p));
    const emp = cab.find(x => /\bs\.?\s?a\.?\s?s\b|\bltda\b|\be\.?u\b|\bs\.\s?a\b/.test(x.p)) || cab[0];
    if (emp) o.prov = emp.texto.replace(/^[a-z]\s+/, '').replace(/^[^\p{L}\d]+|[^\p{L}\d.)]+$/gu, '').replace(/\s+/g, ' ').slice(0, 60);

    // Número de factura
    for (const x of l) {
      if (x.conf < 80 || RESOL.test(x.p) || CLIENTE.test(x.p) && !/factura/.test(x.p) || /total|subtot/.test(x.p)) continue;
      const m = sinTildes(x.texto).match(/(?:factura|fact\b|fac\b|documento|tiquete|recibo|pos\b|remision)(?:\s|electronica|de\b|venta|pos\b|equivalente|numero|nro\b|num\b|no\b|n[°º]|[:.#°º-])*((?:\b[A-Z]{1,5}\d?\s?[-–]?\s?)?\d{2,12})(?![\d\/.,])/i);
      if (!m || /\b(19|20)\d\d$/.test(m[1]) && m[1].length === 4) continue;
      const n = m[1].replace(/[\s–-]/g, '').toUpperCase(); // como lo escribe la DIAN: AGB650
      if (!/^(NO|N|NRO|NUM|DE|VENTA|POS)-?\d/.test(n)) o.num = n; else o.num = n.replace(/^[A-Z]+-?/, '');
      break;
    }

    // Fecha: primero la que dice "fecha", nunca la de la resolución
    const fs = l.filter(x => !/resoluc|autoriz|vigen|vence|habilit/.test(x.p));
    for (const x of [...fs.filter(y => /fecha|emisi|expedic/.test(y.p)), ...fs]) { const f = buscarFecha(x.p); if (f) { o.fecha = f; break; } }

    // Total: preferir "total a pagar"
    const MONTO = /(?<![\d.,])(\d{1,3}(?:\s?[.,]\s?\d{3})+(?:[.,]\d{2})?|\d{3,8}(?:[.,]\d{2})?)(?![\d])/g;
    const cand = [];
    l.forEach((x, i) => {
      if (!/\btota[l1i]\b|valor a pagar|neto a pagar|a pagar/.test(x.p) || /sub\s?-?tota|items|articul|cantidad|descuent|impuest|\biva\b|\bico\b|ahorr|base|propina|punto|linea/.test(x.p)) return;
      let ms = [...x.p.matchAll(MONTO)], c = x.conf;
      if (!ms.length && l[i + 1] && /^[\s$.,\d]+$/.test(l[i + 1].p)) { ms = [...l[i + 1].p.matchAll(MONTO)]; c = l[i + 1].conf; }
      const v = ms.length && !/^20\d\d$/.test(ms.at(-1)[1]) ? valor(ms.at(-1)[1]) : 0; // 2026 es un año, no un total
      if (v && c >= 55) cand.push({v, pagar: /pagar/.test(x.p)});
    });
    if (cand.length) { const p = cand.filter(c => c.pagar); o.valor = Math.max(...(p.length ? p : cand).map(c => c.v)); }

    // Tipo de gasto, solo cuando el texto lo deja claro
    const todo = l.map(x => x.p).join('\n');
    if (/gasolina|acpm|diesel|combustible|corriente oxig/.test(todo)) o.cat = 'Gasolina';
    else if (/\bhotel\b|hospedaje|habitacion|hostal/.test(todo) && !/desayuno|almuerzo|\bcena\b|restaurante/.test(todo)) o.cat = 'Hospedaje';
    else if (/ferreteria/.test(todo)) o.cat = 'Herramientas';
    else if (/\bpeaje\b|\btaxi\b|pasaje/.test(todo)) o.cat = 'Transporte';
    return o;
  }

  // ---------- PDF ----------
  const esPDF = f => typeof f === 'string' ? f.startsWith('data:application/pdf') : f?.type === 'application/pdf';
  async function abrirPDF(fuente) {
    const base = new URL('.', location.href).href, pdfjs = await import(base + 'lector-pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = base + 'lector-pdf-worker.mjs';
    const datos = typeof fuente === 'string' ? Uint8Array.from(atob(fuente.split(',')[1]), c => c.charCodeAt(0)) : new Uint8Array(await fuente.arrayBuffer());
    const doc = await pdfjs.getDocument({data: datos, isEvalSupported: false}).promise;
    return {doc, pagina: await doc.getPage(1)};
  }
  async function dibujarPDF(pagina, max) {
    const v = pagina.getViewport({scale: 1}), k = max / Math.max(v.width, v.height), vista = pagina.getViewport({scale: k}), c = document.createElement('canvas');
    c.width = Math.round(vista.width); c.height = Math.round(vista.height);
    await pagina.render({canvasContext: c.getContext('2d', {willReadFrequently: true}), viewport: vista}).promise;
    return c;
  }
  async function imagenPDF(fuente, max) {
    const {doc, pagina} = await abrirPDF(fuente);
    try { return (await dibujarPDF(pagina, max)).toDataURL('image/jpeg', .8); } finally { doc.destroy(); }
  }
  // Une en una línea lo que está a la misma altura
  async function textoPDF(pagina) {
    const filas = [];
    for (const i of (await pagina.getTextContent()).items) {
      if (!i.str?.trim()) continue;
      const x = i.transform[4], y = i.transform[5];
      const f = filas.find(f => Math.abs(f.y - y) < 3) || (filas.push({y, p: []}), filas.at(-1));
      f.p.push({x, t: i.str.trim()});
    }
    return filas.sort((a, b) => b.y - a.y).map(f => ({texto: f.p.sort((a, b) => a.x - b.x).map(q => q.t).join(' '), conf: 100}));
  }

  // ---------- Imagen ----------
  async function lienzo(fuente, max) {
    if (fuente instanceof HTMLCanvasElement) {
      const k = Math.min(1, max / Math.max(fuente.width, fuente.height)), c = document.createElement('canvas');
      c.width = Math.round(fuente.width * k); c.height = Math.round(fuente.height * k);
      c.getContext('2d', {willReadFrequently: true}).drawImage(fuente, 0, 0, c.width, c.height);
      return c;
    }
    const url = typeof fuente === 'string' ? fuente : URL.createObjectURL(fuente);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const x = c.getContext('2d', {willReadFrequently: true}); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { if (url !== fuente) URL.revokeObjectURL(url); }
  }
  // Quita sombras: compara cada punto con el brillo de su alrededor
  function limpiarSombras(c, corte, rango) {
    const w = c.width, h = c.height, x = c.getContext('2d'), im = x.getImageData(0, 0, w, h), d = im.data;
    const s = 24, bw = Math.ceil(w / s), bh = Math.ceil(h / s), fondo = new Float32Array(bw * bh);
    const g = new Uint8Array(w * h);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11;
    const hist = new Uint16Array(256);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      hist.fill(0); let n = 0;
      for (let y = by * s; y < Math.min(h, by * s + s); y += 2) for (let q = bx * s; q < Math.min(w, bx * s + s); q += 2) { hist[g[y * w + q]]++; n++; }
      let a = 0, v = 255; while (v > 0 && (a += hist[v]) < n * .2) v--;
      fondo[by * bw + bx] = v;
    }
    const en = (bx, by) => fondo[Math.min(bh - 1, Math.max(0, by)) * bw + Math.min(bw - 1, Math.max(0, bx))];
    for (let y = 0, j = 0; y < h; y++) {
      const fy = y / s - .5, y0 = Math.floor(fy), ty = fy - y0;
      for (let q = 0; q < w; q++, j++) {
        const fx = q / s - .5, x0 = Math.floor(fx), tx = fx - x0;
        const f = (en(x0, y0) * (1 - tx) + en(x0 + 1, y0) * tx) * (1 - ty) + (en(x0, y0 + 1) * (1 - tx) + en(x0 + 1, y0 + 1) * tx) * ty;
        const r = g[j] / Math.max(40, f), v = Math.max(0, Math.min(255, (r - corte) / rango * 255));
        d[j * 4] = d[j * 4 + 1] = d[j * 4 + 2] = v;
      }
    }
    x.putImageData(im, 0, 0);
    return c;
  }

  // Los QR de factura son muy densos: si no aparece en la foto completa, se busca por partes a tamaño real
  async function leerQRporPartes(fuente) {
    await cargar('lector-qr.js');
    const c = await lienzo(fuente, 3000), x = c.getContext('2d'), w = c.width >> 1, h = c.height >> 1;
    for (const fy of [2, 1, 0]) for (const fx of [2, 1, 0]) {
      const d = x.getImageData(fx * (c.width - w) >> 1, fy * (c.height - h) >> 1, w, h);
      await new Promise(r => setTimeout(r));
      const q = jsQR(d.data, w, h, {inversionAttempts: 'dontInvert'});
      if (q?.data) return q.data;
    }
    return '';
  }
  async function leerQR(fuente) {
    if ('BarcodeDetector' in self) {
      try {
        const r = await new BarcodeDetector({formats: ['qr_code']}).detect(await lienzo(fuente, 2600));
        if (r.length) return r.map(x => x.rawValue).join('\n');
      } catch { /* este celular no lo trae: se usa el lector propio */ }
    }
    await cargar('lector-qr.js');
    for (const max of [1000, 1800]) {
      const c = await lienzo(fuente, max), d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      await new Promise(r => setTimeout(r));
      const q = jsQR(d.data, c.width, c.height, {inversionAttempts: 'dontInvert'});
      if (q?.data) return q.data;
    }
    return '';
  }

  // ---------- Motor de texto ----------
  let motor = null, relojMotor;
  const abrirMotor = () => motor ??= (async () => {
    await cargar('lector-tesseract.js');
    const base = new URL('.', location.href).href.split('#')[0];
    const w = await Tesseract.createWorker('spa', 1, {workerPath: base + 'lector-worker.js', workerBlobURL: false, corePath: base + 'lector-nucleo.wasm.js', langPath: base.replace(/\/$/, ''), cacheMethod: 'none', gzip: true});
    await w.setParameters({tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', user_defined_dpi: '300'});
    return w;
  })().catch(e => { motor = null; throw e; });
  function cerrarMotor() { const m = motor; motor = null; m?.then(w => w.terminate()).catch(() => {}); }

  async function leerTexto(fuente) {
    clearTimeout(relojMotor);
    try {
      const w = await abrirMotor();
      let l = await pasada(w, fuente, '4', .35, .55);
      if (l.filter(x => x.conf > 60).length < 4) { const m = await pasada(w, fuente, '6', .6, .35); if (m.length > l.length) l = m; } // tinta muy clara
      return l;
    } finally { relojMotor = setTimeout(cerrarMotor, 60000); } // libera memoria del celular
  }
  async function pasada(w, fuente, modo, corte, rango) {
      await w.setParameters({tessedit_pageseg_mode: modo});
      const {data} = await w.recognize(limpiarSombras(await lienzo(fuente, 2600), corte, rango), {rotateAuto: true}, {blocks: true, text: false});
      return (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).map(l => ({texto: l.text.trim(), conf: l.confidence, y: l.bbox.y0})).filter(l => l.texto).sort((a, b) => a.y - b.y);
  }

  /* Devuelve {valor, prov, nit, num, fecha} con lo que se pudo leer. El QR manda sobre el texto */
  let turno = Promise.resolve();
  function leer(fuente) {
    const t = turno.then(async () => {
      let qr = {}, texto = {}, fallo = null;
      if (esPDF(fuente)) {
        const {doc, pagina} = await abrirPDF(fuente);
        try {
          const l = await textoPDF(pagina);
          if (l.length > 4) return deTexto(l);
          fuente = await dibujarPDF(pagina, 2600); // PDF escaneado: se lee como foto
        } finally { doc.destroy(); }
      }
      try { qr = deQR(await leerQR(fuente)); } catch (e) { fallo = e; }
      try { texto = deTexto(await Promise.race([leerTexto(fuente), new Promise((_, no) => setTimeout(() => { cerrarMotor(); no(new Error('tiempo')); }, 60000))])); } catch (e) { fallo = e; }
      if (!qr.nit && ['nit', 'num', 'fecha', 'valor'].some(k => !texto[k])) try { qr = deQR(await leerQRporPartes(fuente)); } catch { /* sigue con el texto */ }
      const o = {...texto, ...qr};
      if (!Object.keys(o).length && fallo) throw fallo;
      return o;
    });
    turno = t.catch(() => {});
    return t;
  }
  return {leer, imagenPDF, preparar, listo, CACHE, _: {deQR, deTexto, leerTexto, leerQR, digitoVerificacion}};
})();
