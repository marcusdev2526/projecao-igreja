// Recursos com IA (opcionais): tradução sugerida e palavra-chave.
// Usa a API da Anthropic (Claude) com a chave que a igreja cadastra em Configurações.
// Sem chave ou sem internet, a palavra-chave usa a sugestão automática local.
import { sameWords } from '../public/shared/enhance.js';

export const DEFAULT_MODEL = 'claude-haiku-5-5';

export async function askClaude(opts) {
  try {
    return await askClaudeOnce(opts);
  } catch (e) {
    // modelo antigo/errado salvo nas Configurações: tenta o modelo padrão; IA sobrecarregada: tenta de novo uma vez
    if (e.retryModel && opts.model && opts.model !== DEFAULT_MODEL) return askClaudeOnce({ ...opts, model: DEFAULT_MODEL });
    if (e.retry) { await new Promise((r) => setTimeout(r, 2500)); return askClaudeOnce(opts); }
    throw e;
  }
}
async function askClaudeOnce({ apiKey, model = DEFAULT_MODEL, system, prompt, maxTokens = 4000, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('Cadastre a chave da IA em Configurações');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = data?.error?.message || r.statusText;
      if (r.status === 401) throw new Error('Chave da IA inválida. Confira em Configurações.');
      if (r.status === 402 || /credit|billing|balance/i.test(msg)) throw new Error('A conta da IA está sem crédito (console.anthropic.com › Billing).');
      const err = new Error('IA: ' + msg);
      if (r.status === 404 || /model/i.test(msg)) err.retryModel = true;
      if (r.status === 429 || r.status >= 500) err.retry = true;
      throw err;
    }
    return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('A IA demorou demais para responder. Tente de novo.');
    if (/fetch failed|ENOTFOUND|ECONNREFUSED/i.test(e.message)) throw new Error('Sem internet para usar a IA');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Pega o primeiro array JSON da resposta
function jsonArray(text) {
  const m = String(text || '').replace(/```(?:json)?/g, '').match(/\[[\s\S]*\]/);
  if (!m) throw new Error('Resposta da IA em formato inesperado');
  try { return JSON.parse(m[0]); } catch { throw new Error('Resposta da IA em formato inesperado (JSON)'); }
}

// Tradução gratuita (MyMemory) — usada sem chave da IA ou quando a IA falha. Linha por linha, 4 por vez.
export async function freeTranslate(lines, { fetchImpl = fetch, from = 'pt-BR', to = 'en-GB' } = {}) {
  const out = new Array(lines.length);
  let i = 0, fails = 0;
  const one = async (k) => {
    const q = String(lines[k] || '').replace(/[*_^~]/g, '').trim();
    if (!q) { out[k] = ''; return; }
    const r = await fetchImpl(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(q.slice(0, 450))}&langpair=${from}|${to}`, { headers: { 'user-agent': 'ProjecaoADPC/2' } });
    const j = await r.json().catch(() => ({}));
    const t = String(j?.responseData?.translatedText || '').trim();
    if (!r.ok || !t || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(t) || j.responseStatus === 429) { fails++; out[k] = ''; return; }
    out[k] = t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  };
  const worker = async () => { while (i < lines.length) { const k = i++; try { await one(k); } catch { fails++; out[k] = ''; } } };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (fails && fails >= lines.length / 2) throw new Error('O tradutor gratuito não respondeu (sem internet ou limite do dia). Cadastre a chave da IA em Configurações para traduzir sem limite.');
  return out;
}

// Traduz linhas de louvor, mantendo a mesma quantidade de linhas.
// Com a chave da IA: Claude (melhor, cantável). Sem chave ou se a IA falhar: tradutor gratuito.
export async function translateLines(lines, opts) {
  if (!lines.length) return [];
  if (!opts.apiKey) return freeTranslate(lines, { fetchImpl: opts.fetchImpl });
  try {
    return await translateAI(lines, opts);
  } catch (e) {
    if (/inválida|crédito/i.test(e.message)) throw e; // problema da conta: avisa em vez de esconder
    try { return await freeTranslate(lines, { fetchImpl: opts.fetchImpl }); } catch { throw e; }
  }
}
async function translateAI(lines, { apiKey, model, fetchImpl, title = '', target = 'inglês' }) {
  const system = `Você traduz letras de louvores cristãos para projeção bilíngue no culto. Traduza para ${target}, linha por linha, de forma natural e cantável, fiel ao sentido bíblico. Responda SOMENTE com um array JSON de strings, com exatamente uma tradução para cada linha recebida, na mesma ordem. Não inclua as marcações *, _, ^ ou ~.`;
  const out = [];
  for (let i = 0; i < lines.length; i += 80) {
    const part = lines.slice(i, i + 80).map((l) => l.replace(/[*_^~]/g, ''));
    const prompt = `Louvor: ${title || 'sem título'}\nLinhas (${part.length}):\n${JSON.stringify(part, null, 0)}`;
    let arr = null;
    try { arr = jsonArray(await askClaude({ apiKey, model, fetchImpl, system, prompt })); } catch (e) { if (!/formato|JSON/i.test(e.message)) throw e; }
    if (!Array.isArray(arr) || arr.length !== part.length) {
      // veio com linhas a mais/a menos: traduz em pedaços pequenos (quase sempre resolve)
      arr = [];
      for (let j = 0; j < part.length; j += 8) {
        const sub = part.slice(j, j + 8);
        const a2 = jsonArray(await askClaude({ apiKey, model, fetchImpl, system, prompt: `Louvor: ${title || 'sem título'}\nLinhas (${sub.length}):\n${JSON.stringify(sub)}` }));
        if (!Array.isArray(a2) || a2.length !== sub.length) throw new Error('A IA devolveu uma quantidade diferente de linhas. Tente de novo.');
        arr.push(...a2);
      }
    }
    out.push(...arr.map((s) => String(s ?? '').trim()));
  }
  return out;
}

