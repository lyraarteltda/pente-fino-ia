/**
 * Feedback — este app usa o widget COMPARTILHADO da Comunidade Maestros da IA:
 *   https://gate.maestrosdaia.com/v1/feedback-widget.js
 * Este arquivo só diz quem é o app (tool, preenchido pelo scaffold) e como o widget se
 * veste aqui (skin). O comportamento, o envio ao n8n e a forma de mostrar a resposta do
 * servidor (parágrafos e links clicáveis) ficam no arquivo central: conserte lá, uma vez,
 * para todos os apps. NUNCA copie o widget central para dentro do app.
 * Visual (Regra #16): o skin abaixo é o do modelo; ajuste cores e estilos do skin à
 * direção de design do app. Desenho por classes (CSP style-src 'self'): use
 * "kind": "classes" e estilize .feedback-modal/.fb-type-btn/.fb-status no styles.css
 * (ver campanhas-ia).
 * Rede de segurança: se o arquivo central não carregar, o app usa a cópia local,
 * feedback-widget.legacy.js (o widget completo do modelo), e funciona como antes.
 */
window.FEEDBACK_WIDGET_CONFIG = {
 "tool": "pente-fino-ia",
 "skin": {
  "kind": "classes"
 }
};
(function () {
  var root = document.head || document.documentElement;
  var s = document.createElement('script');
  s.src = 'https://gate.maestrosdaia.com/v1/feedback-widget.js';
  s.onerror = function () {
    try { console.warn('[Feedback] widget compartilhado indisponível; usando a cópia local (feedback-widget.legacy.js).'); } catch (e) {}
    var l = document.createElement('script');
    l.src = 'feedback-widget.legacy.js';
    l.onload = function () {
      // A cópia antiga espera o DOMContentLoaded; se ele já passou, inicia aqui.
      if (document.readyState !== 'loading') setTimeout(function () { if (window.FeedbackWidget && window.FeedbackWidget.init) window.FeedbackWidget.init(); }, 300);
    };
    root.appendChild(l);
  };
  root.appendChild(s);
})();
