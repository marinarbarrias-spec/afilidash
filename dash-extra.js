// AfiliDash — extras da tabela do Dashboard
// Filtro Tráfego / Vendas, colunas Orçamento (editável), CTR e CPM, botão ativar/duplicar
// e aviso de produto INDISPONÍVEL. Carregado depois do index.html e do vendas.js.
(function () {
  const GRAPH = 'https://graph.facebook.com/v19.0/';
  const OBJ_VENDAS = new Set(['OUTCOME_SALES', 'CONVERSIONS', 'PRODUCT_CATALOG_SALES']);
  const DX = (window._DX = { tipo: 'todos', meta: {}, obj: {}, chaveMeta: '', carregandoMeta: false, objCarregado: false, prod: lerProd(), checando: false });

  const low = (s) => String(s || '').trim().toLowerCase();
  const esc2 = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const brl = (n) => 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const contasMeta = () => (typeof CFG_META !== 'undefined' ? CFG_META : []).filter((c) => c && c.ativo !== false && c.token && (c.accountId || c.actId));
  const act = (c) => { const a = String(c.accountId || c.actId); return a.startsWith('act_') ? a : 'act_' + a; };
  const cfgCamp = (s) => (typeof CFG_CAMPANHAS !== 'undefined' && CFG_CAMPANHAS[low(s)]) || {};

  async function gTodas(url) {
    let out = [];
    for (let i = 0; i < 40 && url; i++) {
      const j = await (await fetch(url)).json();
      if (j.error) throw new Error(j.error.message);
      out = out.concat(j.data || []);
      url = j.paging && j.paging.next ? j.paging.next : null;
    }
    return out;
  }
  async function gPost(id, params, token) {
    const body = new URLSearchParams(Object.assign({}, params, { access_token: token }));
    const j = await (await fetch(GRAPH + id, { method: 'POST', body })).json();
    if (j.error) throw new Error(j.error.error_user_msg || j.error.message);
    return j;
  }
  async function gGet(id, params, token) {
    const p = new URLSearchParams(Object.assign({}, params, { access_token: token }));
    const j = await (await fetch(GRAPH + id + '?' + p)).json();
    if (j.error) throw new Error(j.error.message);
    return j;
  }
  function tokenDa(sid) {
    const c = (typeof _metaContaDaCampanha === 'function' && _metaContaDaCampanha(low(sid))) || contasMeta()[0];
    if (!c) throw new Error('Nenhuma conta do Meta configurada');
    return c.token;
  }
  function reRender() {
    const pg = document.getElementById('page-dashboard');
    if (pg && pg.classList.contains('active') && typeof renderTable === 'function') renderTable();
  }

  // ───────────────────────── Tráfego x Vendas
  function objetivo(sid) { const s = low(sid); return (DX.meta[s] && DX.meta[s].obj) || DX.obj[s] || ''; }
  function ehVendas(sid) {
    if (OBJ_VENDAS.has(objetivo(sid))) return true;
    return !!(window._DX_slugsVps && window._DX_slugsVps.has(low(sid)));
  }
  window._dxEhVendas = ehVendas;
  window._dxFiltroTipo = (r) => DX.tipo === 'todos' || (DX.tipo === 'vendas') === ehVendas(r.Sub_ID);
  window.setTipoFiltro = (t, btn) => {
    DX.tipo = t;
    document.querySelectorAll('#tf-todos,#tf-trafego,#tf-vendas').forEach((b) => b.classList.remove('on'));
    if (btn) btn.classList.add('on');
    renderTable();
  };

  // ───────────────────────── dados do Meta do período (CTR, CPM, objetivo)
  async function carregarObjetivos() {
    if (DX.objCarregado) return;
    DX.objCarregado = true;
    for (const c of contasMeta()) {
      try {
        const p = new URLSearchParams({ fields: 'name,objective', limit: '500', access_token: c.token });
        for (const k of await gTodas(GRAPH + act(c) + '/campaigns?' + p)) DX.obj[low(k.name)] = k.objective;
      } catch (e) { console.warn('[dash-extra] objetivos', c.nome, e.message); }
    }
    try {
      if (typeof window.vdSlugsVps === 'function') window._DX_slugsVps = new Set((await window.vdSlugsVps()).map(low));
    } catch (e) { /* VPS fora do ar não impede o resto */ }
  }
  async function carregarMeta() {
    if (typeof getDataRange !== 'function') return;
    const { de, ate } = getDataRange();
    const chave = de + '|' + ate + '|' + contasMeta().length;
    if (DX.chaveMeta === chave || DX.carregandoMeta) return;
    DX.carregandoMeta = true;
    try {
      await carregarObjetivos();
      const novo = {};
      const soma = (k, r) => {
        k = low(k); if (!k) return;
        const x = (novo[k] = novo[k] || { impr: 0, cl: 0, gasto: 0, obj: '' });
        x.impr += Number(r.impressions) || 0; x.cl += Number(r.inline_link_clicks) || 0; x.gasto += Number(r.spend) || 0;
        if (r.objective) x.obj = r.objective;
      };
      for (const c of contasMeta()) {
        try {
          const p = new URLSearchParams({ level: 'ad', fields: 'campaign_name,ad_name,objective,impressions,inline_link_clicks,spend', time_range: JSON.stringify({ since: de, until: ate }), limit: '500', access_token: c.token });
          for (const r of await gTodas(GRAPH + act(c) + '/insights?' + p)) {
            soma(r.campaign_name, r);
            if (r.ad_name && low(r.ad_name) !== low(r.campaign_name)) soma(r.ad_name, r); // campanhas com vários anúncios (1 sub_id por anúncio)
          }
        } catch (e) { console.warn('[dash-extra] insights', c.nome, e.message); }
      }
      DX.meta = novo; DX.chaveMeta = chave;
    } finally { DX.carregandoMeta = false; }
    reRender();
  }

  // Preenche os campos novos das linhas (usado também para ordenar pelas colunas novas)
  window._dxEnriquecer = (rows) => {
    for (const r of rows || []) {
      const s = low(r.Sub_ID), m = DX.meta[s], cfg = cfgCamp(s);
      r._orc = Number(cfg.orcamento) || 0;
      r._ctr = m && m.impr ? (m.cl / m.impr) * 100 : null;
      r._cpm = m && m.impr ? (m.gasto / m.impr) * 1000 : null;
    }
    carregarMeta();
    checarProdutos(rows);
  };

  // ───────────────────────── células novas
  const fmtOriginal = window.fmtCell;
  window.fmtCell = function (v, fmt, row) {
    const ehTotal = !row || !row.Sub_ID || row.Sub_ID === 'TOTAL';
    if (fmt === 'dx_orc') {
      if (ehTotal) return '<td>—</td>';
      if (!cfgCamp(row.Sub_ID).meta_campaign_id) return `<td style="text-align:right">${v ? brl(v) : '—'}</td>`;
      const s = esc2(low(row.Sub_ID));
      return `<td style="text-align:right;white-space:nowrap">${v ? brl(v) : '—'} <button onclick="event.stopPropagation();_dxOrcamento('${s}')" title="Mudar orçamento" style="border:none;background:none;cursor:pointer;font-size:11px;padding:0 2px">✏️</button></td>`;
    }
    if (fmt === 'dx_link') {
      if (ehTotal) return '<td></td>';
      const s = low(row.Sub_ID), url = produtosPorSubId()[s];
      if (!url && !cfgCamp(s).meta_campaign_id && !cfgCamp(s).meta_ad_id) return '<td></td>'; // sem anúncio no Meta (orgânico, grupo, Shopee Vídeo)
      const abrir = url ? `<a href="${String(url).replace(/"/g, '&quot;')}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Abrir produto" style="text-decoration:none;padding:1px 5px;border:1px solid var(--border);border-radius:4px;font-size:11px">↗</a>` : '';
      return `<td style="text-align:center;white-space:nowrap">${abrir} <button onclick="event.stopPropagation();_dxLink('${esc2(s)}')" title="${url ? 'Trocar' : 'Salvar'} link do produto" style="border:none;background:none;cursor:pointer;font-size:11px;opacity:${url ? '.6' : '1'}">${url ? '✏️' : '🔗'}</button></td>`;
    }
    if (fmt === 'dx_pct') return `<td style="text-align:right">${ehTotal || v == null ? '—' : Number(v).toFixed(1).replace('.', ',') + '%'}</td>`;
    if (fmt === 'dx_brl') return `<td style="text-align:right">${ehTotal || v == null ? '—' : brl(v)}</td>`;
    if (fmt === 'pausa' && !ehTotal) {
      const st = String(row._status_camp || '').toUpperCase();
      const ativo = st === 'ACTIVE' || st === 'ATIVO';
      const s = esc2(low(row.Sub_ID));
      const cfg = cfgCamp(row.Sub_ID);
      const temMeta = !!(cfg.meta_campaign_id || cfg.meta_ad_id);
      const btn = (txt, cor, onclick, title) => `<button onclick="event.stopPropagation();${onclick}" title="${title}" style="padding:2px 6px;font-size:11px;border-radius:4px;border:1px solid ${cor};color:${cor};background:transparent;cursor:pointer;">${txt}</button>`;
      let html = '';
      if (ativo) html += btn('⏸', '#dc2626', `pausarCamp(this,'${s}','${esc2(row.Conta || '')}')`, 'Pausar campanha');
      else if (temMeta) html += btn('▶', '#16a34a', `ativarCamp('${s}')`, 'Ativar campanha');
      if (temMeta) html += ' ' + btn('⧉', '#2563eb', `_dxDuplicar('${s}')`, 'Duplicar para reteste');
      return `<td style="text-align:center;white-space:nowrap">${html}</td>`;
    }
    return fmtOriginal.apply(this, arguments);
  };

  // ───────────────────────── mudar orçamento (regra dos 20%)
  window._dxOrcamento = async (sid) => {
    const s = low(sid), cfg = cfgCamp(s);
    try {
      const token = tokenDa(s);
      if (!cfg.meta_campaign_id) throw new Error('Não achei essa campanha no Meta. Clique em ⚡ Atualizar API e tente de novo.');
      const camp = await gGet(cfg.meta_campaign_id, { fields: 'name,daily_budget,lifetime_budget' }, token);
      let alvo = null, atual = 0, onde = 'campanha';
      if (camp.daily_budget) { alvo = cfg.meta_campaign_id; atual = Number(camp.daily_budget) / 100; }
      else if (camp.lifetime_budget) throw new Error('Essa campanha usa orçamento total (não diário). Mude no Gerenciador.');
      else {
        const sets = (await gGet(cfg.meta_campaign_id + '/adsets', { fields: 'name,daily_budget,lifetime_budget,effective_status', limit: '50' }, token)).data || [];
        const comOrc = sets.filter((a) => a.daily_budget && a.effective_status !== 'DELETED' && a.effective_status !== 'ARCHIVED');
        if (comOrc.length !== 1) throw new Error(`Essa campanha tem ${comOrc.length} conjuntos com orçamento próprio. Mude no Gerenciador.`);
        alvo = comOrc[0].id; atual = Number(comOrc[0].daily_budget) / 100; onde = 'conjunto';
      }
      const aviso = cfg.meta_nivel === 'anúncio' ? '\n\nAtenção: esse sub_id é um anúncio dentro de uma campanha com outros anúncios. O orçamento vale para todos.' : '';
      const txt = prompt(`Orçamento diário de ${s}\nAtual: ${brl(atual)} (no ${onde})${aviso}\n\nNovo valor em R$:`, String(atual).replace('.', ','));
      if (txt == null) return;
      const novo = Number(String(txt).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
      if (!(novo > 0)) return alert('Valor inválido.');
      if (novo === atual) return;
      const pct = ((novo - atual) / atual) * 100;
      if (pct > 20 && !confirm(`Isso aumenta ${pct.toFixed(0)}% de uma vez (de ${brl(atual)} para ${brl(novo)}).\nA regra é subir no máximo 20% por vez, para não reiniciar o aprendizado.\n\nOK = aumentar mesmo assim`)) return;
      await gPost(alvo, { daily_budget: String(Math.round(novo * 100)) }, token);
      if (typeof CFG_CAMPANHAS !== 'undefined') { CFG_CAMPANHAS[s] = CFG_CAMPANHAS[s] || {}; CFG_CAMPANHAS[s].orcamento = novo; }
      if (typeof salvar === 'function') salvar('cfg_campanhas', CFG_CAMPANHAS);
      renderTable();
      toast(`✅ Orçamento de ${s}: ${brl(novo)}/dia`, 'ok');
    } catch (e) { toast('⚠️ ' + e.message, 'warn'); }
  };

  // ───────────────────────── duplicar para reteste
  window._dxDuplicar = async (sid) => {
    const s = low(sid), cfg = cfgCamp(s);
    if (ehVendas(s) && typeof window.vdDuplicarSlug === 'function') {
      const ok = await window.vdDuplicarSlug(s);
      if (ok) return; // campanha de Vendas com link do redirecionador: abre o formulário de reteste na aba Vendas
    }
    try {
      const token = tokenDa(s);
      if (!cfg.meta_campaign_id) throw new Error('Não achei essa campanha no Meta. Clique em ⚡ Atualizar API e tente de novo.');
      if (cfg.meta_nivel === 'anúncio' && !confirm(`${s} é um anúncio dentro de uma campanha com outros anúncios.\nVou duplicar a campanha inteira (com todos os anúncios).\n\nOK = continuar`)) return;
      const nome = prompt(`Duplicar ${s} (a cópia fica PAUSADA)\n\nNome da nova campanha — use o sub_id novo que vai no link da Shopee:`, s + 'ret');
      if (!nome || !nome.trim()) return;
      toast('⏳ Duplicando no Meta...', 'ok');
      const r = await gPost(cfg.meta_campaign_id + '/copies', { deep_copy: 'true', status_option: 'PAUSED' }, token);
      const novoId = r.copied_campaign_id || (r.ad_object_ids && r.ad_object_ids[0] && r.ad_object_ids[0].copied_id);
      if (!novoId) throw new Error('O Meta não devolveu o id da cópia');
      await gPost(novoId, { name: nome.trim() }, token);
      alert(`✅ Campanha "${nome.trim()}" criada PAUSADA.\n\nAntes de ativar, troque no Gerenciador o link do anúncio para o link da Shopee com o sub_id "${nome.trim()}". Senão as vendas continuam contando para ${s}.`);
    } catch (e) { toast('⚠️ Não consegui duplicar: ' + e.message, 'warn'); }
  };

  // ───────────────────────── produto indisponível
  function lerProd() { try { return JSON.parse(localStorage.getItem('dx_prod') || '{}'); } catch (e) { return {}; } }
  function gravarProd() { try { localStorage.setItem('dx_prod', JSON.stringify(DX.prod)); } catch (e) { /* sem espaço: só não guarda */ } }
  function idsDoLink(url) {
    const u = String(url || '');
    let m = u.match(/product\/(\d+)\/(\d+)/) || u.match(/-i\.(\d+)\.(\d+)/) || u.match(/\/(\d{5,})\/(\d{5,})(?:[/?#]|$)/);
    return m ? { shop: m[1], item: m[2] } : null;
  }
  // produto de cada campanha: o link que você salvou na coluna Link; nas de Vendas, o produto do redirecionador
  function produtosPorSubId() {
    const out = {};
    const cfgs = typeof CFG_CAMPANHAS !== 'undefined' ? CFG_CAMPANHAS : {};
    for (const s in cfgs) if (cfgs[s] && (cfgs[s].produto_link_final || cfgs[s].produto_link)) out[low(s)] = cfgs[s].produto_link_final || cfgs[s].produto_link;
    if (window._DX_produtosVps) for (const s in window._DX_produtosVps) if (!out[s]) out[s] = window._DX_produtosVps[s];
    return out;
  }
  async function resolverLink(url) {
    if (idsDoLink(url)) return url;
    const j = await (await fetch('/.netlify/functions/resolver?url=' + encodeURIComponent(url))).json();
    if (!j.final) throw new Error(j.erro || 'não consegui abrir o link');
    return j.final;
  }
  window._dxLink = async (sid) => {
    const s = low(sid), cfg = cfgCamp(s), atual = cfg.produto_link || (window._DX_produtosVps || {})[s] || '';
    const txt = prompt(`Link do produto da Shopee anunciado em ${s}
(serve para o botão ↗ e para avisar quando o produto ficar INDISPONÍVEL)`, atual);
    if (txt == null) return;
    const url = txt.trim();
    if (typeof CFG_CAMPANHAS === 'undefined') return;
    CFG_CAMPANHAS[s] = CFG_CAMPANHAS[s] || {};
    if (!url) { delete CFG_CAMPANHAS[s].produto_link; delete CFG_CAMPANHAS[s].produto_link_final; }
    else {
      if (!/shopee\.com\.br/i.test(url)) return alert('Cole um link da Shopee (shopee.com.br ou s.shopee.com.br).');
      try {
        const final = await resolverLink(url);
        if (!idsDoLink(final)) throw new Error('esse link não leva para a página de um produto');
        CFG_CAMPANHAS[s].produto_link = url; CFG_CAMPANHAS[s].produto_link_final = final.split('?')[0];
      } catch (e) { return alert('Não consegui ler esse link: ' + e.message); }
    }
    if (typeof salvar === 'function') salvar('cfg_campanhas', CFG_CAMPANHAS);
    renderTable();
    toast('✅ Link salvo para ' + s, 'ok');
  };

  function contaShopee() {
    const l = (typeof CFG_SHOPEE !== 'undefined' ? CFG_SHOPEE : []).filter((c) => c.ativo && c.appId && c.secret);
    return l.find((c) => /marina/i.test(c.nome || '')) || l[0];
  }
  async function checarProdutos(rows) {
    if (DX.checando) return;
    const ct = contaShopee(); if (!ct) return;
    const SEIS_H = 6 * 3600 * 1000, agora = Date.now();
    if (!window._DX_produtosVps && typeof window.vdProdutosVps === 'function') {
      window._DX_produtosVps = {};
      window.vdProdutosVps().then((m) => { window._DX_produtosVps = m || {}; }).catch(() => {});
    }
    const ativas = (rows || []).filter((r) => /^(ACTIVE|ATIVO)$/i.test(String(r._status_camp || ''))); // só confere as campanhas ativas
    const mapa = produtosPorSubId();
    const fila = [];
    for (const r of ativas) {
      const s = low(r.Sub_ID), ids = idsDoLink(mapa[s]);
      if (!ids) continue;
      const k = ids.shop + '.' + ids.item, c = DX.prod[k];
      if (c && agora - c.ts < SEIS_H) continue;
      if (!fila.find((x) => x.k === k)) fila.push({ k, ids });
    }
    if (!fila.length) return;
    DX.checando = true;
    let mudou = false;
    try {
      const worker = async () => {
        while (fila.length) {
          const { k, ids } = fila.shift();
          try {
            const query = `query{productOfferV2(itemId:${ids.item},shopId:${ids.shop},limit:1){nodes{itemId}}}`;
            const j = await (await fetch('/.netlify/functions/shopee', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, appId: ct.appId, secret: ct.secret }) })).json();
            if (j && j.data && j.data.productOfferV2) {
              const ok = (j.data.productOfferV2.nodes || []).length > 0;
              if (!DX.prod[k] || DX.prod[k].ok !== ok) mudou = true;
              DX.prod[k] = { ok, ts: Date.now() };
            }
          } catch (e) { /* tenta na próxima */ }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      gravarProd();
    } finally { DX.checando = false; }
    if (mudou) reRender();
  }
  window._dxBadge = (r) => {
    const ids = idsDoLink(produtosPorSubId()[low(r.Sub_ID)]);
    if (!ids) return '';
    const c = DX.prod[ids.shop + '.' + ids.item];
    return c && c.ok === false ? '<span title="A Shopee não encontrou mais esse produto para afiliados (sem estoque ou removido)" style="margin-left:6px;padding:1px 6px;border-radius:4px;background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;font-size:9px;font-weight:700;letter-spacing:.3px">INDISPONÍVEL</span>' : '';
  };
})();
