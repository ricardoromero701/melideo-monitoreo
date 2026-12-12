/* Melideo · Monitoreo — app offline que sincroniza con la planilla de Google. */
(function () {
  'use strict';
  var VERSION = '1.7';
  var PREF = 'Nota - ';
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };

  // ---------- almacenamiento local ----------
  function leer(k, def) { try { var v = localStorage.getItem('mm_' + k); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  function guardar(k, v) { localStorage.setItem('mm_' + k, JSON.stringify(v)); }

  var cfg = leer('cfg', null);           // {u: url del script, k: clave}
  var foto = leer('foto', null);         // última foto de la planilla
  var cola = leer('cola', []);           // cargas sin subir
  var fallidas = leer('fallidas', []);   // cargas que la planilla rechazó
  var ultimaSync = leer('ultimaSync', null);
  var matchers = [];
  var st = { tab: 'lotes', pila: [], filtroAplic: 'pend', buscar: '' };

  // config por link: ...#u=<url>&k=<clave>  (o ?c=<base64>, que queda en la dirección para el ícono del celular)
  function leerLink(txt) {
    var p = {};
    var t = String(txt || '');
    var h = t.indexOf('#') >= 0 ? t.slice(t.indexOf('#') + 1) : '';
    h.split('&').forEach(function (x) { var i = x.indexOf('='); if (i > 0) p[x.slice(0, i)] = decodeURIComponent(x.slice(i + 1)); });
    if (p.u && p.k) return { u: p.u, k: p.k };
    var m = /[?&]c=([^&#]+)/.exec(t);
    if (m) { try { var o = JSON.parse(atob(decodeURIComponent(m[1]))); if (o.u && o.k) return o; } catch (e) {} }
    return null;
  }
  (function () {
    var c = leerLink(location.href);
    if (c) { cfg = c; guardar('cfg', cfg); }
    if (cfg) history.replaceState(null, '', location.pathname + '?c=' + encodeURIComponent(btoa(JSON.stringify(cfg))));
  })();

  function hoyISO() { var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
  function isoACorta(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? m[3] + '/' + m[2] + '/' + m[1].slice(2) : (iso || ''); }
  function cortaAISO(s) {
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(String(s || '').trim());
    if (!m) return '';
    var y = m[3].length === 2 ? '20' + m[3] : m[3];
    return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  }
  var HABLAR = 'Para hablar';
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(t) { var d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600); }

  // ---------- foto local + cargas pendientes ----------
  function base() {
    return foto || { lotes: [], grupos: [], notas: {}, aplic: [], recetas: [], ordenes: [], moto: [], hojasNotas: [] };
  }
  // aplica una carga a la foto (para verla al instante, antes de subirla)
  function aplicarLocal(f, op) {
    f.notas = f.notas || {};
    function nota(h, n) { (f.notas[h] = f.notas[h] || []).unshift(n); }
    if (op.t === 'nota') nota(op.hoja, { f: isoACorta(op.f), ac: op.ac, obs: op.obs, pend: true });
    else if (op.t === 'moto') {
      op.partes.forEach(function (p) { p.hojas.forEach(function (h) { nota(h, { f: isoACorta(op.f), ac: p.ac, obs: p.obs + ' (moto)', pend: true }); }); });
      (f.moto = f.moto || []).unshift({ f: isoACorta(op.f), texto: op.texto, repartido: '', pend: true });
    } else if (op.t === 'aplic_set') {
      f.aplic.forEach(function (a) { if (a.id === op.rid) { Object.keys(op.campos).forEach(function (k) { a[k] = (k === 'fecha' || k === 'aplicar') ? isoACorta(op.campos[k]) : op.campos[k]; }); a.pend = true; } });
    } else if (op.t === 'aplic_nueva') {
      var a = { id: op.rid, pend: true };
      Object.keys(op.campos).forEach(function (k) { a[k] = (k === 'fecha' || k === 'aplicar') ? isoACorta(op.campos[k]) : op.campos[k]; });
      f.aplic.push(a);
    } else if (op.hoja === HABLAR && /^g_/.test(op.t)) {
      f.hablar = f.hablar || [];
      if (op.t === 'g_agregar') f.hablar.push({ con: op.valores[0], tema: op.valores[1], hecho: false, f: '', pend: true, oid: op.id });
      else {
        var hx = f.hablar.filter(function (x) { return op.r ? x.r === op.r : x.oid === op.oid; })[0];
        if (hx && op.t === 'g_poner') { hx.hecho = !!op.valores[0]; hx.pend = true; }
        if (hx && op.t === 'g_borrar') f.hablar.splice(f.hablar.indexOf(hx), 1);
      }
    } else if (op.t === 'freat') {
      f.freatPend = f.freatPend || {};
      Object.keys(op.valores).forEach(function (r) { f.freatPend[r] = { v: op.valores[r], f: isoACorta(op.f) }; });
    } else if (op.t === 'aplic_borrar') {
      f.aplic = f.aplic.filter(function (x) { return x.id !== op.rid; });
    } else if (op.t === 'aplic_mover') {
      var im = -1;
      f.aplic.forEach(function (x, k) { if (x.id === op.rid) im = k; });
      if (im >= 0) {
        var am = f.aplic.splice(im, 1)[0];
        if (op.campos) Object.keys(op.campos).forEach(function (k) { am[k] = op.campos[k]; });
        am.pend = true;
        var ir = -1;
        f.aplic.forEach(function (x, k) { if (x.id === op.ref) ir = k; });
        if (ir < 0) f.aplic.splice(im, 0, am); else f.aplic.splice(op.pos === 'antes' ? ir : ir + 1, 0, am);
      }
    } else if (op.t === 'receta_set') {
      f.recetas.forEach(function (r) { if (r.id === op.rid) { r.estado = op.estado; r.pend = true; } });
    } else if (op.t === 'hoja_nueva') {
      if (!f.hojasNotas.some(function (h) { return h.nombre === op.nombre; })) f.hojasNotas.push({ nombre: op.nombre, notas: [], pend: true });
    } else if (op.t === 'nota_borrar' || op.t === 'nota_mover') {
      var esLibre = op.hoja.indexOf(PREF) === 0;
      var lista = esLibre ? ((f.hojasNotas.filter(function (x) { return x.nombre === op.hoja.slice(PREF.length); })[0] || {}).notas || []) : (f.notas[op.hoja] || []);
      for (var i = 0; i < lista.length; i++) if (!lista[i].pend && lista[i].r === op.r) { var quitada = lista.splice(i, 1)[0]; break; }
      if (op.t === 'nota_mover' && quitada) nota(op.destino, { f: quitada.f, ac: quitada.ac, obs: quitada.obs, pend: true });
    } else if (op.t === 'nota_libre') {
      var h = f.hojasNotas.filter(function (x) { return x.nombre === op.hoja; })[0];
      if (!h) { h = { nombre: op.hoja, notas: [] }; f.hojasNotas.push(h); }
      h.notas.unshift({ f: isoACorta(op.f), texto: op.texto, pend: true });
    }
  }
  function vista() {
    var f = JSON.parse(JSON.stringify(base()));
    cola.forEach(function (op) { try { aplicarLocal(f, op); } catch (e) {} });
    return f;
  }
  function encolar(op) {
    op.id = op.id || uid();
    op.creado = new Date().toISOString();
    cola.push(op);
    guardar('cola', cola);
    pintarEstado();
    sincronizar();
  }
  function rearmarMatchers() {
    var f = base();
    matchers = window.Repartidor.armar(f.lotes, f.grupos);
  }

  // ---------- sincronización ----------
  var sincronizando = false, errorSync = '';
  function sincronizar(forzar) {
    if (!cfg || sincronizando) return Promise.resolve();
    if (!navigator.onLine && !forzar) { pintarEstado(); return Promise.resolve(); }
    sincronizando = true; errorSync = ''; pintarEstado();
    var enviar = cola.slice(0, 40);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 45000);
    return fetch(cfg.u, {
      method: 'POST', redirect: 'follow', signal: ctrl ? ctrl.signal : undefined,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ k: cfg.k, ops: enviar, foto: true, v: VERSION, leer: [{ hoja: HABLAR, cols: 4 }] })
    }).then(function (r) { return r.text(); }).then(function (txt) {
      var res;
      try { res = JSON.parse(txt); } catch (e) { throw new Error(/accounts\.google|Iniciar sesi|Sign in/i.test(txt) ? 'La planilla pide iniciar sesión: en Implementar, el acceso tiene que ser "Cualquier usuario"' : 'Respuesta rara de la planilla'); }
      if (!res.ok) throw new Error(res.error || 'Error de la planilla');
      var hechos = {};
      (res.hechos || []).forEach(function (id) { hechos[id] = 1; });
      (res.errores || []).forEach(function (e) {
        var op = cola.filter(function (o) { return o.id === e.id; })[0];
        if (op) { op.error = e.error; fallidas.push(op); hechos[e.id] = 1; }
      });
      cola = cola.filter(function (o) { return !hechos[o.id]; });
      guardar('cola', cola); guardar('fallidas', fallidas);
      if (res.foto) {
        foto = res.foto;
        var hb = res.datos && res.datos[HABLAR];
        foto.hablar = (hb || []).filter(function (r) { return r[0] > 1 && (r[1] || r[2]); }).map(function (r) { return { r: r[0], con: r[1], tema: r[2], hecho: !!r[3], f: r[4] }; });
        guardar('foto', foto); rearmarMatchers();
      }
      ultimaSync = new Date().toISOString(); guardar('ultimaSync', ultimaSync);
      if ((res.errores || []).length) toast('Hay ' + res.errores.length + ' carga(s) con problema: ver ⚙︎');
    }).catch(function (e) {
      errorSync = navigator.onLine ? (e.name === 'AbortError' ? 'Tardó demasiado' : (/Failed to fetch|Load failed|NetworkError/i.test(e.message) ? 'No pude conectar con la planilla (¿acceso \"Cualquier usuario\"?)' : (e.message || 'Sin conexión'))) : 'Sin señal';
    }).then(function () {
      clearTimeout(timer);
      sincronizando = false;
      pintarEstado();
      if (!errorSync && cola.length) return sincronizar();
      render(true);
    });
  }
  function pintarEstado() {
    var e = $('#estado');
    e.className = '';
    if (!cfg) { e.textContent = 'sin configurar'; e.className = 'err'; return; }
    if (sincronizando) { e.textContent = cola.length ? 'subiendo ' + cola.length + '…' : 'actualizando…'; return; }
    if (cola.length) { e.textContent = cola.length + ' sin subir'; e.className = navigator.onLine ? 'pend' : 'off'; return; }
    if (!navigator.onLine) { e.textContent = 'sin señal ✓'; e.className = 'off'; return; }
    if (errorSync) { e.textContent = '⚠︎ ' + errorSync; e.className = 'err'; return; }
    e.textContent = '✓ al día';
  }
  window.addEventListener('online', function () { sincronizar(); });
  window.addEventListener('offline', pintarEstado);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) sincronizar(); });
  setInterval(function () { if (cola.length) sincronizar(); }, 60000);
  $('#estado').addEventListener('click', function () { sincronizar(true); });

  // ---------- navegación ----------
  $$('nav button').forEach(function (b) {
    b.addEventListener('click', function () { st.tab = b.dataset.tab; st.pila = []; st.buscar = ''; render(); window.scrollTo(0, 0); });
  });
  $('#ajustes').addEventListener('click', function () { ir({ v: 'ajustes' }); });
  $('#atras').addEventListener('click', function () { history.back(); });
  window.addEventListener('popstate', function () { if (st.pila.length) { st.pila.pop(); render(); } });
  function ir(p) { st.pila.push(p); history.pushState({}, ''); render(); window.scrollTo(0, 0); }
  function volver() { if (st.pila.length) history.back(); }

  var formAbierto = false;
  function render(desdeSync) {
    // si llega una sincronización mientras se escribe, no borrar lo que se está escribiendo
    if (desdeSync && formAbierto) { pintarEstado(); return; }
    $$('nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === st.tab); });
    var top = st.pila[st.pila.length - 1];
    $('#atras').hidden = !top;
    var f = vista();
    var v = $('#vista');
    formAbierto = false;
    if (!cfg && (!top || top.v !== 'ajustes')) { st.pila = [{ v: 'ajustes' }]; top = st.pila[0]; }
    if (top) {
      if (top.v === 'lote') return vLote(v, f, top.hoja);
      if (top.v === 'ajustes') return vAjustes(v, f);
      if (top.v === 'hojaNotas') return vHojaNotas(v, f, top.nombre);
      if (top.v === 'freat') return vFreat(v, f);
    }
    ({ lotes: vLotes, aplic: vAplic, moto: vMoto, notas: vNotas, ordenes: vOrdenes })[st.tab](v, f);
  }
  function titulo(t) { $('#titulo').textContent = t; }

  // ---------- Lotes ----------
  function aplicDeLote(f, hoja) {
    return f.aplic.filter(function (a) { return !a.sep && window.Repartidor.lotesDe(a.lote, matchers).indexOf(hoja) >= 0; });
  }
  function vLotes(v, f) {
    titulo('Melideo · Lotes');
    var urg = {};
    f.aplic.forEach(function (a) {
      if (a.sep || (a.estado !== 'Urgente' && !(a.prior && a.estado !== 'Aplicada'))) return;
      window.Repartidor.lotesDe(a.lote, matchers).forEach(function (h) { urg[h] = (urg[h] || 0) + 1; });
    });
    var q = st.buscar.toLowerCase();
    var ls = f.lotes.filter(function (l) { return !q || (l.hoja + ' ' + l.alias + ' ' + l.cultivo).toLowerCase().indexOf(q) >= 0; });
    v.innerHTML = '<div class="fila"><input id="q" placeholder="Buscar lote…" value="' + esc(st.buscar) + '">' +
      '<button class="btn" id="varios" style="flex:0 0 auto">+ Nota a varios</button></div>' +
      '<button class="btn sec full" id="freat" style="margin-top:8px">💧 Cargar freatímetros</button>' +
      '<div class="grid" style="margin-top:10px">' + ls.map(function (l) {
        var n = (f.notas[l.hoja] || [])[0];
        return '<div class="card tap lote" data-h="' + esc(l.hoja) + '"><b>' + esc(l.hoja) + '</b>' + (urg[l.hoja] ? '<span class="badge">' + urg[l.hoja] + '</span>' : '') +
          '<div class="sub">' + esc([l.cultivo, l.has ? l.has + ' ha' : ''].filter(String).join(' · ')) + '</div>' +
          '<div class="sub mini">' + (n ? 'últ.: ' + esc(n.f || '') : '') + '</div></div>';
      }).join('') + '</div>' + (f.lotes.length ? '' : '<p class="vacio">Todavía no bajaron los lotes.' + (errorSync ? '<br><b style="color:#e02020">' + esc(errorSync) + '</b>' : '') + '<br>Revisá ⚙︎ y que haya señal.</p>');
    var qi = $('#q');
    qi.addEventListener('input', function () { st.buscar = qi.value; var p = qi.selectionStart; render(); var n = $('#q'); n.focus(); n.setSelectionRange(p, p); });
    $$('.lote', v).forEach(function (c) { c.addEventListener('click', function () { ir({ v: 'lote', hoja: c.dataset.h }); }); });
    $('#varios').addEventListener('click', function () { notaVarios(f); });
    $('#freat').addEventListener('click', function () { ir({ v: 'freat' }); });
  }

  // misma nota en varios lotes: grupos por cultivo + elección a mano
  function gruposCultivo(lotes) {
    var grupos = [];
    function grupo(nombre, prueba) {
      var hs = lotes.filter(prueba).map(function (l) { return l.hoja; });
      if (hs.length && !grupos.some(function (g) { return g.hs.join() === hs.join(); })) grupos.push({ n: nombre, hs: hs });
    }
    grupo('Todo maíz', function (l) { return /MA[IÍ]Z/i.test(l.cultivo || ''); });
    grupo('Toda soja', function (l) { return /SOJA/i.test(l.cultivo || ''); });
    lotes.map(function (l) { return (l.cultivo || '').trim(); }).filter(function (c, i, a) { return c && a.indexOf(c) === i; }).sort()
      .forEach(function (c) { grupo(c.charAt(0) + c.slice(1).toLowerCase(), function (l) { return (l.cultivo || '').trim() === c; }); });
    return grupos;
  }
  function htmlElegirLotes(lotes, grupos) {
    return '<div class="chips" id="gr">' + grupos.map(function (g, i) { return '<button class="chip" data-g="' + i + '">' + esc(g.n) + ' (' + g.hs.length + ')</button>'; }).join('') +
      '<button class="chip" data-g="-1">Ninguno</button></div>' +
      '<div class="chips" id="ls">' + lotes.map(function (l) { return '<button class="chip" data-h="' + esc(l.hoja) + '">' + esc(l.hoja) + '</button>'; }).join('') + '</div>';
  }
  function enlazarElegirLotes(m, grupos, sel, alCambiar) {
    function pintar() {
      $$('#ls .chip', m).forEach(function (c) { c.classList.toggle('on', !!sel[c.dataset.h]); });
      alCambiar(Object.keys(sel).length);
    }
    $$('#ls .chip', m).forEach(function (c) {
      c.addEventListener('click', function () { if (sel[c.dataset.h]) delete sel[c.dataset.h]; else sel[c.dataset.h] = 1; pintar(); });
    });
    $$('#gr .chip', m).forEach(function (c) {
      c.addEventListener('click', function () {
        var i = +c.dataset.g;
        if (i < 0) Object.keys(sel).forEach(function (k) { delete sel[k]; }); else grupos[i].hs.forEach(function (h) { sel[h] = 1; });
        pintar();
      });
    });
  }
  function notaVarios(f) {
    var lotes = f.lotes;
    var grupos = gruposCultivo(lotes);
    var sel = {};
    modal('<h2>Nota a varios lotes</h2>' +
      '<label>Lotes <span class="sub" id="cuenta"></span></label>' + htmlElegirLotes(lotes, grupos) +
      '<div class="fila"><div><label>Fecha</label><input type="date" id="vf" value="' + hoyISO() + '"></div>' +
      '<div><label>AC (estado)</label><input id="vac" placeholder="V4, R2…" autocomplete="off"></div></div>' +
      '<label>Obs</label><textarea id="vobs" placeholder="La misma nota para todos los lotes elegidos"></textarea>' +
      '<div class="fila" style="margin-top:12px"><button class="btn sec" data-x="1">Cancelar</button><button class="btn" id="vok">Guardar</button></div>',
      function (m, cerrar) {
        enlazarElegirLotes(m, grupos, sel, function (n) { $('#cuenta', m).textContent = n ? '· ' + n + ' elegidos' : ''; });
        $('#vok', m).addEventListener('click', function () {
          var hs = lotes.map(function (l) { return l.hoja; }).filter(function (h) { return sel[h]; });
          var obs = $('#vobs', m).value.trim(), ac = $('#vac', m).value.trim(), fe = $('#vf', m).value || hoyISO();
          if (!hs.length) { toast('Elegí al menos un lote'); return; }
          if (!obs && !ac) { toast('Escribí algo'); return; }
          hs.forEach(function (h) { encolar({ t: 'nota', hoja: h, f: fe, ac: ac, obs: obs }); });
          cerrar(); toast('Nota cargada en ' + hs.length + ' lotes'); render();
        });
      });
  }

  var ETAPAS_MZ = ['VE', 'V2', 'V4', 'V6', 'V8', 'V10', 'VT', 'R1', 'R2', 'R3', 'R5'];
  var ETAPAS_SJ = ['VE', 'VC', 'V2', 'V4', 'V6', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6'];
  function vLote(v, f, hoja) {
    var l = f.lotes.filter(function (x) { return x.hoja === hoja; })[0] || { hoja: hoja };
    titulo(hoja);
    var etapas = /SOJA/i.test(l.cultivo || '') ? ETAPAS_SJ : ETAPAS_MZ;
    var notas = f.notas[hoja] || [];
    var aps = aplicDeLote(f, hoja).filter(function (a) { return a.estado !== 'Aplicada'; });
    var apsHechas = aplicDeLote(f, hoja).filter(function (a) { return a.estado === 'Aplicada'; }).slice(-4).reverse();
    v.innerHTML = '<div class="sub" style="margin:0 2px 8px">' + esc([l.cultivo, l.has ? l.has + ' ha' : '', l.genetica].filter(String).join(' · ')) + '</div>' +
      '<div class="card">' +
      '<div class="fila"><div><label>Fecha</label><input type="date" id="nf" value="' + hoyISO() + '"></div>' +
      '<div><label>AC (estado)</label><input id="nac" placeholder="V4, R2…" autocomplete="off"></div></div>' +
      '<div class="chips">' + etapas.map(function (e) { return '<button class="chip" data-e="' + e + '">' + e + '</button>'; }).join('') + '</div>' +
      '<label>Obs</label><textarea id="nobs" placeholder="Qué viste, qué hay que hacer…"></textarea>' +
      '<button class="btn full" id="ng" style="margin-top:10px">Guardar nota</button></div>' +
      (aps.length ? '<h3>Aplicaciones pendientes</h3>' + aps.map(cardAplic).join('') : '') +
      '<h3>Últimas notas</h3>' + (notas.length ? notas.map(function (n, i) {
        return '<div class="nota' + (n.pend ? ' pend' : '') + '">' + (n.pend ? '' : '<button class="mas" data-n="' + i + '" aria-label="Opciones">⋯</button>') +
          '<div class="f">' + esc(n.f) + (n.ac ? ' · <b>' + esc(n.ac) + '</b>' : '') + '</div><div class="pre">' + esc(n.obs) + '</div></div>';
      }).join('') : '<p class="vacio">Sin notas.</p>') +
      (apsHechas.length ? '<h3>Últimas aplicadas</h3>' + apsHechas.map(cardAplic).join('') : '');
    formAbierto = true;
    $$('.chip', v).forEach(function (c) { c.addEventListener('click', function () { $('#nac').value = c.dataset.e; $$('.chip', v).forEach(function (x) { x.classList.toggle('on', x === c); }); }); });
    $('#ng').addEventListener('click', function () {
      var obs = $('#nobs').value.trim(), ac = $('#nac').value.trim();
      if (!obs && !ac) { toast('Escribí algo'); return; }
      encolar({ t: 'nota', hoja: hoja, f: $('#nf').value || hoyISO(), ac: ac, obs: obs });
      toast('Guardada en ' + hoja);
      render();
    });
    $$('.mas', v).forEach(function (b) { b.addEventListener('click', function () { opcionesNota(f, hoja, notas[+b.dataset.n], false); }); });
    enlazarAplic(v, f);
  }

  // borrar / mover una nota ya subida a la planilla
  function opcionesNota(f, hoja, n, libre) {
    if ((base().v || 1) < 2) { toast('Para borrar o mover hay que actualizar el script de la planilla'); return; }
    var celdas = libre ? [n.f, n.texto] : [n.f, n.ac, n.obs];
    var nombreHoja = libre ? PREF + hoja : hoja;
    modal('<h2>Nota del ' + esc(n.f || 's/f') + '</h2><div class="pre card" style="margin-bottom:12px">' + esc(libre ? n.texto : (n.ac ? n.ac + ' · ' : '') + n.obs) + '</div>' +
      (libre ? '' : '<label>Mover a otro lote</label><div class="fila"><select id="dst"><option value="">Elegí el lote…</option>' +
        f.lotes.filter(function (l) { return l.hoja !== hoja; }).map(function (l) { return '<option>' + esc(l.hoja) + '</option>'; }).join('') +
        '</select><button class="btn" id="mov" style="flex:0 0 auto">Mover</button></div>') +
      '<button class="btn full" id="del" style="margin-top:14px;background:#e02020">Eliminar nota</button>' +
      '<button class="btn sec full" data-x="1" style="margin-top:8px">Cancelar</button>', function (m, cerrar) {
      var conf = false;
      $('#del', m).addEventListener('click', function () {
        if (!conf) { conf = true; $('#del', m).textContent = 'Tocá de nuevo para confirmar'; return; }
        encolar({ t: 'nota_borrar', hoja: nombreHoja, r: n.r, celdas: celdas });
        cerrar(); toast('Nota eliminada'); render();
      });
      if (!libre) $('#mov', m).addEventListener('click', function () {
        var d = $('#dst', m).value;
        if (!d) { toast('Elegí el lote'); return; }
        encolar({ t: 'nota_mover', hoja: hoja, r: n.r, celdas: celdas, destino: d });
        cerrar(); toast('Movida a ' + d); render();
      });
    });
  }

  // ---------- Aplicaciones ----------
  function cardAplic(a) {
    var det = [a.ord ? 'OT ' + a.ord : '', a.obs].filter(String).join(' · ');
    var corta = function (x) { return String(x || '').replace(/^(\d{1,2}\/\d{1,2})\/\d{2,4}$/, '$1'); };
    return '<div class="tap ap e-' + esc(a.estado || 'nada') + '" data-id="' + esc(a.id) + '"><div class="izq">' +
      '<div class="l1">' + (a.prior ? '<span class="pri">' + esc(a.prior) + '</span>' : '') + '<span class="lt">' + esc(a.lote) + '</span>' +
      (a.has ? '<span class="sub">' + esc(a.has) + ' ha</span>' : '') + (a.receta ? '<span class="sub">📋</span>' : '') +
      (a.pend ? '<span class="sub">⏳</span>' : '') + '</div>' +
      (det ? '<div class="l2">' + esc(det) + '</div>' : '') + '</div>' +
      '<div class="fechas"><div title="Fecha a aplicar">📅 ' + (a.aplicar ? esc(corta(a.aplicar)) : '–') + '</div>' +
      '<div title="Fecha de aplicación">✓ ' + (a.fecha ? esc(corta(a.fecha)) : '–') + '</div></div></div>';
  }
  function enlazarAplic(v, f) {
    $$('.ap', v).forEach(function (c) {
      c.addEventListener('click', function () { editarAplic(f.aplic.filter(function (a) { return a.id === c.dataset.id; })[0]); });
    });
  }
  function ordenPend(a, b) {
    var pa = a.estado === 'Urgente' ? 0 : 1, pb = b.estado === 'Urgente' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    var qa = Number(a.prior) || 9, qb = Number(b.prior) || 9;
    return qa - qb;
  }
  function vAplic(v, f) {
    titulo('Melideo · Aplicaciones');
    var seg = st.filtroAplic;
    var q = st.buscar.toLowerCase();
    var lista = f.aplic.filter(function (a) { return !a.sep; });
    if (q) lista = lista.filter(function (a) { return (a.lote + ' ' + a.obs + ' ' + a.ord + ' ' + a.receta).toLowerCase().indexOf(q) >= 0; });
    var html = '<div class="seg seg2">' + [['pend', 'Pendientes'], ['urg', 'Urgentes'], ['env', 'Enviadas'], ['apl', 'Aplicadas'], ['todas', 'Todas'], ['recetas', 'Recetas']].map(function (s) {
      return '<button data-s="' + s[0] + '" class="f-' + s[0] + (seg === s[0] ? ' on' : '') + '">' + s[1] + '</button>';
    }).join('') + '</div><div class="fila"><input id="q" placeholder="Buscar lote, producto, OT…" value="' + esc(st.buscar) + '">' +
      (seg !== 'recetas' ? '<button class="btn" id="nueva" style="flex:0 0 auto">+ Nueva</button>' : '') + '</div><div style="height:10px"></div>';
    if (seg === 'pend') {
      var p = lista.filter(function (a) { return a.estado !== 'Aplicada' && (a.estado || a.prior || a.lote); }).sort(ordenPend);
      st.ordenAplic = p.map(function (a) { return a.id; });
      html += p.length ? p.map(cardAplic).join('') : '<p class="vacio">No hay pendientes.</p>';
    } else if (seg === 'urg' || seg === 'env') {
      var est = seg === 'urg' ? 'Urgente' : 'Enviada';
      var u = lista.filter(function (a) { return a.estado === est; });
      st.ordenAplic = u.map(function (a) { return a.id; });
      html += u.length ? u.map(cardAplic).join('') : '<p class="vacio">No hay ' + (seg === 'urg' ? 'urgentes' : 'enviadas') + '.</p>';
    } else if (seg === 'apl') {
      var ap = lista.filter(function (a) { return a.estado === 'Aplicada'; }).slice(-150).reverse();
      st.ordenAplic = ap.map(function (a) { return a.id; });
      html += ap.length ? ap.map(cardAplic).join('') : '<p class="vacio">No hay aplicadas.</p>';
    } else if (seg === 'todas') {
      var t = lista.slice(-120).reverse();
      st.ordenAplic = t.map(function (a) { return a.id; });
      html += t.map(cardAplic).join('');
    } else {
      var rs = f.recetas.filter(function (r) { return !q || (r.lotes + ' ' + r.productos).toLowerCase().indexOf(q) >= 0; });
      html += rs.map(function (r) {
        return '<div class="card tap ap rec e-' + esc(r.estado || 'nada') + '" data-r="' + esc(r.id) + '" style="margin-bottom:8px"><div class="l1"><span>' + esc(r.lotes) + '</span><span class="ord">' + esc(r.estado) + (r.pend ? ' · sin subir' : '') + '</span></div><div class="pre sub">' + esc(r.productos) + '</div></div>';
      }).join('') || '<p class="vacio">Sin recetas.</p>';
    }
    v.innerHTML = html;
    $$('.seg button', v).forEach(function (b) { b.addEventListener('click', function () { st.filtroAplic = b.dataset.s; render(); }); });
    var qi = $('#q');
    qi.addEventListener('input', function () { st.buscar = qi.value; var p2 = qi.selectionStart; render(); var n = $('#q'); n.focus(); n.setSelectionRange(p2, p2); });
    if ($('#nueva')) $('#nueva').addEventListener('click', function () { editarAplic(null); });
    $$('.ap:not(.rec)', v).forEach(function (c) { c.addEventListener('click', function () { editarAplic(f.aplic.filter(function (a) { return a.id === c.dataset.id; })[0], seg); }); });
    $$('.rec', v).forEach(function (c) {
      c.addEventListener('click', function () {
        var r = f.recetas.filter(function (x) { return x.id === c.dataset.r; })[0];
        modal('<h2>' + esc(r.lotes) + '</h2><div class="pre" style="margin-bottom:12px">' + esc(r.productos) + '</div><div class="est">' +
          ['Urgente', 'Enviada', 'Aplicada'].map(function (e) { return '<button class="' + e + (r.estado === e ? ' on' : '') + '" data-e="' + e + '">' + e + '</button>'; }).join('') +
          '<button class="ninguno" data-x="1">Cerrar</button></div>', function (m, cerrar) {
          $$('.est button', m).forEach(function (b) {
            b.addEventListener('click', function () {
              if (b.dataset.e && b.dataset.e !== r.estado) encolar({ t: 'receta_set', rid: r.id, estado: b.dataset.e });
              cerrar(); render();
            });
          });
        });
      });
    });
  }

  function moverAplic(a, dir, seg) {
    var ids = st.ordenAplic || [], i = ids.indexOf(a.id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) { toast(dir < 0 ? 'Ya está arriba de todo' : 'Ya está abajo de todo'); return false; }
    var ref = vista().aplic.filter(function (x) { return x.id === ids[j]; })[0];
    if (!ref) return false;
    var op = { t: 'aplic_mover', rid: a.id, ref: ref.id };
    if (seg === 'todas' || seg === 'apl') op.pos = dir < 0 ? 'despues' : 'antes';
    else if (seg === 'urg' || seg === 'env') op.pos = dir < 0 ? 'antes' : 'despues';
    else {
      op.pos = dir < 0 ? 'antes' : 'despues';
      if ((ref.estado === 'Urgente') !== (a.estado === 'Urgente')) { toast('Las urgentes van siempre arriba: cambiale el estado'); return false; }
      if (String(ref.prior || '') !== String(a.prior || '')) op.campos = { prior: String(ref.prior || '') };
    }
    encolar(op);
    return true;
  }
  function editarAplic(a, seg) {
    var nueva = !a;
    var puedeMover = !nueva && ['pend', 'urg', 'env', 'apl', 'todas'].indexOf(seg) >= 0 && (st.ordenAplic || []).indexOf(a.id) >= 0;
    a = a || { estado: '', prior: '' };
    var campos = { estado: a.estado || '', prior: a.prior || '' };
    var lotesV = vista().lotes, lotesOpts = lotesV.map(function (l) { return l.hoja; });
    var gruposV = nueva ? gruposCultivo(lotesV) : [], selV = {};
    modal('<h2>' + (nueva ? 'Nueva aplicación' : esc(a.lote) + (a.ord ? ' · OT ' + esc(a.ord) : '')) + '</h2>' +
      (nueva ? '' : '<div class="fila" style="margin:-4px 0 6px">' +
        (puedeMover ? '<button class="btn sec" id="a_up">↑ Subir</button><button class="btn sec" id="a_dn">↓ Bajar</button>' : '') +
        '<button class="btn" id="a_del" style="background:#e02020">🗑 Eliminar</button></div>') +
      '<label>Estado</label><div class="est">' + [['Urgente', 'Urgente (pasar orden)'], ['Enviada', 'Enviada'], ['Aplicada', 'Aplicada'], ['', 'Sin estado']].map(function (e) {
        return '<button class="' + (e[0] || 'ninguno') + (campos.estado === e[0] ? ' on' : '') + '" data-e="' + e[0] + '">' + e[1] + '</button>';
      }).join('') + '</div>' +
      '<label>Prioridad</label><div class="pris">' + ['1', '2', '3', ''].map(function (p) {
        return '<button data-p="' + p + '" class="' + (String(campos.prior) === p ? 'on' : '') + '">' + (p || '–') + '</button>';
      }).join('') + '</div>' +
      '<div class="fila"><div><label>Lote</label><input id="a_lote" list="dl_lotes" value="' + esc(a.lote || '') + '"><datalist id="dl_lotes">' + lotesOpts.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist></div>' +
      '<div style="flex:0 0 90px"><label>Has</label><input id="a_has" inputmode="decimal" value="' + esc(a.has || '') + '"></div></div>' +
      (nueva ? '<label>O varios lotes a la vez <span class="sub" id="a_cuenta"></span></label>' + htmlElegirLotes(lotesV, gruposV) : '') +
      '<div class="fila"><div><label>OT (Ord)</label><input id="a_ord" inputmode="numeric" value="' + esc(a.ord || '') + '"></div>' +
      '<div><label>Fecha a aplicar</label><input type="date" id="a_aplicar" value="' + esc(cortaAISO(a.aplicar) || '') + '">' +
        (a.aplicar && !cortaAISO(a.aplicar) ? '<div class="sub mini">antes: ' + esc(a.aplicar) + '</div>' : '') + '</div></div>' +
      '<div class="fila"><div><label>Fecha de aplicación</label><input type="date" id="a_fecha" value="' + esc(cortaAISO(a.fecha) || '') + '"></div>' +
      '<div><label>Contrat.</label><input id="a_contrat" value="' + esc(a.contrat || '') + '"></div></div>' +
      '<label>Obs</label><textarea id="a_obs" style="min-height:70px">' + esc(a.obs || '') + '</textarea>' +
      '<label>Receta (productos y dosis)</label><textarea id="a_receta" style="min-height:70px" placeholder="full control 50 cc&#10;glufosinato 2 lts…">' + esc(a.receta || '') + '</textarea>' +
      '<div class="fila" style="margin-top:12px"><button class="btn sec" data-x="1">Cancelar</button><button class="btn" id="a_ok">Guardar</button></div>' +
      '',
      function (m, cerrar) {
        function nuevoScript() { if ((base().v || 1) < 3) { toast('Primero hay que pegar el script nuevo en la planilla'); return false; } return true; }
        if (!nueva) {
          var conf = false;
          $('#a_del', m).addEventListener('click', function () {
            if (!nuevoScript()) return;
            if (!conf) { conf = true; $('#a_del', m).textContent = 'Tocá de nuevo para confirmar'; return; }
            encolar({ t: 'aplic_borrar', rid: a.id });
            cerrar(); toast('Fila eliminada'); render();
          });
          if (puedeMover) [['#a_up', -1], ['#a_dn', 1]].forEach(function (x) {
            $(x[0], m).addEventListener('click', function () {
              if (!nuevoScript()) return;
              if (moverAplic(a, x[1], seg)) { cerrar(); toast('Movida'); render(); }
            });
          });
        }
        $$('.est button', m).forEach(function (b) { b.addEventListener('click', function () { campos.estado = b.dataset.e; $$('.est button', m).forEach(function (x) { x.classList.toggle('on', x === b); }); }); });
        $$('.pris button', m).forEach(function (b) { b.addEventListener('click', function () { campos.prior = b.dataset.p; $$('.pris button', m).forEach(function (x) { x.classList.toggle('on', x === b); }); }); });
        $('#a_lote', m).addEventListener('change', function () {
          var l = vista().lotes.filter(function (x) { return x.hoja === $('#a_lote', m).value; })[0];
          if (l && !$('#a_has', m).value) $('#a_has', m).value = l.has || '';
        });
        if (nueva) enlazarElegirLotes(m, gruposV, selV, function (n) {
          $('#a_cuenta', m).textContent = n ? '· ' + n + ' elegidos (una fila por lote)' : '';
          $('#a_lote', m).disabled = $('#a_has', m).disabled = n > 0;
        });
        $('#a_ok', m).addEventListener('click', function () {
          var nuevo = {
            estado: campos.estado, prior: String(campos.prior || ''), lote: $('#a_lote', m).value.trim(), has: $('#a_has', m).value.trim(),
            ord: $('#a_ord', m).value.trim(), aplicar: $('#a_aplicar', m).value, fecha: $('#a_fecha', m).value,
            contrat: $('#a_contrat', m).value.trim(), obs: $('#a_obs', m).value.trim(), receta: $('#a_receta', m).value.trim()
          };
          var varios = lotesOpts.filter(function (h) { return selV[h]; });
          if (nueva && varios.length) {
            varios.forEach(function (h) {
              var l = lotesV.filter(function (x) { return x.hoja === h; })[0] || {};
              var c1 = {}; Object.keys(nuevo).forEach(function (k) { if (nuevo[k] !== '') c1[k] = nuevo[k]; });
              c1.lote = h; if (l.has) c1.has = l.has; else delete c1.has;
              encolar({ t: 'aplic_nueva', rid: 'a' + uid().slice(-7), campos: c1 });
            });
            cerrar(); toast(varios.length + ' filas agregadas'); render(); return;
          }
          if (nueva) {
            if (!nuevo.lote) { toast('Falta el lote'); return; }
            var c = {}; Object.keys(nuevo).forEach(function (k) { if (nuevo[k] !== '') c[k] = nuevo[k]; });
            encolar({ t: 'aplic_nueva', rid: 'a' + uid().slice(-7), campos: c });
          } else {
            var dif = {};
            Object.keys(nuevo).forEach(function (k) {
              var esF = k === 'fecha' || k === 'aplicar';
              var antes = esF ? cortaAISO(a[k]) : String(a[k] || '');
              if (esF && !antes && a[k] && !nuevo[k]) return; // fecha escrita a mano tipo "0d" o "7-15/8": no tocar si no eligió otra
              if (nuevo[k] !== antes) dif[k] = nuevo[k];
            });
            if (!Object.keys(dif).length) { cerrar(); return; }
            encolar({ t: 'aplic_set', rid: a.id, campos: dif });
          }
          cerrar(); toast('Guardado'); render();
        });
      });
  }

  // ---------- Moto ----------
  var borradorMoto = leer('borradorMoto', { f: '', texto: '' });
  function vMoto(v, f) {
    titulo('Melideo · Moto');
    formAbierto = true;
    v.innerHTML = '<div class="card"><label style="margin-top:0">Fecha</label><input type="date" id="mf" value="' + esc(borradorMoto.f || hoyISO()) + '">' +
      '<label>Recorrida (empezá cada lote con su nombre; podés dictar con el micrófono del teclado)</label>' +
      '<textarea id="mt" style="min-height:190px" placeholder="4ES v7 limpio seguir.&#10;10W rn t2 d3 aplicar control 1.2 en 7 d.&#10;PE y PW cleto 800">' + esc(borradorMoto.texto) + '</textarea>' +
      '<button class="btn full" id="mr" style="margin-top:10px">Repartir por lote ›</button></div>' +
      '<h3>Últimas recorridas</h3>' + ((f.moto || []).length ? f.moto.map(function (x) {
        return '<div class="nota' + (x.pend ? ' pend' : '') + '"><div class="f">' + esc(x.f) + (x.repartido ? ' · ' + esc(x.repartido) : '') + '</div><div class="pre">' + esc(x.texto) + '</div></div>';
      }).join('') : '<p class="vacio">Sin recorridas todavía.</p>');
    var guardarBorr = function () { borradorMoto = { f: $('#mf').value, texto: $('#mt').value }; guardar('borradorMoto', borradorMoto); };
    $('#mt').addEventListener('input', guardarBorr);
    $('#mf').addEventListener('change', guardarBorr);
    $('#mr').addEventListener('click', function () {
      guardarBorr();
      if (!borradorMoto.texto.trim()) { toast('Escribí la recorrida'); return; }
      previaMoto(window.Repartidor.repartir(borradorMoto.texto, matchers));
    });
  }
  function previaMoto(partes) {
    var f = vista();
    var opciones = '<option value="">— Sin lote (queda solo en Moto) —</option>' +
      f.lotes.map(function (l) { return '<option value="L:' + esc(l.hoja) + '">' + esc(l.hoja) + '</option>'; }).join('') +
      (f.grupos || []).map(function (g) { return '<option value="G:' + esc(g.nombre) + '">' + esc(g.nombre) + ' (' + esc(g.hojas.join(' + ')) + ')</option>'; }).join('');
    function valorDe(p) {
      if (!p.hojas.length) return '';
      if (p.hojas.length === 1) return 'L:' + p.hojas[0];
      var g = (f.grupos || []).filter(function (x) { return x.hojas.slice().sort().join('|') === p.hojas.slice().sort().join('|'); })[0];
      return g ? 'G:' + g.nombre : 'M:' + p.hojas.join('|');
    }
    modal('<h2>Revisá el reparto</h2><p class="sub" style="margin-top:-6px">Cada bloque va a la hoja del lote. Podés cambiar el lote o corregir el texto.</p>' +
      partes.map(function (p, i) {
        var val = valorDe(p);
        var extra = val.indexOf('M:') === 0 ? '<option value="' + esc(val) + '" selected>' + esc(p.hojas.join(' + ')) + '</option>' : '';
        return '<div class="card parte' + (p.hojas.length ? '' : ' sin') + '" data-i="' + i + '">' +
          '<div class="fila"><select class="ps">' + extra + opciones.replace('value="' + esc(val) + '"', 'value="' + esc(val) + '" selected') + '</select>' +
          '<input class="pa" style="flex:0 0 80px" placeholder="AC" value="' + esc(p.ac) + '"></div>' +
          '<textarea class="po" style="min-height:64px;margin-top:6px">' + esc(p.obs) + '</textarea></div>';
      }).join('') +
      '<div class="fila"><button class="btn sec" data-x="1">Volver</button><button class="btn" id="mok">Guardar</button></div>',
      function (m, cerrar) {
        $('#mok', m).addEventListener('click', function () {
          var res = $$('.parte', m).map(function (c) {
            var v = $('.ps', c).value, hojas = [];
            if (v.indexOf('L:') === 0) hojas = [v.slice(2)];
            else if (v.indexOf('G:') === 0) hojas = (f.grupos.filter(function (g) { return g.nombre === v.slice(2); })[0] || { hojas: [] }).hojas;
            else if (v.indexOf('M:') === 0) hojas = v.slice(2).split('|');
            return { hojas: hojas, ac: $('.pa', c).value.trim(), obs: $('.po', c).value.trim() };
          }).filter(function (p) { return p.obs || p.ac; });
          encolar({ t: 'moto', f: borradorMoto.f || hoyISO(), texto: borradorMoto.texto, partes: res.filter(function (p) { return p.hojas.length; }) });
          var n = res.filter(function (p) { return p.hojas.length; }).length;
          borradorMoto = { f: '', texto: '' }; guardar('borradorMoto', borradorMoto);
          cerrar(); toast('Guardado: ' + n + ' nota(s) a lotes'); render();
        });
      });
  }

  // ---------- Notas (hojas libres) ----------
  function vNotas(v, f) {
    titulo('Melideo · Notas');
    var hab = f.hablar || [], personas = [];
    hab.forEach(function (x) { if (personas.indexOf(x.con) < 0) personas.push(x.con); });
    var htmlHablar = '<h3 style="margin-top:4px">Para hablar con…</h3>' + ((base().v || 1) < 3 ? '<p class="vacio">Para usar esto falta pegar el script nuevo en la planilla.</p>' :
      personas.map(function (pe) {
        var its = hab.filter(function (x) { return x.con === pe; });
        return '<div class="card hablar" style="margin-bottom:8px"><div class="l1h"><b>' + esc(pe) + '</b><button class="chip" data-mas="' + esc(pe) + '">+ tema</button></div>' +
          its.map(function (x) {
            var i = hab.indexOf(x);
            return '<div class="item' + (x.hecho ? ' hecho' : '') + '"><button class="tic" data-i="' + i + '">' + (x.hecho ? '☑' : '☐') + '</button><span>' + esc(x.tema) + (x.pend ? ' ⏳' : '') + '</span><button class="x" data-i="' + i + '" aria-label="Borrar">✕</button></div>';
          }).join('') + '</div>';
      }).join('') + '<button class="btn sec full" id="hab">+ Para hablar con alguien</button>') +
      '<h3>Hojas de notas</h3>';
    v.innerHTML = htmlHablar + '<button class="btn full" id="hn">+ Hoja nueva</button><div style="height:10px"></div>' +
      (f.hojasNotas.length ? f.hojasNotas.map(function (h) {
        return '<div class="card tap hoja" data-n="' + esc(h.nombre) + '" style="margin-bottom:8px"><b>' + esc(h.nombre) + '</b><div class="sub">' +
          (h.notas[0] ? esc(h.notas[0].f) + ' · ' + esc(String(h.notas[0].texto).slice(0, 70)) : 'vacía') + '</div></div>';
      }).join('') : '<p class="vacio">Creá hojas para lo que quieras anotar aparte (ensayos, compras, temas para la reunión…).</p>');
    $('#hn').addEventListener('click', function () {
      modal('<h2>Hoja nueva</h2><label>Nombre</label><input id="nn" placeholder="Ej: Ensayo 11, Pendientes reunión">' +
        '<div class="fila" style="margin-top:12px"><button class="btn sec" data-x="1">Cancelar</button><button class="btn" id="nok">Crear</button></div>', function (m, cerrar) {
        $('#nn', m).focus();
        $('#nok', m).addEventListener('click', function () {
          var n = $('#nn', m).value.replace(/[\[\]\*\?\/\\:]/g, ' ').trim();
          if (!n) return;
          encolar({ t: 'hoja_nueva', nombre: n });
          cerrar(); ir({ v: 'hojaNotas', nombre: n });
        });
      });
    });
    $$('.hoja', v).forEach(function (c) { c.addEventListener('click', function () { ir({ v: 'hojaNotas', nombre: c.dataset.n }); }); });
    function ctrl(x) { return x.r ? { r: x.r, celdas: [x.con, x.tema] } : null; }
    $$('.hablar .tic', v).forEach(function (b) {
      b.addEventListener('click', function () {
        var x = hab[+b.dataset.i], c = ctrl(x);
        if (!c) { toast('Esperá a que suba'); return; }
        encolar({ t: 'g_poner', hoja: HABLAR, r: c.r, celdas: c.celdas, col: 3, valores: [x.hecho ? '' : '✓'] });
        render();
      });
    });
    $$('.hablar .x', v).forEach(function (b) {
      var conf = false;
      b.addEventListener('click', function () {
        var x = hab[+b.dataset.i], c = ctrl(x);
        if (!c) { toast('Esperá a que suba'); return; }
        if (!conf) { conf = true; b.textContent = '¿Borrar?'; b.classList.add('conf'); return; }
        encolar({ t: 'g_borrar', hoja: HABLAR, r: c.r, celdas: c.celdas });
        render();
      });
    });
    function nuevoHablar(con) {
      modal('<h2>Para hablar con…</h2><label>Con quién</label><input id="hc" list="dl_pe" placeholder="Ej: Leo" value="' + esc(con || '') + '">' +
        '<datalist id="dl_pe">' + personas.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
        '<label>Temas (uno por renglón)</label><textarea id="ht" placeholder="insumos&#10;densidad&#10;llaves campo"></textarea>' +
        '<div class="fila" style="margin-top:12px"><button class="btn sec" data-x="1">Cancelar</button><button class="btn" id="hok">Guardar</button></div>', function (m, cerrar) {
        $(con ? '#ht' : '#hc', m).focus();
        $('#hok', m).addEventListener('click', function () {
          var pe = $('#hc', m).value.trim();
          var ts = $('#ht', m).value.split(/\n|;/).map(function (t) { return t.trim(); }).filter(String);
          if (!pe) { toast('Falta con quién'); return; }
          if (!ts.length) { toast('Escribí al menos un tema'); return; }
          ts.forEach(function (t) { encolar({ t: 'g_agregar', hoja: HABLAR, encabezado: ['Con', 'Tema', 'Hecho', 'Fecha'], valores: [pe, t, '', { d: hoyISO() }] }); });
          cerrar(); render();
        });
      });
    }
    if ($('#hab')) $('#hab').addEventListener('click', function () { nuevoHablar(''); });
    $$('.hablar [data-mas]', v).forEach(function (b) { b.addEventListener('click', function () { nuevoHablar(b.dataset.mas); }); });
  }
  function vFreat(v, f) {
    titulo('Freatímetros');
    if ((base().v || 1) < 3 || !f.freat) {
      v.innerHTML = '<p class="vacio">Para cargar freatímetros falta pegar el script nuevo en la planilla.</p>';
      return;
    }
    formAbierto = true;
    var fr = f.freat, pend = f.freatPend || {};
    v.innerHTML = '<div class="card"><label style="margin-top:0">Fecha de medición</label><input type="date" id="ff" value="' + hoyISO() + '">' +
      '<div class="sub mini" style="margin-top:6px">Poné el número o la cuenta como en la planilla (ej. 200-50-38). Los vacíos no se cargan.</div></div>' +
      '<div class="frt"><div class="frh"><span>Pozo</span><span>' + fr.fechas.map(function (x) { return esc(String(x).slice(0, 5)); }).join('</span><span>') + '</span><span>Hoy</span></div>' +
      fr.pozos.map(function (p) {
        var pe = pend[p.r];
        return '<div class="frr"><span><b>' + esc(p.nombre) + '</b>' + (p.alt ? '<i class="sub mini"> caño ' + esc(p.alt) + '</i>' : '') + '</span>' +
          p.ult.map(function (x) { return '<span class="sub">' + esc(x === '' ? '–' : x) + '</span>'; }).join('') +
          '<span>' + (pe ? '<span class="sub">' + esc(pe.v) + ' ⏳</span>' : '<input inputmode="decimal" data-r="' + p.r + '">') + '</span></div>';
      }).join('') + '</div>' +
      '<button class="btn full" id="fg" style="margin-top:10px">Guardar mediciones</button>';
    $('#fg').addEventListener('click', function () {
      var vals = {}, n = 0;
      $$('.frr input', v).forEach(function (i) { var x = i.value.trim(); if (x) { vals[i.dataset.r] = x; n++; } });
      if (!n) { toast('No cargaste ningún pozo'); return; }
      encolar({ t: 'freat', f: $('#ff').value || hoyISO(), valores: vals });
      toast(n + ' pozos guardados'); render();
    });
  }
  function vHojaNotas(v, f, nombre) {
    titulo(nombre);
    formAbierto = true;
    var h = f.hojasNotas.filter(function (x) { return x.nombre === nombre; })[0] || { notas: [] };
    v.innerHTML = '<div class="card"><label style="margin-top:0">Fecha</label><input type="date" id="lf" value="' + hoyISO() + '">' +
      '<label>Nota</label><textarea id="lt"></textarea><button class="btn full" id="lg" style="margin-top:10px">Guardar</button></div>' +
      '<h3>Notas</h3>' + (h.notas.length ? h.notas.map(function (n, i) {
        return '<div class="nota' + (n.pend ? ' pend' : '') + '">' + (n.pend ? '' : '<button class="mas" data-n="' + i + '" aria-label="Opciones">⋯</button>') +
          '<div class="f">' + esc(n.f) + '</div><div class="pre">' + esc(n.texto) + '</div></div>';
      }).join('') : '<p class="vacio">Vacía.</p>');
    $$('.mas', v).forEach(function (b) { b.addEventListener('click', function () { opcionesNota(f, nombre, h.notas[+b.dataset.n], true); }); });
    $('#lg').addEventListener('click', function () {
      var t = $('#lt').value.trim();
      if (!t) return;
      encolar({ t: 'nota_libre', hoja: nombre, f: $('#lf').value || hoyISO(), texto: t });
      toast('Guardada'); render();
    });
  }

  // ---------- Órdenes ----------
  function vOrdenes(v, f) {
    titulo('Melideo · Órdenes');
    var q = st.buscar.toLowerCase();
    var os = f.ordenes.filter(function (o) { return !q || (o.n + ' ' + o.lotes + ' ' + o.productos + ' ' + o.archivo + ' ' + o.labor).toLowerCase().indexOf(q) >= 0; });
    v.innerHTML = '<input id="q" placeholder="Buscar N°, lote, producto…" value="' + esc(st.buscar) + '"><div style="height:10px"></div>' +
      (os.length ? os.slice(0, 150).map(function (o) {
        return '<details class="card" style="margin-bottom:8px"><summary><b>OT ' + esc(o.n) + '</b> · ' + esc(o.lotes || o.archivo) +
          '<div class="sub">' + esc([o.fecha, o.labor].filter(String).join(' · ')) + '</div></summary>' +
          (o.productos ? '<div class="pre" style="margin-top:8px">' + esc(o.productos) + '</div>' : '') +
          (o.obs ? '<div class="sub">' + esc(o.obs) + '</div>' : '') +
          (o.link ? '<div style="margin-top:8px"><a href="' + esc(o.link) + '" target="_blank" rel="noopener">Abrir PDF (' + esc(o.origen) + ')</a></div>' : '') + '</details>';
      }).join('') : '<p class="vacio">Sin órdenes.</p>');
    var qi = $('#q');
    qi.addEventListener('input', function () { st.buscar = qi.value; var p = qi.selectionStart; render(); var n = $('#q'); n.focus(); n.setSelectionRange(p, p); });
  }

  // ---------- Ajustes ----------
  function vAjustes(v) {
    titulo('Ajustes');
    formAbierto = true;
    v.innerHTML = (!cfg ? '<div class="card" style="background:#fffbd6;margin-bottom:10px">Para conectar la app con tu planilla abrí el <b>Link para el celular</b> que da la planilla (menú Monitoreo), o pegá acá la dirección y la clave.</div>' : '') +
      '<div class="card"><label style="margin-top:0">Pegá acá el link que da la planilla (Monitoreo › Link para el celular)</label><input id="cl" placeholder="https://ricardoromero701.github.io/…#u=…&k=…"><button class="btn full" id="clg" style="margin-top:8px">Conectar con ese link</button></div><h3>O a mano</h3>' +
      '<div class="card"><label style="margin-top:0">Dirección del script de la planilla</label><input id="cu" value="' + esc(cfg ? cfg.u : '') + '" placeholder="https://script.google.com/macros/s/…/exec">' +
      '<label>Clave</label><input id="ck" value="' + esc(cfg ? cfg.k : '') + '">' +
      '<button class="btn full" id="cg" style="margin-top:10px">Guardar y probar</button></div>' +
      '<h3>Estado</h3><div class="card">' +
      '<div>Cargas sin subir: <b>' + cola.length + '</b></div>' +
      '<div>Última actualización: <b>' + (ultimaSync ? new Date(ultimaSync).toLocaleString('es-AR') : '—') + '</b></div>' +
      (errorSync ? '<div style="color:var(--rojo)">Último error: ' + esc(errorSync) + '</div>' : '') +
      '<div class="fila" style="margin-top:10px"><button class="btn" id="cs">Sincronizar ahora</button><button class="btn sec" id="ce">Descargar copia</button></div></div>' +
      (fallidas.length ? '<h3>Cargas con problema</h3>' + fallidas.map(function (o, i) {
        return '<div class="card" style="margin-bottom:8px"><div class="sub">' + esc(o.t) + ' · ' + esc(o.hoja || o.rid || '') + '</div><div style="color:var(--rojo)">' + esc(o.error) + '</div>' +
          '<div class="pre mini">' + esc(o.obs || o.texto || JSON.stringify(o.campos || '')) + '</div><div class="fila" style="margin-top:6px"><button class="btn sec" data-r="' + i + '">Reintentar</button><button class="btn sec" data-d="' + i + '">Descartar</button></div></div>';
      }).join('') : '') +
      '<p class="sub mini" style="text-align:center;margin-top:20px">Melideo · Monitoreo v' + VERSION + '</p>';
    $('#cg').addEventListener('click', function () {
      var u = $('#cu').value.trim(), k = $('#ck').value.trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(u)) { toast('La dirección tiene que ser de script.google.com'); return; }
      cfg = { u: u, k: k }; guardar('cfg', cfg);
      sincronizar(true).then(function () { toast(errorSync ? 'No conectó: ' + errorSync : 'Conectado ✓'); });
    });
    $('#clg').addEventListener('click', function () {
      var c = leerLink($('#cl').value.trim());
      if (!c) { toast('Ese link no tiene la dirección y la clave'); return; }
      cfg = c; guardar('cfg', cfg);
      history.replaceState(null, '', location.pathname + '?c=' + encodeURIComponent(btoa(JSON.stringify(cfg))));
      sincronizar(true).then(function () { toast(errorSync ? 'No conectó: ' + errorSync : 'Conectado ✓'); render(); });
    });
    $('#cs').addEventListener('click', function () { sincronizar(true); });
    $('#ce').addEventListener('click', function () {
      var b = new Blob([JSON.stringify({ cola: cola, fallidas: fallidas, foto: foto }, null, 1)], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'monitoreo-copia-' + hoyISO() + '.json'; a.click();
    });
    $$('[data-r]', v).forEach(function (b) { b.addEventListener('click', function () { var o = fallidas.splice(+b.dataset.r, 1)[0]; delete o.error; guardar('fallidas', fallidas); cola.push(o); guardar('cola', cola); sincronizar(); render(); }); });
    $$('[data-d]', v).forEach(function (b) { b.addEventListener('click', function () { fallidas.splice(+b.dataset.d, 1); guardar('fallidas', fallidas); render(); }); });
  }

  // ---------- modal ----------
  function modal(html, enlazar) {
    var m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = '<div>' + html + '</div>';
    document.body.appendChild(m);
    var prev = formAbierto; formAbierto = true;
    function cerrar() { m.remove(); formAbierto = prev; }
    m.addEventListener('click', function (e) { if (e.target === m) cerrar(); });
    $$('[data-x]', m).forEach(function (b) { b.addEventListener('click', cerrar); });
    enlazar(m, cerrar);
  }

  // ---------- arranque ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  rearmarMatchers();
  pintarEstado();
  render();
  sincronizar();
  window.__mm = { vista: vista, cola: function () { return cola; }, sincronizar: sincronizar };
})();
