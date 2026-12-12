/**
 * Melideo – Monitoreo. Script de la planilla (Google Sheets).
 *
 * Hace de puente entre la app del celular y esta planilla:
 *  - doGet  : la app baja lotes, últimas notas, Aplic, recetas, órdenes y hojas de notas.
 *  - doPost : la app sube lo que se cargó sin señal (cada carga tiene un ID y no se repite).
 *  - Menú "Monitoreo": configurar, actualizar órdenes desde Drive/Gmail, link para el celular.
 *
 * Instalación: ver INSTRUCCIONES.md (Extensiones > Apps Script, pegar, Configurar, Implementar).
 */

// ---------- Configuración -------------------------------------------------------
var CFG = {
  APP_URL: 'https://ricardoromero701.github.io/melideo-monitoreo/', // dirección de la app
  // dirección de la aplicación web (Implementar › Administrar implementaciones › URL). Google a veces da otra que no sirve.
  WEBAPP_URL: 'https://script.google.com/macros/s/AKfycby7YKky3Mxq6VkPkQkbaDMoki4FuUdSopPFCJm5t59-f0UHH7utVDAwj_wJqcteTfpw/exec',
  CARPETA_ORDENES: '1H5KbHaWS0EzSrWY4Kk0B9CKyc8a31ayZ', // Drive: "Melideo 2026-2027"
  GMAIL_BUSQUEDA: '',                           // ej: 'from:finegans Melideo has:attachment' (vacío = no busca)
  NOTAS_POR_LOTE: 15,                           // cuántas notas por lote baja la app
  PREFIJO_NOTAS: 'Nota - '
};
var H = { APLIC: 'Aplic', LOTES: 'Lotes', MOTO: 'Moto', ORD: 'Órdenes', REC: 'Recetas', SYNC: '_sync' };
// columnas de Aplic (1 = A)
var AC = { prior: 1, estado: 2, ord: 3, lote: 4, has: 5, aplicar: 6, fecha: 7, contrat: 8, obs: 9, incorp: 10, receta: 11, id: 12, mod: 13 };
var APLIC_HEAD = ['Prior.', 'Estado', 'Ord', 'lote', 'has', 'Aplicar', 'fecha de Aplicacion', 'contrat.', 'obs', 'incorp.', 'Receta', 'ID', 'Modificado'];

// ---------- Menú ----------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Monitoreo')
    .addItem('1. Configurar (primera vez)', 'configurar')
    .addItem('Link para el celular', 'mostrarLink')
    .addItem('Actualizar órdenes ahora', 'actualizarOrdenes')
    .addItem('Repintar colores de Aplic', 'formatoAplic')
    .addToUi();
}

function configurar() {
  var ss = SpreadsheetApp.getActive();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('CLAVE')) props.setProperty('CLAVE', Utilities.getUuid().replace(/-/g, '').slice(0, 10));
  hoja_(H.SYNC, ['ID op', 'Recibido', 'Tipo', 'Detalle']).hideSheet();
  hoja_(H.MOTO, ['Fecha', 'Texto', 'Repartido a', 'Cargado', 'ID']);
  hoja_(H.ORD, ['N°', 'Fecha', 'Labor', 'Lotes', 'Productos (dosis/ha)', 'Obs', 'Archivo', 'Link', 'Origen', 'Subida']);
  hoja_(H.REC, ['Lotes', 'Productos', 'Estado', 'Fila original', 'ID']);
  var a = hoja_(H.APLIC, APLIC_HEAD);
  asegurarIds_();
  formatoAplic();
  // disparador: órdenes cada 6 horas
  var ya = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'actualizarOrdenes'; });
  if (!ya) ScriptApp.newTrigger('actualizarOrdenes').timeBased().everyHours(6).create();
  actualizarOrdenes();
  var url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert('Listo.\n\nClave de la app: ' + props.getProperty('CLAVE') +
    (url ? '\n\nYa está implementada. Usá "Link para el celular".' :
      '\n\nAhora: Implementar > Nueva implementación > Aplicación web\n(Ejecutar como: yo · Acceso: cualquier usuario).\nDespués usá "Link para el celular".'));
}

