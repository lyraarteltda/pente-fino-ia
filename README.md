# Pente-Fino IA

O trabalho da sua equipe conferido contra o seu padrão, documento por documento: ferramenta da Comunidade Maestros da IA.

- Produção: https://pentefino.maestrosdaia.com
- Site estático (Netlify), sem backend próprio: login pelo gate compartilhado (n8n), IA pela chave OpenRouter do membro (BYOK).
- `pente-engine.js`: motor sem DOM (leitura de PDF já extraído, .docx, .xlsx, .pptx, HTML, legendas, CSV e texto; dados sensíveis; regras sem IA; conferência com trecho achado no documento; segunda leitura; padrão a partir do procedimento; nota e veredito; cobrança por pessoa; relatório, CSV e SKILL.md). Testes: `node tests/pente-fino-ia/engine.test.cjs` no repositório do builder.
- `vendor/pdfjs/`: pdf.js 6.5.438 (Apache-2.0), servido pelo próprio site.
- `samples/alisio-climatizacao/`: 6 propostas fictícias do exemplo (geradas por `tests/pente-fino-ia/make_samples.py`).
- Fontes OFL em `fonts/` (Saira Condensed, Atkinson Hyperlegible Next e Mono).
