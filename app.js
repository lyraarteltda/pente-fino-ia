/**
 * Pente-Fino IA — interface (Bancada de Metrologia).
 * O motor (pente-engine.js) lê os documentos, confere as regras, monta as mensagens da IA e confere o que ela
 * devolve; aqui ficam as três estações, o pdf.js (do próprio site, sob demanda), as chamadas à OpenRouter com a
 * chave do membro e a gravação no IndexedDB deste navegador.
 * Nada vai para servidor nosso: os documentos ficam no navegador; para a IA vão só os trechos de texto, com CPF,
 * cartões, senhas, chaves, e-mails e telefones ocultos.
 */
(function () {
  'use strict';
  var E = window.PenteEngine;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var SVGNS = 'http://www.w3.org/2000/svg';
  var MAX_DOCS = 200;

  var S = novoEstado();
  var bytesPorDoc = new Map();   // PDFs e fotos (só na memória) para transcrever páginas escaneadas
  var naoLidos = [];             // arquivos recusados nesta sessão
  var wired = false, salvando = null, ctrlAtual = null;
  var popTexto = '', popNome = '';  // procedimento escolhido (só na memória)
  var semFonte = [];             // itens que a IA sugeriu sem fonte no procedimento (só nesta sessão)
  var docAberto = null, abaAtual = 'doc', svgSeq = 0;

  function novoEstado() {
    return { versao: 1, padroes: [], padraoId: null, docs: [], historico: [], opcoes: { segundaLeitura: true, tom: 'direto', prazo: '' }, step: 1, meta: { modelo: '', quando: '', padraoId: '' } };
  }

  // ───────────────────────── utilidades
  var toastT = null;
  function toast(msg, erro) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast' + (erro ? ' is-error' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, erro ? 7000 : 4200);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svgEl(tag, attrs) { var e = document.createElementNS(SVGNS, tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }
  function icon(id) { var s = svgEl('svg', { 'aria-hidden': 'true' }); s.appendChild(svgEl('use', { href: '#' + id })); return s; }
  function fmt(n) { return Number(n || 0).toLocaleString('pt-BR'); }
  function dois(n) { return (n < 10 ? '0' : '') + n; }
  function pctTxt(p) { return p == null ? 'sem nota' : p + '%'; }
  /** Documento com itens por conferir não tem nota ainda: diz quantos itens já foram conferidos. */
  function notaDoc(p, s, curto) {
    if (s.pendentes) return (p.itens.length - s.pendentes) + ' de ' + p.itens.length + (curto ? ' conferidos' : ' itens conferidos');
    return (curto ? '' : 'conformidade ') + pctTxt(s.pct);
  }
  function linhaPor(p, d, s) {
    return 'Quem fez: ' + (E.clean(d.responsavel) || E.SEM_RESP) + ' · ' + notaDoc(p, s) + (d.resultado && d.resultado.modelo ? ' · IA: ' + ApiKeyManager.modelName(d.resultado.modelo) : ' · sem IA');
  }
  function dataHora(iso) { var d = new Date(iso); if (isNaN(d)) return ''; return dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + dois(d.getHours()) + 'h' + dois(d.getMinutes()); }
  function botao(texto, cls, iconId) { var b = el('button', cls); b.type = 'button'; if (iconId) b.appendChild(icon(iconId)); b.appendChild(document.createTextNode(texto)); return b; }
  function baixa(nome, conteudo, tipo) {
    var blob = conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }
  function copia(texto) {
    return (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject()).then(function () { toast('Copiado.'); }, function () { toast('Não deu para copiar aqui; selecione o texto e copie.', true); });
  }
  function armado(btn, textoArmado, acao) {
    if (btn._armado) { clearTimeout(btn._armado); btn._armado = 0; btn.textContent = btn._textoOriginal; acao(); return; }
    btn._textoOriginal = btn.textContent; btn.textContent = textoArmado;
    btn._armado = setTimeout(function () { btn._armado = 0; btn.textContent = btn._textoOriginal; }, 4000);
  }

  // ───────────────────────── IndexedDB (COR-061: confere o depósito depois de abrir)
  var DBN = 'pente-fino-ia', STORE = 'kv';
  function abreDB(tentou) {
    return new Promise(function (resolve) {
      if (!window.indexedDB) return resolve(null);
      var req;
      try { req = indexedDB.open(DBN, 1); } catch (e) { return resolve(null); }
      req.onupgradeneeded = function () { var db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE); };
      req.onsuccess = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.close();
          if (tentou) return resolve(null);
          var del = indexedDB.deleteDatabase(DBN);
          del.onsuccess = del.onerror = function () { abreDB(true).then(resolve); };
          return;
        }
        resolve(db);
      };
      req.onerror = function () { resolve(null); };
    });
  }
  var avisouGravacao = false;
  function dbPut(val) {
    return abreDB().then(function (db) {
      if (!db) throw new Error('sem IndexedDB');
      return new Promise(function (res, rej) { var tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(val, 'estado'); tx.oncomplete = function () { db.close(); res(); }; tx.onerror = function () { db.close(); rej(tx.error); }; });
    }).catch(function () { if (!avisouGravacao) { avisouGravacao = true; toast('Este navegador não deixou guardar o trabalho (modo privado ou sem espaço). Baixe o relatório antes de fechar a aba.', true); } });
  }
  function dbGet() {
    return abreDB().then(function (db) {
      if (!db) return null;
      return new Promise(function (res) { var tx = db.transaction(STORE, 'readonly'); var rq = tx.objectStore(STORE).get('estado'); rq.onsuccess = function () { db.close(); res(rq.result || null); }; rq.onerror = function () { db.close(); res(null); }; });
    }).catch(function () { return null; });
  }
  function dbLimpa() { return new Promise(function (res) { try { var d = indexedDB.deleteDatabase(DBN); d.onsuccess = d.onerror = d.onblocked = function () { res(); }; } catch (e) { res(); } }); }
  function salva() { clearTimeout(salvando); salvando = setTimeout(function () { dbPut(JSON.parse(JSON.stringify(S))); }, 350); }

  // ───────────────────────── pdf.js (do próprio site, sob demanda)
  var pdfjsP = null;
  function pdfjs() {
    if (!pdfjsP) {
      pdfjsP = import('./vendor/pdfjs/pdf.min.mjs').then(function (m) {
        m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
        return m;
      });
      pdfjsP.catch(function () { pdfjsP = null; });
    }
    return pdfjsP;
  }
  function abrePdf(bytes) {
    return pdfjs().then(function (lib) {
      var task = lib.getDocument({ data: bytes.slice(), useWasm: false, wasmUrl: new URL('vendor/pdfjs/wasm/', location.href).href, verbosity: 0,
        disableFontFace: true, useSystemFonts: false, isOffscreenCanvasSupported: false, stopAtErrors: false });
      return task.promise.then(function (pdf) { pdf.__task = task; return pdf; });
    });
  }
  function fechaPdf(pdf) {
    try { if (pdf && typeof pdf.destroy === 'function') return pdf.destroy(); if (pdf && pdf.__task && typeof pdf.__task.destroy === 'function') return pdf.__task.destroy(); } catch (e) { /* já fechado */ }
  }
  function extraiPdf(bytes, onPage) {
    return abrePdf(bytes).then(function (pdf) {
      var n = Math.min(pdf.numPages, 300), pages = [], chain = Promise.resolve();
      for (var p = 1; p <= n; p++) (function (num) {
        chain = chain.then(function () { return pdf.getPage(num); }).then(function (page) {
          return page.getTextContent().then(function (tc) {
            pages.push({ n: num, items: tc.items.filter(function (it) { return typeof it.str === 'string'; }).map(function (it) {
              var t = it.transform || [1, 0, 0, 1, 0, 0];
              return { s: it.str, x: t[4], y: t[5], size: Math.hypot(t[2], t[3]) || it.height || 10, w: it.width || 0, eol: !!it.hasEOL };
            }) });
            page.cleanup();
            if (onPage) onPage(num, n);
          });
        });
      })(p);
      return chain.then(function () { var total = pdf.numPages; fechaPdf(pdf); return { pages: pages, total: total }; }, function (e) { fechaPdf(pdf); throw e; });
    }, function (err) {
      if (err && /password/i.test(err.name + ' ' + err.message)) throw Object.assign(new Error('Este PDF está protegido por senha. Tire a senha e arraste de novo.'), { naoLido: true });
      throw Object.assign(new Error('Não deu para abrir este PDF (' + ((err && err.message) || 'arquivo danificado') + ').'), { naoLido: true });
    });
  }
  function paginaComoImagem(bytes, num) {
    return abrePdf(bytes).then(function (pdf) {
      return pdf.getPage(num).then(function (page) {
        var base = page.getViewport({ scale: 1 }), scale = Math.max(1, Math.min(2.6, 1500 / base.width));
        var vp = page.getViewport({ scale: scale }), canvas = document.createElement('canvas');
        canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
        var ctx = canvas.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        return page.render({ canvasContext: ctx, canvas: canvas, viewport: vp }).promise.then(function () {
          var url = canvas.toDataURL('image/jpeg', 0.82); // síncrono (COR-064)
          fechaPdf(pdf); canvas.width = canvas.height = 0;
          return url;
        });
      });
    });
  }
  function fotoComoImagem(bytes, nome) {
    var mime = /\.png$/i.test(nome) ? 'image/png' : /\.webp$/i.test(nome) ? 'image/webp' : 'image/jpeg';
    return createImageBitmap(new Blob([bytes], { type: mime })).then(function (bmp) {
      var scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
      var url = c.toDataURL('image/jpeg', 0.85); bmp.close(); c.width = c.height = 0; return url;
    });
  }
  var parseHTML = function (s) { return new DOMParser().parseFromString(s, 'text/html'); };
  /** Lê um arquivo (PDF passa pelo pdf.js antes). Devolve o documento do motor. */
  function leArquivo(nome, caminho, bytes, onPage) {
    var kind = E.detectKind(nome, bytes);
    if (kind === 'pdf') {
      return extraiPdf(bytes, onPage).then(function (r) {
        return E.lerDocumento(caminho, bytes, { pdfPages: r.pages }).then(function (doc) {
          if (r.total > r.pages.length) doc.avisos.push('O PDF tem ' + r.total + ' páginas; foram lidas as ' + r.pages.length + ' primeiras.');
          return { doc: doc, kind: kind };
        });
      });
    }
    return E.lerDocumento(caminho, bytes, { parseHTML: parseHTML }).then(function (doc) { return { doc: doc, kind: kind }; });
  }

  // ───────────────────────── OpenRouter (chave do membro)
  function temChave() { return !!(window.ApiKeyManager && ApiKeyManager.hasKey()); }
  function cliente() {
    var active = ApiKeyManager.getActiveKey();
    return E.makeOpenRouter({
      key: active.key, referer: location.origin, title: 'Pente-Fino IA - Maestros da IA', timeoutMs: 170000,
      limiter: function (fn) {
        return RateLimiter.executeWithLimit('openrouter', fn).then(function (r) {
          if (r === null) throw Object.assign(new Error('Muitas chamadas em pouco tempo. Espere um minuto e continue.'), { fatal: true });
          return r;
        });
      }
    });
  }
  function pedeChave(motivo) {
    toast(motivo || 'Esta parte usa IA: cole a sua chave da OpenRouter em «Chave e modelo».', true);
    var b = $('#manage-keys-btn'); if (b) b.click();
  }
  function nomeModelo() { return ApiKeyManager.modelName(ApiKeyManager.getModel()) + (E.ehGratis(ApiKeyManager.getModel()) ? ' (grátis)' : ''); }
  function atualizaChip() {
    var lab = $('#key-chip-label'), b = $('#manage-keys-btn'); if (!lab) return;
    lab.textContent = temChave() ? nomeModelo() : 'Sem chave · colocar';
    if (b) b.classList.toggle('sem-chave', !temChave());
  }

  // ───────────────────────── navegação entre as estações
  function padraoAtual() { for (var i = 0; i < S.padroes.length; i++) if (S.padroes[i].id === S.padraoId) return S.padroes[i]; return null; }
  function validaPadrao(p) {
    if (!p) return 'Escolha ou crie um padrão.';
    if (!p.itens.length) return 'O padrão precisa de pelo menos um item.';
    for (var i = 0; i < p.itens.length; i++) {
      var it = p.itens[i];
      if (!E.clean(it.texto)) return 'O item ' + (i + 1) + ' está sem texto.';
      if (it.tipo === 'regra') {
        var d = E.REGRAS[it.regra && it.regra.tipo];
        if (!d) return 'O item ' + (i + 1) + ' está sem regra escolhida.';
        if (d.param === 'texto' && !E.alternativas(it.regra.param).length) return 'O item ' + (i + 1) + ' precisa do texto da regra «' + d.nome + '».';
        if (d.param === 'numero' && !(parseInt(it.regra.param, 10) > 0)) return 'O item ' + (i + 1) + ' precisa do número de palavras.';
      }
    }
    return '';
  }
  function temResultado() { var p = padraoAtual(); return !!p && S.docs.some(function (d) { return d.resultado && d.resultado.padraoId === p.id; }); }
  function podeIr(step) { if (step === 1) return true; if (step === 2) return !validaPadrao(padraoAtual()); return step === 3 && temResultado(); }
  function atualizaTabs() {
    $$('.station-tab').forEach(function (t) {
      var n = parseInt(t.getAttribute('data-step'), 10);
      t.disabled = !podeIr(n);
      if (n === S.step) t.setAttribute('aria-current', 'step'); else t.removeAttribute('aria-current');
    });
  }
  function irPara(step, semRolar) {
    if (!podeIr(step)) step = podeIr(2) ? 2 : 1;
    S.step = step;
    $$('[data-step-panel]').forEach(function (p) { p.hidden = parseInt(p.getAttribute('data-step-panel'), 10) !== step; });
    atualizaTabs();
    if (step === 1) renderPadrao(); else if (step === 2) renderLote(); else renderConferencia();
    if (!semRolar) { var h = $('#step-' + step + ' .station-head'); if (h) { try { h.scrollIntoView({ block: 'start' }); } catch (e) { window.scrollTo(0, 0); } } }
    salva();
  }

  // ───────────────────────── o pente de rosca (assinatura)
  /** laminas = [{n, st}] · st: cumprido|parcial|faltando|sem_prova|pendente|neutro (ou ok/falta para o lote) */
  function desenhaPente(container, laminas) {
    if (!container) return;
    container.textContent = '';
    var n = laminas.length; if (!n) return;
    var seq = ++svgSeq, L = 440, px = 40, W = px + L + 26;
    var spread = Math.min(46, 4.4 * (n - 1)), half = spread / 2;
    var H = Math.round(2 * L * Math.sin(half * Math.PI / 180) + 76), py = H / 2;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, focusable: 'false' });
    var defs = svgEl('defs', {});
    var lg = svgEl('linearGradient', { id: 'pf-aco-' + seq, x1: '0', y1: '0', x2: '0', y2: '1' });
    [['0', '#f3f4f5'], ['.45', '#cfd3d6'], ['1', '#9ea4aa']].forEach(function (s) { lg.appendChild(svgEl('stop', { offset: s[0], 'stop-color': s[1] })); });
    var pat = svgEl('pattern', { id: 'pf-hach-' + seq, width: '7', height: '7', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    pat.appendChild(svgEl('rect', { width: '7', height: '7', fill: '#fbfbf8' }));
    pat.appendChild(svgEl('rect', { width: '3', height: '7', fill: '#2140b8' }));
    defs.appendChild(lg); defs.appendChild(pat); svg.appendChild(defs);
    var passoTxt = n > 1 ? spread / (n - 1) : 99;
    laminas.forEach(function (lam, i) {
      var ang = n > 1 ? -half + spread * i / (n - 1) : 0;
      var g = svgEl('g', { transform: 'rotate(' + ang.toFixed(2) + ' ' + px + ' ' + py + ')' });
      var x1 = px + L - 70, x2 = px + L;
      g.appendChild(svgEl('path', { d: 'M' + px + ' ' + (py - 12) + ' L' + x1 + ' ' + (py - 8) + ' L' + x2 + ' ' + (py - 3) + ' L' + x2 + ' ' + (py + 3) + ' L' + x1 + ' ' + (py + 8) + ' L' + px + ' ' + (py + 12) + ' Z', fill: 'url(#pf-aco-' + seq + ')', stroke: '#565c62', 'stroke-width': '1' }));
      // os fios de rosca (passo diferente em cada lâmina, como num pente de verdade)
      var passo = 5 + (i % 4) * 1.6, d = 'M' + (x1 - 120) + ' ' + (py - 8.6), x = x1 - 120, alto = true;
      while (x < x1 - 4) { x += passo / 2; d += ' L' + x.toFixed(1) + ' ' + (alto ? py - 13 : py - 8.6); alto = !alto; }
      g.appendChild(svgEl('path', { d: d, fill: 'none', stroke: '#4d5359', 'stroke-width': '1.3' }));
      var st = lam.st || 'neutro';
      var ponta = svgEl('path', { d: 'M' + x1 + ' ' + (py - 8) + ' L' + x2 + ' ' + (py - 3) + ' L' + x2 + ' ' + (py + 3) + ' L' + x1 + ' ' + (py + 8) + ' Z', 'class': 'lam-svg-ponta st-' + st });
      if (st === 'sem_prova') ponta.setAttribute('fill', 'url(#pf-hach-' + seq + ')');
      g.appendChild(ponta);
      if (passoTxt >= 2.4 || i % 2 === 0) {
        var t = svgEl('text', { x: String(x1 - 150), y: String(py + 6), 'class': 'lam-svg-num' });
        t.textContent = dois(lam.n);
        g.appendChild(t);
      }
      svg.appendChild(g);
    });
    svg.appendChild(svgEl('circle', { cx: String(px), cy: String(py), r: '24', fill: 'url(#pf-aco-' + seq + ')', stroke: '#3f454b', 'stroke-width': '1.6' }));
    svg.appendChild(svgEl('circle', { cx: String(px), cy: String(py), r: '8', fill: '#2b2e32' }));
    svg.appendChild(svgEl('path', { d: 'M' + (px - 6) + ' ' + (py - 3) + ' L' + (px + 6) + ' ' + (py + 3), stroke: '#c3c7cb', 'stroke-width': '2' }));
    container.appendChild(svg);
  }
  function desenhaPaquimetro(container, pct) {
    if (!container) return;
    container.textContent = '';
    // desenhado na largura real da tela (entre 260 e 640): no celular os números da escala saem em 1:1, não encolhidos
    var largura = Math.round(container.clientWidth || 640);
    var seq = ++svgSeq, W = Math.max(260, Math.min(640, largura)), H = 172, x0 = 74, x1 = W - 62, v = pct == null ? 0 : Math.max(0, Math.min(100, pct)), xs = x0 + (x1 - x0) * v / 100;
    // rótulo a cada 10, 20 ou 50 conforme o espaço: «90» e «100» em 18 px pedem 31 unidades entre si
    var porDez = (x1 - x0) / 10, passoNum = porDez >= 31 ? 10 : porDez >= 15.5 ? 20 : 50;
    container.setAttribute('data-largura', String(W));
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, focusable: 'false', 'aria-hidden': 'true' });
    var defs = svgEl('defs', {}), lg = svgEl('linearGradient', { id: 'pf-viga-' + seq, x1: '0', y1: '0', x2: '0', y2: '1' });
    [['0', '#f4f5f6'], ['.5', '#d2d6d9'], ['1', '#a7adb2']].forEach(function (s) { lg.appendChild(svgEl('stop', { offset: s[0], 'stop-color': s[1] })); });
    defs.appendChild(lg); svg.appendChild(defs);
    var aco = 'url(#pf-viga-' + seq + ')';
    // mordente fixo e viga com a escala
    svg.appendChild(svgEl('path', { d: 'M20 34 L' + (x0 - 4) + ' 34 L' + (x0 - 4) + ' 156 L' + (x0 - 22) + ' 156 L' + (x0 - 30) + ' 94 L20 94 Z', fill: aco, stroke: '#474c52' }));
    svg.appendChild(svgEl('rect', { x: String(x0 - 4), y: '34', width: String(W - x0 - 10), height: '44', fill: aco, stroke: '#565c62' }));
    for (var k = 0; k <= 100; k += 2) {
      var x = x0 + (x1 - x0) * k / 100, alto = k % 10 === 0 ? 18 : 8;
      svg.appendChild(svgEl('line', { x1: x.toFixed(1), y1: '78', x2: x.toFixed(1), y2: String(78 - alto), stroke: '#121314', 'stroke-width': k % 10 === 0 ? '1.6' : '1' }));
      if (k % passoNum === 0) { var t = svgEl('text', { x: (k === 0 ? x + 2 : x).toFixed(1), y: '52', 'text-anchor': k === 0 ? 'start' : 'middle', 'class': 'paq-num' }); t.textContent = String(k); svg.appendChild(t); }
    }
    // cursor (mordente móvel) na leitura
    svg.appendChild(svgEl('path', { d: 'M' + (xs - 2) + ' 78 L' + (xs - 2) + ' 156 L' + (xs + 18) + ' 156 L' + (xs + 26) + ' 100 L' + (xs + 56) + ' 100 L' + (xs + 56) + ' 78 Z', fill: aco, stroke: '#3f454b', 'stroke-width': '1.4' }));
    svg.appendChild(svgEl('rect', { x: String(xs - 2), y: '26', width: '58', height: '8', fill: aco, stroke: '#3f454b' }));
    svg.appendChild(svgEl('line', { x1: xs.toFixed(1), y1: '22', x2: xs.toFixed(1), y2: '160', stroke: '#2140b8', 'stroke-width': '3' }));
    container.setAttribute('aria-label', 'Paquímetro: conformidade do lote em ' + pctTxt(pct));
    container.appendChild(svg);
  }

  // ───────────────────────── estação 01: o padrão
  function nomeUnico(nome) {
    var base = E.clean(nome) || 'Meu padrão', n = 2, out = base;
    var usados = {}; S.padroes.forEach(function (p) { usados[p.nome.toLowerCase()] = true; });
    while (usados[out.toLowerCase()]) { out = base + ' (' + n + ')'; n++; }
    return out;
  }
  function marcaEdicao(p) {
    if (p.usadoEm === p.versao) p.versao++;
    p.editadoEm = E.hoje();
    atualizaResumoPadrao(p); atualizaTabs(); salva();
  }
  function botaoPadrao(num, nome, meta) {
    var li = el('li'), b = el('button'); b.type = 'button';
    b.appendChild(el('span', 'lp-num', num)); b.appendChild(el('span', 'lp-nome', nome)); b.appendChild(el('span', 'lp-meta', meta));
    li.appendChild(b); return { li: li, b: b };
  }
  function renderListas() {
    var ul = $('#meus-padroes'); ul.textContent = '';
    if (!S.padroes.length) ul.appendChild(el('li', 'lista-vazia', 'Nenhum ainda. Escolha um modelo pronto para começar.'));
    S.padroes.forEach(function (p, i) {
      var x = botaoPadrao(dois(i + 1), p.nome, (E.TIPOS_DOC[p.tipoDoc] || '') + ' · ' + E.plural(p.itens.length, 'item', 'itens') + ' · versão ' + p.versao);
      x.b.setAttribute('aria-pressed', p.id === S.padraoId ? 'true' : 'false');
      x.b.addEventListener('click', function () { S.padraoId = p.id; semFonte = []; renderPadrao(); atualizaTabs(); salva(); });
      ul.appendChild(x.li);
    });
    var um = $('#modelos'); um.textContent = '';
    Object.keys(E.MODELOS).forEach(function (k, i) {
      var m = E.MODELOS[k], nr = m.itens.filter(function (it) { return it.tipo === 'regra'; }).length;
      var x = botaoPadrao('M' + (i + 1), m.nome, E.plural(m.itens.length, 'item', 'itens') + ' · ' + nr + ' por regra, sem IA');
      x.b.addEventListener('click', function () {
        var cl = E.checklistDoModelo(k); cl.nome = nomeUnico(cl.nome);
        S.padroes.unshift(cl); S.padraoId = cl.id; semFonte = [];
        renderPadrao(); atualizaTabs(); salva();
        toast('Modelo copiado para «Seus padrões». Ajuste à vontade.');
        var nome = $('#pad-nome'); if (nome) nome.focus();
      });
      um.appendChild(x.li);
    });
  }
  function atualizaResumoPadrao(p) {
    var r = $('#pad-resumo'); if (!r || !p) return;
    var nr = E.itensRegra(p).length, nj = p.itens.length - nr;
    r.textContent = E.plural(p.itens.length, 'item', 'itens') + ': ' + nj + ' conferido' + (nj === 1 ? '' : 's') + ' pela IA e ' + nr + ' por regra, sem IA. Versão ' + p.versao + '.';
    desenhaPente($('#pente-padrao'), p.itens.map(function (it, i) { return { n: i + 1, st: 'neutro' }; }));
  }
  function renderPadrao() {
    renderListas();
    var p = padraoAtual();
    $('#editor-vazio').hidden = !!p; $('#editor-corpo').hidden = !p;
    $('#pad-erro').textContent = '';
    if (!p) return;
    $('#pad-nome').value = p.nome;
    var sel = $('#pad-tipo'); sel.textContent = '';
    Object.keys(E.TIPOS_DOC).forEach(function (k) { var o = el('option', null, E.TIPOS_DOC[k]); o.value = k; if (k === p.tipoDoc) o.selected = true; sel.appendChild(o); });
    renderLaminas(p);
    renderSemFonte(p);
    atualizaResumoPadrao(p);
  }
  function renderLaminas(p, focoId) {
    var ol = $('#laminas'); ol.textContent = '';
    p.itens.forEach(function (it, i) { ol.appendChild(lamina(p, it, i)); });
    $('#item-add').disabled = p.itens.length >= E.MAX_ITENS;
    if (focoId) { var f = document.getElementById(focoId); if (f) try { f.focus({ preventScroll: false }); } catch (e) {} }
  }
  function lamina(p, it, i) {
    var li = el('li', 'lamina'), base = 'it-' + it.id;
    li.appendChild(el('span', 'lam-num', dois(i + 1)));
    var c = el('div', 'lam-corpo');
    var linha = el('div', 'lam-linha');
    var g1 = el('div', 'form-group'), l1 = el('label', null, 'Item ' + (i + 1)); l1.setAttribute('for', base + '-texto');
    var inp = el('input'); inp.type = 'text'; inp.id = base + '-texto'; inp.maxLength = 120; inp.value = it.texto; inp.autocomplete = 'off';
    var sugT = 0;
    inp.addEventListener('input', function () { it.texto = inp.value; marcaEdicao(p); clearTimeout(sugT); sugT = setTimeout(pintaSug, 250); });
    g1.appendChild(l1); g1.appendChild(inp);
    var g2 = el('div', 'form-group'), l2 = el('label', null, 'Peso'); l2.setAttribute('for', base + '-peso');
    var sp = el('select'); sp.id = base + '-peso';
    Object.keys(E.PESOS).forEach(function (k) { var o = el('option', null, E.NOME_PESO[k]); o.value = k; if (k === it.peso) o.selected = true; sp.appendChild(o); });
    sp.addEventListener('change', function () { it.peso = sp.value; marcaEdicao(p); });
    g2.appendChild(l2); g2.appendChild(sp);
    linha.appendChild(g1); linha.appendChild(g2); c.appendChild(linha);
    var g3 = el('div', 'form-group'), l3 = el('label', null, 'Como conferir'); l3.setAttribute('for', base + '-como');
    var ta = el('textarea'); ta.id = base + '-como'; ta.rows = 2; ta.maxLength = 300; ta.value = it.como || ''; ta.style.minHeight = '72px';
    ta.addEventListener('input', function () { it.como = ta.value; marcaEdicao(p); });
    g3.appendChild(l3); g3.appendChild(ta); c.appendChild(g3);
    // quem confere
    var gq = el('div'), lq = el('span', 'lam-label', 'Quem confere'); lq.id = base + '-quem';
    var seg = el('div', 'lam-tipo'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-labelledby', base + '-quem');
    [['julgamento', 'A IA (julgamento)'], ['regra', 'Uma regra, sem IA']].forEach(function (op) {
      var b = el('button', null, op[1]); b.type = 'button'; b.id = base + '-tipo-' + op[0];
      b.setAttribute('aria-pressed', it.tipo === op[0] ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (it.tipo === op[0]) return;
        it.tipo = op[0];
        if (op[0] === 'regra' && !(it.regra && E.REGRAS[it.regra.tipo])) it.regra = E.sugereRegra(it.texto) || { tipo: 'frase', param: '' };
        marcaEdicao(p); renderLaminas(p, b.id);
      });
      seg.appendChild(b);
    });
    gq.appendChild(lq); gq.appendChild(seg); c.appendChild(gq);
    if (it.tipo === 'regra') {
      var rg = el('div', 'lam-regra');
      var g4 = el('div', 'form-group'), l4 = el('label', null, 'Regra'); l4.setAttribute('for', base + '-regra');
      var sr = el('select'); sr.id = base + '-regra';
      Object.keys(E.REGRAS).forEach(function (k) { var o = el('option', null, E.REGRAS[k].nome); o.value = k; if (it.regra && k === it.regra.tipo) o.selected = true; sr.appendChild(o); });
      sr.addEventListener('change', function () { it.regra = { tipo: sr.value, param: '' }; marcaEdicao(p); renderLaminas(p, sr.id); });
      g4.appendChild(l4); g4.appendChild(sr); rg.appendChild(g4);
      var def = E.REGRAS[it.regra && it.regra.tipo];
      if (def && def.param) {
        var g5 = el('div', 'form-group'), l5 = el('label', null, def.param === 'numero' ? 'Número de palavras' : 'Frases (separe com |)'); l5.setAttribute('for', base + '-param');
        var ip = el('input'); ip.type = 'text'; ip.id = base + '-param'; ip.maxLength = 300; ip.value = it.regra.param || ''; ip.placeholder = def.dica || ''; ip.autocomplete = 'off';
        if (def.param === 'numero') ip.inputMode = 'numeric';
        ip.addEventListener('input', function () { it.regra.param = ip.value; marcaEdicao(p); });
        g5.appendChild(l5); g5.appendChild(ip); rg.appendChild(g5);
      }
      c.appendChild(rg);
    }
    // sugestão de regra (só para item de julgamento): atualizada no lugar enquanto o texto muda, sem redesenhar o pente
    var sugBox = el('div', 'lam-sug-box');
    function pintaSug() {
      sugBox.textContent = '';
      if (it.tipo !== 'julgamento') return;
      var sug = E.sugereRegra(it.texto);
      if (!sug) return;
      var bs = botao('Sugestão: conferir pela regra «' + E.REGRAS[sug.tipo].nome + '» (sem IA)', 'btn-ghost lam-sugestao');
      bs.addEventListener('click', function () { it.tipo = 'regra'; it.regra = E.sugereRegra(it.texto) || sug; marcaEdicao(p); renderLaminas(p, base + '-regra'); });
      sugBox.appendChild(bs);
    }
    pintaSug();
    c.appendChild(sugBox);
    if (it.fonte) c.appendChild(el('p', 'lam-fonte', 'Do seu procedimento: «' + it.fonte + '»'));
    var ac = el('div', 'lam-acoes');
    var up = el('button', 'btn-icon'); up.type = 'button'; up.appendChild(icon('i-seta-cima')); up.setAttribute('aria-label', 'Subir o item ' + (i + 1)); up.id = base + '-up'; up.disabled = i === 0;
    up.addEventListener('click', function () { move(p, i, -1, up.id); });
    var dn = el('button', 'btn-icon'); dn.type = 'button'; dn.appendChild(icon('i-seta-baixo')); dn.setAttribute('aria-label', 'Descer o item ' + (i + 1)); dn.id = base + '-dn'; dn.disabled = i === p.itens.length - 1;
    dn.addEventListener('click', function () { move(p, i, 1, dn.id); });
    var rm = botao('Tirar o item', 'btn-ghost danger', 'i-trash');
    rm.addEventListener('click', function () { armado(rm, 'Toque de novo para tirar', function () { p.itens.splice(i, 1); marcaEdicao(p); renderLaminas(p); }); });
    ac.appendChild(up); ac.appendChild(dn); ac.appendChild(el('span', 'spacer')); ac.appendChild(rm);
    c.appendChild(ac);
    li.appendChild(c);
    return li;
  }
  function move(p, i, d, focoId) {
    var j = i + d; if (j < 0 || j >= p.itens.length) return;
    var t = p.itens[i]; p.itens[i] = p.itens[j]; p.itens[j] = t;
    marcaEdicao(p);
    var novoFoco = focoId.replace(/-(up|dn)$/, '') === 'it-' + t.id ? focoId : focoId;
    renderLaminas(p, novoFoco);
    var f = document.getElementById(novoFoco); if (f && f.disabled) { var other = document.getElementById(novoFoco.replace(/-(up|dn)$/, function (m) { return m === '-up' ? '-dn' : '-up'; })); if (other) other.focus(); }
  }
  function renderSemFonte(p) {
    var box = $('#sem-fonte'), ul = $('#sem-fonte-lista');
    box.hidden = !semFonte.length; ul.textContent = '';
    semFonte.forEach(function (it, k) {
      var li = el('li'); li.appendChild(el('span', null, it.texto + (it.fonteIA ? ' (a IA citou: «' + E.clip(it.fonteIA, 120) + '»)' : '')));
      var b = botao('Incluir mesmo assim', 'btn-secondary', 'i-plus');
      b.addEventListener('click', function () {
        if (p.itens.length >= E.MAX_ITENS) { toast('O padrão já tem ' + E.MAX_ITENS + ' itens, o máximo.', true); return; }
        var novo = Object.assign({}, it); delete novo.fonteIA; novo.id = E.novoId('i');
        p.itens.push(novo); semFonte.splice(k, 1); marcaEdicao(p); renderPadrao();
      });
      li.appendChild(b); ul.appendChild(li);
    });
  }
  function seguirParaLote() {
    var p = padraoAtual(), erro = validaPadrao(p);
    $('#pad-erro').textContent = erro;
    if (erro) { var alvo = $('#laminas input, #pad-nome'); if (alvo) alvo.focus(); return; }
    irPara(2);
  }
  // procedimento → padrão com a IA
  function escolheProcedimento(file) {
    if (!file) return;
    var st = $('#pop-status'); st.textContent = 'Lendo ' + file.name + '…';
    popTexto = ''; popNome = ''; $('#pop-btn').disabled = true; $('#pop-arquivo').hidden = true;
    file.arrayBuffer().then(function (b) {
      var bytes = new Uint8Array(b);
      if (bytes.length > 40 * 1024 * 1024) throw new Error('Arquivo grande demais (mais de 40 MB).');
      return leArquivo(file.name, file.name, bytes);
    }).then(function (r) {
      if (r.doc.semTexto || r.doc.palavras < 20) throw new Error('Não achei texto neste arquivo (talvez seja escaneado). Use um PDF com texto, um Word ou cole o procedimento num .txt.');
      popTexto = r.doc.texto; popNome = file.name;
      var pa = $('#pop-arquivo'); pa.hidden = false; pa.textContent = file.name + ' · ' + fmt(r.doc.palavras) + ' palavras';
      st.textContent = temChave() ? 'Pronto. Escolha o tipo de documento e peça o padrão.' : 'Pronto. Para a IA escrever o padrão, coloque a sua chave em «Chave e modelo».';
      $('#pop-btn').disabled = false;
    }).catch(function (e) { st.textContent = (e && e.message) || 'Não deu para ler este arquivo.'; });
  }
  function padraoDoProcedimento() {
    if (!popTexto) return;
    if (!temChave()) { pedeChave('Escrever o padrão a partir do procedimento usa IA: cole a sua chave da OpenRouter.'); return; }
    var st = $('#pop-status'), btn = $('#pop-btn'), tipo = $('#pop-tipo').value;
    btn.disabled = true; st.textContent = 'A IA está lendo o procedimento e escrevendo os itens…';
    ctrlAtual = new AbortController();
    cliente().chatJSON({ model: ApiKeyManager.getModel(), messages: E.extraiPadraoMessages(popTexto, tipo, popNome), temperature: 0.2, maxTokens: 6000, signal: ctrlAtual.signal,
      onWait: function (ms) { st.textContent = 'O modelo pediu um tempo (limite de uso). Tentando de novo em ' + Math.round(ms / 1000) + ' s…'; } })
      .then(function (r) {
        var res = E.parsePadraoExtraido(r.obj, popTexto, tipo);
        var cl = res.checklist; cl.nome = nomeUnico(cl.nome);
        S.padroes.unshift(cl); S.padraoId = cl.id; semFonte = res.semFonte;
        st.textContent = E.plural(cl.itens.length, 'item com fonte no seu procedimento', 'itens com fonte no seu procedimento') + (semFonte.length ? '; ' + E.plural(semFonte.length, 'sugestão ficou de fora', 'sugestões ficaram de fora') + ' (sem fonte).' : '.');
        renderPadrao(); atualizaTabs(); salva();
        if (!cl.itens.length) $('#pad-erro').textContent = 'A IA não achou itens com fonte no seu procedimento. Veja o quadro «A IA sugeriu, mas não achei no seu procedimento» ou escreva os itens.';
      }).catch(function (e) { if (!(e && e.aborted)) st.textContent = (e && e.message) || 'A IA não respondeu.'; })
      .then(function () { btn.disabled = !popTexto; ctrlAtual = null; });
  }
  function importaPadrao(file) {
    if (!file) return;
    file.text().then(function (t) {
      var obj; try { obj = JSON.parse(t); } catch (e) { throw new Error('Este arquivo não é um padrão do Pente-Fino (.json).'); }
      var r = E.normalizaChecklist(obj);
      if (!r.ok) throw new Error(r.erros.join(' '));
      var cl = r.checklist;
      if (S.padroes.some(function (p) { return p.id === cl.id; })) cl.id = E.novoId('p');
      cl.nome = nomeUnico(cl.nome); cl.origem = 'importado';
      S.padroes.unshift(cl); S.padraoId = cl.id; semFonte = [];
      renderPadrao(); atualizaTabs(); salva();
      toast('Padrão importado: ' + E.plural(cl.itens.length, 'item', 'itens') + '.' + (r.avisos.length ? ' ' + r.avisos[0] : ''), !!r.avisos.length);
    }).catch(function (e) { toast(e.message || 'Não deu para abrir o padrão.', true); });
  }
  function baixaPadrao() {
    var p = padraoAtual(); if (!p) return;
    var erro = validaPadrao(p); if (erro) { $('#pad-erro').textContent = erro; return; }
    baixa('padrao-' + E.slugify(p.nome, 40) + '.json', E.checklistParaArquivo(p), 'application/json');
  }
  function baixaSkill() {
    var p = padraoAtual(); if (!p) return;
    var erro = validaPadrao(p); if (erro) { $('#pad-erro').textContent = erro; toast(erro, true); return; }
    var s = E.skillMd(p);
    baixa(s.pasta + '.zip', new Blob([E.writeZip([{ path: s.pasta + '/SKILL.md', data: s.conteudo }])], { type: 'application/zip' }));
    toast('Skill baixada. Descompacte dentro de .claude/skills/ do seu projeto e o Claude Code passa a conferir com o mesmo padrão.');
  }

  // ───────────────────────── estação 02: o lote
  function itemDeArquivo(file, caminho) { return { name: caminho || file.webkitRelativePath || file.name, getBytes: function () { return file.arrayBuffer().then(function (b) { return new Uint8Array(b); }); } }; }
  function status(msg) { var s = $('#drop-status'); if (s) s.textContent = msg; }
  function adicionar(items) {
    if (!items.length) return Promise.resolve();
    var vagas = MAX_DOCS - S.docs.length;
    if (vagas <= 0) { toast('O lote já tem ' + MAX_DOCS + ' documentos, o máximo. Confira este e comece um lote novo.', true); return Promise.resolve(); }
    if (items.length > vagas) { toast('Cabem mais ' + vagas + ' documentos neste lote; li os ' + vagas + ' primeiros.', true); items = items.slice(0, vagas); }
    var i = 0, novos = 0, repetidos = 0, religados = 0, pastas = {}, chain = Promise.resolve();
    naoLidos = [];
    items.forEach(function (it) {
      chain = chain.then(function () {
        i++;
        var nome = String(it.name).replace(/^.*\//, '');
        if (/^\./.test(nome) || /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(it.name)) return;
        status('Lendo ' + nome + ' (' + i + ' de ' + items.length + ')…');
        return it.getBytes().then(function (bytes) {
          if (bytes.length > 80 * 1024 * 1024) throw Object.assign(new Error('Arquivo grande demais (mais de 80 MB). Divida em partes.'), { naoLido: true });
          return leArquivo(nome, it.name, bytes, function (p, n) { status('Lendo ' + nome + ': página ' + p + ' de ' + n + '…'); }).then(function (r) {
            var doc = r.doc;
            var existente = S.docs.filter(function (d) { return d.hashFonte && d.hashFonte === doc.hashFonte; })[0];
            if (existente) {
              // o mesmo arquivo de novo: se ele tem página escaneada por transcrever, os bytes voltam para a memória
              if ((r.kind === 'pdf' || r.kind === 'imagem') && (existente.pendentesOCR || []).length && !bytesPorDoc.has(existente.id)) { bytesPorDoc.set(existente.id, { bytes: bytes, kind: r.kind }); religados++; }
              else repetidos++;
              return;
            }
            if ((r.kind === 'pdf' || r.kind === 'imagem') && doc.pendentesOCR.length) bytesPorDoc.set(doc.id, { bytes: bytes, kind: r.kind });
            if (doc.responsavel) pastas[doc.responsavel] = (pastas[doc.responsavel] || 0) + 1;
            S.docs.push(doc); novos++;
          });
        }).catch(function (err) { naoLidos.push({ nome: nome, motivo: (err && err.message) || 'Erro ao ler o arquivo.' }); });
      });
    });
    return chain.then(function () {
      var partes = [];
      if (novos) partes.push(E.plural(novos, 'documento entrou no lote', 'documentos entraram no lote') + '.');
      var ps = Object.keys(pastas);
      if (ps.length) partes.push('Quem fez, pelo nome da pasta: ' + ps.map(function (k) { return k + ' (' + pastas[k] + ')'; }).join(', ') + '. Confira na tabela.');
      if (repetidos) partes.push(E.plural(repetidos, 'arquivo já estava no lote', 'arquivos já estavam no lote') + ' e não entrou de novo.');
      if (religados) partes.push(E.plural(religados, 'arquivo escaneado já estava no lote', 'arquivos escaneados já estavam no lote') + ': agora dá para transcrever as páginas.');
      if (naoLidos.length) partes.push(naoLidos.map(function (x) { return x.nome + ': ' + x.motivo; }).join(' '));
      status(partes.join(' ') || 'Nenhum documento novo.');
      renderLote(); atualizaTabs(); salva();
    });
  }
  function lerEntrada(entry, prefix) {
    return new Promise(function (resolve) {
      if (entry.isFile) entry.file(function (f) { resolve([itemDeArquivo(f, prefix + f.name)]); }, function () { resolve([]); });
      else if (entry.isDirectory) {
        var reader = entry.createReader(), all = [];
        (function lote() {
          reader.readEntries(function (ents) {
            if (!ents.length) { Promise.all(all.map(function (e2) { return lerEntrada(e2, prefix + entry.name + '/'); })).then(function (arrs) { resolve([].concat.apply([], arrs)); }); return; }
            all = all.concat(Array.prototype.slice.call(ents)); lote();
          }, function () { resolve([]); });
        })();
      } else resolve([]);
    });
  }
  function onDrop(ev) {
    ev.preventDefault(); $('#dropzone').classList.remove('is-over');
    var dt = ev.dataTransfer; if (!dt) return;
    var entries = []; if (dt.items) for (var i = 0; i < dt.items.length; i++) { var en = dt.items[i].webkitGetAsEntry && dt.items[i].webkitGetAsEntry(); if (en) entries.push(en); }
    if (entries.length) Promise.all(entries.map(function (en2) { return lerEntrada(en2, ''); })).then(function (arrs) { adicionar([].concat.apply([], arrs)); });
    else adicionar(Array.prototype.slice.call(dt.files || []).map(function (f) { return itemDeArquivo(f); }));
  }
  function colar() {
    var t = $('#colar-texto').value, nome = $('#colar-nome').value.trim() || 'Texto colado ' + (S.docs.length + 1);
    if (!t.trim()) { toast('Cole o texto antes.', true); $('#colar-texto').focus(); return; }
    if (S.docs.length >= MAX_DOCS) { toast('O lote já tem ' + MAX_DOCS + ' documentos, o máximo.', true); return; }
    var doc = E.docDeTexto(nome, t, $('#colar-resp').value);
    doc.hashFonte = E.hash53(t) + '.colado';
    if (S.docs.some(function (d) { return d.hashFonte === doc.hashFonte; })) { toast('Este texto já está no lote.', true); return; }
    S.docs.push(doc);
    $('#colar-texto').value = ''; $('#colar-nome').value = '';
    status('«' + doc.nome + '» entrou no lote.');
    renderLote(); atualizaTabs(); salva();
  }
  function pessoasDoLote() {
    var vistos = {}, out = [];
    S.docs.forEach(function (d) { var n = E.clean(d.responsavel); if (n && !vistos[n.toLowerCase()]) { vistos[n.toLowerCase()] = true; out.push(n); } });
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }
  function renderDatalist() {
    var dl = $('#pessoas-lista'); dl.textContent = '';
    pessoasDoLote().forEach(function (n) { var o = el('option'); o.value = n; dl.appendChild(o); });
  }
  function renderLote() {
    var tb = $('#lote-tabela tbody'); tb.textContent = '';
    $('#lote-vazio').hidden = !!S.docs.length; $('#lote-tabela-wrap').hidden = !S.docs.length;
    S.docs.forEach(function (d) {
      var tr = el('tr');
      var td1 = el('td', 'td-nome'); td1.appendChild(el('strong', null, d.nome));
      td1.appendChild(el('span', 'por', ' · ' + (E.TIPOS[d.kind] || 'Texto')));
      if (d.semTexto && !d.pendentesOCR.length) td1.appendChild(el('span', 'td-aviso', 'Sem texto: este documento fica de fora da conferência.'));
      if (d.pendentesOCR.length) td1.appendChild(el('span', 'td-aviso', E.plural(d.pendentesOCR.length, 'página escaneada', 'páginas escaneadas') + ' sem texto' + (bytesPorDoc.has(d.id) ? ': transcreva em «Páginas escaneadas».' : ': arraste o arquivo de novo para transcrever.')));
      if (Object.keys(d.transcritas || {}).length) td1.appendChild(el('span', 'td-aviso', 'Páginas transcritas pela IA: confira números e nomes.'));
      (d.avisos || []).forEach(function (a) { td1.appendChild(el('span', 'td-aviso', a)); });
      if (d.erroIA) td1.appendChild(el('span', 'td-erro', 'A IA falhou neste documento: ' + d.erroIA));
      var oc = Object.keys(d.ocultados || {}); if (oc.length) td1.appendChild(el('span', 'td-info', 'Ocultos na leitura: ' + oc.map(function (k) { return E.rotuloOculto(k, d.ocultados[k]); }).join(', ') + '.'));
      var td2 = el('td'), lab = el('label', 'sr-only', 'Quem fez ' + d.nome); lab.setAttribute('for', 'resp-' + d.id);
      var inp = el('input'); inp.type = 'text'; inp.id = 'resp-' + d.id; inp.maxLength = 60; inp.value = d.responsavel || ''; inp.setAttribute('list', 'pessoas-lista'); inp.placeholder = 'Nome'; inp.autocomplete = 'off';
      inp.addEventListener('change', function () { d.responsavel = E.clip(E.clean(inp.value), 60); renderDatalist(); salva(); });
      td2.appendChild(lab); td2.appendChild(inp);
      var td3 = el('td', 'td-num', fmt(d.palavras));
      var td4 = el('td'), rm = el('button', 'btn-icon'); rm.type = 'button'; rm.appendChild(icon('i-trash')); rm.setAttribute('aria-label', 'Tirar ' + d.nome + ' do lote');
      rm.addEventListener('click', function () { S.docs = S.docs.filter(function (x) { return x !== d; }); bytesPorDoc.delete(d.id); renderLote(); atualizaTabs(); salva(); });
      td4.appendChild(rm);
      [td1, td2, td3, td4].forEach(function (x) { tr.appendChild(x); });
      tb.appendChild(tr);
    });
    var pa = padraoAtual();
    $('#exemplo-lote').hidden = !(pa && pa.tipoDoc === 'proposta');
    renderDatalist(); renderOcrBox(); renderPrep();
    $('#lote-ver').hidden = !temResultado();
  }
  function pendentesOcr() {
    var out = [];
    S.docs.forEach(function (d) { if (bytesPorDoc.has(d.id)) (d.pendentesOCR || []).forEach(function (n) { out.push({ doc: d, n: n }); }); });
    return out;
  }
  function renderOcrBox() {
    var pend = pendentesOcr(), box = $('#ocr-box');
    box.hidden = !pend.length;
    if (!pend.length) return;
    var docs = {}; pend.forEach(function (x) { docs[x.doc.id] = 1; });
    $('#ocr-desc').textContent = E.plural(pend.length, 'página sem texto', 'páginas sem texto') + ' em ' + E.plural(Object.keys(docs).length, 'documento', 'documentos') + ' (escaneado ou foto). A IA de leitura de imagem transcreve cada página; a imagem da página vai como está para o modelo que você escolher. Confira números e nomes depois.';
    ApiKeyManager.renderVisionPicker('vision-model-select');
  }
  function transcreve() {
    if (!temChave()) { pedeChave('Transcrever páginas escaneadas usa IA: cole a sua chave da OpenRouter.'); return; }
    var pend = pendentesOcr(); if (!pend.length) return;
    var or = cliente(), modelo = ApiKeyManager.getVisionModel(), st = $('#ocr-status'), feitos = 0, falhas = 0;
    ctrlAtual = new AbortController(); var sig = ctrlAtual.signal;
    $('#ocr-btn').disabled = true; $('#ocr-stop').hidden = false; $('#conferir-btn').disabled = true;
    var chain = Promise.resolve();
    pend.forEach(function (x) {
      chain = chain.then(function () {
        if (sig.aborted) return;
        st.textContent = 'Transcrevendo ' + x.doc.nome + ', página ' + x.n + ' (' + (feitos + falhas + 1) + ' de ' + pend.length + ')…';
        var b = bytesPorDoc.get(x.doc.id); if (!b) return;
        var img = b.kind === 'pdf' ? paginaComoImagem(b.bytes, x.n) : fotoComoImagem(b.bytes, x.doc.nome);
        return img.then(function (url) {
          return or.chat({ model: modelo, messages: E.ocrMessages(url, x.doc.nome, x.n), temperature: 0, maxTokens: 6000, signal: sig, onWait: function (ms) { st.textContent = 'O modelo pediu um tempo (limite de uso). Tentando de novo em ' + Math.round(ms / 1000) + ' s…'; } });
        }).then(function (res) {
          if (!res.texto.trim()) throw new Error('O modelo devolveu a página vazia.');
          E.aplicaTranscricao(x.doc, x.n, res.texto); feitos++;
          if (!x.doc.pendentesOCR.length) bytesPorDoc.delete(x.doc.id);
          salva();
        }).catch(function (e) { if (e && e.aborted) return; falhas++; x.doc.avisos.push('Página ' + x.n + ' não foi transcrita: ' + ((e && e.message) || 'erro')); if (e && e.fatal) ctrlAtual.abort(); });
      });
    });
    chain.then(function () {
      st.textContent = E.plural(feitos, 'página transcrita', 'páginas transcritas') + (falhas ? '; ' + E.plural(falhas, 'falhou', 'falharam') + ' (veja na tabela).' : '.') + (sig.aborted ? ' Parado.' : '');
      $('#ocr-btn').disabled = false; $('#ocr-stop').hidden = true; $('#conferir-btn').disabled = false; ctrlAtual = null;
      renderLote(); salva();
    });
  }
  function precisaConferir(d, p) {
    if (d.semTexto) return false;
    if (!d.resultado || d.resultado.padraoId !== p.id || d.resultado.padraoVersao !== p.versao || d.erroIA) return true;
    if (!temChave()) return false;
    var it = d.resultado.itens || {};
    return Object.keys(it).some(function (k) { return it[k].status === 'pendente'; }) || p.itens.some(function (x) { return !it[x.id]; });
  }
  function renderPrep() {
    var p = padraoAtual(); if (!p) return;
    var J = E.itensJulgamento(p), comTexto = S.docs.filter(function (d) { return !d.semTexto; });
    var faltam = comTexto.filter(function (d) { return precisaConferir(d, p); });
    var alvo = faltam.length ? faltam : comTexto;
    var est = E.estimaConferencia(p, alvo), usaIA = J.length && temChave();
    $('#prep-padrao').textContent = 'Padrão «' + p.nome + '» (versão ' + p.versao + '): ' + E.plural(p.itens.length, 'item', 'itens') + ', ' + J.length + ' pela IA e ' + (p.itens.length - J.length) + ' por regra.';
    var ul = $('#prep-lista'); ul.textContent = '';
    function linha(a, b) { var li = el('li'); li.appendChild(el('span', null, a)); li.appendChild(el('span', 'mono', b)); ul.appendChild(li); }
    linha('Documentos no lote', fmt(S.docs.length));
    linha(faltam.length && faltam.length < comTexto.length ? 'A conferir agora' : 'Com texto para conferir', fmt(alvo.length));
    var pend = pendentesOcr().length; if (pend) linha('Páginas escaneadas sem transcrição', fmt(pend));
    if (usaIA) {
      linha('Chamadas à IA', '≈ ' + fmt(est.chamadas) + (S.opcoes.segundaLeitura ? ' + até ' + fmt(est.segundaLeitura) : ''));
      linha('Texto enviado à IA', '≈ ' + fmt(Math.round(est.tokensEntrada / 1000)) + ' mil tokens');
    }
    var pm = $('#prep-modelo');
    if (!J.length) pm.textContent = 'Este padrão só tem itens de regra: a conferência é feita aqui, sem IA e sem custo.';
    else if (!temChave()) pm.textContent = 'Sem chave: os ' + (p.itens.length - J.length) + ' itens de regra são conferidos agora e os ' + J.length + ' de julgamento ficam «falta conferir» (você pode marcar à mão ou colocar a chave depois).';
    else pm.textContent = 'Modelo: ' + nomeModelo() + '. ' + (E.ehGratis(ApiKeyManager.getModel()) ? 'Grátis, com limite de uso por minuto: lotes grandes demoram mais.' : 'O custo sai da sua conta da OpenRouter.');
    var btn = $('#conferir-btn');
    btn.lastChild.textContent = !comTexto.length ? 'Conferir o lote' : !faltam.length ? 'Conferir tudo de novo' : (J.length && !temChave() ? 'Conferir só as regras' : 'Conferir o lote');
    btn.disabled = !comTexto.length || !!ctrlAtual;
    $('#opt-segunda').checked = !!S.opcoes.segundaLeitura;
    $('#opt-segunda').closest('label').hidden = !J.length;
  }
  function progresso(feitos, total, texto) {
    $('#progresso').hidden = false;
    $('#progresso-barra').style.width = (total ? Math.round(feitos / total * 100) : 0) + '%';
    $('#progresso-texto').textContent = texto;
  }
  function conferir() {
    var p = padraoAtual(), erro = validaPadrao(p);
    if (erro) { toast(erro, true); irPara(1); return; }
    var comTexto = S.docs.filter(function (d) { return !d.semTexto; });
    if (!comTexto.length) { toast('Ponha no lote pelo menos um documento com texto.', true); return; }
    var faltam = comTexto.filter(function (d) { return precisaConferir(d, p); });
    var alvo = faltam.length ? faltam : comTexto;
    var J = E.itensJulgamento(p), usaIA = J.length > 0 && temChave();
    var or = usaIA ? cliente() : null, modelo = usaIA ? ApiKeyManager.getModel() : '', meta = { modelo: modelo };
    p.usadoEm = p.versao;
    ctrlAtual = new AbortController(); var sig = ctrlAtual.signal;
    var feitos = 0, falhas = 0, total = alvo.length, fatal = null;
    $('#conferir-btn').hidden = true; $('#parar-btn').hidden = false; $('#ocr-btn').disabled = true;
    progresso(0, total, 'Começando…');
    function aviso(nome) { return function (ms) { progresso(feitos, total, 'O modelo pediu um tempo (limite de uso) em ' + nome + '. Tentando de novo em ' + Math.round(ms / 1000) + ' s…'); }; }
    function um(d) {
      if (sig.aborted) return Promise.resolve();
      d.erroIA = '';
      var regras = E.confereRegras(p, d);
      if (!usaIA) { E.montaResultado(p, d, regras, null, meta); feitos++; progresso(feitos, total, feitos + ' de ' + total + ' conferidos.'); return Promise.resolve(); }
      progresso(feitos, total, 'Conferindo ' + d.nome + ' (' + (feitos + falhas + 1) + ' de ' + total + ')…');
      return or.chatJSON({ model: modelo, messages: E.auditoriaMessages(p, d, J), temperature: 0.1, maxTokens: 6000, signal: sig, onWait: aviso(d.nome) }).then(function (r1) {
        var res = E.parseAuditoria(r1.obj, d, J);
        var R = S.opcoes.segundaLeitura ? E.itensParaReconferir(J, res) : [];
        if (!R.length || sig.aborted) return res;
        progresso(feitos, total, 'Segunda leitura de ' + d.nome + ': ' + E.plural(R.length, 'item', 'itens') + '…');
        return or.chatJSON({ model: modelo, messages: E.reconfereMessages(p, d, R, res), temperature: 0.1, maxTokens: 5000, signal: sig, onWait: aviso(d.nome) })
          .then(function (r2) { return E.mesclaReconferencia(res, E.parseAuditoria(r2.obj, d, R)); }, function (e) { if (e && e.aborted) throw e; return res; });
      }).then(function (res) {
        E.montaResultado(p, d, regras, res, meta); feitos++;
      }).catch(function (e) {
        if (e && e.aborted) return;
        falhas++; d.erroIA = (e && e.message) || 'erro';
        E.montaResultado(p, d, regras, null, meta);
        if (e && e.fatal && !fatal) { fatal = e; try { ctrlAtual.abort(); } catch (x) {} }
      }).then(function () { progresso(feitos + falhas, total, (feitos + falhas) + ' de ' + total + ' conferidos.'); salva(); });
    }
    var fila = alvo.slice();
    function proximo() { var d = fila.shift(); if (!d || sig.aborted) return Promise.resolve(); return um(d).then(proximo); }
    Promise.all([proximo(), proximo()]).then(function () {
      var parado = sig.aborted && !fatal;
      ctrlAtual = null;
      $('#conferir-btn').hidden = false; $('#parar-btn').hidden = true; $('#ocr-btn').disabled = false;
      if (feitos + falhas > 0 && !parado && !fatal) {
        S.historico.push(E.resumoHistorico(p, S.docs, meta));
        if (S.historico.length > 80) S.historico = S.historico.slice(-80);
      }
      S.meta = { modelo: modelo, quando: new Date().toISOString(), padraoId: p.id };
      salva();
      if (fatal) { progresso(feitos + falhas, total, 'Parou: ' + fatal.message); toast(fatal.message, true); renderPrep(); if (temResultado()) $('#lote-ver').hidden = false; return; }
      if (parado) { progresso(feitos + falhas, total, 'Parado. ' + feitos + ' de ' + total + ' conferidos; o resto continua no lote.'); renderPrep(); $('#lote-ver').hidden = !temResultado(); return; }
      $('#progresso').hidden = true;
      toast(E.plural(feitos, 'documento conferido', 'documentos conferidos') + (falhas ? '; em ' + E.plural(falhas, 'documento', 'documentos') + ' a IA falhou e só as regras foram conferidas.' : '.'), !!falhas);
      docAberto = null; abaAtual = abaAtual || 'doc';
      irPara(3);
    });
  }

  // ───────────────────────── o exemplo (empresa fictícia; arquivos em samples/, gerados por tests/pente-fino-ia/make_samples.py)
  var EXEMPLO = ['ana-souza/proposta-padaria-trigo-de-ouro.docx', 'ana-souza/proposta-clinica-sorriso-pleno.pdf', 'bruno-lima/proposta-academia-movimento.pdf',
    'bruno-lima/proposta-lemos-advocacia.docx', 'carla-mendes/proposta-restaurante-mare-alta.docx', 'carla-mendes/proposta-hotel-porto-azul.pdf'];
  var PESSOA_EX = { 'ana-souza': 'Ana Souza', 'bruno-lima': 'Bruno Lima', 'carla-mendes': 'Carla Mendes' };
  function carregaExemplo(criaPadrao) {
    if (criaPadrao) {
      var cl = E.checklistDoModelo('proposta'); cl.nome = nomeUnico('Proposta comercial (exemplo)');
      S.padroes.unshift(cl); S.padraoId = cl.id; semFonte = [];
    }
    irPara(2);
    status('Baixando as propostas de exemplo…');
    Promise.all(EXEMPLO.map(function (rel) {
      return fetch('samples/alisio-climatizacao/' + rel).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
        .then(function (b) { var partes = rel.split('/'); return { name: PESSOA_EX[partes[0]] + '/' + partes[1], getBytes: function () { return Promise.resolve(new Uint8Array(b)); } }; });
    })).then(adicionar).catch(function () { status(''); toast('Não deu para baixar o exemplo agora. Tente de novo em instantes.', true); });
  }

  // ───────────────────────── estação 03: a conferência
  var NIVEL = { faltando: 3, parcial: 2, cumprido: 1 };
  function etiqueta(v) { var s = el('span', 'etiqueta v-' + v, E.VEREDITO[v] || v); return s; }
  function chip(st) { return el('span', 'st st-' + st, (E.STATUS[st] || { nome: st }).nome); }
  function stDoLote(q) {
    if (!q.aplicaveis) return q.semProva ? 'sem_prova' : 'neutro';
    if (!q.falhas) return q.semProva ? 'sem_prova' : 'ok';
    return q.falhas / q.aplicaveis > 0.5 ? 'falta' : 'parcial';
  }
  function renderConferencia() {
    var p = padraoAtual(); if (!p) return;
    var ag = E.agrega(p, S.docs);
    var data = S.meta && S.meta.quando ? dataHora(S.meta.quando) : '';
    // a frase descreve o lote inteiro, não só a última rodada (uma rodada só de regras não apaga o julgamento da IA de antes)
    var modelos = [], comIA = 0, incompletos = 0;
    ag.docs.forEach(function (d) {
      if (d.resultado.modelo) { comIA++; var nm = ApiKeyManager.modelName(d.resultado.modelo); if (modelos.indexOf(nm) < 0) modelos.push(nm); }
      if (E.pontuaDoc(p, d).pendentes) incompletos++;
    });
    var lede = E.plural(ag.lote.docs, 'documento conferido', 'documentos conferidos') + ' pelo padrão «' + p.nome + '»' + (data ? ' (última conferência em ' + data + ')' : '') + '. Regras conferidas pela ferramenta';
    if (comIA) lede += '; julgamento pela IA (' + modelos.join(', ') + ')' + (comIA < ag.lote.docs ? ' em ' + E.plural(comIA, 'documento', 'documentos') : '') + ', com cada trecho procurado no documento';
    lede += '.';
    if (incompletos) lede += ' ' + (incompletos === 1 ? '1 documento ainda tem itens por conferir: coloque a chave e confira de novo.' : incompletos + ' documentos ainda têm itens por conferir: coloque a chave e confira de novo.');
    $('#conf-lede').textContent = lede;
    renderLeitura(p, ag);
    var velhos = ag.docs.filter(function (d) { return d.resultado.padraoVersao !== p.versao; }).length;
    var av = $('#aviso-padrao'); av.hidden = !velhos; av.textContent = '';
    if (velhos) {
      av.appendChild(el('p', null, 'O padrão mudou depois da conferência de ' + E.plural(velhos, 'documento', 'documentos') + ' (agora está na versão ' + p.versao + '). Confira de novo para valer o padrão atual.'));
      var b = botao('Conferir de novo', 'btn-secondary', 'i-play'); b.addEventListener('click', function () { irPara(2); }); av.appendChild(b);
    }
    var semProva = 0; ag.porItem.forEach(function (q) { semProva += q.semProva; });
    var ca = $('#confira-antes'); ca.hidden = !semProva;
    ca.textContent = semProva ? E.plural(semProva, 'item ficou «sem prova»', 'itens ficaram «sem prova»') + ': a IA disse que estava no documento, mas o trecho que ela citou não foi achado. Confira e ajuste o veredito antes de cobrar; esses itens não entram nas mensagens.' : '';
    mostraAba(abaAtual || 'doc');
  }
  // girar o celular ou mudar a janela: o paquímetro é redesenhado na nova largura
  var tReLeitura = 0;
  window.addEventListener('resize', function () {
    clearTimeout(tReLeitura);
    tReLeitura = setTimeout(function () {
      var c = $('#paquimetro'), p = padraoAtual();
      if (!c || !p || S.step !== 3 || !c.clientWidth) return;
      var W = Math.max(260, Math.min(640, Math.round(c.clientWidth)));
      if (String(W) !== c.getAttribute('data-largura')) renderLeitura(p);
    }, 200);
  });
  function renderLeitura(p, ag) {
    ag = ag || E.agrega(p, S.docs);
    $('#leitura-num').textContent = pctTxt(ag.lote.pct);
    desenhaPaquimetro($('#paquimetro'), ag.lote.pct);
    var c = $('#contagens'); c.textContent = '';
    [['passa', ag.lote.passa], ['ajustar', ag.lote.ajustar], ['nao_passa', ag.lote.nao_passa], ['incompleto', ag.lote.incompleto]].forEach(function (x) {
      if (x[0] === 'incompleto' && !x[1]) return;
      var d = el('div', 'contagem'); d.appendChild(el('span', 'mono', String(x[1]))); d.appendChild(etiqueta(x[0])); c.appendChild(d);
    });
    desenhaPente($('#pente-lote'), ag.porItem.map(function (q, i) { return { n: i + 1, st: stDoLote(q) }; }));
  }
  function mostraAba(qual) {
    abaAtual = qual;
    [['doc', '#aba-doc'], ['item', '#aba-item'], ['pessoa', '#aba-pessoa'], ['hist', '#aba-hist']].forEach(function (x) {
      var on = x[0] === qual, btn = $(x[1] + '-btn');
      $(x[1]).hidden = !on; btn.setAttribute('aria-selected', on ? 'true' : 'false'); btn.tabIndex = on ? 0 : -1;
    });
    var p = padraoAtual(); if (!p) return;
    if (qual === 'doc') renderAbaDoc(p); else if (qual === 'item') renderAbaItem(p); else if (qual === 'pessoa') renderAbaPessoa(p); else renderAbaHist(p);
  }
  function docsConferidos(p) { return S.docs.filter(function (d) { return d.resultado && d.resultado.padraoId === p.id; }); }
  function renderAbaDoc(p) {
    var docs = docsConferidos(p), so = $('#so-problemas').checked;
    var lista = docs.filter(function (d) { return !so || E.pontuaDoc(p, d).veredito !== 'passa'; });
    if (!docAberto || !docs.some(function (d) { return d.id === docAberto; })) {
      var pior = docs.slice().sort(function (a, b) { var sa = E.pontuaDoc(p, a).pct, sb = E.pontuaDoc(p, b).pct; return (sa == null ? 101 : sa) - (sb == null ? 101 : sb); })[0];
      docAberto = pior ? pior.id : null;
    }
    renderListaDocs(p, lista);
    var d = docs.filter(function (x) { return x.id === docAberto; })[0];
    renderDocDetalhe(p, d);
  }
  function renderListaDocs(p, lista) {
    lista = lista || docsConferidos(p).filter(function (d) { return !$('#so-problemas').checked || E.pontuaDoc(p, d).veredito !== 'passa'; });
    var ul = $('#lista-docs'); ul.textContent = '';
    if (!lista.length) ul.appendChild(el('li', 'lista-vazia', 'Todos passaram.'));
    lista.forEach(function (d) {
      var s = E.pontuaDoc(p, d), li = el('li'), b = el('button'); b.type = 'button';
      b.appendChild(el('span', 'ld-nome', d.nome));
      var meta = el('span', 'ld-meta'); meta.appendChild(el('span', null, (E.clean(d.responsavel) || E.SEM_RESP) + ' · ' + notaDoc(p, s, true))); meta.appendChild(etiqueta(s.veredito));
      b.appendChild(meta);
      if (d.id === docAberto) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', function () { docAberto = d.id; renderListaDocs(p); renderDocDetalhe(p, d); var h = $('#doc-detalhe'); if (h && window.innerWidth < 980) h.scrollIntoView({ block: 'start' }); });
      li.appendChild(b); ul.appendChild(li);
    });
  }
  function renderDocDetalhe(p, d) {
    var box = $('#doc-detalhe'); box.textContent = '';
    if (!d) { box.appendChild(el('p', null, 'Escolha um documento na lista.')); return; }
    var s = E.pontuaDoc(p, d);
    var head = el('div', 'doc-head'), hl = el('div');
    hl.appendChild(el('h3', null, d.nome));
    hl.appendChild(el('p', 'por', linhaPor(p, d, s)));
    head.appendChild(hl); head.appendChild(etiqueta(s.veredito));
    box.appendChild(head);
    if (d.erroIA) box.appendChild(el('p', 'td-erro', 'A IA falhou neste documento (' + d.erroIA + '). Os itens de regra foram conferidos; os de julgamento ficaram «falta conferir».'));
    if (d.resultado.cortado) box.appendChild(el('p', 'td-aviso', 'Documento muito longo: a IA leu só o começo. Itens que estão no fim podem ter ficado como faltando; confira.'));
    var corpo = el('div', 'doc-corpo');
    var ol = el('ol', 'itens-res');
    p.itens.forEach(function (it, i) { ol.appendChild(cartaoItem(p, d, it, i)); });
    var folha = el('div', 'sheet folha'); folha.id = 'folha';
    var fh = el('div', 'folha-head'); fh.appendChild(el('p', 'kicker', 'Folha de inspeção')); fh.appendChild(el('span', 'mono', fmt(d.palavras) + ' palavras'));
    folha.appendChild(fh);
    folha.appendChild(pintaFolha(p, d));
    if (d.texto.length > 150000) folha.appendChild(el('p', 'folha-corte', 'A tela mostra os primeiros 150 mil caracteres do documento.'));
    corpo.appendChild(ol); corpo.appendChild(folha);
    box.appendChild(corpo);
  }
  function cartaoItem(p, d, it, i) {
    var r = E.resultadoDoItem(d, it), st = E.statusFinal(r);
    var li = el('li', 'item-res st-' + st); li.id = 'ir-' + d.id + '-' + it.id;
    li.appendChild(el('span', 'ir-num', dois(i + 1)));
    var topo = el('div', 'ir-topo'), tl = el('div');
    tl.appendChild(el('p', 'ir-texto', it.texto));
    var quem = !r ? '' : r.ajuste ? 'ajustado por você' : r.por === 'regra' ? 'regra da ferramenta' : 'IA' + (r.reconferido ? ', com segunda leitura' : '');
    tl.appendChild(el('span', 'ir-peso', E.NOME_PESO[it.peso] + (quem ? ' · ' + quem : '')));
    topo.appendChild(tl); topo.appendChild(chip(st));
    li.appendChild(topo);
    if (r && r.trecho) {
      var pr = el('p', 'ir-prova'); pr.appendChild(el('b', null, 'Prova ')); pr.appendChild(el('q', null, r.trecho));
      if (r.evid && r.evid.length) {
        var ver = botao('Ver no documento', 'btn-ghost ir-ver');
        ver.addEventListener('click', function () { mostraNaFolha(it.id); });
        pr.appendChild(document.createTextNode(' ')); pr.appendChild(ver);
      }
      li.appendChild(pr);
    }
    if (r && r.justificativa) { var j = el('p', 'ir-linha'); j.appendChild(el('b', null, 'Por quê')); j.appendChild(document.createTextNode(r.justificativa)); li.appendChild(j); }
    if (r && r.trechoIA && r.status === 'sem_prova') { var t = el('p', 'ir-linha'); t.appendChild(el('b', null, 'A IA citou')); t.appendChild(document.createTextNode('«' + r.trechoIA + '» (não está no documento)')); li.appendChild(t); }
    if (r && (st === 'faltando' || st === 'parcial')) { var c = el('p', 'ir-linha ir-corrigir'); c.appendChild(el('b', null, 'Corrigir')); c.appendChild(document.createTextNode((r.ajuste && r.ajuste.nota) || r.correcao || '')); c.hidden = !((r.ajuste && r.ajuste.nota) || r.correcao); li.appendChild(c); }
    if (r) {
      var aj = el('div', 'ir-ajuste');
      var g = el('div', 'form-group'), lab = el('label', null, 'Seu veredito'); lab.setAttribute('for', 'aj-' + d.id + '-' + it.id);
      var sel = el('select'); sel.id = 'aj-' + d.id + '-' + it.id;
      var o0 = el('option', null, 'Manter: ' + (E.STATUS[r.status] || { nome: r.status }).nome); o0.value = ''; sel.appendChild(o0);
      ['cumprido', 'parcial', 'faltando', 'nao_se_aplica'].forEach(function (k) { if (k === r.status) return; var o = el('option', null, E.STATUS[k].nome); o.value = k; if (r.ajuste && r.ajuste.status === k) o.selected = true; sel.appendChild(o); });
      g.appendChild(lab); g.appendChild(sel); aj.appendChild(g);
      var g2 = el('div', 'form-group'), lab2 = el('label', null, 'Nota para a mensagem'); lab2.setAttribute('for', 'ajn-' + d.id + '-' + it.id);
      var nota = el('input'); nota.type = 'text'; nota.id = 'ajn-' + d.id + '-' + it.id; nota.maxLength = 300; nota.value = (r.ajuste && r.ajuste.nota) || ''; nota.placeholder = 'O que a pessoa deve corrigir'; nota.autocomplete = 'off';
      g2.appendChild(lab2); g2.appendChild(nota); g2.hidden = !(r.ajuste && (r.ajuste.status === 'faltando' || r.ajuste.status === 'parcial'));
      aj.appendChild(g2);
      sel.addEventListener('change', function () { E.ajustaItem(d, it.id, sel.value, nota.value); depoisDoAjuste(p, d, it, i, sel.id); });
      nota.addEventListener('change', function () {
        if (!sel.value) return;
        E.ajustaItem(d, it.id, sel.value, nota.value);
        var linhaC = li.querySelector('.ir-corrigir');
        var txt = (r.ajuste && r.ajuste.nota) || r.correcao || '';
        if (linhaC) { linhaC.lastChild.textContent = txt; linhaC.hidden = !txt; }
        salva();
      });
      li.appendChild(aj);
    }
    return li;
  }
  function depoisDoAjuste(p, d, it, i, focoId) {
    var velho = document.getElementById('ir-' + d.id + '-' + it.id);
    if (velho) velho.replaceWith(cartaoItem(p, d, it, i));
    var s = E.pontuaDoc(p, d), head = $('#doc-detalhe .doc-head');
    if (head) { var et = head.querySelector('.etiqueta'); if (et) et.replaceWith(etiqueta(s.veredito)); var por = head.querySelector('.por'); if (por) por.textContent = linhaPor(p, d, s); }
    var folha = $('#folha .folha-texto'); if (folha) folha.replaceWith(pintaFolha(p, d));
    renderLeitura(p); renderListaDocs(p);
    var f = document.getElementById(focoId); if (f) try { f.focus({ preventScroll: true }); } catch (e) {}
    salva();
  }
  function pintaFolha(p, d) {
    var pre = el('div', 'folha-texto'), texto = d.texto.slice(0, 150000), faixas = [], m, re = /<!--\s*página (\d+)([^>]*)-->/g;
    while ((m = re.exec(texto))) faixas.push({ ini: m.index, fim: m.index + m[0].length, tipo: 'pagina', n: m[1], transc: /transcrita/.test(m[2]) });
    p.itens.forEach(function (it, i) {
      var r = E.resultadoDoItem(d, it); if (!r || !r.evid) return;
      var st = E.statusFinal(r); if (!NIVEL[st]) st = r.status;
      r.evid.forEach(function (ev, k) { faixas.push({ ini: ev.ini, fim: ev.fim, tipo: 'marca', item: it.id, n: i + 1, st: NIVEL[st] ? st : 'cumprido', primeira: k === 0 }); });
    });
    var pulaAte = -1;
    E.segmentos(texto, faixas).forEach(function (sg) {
      if (sg.fim <= pulaAte) return;
      var pag = sg.faixas.filter(function (f) { return f.tipo === 'pagina'; })[0];
      if (pag) {
        if (sg.ini === pag.ini) pre.appendChild(el('span', 'pagina', 'Página ' + pag.n + (pag.transc ? ' · transcrita pela IA: confira' : '')));
        pulaAte = pag.fim; return;
      }
      var marcas = sg.faixas.filter(function (f) { return f.tipo === 'marca'; });
      var pedaco = texto.slice(sg.ini, sg.fim).replace(/_\(página sem texto: escaneada; ainda não transcrita\)_/g, '(página sem texto: escaneada)');
      if (!marcas.length) { pre.appendChild(semMarcadores(pedaco)); return; }
      var pior = marcas.slice().sort(function (a, b) { return NIVEL[b.st] - NIVEL[a.st]; })[0];
      var mk = el('mark', 'm-' + pior.st); mk.setAttribute('data-itens', marcas.map(function (f) { return f.item; }).join(' '));
      marcas.forEach(function (f) { if (f.primeira && f.ini === sg.ini) { var sup = el('sup', 'marca', dois(f.n)); sup.setAttribute('aria-label', 'item ' + f.n); mk.appendChild(sup); } });
      mk.appendChild(semMarcadores(pedaco));
      pre.appendChild(mk);
    });
    return pre;
  }
  /** O texto da folha sem os marcadores de Markdown à vista: «# » de título e «**» de negrito ficam no texto (as posições
   *  das marcações continuam valendo), só escondidos. */
  function semMarcadores(t) {
    var frag = document.createDocumentFragment(), re = /(^|\n)(#{1,6} )|\*\*/g, ult = 0, m;
    while ((m = re.exec(t))) {
      var ini = m.index + (m[1] ? m[1].length : 0), marca = m[2] || '**';
      if (ini > ult) frag.appendChild(document.createTextNode(t.slice(ult, ini)));
      var sp = document.createElement('span'); sp.className = 'md-marca'; sp.setAttribute('aria-hidden', 'true'); sp.textContent = marca;
      frag.appendChild(sp); ult = ini + marca.length;
    }
    if (ult < t.length) frag.appendChild(document.createTextNode(t.slice(ult)));
    return frag;
  }
  function mostraNaFolha(itemId) {
    var alvo = $$('#folha mark').filter(function (m) { return (' ' + m.getAttribute('data-itens') + ' ').indexOf(' ' + itemId + ' ') >= 0; })[0];
    if (!alvo) return;
    try { alvo.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } catch (e) { alvo.scrollIntoView(); }
    alvo.classList.add('m-flash'); setTimeout(function () { alvo.classList.remove('m-flash'); }, 1800);
  }
  function renderAbaItem(p) {
    var box = $('#aba-item'); box.textContent = '';
    var ag = E.agrega(p, S.docs);
    box.appendChild(el('p', null, 'Os itens que mais escapam aparecem primeiro; no empate, o de peso maior. A conformidade conta «em parte» como meio ponto.'));
    var wrap = el('div', 'tabela-wrap'), tb = el('table', 'tabela tabela-itens');
    var th = el('thead'), tr0 = el('tr');
    ['Item', 'Conformidade', 'Faltando ou em parte', 'Sem prova', 'Documentos com falha'].forEach(function (h) { var t = el('th', null, h); t.scope = 'col'; tr0.appendChild(t); });
    th.appendChild(tr0); tb.appendChild(th);
    var body = el('tbody');
    var ordem = ag.porItem.map(function (q, i) { return { q: q, n: i + 1 }; }).sort(function (a, b) { return b.q.falhas - a.q.falhas || (E.PESOS[b.q.item.peso] || 0) - (E.PESOS[a.q.item.peso] || 0) || (a.q.pct == null ? 101 : a.q.pct) - (b.q.pct == null ? 101 : b.q.pct) || b.q.semProva - a.q.semProva || a.n - b.n; });
    ordem.forEach(function (x) {
      var q = x.q, tr = el('tr');
      var t1 = el('td'); t1.appendChild(el('strong', null, dois(x.n) + ' · ' + q.item.texto)); t1.appendChild(el('span', 'ir-peso', E.NOME_PESO[q.item.peso] + ' · ' + (q.item.tipo === 'regra' ? 'regra' : 'IA')));
      var t2 = el('td'), bi = el('div', 'barra-item'), tri = el('span', 'trilho'), fill = el('span'); fill.style.width = (q.pct == null ? 0 : q.pct) + '%';
      tri.appendChild(fill); if (q.pct == null) tri.style.background = 'var(--aco-3)';
      bi.appendChild(tri); bi.appendChild(el('span', 'mono', pctTxt(q.pct))); t2.appendChild(bi);
      var t3 = el('td', 'td-num', q.aplicaveis ? q.falhas + ' de ' + q.aplicaveis : '0');
      var t4 = el('td', 'td-num', String(q.semProva));
      var t5 = el('td'), links = el('div', 'doc-links');
      docsConferidos(p).forEach(function (d) {
        var st = E.statusFinal(E.resultadoDoItem(d, q.item));
        if (st !== 'faltando' && st !== 'parcial' && st !== 'sem_prova') return;
        var b = el('button', 'doc-link', d.nome + ' (' + E.STATUS[st].nome.toLowerCase() + ')'); b.type = 'button';
        b.addEventListener('click', function () { docAberto = d.id; mostraAba('doc'); setTimeout(function () { var c = document.getElementById('ir-' + d.id + '-' + q.item.id); if (c) c.scrollIntoView({ block: 'center' }); }, 30); });
        links.appendChild(b);
      });
      if (!links.childNodes.length) links.appendChild(el('span', 'por', 'Nenhum.'));
      t5.appendChild(links);
      [t1, t2, t3, t4, t5].forEach(function (c) { tr.appendChild(c); });
      body.appendChild(tr);
    });
    tb.appendChild(body); wrap.appendChild(tb); box.appendChild(wrap);
  }
  function renderAbaPessoa(p) {
    $$('#aba-pessoa .segmentado button').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-tom') === S.opcoes.tom ? 'true' : 'false'); });
    if (document.activeElement !== $('#cob-prazo')) $('#cob-prazo').value = S.opcoes.prazo || '';
    var box = $('#pessoas'); box.textContent = '';
    var ag = E.agrega(p, S.docs);
    ag.porPessoa.forEach(function (pe) {
      var card = el('article', 'pessoa'), topo = el('div', 'pessoa-topo');
      topo.appendChild(el('h3', null, pe.nome)); topo.appendChild(el('span', 'mono grande', pctTxt(pe.pct)));
      card.appendChild(topo);
      var ul = el('ul', 'pessoa-docs');
      pe.docs.forEach(function (x) { var li = el('li'); li.appendChild(el('span', null, x.doc.nome)); li.appendChild(etiqueta(x.score.veredito)); ul.appendChild(li); });
      card.appendChild(ul);
      if (pe.nome === E.SEM_RESP) {
        card.appendChild(el('p', 'nada-cobrar', 'Estes documentos estão sem o nome de quem fez. Escreva o nome na estação 02 para gerar a mensagem.'));
        var vb = botao('Ir ao lote', 'btn-secondary'); vb.addEventListener('click', function () { irPara(2); }); card.appendChild(vb);
        box.appendChild(card); return;
      }
      var txt = E.cobranca(p, pe, { tom: S.opcoes.tom, prazo: S.opcoes.prazo });
      if (!txt) { card.appendChild(el('p', 'nada-cobrar', 'Nada confirmado para cobrar ainda: há itens sem prova ou por conferir. Confira em «Por documento».')); box.appendChild(card); return; }
      var id = 'msg-' + E.slugify(pe.nome, 30) + '-' + box.childNodes.length;
      var lab = el('label', null, 'Mensagem para ' + E.primeiroNome(pe.nome)); lab.setAttribute('for', id);
      var ta = el('textarea'); ta.id = ta.name = id; ta.value = txt; ta.rows = Math.min(18, txt.split('\n').length + 2);
      card.appendChild(lab); card.appendChild(ta);
      var ac = el('div', 'pessoa-acoes');
      var bc = botao('Copiar', 'btn-secondary', 'i-copy'); bc.addEventListener('click', function () { copia(ta.value); });
      var wa = el('a', 'btn-secondary'); wa.appendChild(icon('i-chat')); wa.appendChild(document.createTextNode('Abrir no WhatsApp')); wa.target = '_blank'; wa.rel = 'noopener noreferrer';
      var em = el('a', 'btn-secondary'); em.appendChild(icon('i-mail')); em.appendChild(document.createTextNode('E-mail'));
      function links() { wa.href = 'https://wa.me/?text=' + encodeURIComponent(ta.value); em.href = 'mailto:?subject=' + encodeURIComponent('Ajustes nos documentos: ' + p.nome) + '&body=' + encodeURIComponent(ta.value); }
      links(); ta.addEventListener('input', function () { links(); alturaAuto(ta); });
      ac.appendChild(bc); ac.appendChild(wa); ac.appendChild(em);
      card.appendChild(ac);
      box.appendChild(card);
      alturaAuto(ta);
    });
  }
  /** A caixa da mensagem cresce até mostrar o texto todo (com teto), em vez de rolar por dentro. */
  function alturaAuto(ta) {
    if (!ta.scrollHeight) return; // aba escondida: fica com as linhas estimadas
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight + 4, 640) + 'px';
  }
  function renderAbaHist(p) {
    var box = $('#aba-hist'); box.textContent = '';
    var t = E.tendencia(S.historico, p, 8);
    if (!t.conferencias.length) { box.appendChild(el('p', null, 'O histórico guarda só os números de cada conferência deste padrão (nenhum texto de documento). Ele começa a contar na próxima conferência completa.')); return; }
    box.appendChild(el('h3', null, 'Conferências deste padrão'));
    var ul = el('ul', 'hist-lista');
    t.conferencias.slice().reverse().forEach(function (c) { var li = el('li'); li.appendChild(el('span', null, dataHora(c.quando) + ' · ' + E.plural(c.docs, 'documento', 'documentos'))); li.appendChild(el('span', 'mono', pctTxt(c.pct))); ul.appendChild(li); });
    box.appendChild(ul);
    box.appendChild(el('h3', null, 'Cada item ao longo do tempo'));
    box.appendChild(el('p', 'hint', 'Um quadrado por conferência, da mais antiga para a mais nova: verde sempre cumprido, âmbar às vezes falha, vermelho falha na maioria.'));
    var wrap = el('div', 'tabela-wrap'), tb = el('table', 'tabela'), body = el('tbody');
    var thead = el('thead'), tr0 = el('tr'); ['Item', 'Tendência', 'Última'].forEach(function (h) { var x = el('th', null, h); x.scope = 'col'; tr0.appendChild(x); }); thead.appendChild(tr0); tb.appendChild(thead);
    t.itens.forEach(function (x, i) {
      var tr = el('tr'); tr.appendChild(el('td', null, dois(i + 1) + ' · ' + x.item.texto));
      var td = el('td'), serie = el('span', 'serie'); serie.setAttribute('aria-label', x.serie.map(function (v) { return pctTxt(v); }).join(', '));
      x.serie.forEach(function (v) { serie.appendChild(el('i', v == null ? 's-nada' : v >= 100 ? 's-ok' : v >= 50 ? 's-parcial' : 's-falta')); });
      td.appendChild(serie); tr.appendChild(td);
      tr.appendChild(el('td', 'td-num', pctTxt(x.serie[x.serie.length - 1])));
      body.appendChild(tr);
    });
    tb.appendChild(body); wrap.appendChild(tb); box.appendChild(wrap);
  }
  function nomeArquivo(p, ext) { return 'conferencia-' + E.slugify(p.nome, 40) + '-' + E.hoje() + '.' + ext; }
  function baixaRelatorio() { var p = padraoAtual(); if (!p || !temResultado()) return; baixa(nomeArquivo(p, 'html'), E.relatorioHtml(p, S.docs, S.meta), 'text/html;charset=utf-8'); }
  function baixaCsv() { var p = padraoAtual(); if (!p || !temResultado()) return; baixa(nomeArquivo(p, 'csv'), E.csvLote(p, S.docs), 'text/csv;charset=utf-8'); }
  function baixaCobrancas() {
    var p = padraoAtual(); if (!p || !temResultado()) return;
    var t = E.cobrancasTxt(p, E.agrega(p, S.docs), { tom: S.opcoes.tom, prazo: S.opcoes.prazo });
    if (!t.trim()) { toast('Ainda não há mensagem para ninguém: dê nome a quem fez cada documento ou confira os itens sem prova.', true); return; }
    baixa('mensagens-' + E.slugify(p.nome, 40) + '-' + E.hoje() + '.txt', t, 'text/plain;charset=utf-8');
  }
  function novoLote() {
    S.docs = []; bytesPorDoc.clear(); docAberto = null; S.meta = { modelo: '', quando: '', padraoId: '' };
    status(''); salva(); irPara(2);
    toast('Lote novo. Os seus padrões e o histórico continuam aqui.');
  }

  // ───────────────────────── portaria (decorativa)
  function portaria() {
    desenhaPente($('#gate-pente'), ['cumprido', 'cumprido', 'parcial', 'cumprido', 'faltando', 'cumprido', 'sem_prova', 'cumprido', 'cumprido', 'parcial', 'cumprido'].map(function (st, i) { return { n: i + 1, st: st }; }));
  }

  // ───────────────────────── apagar dados e sair
  var AVISO_APAGADO = 'pente-fino-ia_apagado';
  function apagaTudo() {
    armado($('#wipe-btn'), 'Toque de novo para apagar', function () {
      if (ctrlAtual) try { ctrlAtual.abort(); } catch (e) {}
      try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('pente-fino-ia_') === 0 || k === 'maestria_member_session' || k === 'maestria_rate_counts') localStorage.removeItem(k); }); } catch (e) {}
      try { ApiKeyManager.clearAllKeys(); } catch (e) {}
      S = novoEstado(); bytesPorDoc.clear(); popTexto = ''; semFonte = [];
      dbLimpa().then(function () {
        // recarregar leva junto a tela e a memória: quem entrar em seguida, na mesma aba, não vê nada (COR-118)
        try { sessionStorage.setItem(AVISO_APAGADO, '1'); } catch (e) {}
        var lo = $('#logout-btn'); if (lo) lo.click();
        location.reload();
      });
    });
  }

  // ───────────────────────── ligações
  function wire() {
    if (wired) return; wired = true;
    $$('.station-tab').forEach(function (t) { t.addEventListener('click', function () { if (!t.disabled) irPara(parseInt(t.getAttribute('data-step'), 10)); }); });
    // estação 01
    $('#pad-nome').addEventListener('input', function () { var p = padraoAtual(); if (!p) return; p.nome = this.value; p.editadoEm = E.hoje(); salva(); });
    $('#pad-nome').addEventListener('change', function () { var p = padraoAtual(); if (!p) return; p.nome = E.clean(this.value) || 'Meu padrão'; this.value = p.nome; renderListas(); salva(); });
    $('#pad-tipo').addEventListener('change', function () { var p = padraoAtual(); if (!p) return; p.tipoDoc = this.value; marcaEdicao(p); renderListas(); });
    $('#item-add').addEventListener('click', function () {
      var p = padraoAtual(); if (!p) return;
      if (p.itens.length >= E.MAX_ITENS) { toast('O máximo é ' + E.MAX_ITENS + ' itens por padrão.', true); return; }
      var it = { id: E.novoId('i'), texto: '', como: '', tipo: 'julgamento', peso: 'importante' };
      p.itens.push(it); marcaEdicao(p); renderLaminas(p, 'it-' + it.id + '-texto');
    });
    $('#pad-json').addEventListener('click', baixaPadrao);
    $('#pad-skill').addEventListener('click', baixaSkill);
    $('#pad-excluir').addEventListener('click', function () {
      var btn = this;
      armado(btn, 'Toque de novo para excluir', function () {
        var p = padraoAtual(); if (!p) return;
        S.padroes = S.padroes.filter(function (x) { return x.id !== p.id; });
        S.historico = S.historico.filter(function (h) { return h.padraoId !== p.id; });
        S.docs.forEach(function (d) { if (d.resultado && d.resultado.padraoId === p.id) d.resultado = null; });
        S.padraoId = S.padroes.length ? S.padroes[0].id : null; semFonte = [];
        renderPadrao(); atualizaTabs(); salva(); toast('Padrão excluído.');
      });
    });
    $('#pad-seguir').addEventListener('click', seguirParaLote);
    $('#exemplo-btn').addEventListener('click', function () { carregaExemplo(true); });
    $('#exemplo-btn-2').addEventListener('click', function () { carregaExemplo(false); });
    var pt = $('#pop-tipo'); Object.keys(E.TIPOS_DOC).forEach(function (k) { var o = el('option', null, E.TIPOS_DOC[k]); o.value = k; pt.appendChild(o); });
    $('#pop-input').addEventListener('change', function (e) { escolheProcedimento(e.target.files && e.target.files[0]); e.target.value = ''; });
    $('#pop-btn').addEventListener('click', padraoDoProcedimento);
    $('#import-input').addEventListener('change', function (e) { importaPadrao(e.target.files && e.target.files[0]); e.target.value = ''; });
    // estação 02
    var dz = $('#dropzone');
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('is-over'); });
    dz.addEventListener('drop', onDrop);
    dz.addEventListener('click', function (e) { if (e.target.closest('label, input, button')) return; $('#files-input').click(); });
    dz.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === dz) { e.preventDefault(); $('#files-input').click(); } });
    $('#files-input').addEventListener('change', function (e) { adicionar(Array.prototype.slice.call(e.target.files || []).map(function (f) { return itemDeArquivo(f); })); e.target.value = ''; });
    $('#folder-input').addEventListener('change', function (e) { adicionar(Array.prototype.slice.call(e.target.files || []).map(function (f) { return itemDeArquivo(f); })); e.target.value = ''; });
    $('#colar-btn').addEventListener('click', colar);
    $('#ocr-btn').addEventListener('click', transcreve);
    $('#ocr-stop').addEventListener('click', function () { if (ctrlAtual) ctrlAtual.abort(); });
    $('#opt-segunda').addEventListener('change', function () { S.opcoes.segundaLeitura = this.checked; renderPrep(); salva(); });
    $('#conferir-btn').addEventListener('click', conferir);
    $('#parar-btn').addEventListener('click', function () { if (ctrlAtual) ctrlAtual.abort(); });
    $('#lote-voltar').addEventListener('click', function () { irPara(1); });
    $('#lote-ver').addEventListener('click', function () { irPara(3); });
    // estação 03
    [['doc', '#aba-doc-btn'], ['item', '#aba-item-btn'], ['pessoa', '#aba-pessoa-btn'], ['hist', '#aba-hist-btn']].forEach(function (x) { $(x[1]).addEventListener('click', function () { mostraAba(x[0]); }); });
    $('.abas').addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var tabs = $$('.aba'), i = tabs.indexOf(document.activeElement); if (i < 0) return;
      var j = (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length; tabs[j].click(); tabs[j].focus(); e.preventDefault();
    });
    $('#so-problemas').addEventListener('change', function () { var p = padraoAtual(); if (p) renderAbaDoc(p); });
    $$('#aba-pessoa .segmentado button').forEach(function (b) { b.addEventListener('click', function () { S.opcoes.tom = b.getAttribute('data-tom'); salva(); var p = padraoAtual(); if (p) renderAbaPessoa(p); }); });
    $('#cob-prazo').addEventListener('change', function () { S.opcoes.prazo = E.clip(E.clean(this.value), 40); salva(); var p = padraoAtual(); if (p) renderAbaPessoa(p); });
    $('#dl-relatorio').addEventListener('click', baixaRelatorio);
    $('#dl-csv').addEventListener('click', baixaCsv);
    $('#dl-cobrancas').addEventListener('click', baixaCobrancas);
    $('#dl-skill').addEventListener('click', baixaSkill);
    $('#conf-lote').addEventListener('click', function () { irPara(2); });
    $('#conf-novo').addEventListener('click', function () { armado(this, 'Toque de novo: o lote atual sai', novoLote); });
    $('#wipe-btn').addEventListener('click', apagaTudo);
    document.addEventListener('pente:keys-changed', function () { atualizaChip(); if (S.step === 2) renderPrep(); });
    document.addEventListener('pente:model-changed', function () { atualizaChip(); if (S.step === 2) renderPrep(); });
    var km = $('#key-modal');
    if (km && window.MutationObserver) new MutationObserver(function () { if (km.hidden) { atualizaChip(); if (S.step === 2) { renderOcrBox(); renderPrep(); } } }).observe(km, { attributes: true, attributeFilter: ['hidden'] });
    dbGet().then(function (saved) {
      if (saved && saved.versao === 1 && Array.isArray(saved.padroes) && Array.isArray(saved.docs)) {
        S = Object.assign(novoEstado(), saved);
        S.opcoes = Object.assign(novoEstado().opcoes, saved.opcoes || {});
        S.padroes = S.padroes.map(function (p) {
          var r = E.normalizaChecklist(p); if (!r.checklist) return null;
          ['usadoEm', 'editadoEm'].forEach(function (k) { if (p[k] != null) r.checklist[k] = p[k]; });
          r.checklist.itens.forEach(function (it, i) { var o = p.itens && p.itens[i]; if (o && !E.clean(o.texto)) it.texto = ''; });
          return r.checklist;
        }).filter(Boolean);
        S.historico = Array.isArray(S.historico) ? S.historico : [];
      }
      atualizaChip();
      if (!padraoAtual()) S.padraoId = S.padroes.length ? S.padroes[0].id : null;
      irPara(S.step || 1, true);
    });
  }

  // Sair: o login não tem senha, então os campos do formulário saem junto (COR-062).
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#logout-btn') : null;
    if (!t) return;
    if (ctrlAtual) try { ctrlAtual.abort(); } catch (x) {}
    ['#gate-email', '#gate-phone'].forEach(function (s) { var i = $(s); if (i) i.value = ''; });
    var ge = $('#gate-error'); if (ge) { ge.textContent = ''; ge.style.display = 'none'; }
  }, true);

  // Liga quando a tela do app aparece, por qualquer caminho (COR-008/COR-044).
  function quandoApp() { var app = $('#app-screen'); if (app && app.classList.contains('active')) wire(); }
  window.addEventListener('maestria:app-ready', wire);
  document.addEventListener('DOMContentLoaded', function () {
    portaria();
    try { if (sessionStorage.getItem(AVISO_APAGADO)) { sessionStorage.removeItem(AVISO_APAGADO); toast('Tudo apagado deste navegador: padrões, lote, histórico, chave e sessão.'); } } catch (e) { /* ok */ }
    quandoApp();
    var app = $('#app-screen');
    if (app && window.MutationObserver) new MutationObserver(quandoApp).observe(app, { attributes: true, attributeFilter: ['class'] });
  });
})();