function mostrarLink() {
  var url = CFG.WEBAPP_URL || ScriptApp.getService().getUrl();
  var clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!url || !clave) { SpreadsheetApp.getUi().alert('Primero "Configurar" y después Implementar como aplicación web.'); return; }
  var link = CFG.APP_URL + '#u=' + encodeURIComponent(url) + '&k=' + clave;
  var html = HtmlService.createHtmlOutput(
    '<div style="font:14px Arial">Abrí este link en el celular (mandátelo por WhatsApp o mail):<br><br>' +
    '<a target="_blank" href="' + link + '">' + link + '</a><br><br>' +
    '<img src="https://quickchart.io/qr?size=220&text=' + encodeURIComponent(link) + '"><br>' +
    '<small>O escaneá el código con la cámara del celular.</small></div>').setWidth(460).setHeight(420);
  SpreadsheetApp.getUi().showModalDialog(html, 'App de monitoreo');
}

function formatoAplic() {
  var sh = SpreadsheetApp.getActive().getSheetByName(H.APLIC);
  var n = Math.max(sh.getMaxRows(), 2000);
  if (sh.getMaxRows() < n) sh.insertRowsAfter(sh.getMaxRows(), n - sh.getMaxRows());
  var rng = sh.getRange(2, 1, n - 1, 11);
  var reglas = sh.getConditionalFormatRules().filter(function (r) {
    var f = r.getBooleanCondition() && r.getBooleanCondition().getCriteriaValues()[0];
    return !(typeof f === 'string' && /\$B2=/.test(f));
  });
  function regla(est, fondo, letra) {
    var b = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$B2="' + est + '"').setBackground(fondo).setRanges([rng]);
    if (letra) b.setFontColor(letra).setBold(true);
    return b.build();
  }
  reglas.push(regla('Urgente', '#ff0000', '#ffffff'), regla('Enviada', '#ffff00'), regla('Aplicada', '#d7e4bd'));
  sh.setConditionalFormatRules(reglas);
  sh.getRange(2, AC.estado, n - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['Urgente', 'Enviada', 'Aplicada'], true).setAllowInvalid(true).build());
  sh.getRange(2, AC.prior, n - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['1', '2', '3'], true).setAllowInvalid(true).build());
  sh.hideColumns(AC.id);
}