// Sugere a palavra-chave de cada slide; só aceita respostas que mantêm as mesmas palavras
export async function keywordChunks(chunks, { apiKey, model, fetchImpl, title = '' }) {
  const system = `Você estiliza letras de louvor para o telão no estilo "lyric video": em cada slide escolha UMA palavra-chave forte (a palavra emocional ou teológica central) e marque:
*PALAVRA* = palavra-chave gigante; _texto_ = trecho curto em itálico serifado colado antes da palavra-chave (até 3 palavras); ^texto^ = trecho pequeno acima; ~texto~ = trecho pequeno abaixo.
Regras: não mude, não acrescente e não remova nenhuma palavra; só adicione as marcações. Linhas inteiras que não têm a palavra-chave viram ^linha^ (antes) ou ~linha~ (depois).
Responda SOMENTE com um array JSON: um item por slide, cada item é um array com as linhas marcadas, mesma quantidade de linhas do slide.
Exemplo: [["Sem você","não sei pra onde ir"]] → [["^sem^ *VOCÊ*","~não sei pra onde ir~"]]`;
  const prompt = `Louvor: ${title || 'sem título'}\nSlides:\n${JSON.stringify(chunks)}`;
  const arr = jsonArray(await askClaude({ apiKey, model, fetchImpl, system, prompt, maxTokens: 6000 }));
  return chunks.map((ch, k) => {
    const m = arr[k];
    if (!Array.isArray(m) || m.length !== ch.length) return null;
    return m.every((line, j) => typeof line === 'string' && sameWords(line, ch[j])) ? m : null;
  });
}

// Encaixa a letra OFICIAL em inglês nas linhas em português (versões: "A Bênção" ↔ "The Blessing").
// Não traduz: escolhe, para cada linha em PT, o trecho correspondente da letra oficial.
export async function alignOfficial(ptLines, englishText, { apiKey, model, fetchImpl, title = '' }) {
  if (!ptLines.length) return [];
  const system = `Você monta projeção bilíngue de louvores. Recebe as linhas da versão em português (em ordem) e a letra OFICIAL em inglês da mesma música.
Para cada linha em português, devolva o trecho da letra oficial em inglês que é cantado no mesmo lugar da música (mesma parte e mesma posição).
Use SOMENTE frases da letra oficial, copiadas como estão; não traduza nem invente. Se uma linha em português não tiver correspondente, devolva "".
Linhas em português repetidas (refrão) recebem o mesmo trecho em inglês. Uma linha em inglês pode ser dividida entre duas linhas em português, se a versão em português dividir assim.
Responda SOMENTE com um array JSON de strings, exatamente uma por linha em português, na mesma ordem.`;
  const out = [];
  for (let i = 0; i < ptLines.length; i += 80) {
    const part = ptLines.slice(i, i + 80).map((l) => l.replace(/[*_^~]/g, ''));
    const prompt = `Louvor: ${title || 'sem título'}\n\nLETRA OFICIAL EM INGLÊS:\n${englishText.slice(0, 12000)}\n\nLINHAS EM PORTUGUÊS (${part.length}):\n${JSON.stringify(part)}`;
    const arr = jsonArray(await askClaude({ apiKey, model, fetchImpl, system, prompt, maxTokens: 6000 }));
    if (!Array.isArray(arr) || arr.length !== part.length) throw new Error('A IA devolveu uma quantidade diferente de linhas. Tente de novo.');
    out.push(...arr.map((s) => String(s ?? '').trim()));
  }
  return out;
}
