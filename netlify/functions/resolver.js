// Netlify Function — segue o link curto da Shopee (s.shopee.com.br/...) e devolve o endereço final do produto.
// Só aceita links da Shopee.
const permitido = (u) => { try { const h = new URL(u).hostname; return h === 'shopee.com.br' || h.endsWith('.shopee.com.br'); } catch (e) { return false; } };

exports.handler = async (event) => {
  const resp = (code, obj) => ({ statusCode: code, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
  let u = (event.queryStringParameters || {}).url || '';
  if (!permitido(u)) return resp(400, { erro: 'link precisa ser da Shopee' });
  try {
    for (let i = 0; i < 6; i++) {
      const r = await fetch(u, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36' } });
      const loc = r.headers.get('location');
      if (!loc || r.status < 300 || r.status >= 400) break;
      const prox = new URL(loc, u).href;
      if (!permitido(prox)) break;
      u = prox;
    }
    return resp(200, { final: u });
  } catch (e) {
    return resp(500, { erro: e.message });
  }
};