// ---------- Web: lectura ----------------------------------------------------------
function doGet(e) {
  try {
    clave_(e.parameter.k);
    return json_(foto_());
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function foto_() {
  var ss = SpreadsheetApp.getActive();
  asegurarIds_();
  var lot = leerLotes_();
  var notas = {};
  lot.lotes.forEach(function (l) { notas[l.hoja] = ultimasNotas_(l.hoja, CFG.NOTAS_POR_LOTE); });

  var a = ss.getSheetByName(H.APLIC);
  var av = a.getRange(1, 1, Math.max(a.getLastRow(), 1), APLIC_HEAD.length).getValues();
  var aplic = [];
  for (var i = 1; i < av.length; i++) {
    var r = av[i];
    if (!r[AC.id - 1]) { if (aplic.length && aplic[aplic.length - 1].sep !== true) aplic.push({ sep: true }); continue; }
    aplic.push({
      id: String(r[AC.id - 1]), prior: s_(r[AC.prior - 1]), estado: s_(r[AC.estado - 1]), ord: s_(r[AC.ord - 1]),
      lote: s_(r[AC.lote - 1]), has: s_(r[AC.has - 1]), aplicar: s_(r[AC.aplicar - 1]), fecha: s_(r[AC.fecha - 1]),
      contrat: s_(r[AC.contrat - 1]), obs: s_(r[AC.obs - 1]), incorp: s_(r[AC.incorp - 1]), receta: s_(r[AC.receta - 1])
    });
  }

  var rec = [];
  var rs = ss.getSheetByName(H.REC);
  if (rs && rs.getLastRow() > 1) rs.getRange(2, 1, rs.getLastRow() - 1, 5).getValues().forEach(function (r) {
    if (r[0] || r[1]) rec.push({ lotes: s_(r[0]), productos: s_(r[1]), estado: s_(r[2]), id: s_(r[4]) });
  });

  var ord = [];
  var os = ss.getSheetByName(H.ORD);
  if (os && os.getLastRow() > 1) os.getRange(2, 1, Math.min(os.getLastRow() - 1, 300), 10).getValues().forEach(function (r) {
    if (r[0]) ord.push({ n: s_(r[0]), fecha: s_(r[1]), labor: s_(r[2]), lotes: s_(r[3]), productos: s_(r[4]), obs: s_(r[5]), archivo: s_(r[6]), link: s_(r[7]), origen: s_(r[8]) });
  });

  var moto = [];
  var ms = ss.getSheetByName(H.MOTO);
  if (ms && ms.getLastRow() > 1) {
    var n = Math.min(ms.getLastRow() - 1, 20);
    ms.getRange(ms.getLastRow() - n + 1, 1, n, 3).getValues().reverse().forEach(function (r) {
      moto.push({ f: s_(r[0]), texto: s_(r[1]), repartido: s_(r[2]) });
    });
  }

  var hojasNotas = ss.getSheets().filter(function (sh) { return sh.getName().indexOf(CFG.PREFIJO_NOTAS) === 0; })
    .map(function (sh) {
      var nom = sh.getName().slice(CFG.PREFIJO_NOTAS.length);
      var lr = sh.getLastRow(), k = Math.min(Math.max(lr - 1, 0), 30);
      var ult = k ? sh.getRange(lr - k + 1, 1, k, 2).getValues().map(function (r, i) { return { r: lr - k + 1 + i, f: s_(r[0]), texto: s_(r[1]) }; }).reverse() : [];
      return { nombre: nom, notas: ult };
    });

  return { ok: true, v: 3, hojas: ss.getSheets().map(function (x) { return x.getName(); }), ts: new Date().toISOString(), lotes: lot.lotes, grupos: lot.grupos, notas: notas, aplic: aplic,
    recetas: rec, ordenes: ord, moto: moto, hojasNotas: hojasNotas, freat: leerFreat_() };
}

// ---------- Freatímetros (hoja "freat": un pozo por renglón, una fecha por columna) ----------
var FREAT = 'freat';
function colsFechaFreat_(sh) {
  var lc = sh.getLastColumn();
  var h = sh.getRange(1, 1, 1, lc).getValues()[0];
  var cols = [];
  for (var j = 4; j < lc; j++) if (h[j] instanceof Date) cols.push(j + 1);
  return { h: h, cols: cols };
}
function leerFreat_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(FREAT);
  if (!sh || sh.getLastRow() < 2) return null;
  var info = colsFechaFreat_(sh), ult = info.cols.slice(-3);
  var lr = sh.getLastRow(), lc = sh.getLastColumn();
  var v = sh.getRange(1, 1, lr, lc).getValues();
  var pozos = [];
  for (var i = 1; i < v.length; i++) {
    if (v[i][0] === '' || v[i][0] === null) continue;
    pozos.push({ r: i + 1, nombre: s_(v[i][0]), alt: s_(v[i][1]), med: s_(v[i][3]),
      ult: ult.map(function (cn) { var x = v[i][cn - 1]; return typeof x === 'number' ? Math.round(x * 10) / 10 : s_(x); }) });
  }
  return { fechas: ult.map(function (cn) { return s_(info.h[cn - 1]); }), pozos: pozos };
}
function cargarFreat_(f, valores) {
  // f: 'AAAA-MM-DD'; valores: {fila: valor} (número o cuenta tipo 200-50-38)
  var sh = SpreadsheetApp.getActive().getSheetByName(FREAT);
  if (!sh) throw new Error('No existe la hoja freat');
  var info = colsFechaFreat_(sh), d = fecha_(f), clave = s_(d), col = 0;
  info.cols.forEach(function (cn) { if (s_(info.h[cn - 1]) === clave) col = cn; });
  if (!col) {
    var ultima = info.cols.length ? info.cols[info.cols.length - 1] : Math.max(sh.getLastColumn(), 4);
    sh.insertColumnAfter(ultima);
    col = ultima + 1;
    sh.getRange(1, col).setValue(d).setNumberFormat('dd/mm/yy');
    // la columna de diferencia (=+nueva-anterior) que estaba después de la última fecha pasa a comparar las dos últimas
    var lr = sh.getLastRow(), fs = sh.getRange(1, col + 1, lr, 1).getFormulas();
    var L = function (n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    for (var i = 1; i < lr; i++) if (/^=\+?[A-Z]+\d+-[A-Z]+\d+$/.test(fs[i][0])) sh.getRange(i + 1, col + 1).setFormula('=+' + L(col) + (i + 1) + '-' + L(ultima) + (i + 1));
  }
  var n = 0;
  Object.keys(valores || {}).forEach(function (r) {
    var x = String(valores[r]).trim().replace(',', '.');
    if (x === '') return;
    var cel = sh.getRange(Number(r), col);
    if (/^-?\d+(\.\d+)?$/.test(x)) cel.setValue(Number(x));
    else if (/^[\d.+\-*\/() ]+$/.test(x)) cel.setFormula('=' + x);
    else cel.setValue(valores[r]);
    n++;
  });
  return 'freat ' + clave + ': ' + n + ' pozos';
}

function leerLotes_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(H.LOTES);
  var v = sh.getDataRange().getValues();
  var lotes = [], grupos = [], modo = 'lotes';
  for (var i = 1; i < v.length; i++) {
    var r = v[i];
    if (String(r[0]).trim() === 'Grupo') { modo = 'grupos'; continue; }
    if (!r[0]) continue;
    if (modo === 'lotes') lotes.push({ hoja: String(r[0]), has: s_(r[1]), cultivo: s_(r[2]), genetica: s_(r[3]), orden: s_(r[4]), alias: s_(r[5]) });
    else grupos.push({ nombre: String(r[0]), hojas: String(r[1]).split('+').map(function (x) { return x.trim(); }).filter(String), alias: s_(r[5]) });
  }
  return { lotes: lotes, grupos: grupos };
}

function ultimasNotas_(nombre, n) {
  var sh = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!sh) return [];
  var lr = sh.getLastRow();
  if (lr < 2) return [];
  var k = Math.min(lr - 1, n * 3);
  var v = sh.getRange(lr - k + 1, 1, k, 3).getValues();
  var out = [];
  for (var i = v.length - 1; i >= 0 && out.length < n; i--) {
    if (v[i][0] === '' && v[i][1] === '' && v[i][2] === '') continue;
    out.push({ r: lr - k + 1 + i, f: s_(v[i][0]), ac: s_(v[i][1]), obs: s_(v[i][2]) });
  }
  return out;
}

