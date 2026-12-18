/**
 * Pente-Fino IA — motor sem DOM (roda no navegador e no Node para os testes).
 *
 * Confere o trabalho da equipe contra o padrão da empresa, documento por documento:
 * - lê o lote (PDF, inclusive escaneado, Word, planilhas, apresentações, textos, páginas e texto colado);
 * - confere sozinho os itens de REGRA (frase obrigatória ou proibida, data, valor em R$, prazo, CNPJ/CPF com
 *   dígito verificador, contato, link, percentual, número de palavras), sem IA e sem custo;
 * - pede à IA só os itens de JULGAMENTO e confere cada trecho que ela citou contra o documento: o que a IA
 *   afirma sem um trecho que exista vira «sem prova»; o que ficou faltando passa por uma segunda leitura;
 * - soma por item (o que mais escapa), por pessoa e pelo lote, escreve a cobrança de cada pessoa e exporta
 *   o relatório, a planilha, as mensagens, o padrão (.json) e o padrão como skill do Claude Code (SKILL.md).
 *
 * Privacidade: CPF, cartão, senha e chave saem já na leitura; para a IA saem também e-mails e telefones; o
 * histórico guarda só números. Leitores, máscara e cliente da OpenRouter vêm do Cérebro IA (mesma casa).
 * Caracteres especiais são montados com String.fromCharCode (COR-097).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.PenteEngine = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var VERSAO_ESTADO = 1;
  var CHARS_POR_TOKEN = 3.6;        // estimativa para português
  var COMBINING = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
  var INVISIVEIS = new RegExp('[' + String.fromCharCode(0x200b) + '-' + String.fromCharCode(0x200d) + String.fromCharCode(0xfeff) + String.fromCharCode(0xad) + ']', 'g');
  var NBSP = new RegExp(String.fromCharCode(0xa0), 'g');
  var SOFT_HYPHEN_CHARS = String.fromCharCode(0x2010) + String.fromCharCode(0x2011);
  var HIFEN_FIM = new RegExp('[-' + SOFT_HYPHEN_CHARS + ']$');

  // ───────────────────────── utilidades de texto
  function clean(v) {
    if (v === null || v === undefined) return '';
    var s = String(v).trim();
    if (/^(null|undefined|n\/a|na|-|none|nenhum|nenhuma)$/i.test(s)) return ''; // COR-015
    return s;
  }
  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function semAcento(s) { return String(s || '').normalize('NFD').replace(COMBINING, ''); }
  function normText(s) {
    return semAcento(s).toLowerCase().replace(/[^\p{L}\p{N}%$]+/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  function tokens(s) { return Math.ceil(String(s || '').length / CHARS_POR_TOKEN); }
  function escapeHTML(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function slugify(s, max) {
    var out = semAcento(s).toLowerCase().replace(/&/g, ' e ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    out = out.slice(0, max || 60).replace(/-+$/g, '');
    return out || 'documento';
  }
  function uniqueSlug(base, taken) {
    var s = base, n = 2;
    while (taken[s]) { s = base + '-' + n; n++; }
    taken[s] = true;
    return s;
  }
  function limpaTexto(s) {
    return String(s || '').normalize('NFC').replace(/\r\n?/g, '\n').replace(INVISIVEIS, '').replace(NBSP, ' ')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replace(/[ \t]+\n/g, '\n');
  }
  function colapsaLinhas(s) { return String(s).replace(/\n{3,}/g, '\n\n').trim(); }
  // hash de 53 bits (cyrb53) para achar cópias idênticas
  function hash53(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0, ch; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  /**
   * Identidade do arquivo de origem, pelos BYTES. Não muda com a transcrição de páginas, com o fichamento
   * nem ao reabrir o .zip (o texto guardado no .zip ganha título e pode sair com contatos ocultos; o hash
   * do texto muda, o do arquivo não). É por ela que "o mesmo arquivo arrastado de novo" é reconhecido (COR-117).
   */
  function hashBytes(u8) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0, n = u8.length; i < n; i++) { var b = u8[i]; h1 = Math.imul(h1 ^ b, 2654435761); h2 = Math.imul(h2 ^ b, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + '.' + u8.length.toString(36);
  }
  function hoje() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dataBR(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || ''); }
  function plural(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }
  function yamlStr(s) { return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"'; }

  // ───────────────────────── bytes e .zip (leitor e escritor reaproveitados do skills-ia)
  var encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function encodeUtf8(s) { return encoder.encode(String(s)); }
  function decodeUtf8(b) { return new TextDecoder('utf-8').decode(b); }
  /** Texto de um arquivo do membro: UTF-8; se não for UTF-8 válido, Windows-1252 (exportações antigas). */
  function decodeText(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8), encoding: 'utf-8' }; }
    catch (e) {
      try { return { text: new TextDecoder('windows-1252').decode(u8), encoding: 'windows-1252' }; }
      catch (e2) { return { text: new TextDecoder('utf-8').decode(u8), encoding: 'utf-8 (com erros)' }; }
    }
  }
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('Este navegador não abre arquivos compactados (.docx, .xlsx, .zip). Use o Chrome, o Edge ou o Safari atualizados.'));
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }
  function isZip(u8) { return u8 && u8.length > 4 && u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04; }
  function isPdf(u8) { return u8 && u8.length > 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46; }
  /** Lê um .zip: [{path, bytes}] (pastas e lixo do macOS ficam de fora). wanted(path) filtra. */
  function readZip(input, wanted) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) return Promise.reject(new Error('Este arquivo não parece um .zip válido.'));
    var count = dv.getUint16(eocd + 10, true), cdOffset = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || cdOffset === 0xffffffff) return Promise.reject(new Error('Este arquivo usa o formato ZIP64, que a ferramenta não lê.'));
    var entries = [], p = cdOffset;
    for (var n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) return Promise.reject(new Error('O índice deste arquivo compactado está corrompido.'));
      var flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      var nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
      var name = decodeUtf8(bytes.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
      entries.push({ name: name, method: method, csize: csize, lho: lho, encrypted: !!(flags & 1) });
      p += 46 + nlen + xlen + clen;
    }
    var out = [], chain = Promise.resolve();
    entries.forEach(function (e) {
      if (/\/$/.test(e.name) || /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(e.name)) return;
      if (wanted && !wanted(e.name)) return;
      chain = chain.then(function () {
        if (e.encrypted) { out.push({ path: e.name, bytes: null, error: 'protegido por senha' }); return; }
        var l = e.lho;
        if (dv.getUint32(l, true) !== 0x04034b50) { out.push({ path: e.name, bytes: null, error: 'cabeçalho corrompido' }); return; }
        var start = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true);
        var data = bytes.subarray(start, start + e.csize);
        if (e.method === 0) { out.push({ path: e.name, bytes: data.slice() }); return; }
        if (e.method === 8) return inflateRaw(data).then(function (u) { out.push({ path: e.name, bytes: u }); }, function () { out.push({ path: e.name, bytes: null, error: 'não deu para descompactar' }); });
        out.push({ path: e.name, bytes: null, error: 'compressão não suportada (' + e.method + ')' });
      });
    });
    return chain.then(function () { return out; });
  }
  /** Escreve um .zip sem compressão (STORE). files = [{path, data: string|Uint8Array}] */
  function writeZip(files) {
    var parts = [], central = [], offset = 0, now = new Date();
    var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() / 2) & 31);
    var dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    files.forEach(function (f) {
      var nameBytes = encodeUtf8(f.path), data = typeof f.data === 'string' ? encodeUtf8(f.data) : f.data, crc = crc32(data);
      var lh = new Uint8Array(30 + nameBytes.length), lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true); lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      var ch = new Uint8Array(46 + nameBytes.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true);
      cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, nameBytes.length, true); cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      parts.push(lh, data); central.push(ch); offset += lh.length + data.length;
    });
    var cdSize = central.reduce(function (a, c) { return a + c.length; }, 0);
    var end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    var all = parts.concat(central, [end]), total = all.reduce(function (a, c) { return a + c.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }

  // ───────────────────────── XML (Office) sem biblioteca
  function xmlDecode(s) {
    return String(s).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, e) {
      if (e[0] === '#') { var cp = (e[1] === 'x' || e[1] === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(cp); } catch (x) { return ''; } }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
    });
  }
  function attr(tag, name) { var m = new RegExp('\\b' + name.replace(':', '\\:') + '="([^"]*)"').exec(tag); return m ? xmlDecode(m[1]) : ''; }
  function mdCell(s) { return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim(); }
  function mdTable(rows, maxRows) {
    rows = rows.filter(function (r) { return r.some(function (c) { return String(c || '').trim() !== ''; }); });
    if (!rows.length) return '';
    var width = rows.reduce(function (a, r) { return Math.max(a, r.length); }, 0);
    var lim = Math.min(rows.length, maxRows || 2000);
    var lines = [];
    for (var i = 0; i < lim; i++) {
      var r = rows[i].slice(); while (r.length < width) r.push('');
      lines.push('| ' + r.map(mdCell).join(' | ') + ' |');
      if (i === 0) lines.push('|' + new Array(width + 1).join(' --- |'));
    }
    if (rows.length > lim) lines.push('', '_(' + (rows.length - lim) + ' linhas a mais não foram incluídas.)_');
    return lines.join('\n');
  }

  // ───────────────────────── leitores
  function fromPlainText(text) {
    var lines = limpaTexto(text).split('\n'), out = [];
    lines.forEach(function (l) {
      var t = l.trim();
      // linha curta em CAIXA ALTA vira título (atas e manuais em .txt costumam usar)
      if (t.length >= 4 && t.length <= 80 && /\p{L}/u.test(t) && t === t.toUpperCase() && !/[.;,]$/.test(t)) out.push('## ' + capitaliza(t));
      else out.push(l.replace(/^\s*[•●▪◦]\s*/, '- '));
    });
    return colapsaLinhas(out.join('\n'));
  }
  function capitaliza(t) {
    var low = t.toLowerCase();
    return low.charAt(0).toUpperCase() + low.slice(1);
  }
  function parseCsv(text) {
    text = limpaTexto(text);
    var first = text.split('\n').slice(0, 5).join('\n');
    var cand = [';', ',', '\t'], delim = ',', best = -1;
    cand.forEach(function (d) { var c = first.split(d).length; if (c > best) { best = c; delim = d; } });
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function fromCsv(text, name) {
    var rows = parseCsv(text);
    return '## ' + tituloDoNome(name) + '\n\n' + mdTable(rows, 1500);
  }
  function colIndex(ref) {
    var m = /^([A-Z]+)/.exec(ref); if (!m) return -1;
    var n = 0; for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  function xmlTexts(xml) { var t = '', re = /<t\b[^>]*>([\s\S]*?)<\/t>/g, m; while ((m = re.exec(xml))) t += xmlDecode(m[1]); return t; }
  function parseSheetXml(xml, shared) {
    var rows = [], rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g, rm;
    while ((rm = rowRe.exec(xml))) {
      var row = [], cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm, next = 0;
      while ((cm = cRe.exec(rm[1]))) {
        var attrs = cm[1] || '', inner = cm[2] || '';
        var r = /\br="([A-Z]+\d+)"/.exec(attrs), t = /\bt="(\w+)"/.exec(attrs);
        var ci = r ? colIndex(r[1]) : next; next = ci + 1;
        var type = t ? t[1] : 'n', v = '';
        if (type === 'inlineStr') v = xmlTexts(inner);
        else {
          var vm = /<v>([\s\S]*?)<\/v>/.exec(inner), raw = vm ? xmlDecode(vm[1]) : '';
          if (type === 's') v = shared[parseInt(raw, 10)] || '';
          else if (type === 'b') v = raw === '1' ? 'VERDADEIRO' : 'FALSO';
          else v = numeroBR(raw);
        }
        row[ci] = v;
      }
      for (var i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      rows.push(row);
    }
    return rows;
  }
  function numeroBR(raw) {
    if (!/^-?\d+(\.\d+)?(E-?\d+)?$/i.test(raw)) return raw;
    var n = Number(raw);
    if (!isFinite(n)) return raw;
    if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n));
    return String(Math.round(n * 100) / 100).replace('.', ',');
  }
  function fromXlsx(bytes) {
    return readZip(bytes, function (n) { return /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n); }).then(function (ents) {
      var files = {}; ents.forEach(function (e) { if (e.bytes) files[e.path] = decodeUtf8(e.bytes); });
      var shared = [], ss = files['xl/sharedStrings.xml'] || '', m, re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
      while ((m = re.exec(ss))) shared.push(xmlTexts(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')));
      var wb = files['xl/workbook.xml'] || '', rels = files['xl/_rels/workbook.xml.rels'] || '';
      var sheets = [], sre = /<sheet\b[^>]*>/g, sm;
      while ((sm = sre.exec(wb))) {
        var nome = attr(sm[0], 'name'), rid = attr(sm[0], 'r:id'), target = '';
        var rel = new RegExp('<Relationship\\b[^>]*Id="' + rid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*>').exec(rels);
        if (rel) target = attr(rel[0], 'Target').replace(/^\/?(xl\/)?/, 'xl/');
        if (/state="hidden"/.test(sm[0])) continue;
        sheets.push({ nome: nome, path: target });
      }
      if (!sheets.length) Object.keys(files).filter(function (n) { return /^xl\/worksheets\//.test(n); }).sort().forEach(function (p, i) { sheets.push({ nome: 'Planilha ' + (i + 1), path: p }); });
      var parts = [];
      sheets.forEach(function (s) {
        if (!files[s.path]) return;
        var t = mdTable(parseSheetXml(files[s.path], shared), 1500);
        if (t) parts.push('## Planilha: ' + s.nome + '\n\n' + t);
      });
      if (!parts.length) throw new Error('Não achei nenhuma planilha com dados dentro do .xlsx.');
      return parts.join('\n\n');
    });
  }
  function docxParagraph(p, numbering) {
    var style = /<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(p), outline = /<w:outlineLvl\b[^>]*w:val="(\d)"/.exec(p);
    var texto = '';
    var re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<w:cr\/>/g, m;
    while ((m = re.exec(p))) texto += m[1] !== undefined ? xmlDecode(m[1]) : (m[0].indexOf('tab') > 0 ? ' ' : '\n');
    texto = texto.replace(/[ \t]+/g, ' ').trim();
    if (!texto) return '';
    var nivel = 0;
    if (style) {
      var sid = semAcento(style[1]).toLowerCase();
      var h = /^(heading|titulo|ttulo|cabecalho)\s*([1-6])$/.exec(sid);
      if (h) nivel = parseInt(h[2], 10);
      else if (/^(title|titulo)$/.test(sid)) nivel = 1;
    }
    if (!nivel && outline) nivel = Math.min(6, parseInt(outline[1], 10) + 1);
    if (nivel) return new Array(Math.min(nivel, 6) + 1).join('#') + ' ' + texto;
    if (/<w:numPr\b/.test(p)) {
      var ilvl = /<w:ilvl\b[^>]*w:val="(\d)"/.exec(p), numId = /<w:numId\b[^>]*w:val="(\d+)"/.exec(p);
      var indent = ilvl ? new Array(parseInt(ilvl[1], 10) + 1).join('  ') : '';
      var ordered = numId && numbering && numbering[numId[1]] === 'ordered';
      return indent + (ordered ? '1. ' : '- ') + texto;
    }
    // lista pelo ESTILO do parágrafo (a numeração mora no estilo, não no parágrafo): "List Bullet", "List Number",
    // "Com marcadores", "Numerada" e as variações com nível (2, 3…)
    if (style) {
      var ls = semAcento(style[1]).toLowerCase().replace(/[\s_-]+/g, '');
      var lm = /^(listbullet|commarcadores|listacommarcadores)(\d)?$/.exec(ls), ln = /^(listnumber|numerada|listanumerada|comnumeracao)(\d)?$/.exec(ls);
      if (lm || ln) return new Array(parseInt((lm || ln)[2] || '1', 10)).join('  ') + (ln ? '1. ' : '- ') + texto;
    }
    return texto;
  }
  function fromDocx(bytes) {
    return readZip(bytes, function (n) { return n === 'word/document.xml' || n === 'word/numbering.xml'; }).then(function (ents) {
      var doc = '', num = '';
      ents.forEach(function (e) { if (e.path === 'word/document.xml' && e.bytes) doc = decodeUtf8(e.bytes); if (e.path === 'word/numbering.xml' && e.bytes) num = decodeUtf8(e.bytes); });
      if (!doc) throw new Error('Este .docx não tem o conteúdo principal (word/document.xml).');
      // listas numeradas × marcadores
      var numbering = {};
      if (num) {
        var abs = {}, am, are = /<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
        while ((am = are.exec(num))) { var fmt = /<w:numFmt\b[^>]*w:val="([^"]+)"/.exec(am[2]); abs[am[1]] = fmt && fmt[1] !== 'bullet' ? 'ordered' : 'bullet'; }
        var nm, nre = /<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g;
        while ((nm = nre.exec(num))) { var a = /<w:abstractNumId\b[^>]*w:val="(\d+)"/.exec(nm[2]); if (a) numbering[nm[1]] = abs[a[1]] || 'bullet'; }
      }
      var body = (/<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(doc) || [, doc])[1];
      var out = [];
      // percorre tabelas e parágrafos na ordem
      var re = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g, m;
      while ((m = re.exec(body))) {
        var chunk = m[0];
        if (chunk.indexOf('<w:tbl') === 0) {
          var rows = [], rr, rre = /<w:tr\b[\s\S]*?<\/w:tr>/g;
          while ((rr = rre.exec(chunk))) {
            var cells = [], cc, cre = /<w:tc\b[\s\S]*?<\/w:tc>/g;
            while ((cc = cre.exec(rr[0]))) {
              var ps = [], pm, pre = /<w:p\b[\s\S]*?<\/w:p>/g;
              while ((pm = pre.exec(cc[0]))) { var t = docxParagraph(pm[0], numbering).replace(/^#+\s*|^\s*(-|1\.)\s+/, ''); if (t) ps.push(t); }
              cells.push(ps.join(' / '));
            }
            rows.push(cells);
          }
          var tb = mdTable(rows, 500);
          if (tb) out.push(tb);
        } else {
          var line = docxParagraph(chunk, numbering);
          if (line) out.push(line);
        }
      }
      var md = [], prevList = false;
      out.forEach(function (l) {
        var isList = /^\s*(-|1\.)\s/.test(l);
        if (md.length && !(isList && prevList)) md.push('');
        md.push(l); prevList = isList;
      });
      return colapsaLinhas(md.join('\n'));
    });
  }
  function fromPptx(bytes) {
    return readZip(bytes, function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); }).then(function (ents) {
      var slides = ents.filter(function (e) { return e.bytes; }).map(function (e) { return { n: parseInt(/slide(\d+)\.xml$/.exec(e.path)[1], 10), xml: decodeUtf8(e.bytes) }; })
        .sort(function (a, b) { return a.n - b.n; });
      if (!slides.length) throw new Error('Não achei slides dentro do .pptx.');
      return slides.map(function (s) {
        var paras = [], pm, pre = /<a:p\b[\s\S]*?<\/a:p>/g;
        while ((pm = pre.exec(s.xml))) {
          var t = '', tm, tre = /<a:t>([\s\S]*?)<\/a:t>/g;
          while ((tm = tre.exec(pm[0]))) t += xmlDecode(tm[1]);
          t = t.trim(); if (t) paras.push(t);
        }
        if (!paras.length) return '';
        return '## Slide ' + s.n + ': ' + paras[0] + (paras.length > 1 ? '\n\n' + paras.slice(1).map(function (p) { return '- ' + p; }).join('\n') : '');
      }).filter(Boolean).join('\n\n');
    });
  }
  /** HTML salvo de uma página: só o conteúdo (scripts, estilos e menus ficam de fora). parse = DOMParser do navegador. */
  function fromHtml(text, parse) {
    if (!parse) return fromPlainText(String(text).replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'));
    var doc = parse(String(text));
    ['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'nav', 'form'].forEach(function (t) {
      var list = doc.querySelectorAll(t); for (var i = 0; i < list.length; i++) list[i].remove();
    });
    var rootEl = doc.querySelector('main') || doc.querySelector('article') || doc.body;
    if (!rootEl) return '';
    var out = [];
    function inline(el) { return String(el.textContent || '').replace(/\s+/g, ' ').trim(); }
    function walk(el) {
      var tag = (el.tagName || '').toLowerCase();
      if (/^h[1-6]$/.test(tag)) { var t = inline(el); if (t) out.push('', new Array(parseInt(tag[1], 10) + 1).join('#') + ' ' + t, ''); return; }
      if (tag === 'p' || tag === 'blockquote' || tag === 'figcaption' || tag === 'dd' || tag === 'dt') { var tp = inline(el); if (tp) out.push('', (tag === 'blockquote' ? '> ' : '') + tp, ''); return; }
      if (tag === 'li') { var tl = inline(el); if (tl) out.push('- ' + tl); return; }
      if (tag === 'table') {
        var rows = [];
        var trs = el.querySelectorAll('tr');
        for (var i = 0; i < trs.length; i++) { var cells = trs[i].querySelectorAll('th,td'), r = []; for (var j = 0; j < cells.length; j++) r.push(inline(cells[j])); rows.push(r); }
        var tb = mdTable(rows, 500); if (tb) out.push('', tb, ''); return;
      }
      if (tag === 'footer' || tag === 'header') { var tf = inline(el); if (tf && tag === 'footer') out.push('', '_Rodapé da página:_ ' + clip(tf, 300), ''); return; }
      var kids = el.children || [];
      if (!kids.length) { var tx = inline(el); if (tx) out.push('', tx, ''); return; }
      for (var k = 0; k < kids.length; k++) walk(kids[k]);
    }
    var title = doc.querySelector('title');
    walk(rootEl);
    var md = colapsaLinhas(out.join('\n'));
    if (title && title.textContent && md.indexOf('# ') !== 0 && !/^#\s/m.test(md)) md = '# ' + title.textContent.trim() + '\n\n' + md;
    return md;
  }
  /** Legendas .srt/.vtt: tira números e tempos, junta as falas em parágrafos e marca o tempo a cada ~2 min. */
  function fromSubtitles(text) {
    var lines = limpaTexto(text).split('\n'), out = [], buf = [], lastMark = -999, curT = 0, speaker = '';
    function flush() { if (buf.length) { out.push(buf.join(' ')); buf = []; } }
    lines.forEach(function (l) {
      var t = l.trim();
      if (!t || /^WEBVTT/i.test(t) || /^NOTE\b/.test(t) || /^\d+$/.test(t)) { if (!t) return; return; }
      var tm = /^(\d{1,2}:)?(\d{1,2}):(\d{2})[.,]\d{1,3}\s*-->/.exec(t);
      if (tm) {
        curT = (tm[1] ? parseInt(tm[1], 10) * 3600 : 0) + parseInt(tm[2], 10) * 60 + parseInt(tm[3], 10);
        if (curT - lastMark >= 120) { flush(); out.push('[' + fmtTempo(curT) + ']'); lastMark = curT; }
        return;
      }
      var v = /^<v\s+([^>]+)>/.exec(t);
      var who = v ? v[1].trim() : '';
      t = t.replace(/<[^>]+>/g, '').trim();
      if (!t) return;
      if (who && who !== speaker) { flush(); speaker = who; buf.push('**' + who + ':** ' + t); }
      else buf.push(t);
      if (buf.join(' ').length > 600) flush();
    });
    flush();
    return out.join('\n\n');
  }
  function fmtTempo(s) { var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + pad2(m) : m) + ':' + pad2(x); }

  /**
   * PDF: recebe as páginas já extraídas pelo pdf.js — [{n, w, h, items:[{s, x, y, size, eol}]}] —
   * e devolve {pages:[md...], escaneadas:[n...]}. Monta as linhas pela posição, acha títulos pelo
   * tamanho da letra, tira cabeçalho/rodapé repetido e número de página, desfaz a hifenização.
   */
  function fromPdfPages(pages) {
    var allLines = [], sizes = {};
    pages.forEach(function (pg) {
      var items = (pg.items || []).filter(function (it) { return it.s && it.s.trim() !== '' || it.eol; });
      var lines = [];
      items.forEach(function (it) {
        var y = Math.round(it.y), size = Math.round((it.size || 10) * 2) / 2;
        var line = null;
        for (var i = lines.length - 1; i >= 0 && i >= lines.length - 4; i--) {
          if (Math.abs(lines[i].y - y) <= Math.max(2, size * 0.35)) { line = lines[i]; break; }
        }
        if (!line) { line = { y: y, parts: [], size: size }; lines.push(line); }
        line.parts.push({ x: it.x, s: it.s || '', w: it.w || 0 });
        if (size > line.size) line.size = size;
      });
      lines.sort(function (a, b) { return b.y - a.y; });
      lines.forEach(function (l) {
        l.parts.sort(function (a, b) { return a.x - b.x; });
        var txt = '', lastEnd = null;
        l.parts.forEach(function (p) {
          if (lastEnd !== null && p.x - lastEnd > 1.5 && !/\s$/.test(txt) && !/^\s/.test(p.s)) txt += ' ';
          txt += p.s; lastEnd = p.x + (p.w || p.s.length * l.size * 0.45);
        });
        l.text = txt.replace(/\s+/g, ' ').trim();
        if (l.text) { var k = String(l.size); sizes[k] = (sizes[k] || 0) + l.text.length; }
      });
      allLines.push(lines.filter(function (l) { return l.text; }));
    });
    // tamanho do corpo = o que tem mais caracteres
    var body = 10, bestChars = -1;
    Object.keys(sizes).forEach(function (k) { if (sizes[k] > bestChars) { bestChars = sizes[k]; body = parseFloat(k); } });
    var bigger = Object.keys(sizes).map(parseFloat).filter(function (s) { return s >= body * 1.18; }).sort(function (a, b) { return b - a; });
    function nivel(size) { var i = bigger.indexOf(size); if (i < 0) { for (var j = 0; j < bigger.length; j++) if (Math.abs(bigger[j] - size) < 0.6) { i = j; break; } } return i < 0 ? 0 : Math.min(i + 1, 3) + 0; }
    // cabeçalho e rodapé: linha (sem números) que se repete no topo/fim de metade ou mais das páginas
    var freq = {}, n = pages.length;
    allLines.forEach(function (lines) {
      var seen = {};
      lines.slice(0, 2).concat(lines.slice(-2)).forEach(function (l) { var k = l.text.replace(/\d+/g, '#').toLowerCase(); if (!seen[k]) { seen[k] = true; freq[k] = (freq[k] || 0) + 1; } });
    });
    function repetida(l) { if (n < 3) return false; var k = l.text.replace(/\d+/g, '#').toLowerCase(); return freq[k] >= Math.max(2, Math.ceil(n * 0.5)); }
    var md = [], escaneadas = [];
    allLines.forEach(function (lines, idx) {
      var chars = lines.reduce(function (a, l) { return a + l.text.length; }, 0);
      if (chars < 60) { escaneadas.push(idx + 1); md.push(''); return; }
      var out = [];
      lines.forEach(function (l, i) {
        if (repetida(l) && (i < 2 || i >= lines.length - 2)) return;
        if (/^(p[aá]gina\s*)?\d{1,4}(\s*(de|\/)\s*\d{1,4})?$/i.test(l.text)) return;
        var lv = l.text.length <= 140 ? nivel(l.size) : 0;
        var t = l.text.replace(/^[•●▪◦·]\s*/, '- ');
        if (lv) out.push({ t: new Array(lv + 2).join('#') + ' ' + t, h: true });
        else out.push({ t: t, h: false });
      });
      // junta linhas do mesmo parágrafo e desfaz a hifenização
      var paras = [], cur = '';
      out.forEach(function (o) {
        if (o.h || /^(- |\d{1,2}[.)] |[a-z]\) )/.test(o.t)) { if (cur) paras.push(cur); cur = ''; paras.push(o.t); return; }
        if (!cur) { cur = o.t; return; }
        if (HIFEN_FIM.test(cur) && /^\p{Ll}/u.test(o.t)) cur = cur.replace(new RegExp('[-' + SOFT_HYPHEN_CHARS + ']$'), '') + o.t;
        else if (/[.:;!?]$/.test(cur) && /^\p{Lu}/u.test(o.t) && cur.length < 90) { paras.push(cur); cur = o.t; }
        else cur += ' ' + o.t;
      });
      if (cur) paras.push(cur);
      var pageMd = [], prevList = false;
      paras.forEach(function (p) {
        var isList = /^(- |\d{1,2}[.)] |[a-z]\) )/.test(p);
        if (pageMd.length && !(isList && prevList)) pageMd.push('');
        pageMd.push(p); prevList = isList;
      });
      md.push(pageMd.join('\n'));
    });
    return { pages: md, escaneadas: escaneadas };
  }
  /** Junta as páginas de um PDF com o marcador de página (comentário HTML, só para quem lê o arquivo). */
  function joinPdfPages(pages, transcritas) {
    return pages.map(function (p, i) {
      var mark = '<!-- página ' + (i + 1) + (transcritas && transcritas[i + 1] ? ' · transcrita por IA a partir da imagem; confira números e nomes' : '') + ' -->';
      return mark + (p ? '\n\n' + p : '\n\n_(página sem texto: escaneada; ainda não transcrita)_');
    }).join('\n\n');
  }

  // ───────────────────────── tipos de arquivo
  var TIPOS = {
    pdf: 'PDF', docx: 'Word', xlsx: 'Planilha', pptx: 'Apresentação', csv: 'Planilha (CSV)', txt: 'Texto', md: 'Markdown',
    html: 'Página da web', vtt: 'Transcrição', srt: 'Transcrição', json: 'Dados (JSON)', imagem: 'Imagem (foto/escaneado)'
  };
  function detectKind(name, u8) {
    var ext = (/\.([a-z0-9]+)$/i.exec(name || '') || [, ''])[1].toLowerCase();
    if (ext === 'zip') return 'zip';
    if (ext === 'pdf' || isPdf(u8)) return 'pdf';
    if (ext === 'docx') return 'docx';
    if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
    if (ext === 'pptx') return 'pptx';
    if (ext === 'csv' || ext === 'tsv') return 'csv';
    if (ext === 'md' || ext === 'markdown') return 'md';
    if (ext === 'txt' || ext === 'text' || ext === 'log') return 'txt';
    if (ext === 'html' || ext === 'htm') return 'html';
    if (ext === 'vtt') return 'vtt';
    if (ext === 'srt') return 'srt';
    if (ext === 'json') return 'json';
    if (/^(jpe?g|png|webp)$/.test(ext)) return 'imagem';
    if (/^(doc|xls|ppt|rtf|odt|ods|odp|pages|numbers|key)$/.test(ext)) return 'antigo';
    return 'desconhecido';
  }
  function motivoNaoLido(kind, name) {
    if (kind === 'antigo') return 'Formato antigo ou de outro programa (' + ((/\.([a-z0-9]+)$/i.exec(name) || [, ''])[1]) + '). Salve como .docx, .xlsx, .pptx ou .pdf e arraste de novo.';
    return 'Formato que a ferramenta não lê. Aceitos: PDF, Word (.docx), planilhas (.xlsx, .csv), apresentações (.pptx), textos (.txt, .md), páginas (.html), transcrições (.vtt, .srt), fotos de documentos (.jpg, .png).';
  }
  function tituloDoNome(name) {
    var base = String(name || 'documento').replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    return base.charAt(0).toUpperCase() + base.slice(1);
  }

  // ───────────────────────── dados sensíveis
  function soDigitos(s) { return String(s).replace(/\D/g, ''); }
  function cpfValido(s) {
    var d = soDigitos(s); if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    var sum = 0, i; for (i = 0; i < 9; i++) sum += +d[i] * (10 - i);
    var r = (sum * 10) % 11; if (r === 10) r = 0; if (r !== +d[9]) return false;
    sum = 0; for (i = 0; i < 10; i++) sum += +d[i] * (11 - i);
    r = (sum * 10) % 11; if (r === 10) r = 0; return r === +d[10];
  }
  function cnpjValido(s) {
    var d = soDigitos(s); if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    function dv(len) { var w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], s2 = 0; for (var i = 0; i < len; i++) s2 += +d[i] * w[i]; var r = s2 % 11; return r < 2 ? 0 : 11 - r; }
    return dv(12) === +d[12] && dv(13) === +d[13];
  }
  function luhn(s) {
    var d = soDigitos(s); if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) return false;
    var sum = 0, alt = false; for (var i = d.length - 1; i >= 0; i--) { var n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; }
    return sum % 10 === 0;
  }
  var RE_SEGREDOS = [
    { tipo: 'chave', re: /\bsk-(?:or-v1-|ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
    { tipo: 'chave', re: /\bAKIA[0-9A-Z]{16}\b/g },
    { tipo: 'chave', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
    { tipo: 'chave', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
    { tipo: 'chave', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
    { tipo: 'chave', re: /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/g },
    { tipo: 'chave', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
    { tipo: 'senha', re: /\b(senha|password|passwd|pwd|token|api[ _-]?key|chave de api|pin)\b(\s*(do|da|de)\s+[\p{L} ]{2,30})?\s*[:=]\s*(?!\[senha oculta\])\S+/giu } // idempotente: não mascara de novo
  ];
  /** Acha dados sensíveis. Devolve [{tipo, inicio, fim, valor}] sem sobreposição. */
  function findSensitive(text) {
    var s = String(text || ''), hits = [];
    function add(tipo, a, b) { hits.push({ tipo: tipo, inicio: a, fim: b, valor: s.slice(a, b) }); }
    RE_SEGREDOS.forEach(function (r) { r.re.lastIndex = 0; var m; while ((m = r.re.exec(s))) add(r.tipo, m.index, m.index + m[0].length); });
    var m;
    var reCpf = /(?<![\d.\/-])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d\/-])(?!\.\d)/g;
    while ((m = reCpf.exec(s))) if (cpfValido(m[0])) add('cpf', m.index, m.index + m[0].length);
    var reCnpj = /(?<![\d.\/-])\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?![\d\/-])(?!\.\d)/g;
    while ((m = reCnpj.exec(s))) if (cnpjValido(m[0])) add('cnpj', m.index, m.index + m[0].length);
    var reCard = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
    while ((m = reCard.exec(s))) if (luhn(m[0]) && !cpfValido(m[0]) && !cnpjValido(m[0])) add('cartao', m.index, m.index + m[0].length);
    var reMail = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    while ((m = reMail.exec(s))) add('email', m.index, m.index + m[0].length);
    var reTel = /(?<![\d\w])(?:\+?55\s?)?\(?\d{2}\)?\s?(?:9\s?)?\d{4}[-\s]?\d{4}(?![\d\w])/g;
    while ((m = reTel.exec(s))) if (!cpfValido(m[0]) && soDigitos(m[0]).length >= 10) add('telefone', m.index, m.index + m[0].length);
    hits.sort(function (a, b) { return a.inicio - b.inicio || (b.fim - b.inicio) - (a.fim - a.inicio); });
    var out = [], end = -1;
    hits.forEach(function (h) { if (h.inicio >= end) { out.push(h); end = h.fim; } });
    return out;
  }
  var ROTULO_OCULTO = { cpf: '[CPF oculto]', cnpj: '[CNPJ]', cartao: '[cartão oculto]', chave: '[chave oculta]', senha: '[senha oculta]', email: '[e-mail]', telefone: '[telefone]' };
  // Nome de cada tipo de dado oculto, no singular e no plural: «1 CPF», «2 chaves», «2 cartões». Um só lugar para a
  // linha do documento, o quadro de conferência e o relatório (antes: «2 chave» e «1 cpf» — aceitação de 10/12).
  var NOME_TIPO = { cpf: ['CPF', 'CPFs'], cnpj: ['CNPJ', 'CNPJs'], cartao: ['cartão', 'cartões'], chave: ['chave', 'chaves'], senha: ['senha', 'senhas'], email: ['e-mail', 'e-mails'], telefone: ['telefone', 'telefones'] };
  function rotuloOculto(tipo, n) { var r = NOME_TIPO[tipo]; return n + ' ' + (r ? (n === 1 ? r[0] : r[1]) : tipo); }
  /** Mascara os tipos pedidos. tipos = {cpf:true,...}. A senha guarda o rótulo ("Senha do sistema: [senha oculta]"). */
  function maskSensitive(text, tipos) {
    var s = String(text || ''), hits = findSensitive(s), out = '', pos = 0, cont = {};
    hits.forEach(function (h) {
      if (!tipos[h.tipo]) return;
      cont[h.tipo] = (cont[h.tipo] || 0) + 1;
      out += s.slice(pos, h.inicio);
      if (h.tipo === 'senha') { var lab = /^[^:=]+[:=]\s*/.exec(h.valor); out += (lab ? lab[0] : '') + ROTULO_OCULTO.senha; }
      else out += ROTULO_OCULTO[h.tipo];
      pos = h.fim;
    });
    return { text: out + s.slice(pos), contagem: cont };
  }

  // ───────────────────────── JSON robusto (COR-032/075)
  function stripToObject(s) {
    s = String(s).replace(/```json/gi, '').replace(/```/g, '').trim();
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b !== -1 && b > a) s = s.slice(a, b + 1);
    return s;
  }
  function tryParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  function balancedObject(s) {
    s = String(s); var start = s.indexOf('{'); if (start === -1) return null;
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < s.length; i++) {
      var ch = s.charAt(i);
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return s.slice(start, i + 1); }
    }
    return null;
  }
  function parseJSONLadder(raw) {
    var s = stripToObject(raw), o = tryParse(s); if (o) return o;
    var b = balancedObject(String(raw).replace(/```json/gi, '').replace(/```/g, ''));
    if (b) { o = tryParse(b); if (o) return o; o = tryParse(b.replace(/,\s*([}\]])/g, '$1')); if (o) return o; }
    var s2 = s.replace(/,\s*([}\]])/g, '$1'); o = tryParse(s2); if (o) return o;
    var s3 = s2.replace(/[\x00-\x1f]+/g, ' '); o = tryParse(s3); if (o) return o;
    var s4 = s3.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"); o = tryParse(s4); if (o) return o;
    return null;
  }

  // ───────────────────────── texto que vem do modelo
  // O modelo às vezes devolve a quebra de linha ESCAPADA DUAS VEZES dentro do JSON ("\\n"): depois do parse fica
  // a barra + n como texto. Uma citação de duas linhas seguidas do documento virava «trecho não existe» e a tela
  // mostrava o "\n" cru (aceitação de 10/12, COR-126). Só texto do modelo passa por aqui.
  function semEscapes(s) { return String(s || '').replace(/\\r\\n|\\[nr]/g, '\n').replace(/\\t/g, ' '); }
  function str(v, n) { return clip(semEscapes(clean(v)), n || 400); }
  function arr(v) { return Array.isArray(v) ? v : []; }

  // ═════════════════════════════════════════════════════════════════════════════════════
  // PENTE-FINO — o padrão (checklist), a conferência de cada documento e a cobrança.
  // ═════════════════════════════════════════════════════════════════════════════════════
  var MAX_TEXTO = 400000;        // caracteres guardados por documento
  var MAX_PARA_IA = 100000;      // caracteres de um documento que vão para a IA
  var MAX_ITENS = 25;            // itens por padrão
  var SEMPRE_OCULTO = { cpf: true, cartao: true, chave: true, senha: true };   // nem na tela, nem gravado
  var OCULTO_IA = { email: true, telefone: true };                              // a mais, só no texto da IA
  var TUDO_OCULTO = { cpf: true, cartao: true, chave: true, senha: true, email: true, telefone: true };
  var SEM_RESP = 'Sem responsável';

  var PESOS = { obrigatorio: 3, importante: 2, desejavel: 1 };
  var NOME_PESO = { obrigatorio: 'Obrigatório', importante: 'Importante', desejavel: 'Desejável' };
  var STATUS = {
    cumprido: { nome: 'Cumprido', valor: 1 },
    parcial: { nome: 'Em parte', valor: 0.5 },
    faltando: { nome: 'Faltando', valor: 0 },
    sem_prova: { nome: 'Sem prova: confira', valor: 0 },
    sem_resposta: { nome: 'A IA não respondeu', valor: 0 },
    nao_se_aplica: { nome: 'Não se aplica', valor: null },
    pendente: { nome: 'Falta conferir', valor: null }
  };
  var VEREDITO = { passa: 'Passa', ajustar: 'Ajustar', nao_passa: 'Não passa', incompleto: 'Falta conferir' };

  function fmtNum(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function novoId(p) { return (p || 'x') + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3); }
  function brancos(n) { return n > 0 ? new Array(n + 1).join(' ') : ''; }
  /** Comentários HTML (marcadores de página do PDF) viram espaços do mesmo tamanho: as posições não mudam. */
  function semComentarios(s) { return String(s || '').replace(/<!--[\s\S]*?-->/g, function (m) { return brancos(m.length); }); }
  function contaPalavras(s) { return (semComentarios(s).replace(/_\(página sem texto:[^)]*\)_/g, ' ').match(/[\p{L}\p{N}]+/gu) || []).length; }

  // ───────────────────────── texto normalizado com o mapa de volta para o original
  /** Como normText, mas guarda para cada caractere normalizado a posição no texto de origem. */
  function normComMapa(s) {
    s = String(s || '');
    var out = [], idx = [], espaco = true;
    for (var i = 0; i < s.length; i++) {
      var base = s.charAt(i).normalize('NFD').replace(COMBINING, '').toLowerCase();
      for (var k = 0; k < base.length; k++) {
        var c = base.charAt(k);
        if (/[\p{L}\p{N}%$]/u.test(c)) { out.push(c); idx.push(i); espaco = false; }
        else if (!espaco) { out.push(' '); idx.push(i); espaco = true; }
      }
    }
    while (out.length && out[out.length - 1] === ' ') { out.pop(); idx.pop(); }
    return { norm: out.join(''), idx: idx };
  }
  function lcsPos(a, b) {
    var n = a.length, m = b.length; if (!n || !m) return { len: 0, fimB: -1 };
    var prev = new Uint16Array(m + 1), cur = new Uint16Array(m + 1), best = 0, bestJ = -1;
    for (var i = 1; i <= n; i++) {
      var ai = a.charCodeAt(i - 1);
      for (var j = 1; j <= m; j++) {
        if (ai === b.charCodeAt(j - 1)) { var v = prev[j - 1] + 1; cur[j] = v; if (v > best) { best = v; bestJ = j; } } else cur[j] = 0;
      }
      var t = prev; prev = cur; cur = t; cur.fill(0);
    }
    return { len: best, fimB: bestJ };
  }
  /**
   * Acha no texto o trecho citado pela IA. Acentos, maiúsculas, pontuação e espaços não contam; reticências
   * dividem o trecho em partes que precisam aparecer na ordem; sem isso, 80% contínuo serve («aproximado»).
   * Devolve {ini, fim, modo} no texto de origem, ou null (o trecho não existe: a IA inventou ou parafraseou).
   */
  function achaTrecho(quote, texto, H) {
    quote = semEscapes(quote);
    var q = normComMapa(quote).norm;
    if (q.length < 8) return null;
    H = H || normComMapa(texto);
    var hay = H.norm;
    function span(a, len) { return pontua({ ini: H.idx[a], fim: H.idx[a + len - 1] + 1 }); }
    // a normalização tira a pontuação das pontas; se o trecho citado abre ou fecha com ela e o texto também, ela entra no destaque
    function pontua(r) {
      var q = String(quote).trim(), cauda = /[^\p{L}\p{N}%$]*$/u.exec(q)[0], cabeca = /^[^\p{L}\p{N}%$]*/u.exec(q)[0], f = r.fim, a = r.ini;
      for (var i = 0; i < cauda.length && f < texto.length; i++) { var c = cauda.charAt(i); if (/\s/.test(c)) continue; if (texto.charAt(f) === c) f++; else break; }
      for (var j = cabeca.length - 1; j >= 0 && a > 0; j--) { var d = cabeca.charAt(j); if (/\s/.test(d)) continue; if (texto.charAt(a - 1) === d) a--; else break; }
      r.ini = a; r.fim = f; return r;
    }
    var k = hay.indexOf(q);
    if (k !== -1) { var r0 = span(k, q.length); r0.modo = 'exato'; return r0; }
    var parts = String(quote).split(/\.\.\.|…|\[\s*\.\.\.\s*\]|\[…\]|\(\s*\.\.\.\s*\)/).map(function (p) { return normComMapa(p).norm; }).filter(function (p) { return p.length >= 8; });
    if (parts.length > 1) {
      var pos = 0, first = -1, last = null, todas = true;
      for (var i = 0; i < parts.length; i++) {
        var kk = hay.indexOf(parts[i], pos);
        if (kk === -1) { todas = false; break; }
        if (first < 0) first = kk;
        last = { k: kk, len: parts[i].length }; pos = kk + parts[i].length;
      }
      if (todas) { var rp = pontua({ ini: H.idx[first], fim: H.idx[last.k + last.len - 1] + 1 }); rp.modo = 'partes'; return rp; }
    }
    if (q.length <= 400) {
      var need = Math.max(14, Math.floor(q.length * 0.8)), off = 0, win = hay;
      if (hay.length > 8000) {
        var words = q.split(' ').filter(function (w) { return w.length >= 5; }).slice(0, 4), at = -1;
        for (var w = 0; w < words.length && at < 0; w++) at = hay.indexOf(words[w]);
        if (at < 0) return null;
        off = Math.max(0, at - 1500); win = hay.slice(off, at + 1500 + q.length);
      }
      var L = lcsPos(q, win);
      if (L.len >= need) { var r1 = span(off + L.fimB - L.len, L.len); r1.modo = 'aproximado'; return r1; }
    }
    return null;
  }

  // ───────────────────────── máscara com mapa de posições (o que a IA vê → o texto da tela)
  /** Oculta os tipos pedidos e devolve o mapa {m0,m1,o0,o1} de cada troca, para levar posições de volta. */
  function mascaraComMapa(texto, tipos) {
    var s = String(texto || ''), hits = findSensitive(s), out = '', pos = 0, mapa = [], cont = {};
    hits.forEach(function (h) {
      if (!tipos[h.tipo]) return;
      cont[h.tipo] = (cont[h.tipo] || 0) + 1;
      out += s.slice(pos, h.inicio);
      var rep;
      if (h.tipo === 'senha') { var lab = /^[^:=]+[:=]\s*/.exec(h.valor); rep = (lab ? lab[0] : '') + ROTULO_OCULTO.senha; }
      else rep = ROTULO_OCULTO[h.tipo];
      mapa.push({ m0: out.length, m1: out.length + rep.length, o0: h.inicio, o1: h.fim });
      out += rep; pos = h.fim;
    });
    return { texto: out + s.slice(pos), mapa: mapa, contagem: cont };
  }
  /** Posição no texto mascarado → posição no texto de origem (fim = posição exclusiva de fim). */
  function posOriginal(mapa, p, fim) {
    var delta = 0;
    for (var i = 0; i < (mapa || []).length; i++) {
      var g = mapa[i];
      if (fim ? p <= g.m0 : p < g.m0) break;
      if (fim ? p <= g.m1 : p < g.m1) return fim ? g.o1 : g.o0;
      delta = g.o1 - g.m1;
    }
    return p + delta;
  }
  function mascaraTudo(s) { return maskSensitive(String(s || ''), TUDO_OCULTO).text; }
  function limpaSaida(s) { return maskSensitive(String(s || ''), SEMPRE_OCULTO).text; }

  // ───────────────────────── regras conferidas pela própria ferramenta (sem IA)
  var REGRAS = {
    frase: { nome: 'Contém a frase', param: 'texto', dica: 'Ex.: validade da proposta | proposta válida por' },
    nao_contem: { nome: 'Não pode conter', param: 'texto', dica: 'Ex.: garantia de resultado | 100% garantido' },
    data: { nome: 'Tem uma data' },
    valor: { nome: 'Tem um valor em R$' },
    prazo: { nome: 'Tem um prazo (dias, semanas, meses ou data)' },
    percentual: { nome: 'Tem um percentual (%)' },
    cnpj: { nome: 'Tem um CNPJ válido' },
    cpf: { nome: 'Tem um CPF válido' },
    cpf_cnpj: { nome: 'Tem um CPF ou um CNPJ válido' },
    email: { nome: 'Tem um e-mail' },
    telefone: { nome: 'Tem um telefone' },
    contato: { nome: 'Tem e-mail ou telefone' },
    link: { nome: 'Tem um link' },
    max_palavras: { nome: 'No máximo N palavras', param: 'numero', dica: 'Ex.: 150' },
    min_palavras: { nome: 'No mínimo N palavras', param: 'numero', dica: 'Ex.: 80' }
  };
  var MESES = 'janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';
  var EXTENSO = 'cento e vinte|quarenta e cinco|um|uma|dois|duas|três|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|sessenta|noventa';
  var RE_CPF = /(?<![\d.\/-])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d\/-])(?!\.\d)/g;
  var RE_CNPJ = /(?<![\d.\/-])\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?![\d\/-])(?!\.\d)/g;
  // formatados (com pontos, barra e traço): só estes contam como «CPF/CNPJ digitado errado»; um número solto de 11 ou 14 dígitos não
  var RE_CPF_FMT = /(?<![\d.\/-])\d{3}\.\d{3}\.\d{3}-\d{2}(?![\d\/-])(?!\.\d)/g;
  var RE_CNPJ_FMT = /(?<![\d.\/-])\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?![\d\/-])(?!\.\d)/g;
  var RE = {
    data: [
      /(?<![\d\/.-])(0?[1-9]|[12]\d|3[01])[\/.-](0?[1-9]|1[0-2])[\/.-](\d{4}|\d{2})(?![\d\/-])(?!\.\d)/g,
      new RegExp('(?<![\\p{L}\\d])(0?[1-9]|[12]\\d|3[01])(?:º|°)?\\s+de\\s+(' + MESES + ')(?:\\s+de\\s+\\d{4})?(?![\\p{L}])', 'giu'),
      /(?<!\d)(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/g
    ],
    valor: [
      /R\$\s?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?!\d)|R\$\s?\d+(?:,\d{1,2})?(?![\d.])/g,
      /(?<![\d.,])\d{1,3}(?:\.\d{3})*(?:,\d{2})?\s*(?:mil\s+)?reais(?![\p{L}])/giu
    ],
    prazo: [
      new RegExp('(?<![\\p{L}\\d])(\\d{1,3}|' + EXTENSO + ')\\s*(?:\\(\\s*[\\p{L} ]+\\s*\\)\\s*)?(dias?|semanas?|meses|mês|mes|horas?)(?:\\s+(?:úteis|uteis|corridos))?(?![\\p{L}])', 'giu'),
      new RegExp('(?<![\\p{L}])(?:até|ate|no dia|para o dia|entrega(?:r)?\\s+(?:em|até|ate|no dia))\\s+(?:o\\s+dia\\s+)?(0?[1-9]|[12]\\d|3[01])[\\/.-](0?[1-9]|1[0-2])(?:[\\/.-](\\d{4}|\\d{2}))?(?![\\d])', 'giu')
    ],
    percentual: [/(?<![\d.,])\d{1,3}(?:[.,]\d{1,2})?\s?%/g],
    email: [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
    telefone: [/(?<![\d\w])(?:\+?55\s?)?\(?\d{2}\)?\s?(?:9\s?)?\d{4}[-\s]?\d{4}(?![\d\w])/g],
    link: [/\bhttps?:\/\/[^\s<>"')\]]+|\bwww\.[^\s<>"')\]]+/gi]
  };
  function achaTodos(res, s, max, filtro) {
    var out = [];
    res.forEach(function (re) {
      re.lastIndex = 0; var m;
      while ((m = re.exec(s)) && out.length < 60) {
        if (!m[0].length) { re.lastIndex++; continue; }
        if (!filtro || filtro(m[0])) out.push({ ini: m.index, fim: m.index + m[0].length });
      }
    });
    out.sort(function (a, b) { return a.ini - b.ini || (b.fim - b.ini) - (a.fim - a.ini); });
    var res2 = [], end = -1;
    out.forEach(function (h) { if (h.ini >= end) { res2.push(h); end = h.fim; } });
    return max ? res2.slice(0, max) : res2;
  }
  function achaLiteral(s, lit) { var out = [], k = -1; while ((k = s.indexOf(lit, k + 1)) !== -1 && out.length < 20) out.push({ ini: k, fim: k + lit.length }); return out; }
  function alternativas(param) {
    return String(param || '').split(/\s*[|;]\s*/).map(function (x) { return x.trim(); }).filter(function (x) { return normComMapa(x).norm.length >= 2; }).slice(0, 12);
  }
  /** Frase do padrão no texto: palavras inteiras, sem contar acento, maiúscula e pontuação. */
  function achaFrase(alts, texto, H) {
    H = H || normComMapa(texto);
    var out = [];
    alts.forEach(function (a) {
      var q = normComMapa(a).norm; if (!q) return;
      var from = 0, k;
      while ((k = H.norm.indexOf(q, from)) !== -1 && out.length < 30) {
        var antes = k === 0 || H.norm.charAt(k - 1) === ' ';
        var depois = k + q.length >= H.norm.length || H.norm.charAt(k + q.length) === ' ';
        if (antes && depois) out.push({ ini: H.idx[k], fim: H.idx[k + q.length - 1] + 1, alt: a });
        from = k + 1;
      }
    });
    out.sort(function (a, b) { return a.ini - b.ini; });
    return out;
  }
  function aspas(list) { return list.map(function (a) { return '"' + a + '"'; }).join(' nem '); }
  /** Confere um item de regra no texto da tela. → {status: cumprido|faltando, evid:[{ini,fim}], nota} */
  function confereRegra(item, texto) {
    var r = item.regra || {}, tipo = r.tipo, s = semComentarios(texto), ev;
    function ok(e, n) { return { status: 'cumprido', evid: (e || []).slice(0, 3).map(function (x) { return { ini: x.ini, fim: x.fim }; }), nota: n || '' }; }
    function falta(n, e) { return { status: 'faltando', evid: (e || []).slice(0, 3).map(function (x) { return { ini: x.ini, fim: x.fim }; }), nota: n || '' }; }
    function achou(lista, nomeVazio) {
      if (!lista.length) return falta(nomeVazio);
      return ok(lista, 'Achou «' + clip(s.slice(lista[0].ini, lista[0].fim).replace(/\s+/g, ' '), 60) + '»' + (lista.length > 1 ? ' e outros' : '') + '.');
    }
    function docErrado(res, valido, nome) {
      var v = achaTodos(res, s, 3, valido);
      if (v.length) return achou(v, '');
      var errados = achaTodos([RE_CPF_FMT, RE_CNPJ_FMT], s, 3, function (m) { return !cpfValido(m) && !cnpjValido(m); });
      if (errados.length) return falta('Tem um número com cara de CPF ou CNPJ, mas os dígitos não conferem: «' + s.slice(errados[0].ini, errados[0].fim) + '». Confira se foi digitado errado.', errados);
      return falta('Nenhum ' + nome + ' válido no documento.');
    }
    switch (tipo) {
      case 'frase': {
        var alts = alternativas(r.param);
        if (!alts.length) return falta('A regra não diz qual frase procurar.');
        ev = achaFrase(alts, s);
        return ev.length ? ok(ev, 'Achou "' + ev[0].alt + '".') : falta('Não achou ' + aspas(alts) + '.');
      }
      case 'nao_contem': {
        var proib = alternativas(r.param);
        if (!proib.length) return ok([], 'A regra não diz qual frase é proibida.');
        ev = achaFrase(proib, s);
        return ev.length ? falta('Contém "' + ev[0].alt + '", que o padrão não permite.', ev) : ok([], 'Não contém ' + aspas(proib) + '.');
      }
      case 'max_palavras': case 'min_palavras': {
        var n = parseInt(String(r.param || '').replace(/\D/g, ''), 10);
        if (!(n > 0)) return falta('A regra não diz o número de palavras.');
        var c = contaPalavras(texto), passa = tipo === 'max_palavras' ? c <= n : c >= n;
        var t = fmtNum(c) + ' palavras (' + (tipo === 'max_palavras' ? 'máximo ' : 'mínimo ') + fmtNum(n) + ').';
        return passa ? ok([], t) : falta(t);
      }
      case 'data': return achou(achaTodos(RE.data, s, 3), 'Nenhuma data no documento.');
      case 'valor': return achou(achaTodos(RE.valor, s, 3), 'Nenhum valor em R$ no documento.');
      case 'prazo': return achou(achaTodos(RE.prazo, s, 3), 'Nenhum prazo (dias, semanas, meses ou data) no documento.');
      case 'percentual': return achou(achaTodos(RE.percentual, s, 3), 'Nenhum percentual no documento.');
      case 'email': return achou(achaTodos(RE.email, s, 3), 'Nenhum e-mail no documento.');
      case 'telefone': return achou(achaTodos(RE.telefone, s, 3, function (m) { return !cpfValido(m) && soDigitos(m).length >= 10; }), 'Nenhum telefone no documento.');
      case 'contato': return achou(achaTodos(RE.email.concat(RE.telefone), s, 3, function (m) { return m.indexOf('@') >= 0 || (!cpfValido(m) && soDigitos(m).length >= 10); }), 'Nenhum e-mail nem telefone no documento.');
      case 'link': return achou(achaTodos(RE.link, s, 3), 'Nenhum link no documento.');
      case 'cpf': {
        var oc = achaLiteral(s, ROTULO_OCULTO.cpf);
        return oc.length ? ok(oc, 'Achou um CPF válido (fica oculto na tela).') : docErrado([RE_CPF], cpfValido, 'CPF');
      }
      case 'cnpj': return docErrado([RE_CNPJ], cnpjValido, 'CNPJ');
      case 'cpf_cnpj': {
        var oc2 = achaLiteral(s, ROTULO_OCULTO.cpf);
        return oc2.length ? ok(oc2, 'Achou um CPF válido (fica oculto na tela).') : docErrado([RE_CNPJ], cnpjValido, 'CPF nem CNPJ');
      }
      default: return { status: 'pendente', evid: [], nota: 'Regra desconhecida.' };
    }
  }
  function descreveRegra(regra) {
    var d = REGRAS[regra && regra.tipo];
    if (!d) return '';
    if (regra.tipo === 'frase') return 'contém ' + aspas(alternativas(regra.param)).replace(/ nem /g, ' ou ');
    if (regra.tipo === 'nao_contem') return 'não contém ' + aspas(alternativas(regra.param));
    if (regra.tipo === 'max_palavras') return 'no máximo ' + fmtNum(parseInt(regra.param, 10) || 0) + ' palavras';
    if (regra.tipo === 'min_palavras') return 'no mínimo ' + fmtNum(parseInt(regra.param, 10) || 0) + ' palavras';
    return d.nome.charAt(0).toLowerCase() + d.nome.slice(1);
  }

  // ───────────────────────── documentos do lote
  /**
   * Lê um arquivo do lote. opts: { parseHTML(text) → Document, pdfPages: [...] (PDF já extraído pelo app) }.
   * Devolve {id, nome, caminho, kind, texto, pg?, escaneadas, transcritas, responsavel, avisos, palavras, hash}.
   * CPF, cartão, senha e chave saem já na leitura: não aparecem na tela nem ficam gravados.
   */
  function lerDocumento(name, bytes, opts) {
    opts = opts || {};
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    var kind = opts.kind || detectKind(name, u8);
    if (kind === 'zip') kind = 'desconhecido';
    var p;
    if (kind === 'pdf') p = Promise.resolve(fromPdfPages(opts.pdfPages || []));
    else if (kind === 'docx') p = fromDocx(u8);
    else if (kind === 'xlsx') p = fromXlsx(u8);
    else if (kind === 'pptx') p = fromPptx(u8);
    else if (kind === 'imagem') p = Promise.resolve({ pages: [''], escaneadas: [1] });
    else if (kind === 'csv' || kind === 'txt' || kind === 'md' || kind === 'html' || kind === 'vtt' || kind === 'srt' || kind === 'json') {
      var dec = decodeText(u8), t = dec.text;
      if (kind === 'csv') p = Promise.resolve(fromCsv(t, name));
      else if (kind === 'md') p = Promise.resolve(colapsaLinhas(limpaTexto(t)));
      else if (kind === 'html') p = Promise.resolve(fromHtml(t, opts.parseHTML));
      else if (kind === 'vtt' || kind === 'srt') p = Promise.resolve(fromSubtitles(t));
      else if (kind === 'json') p = Promise.resolve(clip(limpaTexto(t), 60000));
      else p = Promise.resolve(fromPlainText(t));
      if (dec.encoding !== 'utf-8') opts._aviso = 'O arquivo não estava em UTF-8; foi lido como ' + dec.encoding + '. Confira os acentos.';
    } else return Promise.reject(Object.assign(new Error(motivoNaoLido(kind, name)), { naoLido: true, kind: kind }));
    return p.then(function (res) {
      var caminho = String(name || 'documento');
      var doc = novoDoc(caminho.replace(/^.*\//, ''), kind);
      doc.caminho = caminho; doc.hashFonte = hashBytes(u8);
      doc.responsavel = opts.responsavel != null ? clip(clean(opts.responsavel), 60) : responsavelDoCaminho(caminho);
      if (opts._aviso) doc.avisos.push(opts._aviso);
      if (typeof res === 'object' && res && res.pages) {
        doc.pg = res.pages.map(function (x) { return limpaTexto(x); });
        doc.escaneadas = res.escaneadas.slice();
        doc.paginas = res.pages.length;
      } else doc.bruto = limpaTexto(res);
      return finalizaDocumento(doc);
    });
  }
  function novoDoc(nome, kind) {
    return { id: novoId('d'), nome: String(nome || 'documento'), caminho: String(nome || ''), kind: kind || 'txt', responsavel: '', avisos: [],
      escaneadas: [], transcritas: {}, resultado: null, lidoEm: hoje() };
  }
  /** Texto colado na tela vira documento do lote. */
  function docDeTexto(nome, texto, responsavel) {
    var doc = novoDoc(clean(nome) || 'Texto colado', 'texto');
    doc.bruto = colapsaLinhas(limpaTexto(texto));
    doc.responsavel = clip(clean(responsavel), 60);
    return finalizaDocumento(doc);
  }
  /** «Maria/proposta-acme.pdf» (pasta arrastada, uma por pessoa) → «Maria». */
  function responsavelDoCaminho(caminho) {
    var partes = String(caminho || '').split('/').filter(Boolean);
    if (partes.length < 2) return '';
    var pasta = partes[partes.length - 2].replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return /^\d+$/.test(pasta) ? '' : clip(pasta, 60);
  }
  /** Recalcula o texto da tela (depois de ler ou de transcrever uma página). Apaga a conferência antiga. */
  function finalizaDocumento(doc) {
    if (doc.pg) doc.pg = doc.pg.map(function (p) { return maskSensitive(p, SEMPRE_OCULTO).text; });
    var raw = doc.pg ? joinPdfPages(doc.pg, doc.transcritas) : String(doc.bruto || '');
    var aviso = 'Documento muito grande: só os primeiros 400 mil caracteres foram lidos.';
    if (raw.length > MAX_TEXTO) { raw = raw.slice(0, MAX_TEXTO); if (doc.avisos.indexOf(aviso) < 0) doc.avisos.push(aviso); }
    var m = maskSensitive(raw, SEMPRE_OCULTO);
    doc.texto = m.text;
    delete doc.bruto;
    doc.ocultados = contaOcultos(doc.texto);
    var plain = semComentarios(doc.texto).replace(/_\(página sem texto:[^)]*\)_/g, ' ');
    doc.palavras = (plain.match(/[\p{L}\p{N}]+/gu) || []).length;
    doc.hash = hash53(normText(plain));
    doc.semTexto = doc.palavras < 2;
    doc.pendentesOCR = (doc.escaneadas || []).filter(function (n) { return !(doc.transcritas || {})[n]; });
    doc.resultado = null;
    return doc;
  }
  function contaOcultos(text) {
    var c = {}, s = String(text || '');
    ['cpf', 'cartao', 'chave', 'senha'].forEach(function (k) { var n = s.split(ROTULO_OCULTO[k]).length - 1; if (n) c[k] = n; });
    return c;
  }
  /** Página escaneada transcrita pela IA (leitura de imagem). A conferência antiga desse documento deixa de valer. */
  function aplicaTranscricao(doc, pagina, md) {
    if (!doc.pg) return doc;
    var t = limpaTexto(semEscapes(String(md || ''))).replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/, '').trim();
    if (/^\[?página em branco\]?$/i.test(t)) t = '_(página em branco)_';
    doc.pg[pagina - 1] = t;
    doc.transcritas = doc.transcritas || {};
    doc.transcritas[pagina] = true;
    return finalizaDocumento(doc);
  }
  /** O que vai para a IA: o texto da tela com e-mails e telefones também ocultos, e o mapa para voltar à tela. */
  function textoDaIA(doc) {
    var m = mascaraComMapa(doc.texto, OCULTO_IA), t = m.texto, cortado = false;
    if (t.length > MAX_PARA_IA) { t = t.slice(0, MAX_PARA_IA); cortado = true; }
    return { texto: t, mapa: m.mapa, cortado: cortado };
  }
  function ocrMessages(dataUrl, nome, pagina) {
    return [{ role: 'user', content: [
      { type: 'text', text: 'Esta é a página ' + pagina + ' do arquivo "' + nome + '", um documento escaneado de uma empresa brasileira. Transcreva a página para texto, fiel ao original: títulos, listas, tabelas e TODOS os números, datas, valores e nomes exatamente como aparecem. Não resuma, não traduza, não corrija, não comente. Trecho ilegível: escreva [ilegível]. Página em branco: responda apenas [página em branco].' },
      { type: 'image_url', image_url: { url: dataUrl } }
    ] }];
  }

  // ───────────────────────── o padrão (checklist)
  var TIPOS_DOC = {
    proposta: 'Proposta comercial', contrato: 'Contrato de prestação de serviços', orcamento: 'Pedido ou orçamento',
    atendimento: 'Resposta de atendimento ao cliente', prospeccao: 'E-mail de prospecção', ata: 'Ata de reunião', outro: 'Outro documento'
  };
  var FEMININO_DOC = { proposta: 1, atendimento: 1, ata: 1 };
  /** «uma proposta comercial», «um contrato de prestação de serviços»; tipo «outro» = «um documento». */
  function umTipoDoc(k) {
    if (!TIPOS_DOC[k] || k === 'outro') return 'um documento';
    return (FEMININO_DOC[k] ? 'uma ' : 'um ') + TIPOS_DOC[k].charAt(0).toLowerCase() + TIPOS_DOC[k].slice(1);
  }
  function J(texto, como, peso) { return { texto: texto, como: como, tipo: 'julgamento', peso: peso }; }
  function R(texto, como, peso, tipo, param) { return { texto: texto, como: como, tipo: 'regra', peso: peso, regra: { tipo: tipo, param: param || '' } }; }
  var MODELOS = {
    proposta: { nome: 'Proposta comercial', tipoDoc: 'proposta', itens: [
      J('Para quem é a proposta', 'Diz o nome do cliente e, se houver, da empresa dele.', 'obrigatorio'),
      J('Escopo do que será entregue', 'Descreve com clareza o que está incluso, em itens ou num parágrafo objetivo.', 'obrigatorio'),
      J('O que não está incluso', 'Diz o que fica de fora do escopo, para evitar discussão depois.', 'importante'),
      R('Valor em R$', 'A ferramenta procura um valor em reais no documento.', 'obrigatorio', 'valor'),
      J('Forma e condições de pagamento', 'Diz como e quando o cliente paga: à vista, parcelas, entrada, Pix, boleto.', 'obrigatorio'),
      J('Prazo de entrega ou de execução', 'Diz em quanto tempo ou até quando o trabalho fica pronto.', 'obrigatorio'),
      J('Validade da proposta', 'Diz até quando a proposta vale, por exemplo «válida por 15 dias».', 'importante'),
      J('Próximo passo para fechar', 'Diz o que o cliente faz para aceitar: assinar, responder, pagar a entrada.', 'importante'),
      R('Contato de quem enviou', 'A ferramenta procura um e-mail ou telefone no documento.', 'importante', 'contato'),
      R('CNPJ da empresa', 'A ferramenta procura um CNPJ e confere os dígitos.', 'desejavel', 'cnpj'),
      R('Sem promessa de resultado garantido', 'A ferramenta procura as frases proibidas.', 'importante', 'nao_contem', 'resultado garantido | garantia de resultado | 100% garantido')
    ] },
    contrato: { nome: 'Contrato de prestação de serviços', tipoDoc: 'contrato', itens: [
      J('Partes identificadas', 'As duas partes aparecem com nome completo ou razão social e CPF ou CNPJ.', 'obrigatorio'),
      R('CPF ou CNPJ com dígitos válidos', 'A ferramenta confere os dígitos verificadores: pega número digitado errado.', 'importante', 'cpf_cnpj'),
      J('Objeto: o serviço descrito', 'Diz qual serviço será prestado, com o que está incluso.', 'obrigatorio'),
      R('Valor em R$', 'A ferramenta procura um valor em reais no documento.', 'obrigatorio', 'valor'),
      J('Forma de pagamento e vencimentos', 'Diz como e quando cada valor é pago.', 'obrigatorio'),
      J('Prazo de vigência ou de execução', 'Diz por quanto tempo o contrato vale ou quando o serviço termina.', 'obrigatorio'),
      J('Multa ou consequência por atraso', 'Diz o que acontece se uma parte atrasar ou descumprir.', 'importante'),
      J('Como encerrar o contrato (rescisão)', 'Diz como cada parte pode encerrar e com quanto tempo de aviso.', 'importante'),
      R('Foro para resolver disputas', 'A ferramenta procura «foro» ou «comarca».', 'importante', 'frase', 'foro | comarca'),
      R('Data do contrato', 'A ferramenta procura uma data no documento.', 'obrigatorio', 'data'),
      J('Lugar para as assinaturas', 'Tem o espaço de assinatura das duas partes.', 'importante')
    ] },
    orcamento: { nome: 'Pedido ou orçamento', tipoDoc: 'orcamento', itens: [
      J('Dados do cliente', 'Diz para quem é o orçamento.', 'importante'),
      J('Itens ou serviços com quantidade', 'Lista o que está sendo orçado, com a quantidade de cada item.', 'obrigatorio'),
      R('Preço em R$', 'A ferramenta procura um valor em reais no documento.', 'obrigatorio', 'valor'),
      J('Prazo de entrega', 'Diz quando o pedido é entregue ou o serviço é feito.', 'obrigatorio'),
      J('Condições de pagamento', 'Diz como e quando o cliente paga.', 'obrigatorio'),
      J('Frete ou deslocamento', 'Diz se frete ou deslocamento estão inclusos ou quanto custam.', 'importante'),
      J('Validade do orçamento', 'Diz até quando o preço vale.', 'importante'),
      R('Data do orçamento', 'A ferramenta procura uma data no documento.', 'importante', 'data'),
      R('Contato para fechar', 'A ferramenta procura um e-mail ou telefone no documento.', 'importante', 'contato')
    ] },
    atendimento: { nome: 'Resposta de atendimento', tipoDoc: 'atendimento', itens: [
      J('Cumprimenta o cliente pelo nome', 'A resposta começa chamando o cliente pelo nome.', 'importante'),
      J('Responde o que o cliente perguntou', 'Se o documento traz a pergunta do cliente, a resposta trata dela. Se não traz, não se aplica.', 'obrigatorio'),
      J('Próximo passo ou prazo concreto', 'Diz o que acontece agora e quando: «enviamos até sexta», «o técnico liga amanhã».', 'obrigatorio'),
      J('Tom cordial, sem culpar o cliente', 'Nenhuma frase acusa o cliente ou soa ríspida.', 'obrigatorio'),
      J('Não promete o que a empresa não controla', 'Nenhuma promessa de prazo ou resultado que dependa de terceiros.', 'importante'),
      J('Assinada por quem atendeu', 'Termina com o nome de quem respondeu.', 'importante'),
      R('No máximo 150 palavras', 'A ferramenta conta as palavras.', 'desejavel', 'max_palavras', '150'),
      R('Sem abreviações de conversa', 'A ferramenta procura «vc», «tb», «blz», «pq», «msg».', 'desejavel', 'nao_contem', 'vc | tb | blz | pq | msg')
    ] },
    prospeccao: { nome: 'E-mail de prospecção', tipoDoc: 'prospeccao', itens: [
      J('Personalizado para quem recebe', 'Cita algo específico da empresa ou da pessoa, não serve para qualquer um.', 'obrigatorio'),
      J('O que oferecemos, numa frase', 'Diz com clareza o que a empresa faz por esse cliente.', 'obrigatorio'),
      J('Um benefício concreto', 'Traz um número, um caso ou um resultado, não só adjetivos.', 'importante'),
      J('Uma única chamada para ação', 'Termina com um pedido simples e único, por exemplo «15 minutos na quinta?».', 'obrigatorio'),
      R('No máximo 120 palavras', 'A ferramenta conta as palavras.', 'importante', 'max_palavras', '120'),
      R('Assinatura com contato', 'A ferramenta procura um e-mail ou telefone no documento.', 'importante', 'contato'),
      R('Sem frases de modelo', 'A ferramenta procura as frases gastas.', 'desejavel', 'nao_contem', 'espero que esteja bem | espero que este e-mail | venho por meio deste')
    ] },
    ata: { nome: 'Ata de reunião', tipoDoc: 'ata', itens: [
      R('Data da reunião', 'A ferramenta procura uma data no documento.', 'obrigatorio', 'data'),
      J('Participantes', 'Diz quem estava na reunião.', 'obrigatorio'),
      J('Assuntos tratados', 'Lista a pauta ou os assuntos discutidos.', 'importante'),
      J('Decisões tomadas', 'Registra o que foi decidido, não só o que foi conversado.', 'obrigatorio'),
      J('Tarefas com responsável', 'Cada tarefa tem o nome de quem vai fazer.', 'obrigatorio'),
      J('Prazo de cada tarefa', 'Cada tarefa tem data ou prazo.', 'importante'),
      J('Próxima reunião ou ponto de controle', 'Diz quando o grupo volta a conferir o andamento.', 'desejavel')
    ] }
  };
  function checklistDoModelo(chave) {
    var m = MODELOS[chave];
    if (!m) return null;
    return normalizaChecklist({ nome: m.nome, tipoDoc: m.tipoDoc, itens: m.itens, origem: 'modelo:' + chave }).checklist;
  }
  /**
   * Confere e limpa um padrão (do editor, de um arquivo importado ou da IA). Nunca confia no que veio:
   * tipos, pesos e regras desconhecidos são trocados pelo seguro e cada troca vira um aviso.
   * → {ok, checklist, erros:[...], avisos:[...]}
   */
  function normalizaChecklist(obj) {
    var erros = [], avisos = [];
    if (!obj || typeof obj !== 'object') return { ok: false, checklist: null, erros: ['O arquivo não tem um padrão do Pente-Fino.'], avisos: [] };
    if (obj.formato === 'pente-fino-padrao' && obj.padrao) obj = obj.padrao;
    var nome = clip(limpaSaida(clean(obj.nome)), 80) || 'Meu padrão';
    var tipoDoc = TIPOS_DOC[obj.tipoDoc] ? obj.tipoDoc : 'outro';
    var itens = [], vistos = {};
    arr(obj.itens).slice(0, 60).forEach(function (it, i) {
      if (!it || typeof it !== 'object') return;
      var texto = clip(limpaSaida(semEscapes(clean(it.texto))), 120);
      if (!texto) { avisos.push('Item ' + (i + 1) + ' sem texto ficou de fora.'); return; }
      var chave = normText(texto);
      if (vistos[chave]) { avisos.push('Item repetido ficou de fora: «' + clip(texto, 50) + '».'); return; }
      vistos[chave] = true;
      var peso = PESOS[it.peso] ? it.peso : 'importante';
      if (it.peso && !PESOS[it.peso]) avisos.push('Peso desconhecido em «' + clip(texto, 40) + '»: ficou «Importante».');
      var tipo = it.tipo === 'regra' ? 'regra' : 'julgamento';
      var regra = null;
      if (tipo === 'regra') {
        var rt = it.regra && it.regra.tipo;
        if (!REGRAS[rt]) { tipo = 'julgamento'; avisos.push('Regra desconhecida em «' + clip(texto, 40) + '»: o item passou a ser conferido pela IA.'); }
        else {
          var param = clip(limpaSaida(clean(it.regra.param)), 300);
          if (REGRAS[rt].param === 'numero') { var n = parseInt(String(param).replace(/\D/g, ''), 10); param = n > 0 && n < 100000 ? String(n) : ''; }
          if (REGRAS[rt].param && !param) { tipo = 'julgamento'; avisos.push('A regra de «' + clip(texto, 40) + '» estava sem o valor: o item passou a ser conferido pela IA.'); }
          else regra = { tipo: rt, param: param };
        }
      }
      var item = { id: (typeof it.id === 'string' && /^[a-z0-9]{3,24}$/i.test(it.id)) ? it.id : novoId('i'), texto: texto,
        como: clip(limpaSaida(semEscapes(clean(it.como))), 300), tipo: tipo, peso: peso };
      if (regra) item.regra = regra;
      if (it.fonte) item.fonte = clip(limpaSaida(semEscapes(clean(it.fonte))), 300);
      itens.push(item);
    });
    if (itens.length > MAX_ITENS) { avisos.push('O padrão tinha ' + itens.length + ' itens; ficaram os ' + MAX_ITENS + ' primeiros.'); itens = itens.slice(0, MAX_ITENS); }
    var ids = {};
    itens.forEach(function (it) { while (ids[it.id]) it.id = novoId('i'); ids[it.id] = true; });
    if (!itens.length) erros.push('O padrão não tem nenhum item válido.');
    var cl = { id: (typeof obj.id === 'string' && /^[a-z0-9]{3,24}$/i.test(obj.id)) ? obj.id : novoId('p'), nome: nome, tipoDoc: tipoDoc, itens: itens,
      versao: Math.max(1, parseInt(obj.versao, 10) || 1), origem: clip(clean(obj.origem), 40), criadoEm: /^\d{4}-\d{2}-\d{2}$/.test(obj.criadoEm || '') ? obj.criadoEm : hoje() };
    return { ok: !erros.length, checklist: cl, erros: erros, avisos: avisos };
  }
  function checklistParaArquivo(cl) {
    return JSON.stringify({ formato: 'pente-fino-padrao', versao: 1, exportadoEm: hoje(), padrao: {
      nome: cl.nome, tipoDoc: cl.tipoDoc, versao: cl.versao, itens: cl.itens.map(function (it) {
        var o = { texto: it.texto, como: it.como, tipo: it.tipo, peso: it.peso };
        if (it.regra) o.regra = { tipo: it.regra.tipo, param: it.regra.param };
        if (it.fonte) o.fonte = it.fonte;
        return o;
      }) } }, null, 2);
  }
  function itensJulgamento(cl) { return cl.itens.filter(function (it) { return it.tipo !== 'regra'; }); }
  function itensRegra(cl) { return cl.itens.filter(function (it) { return it.tipo === 'regra'; }); }
  /** Sugestão de regra objetiva para um item escrito em palavras (o membro decide se usa). */
  function sugereRegra(texto) {
    var t = normText(texto);
    // proibição com as palavras exatas entre aspas: «Não usa «vc» nem «blz»» → regra «Não pode conter»
    var frases = [], mq, reQ = /[«"“]([^«»"“”]{2,60})[»"”]/g;
    while ((mq = reQ.exec(String(texto || '')))) { var f = clean(mq[1]); if (f && frases.indexOf(f) < 0) frases.push(f); }
    if (frases.length && /\b(nao|nunca|sem|proibid|evita)/.test(t)) return { tipo: 'nao_contem', param: frases.slice(0, 8).join(' | ') };
    if (frases.length && /\b(usa|usar|contem|conter|escreve|escrever|traz|trazer|frase|expressao|termo)\b/.test(t)) return { tipo: 'frase', param: frases.slice(0, 8).join(' | ') };
    if (/\bcnpj\b/.test(t) && /\bcpf\b/.test(t)) return { tipo: 'cpf_cnpj', param: '' };
    if (/\bcnpj\b/.test(t)) return { tipo: 'cnpj', param: '' };
    if (/\bcpf\b/.test(t)) return { tipo: 'cpf', param: '' };
    if (/\b(e mail|email)\b/.test(t) && /\b(telefone|whatsapp|celular)\b/.test(t)) return { tipo: 'contato', param: '' };
    if (/\b(e mail|email)\b/.test(t)) return { tipo: 'email', param: '' };
    if (/\b(telefone|whatsapp|celular)\b/.test(t)) return { tipo: 'telefone', param: '' };
    if (/\b(link|site|url)\b/.test(t)) return { tipo: 'link', param: '' };
    if (/\b(percentual|porcentagem)\b/.test(t)) return { tipo: 'percentual', param: '' };
    var mx = /\b(?:ate|no maximo|maximo de)\s+(\d{2,4})\s+palavras\b/.exec(t);
    if (mx) return { tipo: 'max_palavras', param: mx[1] };
    var mn = /\b(?:pelo menos|no minimo|minimo de)\s+(\d{2,4})\s+palavras\b/.exec(t);
    if (mn) return { tipo: 'min_palavras', param: mn[1] };
    if (/\b(valor|preco|r\$)\b/.test(t) && !/\b(pagamento|forma|condic)/.test(t)) return { tipo: 'valor', param: '' };
    if ((/^data\b|\bdata d[aoe]\b/.test(t)) && !/\b(pagamento|forma|condic)/.test(t)) return { tipo: 'data', param: '' };
    return null;
  }

  // ───────────────────────── a conferência pela IA
  function linhaItem(it, k) {
    return 'I' + (k + 1) + '. [' + NOME_PESO[it.peso].toLowerCase() + '] ' + it.texto + (it.como ? '. Como conferir: ' + it.como : '');
  }
  var REGRAS_IA =
    '- Use SOMENTE o que está escrito no documento. Não presuma, não complete com o que "provavelmente" existe.\n' +
    '- Seja exigente, como o gestor que confere o trabalho antes de ele ir para o cliente. "cumprido" só quando o trecho atende o item por inteiro, como pede o "Como conferir". Texto genérico ou vago ("conforme a necessidade", "a combinar", "serviços em geral") atende só em parte: "parcial". Na dúvida entre "cumprido" e "parcial", escolha "parcial" e diga o que falta.\n' +
    '- O trecho tem que provar ESTE item. Um trecho que só atende outro item (por exemplo, o valor, quando o item pede a forma de pagamento) não serve: se não houver outro trecho, o item está "faltando".\n' +
    '- "trecho" é COPIADO LITERALMENTE do documento (de 3 a 40 palavras), sem trocar nenhuma palavra ou número. Trecho que não estiver no documento faz o item ser marcado como sem prova.\n' +
    '- Textos entre colchetes como [e-mail], [telefone], [CPF oculto] e [cartão oculto] são dados que a ferramenta escondeu antes de enviar: contam como presentes.\n' +
    '- "justificativa": uma frase curta dizendo por que o item está cumprido, em parte ou faltando.\n' +
    '- "correcao": para "parcial" ou "faltando", diga em 1 ou 2 frases o que a pessoa deve acrescentar ou mudar no documento, de forma prática. Para "cumprido" e "nao_se_aplica", deixe vazio.\n' +
    '- Escreva em português do Brasil. Responda APENAS com o objeto JSON, sem markdown.';
  function formatoResposta(n) {
    return 'Devolva este JSON, com os ' + n + ' itens, na ordem e com os mesmos ids:\n' +
      '{"itens":[{"id":"I1","status":"cumprido|parcial|faltando|nao_se_aplica","trecho":"trecho literal ou vazio","justificativa":"uma frase","correcao":"o que fazer, ou vazio"}]}';
  }
  /** Conferência de um documento: só os itens de julgamento (os de regra a ferramenta confere sozinha). */
  function auditoriaMessages(cl, doc, itens) {
    var ia = textoDaIA(doc);
    var sys = 'Você é o conferente de qualidade de uma empresa brasileira. Você confere UM documento feito pela equipe contra o PADRÃO da empresa, item por item.\n' +
      'Para cada item, escolha:\n' +
      '- "cumprido": o documento atende o item. Copie o trecho que prova.\n' +
      '- "parcial": atende só em parte. Copie o trecho e diga o que falta.\n' +
      '- "faltando": o documento não atende. Deixe o trecho vazio.\n' +
      '- "nao_se_aplica": o item claramente não faz sentido para ESTE documento. Use pouco e explique.\n' +
      'Regras:\n' + REGRAS_IA;
    var user = 'Tipo de documento: ' + (TIPOS_DOC[cl.tipoDoc] || 'Documento') + '\nPadrão: ' + cl.nome + '\n\n' +
      'ITENS A CONFERIR:\n' + itens.map(linhaItem).join('\n') + '\n\n' +
      '--- DOCUMENTO: ' + doc.nome + (ia.cortado ? ' (só o começo: o documento é muito longo)' : '') + ' ---\n' + ia.texto + '\n--- FIM DO DOCUMENTO ---\n\n' +
      formatoResposta(itens.length);
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }
  /** Segunda leitura, só dos itens que ficaram faltando, em parte ou sem prova: ninguém é cobrado por um erro da IA. */
  function reconfereMessages(cl, doc, itens, anteriores) {
    var ia = textoDaIA(doc);
    var sys = 'Você é o segundo conferente de qualidade de uma empresa brasileira. Na primeira conferência, os itens abaixo ficaram como faltando, em parte ou sem prova. ' +
      'Leia o documento INTEIRO de novo, com atenção, procurando qualquer trecho que atenda cada item: mesmo escrito com outras palavras, numa tabela, num rodapé ou num anexo.\n' +
      '- Achou: "cumprido" (ou "parcial"), com o trecho copiado.\n- Não achou: confirme "faltando", com o trecho vazio.\n- Nunca marque "cumprido" sem um trecho copiado do documento.\n' +
      'Regras:\n' + REGRAS_IA;
    var user = 'Tipo de documento: ' + (TIPOS_DOC[cl.tipoDoc] || 'Documento') + '\nPadrão: ' + cl.nome + '\n\n' +
      'ITENS A CONFERIR DE NOVO:\n' + itens.map(function (it, k) {
        var a = (anteriores || {})[it.id], obs = a && a.justificativa ? ' (primeira leitura: ' + clip(a.justificativa, 160) + ')' : '';
        return linhaItem(it, k) + obs;
      }).join('\n') + '\n\n' +
      '--- DOCUMENTO: ' + doc.nome + (ia.cortado ? ' (só o começo: o documento é muito longo)' : '') + ' ---\n' + ia.texto + '\n--- FIM DO DOCUMENTO ---\n\n' +
      formatoResposta(itens.length);
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }
  var STATUS_IA = { cumprido: 'cumprido', atende: 'cumprido', ok: 'cumprido', sim: 'cumprido', parcial: 'parcial', em_parte: 'parcial', parcialmente: 'parcial',
    faltando: 'faltando', falta: 'faltando', nao: 'faltando', ausente: 'faltando', nao_cumprido: 'faltando', nao_atende: 'faltando',
    nao_se_aplica: 'nao_se_aplica', na: 'nao_se_aplica', nao_aplicavel: 'nao_se_aplica' };
  function statusDaIA(v) { var k = semAcento(clean(v)).toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z_]/g, ''); return STATUS_IA[k] || ''; }
  /**
   * Confere a resposta da IA contra o documento. Cada «cumprido»/«parcial» precisa de um trecho que exista no
   * texto que a IA recebeu; sem isso, o item vira «sem prova» e guarda o que a IA disse. Item que a IA não
   * devolveu fica «sem resposta». → {itemId: {status, por:'ia', evid, trecho, justificativa, correcao, iaDisse, modo}}
   */
  function parseAuditoria(obj, doc, itens) {
    var ia = textoDaIA(doc), H = normComMapa(ia.texto), lista = arr(obj && obj.itens), porId = {}, out = {};
    lista.forEach(function (x, k) {
      if (!x || typeof x !== 'object') return;
      var m = /^\s*i?\s*(\d{1,3})\s*$/i.exec(String(x.id == null ? '' : x.id));
      var idx = m ? parseInt(m[1], 10) - 1 : -1;
      if (idx < 0 || idx >= itens.length) { var t = normText(x.item || x.texto || ''); idx = t ? itens.findIndex(function (it) { return normText(it.texto) === t; }) : -1; }
      if (idx < 0 && lista.length === itens.length) idx = k;
      if (idx >= 0 && !porId[itens[idx].id]) porId[itens[idx].id] = x;
    });
    itens.forEach(function (it) {
      var x = porId[it.id];
      if (!x) { out[it.id] = { status: 'sem_resposta', por: 'ia', evid: [], trecho: '', justificativa: 'A IA não respondeu este item.', correcao: '' }; return; }
      var st = statusDaIA(x.status) || 'sem_resposta';
      var trecho = clip(semEscapes(clean(x.trecho || x.citacao)), 400);
      var r = { status: st, por: 'ia', evid: [], trecho: '', justificativa: clip(limpaSaida(semEscapes(clean(x.justificativa))), 300), correcao: clip(limpaSaida(semEscapes(clean(x.correcao))), 400) };
      if (st === 'sem_resposta') r.justificativa = 'A IA devolveu um status que a ferramenta não entende.';
      if (st === 'cumprido' || st === 'parcial') {
        var achado = trecho ? achaTrecho(trecho, ia.texto, H) : null;
        if (achado) {
          r.trecho = limpaSaida(ia.texto.slice(achado.ini, achado.fim));
          r.evid = [{ ini: posOriginal(ia.mapa, achado.ini, false), fim: posOriginal(ia.mapa, achado.fim, true) }];
          r.modo = achado.modo;
        } else {
          r.iaDisse = st; r.status = 'sem_prova'; r.trechoIA = limpaSaida(trecho);
          r.justificativa = (trecho ? 'A IA disse «' + STATUS[st].nome.toLowerCase() + '», mas o trecho que ela citou não está no documento.' : 'A IA disse «' + STATUS[st].nome.toLowerCase() + '» sem copiar o trecho que prova.') + (r.justificativa ? ' Ela escreveu: ' + r.justificativa : '');
        }
      }
      if (st === 'cumprido') r.correcao = '';
      out[it.id] = r;
    });
    return out;
  }
  /** Itens que pedem a segunda leitura. */
  function itensParaReconferir(itens, res) {
    return itens.filter(function (it) { var r = res[it.id]; return r && /^(faltando|parcial|sem_prova|sem_resposta)$/.test(r.status); });
  }
  /** Junta a segunda leitura à primeira: ela só pode melhorar um item com prova ou confirmar a falta. */
  function mesclaReconferencia(primeira, segunda) {
    var out = {};
    Object.keys(primeira).forEach(function (id) {
      var a = primeira[id], b = segunda && segunda[id];
      if (!b) { out[id] = a; return; }
      var r;
      if (b.status === 'cumprido' || (b.status === 'parcial' && a.status !== 'parcial')) r = b;
      else if (b.status === 'parcial' && a.status === 'parcial') r = b.evid.length ? b : a;
      else if (b.status === 'faltando' && (a.status === 'faltando' || a.status === 'sem_resposta')) r = b;
      else if (b.status === 'faltando' && a.status === 'sem_prova') { r = a; r.justificativa = a.justificativa + ' Na segunda leitura, a IA não achou o item.'; }
      else if (b.status === 'faltando' && a.status === 'parcial') r = a;
      else if (b.status === 'nao_se_aplica' && (a.status === 'sem_resposta' || a.status === 'faltando')) r = b;
      else r = a.status === 'sem_resposta' ? b : a;
      r = Object.assign({}, r, { reconferido: true });
      out[id] = r;
    });
    return out;
  }

  // ───────────────────────── o padrão escrito pela IA a partir do procedimento da empresa
  function extraiPadraoMessages(textoPOP, tipoDoc, nomeArquivo) {
    var t = mascaraTudo(String(textoPOP || '')).slice(0, 60000);
    var tipo = TIPOS_DOC[tipoDoc] && tipoDoc !== 'outro' ? TIPOS_DOC[tipoDoc] : 'o documento que a equipe produz';
    return [
      { role: 'system', content: 'Você transforma o procedimento de uma empresa brasileira (POP, manual, roteiro, briefing, checklist antigo) num PADRÃO para conferir documentos do tipo: ' + tipo + '. ' +
        'Cada item é algo que um documento desse tipo PRECISA ter, ou NÃO PODE ter, segundo o procedimento.\nRegras:\n' +
        '- Só itens que o procedimento pede. Para cada item, copie LITERALMENTE em "fonte" o trecho do procedimento que o justifica (de 3 a 40 palavras).\n' +
        '- Itens objetivos, que dá para conferir lendo o documento: não "ser educado", mas "cumprimenta o cliente pelo nome".\n' +
        '- "peso": "obrigatorio" quando o procedimento diz obrigatório, sempre, nunca ou deve; "importante" quando recomenda; "desejavel" quando é boa prática.\n' +
        '- Quando o procedimento proíbe palavras ou frases exatas, escreva cada uma entre « » no texto do item, por exemplo: Não usa «100% garantido» nem «resultado garantido».\n' +
        '- No máximo 15 itens. Escreva em português do Brasil. Responda APENAS com o objeto JSON, sem markdown.' },
      { role: 'user', content: '--- PROCEDIMENTO' + (nomeArquivo ? ': ' + nomeArquivo : '') + ' ---\n' + t + '\n--- FIM ---\n\n' +
        'Devolva: {"nome":"nome curto do padrão (até 60 caracteres)","itens":[{"texto":"o item, curto (até 90 caracteres)","como":"como conferir no documento, em 1 frase","peso":"obrigatorio|importante|desejavel","fonte":"trecho literal do procedimento"}]}' }
    ];
  }
  /** Confere o padrão que a IA escreveu: item cuja fonte não está no procedimento vai para «não achei no seu procedimento». */
  function parsePadraoExtraido(obj, textoPOP, tipoDoc) {
    var base = mascaraTudo(String(textoPOP || '')), H = normComMapa(base), aceitos = [], semFonte = [];
    arr(obj && obj.itens).slice(0, 20).forEach(function (x) {
      if (!x || typeof x !== 'object') return;
      var texto = clip(clean(x.texto), 120); if (!texto) return;
      var fonte = clip(semEscapes(clean(x.fonte || x.trecho)), 400);
      var achado = fonte ? achaTrecho(fonte, base, H) : null;
      var item = { texto: texto, como: clip(clean(x.como), 300), tipo: 'julgamento', peso: PESOS[x.peso] ? x.peso : 'importante' };
      if (achado) { item.fonte = base.slice(achado.ini, achado.fim); aceitos.push(item); }
      else { item.fonteIA = fonte; semFonte.push(item); }
    });
    var res = normalizaChecklist({ nome: clip(clean(obj && obj.nome), 60) || 'Padrão do procedimento', tipoDoc: tipoDoc, itens: aceitos, origem: 'procedimento' });
    var sf = semFonte.map(function (it) { var n = normalizaChecklist({ nome: 'x', itens: [it] }); return n.checklist && n.checklist.itens[0] ? Object.assign(n.checklist.itens[0], { fonteIA: it.fonteIA }) : null; }).filter(Boolean);
    return { checklist: res.checklist, semFonte: sf, avisos: res.avisos };
  }

  // ───────────────────────── conferência completa de um documento
  /** Itens de regra conferidos pela ferramenta (instantâneo, sem IA). */
  function confereRegras(cl, doc) {
    var out = {};
    itensRegra(cl).forEach(function (it) {
      var r = confereRegra(it, doc.texto);
      out[it.id] = { status: r.status, por: 'regra', evid: r.evid, trecho: r.evid.length ? limpaSaida(doc.texto.slice(r.evid[0].ini, r.evid[0].fim)) : '', justificativa: r.nota, correcao: r.status === 'faltando' ? correcaoDaRegra(it) : '' };
    });
    return out;
  }
  function correcaoDaRegra(it) {
    var r = it.regra || {};
    switch (r.tipo) {
      case 'frase': return 'Incluir no documento: ' + it.texto.charAt(0).toLowerCase() + it.texto.slice(1) + '.';
      case 'nao_contem': return 'Tirar do documento a frase que o padrão não permite.';
      case 'max_palavras': return 'Encurtar o texto para no máximo ' + r.param + ' palavras.';
      case 'min_palavras': return 'Completar o texto: o padrão pede pelo menos ' + r.param + ' palavras.';
      case 'cnpj': return 'Incluir o CNPJ e conferir se os números estão certos.';
      case 'cpf': return 'Incluir o CPF e conferir se os números estão certos.';
      case 'cpf_cnpj': return 'Incluir o CPF ou o CNPJ e conferir se os números estão certos.';
      default: return 'Incluir no documento: ' + it.texto.charAt(0).toLowerCase() + it.texto.slice(1) + '.';
    }
  }
  /** Monta o resultado do documento: regras + IA (ou pendente quando não houve IA). Ajustes do membro são mantidos. */
  function montaResultado(cl, doc, regras, ia, meta) {
    var antigo = doc.resultado && doc.resultado.itens || {}, itens = {};
    cl.itens.forEach(function (it) {
      var r = it.tipo === 'regra' ? regras[it.id] : (ia && ia[it.id]);
      if (!r) r = { status: 'pendente', por: it.tipo === 'regra' ? 'regra' : 'ia', evid: [], trecho: '', justificativa: it.tipo === 'regra' ? '' : 'Este item é conferido pela IA: coloque a sua chave e confira de novo.', correcao: '' };
      if (antigo[it.id] && antigo[it.id].ajuste) r = Object.assign({}, r, { ajuste: antigo[it.id].ajuste });
      itens[it.id] = r;
    });
    doc.resultado = { padraoId: cl.id, padraoVersao: cl.versao, itens: itens, modelo: (meta && meta.modelo) || '', quando: new Date().toISOString(), cortado: textoDaIA(doc).cortado && !!ia };
    return doc.resultado;
  }
  function resultadoDoItem(doc, it) { return doc && doc.resultado && doc.resultado.itens ? doc.resultado.itens[it.id] || null : null; }
  function statusFinal(r) { return r ? (r.ajuste ? r.ajuste.status : r.status) : 'pendente'; }
  /** O membro corrige o veredito de um item (fica registrado como «ajustado por você»; o original continua visível). */
  function ajustaItem(doc, itemId, status, nota) {
    if (!doc.resultado || !doc.resultado.itens[itemId]) return null;
    var r = doc.resultado.itens[itemId];
    if (!status || status === r.status && !nota) { delete r.ajuste; return r; }
    if (!STATUS[status] || status === 'sem_resposta' || status === 'pendente') return r;
    r.ajuste = { status: status, nota: clip(limpaSaida(clean(nota)), 300), quando: hoje() };
    return r;
  }

  // ───────────────────────── pontuação e veredito
  function pontuaDoc(cl, doc) {
    var pontos = 0, max = 0, cont = {}, faltaObrig = false, pend = 0, ajustar = false;
    Object.keys(STATUS).forEach(function (k) { cont[k] = 0; });
    cl.itens.forEach(function (it) {
      var st = statusFinal(resultadoDoItem(doc, it));
      cont[st] = (cont[st] || 0) + 1;
      if (st === 'pendente' || st === 'sem_resposta') { pend++; return; }
      var v = STATUS[st].valor;
      if (v == null) return;
      var p = PESOS[it.peso] || 2; max += p; pontos += p * v;
      if (st === 'faltando' && it.peso === 'obrigatorio') faltaObrig = true;
      if (st !== 'cumprido') ajustar = true;
    });
    var veredito = faltaObrig ? 'nao_passa' : pend ? 'incompleto' : ajustar ? 'ajustar' : 'passa';
    return { pontos: pontos, max: max, pct: max ? Math.round(pontos / max * 100) : null, veredito: veredito, cont: cont, pendentes: pend };
  }
  function falhasDoDoc(cl, doc, incluiSemProva) {
    var out = [];
    cl.itens.forEach(function (it) {
      var r = resultadoDoItem(doc, it), st = statusFinal(r);
      if (st === 'faltando' || st === 'parcial' || (incluiSemProva && st === 'sem_prova')) out.push({ item: it, r: r, status: st });
    });
    return out;
  }
  /** Os números do lote: por item (o que mais escapa), por pessoa e o lote inteiro. */
  function agrega(cl, docs) {
    var ativos = docs.filter(function (d) { return d.resultado && d.resultado.padraoId === cl.id; });
    var porItem = cl.itens.map(function (it) {
      var c = {}; Object.keys(STATUS).forEach(function (k) { c[k] = 0; });
      ativos.forEach(function (d) { c[statusFinal(resultadoDoItem(d, it))]++; });
      var aplic = c.cumprido + c.parcial + c.faltando + c.sem_prova;
      return { item: it, cont: c, aplicaveis: aplic, falhas: c.faltando + c.parcial, semProva: c.sem_prova,
        pct: aplic ? Math.round((c.cumprido + 0.5 * c.parcial) / aplic * 100) : null };
    });
    var maisEscapa = porItem.filter(function (x) { return x.falhas > 0; }).sort(function (a, b) {
      return b.falhas - a.falhas || PESOS[b.item.peso] - PESOS[a.item.peso];
    });
    var pessoas = {}, lote = { docs: ativos.length, passa: 0, ajustar: 0, nao_passa: 0, incompleto: 0, pontos: 0, max: 0, pct: null };
    ativos.forEach(function (d) {
      var s = pontuaDoc(cl, d), nome = clip(clean(d.responsavel), 60) || SEM_RESP, chave = normText(nome) || '-';
      lote[s.veredito]++; lote.pontos += s.pontos; lote.max += s.max;
      var p = pessoas[chave] || (pessoas[chave] = { nome: nome, docs: [], pontos: 0, max: 0, vereditos: { passa: 0, ajustar: 0, nao_passa: 0, incompleto: 0 } });
      p.docs.push({ doc: d, score: s }); p.pontos += s.pontos; p.max += s.max; p.vereditos[s.veredito]++;
    });
    lote.pct = lote.max ? Math.round(lote.pontos / lote.max * 100) : null;
    var porPessoa = Object.keys(pessoas).map(function (k) {
      var p = pessoas[k];
      p.pct = p.max ? Math.round(p.pontos / p.max * 100) : null;
      p.falhas = 0; p.docs.forEach(function (x) { p.falhas += falhasDoDoc(cl, x.doc).length; });
      return p;
    }).sort(function (a, b) { return (a.pct == null ? 101 : a.pct) - (b.pct == null ? 101 : b.pct) || a.nome.localeCompare(b.nome); });
    return { porItem: porItem, maisEscapa: maisEscapa, porPessoa: porPessoa, lote: lote, docs: ativos };
  }

  // ───────────────────────── a cobrança de cada pessoa
  function primeiroNome(nome) {
    var n = clean(nome);
    if (!n || n === SEM_RESP) return '';
    var p = n.split(/\s+/)[0];
    return p.charAt(0).toUpperCase() + p.slice(1);
  }
  /**
   * Mensagem pronta para a pessoa: só o que está CONFIRMADO como faltando ou em parte (regra, IA com prova
   * ou ajuste do membro). «Sem prova» nunca entra: ninguém é cobrado por um erro da IA.
   * opts: {tom: 'direto'|'gentil', prazo: 'sexta-feira'}
   */
  function cobranca(cl, pessoa, opts) {
    opts = opts || {};
    var gentil = opts.tom === 'gentil', nome = primeiroNome(pessoa.nome), prazo = clip(clean(opts.prazo), 40);
    var blocos = [], certos = 0, total = pessoa.docs.length;
    pessoa.docs.forEach(function (x) {
      var f = falhasDoDoc(cl, x.doc);
      if (!f.length) { if (x.score.veredito === 'passa') certos++; return; }
      blocos.push(limpaSaida(x.doc.nome) + '\n' + f.map(function (y) {
        var fix = y.r && y.r.ajuste && y.r.ajuste.nota ? y.r.ajuste.nota : (y.r && y.r.correcao) || '';
        return '- ' + y.item.texto + (y.status === 'parcial' ? ' (está em parte)' : '') + (fix ? ': ' + fix.replace(/\s+/g, ' ').replace(/[.\s]+$/, '') + '.' : '');
      }).join('\n'));
    });
    var oi = 'Oi' + (nome ? ', ' + nome : '');
    var docsTxt = total === 1 ? 'o seu documento' : 'os seus ' + total + ' documentos';
    if (!blocos.length) {
      if (certos < total) return ''; // nada confirmado para cobrar, mas também não está tudo certo (pendente ou sem prova)
      return gentil ? oi + ', tudo bem? Passamos ' + docsTxt + ' pelo nosso padrão «' + cl.nome + '» e está tudo certo. Obrigado pelo cuidado!'
        : oi + '. Conferimos ' + docsTxt + ' pelo padrão «' + cl.nome + '»: está tudo certo.';
    }
    var pergunta = prazo ? 'Consegue ajustar até ' + prazo + '?' : 'Consegue ajustar e me mandar de novo?';
    var partes = [];
    if (gentil) {
      partes.push(oi + ', tudo bem? Passamos ' + docsTxt + ' pelo nosso padrão «' + cl.nome + '».');
      partes.push((certos ? plural(certos, 'documento já está certinho', 'documentos já estão certinhos') + '. ' : '') + 'Faltaram estes pontos:');
    } else {
      partes.push(oi + '. Conferimos ' + docsTxt + ' pelo padrão «' + cl.nome + '».');
      partes.push('Precisa ajustar:');
    }
    partes.push(blocos.join('\n\n'));
    partes.push(gentil ? pergunta + ' Qualquer dúvida, me chama.' : pergunta);
    return limpaSaida(partes.join('\n\n'));
  }
  function cobrancasTxt(cl, ag, opts) {
    return ag.porPessoa.filter(function (p) { return p.nome !== SEM_RESP; }).map(function (p) {
      var t = cobranca(cl, p, opts);
      return t ? '===== ' + p.nome + ' =====\n\n' + t : '';
    }).filter(Boolean).join('\n\n\n') + '\n';
  }

  // ───────────────────────── exportações
  function nomeVeredito(v) { return VEREDITO[v] || v; }
  function pctTxt(p) { return p == null ? 'sem nota' : p + '%'; }
  function porQuem(r) { return r ? (r.ajuste ? 'Você' : r.por === 'regra' ? 'Regra da ferramenta' : 'IA') : ''; }
  /** Relatório HTML autossuficiente (sem script, sem fonte externa), pronto para imprimir ou salvar em PDF. */
  function relatorioHtml(cl, docs, meta) {
    meta = meta || {};
    var ag = agrega(cl, docs), L = ag.lote, x = escapeHTML;
    var css = '*{box-sizing:border-box}body{margin:0;background:#e6e8ea;color:#16181a;font:16px/1.55 "Atkinson Hyperlegible Next","Segoe UI",Roboto,Arial,sans-serif;padding:24px}' +
      'main{max-width:920px;margin:0 auto;background:#fbfbf8;border:1px solid #9aa1a8;padding:32px 36px}' +
      'h1{font:700 30px/1.15 "Saira Condensed","Arial Narrow",Arial,sans-serif;text-transform:uppercase;letter-spacing:.02em;margin:0 0 4px}' +
      'h2{font:700 20px/1.2 "Saira Condensed","Arial Narrow",Arial,sans-serif;text-transform:uppercase;letter-spacing:.04em;margin:32px 0 10px;padding-bottom:6px;border-bottom:2px solid #16181a}' +
      'h3{font-size:18px;margin:22px 0 6px}.mut{color:#4c535a}.mono{font-family:"Atkinson Hyperlegible Mono",Menlo,Consolas,monospace}' +
      'table{border-collapse:collapse;width:100%;font-size:15px;margin:8px 0}td,th{border:1px solid #b9bfc5;padding:7px 9px;text-align:left;vertical-align:top}th{background:#d7dadd;font-weight:700}' +
      '.v{display:inline-block;padding:2px 10px;border:2px solid currentColor;font:700 14px/1.3 "Saira Condensed","Arial Narrow",Arial,sans-serif;text-transform:uppercase;letter-spacing:.05em}' +
      '.passa,.cumprido{color:#17663a}.ajustar,.parcial{color:#8a5300}.nao_passa,.faltando{color:#a11d12}.incompleto,.sem_prova,.sem_resposta,.pendente{color:#1f3aa6}.nao_se_aplica{color:#4c535a}' +
      'blockquote{margin:6px 0;padding:6px 10px;border-left:4px solid #2140b8;background:#eef0fb}.num{font-size:44px;font-weight:700;line-height:1}' +
      '.grid{display:flex;gap:18px;flex-wrap:wrap}.grid>div{flex:1 1 150px;border:1px solid #b9bfc5;padding:10px 12px;background:#fff}' +
      '@media print{body{background:#fff;padding:0}main{border:0;padding:0}h2{break-after:avoid}.doc{break-inside:avoid-page}}';
    var h = ['<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Conferência: ' + x(cl.nome) + '</title><style>' + css + '</style></head><body><main>'];
    h.push('<h1>Relatório de conferência</h1><p class="mut">Padrão «' + x(cl.nome) + '» (versão ' + cl.versao + ') · ' + x(TIPOS_DOC[cl.tipoDoc] || '') + ' · ' + dataBR(hoje()) + ' · Pente-Fino IA · Comunidade Maestros da IA</p>');
    h.push('<h2>O lote</h2><div class="grid"><div><div class="num">' + pctTxt(L.pct) + '</div><div class="mut">conformidade do lote (itens ponderados pelo peso)</div></div>' +
      '<div><div class="num">' + L.docs + '</div><div class="mut">' + (L.docs === 1 ? 'documento conferido' : 'documentos conferidos') + '</div></div>' +
      '<div><b class="passa">' + L.passa + ' passa</b><br><b class="ajustar">' + L.ajustar + ' ajustar</b><br><b class="nao_passa">' + L.nao_passa + ' não passa</b>' + (L.incompleto ? '<br><b class="incompleto">' + L.incompleto + ' falta conferir</b>' : '') + '</div></div>');
    if (ag.maisEscapa.length) h.push('<h2>O que mais escapa</h2><table><tr><th>Item</th><th>Peso</th><th>Faltando ou em parte</th><th>Conformidade</th></tr>' + ag.maisEscapa.map(function (q) {
      return '<tr><td>' + x(q.item.texto) + '</td><td>' + NOME_PESO[q.item.peso] + '</td><td>' + q.falhas + ' de ' + q.aplicaveis + '</td><td>' + pctTxt(q.pct) + '</td></tr>';
    }).join('') + '</table>');
    h.push('<h2>Por pessoa</h2><table><tr><th>Pessoa</th><th>Documentos</th><th>Conformidade</th><th>Pontos a ajustar</th></tr>' + ag.porPessoa.map(function (p) {
      return '<tr><td>' + x(p.nome) + '</td><td>' + p.docs.length + '</td><td>' + pctTxt(p.pct) + '</td><td>' + p.falhas + '</td></tr>';
    }).join('') + '</table>');
    h.push('<h2>Documento por documento</h2>');
    ag.docs.forEach(function (d) {
      var s = pontuaDoc(cl, d);
      h.push('<section class="doc"><h3>' + x(limpaSaida(d.nome)) + ' <span class="v ' + s.veredito + '">' + nomeVeredito(s.veredito) + '</span></h3><p class="mut">' + x(clean(d.responsavel) || SEM_RESP) + ' · ' + (s.pendentes ? (cl.itens.length - s.pendentes) + ' de ' + cl.itens.length + ' itens conferidos' : 'conformidade ' + pctTxt(s.pct)) + (d.resultado.cortado ? ' · a IA leu só o começo (documento muito longo)' : '') + '</p>');
      h.push('<table><tr><th>Item</th><th>Situação</th><th>Prova e observação</th></tr>' + cl.itens.map(function (it) {
        var r = resultadoDoItem(d, it), st = statusFinal(r);
        var prova = r && r.trecho ? '<blockquote>' + x(mascaraTudo(r.trecho)) + '</blockquote>' : '';
        var obs = [r && r.justificativa ? x(mascaraTudo(r.justificativa)) : '', r && r.ajuste ? '<b>Ajustado por você</b> (era «' + x(STATUS[r.status].nome) + '»)' + (r.ajuste.nota ? ': ' + x(mascaraTudo(r.ajuste.nota)) : '') : '',
          (st === 'faltando' || st === 'parcial') && r && r.correcao ? '<b>Corrigir:</b> ' + x(mascaraTudo(r.correcao)) : ''].filter(Boolean).join('<br>');
        return '<tr><td>' + x(it.texto) + '<br><span class="mut">' + NOME_PESO[it.peso] + ' · ' + x(porQuem(r)) + '</span></td><td class="' + st + '"><b>' + x(STATUS[st].nome) + '</b></td><td>' + prova + obs + '</td></tr>';
      }).join('') + '</table></section>');
    });
    h.push('<h2>Como foi conferido</h2><p class="mut">Itens de regra foram conferidos pela própria ferramenta, sem IA. Itens de julgamento foram conferidos pela IA' + (meta.modelo ? ' (' + x(meta.modelo) + ')' : '') + ', e cada trecho que ela citou foi procurado no documento: «Sem prova» quer dizer que a IA afirmou, mas o trecho não foi achado. Itens que ficaram faltando passaram por uma segunda leitura antes de entrar na cobrança. Neste relatório, CPF, cartões, senhas, chaves, e-mails e telefones aparecem ocultos.</p>');
    h.push('</main></body></html>');
    return h.join('');
  }
  function celulaCsv(v) {
    var s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // fórmula no Excel/Sheets nunca roda (injeção de CSV)
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csvLote(cl, docs) {
    var linhas = [['Documento', 'Responsável', 'Veredito do documento', 'Item', 'Peso', 'Conferido por', 'Situação', 'Trecho', 'Observação', 'O que corrigir']];
    agrega(cl, docs).docs.forEach(function (d) {
      var s = pontuaDoc(cl, d);
      cl.itens.forEach(function (it) {
        var r = resultadoDoItem(d, it), st = statusFinal(r);
        linhas.push([limpaSaida(d.nome), clean(d.responsavel) || SEM_RESP, nomeVeredito(s.veredito), it.texto, NOME_PESO[it.peso], porQuem(r), STATUS[st].nome,
          r && r.trecho ? mascaraTudo(r.trecho) : '', r ? mascaraTudo((r.justificativa || '') + (r.ajuste ? ' [ajustado por você' + (r.ajuste.nota ? ': ' + r.ajuste.nota : '') + ']' : '')) : '',
          (st === 'faltando' || st === 'parcial') && r ? mascaraTudo((r.ajuste && r.ajuste.nota) || r.correcao || '') : '']);
      });
    });
    return String.fromCharCode(0xfeff) + linhas.map(function (l) { return l.map(celulaCsv).join(';'); }).join('\r\n') + '\r\n';
  }
  /** O padrão como skill do Claude Code (SKILL.md): a equipe confere sozinha, com o mesmo critério. */
  function skillMd(cl) {
    var slug = 'pente-fino-' + slugify(cl.nome, 40);
    var tipo = umTipoDoc(cl.tipoDoc);
    var desc = 'Confere ' + tipo + ' contra o padrão "' + cl.nome + '" da empresa, item por item, com o trecho que prova cada item e o que corrigir. Use quando pedirem para conferir, revisar ou auditar ' + tipo + '.';
    var L = ['---', 'name: ' + slug, 'description: ' + yamlStr(desc), '---', '', '# Padrão: ' + cl.nome, '',
      'Confira o documento que a pessoa mandar contra cada item abaixo. Para cada item, responda: Cumprido, Em parte, Faltando ou Não se aplica.', '',
      'Regras da conferência:', '',
      '- Use só o que está escrito no documento. Não presuma.',
      '- Para Cumprido e Em parte, copie o trecho LITERAL do documento que prova. Sem trecho, o item não está cumprido.',
      '- Itens marcados como regra objetiva se conferem de forma mecânica (por exemplo, o CNPJ precisa ter os dígitos verificadores certos).',
      '- Antes de dizer que um item está faltando, leia o documento inteiro de novo procurando o item escrito com outras palavras.', '',
      '## Itens', ''];
    cl.itens.forEach(function (it, i) {
      L.push((i + 1) + '. **' + it.texto + '** (' + NOME_PESO[it.peso].toLowerCase() + ')');
      // num item de regra, o «como» padrão fala da própria ferramenta («A ferramenta procura…»): na skill vale a regra objetiva
      if (it.como && !(it.tipo === 'regra' && /^A ferramenta /.test(it.como))) L.push('   Como conferir: ' + it.como);
      if (it.regra) L.push('   Regra objetiva: o documento ' + descreveRegra(it.regra) + '.');
      if (it.fonte) L.push('   Fonte no procedimento da empresa: "' + it.fonte.replace(/\s+/g, ' ') + '"');
    });
    L.push('', '## Veredito', '',
      '- **Não passa**: falta qualquer item obrigatório.',
      '- **Ajustar**: algum item está faltando ou em parte, mas nenhum obrigatório falta.',
      '- **Passa**: todos os itens que se aplicam estão cumpridos.', '',
      '## Resposta', '',
      '1. Uma tabela: Item | Situação | Trecho que prova | O que corrigir.',
      '2. O veredito do documento.',
      '3. Uma mensagem curta e educada para a pessoa responsável, com a lista do que ajustar e uma pergunta direta sobre o prazo.', '',
      'Padrão exportado do Pente-Fino IA (Comunidade Maestros da IA) em ' + dataBR(hoje()) + ', versão ' + cl.versao + '.', '');
    return { pasta: slug, conteudo: limpaSaida(L.join('\n')) };
  }

  // ───────────────────────── histórico (só números: nenhum texto de documento é guardado)
  function resumoHistorico(cl, docs, meta) {
    var ag = agrega(cl, docs), itens = {};
    ag.porItem.forEach(function (q) { itens[q.item.id] = { texto: q.item.texto, pct: q.pct, falhas: q.falhas, aplicaveis: q.aplicaveis }; });
    return { id: novoId('h'), quando: new Date().toISOString(), padraoId: cl.id, padraoNome: cl.nome, padraoVersao: cl.versao, modelo: (meta && meta.modelo) || '',
      lote: { pct: ag.lote.pct, docs: ag.lote.docs, passa: ag.lote.passa, ajustar: ag.lote.ajustar, nao_passa: ag.lote.nao_passa, incompleto: ag.lote.incompleto },
      itens: itens, pessoas: ag.porPessoa.map(function (p) { return { nome: p.nome, pct: p.pct, docs: p.docs.length, falhas: p.falhas }; }) };
  }
  /** Tendência por item nas conferências do mesmo padrão (da mais antiga para a mais nova). */
  function tendencia(historico, cl, max) {
    var hs = (historico || []).filter(function (h) { return h.padraoId === cl.id; }).sort(function (a, b) { return a.quando < b.quando ? -1 : 1; }).slice(-(max || 8));
    return { conferencias: hs.map(function (h) { return { quando: h.quando, pct: h.lote.pct, docs: h.lote.docs }; }),
      itens: cl.itens.map(function (it) { return { item: it, serie: hs.map(function (h) { var q = h.itens[it.id]; return q ? q.pct : null; }) }; }) };
  }

  // ───────────────────────── custo e tela
  function estimaConferencia(cl, docs) {
    var nJ = itensJulgamento(cl).length, chamadas = 0, entrada = 0, saida = 0, semTexto = 0;
    docs.forEach(function (d) {
      if (d.semTexto) { semTexto++; return; }
      if (!nJ) return;
      chamadas++;
      entrada += tokens(textoDaIA(d).texto) + 900 + nJ * 45;
      saida += nJ * 90 + 60;
    });
    return { itensIA: nJ, itensRegra: cl.itens.length - nJ, chamadas: chamadas, segundaLeitura: chamadas ? Math.ceil(chamadas * 0.5) : 0, tokensEntrada: entrada, tokensSaida: saida, semTexto: semTexto };
  }
  /** Fatias do texto para pintar a tela: cada pedaço sabe quais marcações o cobrem. faixas = [{ini, fim, ...}] */
  function segmentos(texto, faixas) {
    var n = String(texto || '').length, cortes = { 0: true }; cortes[n] = true;
    var fs = (faixas || []).filter(function (f) { return f && f.fim > f.ini && f.ini < n; }).map(function (f) { return Object.assign({}, f, { ini: Math.max(0, f.ini), fim: Math.min(n, f.fim) }); });
    fs.forEach(function (f) { cortes[f.ini] = true; cortes[f.fim] = true; });
    var pts = Object.keys(cortes).map(Number).sort(function (a, b) { return a - b; }), out = [];
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1]; if (b <= a) continue;
      out.push({ ini: a, fim: b, faixas: fs.filter(function (f) { return f.ini <= a && f.fim >= b; }) });
    }
    return out;
  }

  // ───────────────────────── cliente OpenRouter (do teste-agente-ia, com espera para os grátis)
  var OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
  function abortError() { var e = new Error('Interrompido.'); e.aborted = true; return e; }
  function friendlyError(status, msg, model) {
    if (status === 401) return 'Chave inválida ou sem permissão. Confira a sua chave da OpenRouter.';
    if (status === 402) return 'Créditos insuficientes na sua conta da OpenRouter. Escolha um modelo grátis ou recarregue.';
    if (status === 429) return 'O modelo "' + model + '" está no limite de uso agora. Espere um pouco ou escolha outro modelo.';
    if (status === 404 || /not a valid model|model not found|no endpoints found/i.test(msg)) return 'O modelo "' + model + '" não está disponível na OpenRouter. Escolha outro.';
    if (status === 400 && /image|vision|multimodal/i.test(msg)) return 'O modelo "' + model + '" não lê imagens. Escolha um modelo de leitura de imagem.';
    if (status === 400 && /context|too long|maximum/i.test(msg)) return 'O texto ficou grande demais para o modelo "' + model + '". Escolha um modelo com mais contexto.';
    if (status === 403) return 'A OpenRouter recusou o pedido (' + clip(msg, 120) + ').';
    return 'Erro ' + status + ' da OpenRouter' + (msg ? ': ' + clip(msg, 160) : '.');
  }
  function ehGratis(model) { return /:free$/.test(String(model)); }
  function makeOpenRouter(opts) {
    var fetchImpl = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var limiter = opts.limiter || function (fn) { return fn(); };
    var stats = { chamadas: 0, custo: 0, tokensEntrada: 0, tokensSaida: 0 };
    var waitScale = opts.waitScale == null ? 1 : opts.waitScale; // os testes encurtam as esperas
    function sleep(ms, signal) {
      return new Promise(function (resolve, reject) {
        var t = setTimeout(resolve, ms * waitScale);
        if (signal) signal.addEventListener('abort', function () { clearTimeout(t); reject(abortError()); }, { once: true });
      });
    }
    function oneCall(req, body) {
      if (req.signal && req.signal.aborted) return Promise.reject(abortError());
      var ctrl = new AbortController();
      // Quem decide «tempo esgotado» é o nosso relógio, não o tipo do erro: o Chrome rejeita a leitura do
      // corpo cortada com AbortError, mas outros caminhos (e outros navegadores) entregam TypeError.
      var expirou = false;
      var timer = setTimeout(function () { expirou = true; ctrl.abort(); }, opts.timeoutMs || 170000);
      var onAbort = function () { ctrl.abort(); };
      if (req.signal) req.signal.addEventListener('abort', onAbort);
      var headers = { 'Authorization': 'Bearer ' + opts.key, 'Content-Type': 'application/json' };
      if (opts.referer) headers['HTTP-Referer'] = opts.referer;
      if (opts.title) headers['X-Title'] = opts.title; // só ASCII
      function done() { clearTimeout(timer); if (req.signal) req.signal.removeEventListener('abort', onAbort); }
      // A OpenRouter devolve os cabeçalhos em ~2 s e segura o corpo (espaços de keep-alive) enquanto o
      // modelo pensa; o tempo esgotado — e o «Parar» do membro — quase sempre caem na LEITURA do corpo.
      // Antes, só a falha do fetch passava pela tradução: o corte durante r.text() chegava à tela como
      // «signal is aborted without reason» (em inglês) e o Parar virava «erro» do documento. Agora o
      // fetch e a leitura do corpo caem no mesmo tratamento (cerebro-ia, aceitação de 09/12).
      return fetchImpl(OPENROUTER_URL, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctrl.signal }).then(function (r) {
        return r.text().then(function (txt) { return { r: r, txt: txt }; });
      }).then(function (x) {
        done();
        var r = x.r, txt = x.txt;
        if (!r.ok) {
          var msg = ''; try { var j = JSON.parse(txt); msg = (j.error && (j.error.message || j.error)) || ''; } catch (e) {}
          var err = new Error(friendlyError(r.status, String(msg), body.model));
          err.httpStatus = r.status; err.retryable = (r.status === 429 || r.status >= 500); err.fatal = (r.status === 401 || r.status === 402 || r.status === 404);
          throw err;
        }
        var data = tryParse(txt) || {}, choice = (data.choices && data.choices[0]) || {}, content = (choice.message && choice.message.content) || '', usage = data.usage || {};
        if (data.error) { var e2 = new Error(friendlyError(data.error.code || 500, String(data.error.message || ''), body.model)); e2.retryable = true; throw e2; }
        stats.chamadas += 1;
        if (typeof usage.cost === 'number') stats.custo += usage.cost;
        stats.tokensEntrada += usage.prompt_tokens || 0; stats.tokensSaida += usage.completion_tokens || 0;
        return { texto: String(content || ''), custo: usage.cost || 0, usage: usage, fim: choice.finish_reason || '' };
      }, function (err) {
        done();
        if (req.signal && req.signal.aborted) throw abortError();
        var tempo = expirou || !!(err && err.name === 'AbortError');
        var e = new Error(tempo
          ? 'O modelo demorou demais para responder (mais de ' + Math.round((opts.timeoutMs || 170000) / 1000) + ' s). Tente de novo ou escolha outro modelo.'
          : 'Falha de rede ao falar com a OpenRouter. Verifique a sua conexão.');
        // Tempo esgotado não se repete sozinho (seriam até 3 × 170 s parados): o membro decide refazer
        // (o «Fichar o que falta» refaz só o que faltou). Falha de rede, sim, tenta de novo.
        e.timeout = tempo; e.retryable = !tempo; throw e;
      });
    }
    function chat(req) {
      var body = { model: req.model, messages: req.messages, temperature: req.temperature == null ? 0.2 : req.temperature, max_tokens: req.maxTokens || 16000, usage: { include: true } };
      var isDeepSeek = String(req.model).indexOf('deepseek/') === 0;
      if (req.reasoning && !isDeepSeek && !ehGratis(req.model)) body.reasoning = { effort: req.reasoning }; // COR-034/035
      var attempt = 0, emptyRetried = false;
      function go() {
        return limiter(function () { return oneCall(req, body); }).then(function (res) {
          if (!res.texto.trim() && !emptyRetried) { emptyRetried = true; if (body.reasoning) delete body.reasoning; return go(); } // COR-035
          return res;
        }, function (e) {
          if (e && e.aborted) throw e;
          if (e && e.retryable && attempt < 2) {
            attempt += 1;
            var wait = e.httpStatus === 429 ? (attempt === 1 ? 9000 : 18000) : (attempt === 1 ? 1500 : 4000);
            if (req.onWait) req.onWait(wait, e);
            return sleep(wait, req.signal).then(go);
          }
          throw e;
        });
      }
      return go();
    }
    function chatJSON(req) {
      return chat(req).then(function (res) {
        var obj = parseJSONLadder(res.texto);
        if (obj) return { obj: obj, custo: res.custo };
        var strict = req.messages.concat([
          { role: 'assistant', content: clip(res.texto, 2000) },
          { role: 'user', content: 'Sua resposta anterior NÃO era um JSON válido. Responda novamente APENAS com o objeto JSON pedido, com aspas retas ("), sem markdown, sem comentários, sem texto antes ou depois.' }
        ]);
        return chat(Object.assign({}, req, { messages: strict, temperature: 0.1 })).then(function (res2) {
          var obj2 = parseJSONLadder(res2.texto);
          if (obj2) return { obj: obj2, custo: (res.custo || 0) + (res2.custo || 0) };
          var e = new Error('O modelo não devolveu um JSON válido duas vezes seguidas. Tente de novo ou escolha outro modelo.');
          e.badJSON = true; throw e;
        });
      });
    }
    return { chat: chat, chatJSON: chatJSON, stats: stats };
  }

  return {
    VERSAO_ESTADO: VERSAO_ESTADO, TIPOS: TIPOS, TIPOS_DOC: TIPOS_DOC, MODELOS: MODELOS, REGRAS: REGRAS, STATUS: STATUS, VEREDITO: VEREDITO,
    PESOS: PESOS, NOME_PESO: NOME_PESO, umTipoDoc: umTipoDoc, SEM_RESP: SEM_RESP, MAX_ITENS: MAX_ITENS, MAX_PARA_IA: MAX_PARA_IA, ROTULO_OCULTO: ROTULO_OCULTO,
    clean: clean, clip: clip, normText: normText, tokens: tokens, escapeHTML: escapeHTML, slugify: slugify, hash53: hash53, hoje: hoje, dataBR: dataBR,
    plural: plural, rotuloOculto: rotuloOculto, fmtNum: fmtNum, novoId: novoId, contaPalavras: contaPalavras, semComentarios: semComentarios,
    decodeText: decodeText, readZip: readZip, writeZip: writeZip, isZip: isZip, isPdf: isPdf, hashBytes: hashBytes,
    parseCsv: parseCsv, fromCsv: fromCsv, fromXlsx: fromXlsx, fromDocx: fromDocx, fromPptx: fromPptx, fromHtml: fromHtml, fromSubtitles: fromSubtitles,
    fromPlainText: fromPlainText, fromPdfPages: fromPdfPages, joinPdfPages: joinPdfPages, detectKind: detectKind, motivoNaoLido: motivoNaoLido,
    cpfValido: cpfValido, cnpjValido: cnpjValido, luhn: luhn, findSensitive: findSensitive, maskSensitive: maskSensitive,
    normComMapa: normComMapa, achaTrecho: achaTrecho, mascaraComMapa: mascaraComMapa, posOriginal: posOriginal, mascaraTudo: mascaraTudo, limpaSaida: limpaSaida,
    confereRegra: confereRegra, descreveRegra: descreveRegra, alternativas: alternativas,
    lerDocumento: lerDocumento, docDeTexto: docDeTexto, finalizaDocumento: finalizaDocumento, aplicaTranscricao: aplicaTranscricao, textoDaIA: textoDaIA,
    responsavelDoCaminho: responsavelDoCaminho, ocrMessages: ocrMessages,
    checklistDoModelo: checklistDoModelo, normalizaChecklist: normalizaChecklist, checklistParaArquivo: checklistParaArquivo,
    itensJulgamento: itensJulgamento, itensRegra: itensRegra, sugereRegra: sugereRegra,
    auditoriaMessages: auditoriaMessages, reconfereMessages: reconfereMessages, parseAuditoria: parseAuditoria,
    itensParaReconferir: itensParaReconferir, mesclaReconferencia: mesclaReconferencia, statusDaIA: statusDaIA,
    extraiPadraoMessages: extraiPadraoMessages, parsePadraoExtraido: parsePadraoExtraido,
    confereRegras: confereRegras, montaResultado: montaResultado, resultadoDoItem: resultadoDoItem, statusFinal: statusFinal, ajustaItem: ajustaItem,
    pontuaDoc: pontuaDoc, falhasDoDoc: falhasDoDoc, agrega: agrega, primeiroNome: primeiroNome, cobranca: cobranca, cobrancasTxt: cobrancasTxt,
    relatorioHtml: relatorioHtml, csvLote: csvLote, skillMd: skillMd, resumoHistorico: resumoHistorico, tendencia: tendencia,
    estimaConferencia: estimaConferencia, segmentos: segmentos, parseJSONLadder: parseJSONLadder,
    makeOpenRouter: makeOpenRouter, ehGratis: ehGratis
  };
});
