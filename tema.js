/* NEXUS · selector de tema claro / oscuro (compartido por el relacional y los documentos legales).
   Se carga en <head> sin defer para aplicar el tema antes del primer pintado y evitar parpadeos. */
(function () {
  'use strict';
  var CLAVE = 'nexus_tema';
  var raiz = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function guardado() {
    try { return localStorage.getItem(CLAVE); } catch (e) { return null; }
  }
  function temaInicial() {
    var g = guardado();
    if (g === 'oscuro' || g === 'claro') return g;
    return media && media.matches ? 'oscuro' : 'claro';
  }
  function aplicar(tema) {
    raiz.setAttribute('data-tema', tema);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', tema === 'oscuro' ? '#050b1f' : '#1a4fe8');
    var botones = document.querySelectorAll('[data-tema-toggle]');
    for (var i = 0; i < botones.length; i++) {
      var b = botones[i];
      var oscuro = tema === 'oscuro';
      b.setAttribute('aria-pressed', String(oscuro));
      b.setAttribute('aria-label', oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
      b.title = oscuro ? 'Modo claro' : 'Modo oscuro';
    }
  }

  aplicar(temaInicial());

  // Si el usuario no eligió manualmente, seguir los cambios del sistema
  if (media && media.addEventListener) {
    media.addEventListener('change', function (e) {
      if (!guardado()) aplicar(e.matches ? 'oscuro' : 'claro');
    });
  }

  function conectar() {
    aplicar(raiz.getAttribute('data-tema') || temaInicial());
    document.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-tema-toggle]');
      if (!b) return;
      var nuevo = raiz.getAttribute('data-tema') === 'oscuro' ? 'claro' : 'oscuro';
      try { localStorage.setItem(CLAVE, nuevo); } catch (e) { /* modo privado */ }
      aplicar(nuevo);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', conectar);
  else conectar();

  window.NEXUS_TEMA = { aplicar: aplicar };
})();