// ---------- Web: escritura --------------------------------------------------------
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse(e.postData.contents);
    clave_(body.k);
    lock.waitLock(25000);
    var hechos = yaHechos_();
    var ok = [], errores = [];
    (body.ops || []).forEach(function (op) {
      if (hechos[op.id]) { ok.push(op.id); return; }
      try {
        var det = aplicarOp_(op);
        registrar_(op, det);
        hechos[op.id] = true;
        ok.push(op.id);
      } catch (err) {
        errores.push({ id: op.id, error: String(err.message || err) });
      }
    });
    SpreadsheetApp.flush();
    var resp = { ok: true, hechos: ok, errores: errores };
    if (body.foto) resp.foto = foto_();
    if (body.leer) resp.datos = leerGenerico_(body.leer);
    return json_(resp);
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function aplicarOp_(op) {
  var ss = SpreadsheetApp.getActive();
  switch (op.t) {
    case 'nota': {
      notaLote_(op.hoja, op.f, op.ac, op.obs);
      return op.hoja + ': ' + (op.obs || '').slice(0, 60);
    }
    case 'moto': {
      var ms = ss.getSheetByName(H.MOTO);
      var a = [];
      (op.partes || []).forEach(function (p) {
        (p.hojas || []).forEach(function (h) { notaLote_(h, op.f, p.ac || '', p.obs + ' (moto)'); a.push(h); });
      });
      ms.appendRow([fecha_(op.f), op.texto, a.filter(function (x, i) { return a.indexOf(x) === i; }).join(', '), new Date(), op.id]);
      ms.getRange(ms.getLastRow(), 1).setNumberFormat('dd/mm/yy');
      ms.getRange(ms.getLastRow(), 4).setNumberFormat('dd/mm/yy hh:mm');
      return a.join(', ');
    }
    case 'aplic_set': {
      var sh = ss.getSheetByName(H.APLIC);
      var fila = filaPorId_(sh, op.rid);
      if (!fila) throw new Error('No encontré la fila de Aplic (¿la borraron?)');
      ponerCampos_(sh, fila, op.campos);
      return 'fila ' + fila + ' ' + JSON.stringify(op.campos).slice(0, 80);
    }
    case 'aplic_nueva': {
      var sh2 = ss.getSheetByName(H.APLIC);
      var lr = ultimaFilaConDatos_(sh2);
      var fila2 = lr + 1;
      if (fila2 > sh2.getMaxRows()) sh2.insertRowsAfter(sh2.getMaxRows(), 50);
      sh2.getRange(fila2, AC.id).setValue(op.rid);
      ponerCampos_(sh2, fila2, op.campos);
      return 'nueva fila ' + fila2;
    }
    case 'aplic_borrar': {
      var shx = ss.getSheetByName(H.APLIC);
      var fx = filaPorId_(shx, op.rid);
      if (!fx) return 'ya no estaba';
      shx.deleteRow(fx);
      return 'Aplic fila ' + fx + ' borrada';
    }
    case 'aplic_mover': {
      // op: {rid, ref, pos:'antes'|'despues', campos?}
      var shm = ss.getSheetByName(H.APLIC);
      var fm2 = filaPorId_(shm, op.rid);
      if (!fm2) throw new Error('No encontré la fila de Aplic (¿la borraron?)');
      if (op.campos) ponerCampos_(shm, fm2, op.campos);
      var fr = filaPorId_(shm, op.ref);
      if (!fr || fr === fm2) return 'sin mover';
      var dest = op.pos === 'antes' ? fr : fr + 1;
      if (dest === fm2 || dest === fm2 + 1) return 'sin mover';
      shm.moveRows(shm.getRange(fm2, 1, 1, shm.getMaxColumns()), dest);
      return 'Aplic fila ' + fm2 + ' → ' + dest;
    }
    case 'receta_set': {
      var rs = ss.getSheetByName(H.REC);
      var v = rs.getRange(2, 5, Math.max(rs.getLastRow() - 1, 1), 1).getValues();
      for (var i = 0; i < v.length; i++) if (String(v[i][0]) === op.rid) { rs.getRange(i + 2, 3).setValue(op.estado); return 'receta ' + op.estado; }
      throw new Error('Receta no encontrada');
    }
    case 'hoja_nueva': {
      var nom = CFG.PREFIJO_NOTAS + String(op.nombre).replace(/[\[\]\*\?\/\\:]/g, ' ').trim().slice(0, 80);
      hoja_(nom, ['Fecha', 'Nota', 'Cargado']);
      return nom;
    }
    case 'nota_borrar': {
      // op: {hoja, r, celdas:[f, ac, obs]} (o [f, texto] en hojas de notas)
      var shb = ss.getSheetByName(op.hoja);
      if (!shb) throw new Error('No existe la hoja "' + op.hoja + '"');
      var fb = buscarNota_(shb, op.r, op.celdas);
      if (!fb) return 'ya no estaba';
      shb.deleteRow(fb);
      return op.hoja + ' fila ' + fb + ' borrada';
    }
    case 'nota_mover': {
      // op: {hoja, r, celdas:[f, ac, obs], destino}
      var sho = ss.getSheetByName(op.hoja), shd = ss.getSheetByName(op.destino);
      if (!sho) throw new Error('No existe la hoja "' + op.hoja + '"');
      if (!shd) throw new Error('No existe la hoja "' + op.destino + '"');
      var fm = buscarNota_(sho, op.r, op.celdas);
      if (!fm) return 'ya no estaba';
      var vals = sho.getRange(fm, 1, 1, 3).getValues()[0];
      var fd = ultimaFilaConDatos_(shd, 3) + 1;
      if (fd > shd.getMaxRows()) shd.insertRowsAfter(shd.getMaxRows(), 20);
      shd.getRange(fd, 1, 1, 3).setValues([vals]);
      if (vals[0] instanceof Date) shd.getRange(fd, 1).setNumberFormat('dd/mm/yy');
      sho.deleteRow(fm);
      return op.hoja + ' fila ' + fm + ' → ' + op.destino;
    }
    // ----- operaciones genéricas: la app puede hacer cambios nuevos sin tocar este script -----
    case 'g_agregar': {            // {hoja, valores:[...], encabezado?:[...]} agrega un renglón al final
      var sga = op.encabezado ? hoja_(op.hoja, op.encabezado) : ss.getSheetByName(op.hoja);
      if (!sga) throw new Error('No existe la hoja "' + op.hoja + '"');
      var fa = ultimaFilaConDatos_(sga, Math.max(op.valores.length, 1)) + 1;
      if (fa > sga.getMaxRows()) sga.insertRowsAfter(sga.getMaxRows(), 20);
      escribir_(sga, fa, 1, op.valores);
      return op.hoja + ' fila ' + fa;
    }
    case 'g_poner': {              // {hoja, r, celdas?:[control], col, valores:[...]} cambia celdas de un renglón
      var sgp = ss.getSheetByName(op.hoja);
      if (!sgp) throw new Error('No existe la hoja "' + op.hoja + '"');
      var fp = op.celdas ? buscarNota_(sgp, op.r, op.celdas) : op.r;
      if (!fp) throw new Error('No encontré el renglón (¿lo cambiaron en la planilla?)');
      escribir_(sgp, fp, op.col || 1, op.valores);
      return op.hoja + ' fila ' + fp;
    }
    case 'g_borrar': {             // {hoja, r, celdas:[control]}
      var sgb = ss.getSheetByName(op.hoja);
      if (!sgb) throw new Error('No existe la hoja "' + op.hoja + '"');
      var fgb = buscarNota_(sgb, op.r, op.celdas);
      if (!fgb) return 'ya no estaba';
      sgb.deleteRow(fgb);
      return op.hoja + ' fila ' + fgb + ' borrada';
    }
    case 'freat': {
      return cargarFreat_(op.f, op.valores);
    }
    case 'g_hoja': {               // {hoja, encabezado:[...]}
      hoja_(op.hoja, op.encabezado || []);
      return op.hoja;
    }
    case 'nota_libre': {
      var nom2 = CFG.PREFIJO_NOTAS + op.hoja;
      var sh3 = hoja_(nom2, ['Fecha', 'Nota', 'Cargado']);
      sh3.appendRow([fecha_(op.f), op.texto, new Date()]);
      sh3.getRange(sh3.getLastRow(), 1).setNumberFormat('dd/mm/yy');
      sh3.getRange(sh3.getLastRow(), 3).setNumberFormat('dd/mm/yy hh:mm');
      sh3.getRange(sh3.getLastRow(), 2).setWrap(true);
      return nom2;
    }
  }
  throw new Error('Tipo de carga desconocido: ' + op.t);
}

