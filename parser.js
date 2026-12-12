/* Reparte un texto de recorrida ("4ES limpio aplicar en 7 d. 10W rn t2 ...") por lote.
   Sin dependencias: se usa en la app y en las pruebas (node). */
(function (root) {
  'use strict';

  // Mayúsculas y sin acentos, manteniendo el largo del texto (para poder cortar el original).
  function normChars(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s[i].normalize('NFD')[0] || s[i];
      out += c.toUpperCase().length === 1 ? c.toUpperCase() : c;
    }
    return out;
  }
  function clave(a) { return normChars(String(a)).replace(/^LOTES?\s*/, '').replace(/[^A-Z0-9]/g, ''); }
  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // lotes: [{hoja, alias}], grupos: [{nombre, hojas:[...], alias}]
  function armar(lotes, grupos) {
    var porClave = {};
    function add(alias, hojas, nombre) {
      var toks = normChars(String(alias)).trim().replace(/^LOTES?\s+/, '').split(/[^A-Z0-9]+/).filter(String);
      var k = toks.join(' ');
      if (!k) return;
      if (!porClave[k]) porClave[k] = { k: k, toks: toks, hojas: [], nombre: nombre };
      hojas.forEach(function (h) { if (porClave[k].hojas.indexOf(h) < 0) porClave[k].hojas.push(h); });
    }
    (lotes || []).forEach(function (l) {
      add(l.hoja, [l.hoja], l.hoja);
      String(l.alias || '').split(',').forEach(function (a) { add(a, [l.hoja], l.hoja); });
    });
    (grupos || []).forEach(function (g) {
      add(g.nombre, g.hojas, g.nombre);
      String(g.alias || '').split(',').forEach(function (a) { add(a, g.hojas, g.nombre); });
    });
    var ms = Object.keys(porClave).map(function (k) {
      var e = porClave[k];
      var cuerpo = e.toks.map(esc).join('[ \\-&]{0,3}');
      var re;
      if (/^\d+$/.test(k)) {
        // número solo (9, 11, 12, "1", "8"): solo con "lote" adelante o al empezar renglón/oración
        re = new RegExp('(?:(?:^|(?<=[\\n;!?]|\\.\\s|:\\s))\\s*(?:LOTES?\\s*)?|(?<![A-Z0-9])LOTES?\\s*)' + cuerpo + '(?![0-9A-Z]|[.,]\\d)', 'g');
      } else {
        re = new RegExp('(?<![A-Z0-9])(?<![0-9][.,])(?:LOTES?\\s*)?' + cuerpo + '(?![0-9A-Z]|[.,]\\d)', 'g');
      }
      return { re: re, hojas: e.hojas, nombre: e.nombre, k: k.replace(/ /g, '') };
    });
    return ms;
  }

  var ETAPA = /^(V\s?E|V\s?C|V\s?T|V\s?\d{1,2}|R\s?\d(?:[.,]\d)?|\d{1,2}\s?HPF|HB(?:-1)?)\b[\s.,:;-]*/i;

  function repartir(texto, matchers) {
    var t = String(texto || '');
    var N = normChars(t);
    var hits = [];
    matchers.forEach(function (m) {
      m.re.lastIndex = 0;
      var r;
      while ((r = m.re.exec(N))) {
        var ini = r.index, fin = r.index + r[0].length;
        while (ini < fin && /\s/.test(N[ini])) ini++;
        hits.push({ ini: ini, fin: fin, hojas: m.hojas, nombre: m.nombre });
        if (r[0].length === 0) m.re.lastIndex++;
      }
    });
    hits.sort(function (a, b) { return a.ini - b.ini || (b.fin - b.ini) - (a.fin - a.ini); });
    var sel = [];
    hits.forEach(function (h) { if (!sel.length || h.ini >= sel[sel.length - 1].fin) sel.push(h); });
    // juntar "4WN y 4EN", "PE, PW"
    var grupos = [];
    sel.forEach(function (h) {
      var g = grupos[grupos.length - 1];
      if (g && /^[\s,;y+&\/-]*$/i.test(t.slice(g.fin, h.ini))) {
        h.hojas.forEach(function (x) { if (g.hojas.indexOf(x) < 0) g.hojas.push(x); });
        g.nombres.push(t.slice(h.ini, h.fin).trim());
        g.fin = h.fin;
      } else {
        grupos.push({ ini: h.ini, fin: h.fin, hojas: h.hojas.slice(), nombres: [t.slice(h.ini, h.fin).trim()] });
      }
    });
    var partes = [];
    var pre = t.slice(0, grupos.length ? grupos[0].ini : t.length).trim();
    if (pre) partes.push({ hojas: [], detectado: '', ac: '', obs: limpiar(pre) });
    grupos.forEach(function (g, i) {
      var obs = limpiar(t.slice(g.fin, i + 1 < grupos.length ? grupos[i + 1].ini : t.length));
      var ac = '';
      var m = ETAPA.exec(obs);
      if (m) { ac = m[1].replace(/\s/g, '').toUpperCase(); obs = obs.slice(m[0].length).trim(); }
      partes.push({ hojas: g.hojas, detectado: g.nombres.join(' y '), ac: ac, obs: obs });
    });
    return partes;
  }

  function limpiar(s) {
    return String(s).replace(/^[\s:.,;\-–]+/, '').replace(/[\s\-–,;]+$/, '').replace(/\s+\n/g, '\n').trim();
  }

  // ¿A qué hojas se refiere un texto corto (columna "lote" de Aplic)?
  function lotesDe(txt, matchers) {
    var p = repartir(String(txt || ''), matchers);
    var h = [];
    p.forEach(function (x) { x.hojas.forEach(function (y) { if (h.indexOf(y) < 0) h.push(y); }); });
    if (!h.length) {
      var t = String(txt || '').trim();
      var k = clave(t.split(/\s/)[0] || '');
      matchers.forEach(function (m) { if (m.k === k) h = m.hojas.slice(); });
    }
    return h;
  }

  var api = { armar: armar, repartir: repartir, lotesDe: lotesDe, clave: clave };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Repartidor = api;
})(this);
