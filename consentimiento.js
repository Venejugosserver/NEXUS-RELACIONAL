/* NEXUS · Puerta de consentimiento (Términos y condiciones + Política de privacidad)
   Comparte las mismas claves de localStorage que el portal NEXUS (consentimiento_nexus)
   para mantener coherencia entre módulos en el mismo origen. */
(function () {
  'use strict';

  const LEGAL = window.NEXUS_LEGAL;
  if (!LEGAL) return;

  const $ = (s, r = document) => r.querySelector(s);
  const CLAVE_CONSENT = 'consentimiento_nexus';
  const CLAVE_LOG = 'consentimientos_nexus';

  const almacen = {
    leer(k, def = null) {
      try { const v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch { return def; }
    },
    guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    borrar(k) { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } }
  };

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  const marcas = { terminos: null, privacidad: null, abrioTerminos: false, abrioPrivacidad: false, abrioCookies: false };

  function dispositivo() {
    let id = almacen.leer('dispositivo_nexus');
    if (!id) { id = uuid(); almacen.guardar('dispositivo_nexus', id); }
    return id;
  }

  function consentimientoVigente() {
    const c = almacen.leer(CLAVE_CONSENT);
    return !!(c && c.terminos_version === LEGAL.version.terminos && c.privacidad_version === LEGAL.version.privacidad);
  }

  function mostrarAviso(msg) {
    const a = $('#aviso');
    if (!a) return;
    a.textContent = msg;
    a.className = 'aviso ver';
    setTimeout(() => a.classList.remove('ver'), 3200);
  }

  function registro(tipo, extra) {
    const ahora = new Date();
    return {
      id: uuid(),
      tipo,
      registrado_en: ahora.toISOString(),
      hora_local: ahora.toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'medium' }),
      zona_horaria: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      dispositivo: dispositivo(),
      pagina: location.origin + location.pathname,
      navegador: navigator.userAgent,
      idioma: navigator.language || '',
      pantalla: `${screen.width}x${screen.height}`,
      modo: matchMedia('(display-mode: standalone)').matches ? 'app instalada' : 'navegador',
      ...extra
    };
  }

  async function enviarRegistro(r) {
    if (!LEGAL.registroUrl) return 'local';
    try {
      const resp = await fetch(LEGAL.registroUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(r)
      });
      const data = await resp.json().catch(() => ({}));
      return resp.ok && data.ok ? 'enviado' : 'pendiente';
    } catch { return 'pendiente'; }
  }

  async function guardarEnLog(r) {
    const log = almacen.leer(CLAVE_LOG, []);
    r.envio = 'enviando';
    log.push(r);
    almacen.guardar(CLAVE_LOG, log);
    const estado = await enviarRegistro(r);
    const log2 = almacen.leer(CLAVE_LOG, []);
    const item = log2.find((x) => x.id === r.id);
    if (item) { item.envio = estado; almacen.guardar(CLAVE_LOG, log2); }
    return estado;
  }

  function revisarPuerta() {
    const nombre = ($('#consentNombre')?.value || '').trim();
    const faltas = [];
    if (nombre.split(/\s+/).filter(Boolean).length < 2) faltas.push('tu nombre y apellido');
    if (!$('#chkTerminos')?.checked) faltas.push('aceptar los términos');
    if (!$('#chkPrivacidad')?.checked) faltas.push('aceptar la política de privacidad');
    const btn = $('#btnAceptar');
    if (btn) btn.disabled = faltas.length > 0;
    return faltas;
  }

  function abrirPuerta() {
    const dlg = $('#dlgConsent');
    if (!dlg) return;
    document.body.classList.add('bloqueado');
    const previo = almacen.leer(CLAVE_CONSENT);
    if (previo && previo.nombre && $('#consentNombre')) $('#consentNombre').value = previo.nombre;
    if (previo && $('#consentFalta')) $('#consentFalta').textContent = 'Actualizamos los documentos. Revísalos y acéptalos de nuevo.';
    if (!dlg.open) dlg.showModal();
    revisarPuerta();
  }

  async function aceptarPuerta(e) {
    e.preventDefault();
    const faltas = revisarPuerta();
    if (faltas.length) {
      if ($('#consentFalta')) $('#consentFalta').textContent = 'Falta ' + faltas.join(', ') + '.';
      return;
    }
    const nombre = $('#consentNombre').value.trim().replace(/\s+/g, ' ');
    const r = registro('aceptacion', {
      nombre,
      terminos_version: LEGAL.version.terminos,
      terminos_aceptado: marcas.terminos,
      privacidad_version: LEGAL.version.privacidad,
      privacidad_aceptado: marcas.privacidad,
      cookies_version: LEGAL.version.cookies,
      abrio_terminos: marcas.abrioTerminos ? 'sí' : 'no',
      abrio_privacidad: marcas.abrioPrivacidad ? 'sí' : 'no',
      abrio_cookies: marcas.abrioCookies ? 'sí' : 'no',
      metodo: 'Dos casillas separadas, sin marcar por defecto, con enlace a cada documento, en la ventana "Antes de entrar a NEXUS"; confirmación con el botón "Aceptar y entrar".'
    });
    almacen.guardar(CLAVE_CONSENT, r);
    $('#dlgConsent').close();
    document.body.classList.remove('bloqueado');
    mostrarAviso(`Listo, ${nombre.split(' ')[0]}. Ya puedes usar NEXUS Relacional.`);
    await guardarEnLog(r);
  }

  function confirmarRetiro() {
    return new Promise((resolver) => {
      const d = $('#dlgConfirmar');
      if (!d) { resolver(false); return; }
      $('#t-confirmar').textContent = '¿Retirar tu consentimiento?';
      $('#confirmarTexto').textContent = 'Dejarás de tener acceso al panel hasta que vuelvas a aceptar. Borraremos de este navegador tus datos de aceptación; guardaremos la fecha en que lo retiraste.';
      $('#confirmarSi').textContent = 'Retirar consentimiento';
      d.returnValue = '';
      d.addEventListener('close', () => resolver(d.returnValue === 'si'), { once: true });
      d.showModal();
    });
  }

  async function retirarConsentimiento() {
    const ok = await confirmarRetiro();
    if (!ok) return;
    const previo = almacen.leer(CLAVE_CONSENT);
    const r = registro('retiro', {
      nombre: previo ? previo.nombre : '',
      metodo: 'Enlace "Retirar mi consentimiento" del pie de página.'
    });
    almacen.borrar(CLAVE_CONSENT);
    marcas.terminos = marcas.privacidad = null;
    if ($('#chkTerminos')) $('#chkTerminos').checked = false;
    if ($('#chkPrivacidad')) $('#chkPrivacidad').checked = false;
    if ($('#consentNombre')) $('#consentNombre').value = '';
    if ($('#consentFalta')) $('#consentFalta').textContent = '';
    await guardarEnLog(r);
    abrirPuerta();
  }

  function init() {
    const dlg = $('#dlgConsent');
    if (!dlg) return;

    dlg.addEventListener('cancel', (e) => e.preventDefault());
    $('#consentNombre')?.addEventListener('input', revisarPuerta);
    $('#chkTerminos')?.addEventListener('change', (e) => {
      marcas.terminos = e.target.checked ? new Date().toISOString() : null;
      revisarPuerta();
    });
    $('#chkPrivacidad')?.addEventListener('change', (e) => {
      marcas.privacidad = e.target.checked ? new Date().toISOString() : null;
      revisarPuerta();
    });
    dlg.addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (!a) return;
      if (a.href.includes('terminos')) marcas.abrioTerminos = true;
      if (a.href.includes('privacidad')) marcas.abrioPrivacidad = true;
      if (a.href.includes('cookies')) marcas.abrioCookies = true;
    });
    $('#formConsent')?.addEventListener('submit', aceptarPuerta);
    $('#btnRetirar')?.addEventListener('click', retirarConsentimiento);

    if (consentimientoVigente()) {
      document.body.classList.remove('bloqueado');
    } else {
      abrirPuerta();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