function notaLote_(hoja, f, ac, obs) {
  var sh = SpreadsheetApp.getActive().getSheetByName(hoja);
  if (!sh) throw new Error('No existe la hoja del lote "' + hoja + '"');
  var fila = ultimaFilaConDatos_(sh, 3) + 1;
  if (fila > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 20);
  sh.getRange(fila, 1, 1, 3).setValues([[fecha_(f), ac || '', obs || '']]);
  sh.getRange(fila, 1).setNumberFormat('dd/mm/yy');
}

function ponerCampos_(sh, fila, c) {
  Object.keys(c || {}).forEach(function (k) {
    if (!AC[k] || k === 'id' || k === 'mod') return;
    var val = c[k];
    if ((k === 'fecha' || k === 'aplicar' || k === 'incorp') && /^\d{4}-\d{2}-\d{2}$/.test(val)) { sh.getRange(fila, AC[k]).setValue(fecha_(val)).setNumberFormat('dd/mm/yy'); return; }
    if (k === 'prior' && /^[123]$/.test(String(val))) val = Number(val);
    if ((k === 'has' || k === 'ord') && /^\d+([.,]\d+)?$/.test(String(val))) val = Number(String(val).replace(',', '.'));
    sh.getRange(fila, AC[k]).setValue(val === undefined ? '' : val);
  });
  sh.getRange(fila, AC.mod).setValue(new Date()).setNumberFormat('dd/mm/yy hh:mm');
}

