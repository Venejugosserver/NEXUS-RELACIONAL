/* NEXUS · Relacional y Unificación de Inventarios · Venejugos 2015
 * - Estética y patrones accesibles del portal NEXUS (pestañas por teclado, <dialog>, aviso)
 * - Motor indexado por tokens O(N) sin congelamientos de DOM
 * - Clasificación de unidades de Módulo B (EMPAQUE, UNIDAD, PESABLE KG, AMBIGUO)
 * - MobilVendor como base en unidades (UND) con factor editable por SKU
 * - Estudio de Unificación Manual (1-a-1 / N-a-1 / 1-a-N / N-a-M) + Memoria de Reglas
 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const PAGE_SIZE_REL = 50;
  const PAGE_SIZE_AUDIT = 30;
  const PAGE_SIZE_RET = 40;

  const LS_STATE = 'nexus_relacional_v2_state';
  const LS_RULES = 'nexus_relacional_v2_rules';
  const LS_GH = 'nexus_relacional_v2_github';

  const STOP_WORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'con', 'por', 'para', 'un', 'una', 'y', 'a', 'al', 'x', 'und', 'uni', 'unid']);
  const PACK_KEYWORDS = /\b(DISPLAY|DISP|DIS|BULTO|BLT|CAJA|CAJ|PACK|PAQ|PAQUETE|FARDO|SACO|ESTUCHE|CARTON|BANDEJA|TIRA|DOCENA|SIXPACK|SIX\s*PACK|TRIO|DUO)\b/i;
  const WEIGHT_KEYWORDS = /\b(KG\s*APROX|A\s*GRANEL|GRANEL|PESABLE|POR\s*KG|X\s*KG|KILO|KILOS)\b/i;
  const STANDARD_FACTORS = [4, 6, 8, 10, 12, 15, 16, 18, 20, 24, 30, 36, 40, 48, 50, 60, 72, 100];

  /* ==================== ESTADO CENTRAL ==================== */
  let state = {
    moduleB: [],
    mobilvendor: [],
    links: {},
    mbOverrides: {},
    unifications: [],
    meta: { moduleFile: '', mobileFile: '', updatedAt: '' }
  };

  let rulesMemory = loadJSON(LS_RULES, { mbFactors: {}, manualLinks: {}, unifications: [] });
  let ghConfig = loadJSON(LS_GH, { owner: 'Venejugosserver', repo: 'RELACIONAL-INVENTARIOS', branch: 'main', path: 'dataset.json', token: '' });

  let mbById = new Map();
  let mvById = new Map();
  let mbClassified = new Map();
  let mbTokenIndex = new Map();
  let mbNormalized = new Map();
  let mvNormalized = new Map();
  let unifiedMbIds = new Set();
  let unifiedMvIds = new Set();
  let consolidatedRows = [];

  let activeTab = 'resumen';
  let activeSubtab = 'queue_mv';
  let pages = { rel: 1, audit: 1, ret: 1 };
  let studio = { editId: null, mbItems: [], mvItems: [] };
  let modalContext = null;

  /* ==================== UTILIDADES ==================== */
  function loadJSON(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }
  function saveJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* modo privado / cuota */ }
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (prefix = 'ID') => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`.toUpperCase();

  function normText(s) {
    return String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9.,/\s]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenize(normStr) {
    const raw = normStr.replace(/[.,/]/g, ' ').split(/\s+/);
    const out = new Set();
    for (const w of raw) {
      if (w.length >= 2 && !STOP_WORDS.has(w)) out.add(w);
    }
    return out;
  }

  function extractSizes(str) {
    const matches = String(str || '').toUpperCase().match(/\d+(?:[.,]\d+)?\s*(?:GR|GRS|G|KG|ML|LTS|LT|L|CC|OZ)\b/g) || [];
    return new Set(matches.map((m) => m.replace(/\s+/g, '').replace('GRS', 'G').replace('GR', 'G').replace('LTS', 'L').replace('LT', 'L')));
  }

  function parseNumber(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    let s = String(val ?? '').trim();
    if (!s) return 0;
    s = s.replace(/[^\d.,-]/g, '');
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else if (lastDot > lastComma) s = s.replace(/,/g, '');
    else if (lastComma !== -1) s = s.replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 0;
  }

  function fmtNum(n, dec = 2) {
    if (n === null || n === undefined || Number.isNaN(n)) return '—';
    const isInt = Math.abs(n - Math.round(n)) < 0.0005;
    return Number(n).toLocaleString('es-VE', {
      minimumFractionDigits: isInt ? 0 : Math.min(dec, 3),
      maximumFractionDigits: isInt ? 0 : 3
    });
  }

  function debounce(fn, ms = 140) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  let avisoTimer;
  function aviso(msg, esError = false) {
    const el = $('#aviso');
    el.textContent = msg;
    el.className = 'aviso ver' + (esError ? ' error' : '');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => el.classList.remove('ver'), esError ? 5000 : 3000);
  }

  /* ==================== MOTOR DE UNIDADES DE MÓDULO B ==================== */
  function detectPackageFactor(name) {
    const txt = String(name || '').toUpperCase().replace(/\s+/g, ' ');

    let m = txt.match(/\b(\d{1,3})\s*[X×*\/]\s*\d+(?:[.,]\d+)?\s*(?:G|GR|GRS|KG|ML|L|LT|LTS|CC|OZ|CL|UND|UN|U|PET|LAT)?\b/);
    if (m) {
      const f = parseInt(m[1], 10);
      if (f >= 2 && f <= 500) return { factor: f, pattern: m[0] };
    }

    m = txt.match(/\b(?:DISPLAY|DISP|CAJA|CAJ|BULTO|BLT|PACK|PAQ|PAQUETE|FARDO|ESTUCHE|BANDEJA|TIRA|CARTON|SACO)\s*(?:DE\s*|X\s*|×\s*|\/\s*)?(\d{1,3})\b/);
    if (m) {
      const f = parseInt(m[1], 10);
      if (f >= 2 && f <= 500) return { factor: f, pattern: m[0] };
    }

    m = txt.match(/\b(\d{1,3})\s*(?:UND|UNID|UNIDADES|UDS|PZS|PIEZAS|SOBRES|BOLSAS|BOTELLAS|LATAS|FRASCOS|POTES|UN)\b/);
    if (m) {
      const f = parseInt(m[1], 10);
      if (f >= 2 && f <= 500) return { factor: f, pattern: m[0] };
    }

    m = txt.match(/(?:\bX|\b×)\s*(\d{1,3})(?!\s*(?:G|GR|GRS|KG|ML|L|LT|LTS|CC|OZ|CM|MM|W|V|MTS|M))\b/);
    if (m) {
      const f = parseInt(m[1], 10);
      if (f >= 2 && f <= 500) return { factor: f, pattern: m[0] };
    }

    if (/\bMEDIA\s+DOCENA\b/.test(txt)) return { factor: 6, pattern: 'MEDIA DOCENA' };
    if (/\bDOCENA\b/.test(txt)) return { factor: 12, pattern: 'DOCENA' };
    if (/\bSIX\s*PACK\b|\bSIXPACK\b/.test(txt)) return { factor: 6, pattern: 'SIXPACK' };
    if (/\bTRI\s*PACK\b|\bTRIO\b/.test(txt)) return { factor: 3, pattern: 'TRIO' };

    return null;
  }

  function classifyModuleBItem(item) {
    const ov = state.mbOverrides[item.id];
    const rawUnit = String(item.unit || '').trim().toUpperCase();
    const stock = parseNumber(item.stock);
    const hasDecimal = Math.abs(stock - Math.round(stock)) > 0.0005;
    const pack = detectPackageFactor(item.name);

    let unitType = 'UNIDAD';
    let detectedFactor = 1;
    let targetUnit = 'UND';
    let reason = 'Unidad simple (×1)';

    if (pack) {
      unitType = 'EMPAQUE';
      detectedFactor = pack.factor;
      targetUnit = 'UND';
      reason = `Empaque detectado (${pack.pattern} → ×${pack.factor})`;
    } else if (/^(KG|KGS|KILO|KILOS)$/.test(rawUnit) || hasDecimal || WEIGHT_KEYWORDS.test(item.name)) {
      unitType = 'PESABLE';
      detectedFactor = 1;
      targetUnit = 'KG';
      reason = hasDecimal ? `Stock decimal (${fmtNum(stock, 3)}) → Pesable KG` : 'Unidad pesable (KG)';
    } else if (PACK_KEYWORDS.test(item.name) || /^(DIS|DISP|CAJ|CAJA|BLT|BULTO|PAQ|PACK)$/.test(rawUnit)) {
      unitType = 'AMBIGUO';
      detectedFactor = null;
      targetUnit = 'UND';
      reason = 'Menciona empaque sin cantidad inequívoca';
    }

    if (ov) {
      return {
        unitType: ov.unitType || unitType,
        detectedFactor,
        effectiveFactor: ov.factor !== undefined && ov.factor !== null ? parseNumber(ov.factor) : detectedFactor,
        targetUnit: ov.targetUnit || (ov.unitType === 'PESABLE' ? 'KG' : targetUnit),
        reason: ov.note ? `Manual: ${ov.note}` : 'Ajuste manual guardado',
        isManual: true
      };
    }

    return { unitType, detectedFactor, effectiveFactor: detectedFactor, targetUnit, reason, isManual: false };
  }

  function suggestRatioFactor(mbStock, mvInv) {
    if (mbStock <= 0 || mvInv <= 0) return null;
    const ratio = mvInv / mbStock;
    for (const std of STANDARD_FACTORS) {
      if (Math.abs(ratio - std) / std <= 0.06) return std;
    }
    return null;
  }

  /* ==================== INDEXACIÓN Y EMPAREJAMIENTO O(N) ==================== */
  function rebuildIndexes() {
    mbById = new Map();
    mvById = new Map();
    mbClassified = new Map();
    mbTokenIndex = new Map();
    mbNormalized = new Map();
    mvNormalized = new Map();
    unifiedMbIds = new Set();
    unifiedMvIds = new Set();

    for (const item of state.moduleB) {
      mbById.set(item.id, item);
      mbClassified.set(item.id, classifyModuleBItem(item));
      const n = normText(item.name);
      const tokens = tokenize(n);
      mbNormalized.set(item.id, { norm: n, tokens, sizes: extractSizes(item.name) });
      for (const tok of tokens) {
        if (!mbTokenIndex.has(tok)) mbTokenIndex.set(tok, []);
        mbTokenIndex.get(tok).push(item.id);
      }
    }

    for (const item of state.mobilvendor) {
      mvById.set(item.id, item);
      const n = normText(item.name);
      mvNormalized.set(item.id, { norm: n, tokens: tokenize(n), sizes: extractSizes(item.name) });
    }

    for (const u of state.unifications) {
      (u.mbItems || []).forEach((x) => unifiedMbIds.add(x.id));
      (u.mvItems || []).forEach((x) => unifiedMvIds.add(x.id));
    }
  }

  function scorePair(mvId, mbId) {
    const a = mvNormalized.get(mvId);
    const b = mbNormalized.get(mbId);
    if (!a || !b) return 0;
    if (a.norm === b.norm && a.norm.length > 0) return 1.0;

    let inter = 0;
    for (const t of a.tokens) if (b.tokens.has(t)) inter++;
    const denom = a.tokens.size + b.tokens.size;
    let score = denom ? (2 * inter) / denom : 0;

    if (a.norm.length >= 6 && b.norm.length >= 6 && (a.norm.includes(b.norm) || b.norm.includes(a.norm))) {
      score += 0.12;
    }
    if (a.sizes.size && b.sizes.size) {
      let sizeHit = false;
      for (const s of a.sizes) if (b.sizes.has(s)) sizeHit = true;
      score += sizeHit ? 0.08 : -0.10;
    }
    return Math.max(0, Math.min(0.99, score));
  }

  function findBestMbCandidate(mvId) {
    const info = mvNormalized.get(mvId);
    if (!info) return null;
    const candidates = new Set();
    for (const t of info.tokens) {
      const list = mbTokenIndex.get(t);
      if (list) for (let i = 0; i < list.length; i++) candidates.add(list[i]);
    }
    let bestId = null;
    let bestScore = 0;
    for (const mbId of candidates) {
      const sc = scorePair(mvId, mbId);
      if (sc > bestScore) { bestScore = sc; bestId = mbId; }
    }
    return bestScore >= 0.45 ? { moduleId: bestId, score: bestScore } : null;
  }

  function runMatching(preserveManual = true) {
    rebuildIndexes();
    applyRulesMemory();
    rebuildIndexes();

    for (const mv of state.mobilvendor) {
      if (unifiedMvIds.has(mv.id)) continue;
      const existing = state.links[mv.id];
      if (preserveManual && existing && (existing.manual || existing.status === 'confirmed')) {
        if (existing.moduleId && mbById.has(existing.moduleId)) continue;
      }

      const best = findBestMbCandidate(mv.id);
      if (!best) {
        state.links[mv.id] = { moduleId: null, status: 'unmatched', mbFactor: 1, mvFactor: 1, targetUnit: 'UND', score: 0, manual: false };
        continue;
      }
      const cls = mbClassified.get(best.moduleId);
      let status = 'suggested';
      if (best.score >= 0.99) {
        status = (cls.unitType === 'AMBIGUO' || cls.unitType === 'PESABLE') ? 'pending_unit' : 'confirmed';
      } else if (cls.unitType === 'AMBIGUO') {
        status = 'pending_unit';
      }
      state.links[mv.id] = {
        moduleId: best.moduleId,
        status,
        mbFactor: cls.effectiveFactor,
        mvFactor: 1,
        targetUnit: cls.targetUnit,
        score: best.score,
        manual: false
      };
    }

    buildConsolidatedRows();
    saveLocalState();
  }

  /* ==================== MEMORIA DE REGLAS ==================== */
  function rememberMbOverride(mb, ov) {
    const key = mb.code ? `CODE:${normText(mb.code)}` : `NAME:${normText(mb.name)}`;
    rulesMemory.mbFactors[key] = { unitType: ov.unitType, factor: ov.factor, targetUnit: ov.targetUnit, note: ov.note || '' };
    saveJSON(LS_RULES, rulesMemory);
  }

  function rememberManualLink(mv, mb, link) {
    const mvKey = mv.code ? `CODE:${normText(mv.code)}` : `NAME:${normText(mv.name)}`;
    const mbKey = mb ? (mb.code ? `CODE:${normText(mb.code)}` : `NAME:${normText(mb.name)}`) : null;
    rulesMemory.manualLinks[mvKey] = {
      mbKey, status: link.status, mbFactor: link.mbFactor, mvFactor: link.mvFactor, targetUnit: link.targetUnit, note: link.note || ''
    };
    saveJSON(LS_RULES, rulesMemory);
  }

  function rememberUnification(unif) {
    const rule = {
      id: unif.id, name: unif.name, code: unif.code, targetUnit: unif.targetUnit, note: unif.note,
      mbKeys: unif.mbItems.map((x) => {
        const it = mbById.get(x.id);
        return { key: it ? (it.code ? `CODE:${normText(it.code)}` : `NAME:${normText(it.name)}`) : x.id, factor: x.factor, unitType: x.unitType };
      }),
      mvKeys: unif.mvItems.map((x) => {
        const it = mvById.get(x.id);
        return { key: it ? (it.code ? `CODE:${normText(it.code)}` : `NAME:${normText(it.name)}`) : x.id, factor: x.factor };
      })
    };
    rulesMemory.unifications = (rulesMemory.unifications || []).filter((r) => r.id !== unif.id);
    rulesMemory.unifications.push(rule);
    saveJSON(LS_RULES, rulesMemory);
  }

  function applyRulesMemory() {
    const mbKeyMap = new Map();
    const mvKeyMap = new Map();
    for (const m of state.moduleB) {
      if (m.code) mbKeyMap.set(`CODE:${normText(m.code)}`, m.id);
      mbKeyMap.set(`NAME:${normText(m.name)}`, m.id);
    }
    for (const v of state.mobilvendor) {
      if (v.code) mvKeyMap.set(`CODE:${normText(v.code)}`, v.id);
      mvKeyMap.set(`NAME:${normText(v.name)}`, v.id);
    }

    for (const [key, ov] of Object.entries(rulesMemory.mbFactors || {})) {
      const id = mbKeyMap.get(key);
      if (id && !state.mbOverrides[id]) state.mbOverrides[id] = { ...ov };
    }

    const existingIds = new Set(state.unifications.map((u) => u.id));
    for (const rule of (rulesMemory.unifications || [])) {
      if (existingIds.has(rule.id)) continue;
      const mbItems = rule.mbKeys.map((k) => ({ id: mbKeyMap.get(k.key), factor: k.factor, unitType: k.unitType })).filter((x) => x.id);
      const mvItems = rule.mvKeys.map((k) => ({ id: mvKeyMap.get(k.key), factor: k.factor })).filter((x) => x.id);
      if (mbItems.length || mvItems.length) {
        state.unifications.push({
          id: rule.id, name: rule.name, code: rule.code || '', targetUnit: rule.targetUnit || 'UND',
          note: rule.note || '', mbItems, mvItems, updatedAt: new Date().toISOString()
        });
      }
    }

    for (const [mvKey, rule] of Object.entries(rulesMemory.manualLinks || {})) {
      const mvId = mvKeyMap.get(mvKey);
      if (!mvId || state.links[mvId]?.manual) continue;
      const mbId = rule.mbKey ? mbKeyMap.get(rule.mbKey) : null;
      if (rule.mbKey && !mbId) continue;
      state.links[mvId] = {
        moduleId: mbId, status: rule.status, mbFactor: rule.mbFactor, mvFactor: rule.mvFactor ?? 1,
        targetUnit: rule.targetUnit || 'UND', score: 1, manual: true, note: rule.note || ''
      };
    }
  }

  /* ==================== TABLA CONSOLIDADA ==================== */
  function buildConsolidatedRows() {
    rebuildIndexes();
    const rows = [];
    const linkedMbIds = new Set();

    for (const u of state.unifications) {
      let mbRawSum = 0, mbNormSum = 0, mvRawSum = 0, mvNormSum = 0, price = 0;
      let businessUnit = '', subline = '';
      const mbNames = [], mvNames = [];

      for (const item of u.mbItems || []) {
        const mb = mbById.get(item.id);
        if (!mb) continue;
        linkedMbIds.add(mb.id);
        const f = parseNumber(item.factor) || 1;
        mbRawSum += parseNumber(mb.stock);
        mbNormSum += parseNumber(mb.stock) * f;
        if (!price && mb.price) price = parseNumber(mb.price);
        if (!businessUnit && mb.businessUnit) businessUnit = mb.businessUnit;
        if (!subline && mb.subline) subline = mb.subline;
        mbNames.push(`${mb.name} (${fmtNum(mb.stock)} ×${fmtNum(f)})`);
      }
      for (const item of u.mvItems || []) {
        const mv = mvById.get(item.id);
        if (!mv) continue;
        const f = parseNumber(item.factor) || 1;
        mvRawSum += parseNumber(mv.inventory);
        mvNormSum += parseNumber(mv.inventory) * f;
        mvNames.push(`${mv.name} (${fmtNum(mv.inventory)} ×${fmtNum(f)})`);
      }

      rows.push({
        rowId: `UNIF:${u.id}`,
        kind: 'unified',
        unifId: u.id,
        name: u.name,
        code: u.code || (u.mbItems[0] && mbById.get(u.mbItems[0].id)?.code) || u.id,
        subInfo: `Unificado: ${u.mbItems.length} MB + ${u.mvItems.length} MV${u.note ? ' · ' + u.note : ''}`,
        detailMb: mbNames.join(' + '),
        detailMv: mvNames.join(' + '),
        unitType: u.targetUnit === 'KG' ? 'PESABLE' : 'EMPAQUE',
        targetUnit: u.targetUnit || 'UND',
        mbRaw: mbRawSum,
        mbFactor: u.mbItems.length === 1 ? parseNumber(u.mbItems[0].factor) : null,
        mbNorm: mbNormSum,
        mvRaw: mvRawSum,
        mvFactor: u.mvItems.length === 1 ? parseNumber(u.mvItems[0].factor) : null,
        mvNorm: mvNormSum,
        diff: mbNormSum - mvNormSum,
        price,
        businessUnit,
        subline,
        status: 'unified',
        searchBlob: normText(`${u.name} ${u.code} ${u.note} ${mbNames.join(' ')} ${mvNames.join(' ')}`)
      });
    }

    for (const mv of state.mobilvendor) {
      if (unifiedMvIds.has(mv.id)) continue;
      const link = state.links[mv.id] || { moduleId: null, status: 'unmatched', mbFactor: 1, mvFactor: 1, targetUnit: 'UND', score: 0 };
      const mb = link.moduleId ? mbById.get(link.moduleId) : null;
      const cls = mb ? mbClassified.get(mb.id) : null;
      if (mb) linkedMbIds.add(mb.id);

      const mbFactor = mb ? (link.mbFactor ?? cls.effectiveFactor) : null;
      const mvFactor = link.mvFactor ?? 1;
      const mbRaw = mb ? parseNumber(mb.stock) : null;
      const mbNorm = (mb && mbFactor !== null) ? mbRaw * mbFactor : null;
      const mvRaw = parseNumber(mv.inventory);
      const mvNorm = mvRaw * mvFactor;
      const diff = (mbNorm !== null) ? mbNorm - mvNorm : null;

      let status = link.status || 'unmatched';
      if (!mb) status = 'unmatched_mv';
      else if (mbFactor === null) status = 'pending_unit';

      rows.push({
        rowId: `MV:${mv.id}`,
        kind: 'mv',
        mvId: mv.id,
        mbId: mb ? mb.id : null,
        name: mb ? mb.name : mv.name,
        code: (mb && mb.code) || mv.code || mv.id,
        subInfo: mb
          ? `MV: ${mv.name}${link.score && link.score < 0.99 ? ` (${Math.round(link.score * 100)}%)` : ''}`
          : `Solo MobilVendor · ${mv.unit || 'UND'}${mv.supplier ? ' · ' + mv.supplier : ''}`,
        unitType: cls ? cls.unitType : 'NA',
        targetUnit: link.targetUnit || (cls ? cls.targetUnit : 'UND'),
        mbRaw,
        mbFactor,
        mbNorm,
        mvRaw,
        mvFactor,
        mvNorm,
        diff,
        price: mb ? parseNumber(mb.price) : 0,
        businessUnit: mb ? (mb.businessUnit || '') : '',
        subline: mb ? (mb.subline || '') : '',
        status,
        score: link.score || 0,
        searchBlob: normText(`${mv.name} ${mv.code} ${mv.supplier || ''} ${mb ? mb.name + ' ' + mb.code : ''}`)
      });
    }

    for (const mb of state.moduleB) {
      if (unifiedMbIds.has(mb.id) || linkedMbIds.has(mb.id)) continue;
      const cls = mbClassified.get(mb.id);
      const mbRaw = parseNumber(mb.stock);
      const mbFactor = cls.effectiveFactor;
      const mbNorm = mbFactor !== null ? mbRaw * mbFactor : null;

      rows.push({
        rowId: `MB:${mb.id}`,
        kind: 'mb_only',
        mbId: mb.id,
        mvId: null,
        name: mb.name,
        code: mb.code || mb.id,
        subInfo: `Solo Módulo B · ${cls.reason}`,
        unitType: cls.unitType,
        targetUnit: cls.targetUnit,
        mbRaw,
        mbFactor,
        mbNorm,
        mvRaw: null,
        mvFactor: null,
        mvNorm: null,
        diff: null,
        price: parseNumber(mb.price),
        businessUnit: mb.businessUnit || '',
        subline: mb.subline || '',
        status: cls.unitType === 'AMBIGUO' ? 'pending_unit' : 'unmatched_mb',
        searchBlob: normText(`${mb.name} ${mb.code} ${mb.businessUnit || ''} ${mb.subline || ''} ${cls.unitType}`)
      });
    }

    consolidatedRows = rows;
  }

  /* ==================== RENDERIZADO POR PESTAÑA ACTIVA ==================== */
  function updateGlobalBadges() {
    const pendingCount = consolidatedRows.filter((r) => !['confirmed', 'unified'].includes(r.status)).length;
    $('#relBadge').textContent = consolidatedRows.length;
    $('#auditBadge').textContent = pendingCount;
    $('#pendingTag').textContent = `${pendingCount} pendientes`;
    $('#dataStatus').textContent = `MB: ${state.moduleB.length} · MV: ${state.mobilvendor.length} · Unificadas: ${state.unifications.length}`;
  }

  function renderActive() {
    updateGlobalBadges();
    if (activeTab === 'resumen') renderResumen();
    else if (activeTab === 'relacion') renderRelacional();
    else if (activeTab === 'unificacion') renderUnificacion();
    else if (activeTab === 'retorno') renderRetorno();
    else if (activeTab === 'github') renderGithubPanel();
  }

  function renderResumen() {
    const counts = { EMPAQUE: 0, UNIDAD: 0, PESABLE: 0, AMBIGUO: 0 };
    for (const cls of mbClassified.values()) if (counts[cls.unitType] !== undefined) counts[cls.unitType]++;

    const confirmed = consolidatedRows.filter((r) => r.status === 'confirmed' || r.status === 'unified').length;
    const pendingRev = consolidatedRows.filter((r) => r.status === 'suggested' || r.status === 'pending_unit').length;
    const unmatched = consolidatedRows.filter((r) => r.status === 'unmatched_mv' || r.status === 'unmatched_mb').length;
    const total = consolidatedRows.length || 1;

    $('#kModule').textContent = fmtNum(state.moduleB.length, 0);
    $('#kModuleSub').textContent = `${counts.EMPAQUE} Empaques · ${counts.UNIDAD} UND · ${counts.PESABLE} KG · ${counts.AMBIGUO} Ambiguos`;
    $('#kMobile').textContent = fmtNum(state.mobilvendor.length, 0);
    $('#kMatched').textContent = fmtNum(confirmed, 0);
    $('#kMatchedSub').textContent = `${state.unifications.length} unificaciones manuales activas`;
    $('#kPending').textContent = fmtNum(pendingRev + unmatched, 0);

    const pct = Math.round((confirmed / total) * 100);
    const degGreen = (confirmed / total) * 360;
    const degAmber = degGreen + (pendingRev / total) * 360;
    $('#donutPct').textContent = `${pct}%`;
    $('#donut').style.background = `conic-gradient(var(--verde) 0deg ${degGreen}deg, #e5a12c ${degGreen}deg ${degAmber}deg, var(--borde) ${degAmber}deg 360deg)`;
    $('#legendConfirmed').textContent = confirmed;
    $('#legendPending').textContent = pendingRev;
    $('#legendUnmatched').textContent = unmatched;

    $('#unitBreakdown').innerHTML = `
      <div class="ub-chip"><small>EMPAQUES (×N)</small><strong>${counts.EMPAQUE}</strong></div>
      <div class="ub-chip"><small>UNIDADES (UND)</small><strong>${counts.UNIDAD}</strong></div>
      <div class="ub-chip"><small>PESABLES (KG)</small><strong>${counts.PESABLE}</strong></div>
      <div class="ub-chip"><small>AMBIGUOS</small><strong style="color:${counts.AMBIGUO ? 'var(--rojo)' : 'var(--verde)'}">${counts.AMBIGUO}</strong></div>
    `;
  }

  function unitBadgeHtml(type, targetUnit) {
    const map = {
      EMPAQUE: ['u-empaque', 'EMPAQUE'],
      UNIDAD: ['u-unidad', 'UNIDAD'],
      PESABLE: ['u-pesable', 'PESABLE KG'],
      AMBIGUO: ['u-ambiguo', 'AMBIGUO'],
      NA: ['u-na', targetUnit || '—']
    };
    const [cls, lbl] = map[type] || map.NA;
    return `<span class="u-badge ${cls}">${lbl}</span>`;
  }

  function stateBadgeHtml(st) {
    const labels = {
      confirmed: 'Confirmado',
      unified: 'Unificado',
      suggested: 'Sugerencia',
      pending_unit: 'Unidad pendiente',
      unmatched_mv: 'Solo MobilVendor',
      unmatched_mb: 'Solo Módulo B'
    };
    return `<span class="state state-${st}">${labels[st] || st}</span>`;
  }

  function renderPager(containerSel, currentPage, totalPages, onChange) {
    const el = $(containerSel);
    if (totalPages <= 1) { el.innerHTML = ''; return; }
    el.innerHTML = `
      <button type="button" data-p="${currentPage - 1}" ${currentPage <= 1 ? 'disabled' : ''}>← Ant.</button>
      <span>Pág. ${currentPage} de ${totalPages}</span>
      <button type="button" data-p="${currentPage + 1}" ${currentPage >= totalPages ? 'disabled' : ''}>Sig. →</button>
    `;
    el.onclick = (e) => {
      const b = e.target.closest('button[data-p]');
      if (!b || b.disabled) return;
      onChange(parseInt(b.dataset.p, 10));
    };
  }

  function renderRelacional() {
    const q = normText($('#searchProducts').value);
    const fState = $('#filterState').value;
    const fUnit = $('#filterUnitType').value;
    const fDiff = $('#filterDiff').value;

    const filtered = consolidatedRows.filter((r) => {
      if (q && !r.searchBlob.includes(q)) return false;
      if (fState !== 'all' && r.status !== fState) return false;
      if (fUnit !== 'all' && r.unitType !== fUnit) return false;
      if (fDiff === 'diff' && (r.diff === null || Math.abs(r.diff) < 0.001)) return false;
      if (fDiff === 'equal' && (r.diff === null || Math.abs(r.diff) >= 0.001)) return false;
      if (fDiff === 'surplus' && (r.diff === null || r.diff <= 0.001)) return false;
      if (fDiff === 'shortage' && (r.diff === null || r.diff >= -0.001)) return false;
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE_REL));
    if (pages.rel > totalPages) pages.rel = totalPages;
    const slice = filtered.slice((pages.rel - 1) * PAGE_SIZE_REL, pages.rel * PAGE_SIZE_REL);

    const tbody = $('#relationRows');
    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="10" class="vacio">No hay productos que coincidan con estos filtros.</td></tr>';
    } else {
      tbody.innerHTML = slice.map((r) => {
        const diffCls = r.diff === null ? '' : (Math.abs(r.diff) < 0.001 ? 'diff-zero' : (r.diff > 0 ? 'diff-pos' : 'diff-neg'));
        const diffTxt = r.diff === null ? '—' : `${r.diff > 0 ? '+' : ''}${fmtNum(r.diff)} ${esc(r.targetUnit)}`;
        return `<tr data-row-id="${esc(r.rowId)}">
          <td class="product-name">${esc(r.name)}<span class="subline">${esc(r.code)} · ${esc(r.subInfo)}</span></td>
          <td>${unitBadgeHtml(r.unitType, r.targetUnit)}</td>
          <td class="num">${fmtNum(r.mbRaw)}</td>
          <td class="num">${r.mbFactor !== null ? '×' + fmtNum(r.mbFactor) : (r.kind === 'unified' ? 'Mixto' : 'Por definir')}</td>
          <td class="num"><strong>${r.mbNorm !== null ? fmtNum(r.mbNorm) + ' ' + esc(r.targetUnit) : '—'}</strong></td>
          <td class="num">${fmtNum(r.mvRaw)}</td>
          <td class="num">${r.mvFactor !== null ? '×' + fmtNum(r.mvFactor) : (r.kind === 'unified' ? 'Mixto' : '—')}</td>
          <td class="num"><strong>${r.mvNorm !== null ? fmtNum(r.mvNorm) + ' ' + esc(r.targetUnit) : '—'}</strong></td>
          <td class="num ${diffCls}">${diffTxt}</td>
          <td>${stateBadgeHtml(r.status)}</td>
        </tr>`;
      }).join('');
    }
    $('#relationFoot').textContent = `Mostrando ${slice.length} de ${filtered.length} registros filtrados (${consolidatedRows.length} totales)`;
    renderPager('#relationPager', pages.rel, totalPages, (p) => { pages.rel = p; renderRelacional(); });
  }

  /* ==================== ESTUDIO DE UNIFICACIÓN ==================== */
  function renderStudio() {
    $('#studioTitle').textContent = studio.editId ? 'Editar Producto Unificado' : 'Constructor de Producto Unificado';
    $('#studioEditBadge').hidden = !studio.editId;

    const mbWrap = $('#studioSelectedMb');
    if (!studio.mbItems.length) {
      mbWrap.innerHTML = '<div class="vacio-chico">Sin artículos de Módulo B seleccionados.</div>';
    } else {
      mbWrap.innerHTML = studio.mbItems.map((entry, idx) => {
        const mb = mbById.get(entry.id);
        if (!mb) return '';
        const cls = mbClassified.get(mb.id);
        const subtotal = parseNumber(mb.stock) * (parseNumber(entry.factor) || 0);
        return `<div class="sel-item">
          <div>
            <strong>${esc(mb.name)}</strong>
            <small>${esc(mb.code || mb.id)} · Stock origen: ${fmtNum(mb.stock)} · ${cls.unitType} → <b>${fmtNum(subtotal)}</b></small>
          </div>
          <div class="sel-factor">
            <span>×</span>
            <input type="number" step="any" min="0" value="${entry.factor}" data-studio-mb-factor="${idx}" aria-label="Factor Módulo B">
          </div>
          <button type="button" class="sel-rm" data-studio-rm-mb="${idx}" aria-label="Quitar">×</button>
        </div>`;
      }).join('');
    }

    const mvWrap = $('#studioSelectedMv');
    if (!studio.mvItems.length) {
      mvWrap.innerHTML = '<div class="vacio-chico">Sin artículos de MobilVendor seleccionados.</div>';
    } else {
      mvWrap.innerHTML = studio.mvItems.map((entry, idx) => {
        const mv = mvById.get(entry.id);
        if (!mv) return '';
        const subtotal = parseNumber(mv.inventory) * (parseNumber(entry.factor) || 0);
        return `<div class="sel-item">
          <div>
            <strong>${esc(mv.name)}</strong>
            <small>${esc(mv.code || mv.id)} · Inv. origen: ${fmtNum(mv.inventory)} (${esc(mv.unit || 'UND')}) → <b>${fmtNum(subtotal)}</b></small>
          </div>
          <div class="sel-factor">
            <span>×</span>
            <input type="number" step="any" min="0" value="${entry.factor}" data-studio-mv-factor="${idx}" aria-label="Factor MobilVendor">
          </div>
          <button type="button" class="sel-rm" data-studio-rm-mv="${idx}" aria-label="Quitar">×</button>
        </div>`;
      }).join('');
    }

    updateStudioTotals();
  }

  function getStudioUnit() {
    const sel = $('#studioMasterUnit').value;
    if (sel === 'CUSTOM') return ($('#studioCustomUnit').value.trim() || 'UND').toUpperCase();
    return sel;
  }

  function updateStudioTotals() {
    const unit = getStudioUnit();
    const totalMb = studio.mbItems.reduce((acc, x) => acc + parseNumber(mbById.get(x.id)?.stock) * (parseNumber(x.factor) || 0), 0);
    const totalMv = studio.mvItems.reduce((acc, x) => acc + parseNumber(mvById.get(x.id)?.inventory) * (parseNumber(x.factor) || 0), 0);
    const diff = totalMb - totalMv;

    $('#studioTotalMb').textContent = `${fmtNum(totalMb)} ${unit}`;
    $('#studioTotalMv').textContent = `${fmtNum(totalMv)} ${unit}`;
    $('#studioDiffVal').textContent = `${diff > 0 ? '+' : ''}${fmtNum(diff)} ${unit}`;
    const box = $('#studioDiffBox');
    box.className = 'calc-pill calc-diff ' + (Math.abs(diff) < 0.001 ? 'ok' : (diff > 0 ? 'pos' : 'warn'));
  }

  function addItemToStudio(side, id) {
    if (side === 'mb') {
      if (studio.mbItems.some((x) => x.id === id)) return;
      const cls = mbClassified.get(id);
      studio.mbItems.push({ id, factor: cls?.effectiveFactor ?? 1, unitType: cls?.unitType || 'UNIDAD' });
      if (!$('#studioMasterName').value.trim()) $('#studioMasterName').value = mbById.get(id)?.name || '';
      if (cls?.unitType === 'PESABLE') $('#studioMasterUnit').value = 'KG';
    } else {
      if (studio.mvItems.some((x) => x.id === id)) return;
      studio.mvItems.push({ id, factor: 1 });
      if (!$('#studioMasterName').value.trim()) $('#studioMasterName').value = mvById.get(id)?.name || '';
    }
    renderStudio();
  }

  function clearStudio() {
    studio = { editId: null, mbItems: [], mvItems: [] };
    $('#studioMasterName').value = '';
    $('#studioMasterCode').value = '';
    $('#studioMasterNote').value = '';
    $('#studioMasterUnit').value = 'UND';
    $('#studioCustomUnit').value = '';
    $('#studioCustomUnitWrap').hidden = true;
    renderStudio();
  }

  function saveStudioUnification() {
    const name = $('#studioMasterName').value.trim();
    if (!name) { aviso('Escribe una descripción unificada para el producto.', true); $('#studioMasterName').focus(); return; }
    if (!studio.mbItems.length && !studio.mvItems.length) { aviso('Selecciona al menos un producto de Módulo B o MobilVendor.', true); return; }

    const unit = getStudioUnit();
    const unif = {
      id: studio.editId || uid('UNI'),
      name,
      code: $('#studioMasterCode').value.trim(),
      targetUnit: unit,
      note: $('#studioMasterNote').value.trim(),
      mbItems: studio.mbItems.map((x) => ({ id: x.id, factor: parseNumber(x.factor) || 1, unitType: x.unitType })),
      mvItems: studio.mvItems.map((x) => ({ id: x.id, factor: parseNumber(x.factor) || 1 })),
      updatedAt: new Date().toISOString()
    };

    const newMbSet = new Set(unif.mbItems.map((x) => x.id));
    const newMvSet = new Set(unif.mvItems.map((x) => x.id));
    state.unifications = state.unifications
      .filter((u) => u.id !== unif.id)
      .map((u) => ({
        ...u,
        mbItems: (u.mbItems || []).filter((x) => !newMbSet.has(x.id)),
        mvItems: (u.mvItems || []).filter((x) => !newMvSet.has(x.id))
      }))
      .filter((u) => u.mbItems.length || u.mvItems.length);

    state.unifications.push(unif);
    rememberUnification(unif);
    buildConsolidatedRows();
    saveLocalState();
    clearStudio();
    renderActive();
    aviso(`Producto unificado guardado: ${unif.name}`);
  }

  function openInStudio({ mbId = null, mvId = null, unifId = null }) {
    clearStudio();
    if (unifId) {
      const u = state.unifications.find((x) => x.id === unifId);
      if (u) {
        studio.editId = u.id;
        studio.mbItems = (u.mbItems || []).map((x) => ({ ...x }));
        studio.mvItems = (u.mvItems || []).map((x) => ({ ...x }));
        $('#studioMasterName').value = u.name;
        $('#studioMasterCode').value = u.code || '';
        $('#studioMasterNote').value = u.note || '';
        const stdUnits = ['UND', 'KG', 'LT', 'DIS', 'CAJ', 'PAQ'];
        if (stdUnits.includes(u.targetUnit)) {
          $('#studioMasterUnit').value = u.targetUnit;
          $('#studioCustomUnitWrap').hidden = true;
        } else {
          $('#studioMasterUnit').value = 'CUSTOM';
          $('#studioCustomUnit').value = u.targetUnit;
          $('#studioCustomUnitWrap').hidden = false;
        }
      }
    } else {
      if (mbId && mbById.has(mbId)) addItemToStudio('mb', mbId);
      if (mvId && mvById.has(mvId)) addItemToStudio('mv', mvId);
    }
    switchTab('unificacion');
    renderStudio();
    $('#unificationStudio').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ==================== COLA DE PENDIENTES Y UNIFICACIONES ==================== */
  function renderUnificacion() {
    renderStudio();

    const queueMv = consolidatedRows.filter((r) => r.kind === 'mv' && !['confirmed', 'unified'].includes(r.status));
    const queueMb = consolidatedRows.filter((r) => r.kind === 'mb_only' || (r.mbId && mbClassified.get(r.mbId)?.unitType === 'AMBIGUO' && r.status !== 'unified'));

    $('#cntQueueMv').textContent = queueMv.length;
    $('#cntQueueMb').textContent = queueMb.length;
    $('#cntSavedUnifs').textContent = state.unifications.length;

    $('#subpane-queue').hidden = activeSubtab === 'saved_unifs';
    $('#subpane-unifs').hidden = activeSubtab !== 'saved_unifs';

    if (activeSubtab === 'saved_unifs') {
      renderSavedUnifications();
      return;
    }

    const q = normText($('#searchAudit').value);
    const flt = $('#auditFilter').value;
    const baseList = activeSubtab === 'queue_mv' ? queueMv : queueMb;

    const filtered = baseList.filter((r) => {
      if (q && !r.searchBlob.includes(q)) return false;
      if (flt === 'suggested' && r.status !== 'suggested') return false;
      if (flt === 'ambiguous' && r.unitType !== 'AMBIGUO' && r.status !== 'pending_unit') return false;
      if (flt === 'pesable' && r.unitType !== 'PESABLE') return false;
      if (flt === 'unmatched' && !['unmatched_mv', 'unmatched_mb'].includes(r.status)) return false;
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE_AUDIT));
    if (pages.audit > totalPages) pages.audit = totalPages;
    const slice = filtered.slice((pages.audit - 1) * PAGE_SIZE_AUDIT, pages.audit * PAGE_SIZE_AUDIT);

    const listEl = $('#auditList');
    if (!slice.length) {
      listEl.innerHTML = '<div class="vacio">No hay pendientes en esta vista.</div>';
    } else {
      listEl.innerHTML = slice.map((r) => {
        if (r.kind === 'mv') {
          const mv = mvById.get(r.mvId);
          const mb = r.mbId ? mbById.get(r.mbId) : null;
          const hint = (mb && r.mbFactor === null) ? suggestRatioFactor(parseNumber(mb.stock), parseNumber(mv.inventory)) : null;
          return `<article class="audit-item" data-audit-mv="${esc(r.mvId)}">
            <div>
              <strong>${esc(mv.name)}</strong>
              <small>MobilVendor · Cód: ${esc(mv.code || mv.id)} · Inventario: <b>${fmtNum(mv.inventory)} ${esc(mv.unit || 'UND')}</b></small>
              <div style="margin-top:6px">${stateBadgeHtml(r.status)} ${unitBadgeHtml(r.unitType, r.targetUnit)}</div>
            </div>
            <div class="audit-mid">
              ${mb ? `<div class="suggestion-box">
                <strong>Par Módulo B: ${esc(mb.name)}</strong>
                <small>Stock MB: ${fmtNum(mb.stock)} · Similitud: ${Math.round((r.score || 0) * 100)}%</small>
              </div>
              <div class="factor-inline">
                <label>Factor MB: <input type="number" step="any" min="0" value="${r.mbFactor ?? ''}" placeholder="?" data-inline-factor="${esc(r.mvId)}"></label>
                <span>→ ${r.mbFactor !== null ? fmtNum(parseNumber(mb.stock) * r.mbFactor) + ' ' + esc(r.targetUnit) : 'Definir factor'}</span>
                ${hint ? `<button type="button" class="hint-chip" data-apply-hint="${esc(r.mvId)}" data-hint-val="${hint}">Ratio sugiere ×${hint}</button>` : ''}
              </div>` : `<div class="suggestion-box none">Sin coincidencia automática en Módulo B. Usa <b>Buscar / Editar</b> o <b>Unificar</b>.</div>`}
            </div>
            <div class="audit-actions">
              ${mb ? `<button type="button" class="mini-btn ok" data-act-confirm="${esc(r.mvId)}">✓ Confirmar</button>` : ''}
              <button type="button" class="mini-btn" data-act-edit="${esc(r.rowId)}">Buscar / Editar</button>
              <button type="button" class="mini-btn purple" data-act-studio-mv="${esc(r.mvId)}" data-act-studio-mb="${esc(r.mbId || '')}">Unificar</button>
            </div>
          </article>`;
        } else {
          const mb = mbById.get(r.mbId);
          const cls = mbClassified.get(mb.id);
          return `<article class="audit-item">
            <div>
              <strong>${esc(mb.name)}</strong>
              <small>Módulo B · Cód: ${esc(mb.code || mb.id)} · Stock origen: <b>${fmtNum(mb.stock)}</b></small>
              <div style="margin-top:6px">${stateBadgeHtml(r.status)} ${unitBadgeHtml(cls.unitType, cls.targetUnit)}</div>
            </div>
            <div class="audit-mid">
              <div class="suggestion-box none">${esc(cls.reason)}</div>
              <div class="factor-inline">
                <label>Factor MB: <input type="number" step="any" min="0" value="${cls.effectiveFactor ?? ''}" placeholder="Ej. 12, 24" data-mb-only-factor="${esc(mb.id)}"></label>
                <button type="button" class="mini-btn ok" data-save-mb-factor="${esc(mb.id)}">Guardar factor</button>
              </div>
            </div>
            <div class="audit-actions">
              <button type="button" class="mini-btn purple" data-act-studio-mb="${esc(mb.id)}">Llevar a Unificación</button>
            </div>
          </article>`;
        }
      }).join('');
    }
    $('#auditFoot').textContent = `Mostrando ${slice.length} de ${filtered.length} pendientes`;
    renderPager('#auditPager', pages.audit, totalPages, (p) => { pages.audit = p; renderUnificacion(); });
  }

  function renderSavedUnifications() {
    const q = normText($('#searchSavedUnifs').value);
    const list = consolidatedRows.filter((r) => r.kind === 'unified' && (!q || r.searchBlob.includes(q)));
    const el = $('#savedUnifsList');
    if (!list.length) {
      el.innerHTML = '<div class="vacio">Aún no has creado unificaciones manuales. Usa el Constructor de arriba para agrupar productos.</div>';
      return;
    }
    el.innerHTML = list.map((r) => `<article class="audit-item">
      <div>
        <strong>${esc(r.name)}</strong>
        <small>Código: ${esc(r.code)} · Unidad maestra: <b>${esc(r.targetUnit)}</b></small>
        <div style="margin-top:6px">${stateBadgeHtml('unified')}</div>
      </div>
      <div class="audit-mid">
        <div class="suggestion-box">
          <small><b>Módulo B:</b> ${esc(r.detailMb || 'Ninguno')} = <b>${fmtNum(r.mbNorm)} ${esc(r.targetUnit)}</b></small>
          <small><b>MobilVendor:</b> ${esc(r.detailMv || 'Ninguno')} = <b>${fmtNum(r.mvNorm)} ${esc(r.targetUnit)}</b></small>
          <small><b>Diferencia:</b> ${r.diff > 0 ? '+' : ''}${fmtNum(r.diff)} ${esc(r.targetUnit)}</small>
        </div>
      </div>
      <div class="audit-actions">
        <button type="button" class="mini-btn" data-edit-unif="${esc(r.unifId)}">Editar</button>
        <button type="button" class="mini-btn danger" data-del-unif="${esc(r.unifId)}">Desunificar</button>
      </div>
    </article>`).join('');
  }

  /* ==================== DIÁLOGO NATIVO NEXUS ==================== */
  function openRowModal(rowId) {
    const row = consolidatedRows.find((r) => r.rowId === rowId);
    if (!row) return;

    if (row.kind === 'unified') {
      openInStudio({ unifId: row.unifId });
      return;
    }

    modalContext = { row, selectedMbId: row.mbId || null };
    const dlg = $('#linkModal');

    if (row.kind === 'mv') {
      const mv = mvById.get(row.mvId);
      const mb = row.mbId ? mbById.get(row.mbId) : null;
      $('#modalEyebrow').textContent = 'VINCULACIÓN 1 A 1 Y FACTORES';
      $('#modalTitle').textContent = mv.name;
      $('#modalSubtitle').textContent = `MobilVendor · Código: ${mv.code || mv.id} · Inventario: ${fmtNum(mv.inventory)} ${mv.unit || 'UND'}`;
      $('#modalBody').innerHTML = `
        <label>Buscar producto en Módulo B para vincular
          <input id="modalSearchMb" type="search" placeholder="Escribe nombre o código de Módulo B…" value="${esc(mb ? mb.name : '')}" autocomplete="off">
        </label>
        <div id="modalMbResults" class="modal-results"></div>
        <div class="modal-grid">
          <label>Factor Módulo B (unid. por empaque)
            <input id="modalMbFactor" type="number" step="any" min="0" value="${row.mbFactor ?? 1}">
          </label>
          <label>Factor MobilVendor (1 por defecto)
            <input id="modalMvFactor" type="number" step="any" min="0" value="${row.mvFactor ?? 1}">
          </label>
          <label>Unidad comparativa
            <select id="modalTargetUnit">
              <option value="UND" ${row.targetUnit === 'UND' ? 'selected' : ''}>UND (Unidades)</option>
              <option value="KG" ${row.targetUnit === 'KG' ? 'selected' : ''}>KG (Kilogramos)</option>
              <option value="LT" ${row.targetUnit === 'LT' ? 'selected' : ''}>LT (Litros)</option>
            </select>
          </label>
          <label>Estado de decisión
            <select id="modalStatus">
              <option value="confirmed" selected>Confirmar relación</option>
              <option value="unmatched">Dejar sin relación</option>
            </select>
          </label>
        </div>
      `;
      renderModalMbSearch(mb ? mb.name : '');
      $('#modalSearchMb').addEventListener('input', debounce((e) => renderModalMbSearch(e.target.value), 120));
    } else {
      const mb = mbById.get(row.mbId);
      const cls = mbClassified.get(mb.id);
      $('#modalEyebrow').textContent = 'AJUSTE DE UNIDAD · MÓDULO B';
      $('#modalTitle').textContent = mb.name;
      $('#modalSubtitle').textContent = `Solo Módulo B · Código: ${mb.code || mb.id} · Stock origen: ${fmtNum(mb.stock)}`;
      $('#modalBody').innerHTML = `
        <div class="modal-grid">
          <label>Clasificación de unidad
            <select id="modalMbType">
              <option value="EMPAQUE" ${cls.unitType === 'EMPAQUE' ? 'selected' : ''}>Empaque / Display (×N)</option>
              <option value="UNIDAD" ${cls.unitType === 'UNIDAD' ? 'selected' : ''}>Unidad simple (×1)</option>
              <option value="PESABLE" ${cls.unitType === 'PESABLE' ? 'selected' : ''}>Pesable (KG)</option>
            </select>
          </label>
          <label>Factor multiplicador
            <input id="modalMbFactorOnly" type="number" step="any" min="0" value="${cls.effectiveFactor ?? 1}">
          </label>
        </div>
        <label>Nota operativa
          <input id="modalMbNote" placeholder="Ej. Caja de 24 unidades" value="">
        </label>
      `;
    }
    if (!dlg.open) dlg.showModal();
  }

  function renderModalMbSearch(query) {
    const box = $('#modalMbResults');
    if (!box) return;
    const q = normText(query);
    const hits = [];
    for (const mb of state.moduleB) {
      if (!q || mbNormalized.get(mb.id).norm.includes(q) || normText(mb.code).includes(q)) {
        hits.push(mb);
        if (hits.length >= 30) break;
      }
    }
    box.innerHTML = hits.length ? hits.map((mb) => {
      const cls = mbClassified.get(mb.id);
      const active = modalContext.selectedMbId === mb.id;
      return `<div class="pick-row" data-pick-modal-mb="${esc(mb.id)}" style="${active ? 'background:var(--azul-suave);' : ''}">
        <div><strong>${esc(mb.name)}</strong><small>${esc(mb.code || mb.id)} · Stock: ${fmtNum(mb.stock)} · ${cls.unitType} ${cls.effectiveFactor ? '×' + cls.effectiveFactor : '(?)'}</small></div>
        <span class="etiqueta">${active ? 'Elegido' : 'Elegir'}</span>
      </div>`;
    }).join('') : '<div class="vacio-chico">Sin coincidencias en Módulo B.</div>';

    box.onclick = (e) => {
      const r = e.target.closest('[data-pick-modal-mb]');
      if (!r) return;
      modalContext.selectedMbId = r.dataset.pickModalMb;
      const cls = mbClassified.get(modalContext.selectedMbId);
      if (cls && cls.effectiveFactor) $('#modalMbFactor').value = cls.effectiveFactor;
      if (cls && cls.targetUnit) $('#modalTargetUnit').value = cls.targetUnit;
      renderModalMbSearch($('#modalSearchMb').value);
    };
  }

  function saveModalChanges() {
    if (!modalContext) return;
    const { row } = modalContext;

    if (row.kind === 'mv') {
      const status = $('#modalStatus').value;
      const mbId = status === 'unmatched' ? null : modalContext.selectedMbId;
      const mbFactor = parseNumber($('#modalMbFactor').value) || 1;
      const mvFactor = parseNumber($('#modalMvFactor').value) || 1;
      const targetUnit = $('#modalTargetUnit').value || 'UND';

      if (status === 'confirmed' && !mbId) { aviso('Selecciona un producto de Módulo B o cambia el estado a sin relación.', true); return; }

      state.links[row.mvId] = {
        moduleId: mbId,
        status: mbId ? 'confirmed' : 'unmatched',
        mbFactor,
        mvFactor,
        targetUnit,
        score: 1,
        manual: true
      };
      if (mbId) {
        const mb = mbById.get(mbId);
        const ov = { unitType: targetUnit === 'KG' ? 'PESABLE' : (mbFactor > 1 ? 'EMPAQUE' : 'UNIDAD'), factor: mbFactor, targetUnit };
        state.mbOverrides[mbId] = ov;
        rememberMbOverride(mb, ov);
        rememberManualLink(mvById.get(row.mvId), mb, state.links[row.mvId]);
      }
      aviso('Relación y factores guardados.');
    } else {
      const mb = mbById.get(row.mbId);
      const unitType = $('#modalMbType').value;
      const factor = parseNumber($('#modalMbFactorOnly').value) || 1;
      const targetUnit = unitType === 'PESABLE' ? 'KG' : 'UND';
      const ov = { unitType, factor, targetUnit, note: $('#modalMbNote').value.trim() };
      state.mbOverrides[mb.id] = ov;
      rememberMbOverride(mb, ov);
      aviso('Unidad de Módulo B actualizada.');
    }

    closeModal();
    buildConsolidatedRows();
    saveLocalState();
    renderActive();
  }

  function closeModal() {
    const dlg = $('#linkModal');
    if (dlg.open) dlg.close();
    modalContext = null;
  }

  /* ==================== RETORNO (EXCEL, PDF, JSON) ==================== */
  function getReturnRows() {
    return consolidatedRows.filter((r) => r.status === 'confirmed' || r.status === 'unified');
  }

  function renderRetorno() {
    const rows = getReturnRows();
    const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE_RET));
    if (pages.ret > totalPages) pages.ret = totalPages;
    const slice = rows.slice((pages.ret - 1) * PAGE_SIZE_RET, pages.ret * PAGE_SIZE_RET);

    $('#returnRows').innerHTML = slice.length ? slice.map((r) => `<tr>
      <td>${r.kind === 'unified' ? 'UNIFICADO' : 'CONCILIADO'}</td>
      <td>${esc(r.code)}</td>
      <td class="product-name">${esc(r.name)}</td>
      <td>${esc(r.targetUnit)}</td>
      <td class="num">${fmtNum(r.mbNorm)}</td>
      <td class="num">${fmtNum(r.mvNorm)}</td>
      <td class="num">${r.diff > 0 ? '+' : ''}${fmtNum(r.diff)}</td>
      <td class="num">${r.price ? fmtNum(r.price) : '—'}</td>
      <td>${esc(r.businessUnit || '—')}</td>
      <td>${esc(r.subline || '—')}</td>
    </tr>`).join('') : '<tr><td colspan="10" class="vacio">Confirma o unifica productos para verlos listos en el retorno.</td></tr>';

    $('#returnFoot').textContent = `${rows.length} productos conciliados listos para descarga`;
    renderPager('#returnPager', pages.ret, totalPages, (p) => { pages.ret = p; renderRetorno(); });
  }

  function exportExcel() {
    if (typeof XLSX === 'undefined') { aviso('La librería Excel aún está cargando. Reintenta en un segundo.', true); return; }
    const wb = XLSX.utils.book_new();

    const general = getReturnRows().map((r) => ({
      'Módulo': r.kind === 'unified' ? 'UNIFICADO' : 'CONCILIADO',
      'Código': r.code,
      'Productos': r.name,
      'Unidad': r.targetUnit,
      'Stock MB Normalizado': r.mbNorm ?? 0,
      'Stock MV Normalizado': r.mvNorm ?? 0,
      'Diferencia (MB - MV)': r.diff ?? 0,
      'Precio': r.price || '',
      'Unidad de Negocio': r.businessUnit || '',
      'Sublinea': r.subline || '',
      'Detalle': r.subInfo
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(general.length ? general : [{ Nota: 'Sin registros confirmados' }]), 'INVENTARIO GENERAL');

    const unifs = consolidatedRows.filter((r) => r.kind === 'unified').map((r) => ({
      'ID': r.unifId, 'Código': r.code, 'Descripción Unificada': r.name, 'Unidad': r.targetUnit,
      'Componentes Módulo B': r.detailMb, 'Total MB': r.mbNorm,
      'Componentes MobilVendor': r.detailMv, 'Total MV': r.mvNorm, 'Diferencia': r.diff
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(unifs.length ? unifs : [{ Nota: 'Sin unificaciones' }]), 'UNIFICACIONES');

    const audit = consolidatedRows.filter((r) => !['confirmed', 'unified'].includes(r.status)).map((r) => ({
      'Estado': r.status, 'Tipo MB': r.unitType, 'Código': r.code, 'Producto': r.name,
      'Detalle': r.subInfo, 'Stock MB Origen': r.mbRaw ?? '', 'Factor MB': r.mbFactor ?? 'POR DEFINIR',
      'Inv MV Origen': r.mvRaw ?? ''
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(audit.length ? audit : [{ Nota: 'Sin pendientes' }]), 'AUDITORIA_PENDIENTES');

    const rawMb = state.moduleB.map((m) => {
      const c = mbClassified.get(m.id);
      return { Codigo: m.code, Producto: m.name, Unidad_Origen: m.unit, Stock_Origen: m.stock, Tipo_Detectado: c.unitType, Factor: c.effectiveFactor ?? 'AMBIGUO', Stock_Normalizado: c.effectiveFactor ? m.stock * c.effectiveFactor : '' };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rawMb.length ? rawMb : [{ Nota: 'Vacío' }]), 'ORIGEN_MODULO_B');

    const rawMv = state.mobilvendor.map((v) => ({ Codigo: v.code, Articulo: v.name, Unidad: v.unit, Inventario: v.inventory, Proveedor: v.supplier || '' }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rawMv.length ? rawMv : [{ Nota: 'Vacío' }]), 'ORIGEN_MOBILVENDOR');

    XLSX.writeFile(wb, `NEXUS_Relacional_Venejugos_${new Date().toISOString().slice(0, 10)}.xlsx`);
    aviso('Libro Excel de 5 hojas descargado.');
  }

  function exportPdf() {
    if (!window.jspdf?.jsPDF) { aviso('La librería PDF aún está cargando.', true); return; }
    const doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(16);
    doc.setTextColor(26, 79, 232);
    doc.text('NEXUS · RELACIONAL DE INVENTARIOS · VENEJUGOS 2015', 40, 42);
    doc.setFontSize(9);
    doc.setTextColor(90, 103, 130);
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')} · Módulo B: ${state.moduleB.length} · MobilVendor: ${state.mobilvendor.length} · Conciliados/Unificados: ${getReturnRows().length}`, 40, 58);

    const rows = getReturnRows().slice(0, 600).map((r) => [
      r.kind === 'unified' ? 'UNIF' : 'OK',
      r.code, r.name.slice(0, 48), r.targetUnit,
      fmtNum(r.mbNorm), fmtNum(r.mvNorm), `${r.diff > 0 ? '+' : ''}${fmtNum(r.diff)}`
    ]);

    doc.autoTable({
      startY: 72,
      head: [['Tipo', 'Código', 'Producto', 'Und', 'MB Norm.', 'MV Norm.', 'Diferencia']],
      body: rows,
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [26, 79, 232] }
    });
    doc.save(`NEXUS_Relacional_Venejugos_${new Date().toISOString().slice(0, 10)}.pdf`);
    aviso('Reporte PDF descargado.');
  }

  function exportJsonBackup() {
    const payload = { ...state, rulesMemory, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nexus-relacional-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    aviso('Respaldo JSON exportado.');
  }

  /* ==================== IMPORTADOR EXCEL / CSV ==================== */
  function detectHeaderRow(rows, keywords) {
    for (let i = 0; i < Math.min(rows.length, 25); i++) {
      const joined = (rows[i] || []).map((c) => normText(c)).join(' | ');
      if (keywords.filter((k) => joined.includes(k)).length >= 2) return i;
    }
    return 0;
  }

  function findCol(headers, candidates) {
    for (const cand of candidates) {
      const idx = headers.findIndex((h) => h === cand || h.includes(cand));
      if (idx !== -1) return idx;
    }
    return -1;
  }

  async function importExcelFile(file, target) {
    if (typeof XLSX === 'undefined') { aviso('Espera un segundo a que cargue el lector Excel.', true); return; }
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const matrix = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    if (!matrix.length) { aviso('El archivo está vacío.', true); return; }

    if (target === 'mb') {
      const hRow = detectHeaderRow(matrix, ['producto', 'stock', 'codigo', 'unidad', 'existencia', 'descripcion']);
      const headers = matrix[hRow].map((h) => normText(h));
      const iName = findCol(headers, ['producto', 'descripcion', 'articulo', 'nombre']);
      const iStock = findCol(headers, ['stock', 'existencia', 'cantidad', 'inventario']);
      const iCode = findCol(headers, ['codigo', 'cod', 'sku', 'id']);
      const iUnit = findCol(headers, ['unidad', 'u.m', 'um']);
      const iPrice = findCol(headers, ['precio', 'pvp', 'costo']);
      const iBu = findCol(headers, ['unidad de negocio', 'linea', 'departamento']);
      const iSub = findCol(headers, ['sublinea', 'categoria', 'grupo']);
      if (iName === -1 || iStock === -1) { aviso('No se encontraron columnas Producto y Stock en Módulo B.', true); return; }

      const parsed = [];
      for (let r = hRow + 1; r < matrix.length; r++) {
        const row = matrix[r];
        const name = String(row[iName] || '').trim();
        if (!name) continue;
        parsed.push({
          id: `MB-${parsed.length + 1}`,
          code: iCode !== -1 ? String(row[iCode] || '').trim() : `MB-${parsed.length + 1}`,
          name,
          unit: iUnit !== -1 ? String(row[iUnit] || 'UND').trim() : 'UND',
          stock: parseNumber(row[iStock]),
          price: iPrice !== -1 ? parseNumber(row[iPrice]) : 0,
          businessUnit: iBu !== -1 ? String(row[iBu] || '').trim() : '',
          subline: iSub !== -1 ? String(row[iSub] || '').trim() : ''
        });
      }
      state.moduleB = parsed;
      state.meta.moduleFile = file.name;
      $('#moduleFile').textContent = `${file.name} (${parsed.length} ítems)`;
      runMatching(true);
      renderActive();
      aviso(`Módulo B importado: ${parsed.length} productos analizados.`);
    } else {
      const hRow = detectHeaderRow(matrix, ['articulo', 'inventario', 'unidad', 'producto', 'nombre', 'stock']);
      const headers = matrix[hRow].map((h) => normText(h));
      const iName = findCol(headers, ['articulo (nombre)', 'articulo', 'producto', 'descripcion', 'nombre']);
      const iInv = findCol(headers, ['inventario', 'existencia', 'stock', 'cantidad']);
      const iCode = findCol(headers, ['codigo', 'cod', 'sku', 'id']);
      const iUnit = findCol(headers, ['unidad de inventario', 'unidad', 'u.m']);
      const iSup = findCol(headers, ['proveedor', 'marca', 'fabricante']);
      if (iName === -1 || iInv === -1) { aviso('No se encontraron columnas Artículo e Inventario en MobilVendor.', true); return; }

      const parsed = [];
      for (let r = hRow + 1; r < matrix.length; r++) {
        const row = matrix[r];
        const name = String(row[iName] || '').trim();
        if (!name) continue;
        parsed.push({
          id: `MV-${parsed.length + 1}`,
          code: iCode !== -1 ? String(row[iCode] || '').trim() : `MV-${parsed.length + 1}`,
          name,
          unit: iUnit !== -1 ? String(row[iUnit] || 'UND').trim() : 'UND',
          inventory: parseNumber(row[iInv]),
          supplier: iSup !== -1 ? String(row[iSup] || '').trim() : ''
        });
      }
      state.mobilvendor = parsed;
      state.meta.mobileFile = file.name;
      $('#mobileFile').textContent = `${file.name} (${parsed.length} ítems)`;
      runMatching(true);
      renderActive();
      aviso(`MobilVendor importado: ${parsed.length} productos.`);
    }
  }

  /* ==================== PERSISTENCIA & GITHUB ==================== */
  function saveLocalState() {
    state.meta.updatedAt = new Date().toISOString();
    saveJSON(LS_STATE, state);
  }

  function hydrateDataset(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    if (!Array.isArray(raw.moduleB) && !Array.isArray(raw.mobilvendor)) return false;
    state.moduleB = (raw.moduleB || []).map((m, i) => ({
      id: m.id || `MB-${i + 1}`,
      code: m.code || m.codigo || `MB-${i + 1}`,
      name: m.name || m.producto || '',
      unit: m.unit || m.unidad || 'UND',
      stock: parseNumber(m.stock ?? m.existencia),
      price: parseNumber(m.price ?? m.precio),
      businessUnit: m.businessUnit || m.unidadNegocio || '',
      subline: m.subline || m.sublinea || ''
    }));
    state.mobilvendor = (raw.mobilvendor || []).map((v, i) => ({
      id: v.id || `MV-${i + 1}`,
      code: v.code || v.codigo || `MV-${i + 1}`,
      name: v.name || v.articulo || v.producto || '',
      unit: v.unit || v.unidad || 'UND',
      inventory: parseNumber(v.inventory ?? v.stock),
      supplier: v.supplier || v.proveedor || ''
    }));
    state.links = raw.links || {};
    state.mbOverrides = raw.mbOverrides || {};
    state.unifications = raw.unifications || [];
    state.meta = raw.meta || {};
    if (raw.rulesMemory) {
      rulesMemory = {
        mbFactors: { ...rulesMemory.mbFactors, ...(raw.rulesMemory.mbFactors || {}) },
        manualLinks: { ...rulesMemory.manualLinks, ...(raw.rulesMemory.manualLinks || {}) },
        unifications: raw.rulesMemory.unifications || rulesMemory.unifications
      };
      saveJSON(LS_RULES, rulesMemory);
    }
    return true;
  }

  const b64Encode = (s) => btoa(unescape(encodeURIComponent(s)));
  const b64Decode = (s) => decodeURIComponent(escape(atob(s.replace(/\s/g, ''))));

  function renderGithubPanel() {
    $('#ghOwner').value = ghConfig.owner || '';
    $('#ghRepo').value = ghConfig.repo || '';
    $('#ghBranch').value = ghConfig.branch || 'main';
    $('#ghPath').value = ghConfig.path || 'dataset.json';
    $('#ghToken').value = ghConfig.token || '';
  }

  function readGithubForm() {
    ghConfig = {
      owner: $('#ghOwner').value.trim(),
      repo: $('#ghRepo').value.trim(),
      branch: $('#ghBranch').value.trim() || 'main',
      path: $('#ghPath').value.trim() || 'dataset.json',
      token: $('#ghToken').value.trim()
    };
    saveJSON(LS_GH, ghConfig);
  }

  async function loadFromGithub() {
    readGithubForm();
    const msg = $('#githubMessage');
    if (!ghConfig.owner || !ghConfig.repo) { msg.textContent = 'Completa propietario y repositorio.'; return; }
    try {
      const url = `https://api.github.com/repos/${ghConfig.owner}/${ghConfig.repo}/contents/${ghConfig.path}?ref=${ghConfig.branch}&t=${Date.now()}`;
      const headers = { Accept: 'application/vnd.github+json' };
      if (ghConfig.token) headers.Authorization = `Bearer ${ghConfig.token}`;
      const r = await fetch(url, { headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = await r.json();
      const parsed = JSON.parse(b64Decode(json.content));
      if (!hydrateDataset(parsed)) throw new Error('El JSON no tiene estructura de inventario (moduleB / mobilvendor).');
      runMatching(true);
      renderActive();
      msg.style.color = 'var(--verde)';
      msg.textContent = `Dataset cargado desde GitHub (${state.moduleB.length} MB / ${state.mobilvendor.length} MV).`;
      aviso('Dataset sincronizado desde GitHub.');
    } catch (e) {
      msg.style.color = 'var(--rojo)';
      msg.textContent = `Error al cargar: ${e.message}`;
    }
  }

  async function publishToGithub() {
    readGithubForm();
    const msg = $('#githubMessage');
    if (!ghConfig.owner || !ghConfig.repo || !ghConfig.token) {
      msg.style.color = 'var(--rojo)';
      msg.textContent = 'Necesitas propietario, repositorio y token personal para publicar.';
      return;
    }
    try {
      const apiUrl = `https://api.github.com/repos/${ghConfig.owner}/${ghConfig.repo}/contents/${ghConfig.path}`;
      const headers = { Authorization: `Bearer ${ghConfig.token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
      let sha = null;
      const getR = await fetch(`${apiUrl}?ref=${ghConfig.branch}&t=${Date.now()}`, { headers });
      if (getR.ok) sha = (await getR.json()).sha;

      const body = {
        message: `Actualizar relacional conciliado NEXUS - ${new Date().toLocaleString('es-VE')}`,
        content: b64Encode(JSON.stringify({ ...state, rulesMemory }, null, 2)),
        branch: ghConfig.branch
      };
      if (sha) body.sha = sha;

      const putR = await fetch(apiUrl, { method: 'PUT', headers, body: JSON.stringify(body) });
      if (!putR.ok) {
        const err = await putR.json().catch(() => ({}));
        throw new Error(`HTTP ${putR.status} ${err.message || ''}`);
      }
      msg.style.color = 'var(--verde)';
      msg.textContent = `Publicado correctamente en ${ghConfig.owner}/${ghConfig.repo} (${ghConfig.branch}).`;
      aviso('Dataset publicado en GitHub.');
    } catch (e) {
      msg.style.color = 'var(--rojo)';
      msg.textContent = `No se pudo publicar: ${e.message}`;
    }
  }

  /* ==================== NAVEGACIÓN Y EVENTOS ==================== */
  function switchTab(tabName) {
    activeTab = tabName;
    $$('.pestana').forEach((b) => {
      const activo = b.dataset.tab === tabName;
      b.setAttribute('aria-selected', activo);
      b.tabIndex = activo ? 0 : -1;
    });
    $$('.panel-vista').forEach((p) => { p.hidden = p.id !== `pane-${tabName}`; });
    renderActive();
  }

  function wireStudioPicker(inputSel, resultsSel, side) {
    const input = $(inputSel);
    const resBox = $(resultsSel);

    const search = debounce(() => {
      const q = normText(input.value);
      if (!q) { resBox.hidden = true; return; }
      const list = side === 'mb' ? state.moduleB : state.mobilvendor;
      const normMap = side === 'mb' ? mbNormalized : mvNormalized;
      const hits = [];
      for (const item of list) {
        if (normMap.get(item.id)?.norm.includes(q) || normText(item.code).includes(q)) {
          hits.push(item);
          if (hits.length >= 25) break;
        }
      }
      resBox.hidden = false;
      resBox.innerHTML = hits.length ? hits.map((it) => {
        const extra = side === 'mb'
          ? `Stock: ${fmtNum(it.stock)} · ${mbClassified.get(it.id)?.unitType || ''}`
          : `Inv: ${fmtNum(it.inventory)} ${it.unit || 'UND'}`;
        return `<div class="pick-row" data-pick-side="${side}" data-pick-id="${esc(it.id)}">
          <div><strong>${esc(it.name)}</strong><small>${esc(it.code || it.id)} · ${extra}</small></div>
          <span class="etiqueta ${side === 'mv' ? 'gerencia' : ''}">+ Añadir</span>
        </div>`;
      }).join('') : '<div class="vacio-chico">Sin resultados.</div>';
    }, 110);

    input.addEventListener('input', search);
    resBox.addEventListener('click', (e) => {
      const row = e.target.closest('[data-pick-id]');
      if (!row) return;
      addItemToStudio(row.dataset.pickSide, row.dataset.pickId);
      input.value = '';
      resBox.hidden = true;
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.buscador-flotante')) resBox.hidden = true; });
  }

  function bindEvents() {
    const logoImg = $('#brandLogoImg');
    logoImg.addEventListener('error', () => { logoImg.hidden = true; $('#brandLogoFallback').hidden = false; });

    // Pestañas accesibles estilo NEXUS (clic y flechas izquierda/derecha)
    $$('.pestana').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
      b.addEventListener('keydown', (e) => {
        if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
        const tabs = $$('.pestana');
        const next = tabs[(tabs.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        next.focus();
        switchTab(next.dataset.tab);
      });
    });

    $('#openGithub').addEventListener('click', () => switchTab('github'));
    $('#goUnifyBtn').addEventListener('click', () => switchTab('unificacion'));
    $('#btnNewUnifFromRel').addEventListener('click', () => { clearStudio(); switchTab('unificacion'); });
    $('#btnQuickBackup').addEventListener('click', () => switchTab('retorno'));
    $('#runMatch').addEventListener('click', () => { runMatching(true); renderActive(); aviso('Análisis recalculado.'); });

    $('#fileModule').addEventListener('change', (e) => { if (e.target.files[0]) importExcelFile(e.target.files[0], 'mb'); e.target.value = ''; });
    $('#fileMobile').addEventListener('change', (e) => { if (e.target.files[0]) importExcelFile(e.target.files[0], 'mv'); e.target.value = ''; });

    $('#searchProducts').addEventListener('input', debounce(() => { pages.rel = 1; renderRelacional(); }, 140));
    ['#filterState', '#filterUnitType', '#filterDiff'].forEach((s) => $(s).addEventListener('change', () => { pages.rel = 1; renderRelacional(); }));
    $('#relationRows').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-row-id]');
      if (tr) openRowModal(tr.dataset.rowId);
    });

    wireStudioPicker('#studioSearchMb', '#studioResultsMb', 'mb');
    wireStudioPicker('#studioSearchMv', '#studioResultsMv', 'mv');
    $('#studioClear').addEventListener('click', clearStudio);
    $('#studioSave').addEventListener('click', saveStudioUnification);
    $('#studioMasterUnit').addEventListener('change', () => {
      $('#studioCustomUnitWrap').hidden = $('#studioMasterUnit').value !== 'CUSTOM';
      updateStudioTotals();
    });
    $('#studioCustomUnit').addEventListener('input', updateStudioTotals);
    $('#fillNameFromMb').addEventListener('click', () => {
      if (studio.mbItems[0]) $('#studioMasterName').value = mbById.get(studio.mbItems[0].id)?.name || '';
    });
    $('#fillNameFromMv').addEventListener('click', () => {
      if (studio.mvItems[0]) $('#studioMasterName').value = mvById.get(studio.mvItems[0].id)?.name || '';
    });

    $('#studioSelectedMb').addEventListener('input', (e) => {
      if (e.target.dataset.studioMbFactor !== undefined) {
        studio.mbItems[+e.target.dataset.studioMbFactor].factor = parseNumber(e.target.value);
        updateStudioTotals();
      }
    });
    $('#studioSelectedMb').addEventListener('click', (e) => {
      if (e.target.dataset.studioRmMb !== undefined) {
        studio.mbItems.splice(+e.target.dataset.studioRmMb, 1);
        renderStudio();
      }
    });
    $('#studioSelectedMv').addEventListener('input', (e) => {
      if (e.target.dataset.studioMvFactor !== undefined) {
        studio.mvItems[+e.target.dataset.studioMvFactor].factor = parseNumber(e.target.value);
        updateStudioTotals();
      }
    });
    $('#studioSelectedMv').addEventListener('click', (e) => {
      if (e.target.dataset.studioRmMv !== undefined) {
        studio.mvItems.splice(+e.target.dataset.studioRmMv, 1);
        renderStudio();
      }
    });

    $$('.chips-subvista .chip').forEach((b) => b.addEventListener('click', () => {
      activeSubtab = b.dataset.subtab;
      pages.audit = 1;
      $$('.chips-subvista .chip').forEach((x) => x.setAttribute('aria-pressed', x === b));
      renderUnificacion();
    }));
    $('#searchAudit').addEventListener('input', debounce(() => { pages.audit = 1; renderUnificacion(); }, 140));
    $('#auditFilter').addEventListener('change', () => { pages.audit = 1; renderUnificacion(); });
    $('#searchSavedUnifs').addEventListener('input', debounce(renderSavedUnifications, 140));

    $('#auditList').addEventListener('click', (e) => {
      const hintBtn = e.target.closest('[data-apply-hint]');
      if (hintBtn) {
        const inp = $(`[data-inline-factor="${CSS.escape(hintBtn.dataset.applyHint)}"]`);
        if (inp) inp.value = hintBtn.dataset.hintVal;
        return;
      }
      const confBtn = e.target.closest('[data-act-confirm]');
      if (confBtn) {
        const mvId = confBtn.dataset.actConfirm;
        const link = state.links[mvId];
        const inp = $(`[data-inline-factor="${CSS.escape(mvId)}"]`);
        const factor = inp ? parseNumber(inp.value) : (link?.mbFactor || 1);
        if (!factor || factor <= 0) { aviso('Define un factor válido mayor a 0 antes de confirmar.', true); return; }
        link.mbFactor = factor;
        link.status = 'confirmed';
        link.manual = true;
        const mb = mbById.get(link.moduleId);
        if (mb) {
          const ov = { unitType: link.targetUnit === 'KG' ? 'PESABLE' : (factor > 1 ? 'EMPAQUE' : 'UNIDAD'), factor, targetUnit: link.targetUnit || 'UND' };
          state.mbOverrides[mb.id] = ov;
          rememberMbOverride(mb, ov);
          rememberManualLink(mvById.get(mvId), mb, link);
        }
        buildConsolidatedRows();
        saveLocalState();
        renderActive();
        aviso('Relación confirmada.');
        return;
      }
      const saveMbBtn = e.target.closest('[data-save-mb-factor]');
      if (saveMbBtn) {
        const mbId = saveMbBtn.dataset.saveMbFactor;
        const inp = $(`[data-mb-only-factor="${CSS.escape(mbId)}"]`);
        const factor = parseNumber(inp?.value);
        if (!factor || factor <= 0) { aviso('Introduce un factor mayor a 0.', true); return; }
        const mb = mbById.get(mbId);
        const cls = mbClassified.get(mbId);
        const ov = { unitType: cls.unitType === 'PESABLE' ? 'PESABLE' : (factor > 1 ? 'EMPAQUE' : 'UNIDAD'), factor, targetUnit: cls.targetUnit };
        state.mbOverrides[mbId] = ov;
        rememberMbOverride(mb, ov);
        buildConsolidatedRows();
        saveLocalState();
        renderActive();
        aviso(`Factor ×${factor} guardado para ${mb.name}.`);
        return;
      }
      const editBtn = e.target.closest('[data-act-edit]');
      if (editBtn) { openRowModal(editBtn.dataset.actEdit); return; }

      const studioMv = e.target.closest('[data-act-studio-mv]');
      if (studioMv) { openInStudio({ mvId: studioMv.dataset.actStudioMv, mbId: studioMv.dataset.actStudioMb || null }); return; }

      const studioMb = e.target.closest('[data-act-studio-mb]');
      if (studioMb) { openInStudio({ mbId: studioMb.dataset.actStudioMb }); }
    });

    $('#savedUnifsList').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-edit-unif]');
      if (ed) { openInStudio({ unifId: ed.dataset.editUnif }); return; }
      const del = e.target.closest('[data-del-unif]');
      if (del) {
        const id = del.dataset.delUnif;
        state.unifications = state.unifications.filter((u) => u.id !== id);
        rulesMemory.unifications = (rulesMemory.unifications || []).filter((u) => u.id !== id);
        saveJSON(LS_RULES, rulesMemory);
        buildConsolidatedRows();
        saveLocalState();
        renderActive();
        aviso('Unificación eliminada; los SKUs regresaron a su estado individual.');
      }
    });

    $('#closeModal').addEventListener('click', closeModal);
    $('#cancelModal').addEventListener('click', closeModal);
    $('#confirmLink').addEventListener('click', saveModalChanges);
    $('#sendToStudioBtn').addEventListener('click', () => {
      if (!modalContext) return;
      const r = modalContext.row;
      closeModal();
      openInStudio({ mvId: r.mvId || null, mbId: r.mbId || null });
    });

    $('#exportQuick').addEventListener('click', exportExcel);
    $('#downloadXlsx').addEventListener('click', exportExcel);
    $('#downloadPdf').addEventListener('click', exportPdf);
    $('#downloadJson').addEventListener('click', exportJsonBackup);
    $('#importJsonFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!hydrateDataset(parsed)) throw new Error('Formato JSON no compatible.');
        runMatching(true);
        renderActive();
        aviso('Respaldo JSON restaurado correctamente.');
      } catch (err) { aviso(`Error al importar JSON: ${err.message}`, true); }
      e.target.value = '';
    });

    $('#saveGithub').addEventListener('click', () => { readGithubForm(); aviso('Configuración de GitHub guardada.'); });
    $('#testGithub').addEventListener('click', loadFromGithub);
    $('#publishGithub').addEventListener('click', publishToGithub);
    $('#forgetToken').addEventListener('click', () => { ghConfig.token = ''; saveJSON(LS_GH, ghConfig); renderGithubPanel(); aviso('Token eliminado de este navegador.'); });
  }

  async function init() {
    bindEvents();

    const local = loadJSON(LS_STATE, null);
    if (local && (local.moduleB?.length || local.mobilvendor?.length)) {
      hydrateDataset(local);
      runMatching(true);
      renderActive();
      return;
    }

    try {
      const r = await fetch('dataset.json', { cache: 'no-store' });
      if (r.ok) {
        const raw = await r.json();
        if (hydrateDataset(raw)) {
          runMatching(true);
          renderActive();
          return;
        }
      }
    } catch { /* sin dataset inicial */ }

    buildConsolidatedRows();
    renderActive();
    $('#dataStatus').textContent = 'Listo · Carga los Excel de Módulo B y MobilVendor';
  }

  init();
})();