// ---------- Órdenes (Drive + Gmail) ---------------------------------------------------
function actualizarOrdenes() {
  var sh = SpreadsheetApp.getActive().getSheetByName(H.ORD);
  var v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues() : [];
  var porNum = {};
  v.forEach(function (r, i) { if (r[0]) porNum[String(r[0])] = i; });
  var nuevas = [];
  function agregar(num, nombre, link, origen, subida) {
    var m = nombre.match(/OT[_ ]?\d+[_ ]?(.*?)\.pdf$/i);
    var partes = (m ? m[1] : '').split('_');
    if (porNum[num] !== undefined) {
      var r = v[porNum[num]];
      if (!r[7] && link) { sh.getRange(porNum[num] + 2, 7, 1, 4).setValues([[nombre, link, origen, subida]]); }
      return;
    }
    porNum[num] = -1;
    nuevas.push([Number(num), '', '', partes[0] || '', partes.slice(1).join(' '), '', nombre, link, origen, subida]);
  }
  if (CFG.CARPETA_ORDENES) {
    var it = DriveApp.getFolderById(CFG.CARPETA_ORDENES).getFiles();
    while (it.hasNext()) {
      var f = it.next(), m = f.getName().match(/^OT[_ ]?(\d{3,5})/i);
      if (m) agregar(m[1], f.getName(), f.getUrl(), 'Drive', f.getDateCreated());
    }
  }
  if (CFG.GMAIL_BUSQUEDA) {
    GmailApp.search(CFG.GMAIL_BUSQUEDA, 0, 100).forEach(function (th) {
      th.getMessages().forEach(function (msg) {
        msg.getAttachments().forEach(function (at) {
          var m2 = at.getName().match(/OT[_ ]?(\d{3,5})/i);
          if (m2) agregar(m2[1], at.getName(), th.getPermalink(), 'Gmail', msg.getDate());
        });
      });
    });
  }
  if (nuevas.length) {
    sh.getRange(sh.getLastRow() + 1, 1, nuevas.length, 10).setValues(nuevas);
    sh.getRange(2, 10, sh.getLastRow() - 1, 1).setNumberFormat('dd/mm/yy');
  }
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, 10).sort({ column: 1, ascending: false });
  return nuevas.length;
}

// ---------- Utilidades -------------------------------------------------------------
function clave_(k) {
  var c = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!c || k !== c) throw new Error('Clave incorrecta');
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function hoja_(nombre, head) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(nombre);
  if (!sh) {
    sh = ss.insertSheet(nombre);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#f2f2f2');
    sh.setFrozenRows(1);
  }
  return sh;
}
function yaHechos_() {
  var sh = hoja_(H.SYNC, ['ID op', 'Recibido', 'Tipo', 'Detalle']);
  var o = {};
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { o[r[0]] = true; });
  return o;
}
function registrar_(op, det) {
  SpreadsheetApp.getActive().getSheetByName(H.SYNC).appendRow([op.id, new Date(), op.t, String(det || '').slice(0, 200)]);
}
// valores: texto, número, o {d:'AAAA-MM-DD'} para fecha
function escribir_(sh, fila, col, valores) {
  var v = valores.map(function (x) { return x && typeof x === 'object' && x.d ? fecha_(x.d) : (x === null || x === undefined ? '' : x); });
  sh.getRange(fila, col, 1, v.length).setValues([v]);
  valores.forEach(function (x, j) { if (x && typeof x === 'object' && x.d) sh.getRange(fila, col + j).setNumberFormat('dd/mm/yy'); });
}
// lectura genérica: [{hoja, desde?, hasta?, cols?, ultimas?}] -> {hoja: [[...],...]} con número de fila adelante
function leerGenerico_(pedidos) {
  var ss = SpreadsheetApp.getActive(), out = {};
  (pedidos || []).forEach(function (q) {
    var sh = ss.getSheetByName(q.hoja);
    if (!sh) { out[q.hoja] = null; return; }
    var lr = sh.getLastRow(), cols = Math.min(q.cols || sh.getLastColumn() || 1, 120);
    var desde = q.ultimas ? Math.max(2, lr - q.ultimas + 1) : (q.desde || 1);
    var hasta = Math.min(q.hasta || lr, lr);
    if (hasta < desde) { out[q.hoja] = []; return; }
    out[q.hoja] = sh.getRange(desde, 1, hasta - desde + 1, cols).getValues().map(function (r, i) { return [desde + i].concat(r.map(s_)); });
  });
  return out;
}
function buscarNota_(sh, r, celdas) {
  var n = celdas.length;
  function igual(fila) { return fila.every(function (x, j) { return s_(x) === String(celdas[j]); }); }
  var lr = sh.getLastRow();
  if (r && r <= lr && igual(sh.getRange(r, 1, 1, n).getValues()[0])) return r;
  if (lr < 2) return 0;
  var v = sh.getRange(1, 1, lr, n).getValues();
  for (var i = v.length - 1; i >= 1; i--) if (igual(v[i])) return i + 1;
  return 0;
}
function filaPorId_(sh, id) {
  var v = sh.getRange(1, AC.id, sh.getLastRow(), 1).getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][0]) === String(id)) return i + 1;
  return 0;
}
function ultimaFilaConDatos_(sh, ncol) {
  var lr = sh.getLastRow();
  if (lr < 1) return 1;
  var v = sh.getRange(1, 1, lr, ncol || 11).getValues();
  for (var i = v.length - 1; i >= 0; i--) if (v[i].some(function (x) { return x !== '' && x !== null; })) return i + 1;
  return 1;
}
function asegurarIds_() {
  // filas cargadas a mano en la planilla: les pongo ID para que la app las pueda editar
  var sh = SpreadsheetApp.getActive().getSheetByName(H.APLIC);
  var lr = sh.getLastRow();
  if (lr < 2) return;
  var v = sh.getRange(2, 1, lr - 1, AC.id).getValues();
  var cambios = false;
  var ids = v.map(function (r) {
    var tiene = r.slice(0, 11).some(function (x) { return x !== '' && x !== null; });
    if (tiene && !r[AC.id - 1]) { cambios = true; return ['a' + Utilities.getUuid().slice(0, 7)]; }
    return [r[AC.id - 1]];
  });
  if (cambios) sh.getRange(2, AC.id, ids.length, 1).setValues(ids);
}
function fecha_(f) {
  if (f instanceof Date) return f;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f || '');
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return f || new Date();
}
function s_(x) {
  if (x === null || x === undefined) return '';
  if (x instanceof Date) return Utilities.formatDate(x, Session.getScriptTimeZone(), 'dd/MM/yy');
  return String(x);
}
